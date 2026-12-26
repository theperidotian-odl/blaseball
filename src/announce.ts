// Discord announcements: one post per finished game, sent by the hourly job through a webhook.
//
// How it works. When the job reveals a game (league.reveal), it also records an Announcement for it: only data that is public
// at that moment (the score, the pitchers, the best hitters, the standings just before and just after that one game, the series
// status in the playoffs). Announcements wait in data/announce.json until they are posted; `announce` (this file) sends them,
// oldest end time first, and moves each one to the "posted" list once Discord has accepted it. Nothing here ever reads the
// private sheet, and the webhook address is only ever read from an environment variable and never printed.
//
// The wording is not decided here: messages are built from data/discord-template.json (see renderGame).

import { EVENTS } from "./events.js";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { CONFIG } from "./config.js";
import { instantOf } from "./clock.js";
import type { DayBuffer, GameRecord, StandingRow } from "./league.js";
import type { Award, SeasonAwards } from "./awards.js";
import type { Team } from "./types.js";

// ---- What is recorded for each game ------------------------------------------------------------------------------------

export interface PitchingLine { team: "away" | "home"; name: string; number?: number; decision: "W" | "L" | ""; outs: number; h: number; r: number; k: number; bb: number; pc?: number }
export interface FielderLine { team: "away" | "home"; name: string; number?: number; outs: number }

export interface HitterLine { team: "away" | "home"; name: string; number?: number; ab: number; h: number; hr: number; rbi: number }

export interface Announcement {
  /** The game's unique key. A game is posted at most once under this id. */
  id: string;
  /** When the game ended (UTC milliseconds): its reveal time. */
  endMs: number;
  season: number;
  /** "exhibition": the All-Star game or the Toilet Bowl (round holds its name). */
  phase: "regular" | "playoff" | "exhibition";
  date: string;
  startSec: number;
  round?: string;
  gameNo?: number;
  away: { id: string; name: string; score: number };
  home: { id: string; name: string; score: number };
  /** Starting pitchers; the decision (W or L) goes to the starter of the winning or losing team. */
  awayStarter: { name: string; number?: number; decision: "W" | "L" | "" };
  homeStarter: { name: string; number?: number; decision: "W" | "L" | "" };
  /** The best hitters of each team, ranked by home runs, then hits, then RBI (only batters with a hit). */
  hitters: HitterLine[];
  /** Regular season: the table just before and just after this one game. */
  standings?: { away: StandingMove; home: StandingMove };
  /** Playoffs: the series after this game. */
  series?: { bestOf: number; awayWins: number; homeWins: number; over: boolean };
  /** Runs per half inning (away[0] = top of the 1st). The home team's last entry is absent when it did not bat. Recorded from 2026-12-07. */
  lineScore?: { away: number[]; home: number[] };
  /** Every pitcher who pitched, per team, in order of appearance. Recorded from 2026-12-07. */
  pitching?: PitchingLine[];
  /** Each team's best fielder: the most outs made in the field (a double play counts both outs). Recorded from 2026-12-07. */
  fielders?: FielderLine[];
  /** Concessions: who ate what in this game (concessions.ts). */
  eaten?: { team: "away" | "home"; name: string; number?: number; item: string; emoji: string; as?: string; tummy?: 1 };
}

export interface StandingMove { recordBefore: string; recordAfter: string; rankBefore: number; rankAfter: number }

/** The most hitters kept per team in a recorded announcement (the template's setting picks how many are shown). */
const KEEP_HITTERS = 5;
const HITS = new Set(["1B", "2B", "3B", "HR"]);

/** The one game's batting lines, best first. */
function hittersOf(g: GameRecord, names: Map<string, string>, nums: Map<string, number>, side: Map<string, "away" | "home">): HitterLine[] {
  const lines = new Map<string, HitterLine>();
  for (const ev of g.result.events) {
    if (ev.outcome === "EVENT" || ev.outcome === "SB" || ev.outcome === "CS") continue;
    const team = side.get(ev.batterId);
    if (!team) continue;
    const num = nums.get(ev.batterId);
    const l = lines.get(ev.batterId) ?? { team, name: names.get(ev.batterId) ?? ev.batterId, ...(num !== undefined ? { number: num } : {}), ab: 0, h: 0, hr: 0, rbi: 0 };
    lines.set(ev.batterId, l);
    if (ev.outcome !== "BB") l.ab++;
    if (HITS.has(ev.outcome)) l.h++;
    if (ev.outcome === "HR") l.hr++;
    if (ev.outcome !== "DP") l.rbi += ev.scored.length; // as the stats tables count RBI
  }
  const out: HitterLine[] = [];
  for (const t of ["away", "home"] as const) {
    out.push(...[...lines.values()].filter((l) => l.team === t && l.h > 0)
      .sort((a, b) => b.hr - a.hr || b.h - a.h || b.rbi - a.rbi || a.name.localeCompare(b.name))
      .slice(0, KEEP_HITTERS));
  }
  return out;
}

/** Each pitcher's line in this one game. */
function pitchingOf(g: GameRecord, names: Map<string, string>, nums: Map<string, number>, side: Map<string, "away" | "home">, winner: string): PitchingLine[] {
  const lines = new Map<string, PitchingLine>();
  for (const ev of g.result.events) {
    const team = side.get(ev.pitcherId) ?? (ev.half === "top" ? "home" : "away");
    const num = nums.get(ev.pitcherId);
    let l = lines.get(ev.pitcherId);
    if (!l) {
      const dec: PitchingLine["decision"] = ev.pitcherId === (team === "away" ? g.awayStarterId : g.homeStarterId) && winner !== "" ? (winner === team ? "W" : "L") : "";
      l = { team, name: names.get(ev.pitcherId) ?? ev.pitcherId, ...(num !== undefined ? { number: num } : {}), decision: dec, outs: 0, h: 0, r: 0, k: 0, bb: 0, pc: 0 };
      lines.set(ev.pitcherId, l);
    }
    l.outs += Math.max(0, ev.outsAfter - ev.outsBefore);
    l.pc = (l.pc ?? 0) + (ev.pitches?.length ?? 0);
    l.r += ev.scored.length;
    if (HITS.has(ev.outcome)) l.h++;
    if (ev.outcome === "K") l.k++;
    if (ev.outcome === "BB") l.bb++;
  }
  return [...lines.values()];
}

