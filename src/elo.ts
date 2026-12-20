// Lifetime Elo ratings for teams and players. They never reset: every season carries straight on from the last.
//
// Nothing here is stored. The ratings are worked out again on every run from records that are kept forever: the game log
// (book.games, every game ever played, regular season and playoffs) for the teams, and the saved play-by-play of each game
// (data/plays) for the players. Season results that are overwritten when a matchup is replayed are not used.
//
// Teams: everyone starts at 1500, K = 20, a win is 1, a loss 0, a tie ½. No margin of victory, no home-field edge, and
// playoff games count the same as regular-season games (decided by the commissioner, 2026-12-07).
//
// Players: every plate appearance is a duel between the batter and the pitcher. The batter wins by reaching base (hit or
// walk) and the pitcher wins with an out. Batters reach base far less than half the time, so the expected result between
// two equal players is the league's on-base rate so far (counted before each plate appearance, so a rating never changes
// after the fact). K = 4 per plate appearance, so a batter's game moves about as much as a team's.

import { valueLabel, type GameLogRow } from "./stats.js";
import { clockAt } from "./calendar.js";
import { timePeriodAt } from "./factors.js";
import { DAY_KEYS } from "./types.js";
import type { LiveGame } from "./live.js";

/**
 * Teams that changed id. History recorded under an old id counts for the new one, but only once the new id is a team of the
 * league (so the map is harmless before a rename reaches the sheet, and after the saved history has been rewritten too).
 */
export const TEAM_RENAMES: Record<string, string> = { MIA: "FLA" };

export const ELO = { start: 1500, teamK: 20, playerK: 4, scale: 400 };

/** Plate-appearance results the batter wins. Every other plate appearance is an out the pitcher wins. */
const ON_BASE = new Set(["BB", "1B", "2B", "3B", "HR"]);
const PA = new Set(["K", "BB", "1B", "2B", "3B", "HR", "GO", "FO", "DP", "FC"]);
/** The on-base rate assumed before any plate appearance, weighted as this many plate appearances. */
const PRIOR = { rate: 0.3, weight: 100 };

export const expected = (r: number, opp: number): number => 1 / (1 + 10 ** ((opp - r) / ELO.scale));

/** A game's key in the published ratings: the same as its play-by-play file (see playsPath in live.ts), without ".json". */
export const gameKey = (date: string, startSec: number, awayId: string, homeId: string): string => `${date}/${startSec}-${awayId}-${homeId}`;

export interface TeamGameElo { key: string; season: number; date: string; phase: string; awayScore: number; homeScore: number; away: string; home: string; awayPre: number; homePre: number; awayPost: number; homePost: number }

export interface EloResult {
  teams: Record<string, number>;
  /** Every game in the order it counted, with both teams' ratings before and after. */
  games: TeamGameElo[];
  players: Record<string, { r: number; pa: number }>;
}

const byTime = <T extends { date: string; startSec: number; away: string; home: string }>(a: T, b: T): number =>
  a.date < b.date ? -1 : a.date > b.date ? 1 : a.startSec - b.startSec || (a.away < b.away ? -1 : a.away > b.away ? 1 : 0);

/** One saved game's play-by-play, with its place in time. `ids` are the players' ids in the order of `game.P`. */
export interface PlaysInput { date: string; startSec: number; away: string; home: string; game: LiveGame; ids: (string | undefined)[] }

