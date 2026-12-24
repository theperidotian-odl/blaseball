// The stats book: running totals of everything the public stats sheet shows. Games are added one at a time, so the
// book is small enough to save between runs (it never needs the play-by-play again).
//
// Counting rules (this sim has no errors, hit-by-pitch, sacrifices or relievers):
//   AB = PA - BB.   OBP = (H + BB) / PA.   SLG = total bases / AB.   RBI = runs that scored on the play (not on a double play).
//   Every run a pitcher allows is earned.  IP = outs recorded / 3.  W/L go to the two starters.  Pitchers bat 9th, so they have batting lines too.

import type { SeasonAwards } from "./awards.js";
import type { GameResult, GameFactors, Orientation, Team } from "./types.js";
import { DIRECTION_NAMES } from "./types.js";

export type Side = "home" | "away";
export type PhaseName = "Regular" | "Playoffs";

export interface BatLine { g: number; pa: number; ab: number; h: number; d2: number; d3: number; hr: number; bb: number; k: number; rbi: number; r: number; sb: number; cs: number; gdp: number }
export interface PitLine { g: number; w: number; l: number; outs: number; bf: number; h: number; r: number; bb: number; k: number; hr: number }
export interface TeamLine { w: number; l: number; t: number; rs: number; ra: number }
/** Fielding, from games that record where each ball in play went (2026-12-09 on): games, chances (balls hit to him) and plays made (chances turned into outs). */
export interface FldLine { g: number; ch: number; pm: number }

export const blankBat = (): BatLine => ({ g: 0, pa: 0, ab: 0, h: 0, d2: 0, d3: 0, hr: 0, bb: 0, k: 0, rbi: 0, r: 0, sb: 0, cs: 0, gdp: 0 });
export const blankPit = (): PitLine => ({ g: 0, w: 0, l: 0, outs: 0, bf: 0, h: 0, r: 0, bb: 0, k: 0, hr: 0 });
export const blankTeam = (): TeamLine => ({ w: 0, l: 0, t: 0, rs: 0, ra: 0 });
export const blankFld = (): FldLine => ({ g: 0, ch: 0, pm: 0 });

export function addInto<T extends object>(target: T, src: T): void {
  for (const k of Object.keys(src) as (keyof T)[]) (target[k] as number) += src[k] as number;
}

// ---- Rates ----

const rate = (a: number, b: number) => (b > 0 ? a / b : null);
export function batRates(l: BatLine) {
  const single = l.h - l.d2 - l.d3 - l.hr;
  const tb = single + 2 * l.d2 + 3 * l.d3 + 4 * l.hr;
  const avg = rate(l.h, l.ab), obp = rate(l.h + l.bb, l.pa), slg = rate(tb, l.ab);
  return { avg, obp, slg, ops: obp !== null && slg !== null ? obp + slg : obp ?? slg, tb };
}
export function pitRates(l: PitLine) {
  const ip = l.outs / 3;
  return {
    ip,
    era: rate(9 * l.r, ip),
    whip: rate(l.bb + l.h, ip),
    k9: rate(9 * l.k, ip),
    bb9: rate(9 * l.bb, ip),
    h9: rate(9 * l.h, ip),
    kbb: rate(l.k, l.bb),
    oppAvg: rate(l.h, l.bf - l.bb),
  };
}

// ---- Game conditions (the six boon/bane categories) ----

export const CATEGORIES = ["Time", "Day", "Date", "Zodiac", "Direction", "Location"] as const;
export type Category = (typeof CATEGORIES)[number];
/** Which factor in the engine each sheet category is. */
export const CATEGORY_FACTOR = { Time: "timeOfDay", Day: "dayOfWeek", Date: "dateDigit", Zodiac: "zodiac", Direction: "parkOrientation", Location: "location" } as const;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const DAY_LONG: Record<string, string> = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };

