// The All-Star game and the Toilet Bowl: two exhibition games after the last regular-season games of each season.
//
// Decided by the commissioner 2026-12-09:
//   - The pools are the award race's event lists (awards.ts): the two best (All-Star) or worst (Toilet Bowl) qualified players at
//     each position, hitters by the MVP value and pitchers by the Bly Bloung value, from the regular season before the last day
//     (the last day's games do not count). The draft is made when that day is simulated (the 1 AM run).
//   - A coin flip picks who drafts first; then a snake draft (A B B A A B ...): each team takes the best player left (the worst, in
//     the Toilet Bowl) at a position it has not filled. The team that picked second is the home team.
//   - Teams: All-Star = Aurum (AUR) v Gold (GLD), Toilet Bowl = Number 1 (PEE) v Number 2 (POO). Toilet Bowl at 4 PM ET,
//     All-Star at 5 PM ET.
//   - Exhibitions: on the live page, the schedule and Discord, but never in the stats, standings or Elo.

import type { AwardPerson, EventPools } from "./awards.js";
import type { FieldPosition, Team } from "./types.js";

/** The drafts are made at 1 AM Eastern on the last regular day (the job simulates that day then). */
export const EVENT_DRAFT_SEC = 1 * 3600;

export type EventKey = "toiletBowl" | "allStar";

export interface EventPick { id: string; name: string; number?: number; teamId: string; team: string; pos: string; value: number; line: string }
export interface EventSide { id: string; name: string; picks: EventPick[] }

/** One event's draft: both teams in pick order. Public once made (it holds no results). */
export interface EventDraft {
  key: EventKey;
  label: string;
  /** Seconds after midnight Eastern of the last regular day. */
  startSec: number;
  /** The team that picked first (by coin flip). It bats first; the other team is at home. */
  awayId: string;
  homeId: string;
  sides: [EventSide, EventSide];
  /** The final score, once the game has been revealed. */
  score?: { away: number; home: number };
}

export const EVENTS: { key: EventKey; label: string; startSec: number; best: boolean; teams: [{ id: string; name: string }, { id: string; name: string }] }[] = [
  { key: "toiletBowl", label: "Toilet Bowl", startSec: 16 * 3600, best: false, teams: [{ id: "PEE", name: "Number 1" }, { id: "POO", name: "Number 2" }] },
  { key: "allStar", label: "All-Star Game", startSec: 17 * 3600, best: true, teams: [{ id: "AUR", name: "Aurum" }, { id: "GLD", name: "Gold" }] },
];
export const EVENT_TEAM_IDS: ReadonlySet<string> = new Set(EVENTS.flatMap((e) => e.teams.map((t) => t.id)));
const POSITIONS = ["C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "P"];

const pickOf = (p: AwardPerson): EventPick => ({
  id: p.id, name: p.name, ...(p.number !== undefined ? { number: p.number } : {}), teamId: p.teamId, team: p.team, pos: p.pos,
  value: Number.parseFloat(p.values?.[0] ?? "0") || 0, line: p.line,
});

/**
 * Both events' drafts from the pools. `rng` gives the coin flips. An event whose pool is not full (two players at every position)
 * is left out: it would leave a team short.
 */
export function draftEvents(pools: EventPools, rng: () => number): EventDraft[] {
  const out: EventDraft[] = [];
  for (const ev of EVENTS) {
    const pool = (ev.best ? pools.allStar : pools.toiletBowl).map(pickOf);
    const flip = rng() < 0.5 ? 0 : 1;
    if (!POSITIONS.every((pos) => pool.filter((p) => p.pos === pos).length >= 2)) continue;
    const order: [EventSide, EventSide] = [
      { ...ev.teams[flip]!, picks: [] },
      { ...ev.teams[1 - flip]!, picks: [] },
    ];
    const better = (a: EventPick, b: EventPick): number => (ev.best ? b.value - a.value : a.value - b.value) || (a.id < b.id ? -1 : 1);
    const left = [...pool].sort(better);
    for (let n = 0; n < POSITIONS.length * 2; n++) {
      const round = Math.floor(n / 2);
      const side = order[round % 2 === 0 ? n % 2 : 1 - (n % 2)]!; // snake: A B, B A, A B ...
      const filled = new Set(side.picks.map((p) => p.pos));
      const i = left.findIndex((p) => !filled.has(p.pos));
      if (i < 0) break;
      side.picks.push(left.splice(i, 1)[0]!);
    }
    out.push({ key: ev.key, label: ev.label, startSec: ev.startSec, awayId: order[0].id, homeId: order[1].id, sides: order });
  }
  return out;
}

/**
 * A playable team for one side of a draft, made from the real players (as they are on their teams now). Both events bat
 * in a random order (the commissioner's choice), from `rng`. The pitcher bats ninth. The park is that of the first pick's team.
 */
export function eventTeam(side: EventSide, teams: Team[], rng: () => number): Team | undefined {
  const players = new Map(teams.flatMap((t) => t.players.map((p) => [p.id, p] as const)));
  const parkOf = teams.find((t) => t.id === side.picks[0]?.teamId)?.park ?? teams[0]?.park;
  if (!parkOf || side.picks.some((p) => !players.has(p.id))) return undefined;
  const hitters = side.picks.filter((p) => p.pos !== "P");
  const pitcher = side.picks.find((p) => p.pos === "P");
  if (hitters.length !== 8 || !pitcher) return undefined;
  const lineup = [...hitters];
  for (let i = lineup.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [lineup[i], lineup[j]] = [lineup[j]!, lineup[i]!]; }
  return {
    id: side.id, name: side.name, park: parkOf,
    players: side.picks.map((p) => players.get(p.id)!),
    positions: Object.fromEntries(hitters.map((p) => [p.id, p.pos as FieldPosition])),
    lineup: lineup.map((p) => p.id), rotation: [pitcher.id], bullpen: [],
  };
}
