// Blaseball's roll thresholds, taken from SIBR's reverse-engineering (xSke/resim, formulas.py, seasons 14-17).
// Each check in a plate appearance is "roll a number 0-1, it is a yes if it is below the threshold".
// All attribute values passed in are already the effective ones (factor multiplier and jersey applied).
// A threshold of NaN never passes, exactly like the original.

import { CONFIG } from "./config.js";
import type { ParkStats, Stats } from "./types.js";

export const NEUTRAL_PARK: ParkStats = {
  grandiosity: 0.5,
  fortification: 0.5,
  viscosity: 0.5,
  ominousness: 0.5,
  forwardness: 0.5,
  obtuseness: 0.5,
  elongation: 0.5,
  inconvenience: 0.5,
  hype: 0,
};

/** Everything a threshold needs about one batter-vs-pitcher-vs-fielder moment. */
export interface Matchup {
  batter: Stats;
  pitcher: Stats;
  fielder: Stats;
  /** Vibes, each in roughly -1..1 (see vibes()). */
  batterVibes: number;
  pitcherVibes: number;
  fielderVibes: number;
  park: ParkStats;
  topOfInning: boolean;
}

/**
 * Vibes: a sine wave over the day number whose speed depends on buoyancy.
 * frequency = 6 + round(10 x buoyancy); phase = sin(pi x (2/frequency x day + 0.5));
 * vibes = 0.5 x ((phase - 1) x pressurization + (phase + 1) x cinnamon).
 * `baseBuoyancy` is the player's own buoyancy, before any multiplier or jersey.
 */
export function vibes(baseBuoyancy: number, pressurization: number, cinnamon: number, day: number): number {
  const frequency = 6 + Math.round(10 * baseBuoyancy);
  const phase = Math.sin(Math.PI * ((2 / frequency) * day + 0.5));
  return 0.5 * ((phase - 1) * pressurization + (phase + 1) * cinnamon);
}

const v = (value: number, vibe: number) => value * (1 + 0.2 * vibe);
const mid = (x: number) => x - 0.5;

export function strikeThreshold(m: Matchup, flinching = false): number {
  const c = CONFIG.strike;
  const ruth = v(m.pitcher.ruthlessness, m.pitcherVibes);
  const constant = c.constant + (flinching ? 0.2 : 0);
  const t = constant + c.ruthlessness * ruth + c.forwardness * m.park.forwardness + c.musclitude * m.batter.musclitude;
  return Math.min(t, c.cap);
}

export function swingOnStrikeThreshold(m: Matchup): number {
  const b = m.batter;
  const div = v(b.divinity, m.batterVibes);
  const musc = v(b.musclitude, m.batterVibes);
  const thwack = v(b.thwackability, m.batterVibes);
  const invpath = (1 - b.patheticism) * (1 + 0.2 * m.batterVibes);
  const ruth = v(m.pitcher.ruthlessness, m.pitcherVibes);
  const combined = (div + musc + invpath + thwack) / 4;
  return 0.7 + 0.35 * combined - 0.4 * ruth + 0.2 * mid(m.park.viscosity);
}

export function swingOnBallThreshold(m: Matchup): number {
  const moxie = v(m.batter.moxie, m.batterVibes);
  const path = m.batter.patheticism;
  const ruth = v(m.pitcher.ruthlessness, m.pitcherVibes);
  const combined = (12 * ruth - 5 * moxie + 5 * path + 4 * m.park.viscosity) / 20;
  if (combined < 0) return NaN;
  return Math.max(Math.min(combined ** 1.5, 0.95), 0.1);
}

function contactParkSum(p: ParkStats): number {
  return (mid(p.fortification) + 3 * mid(p.viscosity) - 6 * mid(p.forwardness)) / 10;
}

export function contactOnStrikeThreshold(m: Matchup): number {
  const b = m.batter;
  const combined = ((b.divinity + b.musclitude + b.thwackability - b.patheticism) / 2) * (1 + 0.2 * m.batterVibes);
  if (combined < 0) return NaN;
  const ruth = v(m.pitcher.ruthlessness, m.pitcherVibes);
  const c = CONFIG.contactOnStrike;
  return Math.min(c.cap, c.constant - 0.08 * ruth + 0.16 * contactParkSum(m.park) + c.batting * combined ** 1.2);
}

