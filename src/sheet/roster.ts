// Turns the Command Center's Players tab into the league's teams.
//
// The tab holds one row per player: ID, Name, Team, Role (for reading only), the 26 attributes, the 12 boon/bane columns, and
// the four columns that say how a team plays them: Batting order (1-8), Rotation spot (1-5), Bullpen order (1, 2, ...) and
// Fielding position (optional: the sim does not use it yet). A blank Team means a free agent. Columns are found by their
// header, so their order on the sheet does not matter. Everything is checked before any team is accepted.

import { parsePlayersTable } from "../commandcenter.js";
import { EXAMPLE_TEAMS } from "../data/sample.js";
import { validateTeam } from "../engine.js";
import { FIELD_POSITIONS, ORIENTATION_KEYS, type FieldPosition, type Player, type Team } from "../types.js";

export const ROSTER_COLUMNS = ["Team", "Batting order", "Rotation spot", "Bullpen order", "Fielding position"] as const;
export const MAX_ROTATION = 5;

/** The sheet has mistakes. `problems` lists every one found, each naming the row or team. */
export class SheetProblems extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join("\n"));
    this.name = "SheetProblems";
  }
}

interface Row { player: Player; row: number; team: string; bat: string; rot: string; pen: string; pos: string }

/** Reads a small whole number from a cell: blank is "none"; anything else that is not a whole number from 1 up is a problem. */
function order(raw: string, what: string, who: string, problems: string[]): number | undefined {
  if (raw === "") return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) { problems.push(`${who}: ${what} must be a whole number from 1 up (got "${raw}")`); return undefined; }
  return n;
}

/** Players listed by their position in an order (1, 2, 3 ...): the order must have no repeats and no gaps. */
function sequence(rows: { who: string; n: number; player: Player }[], what: string, team: string, problems: string[], max?: number): Player[] {
  const sorted = [...rows].sort((a, b) => a.n - b.n);
  sorted.forEach((r, i) => {
    const prev = sorted[i - 1];
    if (max !== undefined && r.n > max) problems.push(`${team}: ${what} ${r.n} (${r.who}) is too high; the highest is ${max}`);
    else if (prev && prev.n === r.n) problems.push(`${team}: ${what} ${r.n} is used twice (${prev.who} and ${r.who})`);
    else if (r.n !== (prev ? prev.n + 1 : 1)) problems.push(`${team}: ${what} skips ${prev ? prev.n + 1 : 1} (${r.who} is ${r.n})`);
  });
  return sorted.map((r) => r.player);
}

/**
 * Builds the teams from the Players tab (header row first). Teams come out in the league's fixed order. Throws SheetProblems
 * (with every problem listed) if anything is wrong, and builds nothing.
 */
export function teamsFromPlayersTable(table: string[][]): Team[] {
  let parsed;
  try {
    parsed = parsePlayersTable(table, [...ROSTER_COLUMNS]);
  } catch (e) {
    throw new SheetProblems([e instanceof Error ? e.message : String(e)]);
  }
  const problems: string[] = [];
  const header = table.find((r) => r.some((c) => c.trim() !== ""))!.map((h) => h.trim().toLowerCase());
  const missing = ROSTER_COLUMNS.filter((c) => !header.includes(c.toLowerCase()));
  if (missing.length) throw new SheetProblems([`The players tab is missing column(s): ${missing.join(", ")}`]);

  const known = new Map(EXAMPLE_TEAMS.map((t, i) => [t.id, { ...t, index: i }]));
  const byTeam = new Map<string, Row[]>();
  for (const r of parsed) {
    const team = r.cells["Team"]!;
    if (team === "") continue; // a free agent
    if (!known.has(team)) { problems.push(`row ${r.row} (${r.name}): "${team}" is not a team (teams are ${[...known.keys()].join(", ")})`); continue; }
    const player: Player = { id: r.id, name: r.name, stats: r.stats, boons: r.boons, banes: r.banes };
    const row: Row = { player, row: r.row, team, bat: r.cells["Batting order"]!, rot: r.cells["Rotation spot"]!, pen: r.cells["Bullpen order"]!, pos: r.cells["Fielding position"]! };
    byTeam.set(team, [...(byTeam.get(team) ?? []), row]);
  }

  const teams: Team[] = [];
  for (const [id, meta] of known) {
    const rows = byTeam.get(id);
    if (!rows) continue;
    const bat: { who: string; n: number; player: Player }[] = [];
    const rot: typeof bat = [];
    const pen: typeof bat = [];
    const positions: Record<string, FieldPosition> = {};
    const taken = new Map<FieldPosition, string>();
    for (const r of rows) {
      const who = `${r.player.name} (row ${r.row})`;
      const b = order(r.bat, "Batting order", who, problems), s = order(r.rot, "Rotation spot", who, problems), p = order(r.pen, "Bullpen order", who, problems);
      const groups = [b !== undefined, s !== undefined, p !== undefined].filter(Boolean).length;
      if (groups > 1) problems.push(`${id}: ${who} is in more than one of batting order, rotation and bullpen`);
      if (b !== undefined) bat.push({ who, n: b, player: r.player });
      if (s !== undefined) rot.push({ who, n: s, player: r.player });
      if (p !== undefined) pen.push({ who, n: p, player: r.player });
      if (r.pos !== "") {
        const pos = FIELD_POSITIONS.find((f) => f.toLowerCase() === r.pos.toLowerCase());
        if (!pos) problems.push(`${who}: "${r.pos}" is not a fielding position (use ${FIELD_POSITIONS.join(", ")})`);
        else if (b === undefined) problems.push(`${who}: has a fielding position but is not in the batting order`);
        else if (taken.has(pos)) problems.push(`${id}: ${pos} is given to both ${taken.get(pos)} and ${who}`);
        else { taken.set(pos, who); positions[r.player.id] = pos; }
      }
    }
    const lineup = sequence(bat, "batting order", id, problems, 8);
    const rotation = sequence(rot, "rotation spot", id, problems, MAX_ROTATION);
    const bullpen = sequence(pen, "bullpen order", id, problems);
    if (lineup.length !== 8) problems.push(`${id}: the batting order needs 8 players (found ${lineup.length})`);
    if (rotation.length < 1) problems.push(`${id}: needs at least one player in the rotation`);
    teams.push({
      id, name: meta.name, conference: meta.group.conference, division: meta.group.division,
      park: { name: `${meta.name} Park`, orientation: ORIENTATION_KEYS[meta.index % ORIENTATION_KEYS.length]! },
      players: rows.map((r) => r.player), positions,
      lineup: lineup.map((p) => p.id), rotation: rotation.map((p) => p.id), bullpen: bullpen.map((p) => p.id),
    });
  }
  if (problems.length === 0) {
    for (const t of teams) {
      try { validateTeam(t); } catch (e) { problems.push(e instanceof Error ? e.message : String(e)); }
    }
  }
  if (problems.length) throw new SheetProblems(problems);
  return teams;
}
