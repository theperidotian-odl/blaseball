// Who can no longer make the playoffs. A team is out only when no set of results in the games still to play could put it in
// the top 8, so the call is exact: games between its rivals count too, because one of them has to win each of those.
//
// A team level on wins with a rival at the end can still finish ahead on run differential, and one game can swing that by any
// amount, so a team that can only draw level is not out until its own games (and the rival's) are over.

import { CONFIG } from "./config.js";
import type { Fixture } from "./schedule.js";

/** A team's record with every game still to play left out. */
export interface RaceTeam { id: string; w: number; diff: number }

/** Ids of the teams that cannot finish in the top `spots`, whatever happens in `left` (the games still to play). */
export function eliminatedTeams(teams: RaceTeam[], left: Fixture[], spots: number = CONFIG.playoffs.teams): string[] {
  const games = new Map(teams.map((t) => [t.id, 0]));
  for (const f of left) for (const id of [f.homeId, f.awayId]) games.set(id, games.get(id)! + 1);

  return teams.filter((me) => {
    const best = me.w + games.get(me.id)!; // it wins out
    const done = games.get(me.id) === 0;
    // The most games each rival may still win without passing it (negative: already ahead for good).
    const room = new Map<string, number>();
    for (const t of teams) {
      if (t === me) continue;
      const settled = done && games.get(t.id) === 0 && t.w === best && t.diff > me.diff;
      room.set(t.id, settled ? -1 : best - t.w);
    }
    const ahead = new Set([...room].filter(([, r]) => r < 0).map(([id]) => id));
    const rivalGames = left.filter((f) => f.homeId !== me.id && f.awayId !== me.id);
    return !canHold(room, ahead, rivalGames, spots - 1, new Set());
  }).map((t) => t.id);
}

/** Whether the rival games can go so that at most `max` rivals pass: `ahead` may win any number, the others only their `room`. */
function canHold(room: Map<string, number>, ahead: Set<string>, games: Fixture[], max: number, tried: Set<string>): boolean {
  if (ahead.size > max) return false;
  const key = [...ahead].sort().join();
  if (tried.has(key)) return false;
  tried.add(key);
  const stuck = overfull(room, games.filter((f) => !ahead.has(f.homeId) && !ahead.has(f.awayId)));
  if (!stuck) return true;
  // These teams have more games among themselves than they may win between them, so one of them has to pass.
  return stuck.some((id) => canHold(room, new Set([...ahead, id]), games, max, tried));
}

/** Hands each game's win to a team with room for it. Undefined when that works, else a group of teams that cannot hold their games. */
function overfull(room: Map<string, number>, games: Fixture[]): string[] | undefined {
  const won = new Map<string, Set<number>>([...room.keys()].map((id) => [id, new Set()]));
  const place = (g: number, seen: Set<string>): boolean => {
    for (const id of [games[g]!.homeId, games[g]!.awayId]) {
      if (seen.has(id)) continue;
      seen.add(id);
      const mine = won.get(id)!;
      if (mine.size < room.get(id)!) { mine.add(g); return true; }
      // Full: pass one of its wins to that game's other team.
      for (const other of [...mine]) if (place(other, seen)) { mine.delete(other); mine.add(g); return true; }
    }
    return false;
  };
  for (let g = 0; g < games.length; g++) {
    const seen = new Set<string>();
    if (!place(g, seen)) return [...seen];
  }
  return undefined;
}
