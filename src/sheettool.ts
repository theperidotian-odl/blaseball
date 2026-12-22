// Helpers for the Command Center's Players tab.
//
//   npm run sheet -- new     --players players.csv [--seed league] --out players-tab.csv
//        Deals the players in a CSV (Name, the 26 attributes, the picks) onto the 20 teams at random, as the demo did, and writes
//        a Players tab with the roster columns filled in. IDs are p001, p002 ... in the order of the input file.
//   npm run sheet -- real --players real-players.csv --out players-tab.csv
//        Builds a Players tab from the league's real player list (Name, Team, TRI, position, the attributes, the picks). The Team
//        column gets the team code (TRI). IDs are p001, p002 ... in file order. The list has no batting or rotation order, so each
//        team's fielders are put in the batting order in file order and its pitchers in the rotation in file order: a starting
//        point to edit in the sheet. Players with no team stay in the tab with an empty Team (free agents).
//   npm run sheet -- upgrade --in players-tab-old.csv --out players-tab.csv
//        Adds the three roster columns (Batting order, Rotation spot, Fielding position) to a Players tab that
//        has the Role column but not those. Teams and roles stay as they are; orders follow the sheet's row order.
//   npm run sheet -- homunculus --in players-tab.csv --team FLA --kind fielder --name "Name" --number 7 --out new-tab.csv
//        Puts a homunculus on a team in place of its worst fielder (lowest OPS) or pitcher (highest ERA), from data/state.json.
//
// The output is a CSV: in Google Sheets use File, Import, "Replace current sheet" (or paste it over the Players tab).
// Keep these files out of the public repository: they hold the attributes.

import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { toCsv } from "./commandcenter.js";
import { dealPlayers, parsePlayers } from "./data/load.js";
import { NEW_COLUMNS, addRosterColumns, parseCsv, playersSheetTable, uniqueJerseyNumbers } from "./sheet/template.js";
import { playerHeaders } from "./commandcenter.js";
import { placeHomunculus } from "./homunculus-setup.js";
import type { PublicData } from "./publicdata.js";
import { makeRng } from "./rng.js";
import { teamsFromPlayersTable } from "./sheet/roster.js";
import { FIELD_POSITIONS, STAT_NAMES } from "./types.js";

const [cmd, ...rest] = process.argv.slice(2);
const arg = (name: string, fallback?: string): string | undefined => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 && rest[i + 1] ? rest[i + 1]! : fallback;
};
const need = (name: string): string => {
  const v = arg(name);
  if (!v) throw new Error(`Give --${name}`);
  return v;
};

try {
  if (cmd === "new") {
    const deal = dealPlayers(parsePlayers(need("players")), arg("seed", "league")!);
    const table = playersSheetTable(deal.teams);
    writeFileSync(need("out"), toCsv(table));
    console.log(`${deal.teams.length} teams, ${table.length - 1} rostered players, ${deal.unassigned.length} free agent(s) left out -> ${arg("out")}`);
    console.log("Free agents have no row until you add them (leave Team empty).");
  } else if (cmd === "real") {
    const src = parseCsv(readFileSync(need("players"), "utf8"));
    parsePlayers(need("players")); // checks every name, attribute and pick
    const head = src[0]!.map((h) => h.trim().toLowerCase());
    const at = (name: string) => head.indexOf(name.toLowerCase());
    const posCol = head.indexOf("", 3); // the unnamed column after TRI
    const teamCol = at("tri");
    if (teamCol < 0 || posCol < 0) throw new Error("The player list needs a TRI column and a position column right after it");
    const pickCols = playerHeaders().slice(4 + STAT_NAMES.length);
    const used = new Map<string, { bat: number; rot: number }>();
    // Jersey numbers (optional column "Jersey Number"): a team's repeated numbers are moved up to the next free one.
    const jerseyCol = at("jersey number");
    const listed = src.slice(1).map((r, i) => {
      const raw = jerseyCol < 0 ? "" : (r[jerseyCol] ?? "").trim();
      const n = Number(raw);
      if (raw !== "" && (!Number.isInteger(n) || n < 0 || n > 99)) throw new Error(`row ${i + 2}: the jersey number must be a whole number from 0 to 99 (got "${raw}")`);
      return { team: (r[teamCol] ?? "").trim(), name: (r[at("name")] ?? "").trim(), number: raw === "" ? -1 : n };
    });
    const withNumber = listed.filter((p) => p.number >= 0);
    const fixed = uniqueJerseyNumbers(withNumber);
    const finalNumber = new Map<(typeof listed)[number], number>(withNumber.map((p, k) => [p, fixed.numbers[k]!]));
    for (const c of fixed.changes) console.log(`jersey number changed: ${c}`);
    const rows = src.slice(1).map((r, i) => {
      const team = (r[teamCol] ?? "").trim(), pos = (r[posCol] ?? "").trim();
      const c = used.get(team) ?? { bat: 0, rot: 0 };
      used.set(team, c);
      const field = FIELD_POSITIONS.find((f) => f === pos);
      if (team && pos && !field && pos !== "P") throw new Error(`row ${i + 2}: "${pos}" is not a position (use ${FIELD_POSITIONS.join(", ")} or P)`);
      return [
        `p${String(i + 1).padStart(3, "0")}`, (r[at("name")] ?? "").trim(), team, team ? (field ?? "starter") : "",
        ...STAT_NAMES.map((n) => (r[at(n)] ?? "").trim()),
        ...pickCols.map((h) => (r[at(h)] ?? "").trim()),
        team && field ? String(++c.bat) : "", team && pos === "P" ? String(++c.rot) : "", team ? (field ?? "") : "",
        finalNumber.has(listed[i]!) ? String(finalNumber.get(listed[i]!)) : "",
      ];
    });
    const table = [[...playerHeaders(), ...NEW_COLUMNS], ...rows];
    const teams = teamsFromPlayersTable(table); // every team must have 13 players, 8 fielders and 5 pitchers
    writeFileSync(need("out"), toCsv(table));
    console.log(`${teams.length} teams of 13, ${rows.filter((r) => r[2] === "").length} players with no team -> ${arg("out")}${fixed.changes.length ? ` (${fixed.changes.length} jersey number(s) moved to avoid repeats)` : ""}`);
  } else if (cmd === "upgrade") {
    const table = addRosterColumns(parseCsv(readFileSync(need("in"), "utf8")));
    writeFileSync(need("out"), toCsv(table));
    console.log(`${table.length - 1} players -> ${arg("out")}`);
  } else if (cmd === "homunculus") {
    const kind = need("kind"), number = Number(need("number"));
    if (kind !== "fielder" && kind !== "pitcher") throw new Error("--kind is fielder or pitcher");
    if (!Number.isInteger(number) || number < 0 || number > 99) throw new Error("--number is a whole number from 0 to 99");
    const book = (JSON.parse(readFileSync(arg("state", "data/state.json")!, "utf8")) as PublicData).league.book;
    const done = placeHomunculus(parseCsv(readFileSync(need("in"), "utf8")), { team: need("team"), kind, name: need("name"), number }, book, makeRng(randomBytes(12).toString("hex")));
    writeFileSync(need("out"), toCsv(done.table));
    console.log(`${done.id} replaces ${done.replaced.name} (${done.replaced.stat} ${done.replaced.value.toFixed(3)}) -> ${arg("out")}. Changed sheet rows: ${done.rows.map((r) => r.row).join(", ")}`);
  } else {
    console.log("Commands: new, real, upgrade, homunculus (see the top of src/sheettool.ts)");
  }
} catch (e) {
  console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
}
