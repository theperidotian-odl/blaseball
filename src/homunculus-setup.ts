// Puts a new homunculus on a team (Peridot, 2026-12-22): Peridot names the team, fielder or pitcher, the name and the number, and
// the homunculus takes the place of the team's worst player of that kind, who becomes a free agent and keeps their stats.
//
// Worst is by results in the latest season the team has played: the lowest OPS among the eight fielders, the highest ERA among
// the five pitchers. Boons and banes are drawn like every other player's: one of each in all six categories, Days Monday to Thursday.

import { PICK_COLUMNS } from "./commandcenter.js";
import { startPoints } from "./homunculus.js";
import type { Rng } from "./rng.js";
import { teamsFromPlayersTable } from "./sheet/roster.js";
import { batRates, pitRates, valueLabel, type Book } from "./stats.js";
import { DAY_KEYS, FACTOR_KEYS, STAT_NAMES, type Team } from "./types.js";

export interface Ranked { id: string; name: string; stat: "OPS" | "ERA"; value: number; games: number }

/** The team's fielders or pitchers, worst first. Homunculi are left out, and so is anyone with no line yet this season. */
export function worstFirst(team: Team, kind: "fielder" | "pitcher", book: Book): Ranked[] {
  const lines = kind === "fielder" ? book.bat : book.pit;
  const ids = (kind === "fielder" ? team.lineup : team.rotation).filter((id) => !team.players.find((p) => p.id === id)!.homunculus);
  const season = Math.max(0, ...Object.keys(lines).filter((k) => ids.includes(k.split("|")[2]!) && k.split("|")[1] === "Regular").map((k) => Number(k.split("|")[0])));
  const out: Ranked[] = [];
  for (const id of ids) {
    const name = team.players.find((p) => p.id === id)!.name;
    const key = `${season}|Regular|${id}`;
    if (kind === "fielder") {
      const l = book.bat[key], value = l && batRates(l).ops;
      if (l && value !== null && value !== undefined) out.push({ id, name, stat: "OPS", value, games: l.g });
    } else {
      const l = book.pit[key], value = l && pitRates(l).era;
      if (l && value !== null && value !== undefined) out.push({ id, name, stat: "ERA", value, games: l.g });
    }
  }
  return out.sort((a, b) => (kind === "fielder" ? a.value - b.value : b.value - a.value) || a.id.localeCompare(b.id));
}

export interface Placement { table: string[][]; replaced: Ranked; id: string; rows: { row: number; cells: string[] }[] }

/**
 * The Players tab with the homunculus in and the worst player out. `rows` lists the sheet rows that changed (1 = the header).
 * The new tab is checked like any other; a mistake (a name or number already taken) throws and nothing is returned.
 */
export function placeHomunculus(table: string[][], req: { team: string; kind: "fielder" | "pitcher"; name: string; number: number }, book: Book, rng: Rng): Placement {
  const team = teamsFromPlayersTable(table).find((t) => [t.id, t.name].some((x) => x.toLowerCase() === req.team.toLowerCase()));
  if (!team) throw new Error(`"${req.team}" is not a team`);
  const replaced = worstFirst(team, req.kind, book)[0];
  if (!replaced) throw new Error(`${team.name} has no ${req.kind} with results to compare`);
  const taken = team.players.find((p) => p.number === req.number && p.id !== replaced.id);
  if (taken) throw new Error(`${taken.name} already wears #${req.number} on ${team.name}`);

  const header = table[0]!.map((h) => h.trim());
  if (!header.some((h) => h.toLowerCase() === "homunculus")) header.push("Homunculus");
  const col = (name: string): number => header.findIndex((h) => h.toLowerCase() === name.toLowerCase());
  const out = table.slice(1).map((r) => [...r, ...Array<string>(Math.max(0, header.length - r.length)).fill("")]);
  const idCol = col("ID");
  const at = out.findIndex((r) => r[idCol]!.trim() === replaced.id);
  const old = out[at]!;

  const used = out.map((r) => Number(/^h(\d+)$/.exec(r[idCol]!.trim())?.[1] ?? 0));
  const id = `h${String(Math.max(0, ...used) + 1).padStart(3, "0")}`;
  const row = [...old]; // the same team, position, batting order or rotation spot
  const set = (name: string, value: string): void => { if (col(name) >= 0) row[col(name)] = value; };
  set("ID", id); set("Name", req.name); set("Number", String(req.number)); set("Homunculus", "yes");
  if (col("Number") < 0) throw new Error("The players tab has no Number column");
  for (const s of STAT_NAMES) set(s, String(startPoints(s)));
  for (const c of PICK_COLUMNS) {
    const keys = c.factor === "dayOfWeek" ? DAY_KEYS.slice(0, 4) : FACTOR_KEYS[c.factor];
    for (const kind of ["boon", "bane"]) set(`${c.header}-${kind}`, valueLabel(c.cat, keys[Math.floor(rng() * keys.length)]!));
  }
  for (const h of ["Team", "TRI", "Role", "Position", "Fielding position", "Batting order", "Rotation spot"]) if (col(h) >= 0) old[col(h)] = "";
  // after the last filled row; the old player stays where they were
  let end = out.length;
  while (end > 0 && out[end - 1]!.every((c) => c.trim() === "")) end--;
  out.splice(end, out.length > end ? 1 : 0, row);
  const next = [header, ...out];
  teamsFromPlayersTable(next); // throws, listing every problem, if the new tab would stop the league
  return { table: next, replaced, id, rows: [{ row: 1, cells: header }, { row: at + 2, cells: old }, { row: end + 2, cells: row }] };
}
