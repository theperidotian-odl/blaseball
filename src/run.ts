// Play one game between two sample teams.
// Usage: npm run play -- [--date 2026-12-01] [--hour 19] [--seed foo] [--quiet] [--away-jersey NAME] [--home-jersey NAME]
// Date and hour are Eastern time.

import { SAMPLE_AWAY, SAMPLE_HOME } from "./data/sample.js";
import { simulateGame } from "./engine.js";
import { formatFactors, formatLineScore, formatPitching, formatPlayByPlay } from "./narrate.js";

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
}

const date = arg("date", "2026-12-01");
const hour = Number(arg("hour", "19"));
const seed = arg("seed", `${date}-${hour}`);
const quiet = process.argv.includes("--quiet");
const awayJersey = process.argv.includes("--away-jersey") ? arg("away-jersey", "") : undefined;
const homeJersey = process.argv.includes("--home-jersey") ? arg("home-jersey", "") : undefined;

const away = SAMPLE_AWAY;
const home = SAMPLE_HOME;
const result = simulateGame(away, home, { date, hour }, seed, {
  ...(awayJersey !== undefined ? { awayJersey } : {}),
  ...(homeJersey !== undefined ? { homeJersey } : {}),
});

console.log(`${away.name} at ${home.name} (${home.park.name}) - ${date}, seed "${seed}"`);
console.log(`Factors: ${formatFactors(result)}`);
if (result.jerseys.away || result.jerseys.home) {
  console.log(`Jerseys: ${away.name} ${result.jerseys.away ?? "none"}, ${home.name} ${result.jerseys.home ?? "none"}`);
}
console.log("");
if (!quiet) console.log(formatPlayByPlay(result, away, home) + "\n");
console.log(formatLineScore(result, away, home));
console.log("\n" + formatPitching(result, away, home));
const w = result.winner === "tie" ? "Tie" : result.winner === "home" ? home.name : away.name;
console.log(`\nFinal: ${away.name} ${result.score.away}, ${home.name} ${result.score.home} (${w}${result.winner === "tie" ? "" : " win"})`);