export function computeElo(teamIds: string[], games: GameLogRow[], plays: PlaysInput[]): EloResult {
  const teams: Record<string, number> = {};
  for (const id of teamIds) teams[id] = ELO.start;
  const current = new Set(teamIds);
  const ren = (id: string): string => { const to = TEAM_RENAMES[id]; return to && current.has(to) && !current.has(id) ? to : id; };
  games = games.map((g) => ({ ...g, away: ren(g.away), home: ren(g.home) }));
  plays = plays.map((p) => ({ ...p, away: ren(p.away), home: ren(p.home) }));
  const out: TeamGameElo[] = [];
  for (const g of [...games].sort(byTime)) {
    const a = teams[g.away] ?? ELO.start, h = teams[g.home] ?? ELO.start;
    const sa = g.awayScore > g.homeScore ? 1 : g.awayScore < g.homeScore ? 0 : 0.5;
    const d = ELO.teamK * (sa - expected(a, h));
    teams[g.away] = a + d;
    teams[g.home] = h - d;
    out.push({ key: gameKey(g.date, g.startSec, g.away, g.home), season: g.season, date: g.date, phase: g.phase, awayScore: g.awayScore, homeScore: g.homeScore, away: g.away, home: g.home, awayPre: a, homePre: h, awayPost: a + d, homePost: h - d });
  }

  const players: Record<string, { r: number; pa: number }> = {};
  const get = (id: string) => (players[id] ??= { r: ELO.start, pa: 0 });
  let pa = 0, ob = 0;
  for (const p of [...plays].sort(byTime)) {
    for (const e of p.game.e) {
      if (!PA.has(e.r)) continue;
      const bid = p.ids[e.h], pid = p.ids[e.p];
      const won = ON_BASE.has(e.r) ? 1 : 0;
      if (bid && pid) {
        const b = get(bid), q = get(pid);
        // Between equals the batter is expected to reach base at the league's rate; the rating gap moves it from there.
        const rate = (ob + PRIOR.rate * PRIOR.weight) / (pa + PRIOR.weight);
        const offset = ELO.scale * Math.log10((1 - rate) / rate);
        const exp = expected(b.r, q.r + offset);
        const d = ELO.playerK * (won - exp);
        b.r += d; q.r -= d; b.pa++; q.pa++;
      }
      pa++; ob += won;
    }
  }
  return { teams, games: out, players };
}

/**
 * The players' ids for a saved game. Games saved before ids were added to the play-by-play only have names: each name is
 * matched to a player of one of the two teams (or, failing that, to the only player in the league with that name).
 */
export function idsOf(game: LiveGame, directory: Record<string, { name: string; team: string }>): (string | undefined)[] {
  if (game.I) return game.I;
  const inGame = new Map<string, string[]>(), anywhere = new Map<string, string[]>();
  for (const [id, p] of Object.entries(directory)) {
    (anywhere.get(p.name) ?? anywhere.set(p.name, []).get(p.name)!).push(id);
    if (p.team === game.home.id || p.team === game.away.id) (inGame.get(p.name) ?? inGame.set(p.name, []).get(p.name)!).push(id);
  }
  return game.P.map((n) => {
    const a = inGame.get(n);
    if (a?.length === 1) return a[0];
    const b = anywhere.get(n);
    return b?.length === 1 ? b[0] : undefined;
  });
}

/** Batter against pitcher: at-bats, hits, home runs, strikeouts, walks. */
export type BvP = [number, number, number, number, number];
/** The head to head before one live game: wins [away team, home team] in every earlier game between them (all seasons, playoffs
 *  too), and every batter-vs-pitcher line between their players from earlier games' play-by-play, keyed "<batter id>><pitcher id>". */
export interface HeadToHead { t: [number, number]; bvp: Record<string, BvP>; rec?: DayTimeRecords }

/**
 * Each team's record this season (regular and playoff games before first pitch) on the game's weekday, in its time-of-day block,
 * and on that weekday in that block: a and h are [weekday, block, both] as [wins, losses] for the away and home team.
 */
export interface DayTimeRecords { day: string; tod: string; a: [number, number][]; h: [number, number][] }