/** The label a category value has in the sheets, from the engine's internal key (also used to label a player's picks). */
export function valueLabel(cat: Category, key: string): string {
  switch (cat) {
    case "Day": return DAY_LONG[key] ?? key;
    case "Direction": return DIRECTION_NAMES[key as Orientation] ?? key;
    case "Date": return key;
    default: return cap(key);
  }
}

export function conditionsFor(f: GameFactors, side: Side): [Category, string][] {
  const keys: Record<Category, string> = {
    Time: f.timeOfDay, Day: f.dayOfWeek, Date: f.dateDigit, Zodiac: f.zodiac, Direction: f.parkOrientation, Location: side,
  };
  return CATEGORIES.map((c) => [c, valueLabel(c, keys[c])]);
}

// ---- The book ----

export interface GameLogRow {
  season: number; day: number; date: string; startSec: number; phase: PhaseName; round: string;
  away: string; home: string; awayScore: number; homeScore: number; awaySP: string; homeSP: string; innings: number; ticks: number;
}

export interface SeriesSummary { round: string; high: string; low: string; winner: string; highWins: number; lowWins: number }
export interface SeasonSummary {
  season: number;
  startDate: string;
  standings: { teamId: string; seed: number; w: number; l: number; t: number; rs: number; ra: number; diff: number; tiebreak?: string }[];
  playoffDate: string;
  seeds: string[];
  series: SeriesSummary[];
  champion: string;
  /** The end-of-season awards (see awards.ts). Absent for seasons that finished before awards existed. */
  awards?: SeasonAwards;
}

export interface Book {
  /** Player lines, keyed "season|phase|playerId". */
  bat: Record<string, BatLine>;
  pit: Record<string, PitLine>;
  /** Player lines per game condition, keyed "season|phase|playerId|category|value". */
  batSplit: Record<string, BatLine>;
  pitSplit: Record<string, PitLine>;
  /** Team record per condition, keyed "season|phase|teamId|category|value" ("All|All" is the whole season). */
  teamSplit: Record<string, TeamLine>;
  /** Team vs team, keyed "phase|teamA|teamB" with teamA < teamB. In TeamLine, w/rs belong to teamA and l/ra to teamB. */
  teamH2H: Record<string, TeamLine>;
  /** Batter vs pitcher, keyed "phase|batterId|pitcherId". */
  bvp: Record<string, BatLine>;
  /** Fielding, keyed "season|phase|playerId", plus "season|phase|team:<teamId>" for the team's games that recorded fielding. Absent before 2026-12-09. */
  fld?: Record<string, FldLine>;
  /** Team and fielding position ("P" for pitchers) each player last played at, keyed "season|playerId", for the WAR table. Absent before 2026-12-24. */
  spot?: Record<string, [team: string, pos: string]>;
  games: GameLogRow[];
  seasons: SeasonSummary[];
}

export const emptyBook = (): Book => ({ bat: {}, pit: {}, batSplit: {}, pitSplit: {}, teamSplit: {}, teamH2H: {}, bvp: {}, games: [], seasons: [] });

function bump<T extends object>(rec: Record<string, T>, key: string, make: () => T, src: T): void {
  addInto((rec[key] ??= make()), src);
}

/** What addGame needs from a played game (a league GameRecord fits). */
export interface GameInput {
  season: number; day: number; date: string; startSec: number; phase: "regular" | "playoff"; round?: string;
  homeId: string; awayId: string; homeScore: number; awayScore: number; homeStarterId: string; awayStarterId: string;
  ticks: number; result: GameResult;
  /** The lineups the game was played with. Needed when the rosters may have changed since (a day is simulated first and revealed later). */
  homeLineup?: string[]; awayLineup?: string[];
}

const HIT_BASES: Record<string, number> = { "1B": 1, "2B": 2, "3B": 3, HR: 4 };

