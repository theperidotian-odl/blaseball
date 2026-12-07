// The daily job: what runs every hour on GitHub. One call to runJob() is one run.
//
//   1. Read the Command Center (private): the Players tab becomes the teams, the Settings tab gives the next season's start.
//   2. Load the public state from data/state.json.
//   3. For every match day that is due (normally today's, or earlier ones a missed run left behind):
//        - the first run of the day simulates every game with the players as they are now, and keeps the whole day in the
//          hidden "Sim private" tab. Nothing about it is public yet.
//        - every run reveals the games that have finished by now, in the order they finished, into the public state.
//   4. Write data/state.json (committed by the workflow) and the website's data (deployed by the workflow).
//   5. Write the status area on the Settings tab.
//
// Nothing unrevealed ever leaves the sheet: the day is saved there before anything is revealed, and the public state only
// ever receives games that have ended. If a run stops half way, the next one carries on from the same saved day.

import { randomBytes } from "node:crypto";
import { ANNOUNCE_FILE, addPending, addPendingAwards, loadAnnounce, recorder, saveAnnounce, type Announcement } from "./announce.js";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { instantOf, simNow } from "./clock.js";
import { applySettingsCsv, SETTING_NEXT_START } from "./commandcenter.js";
import { packDayBuffer, unpackDayBuffer } from "./daybuffer.js";
import { needsRename, renameDeep, renamePackedDay, renamePlayFiles, reorderHeadToHead } from "./rename.js";
import { buildTables } from "./export.js";
import { buildRosterPage } from "./rosterpage.js";
import { computeElo, eloSite, gameKey, idsOf, type PlaysInput } from "./elo.js";
import { buildLiveDay, encodeLive, PLAYS_DIR, playsPath, type LiveGame } from "./live.js";
import { League, type DayBuffer, type NextDay } from "./league.js";
import { buildDirectory, buildGrid, siteDataFiles, tableSource, type PublicData } from "./publicdata.js";
import type { SheetsApi } from "./sheet/api.js";
import { dayKey, PrivateStore } from "./sheet/private.js";
import { SheetProblems, teamsFromPlayersTable } from "./sheet/roster.js";
import { writeStatus, type Status } from "./sheet/status.js";

export interface JobOptions {
  /** The Command Center. */
  sheets: SheetsApi;
  /** The public data folder (holds state.json). */
  dataDir: string;
  /** Where to write the website's data files (index.json and the tables); skipped if absent. */
  siteDataDir?: string;
  now: Date;
  log?: (message: string) => void;
}

/** The live view's file in the site data folder (published to the website only, never committed). */
export const LIVE_FILE = "live.dat";
/** The schedule (pairings and start times, no results), published to the website only. */
export const SCHEDULE_FILE = "schedule.json";
/** The team rosters page's data (published to the website only). */
export const ROSTER_FILE = "roster.json";
/** The standings page's grid of last results (published to the website only). */
export const GRID_FILE = "grid.json";
/** Lifetime Elo of every team and player (published to the website only; worked out again on every run, see elo.ts). */
export const ELO_FILE = "elo.json";

export interface JobReport {
  /** False when something needs the commissioner's attention before the league can go on (the sheet is wrong, or a saved day is missing). */
  ok: boolean;
  /** data/state.json was written. */
  changed: boolean;
  /** The live view's data was written, so the website needs publishing even if the public state did not change. */
  live: boolean;
  /** Games added to the public state this run. */
  revealed: number;
  /** Dates of the match days simulated this run. */
  simulated: string[];
  warnings: string[];
}

const STATE_FILE = "state.json";
/** A run never plays more than this many match days (a safety stop). */
const MAX_DAYS_PER_RUN = 40;

function describeNext(l: League): string {
  try {
    const n = l.nextDay();
    if (n) return n.kind === "playoff" ? `${n.date} (playoffs)` : `${n.date}${n.seasonDay === 1 ? " (season starts)" : ""}`;
  } catch { /* shown as a warning */ }
  return l.open ? "(a match day is being revealed)" : "none scheduled";
}

function describeSeason(l: League): string {
  if (l.run) return `Season ${l.run.season}, ${l.run.phase === "playoffs" ? "playoffs next" : `${l.run.daysDone} regular-season match days done`}`;
  return l.season === 0 ? "Season 1 not started" : `Season ${l.season} is over`;
}

/** Writes a file so a reader never sees half of it. */
function writeAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

/** The ratings from the game log and every saved play-by-play file, with the live page's games' pre-game ratings. */
function buildElo(league: League, directory: ReturnType<typeof buildDirectory>, dataDir: string, liveBuf?: DayBuffer) {
  const plays: PlaysInput[] = [];
  const root = join(dataDir, PLAYS_DIR);
  if (existsSync(root)) {
    for (const date of readdirSync(root).sort()) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      for (const f of readdirSync(join(root, date))) {
        const m = /^(\d+)-([^-]+)-([^-]+)\.json$/.exec(f);
        if (!m) continue;
        const game = JSON.parse(readFileSync(join(root, date, f), "utf8")) as LiveGame;
        plays.push({ date, startSec: Number(m[1]), away: m[2]!, home: m[3]!, game, ids: idsOf(game, directory.players) });
      }
    }
  }
  const res = computeElo(directory.teams.map((t) => t.id), league.book.games, plays);
  const live = (liveBuf?.games ?? []).map((g) => ({ k: g.key, away: g.awayId, home: g.homeId, key: gameKey(liveBuf!.date, g.startSec, g.awayId, g.homeId) }));
  return eloSite(res, live);
}

