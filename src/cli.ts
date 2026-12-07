// The league command line. The league lives in a state file (default league.json) so it carries on between runs.
//
//   npm run league -- init   [--players file.csv] [--teams 20] [--seed foo] [--start 2026-12-07] [--state league.json]
//   npm run league -- status [--state league.json]
//   npm run league -- apply  [--players-csv players.csv] [--settings-csv settings.csv] [--state league.json]
//   npm run league -- play   [--start 2027-01-11] [--state league.json]        (season 1 needs no date; later seasons use the date set in the command center)
//   npm run league -- export [--dir export] [--state league.json]               (writes the CSVs behind both Google Sheets)
//   npm run league -- announce [--state data/state.json] [--now <iso>] [--dry-run] [--baseline] [--webhook-env DISCORD_WEBHOOK_URL]
//        Posts the games that have finished to Discord, once each (the webhook address is read from the environment variable).
//        --dry-run prints what would be sent and changes nothing; --baseline marks everything revealed so far as posted, sending nothing.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fmtClock } from "./calendar.js";
import { ANNOUNCE_FILE, TEMPLATE_FILE, announce, loadTemplate, webhookSender } from "./announce.js";
import { applyPlayersCsv, applySettingsCsv, pickChoices, playerHeaders, playersTable, SETTING_NEXT_START, toCsv } from "./commandcenter.js";
import { dealPlayers, parsePlayers } from "./data/load.js";
import { makeSampleLeague } from "./data/sample.js";
import { buildTables } from "./export.js";
import { League, type LeagueState } from "./league.js";

const [cmd, ...rest] = process.argv.slice(2);
function arg(name: string, fallback?: string): string | undefined {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 && rest[i + 1] ? rest[i + 1]! : fallback;
}
const statePath = arg("state", "league.json")!;

const load = (): League => {
  if (!existsSync(statePath)) throw new Error(`No league file at ${statePath}. Run "init" first.`);
  return League.fromState(JSON.parse(readFileSync(statePath, "utf8")) as LeagueState);
};
const save = (l: League) => writeFileSync(statePath, JSON.stringify(l.toState()));

function status(l: League): void {
  console.log(`${l.teams.length} teams, ${l.teams.reduce((n, t) => n + t.players.length, 0)} rostered players`);
  console.log(l.season === 0 ? "No season played yet." : `Seasons played: ${l.season} (last playoffs ended ${l.lastPlayed})`);
  console.log(`Next season starts: ${l.season === 0 ? "set when the league was created" : l.nextSeasonStart ?? "NOT SET (set next_season_start in the command center)"}`);
}