export function addGame(book: Book, g: GameInput, teams: Map<string, Team>): void {
  const phase: PhaseName = g.phase === "regular" ? "Regular" : "Playoffs";
  const bat = new Map<string, BatLine>();
  const pit = new Map<string, PitLine>();
  const side = new Map<string, Side>();
  const bvp = new Map<string, BatLine>();
  const starter = { home: g.homeStarterId, away: g.awayStarterId };

  for (const s of ["home", "away"] as const) {
    const t = teams.get(s === "home" ? g.homeId : g.awayId);
    if (!t) throw new Error(`Unknown team for the ${s} side`);
    for (const id of [...((s === "home" ? g.homeLineup : g.awayLineup) ?? t.lineup), starter[s]]) {
      side.set(id, s);
      bat.set(id, { ...blankBat(), g: 1 });
    }
    pit.set(starter[s], { ...blankPit(), g: 1 });
  }
  if (g.homeScore !== g.awayScore) {
    const win = g.homeScore > g.awayScore ? "home" : "away";
    pit.get(starter[win])!.w = 1;
    pit.get(starter[win === "home" ? "away" : "home"])!.l = 1;
  }

  for (const ev of g.result.events) {
    if (ev.outcome === "EVENT") continue;
    const p = pit.get(ev.pitcherId)!;
    p.outs += ev.outsAfter - ev.outsBefore;
    if (ev.outcome === "SB" || ev.outcome === "CS") {
      const r = bat.get(ev.runnerId!)!;
      if (ev.outcome === "SB") r.sb++; else r.cs++;
      continue;
    }
    const b = bat.get(ev.batterId)!;
    const pair = bvp.get(`${ev.batterId}|${ev.pitcherId}`) ?? blankBat();
    bvp.set(`${ev.batterId}|${ev.pitcherId}`, pair);
    for (const l of [b, pair]) {
      l.pa++;
      if (ev.outcome === "BB") l.bb++; else l.ab++;
      if (ev.outcome === "K") l.k++;
      if (ev.outcome in HIT_BASES) l.h++;
      if (ev.outcome === "2B") l.d2++;
      if (ev.outcome === "3B") l.d3++;
      if (ev.outcome === "HR") l.hr++;
      if (ev.outcome === "DP") l.gdp++;
      if (ev.outcome !== "DP") l.rbi += ev.scored.length;
    }
    p.bf++;
    if (ev.outcome === "BB") p.bb++;
    if (ev.outcome === "K") p.k++;
    if (ev.outcome in HIT_BASES) p.h++;
    if (ev.outcome === "HR") p.hr++;
    p.r += ev.scored.length;
    for (const id of ev.scored) bat.get(id)!.r++;
  }

  const f = g.result.factors;
  for (const [id, line] of bat) {
    bump(book.bat, `${g.season}|${phase}|${id}`, blankBat, line);
    for (const [c, v] of conditionsFor(f, side.get(id)!)) bump(book.batSplit, `${g.season}|${phase}|${id}|${c}|${v}`, blankBat, line);
  }
  for (const [id, line] of pit) {
    bump(book.pit, `${g.season}|${phase}|${id}`, blankPit, line);
    for (const [c, v] of conditionsFor(f, side.get(id)!)) bump(book.pitSplit, `${g.season}|${phase}|${id}|${c}|${v}`, blankPit, line);
  }
  for (const [k, line] of bvp) {
    const [b, p] = k.split("|") as [string, string];
    bump(book.bvp, `${phase}|${b}|${p}`, blankBat, line);
  }

  // Where everyone played, for WAR (regular season only; a later game replaces an earlier one).
  if (phase === "Regular") {
    book.spot ??= {};
    for (const [id, s] of side) {
      const t = teams.get(s === "home" ? g.homeId : g.awayId)!;
      const pos = id === starter[s] ? "P" : t.positions?.[id];
      if (pos) book.spot[`${g.season}|${id}`] = [t.id, pos];
    }
  }

  // Fielding: only games that record where each ball in play went count (from 2026-12-09).
  if (g.result.events.some((ev) => ev.chanceFielderId)) {
    const fld = new Map<string, FldLine>();
    for (const id of side.keys()) fld.set(id, { ...blankFld(), g: 1 });
    for (const ev of g.result.events) {
      if (!ev.chanceFielderId) continue;
      const l = fld.get(ev.chanceFielderId) ?? { ...blankFld(), g: 1 };
      fld.set(ev.chanceFielderId, l);
      l.ch++;
      if (ev.outsAfter > ev.outsBefore) l.pm++;
    }
    book.fld ??= {};
    for (const [id, line] of fld) bump(book.fld, `${g.season}|${phase}|${id}`, blankFld, line);
    for (const t of [g.homeId, g.awayId]) bump(book.fld, `${g.season}|${phase}|team:${t}`, blankFld, { ...blankFld(), g: 1 });
  }

  const result = { home: g.homeScore, away: g.awayScore };
  for (const s of ["home", "away"] as const) {
    const o = s === "home" ? "away" : "home";
    const line: TeamLine = { w: result[s] > result[o] ? 1 : 0, l: result[s] < result[o] ? 1 : 0, t: result[s] === result[o] ? 1 : 0, rs: result[s], ra: result[o] };
    const teamId = s === "home" ? g.homeId : g.awayId;
    bump(book.teamSplit, `${g.season}|${phase}|${teamId}|All|All`, blankTeam, line);
    for (const [c, v] of conditionsFor(f, s)) bump(book.teamSplit, `${g.season}|${phase}|${teamId}|${c}|${v}`, blankTeam, line);
  }
  const [a, b] = g.homeId < g.awayId ? [g.homeId, g.awayId] as const : [g.awayId, g.homeId] as const;
  const aScore = a === g.homeId ? g.homeScore : g.awayScore;
  const bScore = a === g.homeId ? g.awayScore : g.homeScore;
  bump(book.teamH2H, `${phase}|${a}|${b}`, blankTeam, { w: aScore > bScore ? 1 : 0, l: bScore > aScore ? 1 : 0, t: aScore === bScore ? 1 : 0, rs: aScore, ra: bScore });

  book.games.push({
    season: g.season, day: g.day, date: g.date, startSec: g.startSec, phase, round: g.round ?? "",
    away: g.awayId, home: g.homeId, awayScore: g.awayScore, homeScore: g.homeScore, awaySP: g.awayStarterId, homeSP: g.homeStarterId,
    innings: g.result.innings, ticks: g.ticks,
  });
}

