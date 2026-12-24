// What the daily run does for betting: puts up the bets on offer (site data file bets.json) and settles finished ones.
// Only used while CONFIG.betting.enabled is on (or a test turns it on).

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { instantOf } from "../clock.js";
import { CONFIG } from "../config.js";
import { gameKey, idsOf } from "../elo.js";
import type { DayBuffer, League } from "../league.js";
import { PLAYS_DIR, type LiveGame } from "../live.js";
import type { Directory } from "../publicdata.js";
import { addInto, blankBat, blankPit, type BatLine, type PitLine } from "../stats.js";
import type { OpenBoard } from "./book.js";
import { seasonOdds } from "./futures.js";
import { factsOf, type GameFacts } from "./lines.js";
import { futuresMarkets, gameMarkets, isFuture, parseSelection, settleFuture, settleGame, type FuturesBoard, type GameBoard, type Outcome } from "./markets.js";
import { forecastGame, rateBook, type RateBook } from "./model.js";

export const BETS_FILE = "bets.json";
export const lockMs = (): number => CONFIG.betting.lockMinutes * 60_000;

export interface Board { v: 1; at: number; date?: string; games: GameBoard[]; futures?: FuturesBoard & { lockAt: number } }

/** Everyone's public totals, all seasons and phases added up. */
export function publicRates(league: League): RateBook {
  const add = <T extends object>(rec: Record<string, T>, blank: () => T): Record<string, T> => {
    const out: Record<string, T> = {};
    for (const [k, l] of Object.entries(rec)) addInto((out[k.split("|")[2]!] ??= blank()), l);
    return out;
  };
  const bat = add<BatLine>(league.book.bat, blankBat), pit = add<PitLine>(league.book.pit, blankPit);
  return rateBook(bat, pit, new Set([...Object.keys(pit), ...league.teams.flatMap((t) => t.rotation)]));
}

interface Slate { date: string; away: string; home: string; startSec: number; asp: string; hsp: string; awayLineup: string[]; homeLineup: string[] }

/**
 * The games of the next match day that can still be bet on. For the day in progress they are read from the simulated day, but
 * ONLY who plays, when, the starters and the batting orders, all public before the game. Playoff games are never listed: who
 * plays a later game depends on results nobody has seen, and they follow each other too closely to open and close bets.
 */
function slate(league: League, buf: DayBuffer | undefined, now: number): Slate[] {
  const open = (s: { date: string; startSec: number }): boolean => now < instantOf(s.date, s.startSec) - lockMs();
  const byId = new Map(league.teams.map((t) => [t.id, t]));
  const today: Slate[] = buf?.kind === "regular" ? buf.games.filter((g) => g.phase === "regular").map((g) => ({
    date: buf.date, away: g.awayId, home: g.homeId, startSec: g.startSec, asp: g.awayStarterId, hsp: g.homeStarterId, awayLineup: [...g.awayLineup], homeLineup: [...g.homeLineup],
  })).filter(open) : [];
  if (today.length) return today.sort(order);
  for (const d of league.schedule()) {
    if (d.kind !== "regular" || (buf && d.date <= buf.date)) continue;
    const games = d.games.filter((g) => !g.ev && g.asp && g.hsp).map((g): Slate => ({
      date: d.date, away: g.away, home: g.home, startSec: g.sec, asp: g.asp!, hsp: g.hsp!, awayLineup: byId.get(g.away)!.lineup, homeLineup: byId.get(g.home)!.lineup,
    })).filter(open);
    if (games.length) return games.sort(order);
  }
  return [];
}
const order = (a: Slate, b: Slate): number => a.startSec - b.startSec || (a.away < b.away ? -1 : 1);

/** `buf`: the match day in progress or just finished, if any. */
export function buildBoard(league: League, buf: DayBuffer | undefined, now: number): Board {
  const rates = publicRates(league), games = slate(league, buf, now);
  const board: Board = { v: 1, at: now, games: games.map((g) => {
    const key = gameKey(g.date, g.startSec, g.away, g.home);
    const away = { id: g.away, lineup: g.awayLineup, starter: g.asp }, home = { id: g.home, lineup: g.homeLineup, starter: g.hsp };
    // Seeded by the game and how many games are in the books, so odds only move when there are new results.
    const f = forecastGame(away, home, rates, `odds|${key}|${league.book.games.length}`);
    return { key, lockAt: instantOf(g.date, g.startSec) - lockMs(), away: g.away, home: g.home, asp: g.asp, hsp: g.hsp, markets: gameMarkets(key, away, home, f) };
  }) };
  if (games[0]) board.date = games[0].date;
  // Season-long bets are open between match days and close with the next day's first game.
  if (!league.open) {
    let next; try { next = league.nextDay(); } catch { /* no season on the calendar */ }
    const first = next && instantOf(next.date, (next.kind === "playoff" ? CONFIG.playoffs.startHour : CONFIG.schedule.firstSlotHour) * 3600) - lockMs();
    if (next && first! > now) {
      const odds = seasonOdds({ teams: league.teams, rates, ledger: [...league.ledger.values()], season: next.season, seed: `odds|${league.book.games.length}`, ...(league.run ? { run: league.run } : {}) });
      board.futures = { season: next.season, lockAt: first!, markets: futuresMarkets(next.season, odds) };
    }
  }
  return board;
}

/** The board as the bet taker needs it. */
export function openBoard(b: Board): OpenBoard {
  const odds = new Map<string, number>(), lockAt = new Map<string, number>();
  const add = (event: string, lock: number, markets: GameBoard["markets"]): void => { lockAt.set(event, lock); for (const m of markets) for (const s of m.selections) odds.set(s.id, s.odds); };
  for (const g of b.games) add(g.key, g.lockAt, g.markets);
  if (b.futures) add(`f:${b.futures.season}`, b.futures.lockAt, b.futures.markets);
  return { odds, lockAt };
}

/** How any selection came out, from the public files; undefined while it isn't decided. A game that never took place is void. */
export function resultsFrom(league: League, dataDir: string, players: Directory["players"]): (selectionId: string) => Outcome | undefined {
  const cache = new Map<string, GameFacts | undefined>();
  const facts = (key: string): GameFacts | undefined => {
    if (!cache.has(key)) {
      const file = join(dataDir, PLAYS_DIR, `${key}.json`);
      if (/^\d{4}-\d\d-\d\d\/\d+-[A-Z]+-[A-Z]+$/.test(key) && existsSync(file)) { const g = JSON.parse(readFileSync(file, "utf8")) as LiveGame; cache.set(key, factsOf(key, g, idsOf(g, players))); }
      else cache.set(key, undefined);
    }
    return cache.get(key);
  };
  const lastDone = league.open ? undefined : league.book.games.reduce((m, g) => (g.date > m ? g.date : m), "");
  return (id) => {
    const { event } = parseSelection(id);
    if (isFuture(event)) { const s = league.book.seasons.find((x) => `f:${x.season}` === event); return s && settleFuture(id, s); }
    const g = facts(event);
    if (g) return settleGame(id, g);
    const date = event.slice(0, 10);
    return (league.open ? date < league.open.date : date <= lastDone!) ? "void" : undefined;
  };
}
