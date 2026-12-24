// Season-long odds: who makes the playoffs, who wins it all. The rest of the season is played out many times with the same
// public-numbers model as the game odds. How long a later season lasts and who meets whom is drawn at random, by the league's
// own public rules: the real seed is never used here.

import { CONFIG } from "../config.js";
import type { LedgerEntry, SeasonRun } from "../league.js";
import { playBracket } from "../playoffs.js";
import { makeRng, type Rng } from "../rng.js";
import { randomRound, type Fixture } from "../schedule.js";
import { buildStandings } from "../standings.js";
import { forecastGame, type RateBook } from "./model.js";

export interface TeamSheet { id: string; lineup: string[]; rotation: string[] }

const PAIR_SIMS = 200; // for each of the five starter pairings

/** Likely scores of every pairing, a fifth of them with each spot of the rotation. */
function pairScores(teams: TeamSheet[], rates: RateBook, seed: string): (home: string, away: string, rng: Rng) => [number, number] {
  const cache = new Map<string, [number, number][]>();
  const byId = new Map(teams.map((t) => [t.id, t]));
  return (home, away, rng) => {
    const key = `${home}>${away}`;
    let list = cache.get(key);
    if (!list) {
      const h = byId.get(home)!, a = byId.get(away)!;
      list = [];
      for (let k = 0; k < 5; k++) {
        const f = forecastGame({ id: away, lineup: a.lineup, starter: a.rotation[k % a.rotation.length]! }, { id: home, lineup: h.lineup, starter: h.rotation[(k * 2) % h.rotation.length]! }, rates, `${seed}|${key}|${k}`, PAIR_SIMS);
        for (let i = 0; i < PAIR_SIMS; i++) list.push([f.home[i]!, f.away[i]!]);
      }
      cache.set(key, list);
    }
    return list[Math.floor(rng() * list.length)]!;
  };
}

export interface FutureInput {
  teams: TeamSheet[];
  rates: RateBook;
  /** The public ledger of stored results. */
  ledger: LedgerEntry[];
  /** The season in progress, or the number of the season about to start. */
  run?: SeasonRun;
  season: number;
  seed: string;
  sims?: number;
}

export function seasonOdds(inp: FutureInput): { champion: Record<string, number>; playoffs: Record<string, number> } {
  const { teams, run, season, sims = 2000 } = inp;
  const ids = teams.map((t) => t.id), rng = makeRng(`${inp.seed}|futures`), score = pairScores(teams, inp.rates, inp.seed);
  const S = CONFIG.schedule, minDays = Math.ceil(S.minGamesLaterSeason / S.gamesPerTeamPerDay);
  const champion: Record<string, number> = {}, playoffs: Record<string, number> = {};
  for (const id of ids) champion[id] = playoffs[id] = 0;
  const have = new Set(inp.ledger.map((e) => `${e.homeId}>${e.awayId}`));
  // Season 1 plays every pairing once: what has no result yet is still to come.
  const left: Fixture[] = season === 1 ? ids.flatMap((homeId) => ids.filter((id) => id !== homeId && !have.has(`${homeId}>${id}`)).map((awayId) => ({ homeId, awayId }))) : [];

  for (let n = 0; n < sims; n++) {
    let seeds: string[];
    if (run?.phase === "playoffs") seeds = run.standings!.slice(0, CONFIG.playoffs.teams).map((r) => r.teamId);
    else {
      const ledger = new Map(inp.ledger.map((e) => [`${e.homeId}>${e.awayId}`, e]));
      let seq = inp.ledger.reduce((m, e) => Math.max(m, e.seq), 0);
      const play = (f: Fixture): void => {
        const [homeScore, awayScore] = score(f.homeId, f.awayId, rng);
        ledger.set(`${f.homeId}>${f.awayId}`, { ...f, homeScore, awayScore, season, day: 0, seq: ++seq });
      };
      if (season === 1) left.forEach(play);
      else {
        let last = run?.lastDay, fails = run?.endRolls.filter((r) => !r.ended).length ?? 0;
        for (let day = (run?.daysDone ?? 0) + 1; last === undefined || day <= last; day++) {
          for (let k = 0; k < S.gamesPerTeamPerDay; k++) randomRound(ids, rng).forEach(play);
          if (last === undefined && day >= minDays) {
            if (rng() < S.endChanceStart + S.endChanceStep * fails) last = day + Math.max(0, S.playoffMatchDaysAfterRoll - 1);
            else fails++;
          }
        }
      }
      const meeting = (a: string, b: string): string | undefined => {
        const x = ledger.get(`${a}>${b}`), y = ledger.get(`${b}>${a}`), m = x && y ? (x.seq > y.seq ? x : y) : x ?? y;
        return !m || m.homeScore === m.awayScore ? undefined : m.homeScore > m.awayScore ? m.homeId : m.awayId;
      };
      seeds = buildStandings(ids, [...ledger.values()], meeting, rng).slice(0, CONFIG.playoffs.teams).map((r) => r.teamId);
    }
    for (const id of seeds) playoffs[id]!++;
    const cup = playBracket(seeds, (q) => { const [homeScore, awayScore] = score(q.homeId, q.awayId, rng); return { homeId: q.homeId, awayId: q.awayId, homeScore, awayScore, startSec: 0, endSec: 0 }; });
    champion[cup.champion]!++;
  }
  for (const id of ids) { champion[id]! /= sims; playoffs[id]! /= sims; }
  return { champion, playoffs };
}