/** Adds a finished season's table and bracket to the book. */
export function recordSeason(book: Book, rep: {
  season: number; startDate: string; awards?: SeasonAwards;
  standings: { teamId: string; seed: number; w: number; l: number; t: number; rs: number; ra: number; diff: number; tiebreak?: string }[];
  playoffs: { date: string; seeds: string[]; champion: string; rounds: { series: { round: string; highSeed: string; lowSeed: string; winner: string; wins: { high: number; low: number } }[] }[] };
}): void {
  book.seasons = book.seasons.filter((s) => s.season !== rep.season);
  book.seasons.push({
    season: rep.season,
    startDate: rep.startDate,
    standings: rep.standings.map((r) => ({ teamId: r.teamId, seed: r.seed, w: r.w, l: r.l, t: r.t, rs: r.rs, ra: r.ra, diff: r.diff, ...(r.tiebreak ? { tiebreak: r.tiebreak } : {}) })),
    playoffDate: rep.playoffs.date,
    seeds: rep.playoffs.seeds,
    series: rep.playoffs.rounds.flatMap((r) => r.series.map((s) => ({ round: s.round, high: s.highSeed, low: s.lowSeed, winner: s.winner, highWins: s.wins.high, lowWins: s.wins.low }))),
    champion: rep.playoffs.champion,
    ...(rep.awards ? { awards: rep.awards } : {}),
  });
}