/** Each team's fielder with the most outs made (ties: the one who made his first out earlier). */
function fieldersOf(g: GameRecord, names: Map<string, string>, nums: Map<string, number>, side: Map<string, "away" | "home">): FielderLine[] {
  const outs = new Map<string, number>();
  for (const ev of g.result.events) if (ev.fielderId) outs.set(ev.fielderId, (outs.get(ev.fielderId) ?? 0) + Math.max(1, ev.outsAfter - ev.outsBefore));
  const out: FielderLine[] = [];
  for (const t of ["away", "home"] as const) {
    let best: [string, number] | undefined;
    for (const [id, n] of outs) if (side.get(id) === t && (!best || n > best[1])) best = [id, n];
    if (best) { const num = nums.get(best[0]); out.push({ team: t, name: names.get(best[0]) ?? best[0], ...(num !== undefined ? { number: num } : {}), outs: best[1] }); }
  }
  return out;
}

/** Series status after `g`: from the playoff games of this match day that ended up to and including it. */
function seriesAfter(g: GameRecord, buf: DayBuffer): NonNullable<Announcement["series"]> {
  const bestOf = CONFIG.playoffs.bestOf[(CONFIG.playoffs.roundNames as readonly string[]).indexOf(g.round ?? "")] ?? 0;
  let awayWins = 0, homeWins = 0;
  for (const x of buf.games) {
    if (x.phase !== "playoff" || x.round !== g.round) continue;
    if (!((x.homeId === g.homeId && x.awayId === g.awayId) || (x.homeId === g.awayId && x.awayId === g.homeId))) continue;
    if (x.endSec < g.endSec || (x.endSec === g.endSec && x.key <= g.key)) {
      const winner = x.homeScore > x.awayScore ? x.homeId : x.awayId;
      if (winner === g.awayId) awayWins++; else homeWins++;
    }
  }
  return { bestOf, awayWins, homeWins, over: bestOf > 0 && Math.max(awayWins, homeWins) >= Math.ceil(bestOf / 2) };
}

/**
 * The hook to give league.reveal: it records an Announcement for every game as it goes in. `buf` is the match day being revealed.
 * Everything in an announcement is already public at that moment (the game is revealed).
 */
export function recorder(teams: Team[], buf: DayBuffer, into: Announcement[]): (g: GameRecord, before: StandingRow[], after: StandingRow[]) => void {
  const name = new Map<string, string>(), num = new Map<string, number>(), teamName = new Map<string, string>();
  for (const t of teams) { teamName.set(t.id, t.name); for (const p of t.players) { name.set(p.id, p.name); if (p.number !== undefined) num.set(p.id, p.number); } }
  for (const ev of EVENTS) for (const t of ev.teams) teamName.set(t.id, t.name);
  const starter = (id: string, d: "W" | "L" | ""): Announcement["awayStarter"] => ({ name: name.get(id) ?? id, ...(num.has(id) ? { number: num.get(id)! } : {}), decision: d });
  return (g, before, after) => {
    const side = new Map<string, "away" | "home">();
    for (const id of [...g.awayLineup, g.awayStarterId]) side.set(id, "away");
    for (const id of [...g.homeLineup, g.homeStarterId]) side.set(id, "home");
    const winner = g.homeScore === g.awayScore ? "" : g.homeScore > g.awayScore ? "home" : "away";
    const a: Announcement = {
      id: g.key,
      endMs: instantOf(g.date, g.endSec),
      season: g.season, phase: g.phase, date: g.date, startSec: g.startSec,
      ...(g.round ? { round: g.round } : {}), ...(g.gameNo ? { gameNo: g.gameNo } : {}),
      away: { id: g.awayId, name: teamName.get(g.awayId) ?? g.awayId, score: g.awayScore },
      home: { id: g.homeId, name: teamName.get(g.homeId) ?? g.homeId, score: g.homeScore },
      awayStarter: starter(g.awayStarterId, winner === "" ? "" : winner === "away" ? "W" : "L"),
      homeStarter: starter(g.homeStarterId, winner === "" ? "" : winner === "home" ? "W" : "L"),
      hitters: hittersOf(g, name, num, side),
      lineScore: { away: [...g.result.lineScore.away], home: [...g.result.lineScore.home] },
      pitching: pitchingOf(g, name, num, side, winner),
      fielders: fieldersOf(g, name, num, side),
      ...(g.eaten ? { eaten: { team: side.get(g.eaten.p) ?? "home", name: name.get(g.eaten.p) ?? g.eaten.p, ...(num.has(g.eaten.p) ? { number: num.get(g.eaten.p)! } : {}), item: g.eaten.item, emoji: g.eaten.emoji, ...(g.eaten.as ? { as: g.eaten.as } : {}), ...(g.eaten.tummy ? { tummy: 1 as const } : {}) } } : {}),
    };
    if (g.phase === "regular") {
      const move = (id: string): StandingMove => {
        const b = before.find((r) => r.teamId === id), f = after.find((r) => r.teamId === id);
        return { recordBefore: b ? `${b.w}-${b.l}` : "0-0", recordAfter: f ? `${f.w}-${f.l}` : "0-0", rankBefore: b?.seed ?? 0, rankAfter: f?.seed ?? 0 };
      };
      a.standings = { away: move(g.awayId), home: move(g.homeId) };
    } else if (g.phase === "playoff") {
      a.series = seriesAfter(g, buf);
    }
    into.push(a);
  };
}

// ---- The ledger ----------------------------------------------------------------------------------------------------------

/** data/announce.json. Everything in it is already revealed, so it is safe in the public repository. */
export interface AnnounceFile {
  v: 1;
  /** Game id -> when it was posted (ISO time). A game in here is never posted again. */
  posted: Record<string, string>;
  /** Revealed games waiting to be posted. */
  pending: Announcement[];
  /** Awards ceremonies waiting to be posted (one per season, after the Final). Posted after the games. */
  pendingAwards?: AwardsAnnouncement[];
  /** End-of-match-day standings posts waiting to be posted. Posted after the day's games. */
  pendingDays?: DayAnnouncement[];
  /** The standings when the match day in progress began (one day at a time). */
  dayStart?: DayStart;
}

