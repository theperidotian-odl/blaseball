// The command center: the player table the commissioner edits in the private sheet, and the settings next to it.
// The sim writes the table out (playersTable), the commissioner edits it in Google Sheets and exports it to CSV, and
// applyPlayersCsv reads it back. Only attributes, boons/banes and names can change here; ids, teams and roles are read-only.

import { CONFIG } from "./config.js";
import { weekdayIndex } from "./calendar.js";
import { splitLine } from "./data/load.js";
import type { League } from "./league.js";
import { FACTOR_KEYS, OLD_VALUES, STAT_NAMES, type FactorName, type Picks, type Player } from "./types.js";
import { valueLabel, type Category } from "./stats.js";

/** The six pick columns, in the order of the player CSV. */
export const PICK_COLUMNS: { header: string; cat: Category; factor: FactorName }[] = [
  { header: "Direction", cat: "Direction", factor: "parkOrientation" },
  { header: "Day", cat: "Day", factor: "dayOfWeek" },
  { header: "Date", cat: "Date", factor: "dateDigit" },
  { header: "Zodiac", cat: "Zodiac", factor: "zodiac" },
  { header: "Time", cat: "Time", factor: "timeOfDay" },
  { header: "Location", cat: "Location", factor: "location" },
];

/** The allowed labels for each pick column (used for the sheet's dropdowns). */
export const pickChoices = (): Record<string, string[]> =>
  Object.fromEntries(PICK_COLUMNS.map((c) => [c.header, FACTOR_KEYS[c.factor].map((k) => valueLabel(c.cat, k))]));

export const FIXED_COLUMNS = ["ID", "Name", "Team", "Role"] as const;
export const playerHeaders = (): string[] => [
  ...FIXED_COLUMNS, ...STAT_NAMES,
  ...PICK_COLUMNS.flatMap((c) => [`${c.header}-boon`, `${c.header}-bane`]),
];

const roleOf = (t: League["teams"][number], id: string): string =>
  t.lineup.includes(id) ? (t.positions?.[id] ?? "lineup") : t.rotation.includes(id) ? "starter" : t.bullpen.includes(id) ? "reliever" : "bench";

export function playersTable(league: { teams: League["teams"] }): string[][] {
  const rows: string[][] = [];
  for (const t of league.teams) {
    for (const p of t.players) {
      rows.push([
        p.id, p.name, t.id, roleOf(t, p.id),
        ...STAT_NAMES.map((s) => String(Math.round(p.stats[s] * CONFIG.statScale * 100) / 100)),
        ...PICK_COLUMNS.flatMap((c) => [p.boons[c.factor], p.banes[c.factor]].map((k) => (k === undefined ? "" : valueLabel(c.cat, k)))),
      ]);
    }
  }
  return rows;
}

