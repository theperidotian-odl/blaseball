// Run a league through season 1 (double round robin) and later seasons (random schedule, variable length), each with a playoff bracket.
// Usage: npm run season -- [--players file.csv] [--teams 20] [--seasons 2] [--seed foo] [--start 2026-12-07] [--gap-weeks 0] [--days]
//   --seasons counts season 1, so 2 = season 1 plus one later season. --start must be a Monday.
//   --days prints every regular-season game with its start time; without it only match-day summaries, standings and the bracket.

import { fmtClock, mondayAfter } from "./calendar.js";
import { dealPlayers, parsePlayers } from "./data/load.js";
import { makeSampleLeague } from "./data/sample.js";
import { League, type GameRecord, type PlayoffReport, type SeasonReport, type StandingRow } from "./league.js";

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
}

const nTeams = Number(arg("teams", "20"));
const nSeasons = Number(arg("seasons", "2"));
const seed = arg("seed", "league");
const start = arg("start", "2026-12-07");
const showDays = process.argv.includes("--days");

const playersFile = arg("players", "");
const teams = playersFile ? dealPlayers(parsePlayers(playersFile), seed, nTeams).teams : makeSampleLeague(nTeams, seed);
const league = new League(teams, { seed, startDate: start });

const clock = (g: { startSec: number }) => fmtClock(g.startSec).padStart(7);
const mins = (sec: number) => `${Math.round(sec / 60)}m`;

function printStandings(rows: StandingRow[], cut = 8) {
  console.log("  Seed Team   W   L  T   RS   RA  DIFF  Tiebreak");
  for (const r of rows) {
    const line = `  ${String(r.seed).padStart(4)} ${r.teamId.padEnd(4)} ${String(r.w).padStart(3)} ${String(r.l).padStart(3)} ${String(r.t).padStart(2)} ${String(r.rs).padStart(4)} ${String(r.ra).padStart(4)} ${String(r.diff).padStart(5)}  ${r.tiebreak ?? ""}`;
    console.log(line);
    if (r.seed === cut) console.log("  ---- playoff line ----");
  }
}

function printGame(g: GameRecord) {
  console.log(`    ${clock(g)}  ${g.awayId} ${g.awayScore} @ ${g.homeId} ${g.homeScore}  (${g.ticks} ticks, ${mins(g.endSec - g.startSec)})`);
}

function printPlayoffs(po: PlayoffReport) {
  console.log(`\nPlayoffs, ${po.date} (opening ${fmtClock(po.startSec)}, finished ${fmtClock(po.endSec)}${po.endDate !== po.date ? `, ran into ${po.endDate}` : ""})`);
  console.log(`  Seeds: ${po.seeds.map((id, i) => `${i + 1}. ${id}`).join("  ")}`);
  for (const round of po.rounds) {
    console.log(`\n  ${round.name} (best of ${round.series[0]!.bestOf})`);
    for (const s of round.series) {
      const loser = s.winner === s.highSeed ? s.lowSeed : s.highSeed;
      const w = s.winner === s.highSeed ? s.wins.high : s.wins.low;
      const l = s.winner === s.highSeed ? s.wins.low : s.wins.high;
      console.log(`    ${s.winner} beat ${loser}, ${w}-${l}  (${s.highSeedNo} v ${s.lowSeedNo}; ${fmtClock(s.startSec)} to ${fmtClock(s.endSec)})`);
      if (showDays) for (const g of s.games) printGame(g);
    }
  }
  console.log(`\n  Champion: ${po.champion}`);
}

function printSeason(rep: SeasonReport) {
  const label = rep.season === 1 ? "double round robin" : "random pairings";
  const games = rep.matchdays.reduce((n, m) => n + m.games.length, 0);
  console.log(`\n=== Season ${rep.season} (${label}): ${rep.matchdays.length} match days, ${rep.matchdays[0]!.date} to ${rep.matchdays.at(-1)!.date}, ${games} games ===`);
  for (const md of rep.matchdays) {
    console.log(`  Day ${md.day + 1} ${md.date}: ${md.games.length} games in ${md.slots} slots, peak ${md.peakConcurrent} at once, ${md.teamOverlaps} team overlaps, last game ended ${fmtClock(md.lastEndSec)}`);
    if (showDays) for (const g of md.games) printGame(g);
  }
  if (rep.endRolls.length) {
    console.log(`  End-of-season rolls: ${rep.endRolls.map((r) => `${Math.round(r.chance * 100)}%${r.ended ? " (ended)" : ""}`).join(", ")}`);
  }
  console.log("\nStandings:");
  printStandings(rep.standings);
  printPlayoffs(rep.playoffs);
}

// The commissioner picks every later season's start; here it is the Monday after the last playoffs, plus --gap-weeks.
const gap = Number(arg("gap-weeks", "0"));
let rep = league.playSeason1();
printSeason(rep);
for (let s = 2; s <= nSeasons; s++) {
  rep = league.playLaterSeason(mondayAfter(rep.playoffs.endDate, gap));
  printSeason(rep);
}
