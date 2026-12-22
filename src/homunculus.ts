// The Homunculus: a player who starts at the bottom in every attribute and grows by playing (Peridot, 2026-12-22, a test run).
//
// After each game they play, one attribute picked at random from all 26 improves by 1d6, and then every attribute (that one
// included) has its own 10% chance to improve by 1. Growth stops for good once any attribute reaches its best. A higher
// Patheticism is worse, so it works in reverse: it starts at 99, gains lower it, and its best is 0. Mark a player with "yes" in
// the Players tab's optional Homunculus column; their row holds the STARTING attributes and is never written back to.
// homunculus-setup.ts makes that row.
//
// Nothing is saved: the attributes are worked out from the starting row, the league's private seed and the number of games they
// have played (from the stats book), so running a day again always gives the same player. The All-Star game and the Toilet Bowl
// are in no stats book, so they do not count.

import { CONFIG } from "./config.js";
import { makeRng } from "./rng.js";
import type { Book } from "./stats.js";
import { STAT_NAMES, type Player, type StatName, type Stats, type Team } from "./types.js";

/** Sides on the die for the one attribute picked after a game. */
export const GROWTH_DIE = 6;
/** Every attribute's own chance to improve by 1 after a game, on top of the die. */
export const GROWTH_CHANCE = 0.1;

/** Attributes a homunculus improves by lowering (Peridot, 2026-12-22). */
export const REVERSED: ReadonlySet<StatName> = new Set<StatName>(["patheticism"]);
/** Starting points: 1 from the worst end in every attribute. */
export const startPoints = (s: StatName): number => (REVERSED.has(s) ? CONFIG.statScale - 1 : 1);

/** What improved after a homunculus's `game`th game: the attribute the die went to, and those that got the extra 1. */
export interface Growth { game: number; die: { stat: StatName; points: number }; extra: StatName[] }

/** Points left before an attribute is at its best. */
const room = (s: StatName, now: number): number => (REVERSED.has(s) ? now : CONFIG.statScale - now);

const points = (v: number): number => Math.round(v * CONFIG.statScale);

type Points = Record<StatName, number>;
const startOf = (player: Player): Points => Object.fromEntries(STAT_NAMES.map((s) => [s, points(player.stats[s])])) as Points;
/** Improves an attribute, never past its best. */
const improve = (now: Points, s: StatName, by: number): void => { now[s] += Math.min(by, room(s, now[s])) * (REVERSED.has(s) ? -1 : 1); };
const apply = (now: Points, g: Growth): void => {
  improve(now, g.die.stat, g.die.points);
  for (const s of g.extra) improve(now, s, 1);
};

/** What a homunculus gains over their first `games` games, in order. Shorter than `games` once an attribute has maxed out. */
export function growthLog(player: Player, games: number, seed: string): Growth[] {
  const now = startOf(player);
  const out: Growth[] = [];
  for (let game = 1; game <= games; game++) {
    if (STAT_NAMES.some((s) => room(s, now[s]) <= 0)) break;
    const rng = makeRng(`${seed}|homunculus|${player.id}|${game}`);
    const stat = STAT_NAMES[Math.floor(rng() * STAT_NAMES.length)]!;
    const die = { stat, points: 1 + Math.floor(rng() * GROWTH_DIE) };
    const g: Growth = { game, die, extra: STAT_NAMES.filter(() => rng() < GROWTH_CHANCE) };
    apply(now, g);
    out.push(g);
  }
  return out;
}

/** The player after `games` games. Anyone who is not a homunculus is returned unchanged. */
export function grown(player: Player, games: number, seed: string): Player {
  if (!player.homunculus) return player;
  const now = startOf(player);
  for (const g of growthLog(player, games, seed)) apply(now, g);
  return { ...player, stats: Object.fromEntries(STAT_NAMES.map((s) => [s, now[s] / CONFIG.statScale])) as Stats };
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
