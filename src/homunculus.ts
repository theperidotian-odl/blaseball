// The Homunculus: a player who starts at 1 in every attribute and grows by playing (Peridot, 2026-12-22, a test run).
//
// After each game they play they gain 1d4 points in one attribute picked at random from all 26. Growth stops for good once any
// attribute reaches 100. Mark a player with "yes" in the Players tab's optional Homunculus column; their row holds the STARTING
// attributes (1 in each) and is never written back to.
//
// Nothing is saved: the attributes are worked out from the starting row, the league's private seed and the number of games they
// have played (from the stats book), so running a day again always gives the same player. The All-Star game and the Toilet Bowl
// are in no stats book, so they do not count.

import { CONFIG } from "./config.js";
import { makeRng } from "./rng.js";
import type { Book } from "./stats.js";
import { STAT_NAMES, type Player, type StatName, type Stats, type Team } from "./types.js";

/** Sides on the growth die. */
export const GROWTH_DIE = 4;

export interface Growth { game: number; stat: StatName; points: number }

const points = (v: number): number => Math.round(v * CONFIG.statScale);

/** What a homunculus gains over their first `games` games, in order. Shorter than `games` once an attribute has maxed out. */
export function growthLog(player: Player, games: number, seed: string): Growth[] {
  const now = Object.fromEntries(STAT_NAMES.map((s) => [s, points(player.stats[s])])) as Record<StatName, number>;
  const out: Growth[] = [];
  for (let game = 1; game <= games; game++) {
    if (STAT_NAMES.some((s) => now[s] >= CONFIG.statScale)) break;
    const rng = makeRng(`${seed}|homunculus|${player.id}|${game}`);
    const stat = STAT_NAMES[Math.floor(rng() * STAT_NAMES.length)]!;
    const gain = Math.min(1 + Math.floor(rng() * GROWTH_DIE), CONFIG.statScale - now[stat]);
    now[stat] += gain;
    out.push({ game, stat, points: gain });
  }
  return out;
}

/** The player after `games` games. Anyone who is not a homunculus is returned unchanged. */
export function grown(player: Player, games: number, seed: string): Player {
  if (!player.homunculus) return player;
  const total = Object.fromEntries(STAT_NAMES.map((s) => [s, points(player.stats[s])])) as Record<StatName, number>;
  for (const g of growthLog(player, games, seed)) total[g.stat] += g.points;
  return { ...player, stats: Object.fromEntries(STAT_NAMES.map((s) => [s, total[s] / CONFIG.statScale])) as Stats };
}

/** The team with its homunculi as they are now; the same team object if it has none. */
export function grownTeam(team: Team, played: Map<string, number>, seed: string): Team {
  if (!team.players.some((p) => p.homunculus)) return team;
  return { ...team, players: team.players.map((p) => grown(p, played.get(p.id) ?? 0, seed)) };
}

/** Games every homunculus on these teams has played: every season and phase, for whichever team, from the revealed games. */
export function homunculusGames(teams: Team[], book: Book): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of teams) for (const p of t.players) if (p.homunculus) out.set(p.id, 0);
  if (out.size === 0) return out;
  for (const [key, line] of Object.entries(book.bat)) {
    const id = key.split("|")[2]!;
    if (out.has(id)) out.set(id, out.get(id)! + line.g);
  }
  return out;
}
