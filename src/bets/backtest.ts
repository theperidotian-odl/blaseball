// How good are the odds? Replays the season's saved games day by day: each day's games are forecast from the days before only,
// then compared with what happened. Lower loss is better; a coin flip scores 0.6931.
//   npx tsx src/bets/backtest.ts [--sweep]
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { computeElo, expected, gameKey, idsOf } from "../elo.js";
import type { LiveGame } from "../live.js";
import type { PublicData } from "../publicdata.js";
import type { BatLine, PitLine } from "../stats.js";
import { addFacts, factsOf, type GameFacts } from "./lines.js";
import { chance, forecastGame, MODEL, over, rateBook } from "./model.js";

const root = "data/plays";
const state = JSON.parse(readFileSync("data/state.json", "utf8")) as PublicData;
interface Row { date: string; f: GameFacts; line: { away: string[]; home: string[] }; sp: { away: string; home: string } }
const rows: Row[] = [];
for (const date of readdirSync(root).sort()) for (const file of readdirSync(join(root, date))) {
  const m = /^(\d+)-([^-]+)-([^-]+)\.json$/.exec(file)!;
  const g = JSON.parse(readFileSync(join(root, date, file), "utf8")) as LiveGame, ids = idsOf(g, state.directory.players);
  const line = { away: [] as string[], home: [] as string[] }, sp = { away: "", home: "" };
  for (const e of g.e) {
    if (["SB", "CS", "EVENT"].includes(e.r)) continue;
    const s = e.b === 0 ? "away" : "home", id = ids[e.h] ?? `?${e.h}`;
    if (line[s].length < 9) line[s].push(id);
    sp[s === "away" ? "home" : "away"] = ids[e.p] ?? `?${e.p}`;
  }
  rows.push({ date, f: factsOf(gameKey(date, Number(m[1]), m[2]!, m[3]!), g, ids), line, sp });
}
const elo = new Map(computeElo(state.directory.teams.map((t) => t.id), state.league.book.games, []).games.map((g) => [g.key, expected(g.homePre, g.awayPre)]));
const pitchers = new Set(rows.flatMap((r) => [r.sp.away, r.sp.home]));
const ll = (p: number, y: boolean): number => -Math.log(Math.min(0.999, Math.max(0.001, y ? p : 1 - p)));

