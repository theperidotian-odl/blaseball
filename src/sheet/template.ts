// Helpers for getting a Players tab into the shape the job reads: the old tab plus the three roster columns, or a fresh tab
// for a set of teams.

import { playerHeaders, playersTable } from "../commandcenter.js";
import { splitLine } from "../data/load.js";
import { FIELD_POSITIONS, type Team } from "../types.js";

/** The columns added to the Players tab for the job (after the picks). */
export const NEW_COLUMNS = ["Batting order", "Rotation spot", "Fielding position", "Number"] as const;

/** A Players tab (header row first) for these teams, with the roster columns filled in from each team's lineup and rotation. */
export function playersSheetTable(teams: Team[]): string[][] {
  const rows = playersTable({ teams }).map((row) => {
    const [id, , teamId] = row as [string, string, string];
    const t = teams.find((x) => x.id === teamId)!;
    const at = (list: string[]) => (list.includes(id) ? String(list.indexOf(id) + 1) : "");
    const num = t.players.find((p) => p.id === id)?.number;
    return [...row, at(t.lineup), at(t.rotation), t.positions?.[id] ?? "", num === undefined ? "" : String(num)];
  });
  return [[...playerHeaders(), ...NEW_COLUMNS], ...rows];
}

/**
 * Adds the three roster columns to an older Players tab that has only the Role column. Each team's players are taken in sheet
 * order: a Role that is a fielding position puts the player in the batting order in that order (1, 2, ...) at that position,
 * "starter" fills the rotation spots, in the same order. Anything else (bench, reliever, free agent) stays empty; a team must then be fixed by hand to 13 players.
 */
export function addRosterColumns(table: string[][]): string[][] {
  const [header, ...rows] = table;
  if (!header) throw new Error("The players table is empty");
  const col = (name: string) => header.findIndex((h) => h.trim().toLowerCase() === name.toLowerCase());
  const team = col("Team"), role = col("Role");
  if (team < 0 || role < 0) throw new Error("The players table needs Team and Role columns");
  const counts = new Map<string, { bat: number; rot: number }>();
  const out = rows.filter((r) => r.some((c) => c.trim() !== "")).map((r) => {
    const t = (r[team] ?? "").trim(), role_ = (r[role] ?? "").trim();
    const c = counts.get(t) ?? { bat: 0, rot: 0 };
    counts.set(t, c);
    let bat = "", rot = "", pos = "";
    if (t !== "") {
      const field = FIELD_POSITIONS.find((f) => f === role_);
      if (field) { bat = String(++c.bat); pos = field; }
      else if (role_ === "starter") rot = String(++c.rot);
    }
    return [...r, bat, rot, pos, ""];
  });
  return [[...header, ...NEW_COLUMNS], ...out];
}

/** Parses CSV text (as the Google Sheets download writes it) into rows. */
export const parseCsv = (text: string): string[][] => text.split(/\r?\n/).filter((l) => l.trim()).map(splitLine);

/**
 * Makes jersey numbers unique within each team. Players are taken in the order listed; a player whose number is already worn
 * by someone earlier on the same team gets the next number up (and the next, and so on, wrapping from 99 to 0) until it is free.
 * Free agents (no team) are left as they are. Returns the final numbers and a note for every one that changed.
 */
export function uniqueJerseyNumbers(players: { team: string; name: string; number: number }[]): { numbers: number[]; changes: string[] } {
  const used = new Map<string, Set<number>>();
  const changes: string[] = [];
  const numbers = players.map((p) => {
    if (!p.team) return p.number;
    const taken = used.get(p.team) ?? new Set<number>();
    used.set(p.team, taken);
    let n = p.number;
    for (let tries = 0; taken.has(n) && tries < 100; tries++) n = (n + 1) % 100;
    taken.add(n);
    if (n !== p.number) changes.push(`${p.team} ${p.name}: ${p.number} -> ${n}`);
    return n;
  });
  return { numbers, changes };
}