/** A team's place in the standings, kept at the start of a match day so the day's movement can be told once it is over. */
export interface DayStartRow { id: string; seed: number; w: number; l: number }
export interface DayStart { date: string; rows: DayStartRow[] }

/** One team's line in the end-of-match-day standings post. `rankBefore` is absent on a season's first day (no table yet). */
export interface DayTeamLine { id: string; name: string; rankBefore?: number; rankAfter: number; w: number; l: number; dayW: number; dayL: number; eloBefore: number; eloAfter: number }
/** The standings at the day's standings time (4:20 PM Eastern, the commissioner's choice), posted then. Games still going are left out. Id "day|<date>". */
export interface DayAnnouncement { id: string; endMs: number; season: number; seasonDay: number; date: string; cut: number; teams: DayTeamLine[] }

/** One season's awards ceremony. Its id ("awards|s<season>") sits in `posted` once Discord has accepted it. */
export interface AwardsAnnouncement { id: string; endMs: number; season: number; awards: SeasonAwards }

export const ANNOUNCE_FILE = "announce.json";

export function loadAnnounce(path: string): AnnounceFile {
  if (!existsSync(path)) return { v: 1, posted: {}, pending: [] };
  const f = JSON.parse(readFileSync(path, "utf8")) as AnnounceFile;
  return { v: 1, posted: f.posted ?? {}, pending: f.pending ?? [], ...(f.pendingAwards?.length ? { pendingAwards: f.pendingAwards } : {}),
    ...(f.pendingDays?.length ? { pendingDays: f.pendingDays } : {}), ...(f.dayStart ? { dayStart: f.dayStart } : {}) };
}

export function saveAnnounce(path: string, f: AnnounceFile): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(f));
  renameSync(tmp, path);
}

/** Adds newly revealed games to the waiting list. A game already waiting or already posted is left alone. */
export function addPending(f: AnnounceFile, items: Announcement[]): AnnounceFile {
  const have = new Set([...Object.keys(f.posted), ...f.pending.map((p) => p.id)]);
  const add = items.filter((a) => !have.has(a.id));
  return { ...f, pending: [...f.pending, ...add].sort(byEnd) };
}

/** Adds the ceremonies of seasons that now have awards and are neither waiting nor posted. */
export function addPendingAwards(f: AnnounceFile, seasons: { season: number; awards?: SeasonAwards }[], endMs: number): AnnounceFile {
  const have = new Set([...Object.keys(f.posted), ...(f.pendingAwards ?? []).map((p) => p.id)]);
  const add = seasons.filter((s) => s.awards && !have.has(`awards|s${s.season}`)).map((s): AwardsAnnouncement => ({ id: `awards|s${s.season}`, endMs, season: s.season, awards: s.awards! }));
  return add.length ? { ...f, pendingAwards: [...(f.pendingAwards ?? []), ...add].sort((a, b) => a.season - b.season) } : f;
}

/** Adds end-of-day standings posts that are neither waiting nor posted. */
export function addPendingDays(f: AnnounceFile, days: DayAnnouncement[]): AnnounceFile {
  const have = new Set([...Object.keys(f.posted), ...(f.pendingDays ?? []).map((p) => p.id)]);
  const add = days.filter((d) => !have.has(d.id));
  return add.length ? { ...f, pendingDays: [...(f.pendingDays ?? []), ...add].sort((a, b) => a.endMs - b.endMs) } : f;
}

/** Elo before and after a team's games of one day, from the ratings' game list (keys start with "<date>/"). */
export interface EloGame { key: string; away: string; home: string; awayPre: number; homePre: number; awayPost: number; homePost: number }

/**
 * The end-of-day post for a finished regular-season day. `start` is the table when the day began (absent on a season's first
 * day, when there is no table yet), `end` the table after its last game, `elo` every rated game (only this day's are used).
 */
export function dayAnnouncement(buf: DayBuffer, teams: Team[], start: DayStartRow[] | undefined, end: StandingRow[], elo: EloGame[], cutoffMs: number, cut = CONFIG.playoffs.teams): DayAnnouncement {
  const name = new Map(teams.map((t) => [t.id, t.name]));
  const day = new Map<string, { w: number; l: number }>();
  const ended = buf.games.filter((g) => g.phase === "regular" && instantOf(g.date, g.endSec) <= cutoffMs); // a game still going at the cutoff is left out
  const keys = new Set(ended.map((g) => `${buf.date}/${g.startSec}-${g.awayId}-${g.homeId}`));
  for (const g of ended) {
    if (g.homeScore === g.awayScore) continue;
    const win = g.homeScore > g.awayScore ? g.homeId : g.awayId, lose = win === g.homeId ? g.awayId : g.homeId;
    day.set(win, { w: (day.get(win)?.w ?? 0) + 1, l: day.get(win)?.l ?? 0 });
    day.set(lose, { w: day.get(lose)?.w ?? 0, l: (day.get(lose)?.l ?? 0) + 1 });
  }
  const first = new Map<string, number>(), last = new Map<string, number>();
  for (const e of elo) {
    if (!keys.has(e.key)) continue;
    if (!first.has(e.away)) first.set(e.away, e.awayPre);
    if (!first.has(e.home)) first.set(e.home, e.homePre);
    last.set(e.away, e.awayPost); last.set(e.home, e.homePost);
  }
  const before = new Map((start ?? []).map((r) => [r.id, r]));
  const lines = [...end].sort((a, b) => a.seed - b.seed).map((r): DayTeamLine => ({
    id: r.teamId, name: name.get(r.teamId) ?? r.teamId,
    ...(start && before.has(r.teamId) ? { rankBefore: before.get(r.teamId)!.seed } : {}),
    rankAfter: r.seed, w: r.w, l: r.l, dayW: day.get(r.teamId)?.w ?? 0, dayL: day.get(r.teamId)?.l ?? 0,
    eloBefore: Math.round(first.get(r.teamId) ?? last.get(r.teamId) ?? 1500), eloAfter: Math.round(last.get(r.teamId) ?? first.get(r.teamId) ?? 1500),
  }));
  return { id: `day|${buf.date}`, endMs: cutoffMs, season: buf.season, seasonDay: buf.seasonDay, date: buf.date, cut, teams: lines };
}