export async function runJob(opts: JobOptions): Promise<JobReport> {
  const log = opts.log ?? (() => {});
  const { sheets } = opts;
  const nowMs = opts.now.getTime();
  const today = simNow(nowMs).date;
  const warnings: string[] = [];
  const report: JobReport = { ok: true, changed: false, live: false, revealed: 0, simulated: [], warnings };
  const store = new PrivateStore(sheets);
  let lastDay = "";
  let league: League | undefined;
  let prior: PublicData | undefined;

  const statusNow = (): Status => ({
    at: opts.now, lastDay, warnings,
    progress: league?.open ? `${league.open.revealed} of ${league.open.total} (${league.open.date})` : "",
    nextDay: league ? describeNext(league) : "", season: league ? describeSeason(league) : "",
    lastPlayoffs: league?.lastPlayed ?? "", seasonsPlayed: league?.season ?? 0,
  });

  try {
    await store.ensure();

    // 1. The sheet. A mistake in it stops this run: nothing is simulated or revealed until it is fixed, and the next run catches up.
    let teams;
    try {
      teams = teamsFromPlayersTable(await sheets.getValues("Players"));
    } catch (e) {
      if (!(e instanceof SheetProblems)) throw e;
      report.ok = false;
      warnings.push(`The Players tab needs fixing before the league can go on: ${e.problems.slice(0, 6).join(" ; ")}${e.problems.length > 6 ? ` ; and ${e.problems.length - 6} more` : ""}`);
      return report;
    }

    // 2. The public state and the private seed.
    const stateFile = join(opts.dataDir, STATE_FILE);
    const priorText = existsSync(stateFile) ? readFileSync(stateFile, "utf8") : undefined;
    prior = priorText ? (JSON.parse(priorText) as PublicData) : undefined;
    // Renamed team codes (src/rename.ts): everything saved under an old code moves to the new one on this run.
    if (prior && needsRename(prior)) {
      prior = renameDeep(prior);
      prior.league.book = reorderHeadToHead(prior.league.book);
      log("Renamed team codes in the public state.");
    }
    {
      const annFile = join(opts.dataDir, ANNOUNCE_FILE);
      const ann = loadAnnounce(annFile);
      if (needsRename(ann)) { saveAnnounce(annFile, renameDeep(ann)); report.changed = true; log("Renamed team codes in the Discord queue."); }
      if (renamePlayFiles(join(opts.dataDir, PLAYS_DIR)) > 0) { report.changed = true; log("Renamed team codes in the saved plays."); }
    }
    let seed = await store.loadSeed();
    if (!seed) {
      if (prior) throw new Error("The league's private seed is missing from the hidden \"Sim private\" tab, so the league cannot carry on. Put the seed back in cell B1 of that tab.");
      seed = randomBytes(12).toString("hex");
      await store.saveSeed(seed);
      log("Created the league (new private seed).");
    }
    if (prior) {
      const was = prior.directory.teams.map((t) => t.id).sort().join(",");
      const now = teams.map((t) => t.id).sort().join(",");
      if (was !== now) {
        report.ok = false;
        warnings.push(`The set of teams on the Players tab (${now}) is not the league's (${was}). Teams cannot be added or removed once the league has started.`);
        return report;
      }
    }
    league = prior ? League.fromPublicState(prior.league, teams, seed) : new League(teams, { seed });

    // 3. Match days that are due.
    const applySettings = async (): Promise<void> => {
      if (league!.run || league!.open) return; // a season in progress: the sheet's start date is not looked at until it ends
      const rows = await sheets.getValues("Settings!A1:B12");
      const row = rows.find((r) => (r[0] ?? "").trim() === SETTING_NEXT_START);
      try {
        applySettingsCsv(league!, `${SETTING_NEXT_START},${(row?.[1] ?? "").trim()}\n`);
      } catch (e) {
        league!.nextSeasonStart = undefined;
        warnings.push(`Settings: ${e instanceof Error ? e.message : String(e)}`);
      }
    };

    const announcements: Announcement[] = []; // games revealed this run, for the Discord posts
    let liveBuf: DayBuffer | undefined; // the match day the live view shows
    const seen: DayBuffer[] = []; // every match day handled this run, for the saved play-by-play
    for (let i = 0; i < MAX_DAYS_PER_RUN; i++) {
      let buf: DayBuffer;
      if (league.open) {
        const o = league.open;
        const text = await store.loadDay(dayKey({ season: o.season, day: o.day, date: o.date, kind: o.kind }));
        if (!text) {
          report.ok = false;
          warnings.push(`The match day of ${o.date} is partly revealed, but its saved results are missing from the hidden "Sim private" tab. Nothing more can be revealed for that day.`);
          return report;
        }
        buf = unpackDayBuffer(renamePackedDay(text));
      } else {
        await applySettings();
        let next: NextDay | undefined;
        try {
          next = league.nextDay();
        } catch (e) {
          warnings.push(e instanceof Error ? e.message : String(e));
          break;
        }
        if (!next) {
          warnings.push(league.season === 0
            ? `No season has started. Set next_season_start on the Settings tab: a Monday, written YYYY-MM-DD.`
            : `Season ${league.season} is over. Set next_season_start on the Settings tab: a Monday after ${league.lastPlayed}, written YYYY-MM-DD.`);
          break;
        }
        if (next.date > today) break; // not yet
        if (!league.run && next.date < today) {
          warnings.push(`Season ${next.season} was due to start on ${next.date}, which has passed without a match day being played. Set a new next_season_start on the Settings tab.`);
          break;
        }
        const key = dayKey({ season: next.season, day: league.day, date: next.date, kind: next.kind });
        const saved = await store.loadDay(key);
        if (saved) {
          buf = unpackDayBuffer(renamePackedDay(saved)); // a run that stopped after saving the day: use it as it is, never simulate it again
        } else {
          buf = league.simulateDay();
          await store.saveDay(key, buf.day, packDayBuffer(buf));
          report.simulated.push(buf.date);
          log(`Simulated ${buf.kind === "playoff" ? "the playoffs" : `season ${buf.season} day ${buf.seasonDay}`} of ${buf.date} (${buf.games.length} games).`);
        }
      }
      lastDay = `${buf.date}, season ${buf.season} ${buf.kind === "playoff" ? "playoffs" : `day ${buf.seasonDay}`}`;
      report.revealed += league.reveal(buf, nowMs, recorder(teams, buf, announcements)).length;
      liveBuf = buf;
      seen.push(buf);
      if (league.open) break; // some of the day's games have not ended yet
    }

    // 4. Publish.
    const directory = buildDirectory(league, prior?.directory);
    const data: PublicData = { version: 1, league: league.toPublicState(), directory };
    const text = JSON.stringify(data);
    if (text !== priorText) {
      writeAtomic(stateFile, text);
      report.changed = true;
    }
    {
      // The play-by-play of every game that has ended, one file per game, committed so the standings page can replay any game
      // later. Only ended games are written (the same rule as the reveal), so nothing here is early. A file is never rewritten.
      for (const buf of seen) {
        const day = buildLiveDay(buf, teams);
        buf.games.forEach((g, i) => {
          if (instantOf(buf.date, g.endSec) > nowMs) return;
          const file = join(opts.dataDir, PLAYS_DIR, playsPath(buf.date, g.startSec, g.awayId, g.homeId));
          if (existsSync(file)) return;
          writeAtomic(file, JSON.stringify(day.games[i]));
          report.changed = true;
        });
      }
    }
    {
      // The revealed games wait here until `announce` has posted them (see announce.ts). Written with the public state, so both agree.
      // A season whose Final has just been revealed has its awards ceremony queued the same way.
      const file = join(opts.dataDir, ANNOUNCE_FILE);
      const before = loadAnnounce(file);
      const after = addPendingAwards(addPending(before, announcements), league.book.seasons, nowMs);
      if (announcements.length || after !== before && JSON.stringify(after) !== JSON.stringify(before)) {
        saveAnnounce(file, after);
        report.changed = true;
      }
    }
    if (opts.siteDataDir) {
      const tables = buildTables(tableSource(league, directory));
      for (const f of siteDataFiles(tables, league, opts.now)) writeAtomic(join(opts.siteDataDir, f.path), f.content);
      writeAtomic(join(opts.siteDataDir, ROSTER_FILE), JSON.stringify(buildRosterPage(teams, league.book, tables, league.schedule())));
      writeAtomic(join(opts.siteDataDir, GRID_FILE), JSON.stringify(buildGrid(league)));
      writeAtomic(join(opts.siteDataDir, ELO_FILE), JSON.stringify(buildElo(league, directory, opts.dataDir, liveBuf && (liveBuf.date === today || league.open) ? liveBuf : undefined)));
    }
    if (opts.siteDataDir) {
      const days = league.schedule();
      if (days.length) {
        writeAtomic(join(opts.siteDataDir, SCHEDULE_FILE), JSON.stringify({ v: 1, days }));
        report.live = true; // the schedule is on the website, which is published again when it changes (the next day's matches appear each morning)
      }
    }
    if (opts.siteDataDir && liveBuf && (liveBuf.date === today || league.open)) {
      writeAtomic(join(opts.siteDataDir, LIVE_FILE), encodeLive(buildLiveDay(liveBuf, teams)));
      report.live = true;
    }
    log(`Revealed ${report.revealed} game(s); public data ${report.changed ? "changed" : "unchanged"}.`);
    return report;
  } catch (e) {
    report.ok = false;
    warnings.push(e instanceof Error ? e.message : String(e));
    return report;
  } finally {
    // 5. The status area. A failure to write it must not hide the real result.
    try {
      await writeStatus(sheets, statusNow());
    } catch (e) {
      log(`Could not write the status area: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
