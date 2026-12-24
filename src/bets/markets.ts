// The bets on offer: what each one is called, its price, and how it settles.
//
// A selection's id says everything needed to settle it, so a ticket can be settled from the public files alone:
//   <game key>|ml||<team id>              moneyline: the team wins
//   <game key>|rl|<line>|<team id>        run line: the team's runs plus the line beat the other team's
//   <game key>|tot|<line>|over or under   total runs of both teams
//   <game key>|tt:<team id>|<line>|...    one team's runs
//   <game key>|hits:<player id>|<line>|.. a batter's hits;  hr: home runs;  tb: total bases;  so: a pitcher's strikeouts
//   f:<season>|champion||<team id>        futures: wins the final;  playoffs: makes the top 8
// Lines are always half numbers, so a bet can't land exactly on one.

import { CONFIG } from "../config.js";
import type { SeasonSummary } from "../stats.js";
import { totalBases, type GameFacts } from "./lines.js";
import { chance, over, type GameForecast, type Hist, type SideInput } from "./model.js";

export type Outcome = "won" | "lost" | "void";
export interface Selection {
  id: string;
  /** Decimal odds: what a stake of 1 pays back in all, stake included. */
  odds: number;
}
export interface Market { market: string; line?: number; selections: Selection[] }
export interface GameBoard { key: string; lockAt: number; away: string; home: string; asp: string; hsp: string; markets: Market[] }
export interface FuturesBoard { season: number; markets: Market[] }

/** The price of a chance after the house's cut, or undefined when it is too long a shot or too sure a thing to offer. */
export function price(p: number, cut: number = CONFIG.betting.houseCut): number | undefined {
  if (!(p >= CONFIG.betting.minChance && p <= CONFIG.betting.maxChance)) return undefined;
  return Math.max(1.01, Math.floor(100 / (p * (1 + cut)) + 1e-9) / 100);
}

/** American style: +150 (100 wins 150), -200 (200 wins 100). */
export function american(odds: number): string {
  return odds >= 2 ? `+${Math.round((odds - 1) * 100)}` : `-${Math.round(100 / (odds - 1))}`;
}

/** A market whose selections are [id, chance]. Selections that can't be priced are left out; undefined when none are left. */
function market(prefix: string, name: string, line: number | undefined, sides: [string, number][]): Market | undefined {
  const selections = sides.flatMap(([side, p]) => { const odds = price(p); return odds === undefined ? [] : [{ id: `${prefix}|${name}|${line ?? ""}|${side}`, odds }]; });
  return selections.length ? { market: name, ...(line !== undefined ? { line } : {}), selections } : undefined;
}

/** The half-number line closest to an even bet. */
function evenLine(pOver: (line: number) => number, from = 0.5): number {
  let best = from, gap = Infinity;
  for (let l = from; l < 60; l++) { const g = Math.abs(pOver(l) - 0.5); if (g >= gap) break; gap = g; best = l; }
  return best;
}

export function gameMarkets(key: string, away: SideInput, home: SideInput, f: GameForecast): Market[] {
  const out: (Market | undefined)[] = [];
  const ou = (name: string, line: number, p: number): void => { out.push(market(key, name, line, [["over", p], ["under", 1 - p]])); };
  const pHome = chance(f, (a, h) => h > a);
  out.push(market(key, "ml", undefined, [[away.id, 1 - pHome], [home.id, pHome]]));
  // the favourite gives a run and a half
  const fav = pHome >= 0.5 ? home.id : away.id, dog = fav === home.id ? away.id : home.id;
  const pCover = chance(f, (a, h) => (fav === home.id ? h - a : a - h) > 1.5);
  for (const [team, line, p] of [[fav, -1.5, pCover], [dog, 1.5, 1 - pCover]] as const) out.push(market(key, "rl", line, [[team, p]]));
  const total = (l: number): number => chance(f, (a, h) => a + h > l), main = evenLine(total);
  for (const l of [main - 2, main, main + 2]) if (l > 0) ou("tot", l, total(l));
  for (const s of [away, home]) {
    const p = (l: number): number => chance(f, (a, h) => (s === away ? a : h) > l);
    const l = evenLine(p);
    ou(`tt:${s.id}`, l, p(l));
  }
  const player = (kind: string, id: string, h: Hist, lines: number[]): void => { for (const l of lines) ou(`${kind}:${id}`, l, over(h, l)); };
  for (const s of [away, home]) {
    const so = f.so[s.starter]!;
    player("so", s.starter, so, [evenLine((l) => over(so, l))]);
    for (const id of s.lineup) {
      player("hits", id, f.hits[id]!, [0.5, 1.5]);
      player("tb", id, f.tb[id]!, [1.5]);
      player("hr", id, f.hr[id]!, [0.5]);
    }
  }
  return out.filter((m): m is Market => m !== undefined);
}

export function futuresMarkets(season: number, odds: { champion: Record<string, number>; playoffs: Record<string, number> }): Market[] {
  return (["champion", "playoffs"] as const).flatMap((name) => market(`f:${season}`, name, undefined, Object.entries(odds[name])) ?? []);
}

export interface Parsed { event: string; market: string; subject: string; line: number; side: string }
export function parseSelection(id: string): Parsed {
  const [event, name, line, side] = id.split("|");
  if (!event || !name || !side || line === undefined) throw new Error(`Not a bet: "${id}"`);
  const [market, subject = ""] = name.split(":") as [string, string?];
  return { event, market, subject, line: line === "" ? 0 : Number(line), side };
}
export const isFuture = (event: string): boolean => event.startsWith("f:");

/** How a bet on a finished game came out. Bets on a player who did not appear are void (the stake comes back). */
export function settleGame(id: string, g: GameFacts): Outcome {
  const s = parseSelection(id);
  if (s.event !== g.key) throw new Error(`"${id}" is not a bet on ${g.key}`);
  const ou = (n: number): Outcome => (n === s.line ? "void" : (n > s.line) === (s.side === "over") ? "won" : "lost");
  const runs = (team: string): [number, number] => {
    if (team === g.away) return [g.awayRuns, g.homeRuns];
    if (team === g.home) return [g.homeRuns, g.awayRuns];
    throw new Error(`"${id}": ${team} did not play in this game`);
  };
  switch (s.market) {
    case "ml": case "rl": { const [mine, theirs] = runs(s.side), d = mine + s.line - theirs; return d > 0 ? "won" : d < 0 ? "lost" : "void"; }
    case "tot": return ou(g.awayRuns + g.homeRuns);
    case "tt": return ou(runs(s.subject)[0]);
    case "so": { const l = g.pit[s.subject]; return l ? ou(l.k) : "void"; }
    case "hits": case "hr": case "tb": {
      const l = g.bat[s.subject];
      return !l || l.pa === 0 ? "void" : ou(s.market === "hits" ? l.h : s.market === "hr" ? l.hr : totalBases(l));
    }
    default: throw new Error(`Unknown kind of bet "${s.market}"`);
  }
}

/** How a futures bet came out, once its season is over. */
export function settleFuture(id: string, season: SeasonSummary): Outcome {
  const s = parseSelection(id);
  if (s.event !== `f:${season.season}`) throw new Error(`"${id}" is not a bet on season ${season.season}`);
  if (s.market === "champion") return season.champion === s.side ? "won" : "lost";
  if (s.market === "playoffs") return season.seeds.includes(s.side) ? "won" : "lost";
  throw new Error(`Unknown kind of bet "${s.market}"`);
}
