// Plays one game from a player CSV and writes every calculation to a text file.
// Usage: npm run trace -- --csv players.csv --out trace.txt [--date 2026-12-02] [--hour 19] [--seed foo] [--away N] [--home N]
// --away/--home pick which dealt team (0-based) plays each side.

import { writeFileSync } from "node:fs";
import { dealPlayers, parsePlayers } from "./data/load.js";
import { simulateGame } from "./engine.js";
import { formatLineScore } from "./narrate.js";

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
}

const csv = arg("csv", "/tmp/demo2.csv");
const out = arg("out", "trace.txt");
const date = arg("date", "2026-12-02");
const hour = Number(arg("hour", "19"));
const seed = arg("seed", `${date}-${hour}`);
const teams = dealPlayers(parsePlayers(csv)).teams;
const away = teams[Number(arg("away", "0"))]!;
const home = teams[Number(arg("home", "1"))]!;

const lines: string[] = [];
const result = simulateGame(away, home, { date, hour }, seed, { trace: (t) => lines.push(t) });
lines.push("", "=".repeat(78), formatLineScore(result, away, home));
lines.push(`Final: ${away.name} ${result.score.away}, ${home.name} ${result.score.home}`);
writeFileSync(out, lines.join("\n") + "\n");
console.log(`wrote ${out} (${lines.length} lines): ${away.name} ${result.score.away}, ${home.name} ${result.score.home}`);
