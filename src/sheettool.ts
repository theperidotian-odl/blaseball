// Helpers for the Command Center's Players tab.
//
//   npm run sheet -- new     --players players.csv [--seed league] --out players-tab.csv
//        Deals the players in a CSV (Name, the 26 attributes, the picks) onto the 20 teams at random, as the demo did, and writes
//        a Players tab with the roster columns filled in. IDs are p001, p002 ... in the order of the input file.
//   npm run sheet -- upgrade --in players-tab-old.csv --out players-tab.csv
//        Adds the four roster columns (Batting order, Rotation spot, Bullpen order, Fielding position) to a Players tab that
//        has the Role column but not those. Teams and roles stay as they are; orders follow the sheet's row order.
//
// The output is a CSV: in Google Sheets use File, Import, "Replace current sheet" (or paste it over the Players tab).
// Keep these files out of the public repository: they hold the attributes.

import { readFileSync, writeFileSync } from "node:fs";
import { toCsv } from "./commandcenter.js";
import { dealPlayers, parsePlayers } from "./data/load.js";
import { addRosterColumns, parseCsv, playersSheetTable } from "./sheet/template.js";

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
  } else if (cmd === "upgrade") {
    const table = addRosterColumns(parseCsv(readFileSync(need("in"), "utf8")));
    writeFileSync(need("out"), toCsv(table));
    console.log(`${table.length - 1} players -> ${arg("out")}`);
  } else {
    console.log("Commands: new, upgrade (see the top of src/sheettool.ts)");
  }
} catch (e) {
  console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
}