try {
switch (cmd) {
  case "init": {
    if (existsSync(statePath) && !rest.includes("--force")) throw new Error(`${statePath} already exists (add --force to start over)`);
    const seed = arg("seed", "league")!;
    const nTeams = Number(arg("teams", "20"));
    const file = arg("players");
    const teams = file ? dealPlayers(parsePlayers(file), seed, nTeams).teams : makeSampleLeague(nTeams, seed);
    const league = new League(teams, { seed, startDate: arg("start", "2026-12-07")! });
    save(league);
    console.log(`League created in ${statePath}: ${teams.length} teams${file ? ` from ${file}` : " (placeholder players)"}, season 1 starts ${arg("start", "2026-12-07")}.`);
    break;
  }
  case "status":
    status(load());
    break;
  case "apply": {
    const league = load();
    const pf = arg("players-csv"), sf = arg("settings-csv");
    if (!pf && !sf) throw new Error("Give --players-csv and/or --settings-csv");
    if (pf) {
      const rep = applyPlayersCsv(league, readFileSync(pf, "utf8"));
      for (const c of rep.changed) console.log(`${c.name} (${c.id}): ${c.what.join("; ")}`);
      console.log(`${rep.changed.length} player(s) changed, ${rep.unchanged} unchanged.`);
    }
    if (sf) {
      const notes = applySettingsCsv(league, readFileSync(sf, "utf8"));
      console.log(notes.length ? notes.join("\n") : "Settings: no changes.");
    }
    save(league);
    break;
  }
  case "play": {
    const league = load();
    const rep = league.playNextSeason(arg("start"));
    save(league);
    const days = rep.matchdays.length;
    const games = rep.matchdays.reduce((n, d) => n + d.games.length, 0);
    console.log(`Season ${rep.season}: ${rep.startDate}, ${days} match days, ${games} games.`);
    for (const r of rep.endRolls) console.log(`  end roll after day ${r.afterDay}: ${(r.chance * 100).toFixed(0)}% -> ${r.ended ? "season ends" : "continues"}`);
    console.log(`Playoffs ${rep.playoffs.date}, finished ${rep.playoffs.endDate} ${fmtClock(rep.playoffs.endSec)}.`);
    console.log(`Champion: ${league.teams.find((t) => t.id === rep.playoffs.champion)!.name}`);
    console.log(`Next season starts: not set. Set next_season_start in the command center, then run "apply".`);
    break;
  }
  case "export": {
    const league = load();
    const dir = arg("dir", "export")!;
    mkdirSync(dir, { recursive: true });
    for (const t of buildTables(league)) writeFileSync(join(dir, `${t.name}.csv`), toCsv([t.header, ...t.rows]));
    writeFileSync(join(dir, "command-center-players.csv"), toCsv([playerHeaders(), ...playersTable(league)]));
    writeFileSync(join(dir, "command-center-settings.csv"), toCsv([[SETTING_NEXT_START, league.nextSeasonStart ?? ""]]));
    writeFileSync(join(dir, "pick-choices.json"), JSON.stringify(pickChoices(), null, 1));
    writeFileSync(join(dir, "meta.json"), JSON.stringify({
      seasons: league.season, lastPlayed: league.lastPlayed, nextSeasonStart: league.nextSeasonStart ?? "",
      teams: league.teams.map((t) => ({ id: t.id, name: t.name })),
    }, null, 1));
    console.log(`Wrote the sheet tables to ${dir}/`);
    break;
  }
  case "announce": {
    // Posts finished games to Discord (see src/announce.ts). The ledger sits next to the public state file.
    const state = arg("state", "data/state.json")!;
    const file = join(dirname(state), ANNOUNCE_FILE);
    const dry = rest.includes("--dry-run"), baseline = rest.includes("--baseline");
    const envName = arg("webhook-env", "DISCORD_WEBHOOK_URL")!;
    const url = process.env[envName];
    const now = arg("now") ? Date.parse(arg("now")!) : Date.now();
    if (Number.isNaN(now)) throw new Error("--now must be a date and time such as 2026-12-07T15:00:00Z");
    if (!dry && !baseline && !url) { console.log(`${envName} is not set: nothing was posted.`); break; }
    const template = loadTemplate(arg("template", join(dirname(state), TEMPLATE_FILE))!);
    // Team emoji for the emoji line score, from the site's branding file (the same emoji the website shows).
    const branding = arg("branding", "site/branding.json")!;
    if (existsSync(branding)) {
      const b = JSON.parse(readFileSync(branding, "utf8")) as { teams?: { id: string; emoji?: string }[] };
      template.emoji = Object.fromEntries((b.teams ?? []).filter((t) => t.emoji).map((t) => [t.id, t.emoji!]));
    }
    const rep = await announce({
      file, template, now, dryRun: dry, baseline,
      ...(url && !dry && !baseline ? { send: webhookSender(url) } : {}), log: (l) => console.log(l),
    });
    if (dry) for (const p of rep.payloads) console.log(JSON.stringify(p, null, 1));
    console.log(`Posted ${rep.posted.length}, failed ${rep.failed.length}, waiting ${rep.skipped}${baseline ? `, baselined ${rep.baselined}` : ""}.`);
    for (const id of rep.failed) console.log(`  not posted: ${id}`);
    if (rep.failed.length) console.log(`::warning::${rep.failed.length} Discord post(s) did not go out and will be tried again on the next run.`);
    break;
  }
  default:
    console.log("Commands: init, status, apply, play, export, announce (see the top of src/cli.ts)");
}
} catch (e) {
  console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
}
