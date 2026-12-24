// Turns the Command Center's Players tab into the league's teams.
//
// The tab holds one row per player: ID, Name, Team, Role (for reading only), the 26 attributes, the 12 boon/bane columns, and
// the three columns that say how a team plays them: Batting order (1-8), Rotation spot (1-5) and
// Fielding position (optional: the sim does not use it yet). A blank Team means a free agent. Columns are found by their
// header, so their order on the sheet does not matter. Everything is checked before any team is accepted.

import { parsePlayersTable } from "../commandcenter.js";
import { EXAMPLE_TEAMS } from "../data/sample.js";
import { validateTeam } from "../engine.js";
import { FIELD_POSITIONS, ORIENTATION_KEYS, type FieldPosition, type Player, type Team, type WalkUpSong } from "../types.js";

export const ROSTER_COLUMNS = ["Team", "Batting order", "Rotation spot", "Fielding position"] as const;
/** Optional columns: a sheet without them is fine. */
export const OPTIONAL_COLUMNS = ["Number", "Walk-up song", "Walk-up song link"] as const;
export const MAX_ROTATION = 5;
export const TEAM_SIZE = 13;

/** The sheet has mistakes. `problems` lists every one found, each naming the row or team. */
export class SheetProblems extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join("\n"));
    this.name = "SheetProblems";
  }
}

interface Row { player: Player; row: number; team: string; bat: string; rot: string; pos: string }

/** Reads a small whole number from a cell: blank is "none"; anything else that is not a whole number from 1 up is a problem. */
function order(raw: string, what: string, who: string, problems: string[]): number | undefined {
  if (raw === "") return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) { problems.push(`${who}: ${what} must be a whole number from 1 up (got "${raw}")`); return undefined; }
  return n;
}

/** The video and start time in a YouTube link (watch, share, Shorts, live, embed or YouTube Music), or undefined for anything else. */
export function youTubeOf(link: string): { yt: string; start?: number } | undefined {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(link) ? link : `https://${link}`); } catch { return undefined; }
  const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, "");
  const parts = u.pathname.split("/").filter(Boolean);
  let id: string | null | undefined;
  if (host === "youtu.be") id = parts[0];
  else if (host === "youtube.com" || host === "youtube-nocookie.com") id = parts[0] === "watch" ? u.searchParams.get("v") : ["shorts", "live", "embed"].includes(parts[0] ?? "") ? parts[1] : undefined;
  if (!id || !/^[\w-]{11}$/.test(id)) return undefined;
  // "90", "90s" or "1h2m3s"
  const t = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(u.searchParams.get("t") ?? u.searchParams.get("start") ?? "");
  const start = t ? Number(t[1] ?? 0) * 3600 + Number(t[2] ?? 0) * 60 + Number(t[3] ?? 0) : 0;
  return { yt: id, ...(start > 0 ? { start } : {}) };
}

/**
 * A walk-up song from its two cells, or undefined when there is nothing to show. A song is decoration, so a link that is not a
 * YouTube video is dropped instead of being a problem: it must never stop the day's games.
 */
export function songOf(title: string, link: string): WalkUpSong | undefined {
  const video = youTubeOf(link);
  if (title === "" && !video) return undefined;
  return { title: title || "Walk-up song", ...video };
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
    parsed = parsePlayersTable(table, [...ROSTER_COLUMNS, ...OPTIONAL_COLUMNS]);
  } catch (e) {
    throw new SheetProblems([e instanceof Error ? e.message : String(e)]);
  }
  const problems: string[] = [];
  const header = table.find((r) => r.some((c) => c.trim() !== ""))!.map((h) => h.trim().toLowerCase());
  const missing = ROSTER_COLUMNS.filter((c) => !header.includes(c.toLowerCase()));
  if (missing.length) {
    const found = table.find((r) => r.some((c) => c.trim() !== ""))!.map((h) => h.trim());
    const tail = found.slice(-8).map((h) => `"${h}"`).join(", ");
    throw new SheetProblems([`The players tab is missing column(s): ${missing.join(", ")}. The tab has ${found.length} columns and the last ones are: ${tail}. Each missing column needs a header spelled exactly as above in the first row`]);
  }

  const known = new Map(EXAMPLE_TEAMS.map((t, i) => [t.id, { ...t, index: i }]));
  const byCode = new Map(EXAMPLE_TEAMS.flatMap((t) => [t.id, t.name, ...(t.code ? [t.code] : []), ...(t.aliases ?? [])].map((k) => [k.toLowerCase(), t.id]) as [string, string][]));
  const byTeam = new Map<string, Row[]>();
  for (const r of parsed) {
    // the Team cell may hold the team's code (ATL) or its full name (Atlanta Reign), in any case
    const cell = r.cells["Team"]!;
    if (cell === "") continue; // a free agent
    const team = byCode.get(cell.toLowerCase()) ?? cell;
    if (!known.has(team)) { problems.push(`row ${r.row} (${r.name}): "${team}" is not a team (teams are ${[...known.values()].map((t) => t.code ?? t.id).join(", ")})`); continue; }
    const player: Player = { id: r.id, name: r.name, stats: r.stats, boons: r.boons, banes: r.banes };
    const raw = r.cells["Number"] ?? "";
    if (raw !== "") {
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 0 || n > 99) problems.push(`row ${r.row} (${r.name}): Number must be a whole number from 0 to 99 (got "${raw}")`);
      else player.number = n;
    }
    const song = songOf(r.cells["Walk-up song"] ?? "", r.cells["Walk-up song link"] ?? "");
    if (song) player.song = song;
    const row: Row = { player, row: r.row, team, bat: r.cells["Batting order"]!, rot: r.cells["Rotation spot"]!, pos: r.cells["Fielding position"]! };
    byTeam.set(team, [...(byTeam.get(team) ?? []), row]);
  }

  const teams: Team[] = [];
  for (const [id, meta] of known) {
    const rows = byTeam.get(id);
    if (!rows) continue;
    const bat: { who: string; n: number; player: Player }[] = [];
    const rot: typeof bat = [];
    const positions: Record<string, FieldPosition> = {};
    const taken = new Map<FieldPosition, string>();
    for (const r of rows) {
      const who = `${r.player.name} (row ${r.row})`;
      const b = order(r.bat, "Batting order", who, problems), s = order(r.rot, "Rotation spot", who, problems);
      if (b !== undefined && s !== undefined) problems.push(`${id}: ${who} is in both the batting order and the rotation`);
      else if (b === undefined && s === undefined) problems.push(`${id}: ${who} has neither a batting order nor a rotation spot`);
      if (b !== undefined) bat.push({ who, n: b, player: r.player });
      if (s !== undefined) rot.push({ who, n: s, player: r.player });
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
    if (lineup.length !== 8) problems.push(`${id}: the batting order needs 8 players (found ${lineup.length})`);
    if (rotation.length !== MAX_ROTATION) problems.push(`${id}: the rotation needs ${MAX_ROTATION} players (found ${rotation.length})`);
    if (rows.length !== TEAM_SIZE) problems.push(`${id} has ${rows.length} players; a team has ${TEAM_SIZE} (8 fielders and 5 pitchers)`);
    teams.push({
      id, name: meta.name,
      park: { name: `${meta.name} Park`, orientation: ORIENTATION_KEYS[meta.index % ORIENTATION_KEYS.length]! },
      players: rows.map((r) => r.player), positions,
      lineup: lineup.map((p) => p.id), rotation: rotation.map((p) => p.id), bullpen: [],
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
