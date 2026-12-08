import { CONFIG } from "./config.js";
// Schedule check: audits the schedules the league would play, without playing anything and without any private data (only team
// ids and a seed are used).
//
//   npm run schedule-check -- [--seed league-seed] [--teams 20] [--trials 200] [--days 8]
//
// Season 1 is checked in full (structure, then balance). Later seasons are random day by day, so they are sampled: --trials
// simulated seasons of --days match days each. The number of match days in a later season is not set by the rules yet, so
// --days is only an assumption for this report. The check only reports; it changes no rule. Exit code 1 means a structure
// check failed.

import { EXAMPLE_TEAMS } from "./data/sample.js";
import { makeRng } from "./rng.js";
import { laterDayPlan, season1Plan, slotStartSec, type DayPlan } from "./schedule.js";

export interface TeamBalance { id: string; home: number; away: number; firstSlot: number; lastSlot: number; avgSlot: number }
export interface Season1Report { structureError?: string; days: number; games: number; teams: TeamBalance[]; slotsPerDay: number }
export interface LaterReport {
  trials: number; days: number; structureError?: string;
  /** Over all trials: the most times one team met the same opponent in a season, averaged and at worst. */
  maxMeetingsMean: number; maxMeetingsWorst: number;
  /** Fewest and most times a team met an opponent, in one season, averaged over trials (only teams that did meet). */
  neverMetMean: number;
  homeShareMin: number; homeShareMax: number;
  sameDaySamePairing: number;
}

/**
 * An independent check of full coverage (it does not use the generator's own validation): over the whole season every team
 * hosts every other team exactly once, so every pair meets exactly twice, once at each park. Returns what is wrong, if anything.
 */