export function contactOnBallThreshold(m: Matchup): number {
  const invpath = Math.max((1 - m.batter.patheticism) * (1 + 0.2 * m.batterVibes), 0);
  const ruth = v(m.pitcher.ruthlessness, m.pitcherVibes);
  const c = CONFIG.contactOnBall;
  return Math.min(c.cap, c.constant - 0.1 * ruth + c.patheticism * invpath ** 1.5 + 0.14 * contactParkSum(m.park));
}

export function foulThreshold(m: Matchup): number {
  const b = m.batter;
  const sum =
    (v(b.musclitude, m.batterVibes) + v(b.thwackability, m.batterVibes) + v(b.divinity, m.batterVibes)) / 3;
  // Home team batting (bottom of the inning) is the one that gets the ballpark's hype.
  const batterHype = m.topOfInning ? 0 : m.park.hype;
  const pitcherHype = m.topOfInning ? m.park.hype : 0;
  const hypediff = (batterHype - pitcherHype) * (1 + 0.2 * m.batterVibes);
  return 0.25 + 0.1 * m.park.forwardness - 0.1 * m.park.obtuseness + 0.1 * sum + 0.02 * hypediff;
}

/** Chance the ball in play is a hit (the roll is "not an out" when it is below this). */
export function hitThreshold(m: Matchup): number {
  const p = m.park;
  const thwack = v(m.batter.thwackability, m.batterVibes);
  const unthwack = v(m.pitcher.unthwackability, m.pitcherVibes);
  const omni = v(m.fielder.omniscience, m.fielderVibes);
  const bp =
    (55 * mid(p.grandiosity) +
      51 * mid(p.forwardness) +
      40 * mid(p.obtuseness) -
      17 * mid(p.viscosity) -
      17 * mid(p.ominousness) -
      10 * mid(p.inconvenience)) /
    100;
  return CONFIG.out.constant + 0.1 * thwack - 0.08 * unthwack - 0.064 * omni + 0.02 * bp;
}

export function homeRunThreshold(m: Matchup): number {
  const p = m.park;
  const div = v(m.batter.divinity, m.batterVibes);
  const opw = v(m.pitcher.overpowerment, m.pitcherVibes);
  const supp = v(m.pitcher.suppression, m.pitcherVibes);
  const parkSum =
    0.4 * mid(p.grandiosity) +
    0.2 * mid(p.fortification) +
    0.08 * mid(p.viscosity) +
    0.08 * mid(p.ominousness) -
    0.24 * mid(p.forwardness);
  return 0.12 + 0.16 * div - 0.08 * ((10 * opw + supp) / 11) - 0.18 * parkSum;
}

/** Given an out: chance it is a fly out (otherwise a ground out). Uses the batter's suppression, as the original does. */
export function flyThreshold(m: Matchup): number {
  const hype = m.park.hype * (m.topOfInning ? 1 : -1);
  const buoy = m.batter.buoyancy;
  const supp = m.batter.suppression;
  const t = 0.18 + 0.3 * (buoy + 0.2 * hype) - 0.16 * (supp + 0.2 * hype) - 0.1 * mid(m.park.ominousness);
  return Math.max(t, 0.01);
}

export function doubleThreshold(m: Matchup): number {
  const p = m.park;
  const musc = v(m.batter.musclitude, m.batterVibes);
  const opw = v(m.pitcher.overpowerment, m.pitcherVibes);
  const chase = v(m.fielder.chasiness, m.fielderVibes);
  const parkSum =
    0.027 * mid(p.forwardness) - 0.015 * mid(p.elongation) - 0.01 * mid(p.ominousness) - 0.008 * mid(p.viscosity);
  return CONFIG.double.constant + 0.2 * musc - 0.04 * opw - 0.08 * chase + parkSum;
}

export function tripleThreshold(m: Matchup): number {
  const p = m.park;
  const hype = p.hype * (m.topOfInning ? 1 : -1);
  const gf = (m.batter.groundFriction - 0.2 * hype) * (1 + 0.2 * m.batterVibes);
  const opw = (m.pitcher.overpowerment + 0.2 * hype) * (1 + 0.2 * m.pitcherVibes);
  const chase = (m.fielder.chasiness + 0.2 * hype) * (1 + 0.2 * m.fielderVibes);
  const parkSum =
    (3 * mid(p.forwardness) + 5 * mid(p.grandiosity) + 5 * mid(p.obtuseness) - mid(p.viscosity) - mid(p.ominousness)) / 15;
  return CONFIG.triple.constant + 0.2 * gf - 0.04 * opw - 0.05 * chase + 0.1 * parkSum;
}