/** The weekday and time-of-day labels of a game, by its Eastern start (as the engine's Day and Time conditions see them). */
function dayTimeOf(date: string, startSec: number): { day: string; tod: string } {
  const c = clockAt(date, startSec);
  const [y, m, d] = c.date.split("-").map(Number) as [number, number, number];
  const day = DAY_KEYS[(new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7]!;
  return { day: valueLabel("Day", day), tod: valueLabel("Time", timePeriodAt(c.hour)) };
}

const HITS = new Set(["1B", "2B", "3B", "HR"]);

/** Adds one plate appearance to a batter-vs-pitcher line (a walk is not an at-bat). Anything that is not a plate appearance is skipped. */
export function addPa(line: BvP, r: string): void {
  if (!PA.has(r)) return;
  if (r !== "BB") line[0]++;
  if (HITS.has(r)) line[1]++;
  if (r === "HR") line[2]++;
  if (r === "K") line[3]++;
  if (r === "BB") line[4]++;
}

export function headToHead(live: { k: string; away: string; home: string; date: string; startSec: number; season?: number }[], games: GameLogRow[], plays: PlaysInput[]): Record<string, HeadToHead> {
  const before = (x: { date: string; startSec: number }, l: { date: string; startSec: number }) => x.date < l.date || (x.date === l.date && x.startSec < l.startSec);
  const out: Record<string, HeadToHead> = {};
  for (const l of live) {
    const same = (a: string, h: string) => (a === l.away && h === l.home) || (a === l.home && h === l.away);
    const t: [number, number] = [0, 0];
    for (const g of games) {
      if (!same(g.away, g.home) || !before(g, l) || g.awayScore === g.homeScore) continue;
      const winner = g.awayScore > g.homeScore ? g.away : g.home;
      t[winner === l.away ? 0 : 1]++;
    }
    const bvp: Record<string, BvP> = {};
    for (const p of plays) {
      if (!same(p.away, p.home) || !before(p, l)) continue;
      for (const e of p.game.e) {
        const b = p.ids[e.h], q = p.ids[e.p];
        if (!b || !q || !PA.has(e.r)) continue;
        addPa((bvp[`${b}>${q}`] ??= [0, 0, 0, 0, 0]), e.r);
      }
    }
    out[l.k] = { t, bvp };
    if (l.season !== undefined) {
      const at = dayTimeOf(l.date, l.startSec);
      const rec: DayTimeRecords = { ...at, a: [[0, 0], [0, 0], [0, 0]], h: [[0, 0], [0, 0], [0, 0]] };
      for (const g of games) {
        if (g.season !== l.season || !before(g, l) || g.awayScore === g.homeScore) continue;
        const gt = dayTimeOf(g.date, g.startSec), hits = [gt.day === at.day, gt.tod === at.tod, gt.day === at.day && gt.tod === at.tod];
        for (const [team, line] of [[l.away, rec.a], [l.home, rec.h]] as const) {
          if (g.away !== team && g.home !== team) continue;
          const won = (g.away === team) === (g.awayScore > g.homeScore) ? 0 : 1;
          hits.forEach((on, i) => { if (on) line[i]![won]++; });
        }
      }
      out[l.k]!.rec = rec;
    }
  }
  return out;
}

/** The website's ratings file (data/elo.json). Ratings are rounded to whole points. */
export interface EloSite {
  v: 1;
  /** Every team's rating now. */
  teams: Record<string, number>;
  /** Each team's rating a week of games ago (7 games back, or its start), for the standings' trend. */
  week: Record<string, number>;
  /** Every player's rating now, with plate appearances faced or taken. */
  players: Record<string, [number, number]>;
  /** The games on the live page, by the live game's key: the two teams' ratings before first pitch [away, home]. */
  live: Record<string, [number, number]>;
  /** The games on the live page, by the live game's key: the head to head before first pitch (see headToHead). */
  h2h?: Record<string, HeadToHead>;
  /** Every game in order, for the Standings Elo graph: [season, date, phase, away, home, away score, home score, away Elo after, home Elo after]. */
  games?: [number, string, string, string, string, number, number, number, number][];
}

export function eloSite(res: EloResult, liveGames: { k: string; away: string; home: string; key: string }[]): EloSite {
  const round = (n: number) => Math.round(n);
  const teams: Record<string, number> = {}, week: Record<string, number> = {};
  for (const [id, r] of Object.entries(res.teams)) teams[id] = round(r);
  const hist = new Map<string, number[]>();
  for (const g of res.games) {
    (hist.get(g.away) ?? hist.set(g.away, [g.awayPre]).get(g.away)!).push(g.awayPost);
    (hist.get(g.home) ?? hist.set(g.home, [g.homePre]).get(g.home)!).push(g.homePost);
  }
  for (const id of Object.keys(teams)) { const h = hist.get(id) ?? [ELO.start]; week[id] = round(h[Math.max(0, h.length - 1 - 7)]!); }
  const players: EloSite["players"] = {};
  for (const [id, p] of Object.entries(res.players)) players[id] = [round(p.r), p.pa];
  const pre = new Map(res.games.map((g) => [g.key, g]));
  const live: EloSite["live"] = {};
  for (const l of liveGames) {
    const g = pre.get(l.key);
    live[l.k] = g ? [round(g.awayPre), round(g.homePre)] : [teams[l.away] ?? ELO.start, teams[l.home] ?? ELO.start];
  }
  const games: NonNullable<EloSite["games"]> = res.games.map((g) => [g.season, g.date, g.phase, g.away, g.home, g.awayScore, g.homeScore, round(g.awayPost), round(g.homePost)]);
  return { v: 1, teams, week, players, live, games };
}
