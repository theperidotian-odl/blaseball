// Ballpark outfield size and shape: wall distances in feet to five points of the outfield, and the wall's height, turned into
// how much more or less often home runs, doubles and triples happen in that park, and which outfielder the ball goes to.
//
// Switched off by CONFIG.ballparks.enabled. While it is off, the job never reads the Ballparks tab, no team's park has
// dimensions, and the engine plays exactly as before (same random draws, same results).
//
// The model, per field direction (left, left-center, center, right-center, right):
//   home runs:  each foot shorter than the typical park raises home runs that way by about 2%; each foot of wall above 8 ft lowers
//               them by about 2.5%. The five directions are averaged, the corners counting most (that's where most home runs go).
//   doubles:    deeper gaps and taller walls (balls off the wall) mean more doubles.
//   triples:    a deeper park overall, mostly the gaps and center, means more triples.
// Each result is a multiplier on the sim's own threshold for that roll (1 = no change), kept inside CONFIG.ballparks limits so
// even an odd park stays in the range real MLB parks show.

import { CONFIG } from "./config.js";

export const PARK_POINTS = ["lf", "lcf", "cf", "rcf", "rf"] as const;
export type ParkPoint = (typeof PARK_POINTS)[number];

/** Outfield wall distances from home plate in feet, and wall height in feet at left, center and right. */
export interface ParkDims {
  lf: number;
  lcf: number;
  cf: number;
  rcf: number;
  rf: number;
  /** Wall height at left, center and right field (one number on the sheet means the same all the way round). */
  wall: [number, number, number];
}

/** A typical MLB park: what a blank row on the Ballparks tab means, and what every effect is measured against. */
export const TYPICAL_PARK: ParkDims = { lf: 330, lcf: 375, cf: 400, rcf: 375, rf: 330, wall: [8, 8, 8] };

export interface ParkEffects {
  /** Multipliers on the home run, double and triple thresholds (1 = typical park). */
  hr: number;
  double: number;
  triple: number;
  /** How often a ball in play goes to each outfielder compared with now (the three always add up to 3, so infielders are unchanged). */
  outfield: { LF: number; CF: number; RF: number };
  /** Rough run factor (1 = typical): runs scored in this park compared with a typical one, for OPS+ and ERA+. */
  runs: number;
}

const NEUTRAL_EFFECTS: ParkEffects = { hr: 1, double: 1, triple: 1, outfield: { LF: 1, CF: 1, RF: 1 }, runs: 1 };

const clamp = (x: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, x));
const dist = (d: ParkDims) => PARK_POINTS.map((p) => d[p]);
/** Wall height at each of the five points: the corners and center as given, the gaps halfway between. */
const walls = (d: ParkDims) => [d.wall[0], (d.wall[0] + d.wall[1]) / 2, d.wall[1], (d.wall[1] + d.wall[2]) / 2, d.wall[2]];

/** Where home runs go (left to right): mostly the corners. Where triples go: mostly the gaps and center. */
const HR_SHARE = [0.25, 0.2, 0.1, 0.2, 0.25];
const TRIPLE_SHARE = [0.1, 0.25, 0.3, 0.25, 0.1];

export function parkEffects(d: ParkDims | undefined): ParkEffects {
  if (!d) return NEUTRAL_EFFECTS;
  const k = CONFIG.ballparks;
  const D = dist(d), W = walls(d), B = dist(TYPICAL_PARK), BW = walls(TYPICAL_PARK);

  let hr = 0, trp = 0;
  for (let i = 0; i < 5; i++) {
    hr += HR_SHARE[i]! * Math.exp(-k.hrPerFoot * (D[i]! - B[i]!) - k.hrPerWallFoot * (W[i]! - BW[i]!));
    trp += TRIPLE_SHARE[i]! * (D[i]! - B[i]!);
  }
  const gaps = (d.lcf + d.rcf - TYPICAL_PARK.lcf - TYPICAL_PARK.rcf) / 2;
  const wallAvg = W.reduce((a, b) => a + b, 0) / 5 - 8;
  const double = 1 + k.doublePerGapFoot * gaps + k.doublePerWallFoot * wallAvg;
  const triple = Math.exp(k.triplePerFoot * trp);

  // Outfielders' share of balls goes with the size of their part of the outfield (area grows with depth squared).
  const zone = (a: number[]) => (a.reduce((x, y) => x + y, 0) / a.length) ** 2;
  const zl = zone([d.lf, d.lcf]) / zone([B[0]!, B[1]!]);
  const zc = zone([d.lcf, d.cf, d.rcf]) / zone([B[1]!, B[2]!, B[3]!]);
  const zr = zone([d.rcf, d.rf]) / zone([B[3]!, B[4]!]);
  const sum = zl + zc + zr;

  const e = {
    hr: clamp(hr, k.hrLimits),
    double: clamp(double, k.doubleLimits),
    triple: clamp(triple, k.tripleLimits),
    outfield: { LF: (3 * zl) / sum, CF: (3 * zc) / sum, RF: (3 * zr) / sum },
    runs: 1,
  };
  e.runs = 1 + k.runsPerHr * (e.hr - 1) + k.runsPerDouble * (e.double - 1) + k.runsPerTriple * (e.triple - 1);
  return e;
}

