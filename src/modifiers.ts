import { CONFIG } from "./config.js";
import type { FactorName, GameFactors, JerseyAdjustment, Location, Player, Stats, Team } from "./types.js";
import { FACTOR_KEYS, FACTOR_NAMES, STAT_NAMES } from "./types.js";

export interface StatBreakdown {
  base: Stats;
  /** Categories where the player's boon matches today's game. */
  boonsHit: FactorName[];
  /** Categories where the player's bane matches today's game. */
  banesHit: FactorName[];
  /** How many boons the matches count for after weighting (a night boon counts 3, a dawn boon 1.5, any other 1). */
  boonCount: number;
  /** Same for banes. */
  baneCount: number;
  /** 1 + 0.1 x (boonCount - baneCount). Applied to every attribute (inverted for the "lower is better" ones). */
  combined: number;
  /** Per-stat jersey points added after the multiplier (0 where none). */
  jersey: Stats;
  effective: Stats;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * Attributes where a bigger number is worse for the player (or, for buoyancy, is entered inverted in Blaseball's
 * formulas). Blaseball divides these by the multiplier instead of multiplying, so a x1.2 day always helps.
 */
export const INVERSE_STATS: readonly string[] = ["patheticism", "tragicness", "buoyancy"];

/** Today's value in each category for a player on this side (location is home/away). */
export function todaysValues(factors: GameFactors, side: Location): Record<FactorName, string> {
  return { ...factors, location: side };
}

/**
 * A player's attributes for one game: base x (1 + 0.1 per matching boon - 0.1 per matching bane; a night pick counts 3, a dawn pick 1.5), divided by that
 * instead for the inverse attributes, then plus the jersey's per-attribute points (if a jersey is worn).
 */
export function effectiveStats(player: Player, factors: GameFactors, side: Location, jersey?: JerseyAdjustment): StatBreakdown {
  const today = todaysValues(factors, side);
  const boonsHit = FACTOR_NAMES.filter((f) => player.boons[f] === today[f]);
  const banesHit = FACTOR_NAMES.filter((f) => player.banes[f] === today[f]);
  const weight = (f: FactorName) => (f === "timeOfDay" ? CONFIG.timeWeight[today.timeOfDay] ?? 1 : 1);
  const boonCount = boonsHit.reduce((n, f) => n + weight(f), 0);
  const baneCount = banesHit.reduce((n, f) => n + weight(f), 0);
  // concessions being digested add to the multiplier (never below 0.1) and add points after it, like a jersey
  const combined = Math.max(0.1, 1 + CONFIG.boonStep * (boonCount - baneCount) + (player.digesting?.multiplier ?? 0));
  const effective = {} as Stats;
  const jerseyPoints = {} as Stats;
  for (const stat of STAT_NAMES) {
    jerseyPoints[stat] = jersey?.[stat] ?? 0;
    const inverse = INVERSE_STATS.includes(stat);
    const scaled = inverse ? player.stats[stat] / combined : player.stats[stat] * combined;
    // food points always help when positive, so they lower the "bigger is worse" attributes
    const food = (player.digesting?.points[stat] ?? 0) * (inverse ? -1 : 1);
    effective[stat] = clamp(scaled + jerseyPoints[stat] + food, CONFIG.statMin, CONFIG.statMax);
  }
  return { base: { ...player.stats }, boonsHit, banesHit, boonCount, baneCount, combined, jersey: jerseyPoints, effective };
}

/** Returns a list of problems (empty = fine). Catches typos in boons and banes. */
export function validatePlayer(player: Player): string[] {
  const problems: string[] = [];
  for (const [kind, picks] of [["boon", player.boons], ["bane", player.banes]] as const) {
    for (const [factor, value] of Object.entries(picks)) {
      if (!(FACTOR_NAMES as readonly string[]).includes(factor)) {
        problems.push(`${player.name}: unknown ${kind} category "${factor}"`);
        continue;
      }
      const allowed = FACTOR_KEYS[factor as FactorName];
      if (!allowed.includes(value as string)) {
        problems.push(`${player.name}: "${String(value)}" is not a valid ${factor} ${kind} (allowed: ${allowed.join(", ")})`);
      }
    }
  }
  return problems;
}

/** Problems with a team's jersey definitions (empty = fine). */
export function validateJerseys(team: Team): string[] {
  const problems: string[] = [];
  for (const [name, adj] of Object.entries(team.jerseys ?? {})) {
    if (!name.trim()) problems.push(`${team.name}: jersey names can't be empty`);
    for (const [stat, points] of Object.entries(adj)) {
      if (!(STAT_NAMES as readonly string[]).includes(stat)) {
        problems.push(`${team.name}: jersey "${name}" has unknown stat "${stat}"`);
      } else if (typeof points !== "number" || !Number.isFinite(points)) {
        problems.push(`${team.name}: jersey "${name}" ${stat} adjustment ${String(points)} must be a finite number`);
      }
    }
  }
  return problems;
}
