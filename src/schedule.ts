// Schedule building: who plays whom, on which match day, in which hourly slot. No games are played here.
//
// A "round" is a perfect matching: every team plays exactly once. A match day is a few rounds (5 on a full day), each
// round cut into slots of 5 games. Dealing whole rounds out is what guarantees every team plays exactly 5 games a day
// and never twice in one slot. The rounds are shuffled, and so are the slots, so the order a team's games fall in is random.

import { CONFIG } from "./config.js";
import type { Rng } from "./rng.js";

export interface Fixture {
  homeId: string;
  awayId: string;
}

/** The games that start in one hourly slot (all different teams). */
export type Slot = Fixture[];

/** One match day: slot i has its first pitch at firstSlotHour + i. */
export interface DayPlan {
  slots: Slot[];
}

export function shuffled<T>(items: readonly T[], rng: Rng): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** Throws unless the league size fits the schedule shape (a round must cut into whole slots). */
export function checkLeagueSize(n: number): void {
  const { gamesPerSlot } = CONFIG.schedule;
  if (n < 2 || n % 2 !== 0) throw new Error("A league needs an even number of teams (every team plays once per round)");
  if ((n / 2) % gamesPerSlot !== 0) {
    throw new Error(`${n} teams: a round has ${n / 2} games, which does not cut into slots of ${gamesPerSlot} games`);
  }
}

/** Seconds after midnight (Eastern) that slot `i` starts. */
export function slotStartSec(i: number): number {
  return CONFIG.schedule.firstSlotHour * 3600 + i * CONFIG.schedule.slotMinutes * 60;
}

/** One pass of the circle method: n-1 rounds in which everyone meets everyone once. Home team is a coin flip. */
function singleRoundRobin(ids: string[], rng: Rng): Fixture[][] {
  const n = ids.length;
  const arr = shuffled(ids, rng);
  const rounds: Fixture[][] = [];
  for (let r = 0; r < n - 1; r++) {
    const round: Fixture[] = [];
    for (let i = 0; i < n / 2; i++) {
      const a = arr[i]!;
      const b = arr[n - 1 - i]!;
      round.push(rng() < 0.5 ? { homeId: a, awayId: b } : { homeId: b, awayId: a });
    }
    rounds.push(round);
    arr.splice(1, 0, arr.pop()!); // rotate everyone except the first
  }
  return rounds;
}

/**
 * Season 1: 2(n-1) rounds. Every team meets every other team twice, once at each park. The second pass repeats the
 * first with home and away swapped. Rounds come out in random order.
 */
export function season1Rounds(ids: string[], rng: Rng): Fixture[][] {
  checkLeagueSize(ids.length);
  const first = singleRoundRobin(ids, rng);
  const second = first.map((round) => round.map((f) => ({ homeId: f.awayId, awayId: f.homeId })));
  return shuffled([...first, ...second], rng);
}

/** Season 2+: a fully random round (random pairs, random home team). Earlier results are ignored. */
export function randomRound(ids: string[], rng: Rng): Fixture[] {
  const a = shuffled(ids, rng);
  const out: Fixture[] = [];
  for (let i = 0; i < a.length; i += 2) {
    out.push(rng() < 0.5 ? { homeId: a[i]!, awayId: a[i + 1]! } : { homeId: a[i + 1]!, awayId: a[i]! });
  }
  return out;
}

/**
 * Cut each round into slots and put all the slots of the day in random order. With `opening`, the first round goes first: its
 * slots (half the teams each) are the day's first two slots, so every team plays exactly once in the opening two hours.
 */
export function dayFromRounds(rounds: Fixture[][], rng: Rng, opening = false): DayPlan {
  const size = CONFIG.schedule.gamesPerSlot;
  const cut = (round: Fixture[]): Slot[] => {
    const games = shuffled(round, rng);
    const out: Slot[] = [];
    for (let i = 0; i < games.length; i += size) out.push(games.slice(i, i + size));
    return out;
  };
  if (opening && rounds.length) {
    const first = cut(rounds[0]!);
    const rest = rounds.slice(1).flatMap(cut);
    return { slots: [...shuffled(first, rng), ...shuffled(rest, rng)] };
  }
  return { slots: shuffled(rounds.flatMap(cut), rng) };
}

/**
 * Season 1: every match day takes 5 rounds; the last day takes what is left (3 rounds for 20 teams: 38 = 7 x 5 + 3).
 * The first match day opens with a full round: half the teams play in the first slot (6am) and the other half in the second (7am).
 */