/**
 * Reads the Ballparks tab: a header row, then one row per team.
 * Columns: Team (code or full name), Ballpark (its name), LF, LCF, CF, RCF, RF (feet), Wall height (feet: one number, or
 * left/center/right like "37/17/5"). A blank distance or wall takes the typical park's value; a row with every number blank is a
 * typical park. Returns the parks by team id and a list of problems (rows with problems are left typical).
 */
export function parksFromTable(
  table: string[][],
  teams: { id: string; name: string; code?: string }[],
): { parks: Map<string, { name?: string; dims: ParkDims }>; problems: string[] } {
  const parks = new Map<string, { name?: string; dims: ParkDims }>();
  const problems: string[] = [];
  const [header, ...rows] = table;
  if (!header) return { parks, problems: ["the Ballparks tab is empty"] };
  const col = (name: string) => header.findIndex((h) => h.trim().toLowerCase() === name.toLowerCase());
  const at = { team: col("Team"), park: col("Ballpark"), lf: col("LF"), lcf: col("LCF"), cf: col("CF"), rcf: col("RCF"), rf: col("RF"), wall: col("Wall height") };
  if (at.team < 0) return { parks, problems: ["the Ballparks tab needs a Team column"] };
  const find = (s: string) => teams.find((t) => [t.id, t.code ?? "", t.name].some((x) => x.toLowerCase() === s.toLowerCase()));
  rows.forEach((r, i) => {
    const cell = (j: number) => (j < 0 ? "" : (r[j] ?? "").trim());
    const label = cell(at.team);
    if (label === "") return;
    const row = `row ${i + 2}`;
    const team = find(label);
    if (!team) { problems.push(`${row}: "${label}" is not a team`); return; }
    if (parks.has(team.id)) { problems.push(`${row}: ${team.id} has more than one row`); return; }
    const bad: string[] = [];
    const feet = (p: ParkPoint): number => {
      const raw = cell(at[p]);
      if (raw === "") return TYPICAL_PARK[p];
      const n = Number(raw);
      if (!Number.isFinite(n) || n < CONFIG.ballparks.minFeet || n > CONFIG.ballparks.maxFeet) { bad.push(`${p.toUpperCase()} must be ${CONFIG.ballparks.minFeet}-${CONFIG.ballparks.maxFeet} ft (got "${raw}")`); return TYPICAL_PARK[p]; }
      return n;
    };
    const dims: ParkDims = { lf: feet("lf"), lcf: feet("lcf"), cf: feet("cf"), rcf: feet("rcf"), rf: feet("rf"), wall: [...TYPICAL_PARK.wall] };
    const rawWall = cell(at.wall);
    if (rawWall !== "") {
      const parts = rawWall.split("/").map((s) => Number(s.trim()));
      const ok = (parts.length === 1 || parts.length === 3) && parts.every((n) => Number.isFinite(n) && n >= 0 && n <= CONFIG.ballparks.maxWall);
      if (!ok) bad.push(`Wall height must be one number or left/center/right like 37/17/5, each 0-${CONFIG.ballparks.maxWall} ft (got "${rawWall}")`);
      else dims.wall = parts.length === 1 ? [parts[0]!, parts[0]!, parts[0]!] : [parts[0]!, parts[1]!, parts[2]!];
    }
    if (bad.length) { problems.push(`${row} (${team.id}): ${bad.join("; ")}`); return; }
    const name = cell(at.park);
    parks.set(team.id, { ...(name ? { name } : {}), dims });
  });
  return { parks, problems };
}

/** The Ballparks tab's header row. */
export const BALLPARK_HEADERS = ["Team", "Ballpark", "LF", "LCF", "CF", "RCF", "RF", "Wall height"] as const;

/** The Command Center tab the job reads ballparks from (only while CONFIG.ballparks is on). */
export const BALLPARKS_TAB = "Ballparks";
