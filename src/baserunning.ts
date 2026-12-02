// Baserunning chances. THESE FORMULAS ARE INVENTED, not Blaseball's (Blaseball's were never solved; only the roll order is
// known). They use the stats the Blaseball community believes baserunning depends on, and the constants were chosen so a
// league of average players gives results close to real baseball (about 0.8 steal attempts a team game at about 78% success,
// about 30% of runners going first to third on a single, about 60% scoring from second on a single, about 60% scoring from
// third on a fly out with fewer than two outs, about 0.8 double plays a team game).
//
// Ballpark: inconvenience lowers steal attempts, and elongation lowers steal success and double plays.
//
// Every attribute here is the player's effective attribute from 0 to 1 (after boons, banes and vibes). 0.5 is average, and at
// 0.5 every "lift" below is zero, so an average runner against average fielders gets the base chance.

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

export interface Runner { baseThirst: number; laserlikeness: number; continuation: number; indulgence: number }
/** The ballpark stats baserunning uses (0 to 1, 0.5 is the middle, which changes nothing). */
export interface BaseParks { inconvenience: number; elongation: number }

export interface Fielders { anticapitalism: number; watchfulness: number }

/** Chance a runner tries to steal on one pitch (only asked when the next base is open). */
export function stealAttemptChance(r: Runner, d: Fielders, fromBase: 1 | 2, park: BaseParks): number {
  const eagerness = 0.005 + 0.09 * r.baseThirst ** 2; // eager runners go far more often than shy ones
  const skill = 0.6 + 0.8 * r.laserlikeness; // fast runners go more often
  const wary = 1.3 - 0.6 * d.watchfulness; // watchful defenders discourage attempts
  const awkward = 1 - 0.6 * (park.inconvenience - 0.5); // an inconvenient park lowers attempts
  return clamp(eagerness * skill * wary * awkward * (fromBase === 2 ? 0.25 : 1), 0, 0.25); // stealing third is much rarer
}

/** Chance an attempted steal succeeds. Laserlikeness is the main factor; defenders' anticapitalism works against it. */
export function stealSuccessChance(r: Runner, d: Fielders, park: BaseParks): number {
  // an elongated park (a long way between bases) lowers success
  return clamp(0.48 + 0.6 * r.laserlikeness - 0.25 * (d.anticapitalism - 0.5) - 0.2 * (park.elongation - 0.5), 0.2, 0.97);
}

/** On a single (from first or second) or a double (from first): chance the runner takes one more base than the hit. */
export function extraBaseChance(r: Runner, hit: "1B" | "2B", from: 1 | 2 | 3): number {
  const x = (2 * r.continuation + r.laserlikeness) / 3; // continuation first, speed second
  if (hit === "1B") return from === 1 ? 0.08 + 0.45 * x : 0.35 + 0.5 * x; // first to third / second to home
  return 0.15 + 0.5 * x; // first to home on a double
}

/** Fly out with fewer than two outs: chance the runner tags up and takes the next base. */
export function tagUpChance(r: Runner, from: 1 | 2 | 3): number {
  const y = (r.laserlikeness + r.indulgence) / 2;
  return from === 3 ? 0.35 + 0.5 * y : from === 2 ? 0.05 + 0.4 * y : 0.01 + 0.08 * y;
}

/** Ground out: chance a runner who is not forced advances a base. */
export function groundAdvanceChance(r: Runner, from: 2 | 3): number {
  const y = (r.laserlikeness + r.indulgence) / 2;
  return from === 3 ? 0.25 + 0.5 * y : 0.3 + 0.5 * y;
}

/** Ground ball, runner on first, fewer than two outs: a double play. A tenacious fielder turns more; a fast batter beats it. */
export function doublePlayChance(batterSpeed: number, fielderTenaciousness: number, park: BaseParks): number {
  return clamp(0.3 + 0.3 * (fielderTenaciousness - 0.5) - 0.3 * (batterSpeed - 0.5) - 0.2 * (park.elongation - 0.5), 0.05, 0.6);
}

/** Otherwise: chance the lead runner is forced out (fielder's choice). A fast lead runner is rarely caught. */
export function fieldersChoiceChance(leadRunnerSpeed: number): number {
  return clamp(0.3 - 0.2 * (leadRunnerSpeed - 0.5), 0.1, 0.5);
}
