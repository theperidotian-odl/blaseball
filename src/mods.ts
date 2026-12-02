// Rigging for later: weather, mods and flinching.
// Nothing from Blaseball's weather or mod lists is built in. A mod is just a name with optional hooks; give
// names to players, teams or the ballpark (`mods: ["x"]`), set the game's `weather`, and pass the definitions
// in `GameSetup.modDefs`. The engine calls the hooks at the same places Blaseball's sim checks them.
//
//   preTick          start of every pitch tick, before steals (Blaseball: weather, party, mod procs; they end the tick)
//   attributeBonus   added to an attribute's multiplier: multiplier = 1 + sum of bonuses (Blaseball's get_multiplier)
//   threshold        change any named threshold just before its roll
//   flinching        batter flinches: no swing roll, and the strike-zone constant gets +0.2 (see CONFIG / thresholds.ts)
//   afterPlay        look at every event after it is recorded
//
// Hooks draw random numbers from ctx.rng (the game's own stream), so games stay reproducible. Hooks can look but
// not change game state yet; effects that move runners, change score or swap players are the next piece to design.

import type { Rng } from "./rng.js";
import type { PlayEvent, StatName } from "./types.js";

export type Role = "batter" | "pitcher" | "fielder";

/** Every named roll a `threshold` hook can adjust. */
export const ROLL_NAMES = [
  "strike", "swingOnStrike", "swingOnBall", "contactOnStrike", "contactOnBall", "foul",
  "hit", "homeRun", "fly", "double", "triple",
] as const;
export type RollName = (typeof ROLL_NAMES)[number];

/** What a hook can see about the moment it is called in. */
export interface ModContext {
  weather: string | undefined;
  day: number;
  inning: number;
  half: "top" | "bottom";
  outs: number;
  balls: number;
  strikes: number;
  /** Runners on [1st, 2nd, 3rd] (player ids). */
  bases: readonly (string | null)[];
  batterId: string;
  pitcherId: string;
  score: { away: number; home: number };
  rng: Rng;
}

export interface ModHooks {
  preTick?(ctx: ModContext): { note: string } | undefined;
  attributeBonus?(attr: StatName, role: Role, ctx: ModContext): number;
  threshold?(roll: RollName, value: number, ctx: ModContext): number;
  flinching?(ctx: ModContext): boolean;
  afterPlay?(ctx: ModContext, event: PlayEvent): void;
}

/** Mod and weather definitions by name. */
export type ModRegistry = Record<string, ModHooks>;