export function csvCell(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const toCsv = (rows: (string | number | null | undefined)[][]): string => rows.map((r) => r.map(csvCell).join(",")).join("\n") + "\n";

export interface ApplyReport { changed: { id: string; name: string; what: string[] }[]; unchanged: number }

const labelToKey = (c: (typeof PICK_COLUMNS)[number], raw: string, who: string, col: string): string => {
  const want0 = raw.trim().toLowerCase(), want = OLD_VALUES[want0] ?? want0;
  const key = FACTOR_KEYS[c.factor].find((k) => valueLabel(c.cat, k).toLowerCase() === want || k.toLowerCase() === want);
  if (key === undefined) throw new Error(`${who}: "${raw}" is not a valid ${col} (try one of: ${FACTOR_KEYS[c.factor].map((k) => valueLabel(c.cat, k)).join(", ")})`);
  return key;
};

/** One row of the players table, checked and ready to use. */
export interface ParsedPlayerRow { id: string; name: string; stats: Player["stats"]; boons: Picks; banes: Picks; row: number; cells: Record<string, string> }

/**
 * Checks a players table (header row first) and returns its rows. Every row is checked before anything is returned, so a bad
 * row stops the whole table. `columns` holds the extra columns (beyond ID, Name, the attributes and the picks) to keep from each row.
 */
export function parsePlayersTable(table: string[][], extraColumns: string[] = []): ParsedPlayerRow[] {
  const rows = table.filter((r) => r.some((c) => c.trim() !== ""));
  if (rows.length === 0) throw new Error("The players table is empty");
  const header = rows[0]!.map((h) => h.trim());
  const col = (h: string) => header.findIndex((x) => x.toLowerCase() === h.toLowerCase());
  const need = ["ID", "Name", ...STAT_NAMES, ...PICK_COLUMNS.flatMap((c) => [`${c.header}-boon`, `${c.header}-bane`])];
  const missing = need.filter((h) => col(h) < 0);
  if (missing.length) throw new Error(`The players file is missing column(s): ${missing.join(", ")}. The first row of the tab starts: ${header.slice(0, 4).map((h) => `"${h}"`).join(", ")}${header.length > 4 ? ", ..." : ""} (${rows.length - 1} rows below it)`);

  const names = new Set<string>();
  const seen = new Set<string>();
  const out: ParsedPlayerRow[] = [];
  rows.slice(1).forEach((cells, n) => {
    const cell = (h: string) => (cells[col(h)] ?? "").trim();
    const id = cell("ID");
    const row = n + 2;
    if (seen.has(id)) throw new Error(`row ${row}: ID "${id}" appears twice`);
    seen.add(id);
    const name = cell("Name");
    if (!name) throw new Error(`row ${row} (${id}): the name is empty`);
    if (names.has(name)) throw new Error(`row ${row}: two players are named "${name}"`);
    names.add(name);
    const stats = {} as Player["stats"];
    for (const s of STAT_NAMES) {
      const raw = cell(s);
      const v = Number(raw);
      if (raw === "" || !Number.isFinite(v) || v < 0 || v > CONFIG.statScale) throw new Error(`${name} (row ${row}): ${s} must be a number from 0 to ${CONFIG.statScale} (got "${raw}")`);
      stats[s] = v / CONFIG.statScale;
    }
    const boons: Picks = {}, banes: Picks = {};
    for (const c of PICK_COLUMNS) {
      for (const [kind, target] of [["boon", boons], ["bane", banes]] as const) {
        const h = `${c.header}-${kind}`;
        const raw = cell(h);
        if (raw !== "") target[c.factor] = labelToKey(c, raw, `${name} (row ${row})`, h);
      }
    }
    out.push({ id, name, stats, boons, banes, row, cells: Object.fromEntries(extraColumns.map((h) => [h, cell(h)])) });
  });
  return out;
}

/**
 * Reads the command center's player table (CSV text) and changes the matching players (matched by ID).
 * Everything is checked before anything changes, so a bad row changes nothing.
 */
export function applyPlayersCsv(league: League, csv: string): ApplyReport {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length === 0) throw new Error("The players file is empty");
  const parsed = parsePlayersTable(lines.map(splitLine));

  const byId = new Map<string, Player>(league.teams.flatMap((t) => t.players.map((p) => [p.id, p] as const)));
  const updates: { player: Player; name: string; stats: Player["stats"]; boons: Picks; banes: Picks }[] = [];
  for (const r of parsed) {
    const player = byId.get(r.id);
    if (!player) throw new Error(`row ${r.row}: no player with ID "${r.id}"`);
    updates.push({ player, name: r.name, stats: r.stats, boons: r.boons, banes: r.banes });
  }

  const report: ApplyReport = { changed: [], unchanged: 0 };
  for (const u of updates) {
    const what: string[] = [];
    const keep = { ...u.player.stats }; // only stats that changed on the sheet are replaced (the sheet shows 2 decimals)
    if (u.player.name !== u.name) what.push(`name "${u.player.name}" -> "${u.name}"`);
    for (const s of STAT_NAMES) {
      const a = Math.round(u.player.stats[s] * CONFIG.statScale * 100) / 100, b = Math.round(u.stats[s] * CONFIG.statScale * 100) / 100;
      if (a !== b) { what.push(`${s} ${a} -> ${b}`); keep[s] = u.stats[s]; }
    }
    for (const c of PICK_COLUMNS) for (const k of ["boons", "banes"] as const) {
      const was = u.player[k][c.factor], now = (k === "boons" ? u.boons : u.banes)[c.factor];
      if (was !== now) what.push(`${c.header}-${k === "boons" ? "boon" : "bane"} ${was === undefined ? "none" : valueLabel(c.cat, was)} -> ${now === undefined ? "none" : valueLabel(c.cat, now)}`);
    }
    if (what.length === 0) { report.unchanged++; continue; }
    report.changed.push({ id: u.player.id, name: u.name, what });
    u.player.name = u.name;
    u.player.stats = keep;
    u.player.boons = u.boons;
    u.player.banes = u.banes;
  }
  return report;
}

/** Settings table: key,value rows. Today the only setting is the next season's start date. */
export const SETTING_NEXT_START = "next_season_start";

export function applySettingsCsv(league: League, csv: string): string[] {
  const notes: string[] = [];
  for (const line of csv.split(/\r?\n/).filter((l) => l.trim())) {
    const [k, v = ""] = splitLine(line).map((x) => x.trim());
    if (k === SETTING_NEXT_START) {
      if (v === "") { if (league.nextSeasonStart) notes.push(`next season start cleared (was ${league.nextSeasonStart})`); league.nextSeasonStart = undefined; continue; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error(`${SETTING_NEXT_START}: "${v}" is not a date (use YYYY-MM-DD)`);
      if (Number.isNaN(Date.parse(`${v}T00:00:00Z`))) throw new Error(`${SETTING_NEXT_START}: "${v}" is not a real date`);
      if (weekdayIndex(v) !== 0) throw new Error(`${SETTING_NEXT_START}: ${v} is not a Monday`);
      if (league.lastPlayed && v <= league.lastPlayed) throw new Error(`${SETTING_NEXT_START}: ${v} is not after ${league.lastPlayed}, when the last playoffs ended`);
      if (league.nextSeasonStart !== v) notes.push(`next season starts ${v}`);
      league.nextSeasonStart = v;
    }
  }
  return notes;
}
