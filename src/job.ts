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
import { ANNOUNCE_FILE, addPending, addPendingAwards, addPendingDays, dayAnnouncement, loadAnnounce, recorder, saveAnnounce, type Announcement, type DayAnnouncement, type DayStartRow } from "./announce.js";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { instantOf, simNow } from "./clock.js";
import { applySettingsCsv, SETTING_NEXT_START } from "./commandcenter.js";
import { packDayBuffer, unpackDayBuffer } from "./daybuffer.js";
import { needsRename, renameDeep, renamePackedDay, renamePlayFiles, reorderHeadToHead } from "./rename.js";
import { buildTables } from "./export.js";
import { AWARD_RULES, awardRace, type Award, type EventPools } from "./awards.js";
import type { Team } from "./types.js";
import { EVENT_DRAFT_SEC, EVENT_TEAM_IDS, type EventDraft } from "./events.js";
import { buildRosterPage } from "./rosterpage.js";
import { computeElo, eloSite, gameKey, headToHead, idsOf, type PlaysInput } from "./elo.js";
import { buildLiveDay, encodeLive, gateLive, PLAYS_DIR, playsPath, type LiveGame } from "./live.js";
import { League, type DayBuffer, type NextDay, type StandingRow } from "./league.js";
import { BETS_FILE, buildBoard, lockMs, resultsFrom } from "./bets/board.js";
import { publicBook, settle } from "./bets/book.js";
import { BetStore } from "./bets/store.js";
import { CONFIG } from "./config.js";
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
  /** Betting on or off (default: CONFIG.betting.enabled). */
  betting?: boolean;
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
/** The awards race: the top 10 for every award so far, or the last finished season's winners (published to the website only). */
export const RACE_FILE = "award-race.json";
/** Teams that can no longer make the playoffs, for the standings page (published to the website only; see elimination.ts). */
export const ELIMINATED_FILE = "eliminated.json";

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
/** A match day is normally first simulated by the 5 AM Eastern run (see sim.yml's gate). */
const NORMAL_SIM_SEC = 5 * 3600;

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
function buildElo(league: League, directory: ReturnType<typeof buildDirectory>, dataDir: string) {
  const plays: PlaysInput[] = [];
  const root = join(dataDir, PLAYS_DIR);
  if (existsSync(root)) {
    for (const date of readdirSync(root).sort()) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      for (const f of readdirSync(join(root, date))) {
        const m = /^(\d+)-([^-]+)-([^-]+)\.json$/.exec(f);
        if (!m || EVENT_TEAM_IDS.has(m[2]!) || EVENT_TEAM_IDS.has(m[3]!)) continue; // the All-Star game and the Toilet Bowl are not rated
        const game = JSON.parse(readFileSync(join(root, date, f), "utf8")) as LiveGame;
        plays.push({ date, startSec: Number(m[1]), away: m[2]!, home: m[3]!, game, ids: idsOf(game, directory.players) });
      }
    }
  }
  return Object.assign(computeElo(directory.teams.map((t) => t.id), league.book.games, plays), { plays, book: league.book.games });
}

/** `shownBy`: leave out games whose first pitch is after this time (while betting is on, see gateLive). */
function eloSiteOf(res: ReturnType<typeof buildElo>, liveBuf?: DayBuffer, shownBy = Infinity) {
  const rated = (liveBuf?.games ?? []).filter((g) => g.phase !== "exhibition" && instantOf(liveBuf!.date, g.startSec) <= shownBy);
  const live = rated.map((g) => ({ k: g.key, away: g.awayId, home: g.homeId, key: gameKey(liveBuf!.date, g.startSec, g.awayId, g.homeId) }));
  const site = eloSite(res, live);
  const h2h = headToHead(rated.map((g) => ({ k: g.key, away: g.awayId, home: g.homeId, date: liveBuf!.date, startSec: g.startSec, season: g.season })), res.book, res.plays);
  return { ...site, h2h };
}