export function coverageProblems(plans: DayPlan[], ids: string[]): string[] {
  const seen = new Map<string, number>();
  for (const day of plans) for (const slot of day.slots) for (const f of slot) {
    const k = `${f.homeId}>${f.awayId}`;
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  const problems: string[] = [];
  for (const h of ids) for (const a of ids) {
    if (h === a) continue;
    const n = seen.get(`${h}>${a}`) ?? 0;
    if (n !== 1) problems.push(`${a} visits ${h} ${n} times (expected once)`);
  }
  const total = [...seen.values()].reduce((x, y) => x + y, 0);
  if (total !== ids.length * (ids.length - 1)) problems.push(`${total} games in the season, expected ${ids.length * (ids.length - 1)}`);
  return problems;
}

export function checkSeason1(ids: string[], seed: string): Season1Report {
  let plans: DayPlan[];
  try { plans = season1Plan(ids, makeRng(`${seed}|season1`)); } catch (e) {
    return { structureError: (e as Error).message, days: 0, games: 0, teams: [], slotsPerDay: 0 };
  }
  const gaps = coverageProblems(plans, ids);
  if (gaps.length) return { structureError: `season 1 is not a full double round robin: ${gaps.slice(0, 5).join("; ")}${gaps.length > 5 ? ` (and ${gaps.length - 5} more)` : ""}`, days: plans.length, games: 0, teams: [], slotsPerDay: 0 };
  const t = new Map<string, TeamBalance & { slotSum: number; n: number }>(ids.map((id) => [id, { id, home: 0, away: 0, firstSlot: 0, lastSlot: 0, avgSlot: 0, slotSum: 0, n: 0 }]));
  let games = 0;
  for (const day of plans) {
    day.slots.forEach((slot, i) => {
      for (const f of slot) {
        games++;
        const h = t.get(f.homeId)!, a = t.get(f.awayId)!;
        h.home++; a.away++;
        for (const x of [h, a]) { x.slotSum += i; x.n++; if (i === 0) x.firstSlot++; if (i === day.slots.length - 1) x.lastSlot++; }
      }
    });
  }
  return {
    days: plans.length, games, slotsPerDay: plans[0]?.slots.length ?? 0,
    teams: [...t.values()].map(({ slotSum, n, ...r }) => ({ ...r, avgSlot: n ? slotSum / n : 0 })),
  };
}

export function checkLater(ids: string[], seed: string, trials: number, days: number): LaterReport {
  let worst = 0, sumMax = 0, never = 0, sameDay = 0, lo = 1, hi = 0, err: string | undefined;
  for (let k = 0; k < trials; k++) {
    const meet = new Map<string, number>(), home = new Map<string, number>(ids.map((i) => [i, 0]));
    for (let d = 1; d <= days; d++) {
      let plan: DayPlan;
      try { plan = laterDayPlan(ids, makeRng(`${seed}|check${k}|day${d}`)); } catch (e) { err = (e as Error).message; return { trials, days, structureError: err, maxMeetingsMean: 0, maxMeetingsWorst: 0, neverMetMean: 0, homeShareMin: 0, homeShareMax: 0, sameDaySamePairing: 0 }; }
      const today = new Set<string>();
      for (const slot of plan.slots) for (const f of slot) {
        const key = [f.homeId, f.awayId].sort().join("|");
        meet.set(key, (meet.get(key) ?? 0) + 1);
        if (today.has(key)) sameDay++;
        today.add(key);
        home.set(f.homeId, home.get(f.homeId)! + 1);
      }
    }
    const m = Math.max(...meet.values());
    sumMax += m; worst = Math.max(worst, m);
    never += (ids.length * (ids.length - 1)) / 2 - meet.size;
    for (const h of home.values()) { const share = h / (days * CONFIG.schedule.gamesPerTeamPerDay); lo = Math.min(lo, share); hi = Math.max(hi, share); }
  }
  return { trials, days, structureError: err, maxMeetingsMean: sumMax / trials, maxMeetingsWorst: worst, neverMetMean: never / trials, homeShareMin: lo, homeShareMax: hi, sameDaySamePairing: sameDay };
}

function arg(name: string, dflt: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : dflt;
}

const pct = (x: number): string => `${(x * 100).toFixed(0)}%`;

export function report(ids: string[], seed: string, trials: number, days: number): { text: string; ok: boolean } {
  const out: string[] = [];
  const s1 = checkSeason1(ids, seed);
  out.push(`Schedule check: ${ids.length} teams, seed "${seed}"`, "", "SEASON 1 (full schedule)");
  if (s1.structureError) {
    out.push(`  STRUCTURE FAILED: ${s1.structureError}`);
  } else {
    out.push(`  structure: ok (${s1.days} match days, ${s1.games} games, ${s1.slotsPerDay} hourly slots a day; the first 2 days 5 games a team (5 at a time), then 2 a team (2 at a time, never in back-to-back slots), nobody twice in a slot, the first day opens with every team playing once in its first two slots (half at 6am, half at 7am), full double round robin: every team hosts every other team once, so every pair meets twice)`);
    const homes = s1.teams.map((t) => t.home), first = s1.teams.map((t) => t.firstSlot), last = s1.teams.map((t) => t.lastSlot), avg = s1.teams.map((t) => t.avgSlot);
    const r = (a: number[]): string => `${Math.min(...a)} to ${Math.max(...a)}`;
    out.push(`  home games per team: ${r(homes)} (of ${2 * (ids.length - 1)})`);
    out.push(`  games in the first slot of a day, per team: ${r(first)}; in the last slot: ${r(last)}`);
    out.push(`  average slot (0 = first of the day), per team: ${Math.min(...avg).toFixed(2)} to ${Math.max(...avg).toFixed(2)}; start of slot 0 is ${slotStartSec(0) / 3600}:00 Eastern`);
  }
  const l = checkLater(ids, seed, trials, days);
  out.push("", `LATER SEASONS (random by design: only the number of games per team per day is fixed; sampled ${l.trials} seasons of ${l.days} match days, an assumed length)`);
  if (l.structureError) out.push(`  STRUCTURE FAILED: ${l.structureError}`);
  else {
    out.push("  structure: ok for every sampled day (every team plays the same number of games each day)");
    out.push("  the figures below describe the randomness; they are not rules and cannot fail the check");
    out.push(`  most times one team meets the same opponent in a season: ${l.maxMeetingsMean.toFixed(1)} on average, ${l.maxMeetingsWorst} at worst`);
    out.push(`  pairs of teams that never meet in a season: ${l.neverMetMean.toFixed(0)} of ${(ids.length * (ids.length - 1)) / 2} on average`);
    out.push(`  home share of a team's games in a season: ${pct(l.homeShareMin)} to ${pct(l.homeShareMax)} across all teams and trials`);
    out.push(`  same pairing twice in one day: ${l.sameDaySamePairing} times in ${l.trials * l.days} sampled days`);
  }
  return { text: out.join("\n"), ok: !s1.structureError && !l.structureError };
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("schedulecheck.ts")) {
  const n = Number(arg("teams", "20"));
  const ids = EXAMPLE_TEAMS.map((t) => t.id).slice(0, n);
  if (ids.length !== n) { console.error(`Only ${EXAMPLE_TEAMS.length} sample teams are available`); process.exit(2); }
  const r = report(ids, arg("seed", "league-seed"), Number(arg("trials", "200")), Number(arg("days", "8")));
  console.log(r.text);
  process.exit(r.ok ? 0 : 1);
}
