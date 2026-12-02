// Writes every placeholder player (attributes + boon/bane counts) to a CSV.
// Usage: npm run dump -- [--teams 20] [--seed league] [--out players.csv]

import { CONFIG } from "./config.js";
import { writeFileSync } from "node:fs";
import { makeSampleLeague } from "./data/sample.js";
import { STAT_NAMES } from "./types.js";

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
}

const teams = makeSampleLeague(Number(arg("teams", "20")), arg("seed", "league"));
const rows = [
  ["team", "conference", "division", "player", "role", ...STAT_NAMES, "boons_and_banes"].join(","),
];
for (const t of teams) {
  for (const p of t.players) {
    const role = t.lineup.includes(p.id) ? "position" : t.rotation.includes(p.id) ? "starter" : "reliever";
    const entries = Object.keys(p.boons).length + Object.keys(p.banes).length;
    rows.push([t.id, t.conference, t.division, p.name, role, ...STAT_NAMES.map((s) => Math.round(p.stats[s] * CONFIG.statScale * 100) / 100), entries].join(","));
  }
}
writeFileSync(arg("out", "players.csv"), rows.join("\n") + "\n");
console.log(`${rows.length - 1} players written`);