export async function runJob(opts: JobOptions): Promise<JobReport> {
  const log = opts.log ?? (() => {});
  const { sheets } = opts;
  const betting = opts.betting ?? CONFIG.betting.enabled;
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
    const annFileEarly = loadAnnounce(join(opts.dataDir, ANNOUNCE_FILE));
    const dayStarts = new Map<string, DayStartRow[]>(); // regular days begun this run: the table before their first game
    const dayEnds = new Map<string, StandingRow[]>(); // regular days that reached their standings time this run: the table then
    const standingsAt = (date: string): number => instantOf(date, CONFIG.dayStandingsSec);
    const startRows = (rows: StandingRow[]): DayStartRow[] => rows.map((r) => ({ id: r.teamId, seed: r.seed, w: r.w, l: r.l }));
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
        // Before 5 AM a match day is only simulated if it is the season's last regular day, whose All-Star and Toilet Bowl
        // drafts are made at 1 AM (the other days keep their usual early-morning simulation, so roster edits up to then count).
        if (next.date === today && simNow(nowMs).sec < NORMAL_SIM_SEC && !league.isLastRegularDay(next)) break;
        if (next.date === today && simNow(nowMs).sec < EVENT_DRAFT_SEC) break;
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
      if (buf.events) league.setEvents(buf.events); // the All-Star and Toilet Bowl drafts are public once made
      lastDay = `${buf.date}, season ${buf.season} ${buf.kind === "playoff" ? "playoffs" : `day ${buf.seasonDay}`}`;
      const onGame = recorder(teams, buf, announcements);
      if (buf.kind === "regular") {
        if (!league.open) dayStarts.set(buf.date, startRows(league.standings())); // nothing of this day is revealed yet
        // The end-of-day standings: the table at the standings time, before any later game goes in.
        const cutoff = standingsAt(buf.date), id = `day|${buf.date}`;
        if (nowMs >= cutoff && !annFileEarly.posted[id] && !(annFileEarly.pendingDays ?? []).some((d) => d.id === id)) {
          report.revealed += league.reveal(buf, cutoff, onGame).length;
          dayEnds.set(buf.date, league.standings());
        }
      }
      report.revealed += league.reveal(buf, nowMs, onGame).length;
      liveBuf = buf;
      seen.push(buf);
      if (league.open) break; // some of the day's games have not ended yet
    }

    // A match day whose last game ended before its standings time is finished before that time comes, so no later run
    // handles it in the loop above. Pick it up here once its standings time has passed.
    const lateDays: DayBuffer[] = [];
    if (!league.open && league.day > 0 && !seen.some((b) => b.date === today)) {
      const cutoff = standingsAt(today), id = `day|${today}`;
      if (nowMs >= cutoff && !annFileEarly.posted[id] && !(annFileEarly.pendingDays ?? []).some((d) => d.id === id)) {
        const text = await store.loadDay(dayKey({ season: league.season, day: league.day - 1, date: today, kind: "regular" }));
        if (text) {
          const buf = unpackDayBuffer(renamePackedDay(text));
          if (buf.kind === "regular" && buf.date === today) { dayEnds.set(buf.date, league.standings()); lateDays.push(buf); }
        }
      }
    }

    // 4. Publish.
    let eloCache: ReturnType<typeof buildElo> | undefined;
    const directory = buildDirectory(league, prior?.directory);
    const data: PublicData = { version: 1, league: league.toPublicState(), directory };
    const eloRes = (): ReturnType<typeof buildElo> => (eloCache ??= buildElo(league!, directory, opts.dataDir));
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
      let after = addPendingAwards(addPending(before, announcements), league.book.seasons, nowMs);
      // The standings post of each regular day that reached its standings time this run, against the table when the day began.
      const days: DayAnnouncement[] = [];
      for (const buf of [...seen, ...lateDays]) {
        const end = dayEnds.get(buf.date);
        if (!end) continue;
        const start = dayStarts.get(buf.date) ?? (before.dayStart?.date === buf.date ? before.dayStart.rows : undefined)
          ?? (buf.seasonDay > 1 ? startRows(league.standingsBeforeDay(buf.day)) : undefined);
        days.push(dayAnnouncement(buf, teams, buf.seasonDay > 1 ? start : undefined, end, eloRes().games, standingsAt(buf.date)));
      }
      after = addPendingDays(after, days);
      // The table when the day in progress began, kept until its standings post is made.
      const open = [...seen].reverse().find((b) => b.kind === "regular" && !dayEnds.has(b.date) && dayStarts.has(b.date));
      if (open) after = { ...after, dayStart: { date: open.date, rows: dayStarts.get(open.date)! } };
      else if (after.dayStart && (days.some((d) => d.date === after.dayStart!.date))) { const { dayStart: _d, ...rest } = after; after = rest; }
      if (announcements.length || JSON.stringify(after) !== JSON.stringify(before)) {
        saveAnnounce(file, after);
        report.changed = true;
      }
    }
    if (opts.siteDataDir) {
      const tables = buildTables(tableSource(league, directory));
      for (const f of siteDataFiles(tables, league, opts.now)) writeAtomic(join(opts.siteDataDir, f.path), f.content);
      writeAtomic(join(opts.siteDataDir, ROSTER_FILE), JSON.stringify(buildRosterPage(teams, league.book, tables, league.schedule())));
      writeAtomic(join(opts.siteDataDir, GRID_FILE), JSON.stringify(buildGrid(league)));
      writeAtomic(join(opts.siteDataDir, ELIMINATED_FILE), JSON.stringify({ v: 1, teams: league.eliminated() }));
      writeAtomic(join(opts.siteDataDir, RACE_FILE), JSON.stringify(raceSite(league, teams, opts.now)));
      writeAtomic(join(opts.siteDataDir, ELO_FILE), JSON.stringify(eloSiteOf(eloRes(), liveBuf && (liveBuf.date === today || league.open) ? liveBuf : undefined, betting ? nowMs + lockMs() : Infinity)));
    }
    if (opts.siteDataDir) {
      const days = league.schedule();
      if (days.length) {
        // probable starters go out by name (the page has no player list)
        const nameOf = new Map(teams.flatMap((t) => t.players.map((p) => [p.id, p.name] as const)));
        const named = days.map((d) => ({ ...d, games: d.games.map((g) => g.asp || g.hsp ? { ...g, asp: nameOf.get(g.asp ?? "") ?? "", hsp: nameOf.get(g.hsp ?? "") ?? "" } : g) }));
        writeAtomic(join(opts.siteDataDir, SCHEDULE_FILE), JSON.stringify({ v: 1, days: named }));
        report.live = true; // the schedule is on the website, which is published again when it changes (the next day's matches appear each morning)
      }
    }
    if (opts.siteDataDir && liveBuf && (liveBuf.date === today || league.open)) {
      writeAtomic(join(opts.siteDataDir, LIVE_FILE), encodeLive(betting ? gateLive(buildLiveDay(liveBuf, teams), nowMs, lockMs()) : buildLiveDay(liveBuf, teams)));
      report.live = true;
    }
    if (betting) {
      // A problem with the bets never stops the league: it is reported, and the next run tries again.
      try {
        const bets = new BetStore(sheets);
        await bets.ensure();
        const book = await bets.load();
        const settled = settle(book, resultsFrom(league, opts.dataDir, directory.players), nowMs);
        await bets.addResults(settled);
        if (opts.siteDataDir) { writeAtomic(join(opts.siteDataDir, BETS_FILE), JSON.stringify({ ...buildBoard(league, liveBuf, nowMs), ...publicBook(book) })); report.live = true; }
        if (settled.length) log(`Settled ${settled.length} bet(s).`);
      } catch (e) {
        warnings.push(`Betting: ${e instanceof Error ? e.message : String(e)}`);
      }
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

/**
 * What the awards page shows above the past seasons: while a season is on (playoffs included), every award's top 10 so far; once
 * its Final is over, that season's winners and the next five, until the next season starts.
 */
export function raceSite(league: League, teams: Team[], now: Date): { v: 1; at: string; season: number; final: boolean; rules: typeof AWARD_RULES; awards: Award[]; events?: EventPools & { date?: string }; drafts?: EventDraft[] } | { v: 1; at: string; season: 0; final: false; rules: typeof AWARD_RULES; awards: [] } {
  const at = now.toISOString();
  const run = league.run;
  if (run) {
    const race = awardRace({ season: run.season, book: league.book, teams, standings: league.standings() });
    const date = league.lastRegularDate();
    return { v: 1, at, season: run.season, final: false, rules: AWARD_RULES, awards: race.awards,
      ...(run.events ? { drafts: run.events } : race.events ? { events: { ...race.events, ...(date ? { date } : {}) } } : {}) };
  }
  const last = [...league.book.seasons].reverse().find((s) => s.awards);
  if (last?.awards) return { v: 1, at, season: last.season, final: true, rules: AWARD_RULES, awards: last.awards.awards };
  return { v: 1, at, season: 0, final: false, rules: AWARD_RULES, awards: [] };
}
