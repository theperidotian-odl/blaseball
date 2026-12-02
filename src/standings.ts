// Standings and tiebreakers. The whole table is ordered, because the tiebreakers apply to every seed.
//
// Teams are ranked by wins. A tied group is split like this:
//   two teams:       run differential, then the latest head-to-head game, then a coin flip
//   three or more:   run differential, then runs scored, then a coin flip
//   whenever a group shrinks to two teams along the way, those two go straight to head-to-head.

import type { Rng } from "./rng.js";
import { shuffled } from "./schedule.js";

export interface GameLine {
  homeId: string;
  awayId: string;
  homeScore: number;
  awayScore: number;
}

export type TiebreakStep = "run differential" | "runs scored" | "head-to-head" | "random";

export interface StandingRow {
  teamId: string;
  /** 1 = best. */
  seed: number;
  w: number;
  l: number;
  t: number;
  gp: number;
  rs: number;
  ra: number;
  diff: number;
  /** Set when the team was tied on wins: the last step that placed it relative to the others in its tie. */
  tiebreak?: TiebreakStep;
}

/** Winner of the most recent regular-season game between two teams, or undefined if they never met or it was a tie. */
export type HeadToHead = (a: string, b: string) => string | undefined;

const CRITERIA: { name: TiebreakStep; value: (r: StandingRow) => number }[] = [
  { name: "run differential", value: (r) => r.diff },
  { name: "runs scored", value: (r) => r.rs },
];

export function buildStandings(teamIds: string[], games: GameLine[], h2h: HeadToHead, rng: Rng): StandingRow[] {
  const rows = new Map<string, StandingRow>(
    teamIds.map((teamId) => [teamId, { teamId, seed: 0, w: 0, l: 0, t: 0, gp: 0, rs: 0, ra: 0, diff: 0 }]),
  );
  for (const g of games) {
    const h = rows.get(g.homeId);
    const a = rows.get(g.awayId);
    if (!h || !a) throw new Error(`Game between unknown teams ${g.homeId} / ${g.awayId}`);
    h.rs += g.homeScore; h.ra += g.awayScore;
    a.rs += g.awayScore; a.ra += g.homeScore;
    if (g.homeScore > g.awayScore) { h.w++; a.l++; }
    else if (g.awayScore > g.homeScore) { a.w++; h.l++; }
    else { h.t++; a.t++; }
  }
  for (const r of rows.values()) { r.gp = r.w + r.l + r.t; r.diff = r.rs - r.ra; }

  const byWins = new Map<number, StandingRow[]>();
  for (const r of rows.values()) byWins.set(r.w, [...(byWins.get(r.w) ?? []), r]);

  const ordered: StandingRow[] = [];
  for (const w of [...byWins.keys()].sort((x, y) => y - x)) ordered.push(...resolve(byWins.get(w)!, 0, h2h, rng));
  ordered.forEach((r, i) => { r.seed = i + 1; });
  return ordered;
}

/** Order a group of teams tied after `applied` criteria (0 = tied on wins only). */
function resolve(group: StandingRow[], applied: number, h2h: HeadToHead, rng: Rng): StandingRow[] {
  if (group.length === 1) return group;

  if (group.length === 2) {
    const [a, b] = group as [StandingRow, StandingRow];
    if (applied === 0 && a.diff !== b.diff) {
      a.tiebreak = b.tiebreak = "run differential";
      return a.diff > b.diff ? [a, b] : [b, a];
    }
    const winner = h2h(a.teamId, b.teamId);
    if (winner === a.teamId || winner === b.teamId) {
      a.tiebreak = b.tiebreak = "head-to-head";
      return winner === a.teamId ? [a, b] : [b, a];
    }
    a.tiebreak = b.tiebreak = "random";
    return shuffled(group, rng);
  }

  const crit = CRITERIA[applied];
  if (!crit) {
    for (const r of group) r.tiebreak = "random";
    return shuffled(group, rng);
  }
  const parts = new Map<number, StandingRow[]>();
  for (const r of group) parts.set(crit.value(r), [...(parts.get(crit.value(r)) ?? []), r]);
  const out: StandingRow[] = [];
  for (const v of [...parts.keys()].sort((x, y) => y - x)) {
    const part = parts.get(v)!;
    if (part.length === 1) part[0]!.tiebreak = crit.name;
    out.push(...resolve(part, applied + 1, h2h, rng));
  }
  return out;
}
