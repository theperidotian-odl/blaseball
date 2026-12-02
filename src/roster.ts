// Writes the random team/position assignment of the real player file to roster.csv.
// Usage: npm run roster -- [--players data-players.csv] [--seed league] [--out roster.csv]
import { CONFIG } from "./config.js";
import { writeFileSync } from "node:fs";
import { dealPlayers, parsePlayers } from "./data/load.js";
import { STAT_NAMES } from "./types.js";

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
}
const deal = dealPlayers(parsePlayers(arg("players", "data-players.csv")), arg("seed", "league"));
const rows = [["team", "conference", "division", "player", "position", ...STAT_NAMES].join(",")];
const line = (t: string, c: string, d: string, p: (typeof deal.unassigned)[number]) =>
  [t, c, d, `"${p.name}"`, (deal.roles.get(p.id) ?? ""), ...STAT_NAMES.map((s) => Math.round(p.stats[s] * CONFIG.statScale * 100) / 100)].join(",");
for (const t of deal.teams) for (const p of t.players) rows.push(line(t.id, t.conference, t.division, p));
for (const p of deal.unassigned) rows.push(line("", "", "", p));
writeFileSync(arg("out", "roster.csv"), rows.join("\n") + "\n");
console.log(`${deal.teams.length} teams x ${deal.teams[0]!.players.length} players, ${deal.unassigned.length} free agents -> roster.csv`);