/** The standings page on the site. */
export function standingsLink(siteUrl: string): string {
  return `${siteUrl.replace(/\/+$/, "")}/standings.html`;
}

/** One embed: every team in standings order, how far it moved over the day, its record, the day's games and its Elo. */
export function renderDay(d: DayAnnouncement, t: Template): Embed {
  const emoji = t.emoji ?? {};
  const signed = (n: number): string => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "±0");
  const move = (x: DayTeamLine): string => {
    if (x.rankBefore === undefined) return "";
    const n = x.rankBefore - x.rankAfter;
    return n > 0 ? `⬆️${n} ` : n < 0 ? `⬇️${-n} ` : "➖ ";
  };
  const lines: string[] = [];
  for (const x of d.teams) {
    const e = emoji[x.id] ? `${emoji[x.id]} ` : "";
    lines.push(`${move(x)}**${x.rankAfter}.** ${e}${x.name} **${x.w}-${x.l}** (${x.dayW}-${x.dayL} today) · Elo ${x.eloAfter} (${signed(x.eloAfter - x.eloBefore)})`);
    if (x.rankAfter === d.cut && d.teams.length > d.cut) lines.push("━━━━━ 🎟️ Playoff line ━━━━━");
  }
  const named = (x: DayTeamLine): string => `${emoji[x.id] ? `${emoji[x.id]} ` : ""}${x.name}`;
  const into = d.teams.filter((x) => x.rankBefore !== undefined && x.rankBefore > d.cut && x.rankAfter <= d.cut);
  const out = d.teams.filter((x) => x.rankBefore !== undefined && x.rankBefore <= d.cut && x.rankAfter > d.cut);
  if (into.length || out.length) lines.push("");
  if (into.length) lines.push(`🎟️ Into the top ${d.cut}: ${into.map(named).join(", ")}`);
  if (out.length) lines.push(`🚪 Out of the top ${d.cut}: ${out.map(named).join(", ")}`);
  return {
    title: clip(`📊 Standings after Day ${d.seasonDay} (Season ${d.season})`, LIMITS.title),
    description: clip(lines.join("\n"), LIMITS.description),
    url: standingsLink(t.siteUrl),
  };
}

const byEnd = (a: Announcement, b: Announcement): number => a.endMs - b.endMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// ---- The template --------------------------------------------------------------------------------------------------------

export interface GameTemplate {
  title: string;
  /** One line each. A line with a field that has no value for this game (for example no series in a regular-season game) is left out. */
  lines: string[];
  /** Embed colour as a number (optional). */
  color?: number;
}

export interface Template {
  /** How many hitters per team to show (the rule that picks them is fixed: home runs, hits, RBI). */
  topHittersPerTeam: number;
  /** The game page's link: the site address and the page. */
  siteUrl: string;
  /** One hitter, for the {hitters} field; hitters are joined with new lines. */
  hitterLine: string;
  regular: GameTemplate;
  playoff: GameTemplate;
  /** The All-Star game and the Toilet Bowl. Optional: without it DEFAULT_EXHIBITION_TEMPLATE is used. */
  exhibition?: GameTemplate;
  /** One pitcher, for the {awayPitching} and {homePitching} fields (optional; the default is below). */
  pitcherLine?: string;
  /** A team's best fielder, for {awayFielder} and {homeFielder} (optional; the default is below). */
  fielderLine?: string;
  /** Who ate in this game, for the {concessions} field (optional; the default is below). */
  concessionLine?: string;
  /** The awards ceremony post. Optional: without it the built-in wording below is used. */
  awards?: AwardsTemplate;
  /** Each team's emoji by team id, for the emoji line score. Not in the template file: read from site/branding.json when posting. */
  emoji?: Record<string, string>;
}

export interface AwardsTemplate {
  title: string;
  /** Opening line (may use {season}). */
  intro: string;
  /** One per major award (MVP, Bly Bloung, Rookie of the Year): fields {award} {name} {numbered} {team} {pos} {line} {finalists}. */
  majorLine: string;
  /** One per Silver Slugger and per Gold Glove: fields {award} {pos} {name} {numbered} {team}. */
  positionLine: string;
  color?: number;
}

export const DEFAULT_EXHIBITION_TEMPLATE: GameTemplate = {
  title: "{round}: {away} @ {home}",
  lines: ["{emojiLineScore}", "{awayEmoji} **{away}** {awayEmoji}", "{awayPitching}", "{awayHitters}", "{awayFielder}",
    "{homeEmoji} **{home}** {homeEmoji}", "{homePitching}", "{homeHitters}", "{homeFielder}"],
};

export const DEFAULT_AWARDS_TEMPLATE: AwardsTemplate = {
  title: "Season {season} Awards Ceremony",
  intro: "The Final is over. The league honours its best.",
  majorLine: "**{award}:** {numbered}, {team} ({line}). Also: {finalists}",
  positionLine: "{award} {pos}: {numbered}, {team}",
};

export const TEMPLATE_FILE = "discord-template.json";