export function season1Plan(ids: string[], rng: Rng): DayPlan[] {
  const rounds = season1Rounds(ids, rng);
  const per = CONFIG.schedule.gamesPerTeamPerDay;
  const days: DayPlan[] = [];
  for (let i = 0; i < rounds.length; i += per) days.push(dayFromRounds(rounds.slice(i, i + per), rng, i === 0));
  validateSeason1(days, ids);
  return days;
}

/** Season 2+: one full match day of random pairings. */
export function laterDayPlan(ids: string[], rng: Rng): DayPlan {
  checkLeagueSize(ids.length);
  const per = CONFIG.schedule.gamesPerTeamPerDay;
  const day = dayFromRounds(Array.from({ length: per }, () => randomRound(ids, rng)), rng);
  validateDay(day, ids, per);
  return day;
}

// ---- Validation -------------------------------------------------------------

/** Every team plays exactly `gamesPerTeam` games, never twice in a slot, and every slot is full. */
export function validateDay(day: DayPlan, ids: string[], gamesPerTeam: number): void {
  const count = new Map(ids.map((id) => [id, 0]));
  day.slots.forEach((slot, i) => {
    if (slot.length !== CONFIG.schedule.gamesPerSlot) throw new Error(`Slot ${i + 1} has ${slot.length} games`);
    const seen = new Set<string>();
    for (const f of slot) {
      for (const id of [f.homeId, f.awayId]) {
        if (!count.has(id)) throw new Error(`Unknown team ${id}`);
        if (seen.has(id)) throw new Error(`${id} plays twice in slot ${i + 1}`);
        seen.add(id);
        count.set(id, count.get(id)! + 1);
      }
      if (f.homeId === f.awayId) throw new Error(`${f.homeId} plays itself`);
    }
  });
  for (const [id, n] of count) if (n !== gamesPerTeam) throw new Error(`${id} plays ${n} games in a day, expected ${gamesPerTeam}`);
}

/** Season 1 plan: day sizes add up, and every home-vs-away pairing happens exactly once. */
export function validateSeason1(days: DayPlan[], ids: string[]): void {
  const per = CONFIG.schedule.gamesPerTeamPerDay;
  const total = 2 * (ids.length - 1);
  let left = total;
  const seen = new Set<string>();
  for (const day of days) {
    const g = Math.min(per, left);
    validateDay(day, ids, g);
    left -= g;
    for (const slot of day.slots) for (const f of slot) {
      const key = `${f.homeId}>${f.awayId}`;
      if (seen.has(key)) throw new Error(`${key} is scheduled twice`);
      seen.add(key);
    }
  }
  // The first day opens with a full round: its first slots (two, for 20 teams) hold every team exactly once.
  const roundSlots = Math.ceil(ids.length / 2 / CONFIG.schedule.gamesPerSlot);
  const opening = (days[0]?.slots.slice(0, roundSlots) ?? []).flat().flatMap((f) => [f.homeId, f.awayId]);
  if (days.length && (opening.length !== ids.length || new Set(opening).size !== ids.length)) throw new Error(`The first day must open with every team playing once in its first ${roundSlots} slot(s)`);
  if (left !== 0 || seen.size !== ids.length * (ids.length - 1)) throw new Error("Season 1 is missing games");
}

// ---- Timing checks ----------------------------------------------------------

export interface Span {
  teamIds: [string, string];
  startSec: number;
  endSec: number;
}

/** The most games in progress at the same moment (a game ending exactly when another starts does not overlap it). */
export function peakConcurrent(spans: Span[]): number {
  const ev: [number, number][] = [];
  for (const s of spans) { ev.push([s.startSec, 1]); ev.push([s.endSec, -1]); }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]); // ends before starts at the same instant
  let cur = 0, peak = 0;
  for (const [, d] of ev) { cur += d; if (cur > peak) peak = cur; }
  return peak;
}

/** How many times a team has two games running at once (a game running past the hour into its next slot). */
export function teamOverlaps(spans: Span[]): number {
  const byTeam = new Map<string, Span[]>();
  for (const s of spans) for (const id of s.teamIds) byTeam.set(id, [...(byTeam.get(id) ?? []), s]);
  let n = 0;
  for (const list of byTeam.values()) {
    list.sort((a, b) => a.startSec - b.startSec);
    let latestEnd = -Infinity;
    for (const s of list) {
      if (s.startSec < latestEnd) n++;
      latestEnd = Math.max(latestEnd, s.endSec);
    }
  }
  return n;
}