function run(prior: typeof MODEL, sims: number, from: string, form = prior.form) {
  const bat: Record<string, BatLine> = {}, pit: Record<string, PitLine> = {};
  const s = { n: 0, ml: 0, elo: 0, mix: 0, fav: 0, tot: 0, totReal: 0, var: 0, varReal: 0, hits: 0, hitsBase: 0, hr: 0, hrBase: 0, k: 0, props: 0, kn: 0, pHit: 0, rHit: 0, pHr: 0, rHr: 0, kExp: 0, kReal: 0, crps: 0 };
  const bins = Array.from({ length: 5 }, () => [0, 0, 0]);
  for (const date of [...new Set(rows.map((r) => r.date))]) {
    const day = rows.filter((r) => r.date === date), book = rateBook(bat, pit, pitchers, prior);
    if (date >= from) for (const r of day) {
      const strip = (l: string[], sp: string) => l.filter((id) => id !== sp).slice(0, 8);
      const f = forecastGame({ id: r.f.away, lineup: strip(r.line.away, r.sp.away), starter: r.sp.away }, { id: r.f.home, lineup: strip(r.line.home, r.sp.home), starter: r.sp.home }, book, r.f.key, sims, form);
      const p = chance(f, (a, h) => h > a), y = r.f.homeRuns > r.f.awayRuns, e = elo.get(r.f.key)!;
      s.n++; s.ml += ll(p, y); s.elo += ll(e, y); s.mix += ll((p + e) / 2, y); if ((p > 0.5) === y) s.fav++;
      const fp = Math.max(p, 1 - p), b = bins[Math.min(4, Math.floor((fp - 0.5) * 10))]!; b[0]!++; b[1]! += fp; if ((p > 0.5) === y) b[2]!++;
      let m = 0, q = 0; for (let i = 0; i < sims; i++) { const t = f.away[i]! + f.home[i]!; m += t; q += t * t; }
      m /= sims; const t = r.f.awayRuns + r.f.homeRuns;
      const cdf = new Array(60).fill(0); for (let i = 0; i < sims; i++) cdf[Math.min(59, f.away[i]! + f.home[i]!)]++;
      let c = 0; for (let x = 0; x < 60; x++) { c += cdf[x] / sims; s.crps += (c - (t <= x ? 1 : 0)) ** 2; } s.tot += m; s.totReal += t; s.var += q / sims - m * m; s.varReal += t * t;
      for (const [id, h] of Object.entries(f.hits)) {
        const l = r.f.bat[id]; if (!l) continue;
        const p1 = over(h, 0.5), p2 = over(f.hr[id]!, 0.5);
        s.props++; s.hits += ll(p1, l.h > 0); s.hr += ll(p2, l.hr > 0); s.pHit += p1; s.rHit += l.h > 0 ? 1 : 0; s.pHr += p2; s.rHr += l.hr > 0 ? 1 : 0;
      }
      for (const [id, h] of Object.entries(f.so)) { const l = r.f.pit[id]!; s.kn++; s.k += ll(Math.max(1e-3, h[l.k] ?? 0), true); s.kExp += h.reduce((a, v, i) => a + v * i, 0); s.kReal += l.k; }
    }
    for (const r of day) addFacts(r.f, bat, pit);
  }
  const mean = s.totReal / s.n, h = s.rHit / s.props, r = s.rHr / s.props;
  const ent = (x: number) => -(x * Math.log(x) + (1 - x) * Math.log(1 - x));
  return { games: s.n, totals: s.crps / s.n, moneyline: s.ml / s.n, elo: s.elo / s.n, half: s.mix / s.n, favWins: s.fav / s.n, runs: s.tot / s.n, runsReal: mean, sd: Math.sqrt(s.var / s.n), sdReal: Math.sqrt(s.varReal / s.n - mean * mean),
    hit: s.hits / s.props, hitBase: ent(h), pHit: s.pHit / s.props, rHit: h, hr: s.hr / s.props, hrBase: ent(r), pHr: s.pHr / s.props, rHr: r, k: s.k / s.kn, kExp: s.kExp / s.kn, kReal: s.kReal / s.kn,
    favourites: bins.filter((b) => b[0]).map((b) => `${b[0]} games: said ${(100 * b[1]! / b[0]!).toFixed(0)}%, won ${(100 * b[2]! / b[0]!).toFixed(0)}%`) };
}

const from = "2026-12-09"; // after two match days of numbers
if (process.argv.includes("--sweep")) {
  // one setting at a time, around the ones in use
  const show = (name: string, m: typeof MODEL): void => {
    const r = run(m, 1500, from);
    console.log(`${name}: moneyline ${r.moneyline.toFixed(4)} totals ${r.totals.toFixed(3)} hit ${r.hit.toFixed(4)} hr ${r.hr.toFixed(4)} k ${r.k.toFixed(4)} runs ${r.runs.toFixed(2)}/${r.runsReal.toFixed(2)} sd ${r.sd.toFixed(2)}/${r.sdReal.toFixed(2)}`);
  };
  for (const v of [40, 90, 150]) show(`batterPrior ${v}`, { ...MODEL, batterPrior: v });
  for (const v of [30, 60, 100]) show(`pitcherPrior ${v}`, { ...MODEL, pitcherPrior: v });
  for (const v of [1, 2, 4, 8]) show(`hrPriorTimes ${v}`, { ...MODEL, hrPriorTimes: v });
  for (const v of [0, 0.15, 0.25, 0.35, 0.45]) show(`form ${v}`, { ...MODEL, form: v });
} else console.log(run(MODEL, 4000, from));