export const FIELDS = [
  "away", "home", "awayScore", "homeScore", "awayId", "homeId", "date", "time", "season", "round", "gameNo",
  "awayStarter", "homeStarter", "awayDecision", "homeDecision", "winnerPitcher", "loserPitcher", "winner", "loser",
  "awayStarterNumber", "homeStarterNumber", "awayStarterNumbered", "homeStarterNumbered", "winnerPitcherNumbered", "loserPitcherNumbered",
  "awayHitters", "homeHitters", "hitters",
  "awayRecord", "homeRecord", "awayRecordBefore", "homeRecordBefore", "awayRankBefore", "homeRankBefore", "awayRankAfter", "homeRankAfter", "awayRankChange", "homeRankChange",
  "awaySeriesWins", "homeSeriesWins", "seriesBestOf", "seriesOver", "link",
  "awayEmoji", "homeEmoji", "emojiLineScore", "awayPitching", "homePitching", "awayFielder", "homeFielder", "concessions",
] as const;
export const DEFAULT_CONCESSION_LINE = "{food} {numbered} ate {aItem}.{tummy}";
const CONCESSION_FIELDS = ["food", "name", "number", "numbered", "team", "emoji", "item", "aItem", "tummy"];
export const DEFAULT_PITCHER_LINE = "{numbered}{decision}: {pc} pitches, {h} H, {r} R, {k} K, {bb} BB";
export const DEFAULT_FIELDER_LINE = "{numbered}: {outs} outs";
const PITCHER_FIELDS = ["name", "number", "numbered", "team", "emoji", "decision", "ip", "pc", "h", "r", "k", "bb"];
const FIELDER_FIELDS = ["name", "number", "numbered", "team", "emoji", "outs"];
const HITTER_FIELDS = ["name", "number", "numbered", "team", "emoji", "ab", "h", "hr", "rbi"];
/** A name with the jersey number in front ("#13 Ryann Gaines"), or just the name when there is no number. */
const numbered = (name: string, n: number | undefined): string => (n === undefined ? name : `#${n} ${name}`);

const PLACEHOLDER = /\{([A-Za-z]+)\}/g;

export function loadTemplate(path: string): Template {
  const t = JSON.parse(readFileSync(path, "utf8")) as Template;
  const bad = templateProblems(t);
  if (bad.length) throw new Error(`The Discord template ${path} has problems: ${bad.join("; ")}`);
  return t;
}

export function templateProblems(t: Template): string[] {
  const out: string[] = [];
  const check = (what: string, text: string, allowed: readonly string[]): void => {
    for (const m of text.matchAll(PLACEHOLDER)) if (!allowed.includes(m[1]!)) out.push(`${what} uses an unknown field {${m[1]}}`);
  };
  if (!Number.isInteger(t.topHittersPerTeam) || t.topHittersPerTeam < 0 || t.topHittersPerTeam > KEEP_HITTERS) out.push(`topHittersPerTeam must be a whole number from 0 to ${KEEP_HITTERS}`);
  if (typeof t.siteUrl !== "string" || !/^https:\/\//.test(t.siteUrl)) out.push("siteUrl must start with https://");
  check("hitterLine", t.hitterLine ?? "", HITTER_FIELDS);
  check("pitcherLine", t.pitcherLine ?? "", PITCHER_FIELDS);
  check("fielderLine", t.fielderLine ?? "", FIELDER_FIELDS);
  check("concessionLine", t.concessionLine ?? "", CONCESSION_FIELDS);
  if (t.awards) {
    const aw = t.awards;
    check("awards title", aw.title ?? "", ["season"]);
    check("awards intro", aw.intro ?? "", ["season"]);
    check("awards majorLine", aw.majorLine ?? "", ["award", "name", "numbered", "team", "pos", "line", "finalists", "season"]);
    check("awards positionLine", aw.positionLine ?? "", ["award", "pos", "name", "numbered", "team", "season"]);
  }
  for (const k of ["regular", "playoff"] as const) {
    const g = t[k];
    if (!g || typeof g.title !== "string" || !Array.isArray(g.lines)) { out.push(`${k} needs a title and lines`); continue; }
    check(`${k} title`, g.title, FIELDS);
    g.lines.forEach((l, i) => check(`${k} line ${i + 1}`, l, FIELDS));
  }
  return out;
}

/** The link to one game's page on the site (see site/game.html). */
export function gameLink(siteUrl: string, a: Announcement): string {
  const q = new URLSearchParams({ d: a.date, s: String(a.startSec), a: a.away.id, h: a.home.id });
  return `${siteUrl.replace(/\/+$/, "")}/game.html#${q.toString()}`;
}

const sign = (n: number): string => (n > 0 ? `+${n}` : String(n));

// ---- The emoji line score ------------------------------------------------------------------------------------------------
//
//   🏟|1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣8️⃣9️⃣|➕➕🇼
//   🍁|⬜⬜⬜⬜2️⃣⬜⬜⬜⬜|0️⃣2️⃣✅
//   🌉|⬜⬜⬜⬜⬜⬜1️⃣⬜💤|0️⃣1️⃣❌
//
// A scoreless half is ⬜ and a half that was not played (the home team leading after the top of the last inning) is 💤.
// Inning headers run 1 to 9, then 🔟 for the 10th, then start again at 1️⃣ for the 11th (the commissioner's choice).
// Runs of 10 in a half are 🔟; anything else, and the totals, are written digit by digit in keycaps (12 runs = 1️⃣2️⃣).

const KEYCAP = ["0️⃣", "1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣", "9️⃣"];
const keycaps = (n: number): string => (n === 10 ? "🔟" : [...String(n)].map((d) => KEYCAP[Number(d)]).join(""));
const inningHead = (i: number): string => (i % 10 === 0 ? "🔟" : KEYCAP[i % 10]!);
/** A run total, always at least two keycaps (2 runs = 0️⃣2️⃣), so totals line up whatever the score. */
const total = (n: number): string => [...String(n).padStart(2, "0")].map((d) => KEYCAP[Number(d)]).join("");

export function emojiLineScore(a: Announcement, emoji: Record<string, string> = {}): string {
  const aw = a.away.score > a.home.score, hw = a.home.score > a.away.score;
  const mark = (won: boolean, lost: boolean): string => (won ? "✅" : lost ? "❌" : "➖");
  const ea = emoji[a.away.id] ?? a.away.id, eh = emoji[a.home.id] ?? a.home.id;
  if (!a.lineScore) return `${ea}|${total(a.away.score)}${mark(aw, hw)}\n${eh}|${total(a.home.score)}${mark(hw, aw)}`;
  const n = Math.max(a.lineScore.away.length, a.lineScore.home.length, 9);
  const cells = (runs: number[]): string => Array.from({ length: n }, (_, i) => (i >= runs.length ? "💤" : runs[i]! === 0 ? "⬜" : keycaps(runs[i]!))).join("");
  return [
    `🏟|${Array.from({ length: n }, (_, i) => inningHead(i + 1)).join("")}|➕➕🇼`,
    `${ea}|${cells(a.lineScore.away)}|${total(a.away.score)}${mark(aw, hw)}`,
    `${eh}|${cells(a.lineScore.home)}|${total(a.home.score)}${mark(hw, aw)}`,
  ].join("\n");
}

/** All the fields available for one game. A field that does not apply is an empty string. */
export function fieldsOf(a: Announcement, t: Template): Record<string, string> {
  const hit = (side: "away" | "home"): string[] =>
    a.hitters.filter((h) => h.team === side).slice(0, t.topHittersPerTeam).map((h) =>
      t.hitterLine.replace(PLACEHOLDER, (_, k: string) => ({ name: h.name, number: h.number === undefined ? "" : String(h.number), numbered: numbered(h.name, h.number), team: h.team === "away" ? a.away.name : a.home.name, emoji: t.emoji?.[h.team === "away" ? a.away.id : a.home.id] ?? "", ab: String(h.ab), h: String(h.h), hr: String(h.hr), rbi: String(h.rbi) } as Record<string, string>)[k] ?? ""));
  const emo = (side: "away" | "home"): string => t.emoji?.[side === "away" ? a.away.id : a.home.id] ?? "";
  const teamOf = (side: "away" | "home"): string => (side === "away" ? a.away.name : a.home.name);
  const pit = (side: "away" | "home"): string => (a.pitching ?? []).filter((p) => p.team === side).map((p) =>
    (t.pitcherLine ?? DEFAULT_PITCHER_LINE).replace(PLACEHOLDER, (_, k: string) => ({ name: p.name, number: p.number === undefined ? "" : String(p.number), numbered: numbered(p.name, p.number), team: teamOf(side), emoji: emo(side),
      decision: p.decision ? ` (${p.decision})` : "", ip: `${Math.floor(p.outs / 3)}.${p.outs % 3}`, pc: p.pc === undefined ? "" : String(p.pc), h: String(p.h), r: String(p.r), k: String(p.k), bb: String(p.bb) } as Record<string, string>)[k] ?? "")).join("\n");
  const fld = (side: "away" | "home"): string => (a.fielders ?? []).filter((x) => x.team === side).map((x) =>
    (t.fielderLine ?? DEFAULT_FIELDER_LINE).replace(PLACEHOLDER, (_, k: string) => ({ name: x.name, number: x.number === undefined ? "" : String(x.number), numbered: numbered(x.name, x.number), team: teamOf(side), emoji: emo(side), outs: String(x.outs) } as Record<string, string>)[k] ?? "")).join("\n");
  const ate = a.eaten;
  const food = ate ? (t.concessionLine ?? DEFAULT_CONCESSION_LINE).replace(PLACEHOLDER, (_, k: string) => ({ food: ate.emoji, name: ate.name, number: ate.number === undefined ? "" : String(ate.number), numbered: numbered(ate.name, ate.number),
    team: teamOf(ate.team), emoji: emo(ate.team), item: ate.item, aItem: ate.as ?? `${/^[aeiou]/i.test(ate.item) ? "an" : "a"} ${ate.item}`, tummy: ate.tummy ? " 🤢 Tummy Ache!" : "" } as Record<string, string>)[k] ?? "") : "";
  const sp = a.awayStarter.decision === "W" ? a.awayStarter : a.homeStarter.decision === "W" ? a.homeStarter : undefined;
  const lp = a.awayStarter.decision === "L" ? a.awayStarter : a.homeStarter.decision === "L" ? a.homeStarter : undefined;
  const aw = a.away.score > a.home.score ? a.away : a.home.score > a.away.score ? a.home : undefined;
  const lo = aw ? (aw === a.away ? a.home : a.away) : undefined;
  const s = a.standings, sr = a.series;
  const mins = Math.round((a.startSec % 3600) / 60);
  return {
    away: a.away.name, home: a.home.name, awayScore: String(a.away.score), homeScore: String(a.home.score), awayId: a.away.id, homeId: a.home.id,
    date: a.date, time: `${Math.floor(a.startSec / 3600)}:${String(mins).padStart(2, "0")}`, season: String(a.season), round: a.round ?? "", gameNo: a.gameNo ? String(a.gameNo) : "",
    awayStarter: a.awayStarter.name, homeStarter: a.homeStarter.name, awayDecision: a.awayStarter.decision, homeDecision: a.homeStarter.decision,
    winnerPitcher: sp?.name ?? "", loserPitcher: lp?.name ?? "", winner: aw?.name ?? "", loser: lo?.name ?? "",
    awayStarterNumber: a.awayStarter.number === undefined ? "" : String(a.awayStarter.number), homeStarterNumber: a.homeStarter.number === undefined ? "" : String(a.homeStarter.number),
    awayStarterNumbered: numbered(a.awayStarter.name, a.awayStarter.number), homeStarterNumbered: numbered(a.homeStarter.name, a.homeStarter.number),
    winnerPitcherNumbered: sp ? numbered(sp.name, sp.number) : "", loserPitcherNumbered: lp ? numbered(lp.name, lp.number) : "",
    awayHitters: hit("away").join("\n"), homeHitters: hit("home").join("\n"), hitters: [...hit("away"), ...hit("home")].join("\n"),
    awayRecord: s?.away.recordAfter ?? "", homeRecord: s?.home.recordAfter ?? "", awayRecordBefore: s?.away.recordBefore ?? "", homeRecordBefore: s?.home.recordBefore ?? "",
    awayRankBefore: s ? String(s.away.rankBefore) : "", homeRankBefore: s ? String(s.home.rankBefore) : "", awayRankAfter: s ? String(s.away.rankAfter) : "", homeRankAfter: s ? String(s.home.rankAfter) : "",
    // rank change: positive means the team moved up the table
    awayRankChange: s ? sign(s.away.rankBefore - s.away.rankAfter) : "", homeRankChange: s ? sign(s.home.rankBefore - s.home.rankAfter) : "",
    awaySeriesWins: sr ? String(sr.awayWins) : "", homeSeriesWins: sr ? String(sr.homeWins) : "", seriesBestOf: sr ? String(sr.bestOf) : "", seriesOver: sr ? (sr.over ? "yes" : "") : "",
    link: gameLink(t.siteUrl, a),
    awayEmoji: t.emoji?.[a.away.id] ?? "", homeEmoji: t.emoji?.[a.home.id] ?? "", emojiLineScore: emojiLineScore(a, t.emoji),
    awayPitching: pit("away"), homePitching: pit("home"), awayFielder: fld("away"), homeFielder: fld("home"),
    concessions: food,
  };
}

export interface Embed { title: string; description: string; url: string; color?: number }

// Discord's limits for webhook messages (embed title 256 characters, description 4096, 6000 characters across all of a
// message's embeds, at most 10 embeds per message).
export const LIMITS = { title: 256, description: 4096, perMessage: 6000, embeds: 10 } as const;

const clip = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

/** One embed for a game, made from the template. A line whose fields have no value for this game is left out. */
export function renderGame(a: Announcement, t: Template): Embed {
  const g = a.phase === "playoff" ? t.playoff : a.phase === "exhibition" ? (t.exhibition ?? DEFAULT_EXHIBITION_TEMPLATE) : t.regular;
  const f = fieldsOf(a, t);
  const fill = (text: string): { text: string; empty: boolean } => {
    let empty = false;
    const out = text.replace(PLACEHOLDER, (_, k: string) => { const v = f[k] ?? ""; if (v === "") empty = true; return v; });
    return { text: out, empty };
  };
  const lines = g.lines.map(fill).filter((l) => !l.empty && l.text.trim() !== "").map((l) => l.text);
  return {
    title: clip(fill(g.title).text, LIMITS.title),
    description: clip(lines.join("\n"), LIMITS.description),
    url: f.link!,
    ...(g.color !== undefined ? { color: g.color } : {}),
  };
}

/** The link to a season's awards on the site (see site/awards.html). */
export function awardsLink(siteUrl: string, season: number): string {
  return `${siteUrl.replace(/\/+$/, "")}/awards.html#s=${season}`;
}

/** One embed for a season's ceremony. A line whose fields are all empty is left out, and the finalists of the ceremony are the runners-up. */
export function renderAwards(a: AwardsAnnouncement, t: Template): Embed {
  const w = t.awards ?? DEFAULT_AWARDS_TEMPLATE;
  const base = { season: String(a.season) };
  const fill = (text: string, f: Record<string, string>): string => text.replace(PLACEHOLDER, (_, k: string) => (k in f ? f[k]! : ""));
  const person = (award: Award): Record<string, string> => {
    const p = award.winner!;
    return { ...base, award: award.label, pos: award.pos ?? p.pos, name: p.name, numbered: numbered(p.name, p.number), team: p.team, line: p.line,
      finalists: (award.finalists ?? []).map((x) => `${numbered(x.name, x.number)} (${x.team})`).join(", ") };
  };
  const clean = (s: string): string => s.replace(/\s*Also: *$/, "").replace(/\s+\(\)/, "");
  const major = a.awards.awards.filter((x) => x.winner && !x.pos);
  const pos = (prefix: string) => a.awards.awards.filter((x) => x.winner && x.key.startsWith(prefix));
  const lines = [fill(w.intro, base), "", ...major.map((x) => clean(fill(w.majorLine, person(x)))), "",
    ...pos("ss-").map((x) => fill(w.positionLine, person(x))), "", ...pos("gg-").map((x) => fill(w.positionLine, person(x)))];
  return {
    title: clip(fill(w.title, base), LIMITS.title),
    description: clip(lines.join("\n").replace(/\n{3,}/g, "\n\n").trim(), LIMITS.description),
    url: awardsLink(t.siteUrl, a.season),
    ...(w.color !== undefined ? { color: w.color } : {}),
  };
}

/** Groups embeds into messages: at most 10 embeds and 6000 characters each, keeping the order. */
export function chunkEmbeds(embeds: Embed[]): Embed[][] {
  const out: Embed[][] = [];
  let cur: Embed[] = [], size = 0;
  for (const e of embeds) {
    const n = e.title.length + e.description.length;
    if (cur.length && (cur.length >= LIMITS.embeds || size + n > LIMITS.perMessage)) { out.push(cur); cur = []; size = 0; }
    cur.push(e); size += n;
  }
  if (cur.length) out.push(cur);
  return out;
}

/** The body sent to Discord. Mentions are switched off, so nothing ever pings anyone. */
export function payloadOf(embeds: Embed[]): { allowed_mentions: { parse: never[] }; embeds: Embed[] } {
  return { allowed_mentions: { parse: [] }, embeds };
}

// ---- Sending -------------------------------------------------------------------------------------------------------------

export type Send = (body: string) => Promise<{ status: number; text: string }>;

/** A sender that posts to the webhook. The address is only held in this closure: it is never logged or put in an error. */
export function webhookSender(url: string, fetchFn: typeof fetch = fetch): Send {
  return async (body) => {
    try {
      const r = await fetchFn(url, { method: "POST", headers: { "content-type": "application/json" }, body });
      return { status: r.status, text: await r.text().catch(() => "") };
    } catch {
      return { status: 0, text: "" }; // a network failure (the error text could contain the address)
    }
  };
}

export interface AnnounceOptions {
  file: string;
  template: Template;
  now: number;
  send?: Send;
  dryRun?: boolean;
  baseline?: boolean;
  log?: (line: string) => void;
  /** Milliseconds to wait between requests (Discord allows about 5 requests per 2 seconds). */
  pauseMs?: number;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
}

export interface AnnounceReport { posted: string[]; failed: string[]; skipped: number; baselined: number; payloads: unknown[] }

export async function announce(o: AnnounceOptions): Promise<AnnounceReport> {
  const log = o.log ?? (() => {});
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const report: AnnounceReport = { posted: [], failed: [], skipped: 0, baselined: 0, payloads: [] };
  let f = loadAnnounce(o.file);

  if (o.baseline) {
    // Everything revealed so far counts as posted, and nothing is sent.
    for (const a of f.pending) { f.posted[a.id] = new Date(o.now).toISOString(); report.baselined++; }
    for (const a of f.pendingAwards ?? []) { f.posted[a.id] = new Date(o.now).toISOString(); report.baselined++; }
    for (const a of f.pendingDays ?? []) { f.posted[a.id] = new Date(o.now).toISOString(); report.baselined++; }
    f = { v: 1, posted: f.posted, pending: [], ...(f.dayStart ? { dayStart: f.dayStart } : {}) };
    if (!o.dryRun) saveAnnounce(o.file, f);
    log(`Baseline: ${report.baselined} game(s) marked as posted; nothing was sent.`);
    return report;
  }

  // Due: revealed (its end time has passed) and not posted yet. A game that has not ended is never touched.
  const due = f.pending.filter((a) => a.endMs <= o.now && !f.posted[a.id]).sort(byEnd);
  report.skipped = f.pending.length - due.length;
  const dueAwards = (f.pendingAwards ?? []).filter((a) => a.endMs <= o.now && !f.posted[a.id]);
  const dueDays = (f.pendingDays ?? []).filter((a) => a.endMs <= o.now && !f.posted[a.id]);
  if (!due.length && !dueAwards.length && !dueDays.length) { log("Nothing to announce."); return report; }

  // One message per game, so each result is its own Discord post (the commissioner's choice), oldest first.
  const chunks = due.map((a) => [renderGame(a, o.template)]);
  let at = 0;
  let stopped = false; // the webhook itself is refused (deleted, wrong address): do not keep knocking
  for (const chunk of chunks) {
    const items = due.slice(at, at + chunk.length);
    at += chunk.length;
    const body = JSON.stringify(payloadOf(chunk));
    report.payloads.push(JSON.parse(body));
    if (o.dryRun) continue;
    if (stopped) { for (const a of items) report.failed.push(a.id); continue; }
    if (!o.send) throw new Error("No way to send (the webhook is not set)");
    let ok = false, status = 0;
    for (let attempt = 0; attempt <= (o.maxRetries ?? 3); attempt++) {
      const r = await o.send(body);
      status = r.status;
      if (r.status >= 200 && r.status < 300) { ok = true; break; }
      if (r.status === 401 || r.status === 403 || r.status === 404) { stopped = true; break; }
      if (r.status !== 429) break;
      let wait = 1;
      try { const j = JSON.parse(r.text) as { retry_after?: number }; if (typeof j.retry_after === "number") wait = j.retry_after; } catch { /* default wait */ }
      await sleep(Math.min(30, Math.max(0.1, wait)) * 1000);
    }
    if (ok) {
      const when = new Date(o.now).toISOString();
      for (const a of items) { f.posted[a.id] = when; report.posted.push(a.id); }
      f = { ...f, pending: f.pending.filter((p) => !f.posted[p.id]) };
      saveAnnounce(o.file, f); // recorded straight away, so a later failure cannot make these post twice
      log(`Posted ${items.length} game(s).`);
    } else {
      for (const a of items) report.failed.push(a.id);
      log(`Could not post ${items.length} game(s) (HTTP status ${status}); they stay unposted and the next run tries again.`);
    }
    await sleep(o.pauseMs ?? 500);
  }

  // The end-of-day standings come after the day's games (each day's last game ends before its standings are due).
  for (const a of dueDays) {
    const body = JSON.stringify(payloadOf([renderDay(a, o.template)]));
    report.payloads.push(JSON.parse(body));
    if (o.dryRun) continue;
    if (stopped) { report.failed.push(a.id); continue; }
    if (!o.send) throw new Error("No way to send (the webhook is not set)");
    let ok = false, status = 0;
    for (let attempt = 0; attempt <= (o.maxRetries ?? 3); attempt++) {
      const r = await o.send(body);
      status = r.status;
      if (r.status >= 200 && r.status < 300) { ok = true; break; }
      if (r.status === 401 || r.status === 403 || r.status === 404) { stopped = true; break; }
      if (r.status !== 429) break;
      let wait = 1;
      try { const j = JSON.parse(r.text) as { retry_after?: number }; if (typeof j.retry_after === "number") wait = j.retry_after; } catch { /* default wait */ }
      await sleep(Math.min(30, Math.max(0.1, wait)) * 1000);
    }
    if (ok) {
      f.posted[a.id] = new Date(o.now).toISOString();
      report.posted.push(a.id);
      const left = (f.pendingDays ?? []).filter((p) => !f.posted[p.id]);
      const { pendingDays: _drop, ...rest } = f;
      f = left.length ? { ...rest, pendingDays: left } : rest;
      saveAnnounce(o.file, f);
      log(`Posted the standings after ${a.date}.`);
    } else {
      report.failed.push(a.id);
      log(`Could not post the standings after ${a.date} (HTTP status ${status}); the next run tries again.`);
    }
    await sleep(o.pauseMs ?? 500);
  }

  // The awards ceremonies come after the games, so the Final's last game is always posted before the awards.
  for (const a of dueAwards) {
    const body = JSON.stringify(payloadOf([renderAwards(a, o.template)]));
    report.payloads.push(JSON.parse(body));
    if (o.dryRun) continue;
    if (stopped) { report.failed.push(a.id); continue; }
    if (!o.send) throw new Error("No way to send (the webhook is not set)");
    let ok = false, status = 0;
    for (let attempt = 0; attempt <= (o.maxRetries ?? 3); attempt++) {
      const r = await o.send(body);
      status = r.status;
      if (r.status >= 200 && r.status < 300) { ok = true; break; }
      if (r.status === 401 || r.status === 403 || r.status === 404) { stopped = true; break; }
      if (r.status !== 429) break;
      let wait = 1;
      try { const j = JSON.parse(r.text) as { retry_after?: number }; if (typeof j.retry_after === "number") wait = j.retry_after; } catch { /* default wait */ }
      await sleep(Math.min(30, Math.max(0.1, wait)) * 1000);
    }
    if (ok) {
      f.posted[a.id] = new Date(o.now).toISOString();
      report.posted.push(a.id);
      const left = (f.pendingAwards ?? []).filter((p) => !f.posted[p.id]);
      const { pendingAwards: _drop, ...rest } = f;
      f = left.length ? { ...rest, pendingAwards: left } : rest;
      saveAnnounce(o.file, f);
      log(`Posted the season ${a.season} awards.`);
    } else {
      report.failed.push(a.id);
      log(`Could not post the season ${a.season} awards (HTTP status ${status}); the next run tries again.`);
    }
    await sleep(o.pauseMs ?? 500);
  }
  return report;
}
