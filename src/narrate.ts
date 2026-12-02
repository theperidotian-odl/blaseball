import type { GameResult, PlayEvent, Team } from "./types.js";
import { DIRECTION_NAMES, type Orientation } from "./types.js";

const VERB: Record<PlayEvent["outcome"], string> = {
  K: "strikes out",
  BB: "walks",
  "1B": "singles",
  "2B": "doubles",
  "3B": "triples",
  HR: "hits a home run",
  GO: "grounds out",
  FO: "flies out",
  DP: "grounds into a double play",
  FC: "reaches on a fielder's choice",
  SB: "steals a base",
  CS: "is caught stealing",
  EVENT: "",
};

export function playText(ev: PlayEvent, names: Map<string, string>): string {
  const n = (id: string) => names.get(id) ?? id;
  if (ev.outcome === "EVENT") return ev.note ?? "Something happens.";
  if (ev.outcome === "SB" || ev.outcome === "CS") return `${n(ev.runnerId ?? ev.batterId)} ${VERB[ev.outcome]}.`;
  let s = `${n(ev.batterId)} ${VERB[ev.outcome]}${ev.fielderId && (ev.outcome === "GO" || ev.outcome === "FO") ? ` to ${n(ev.fielderId)}` : ""}.`;
  if (ev.scored.length) {
    s += ` ${ev.scored.map(n).join(", ")} score${ev.scored.length === 1 ? "s" : ""}.`;
  }
  return s;
}

export function nameMap(...teams: Team[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const t of teams) for (const p of t.players) m.set(p.id, p.name);
  return m;
}

export function formatPlayByPlay(result: GameResult, away: Team, home: Team): string {
  const names = nameMap(away, home);
  const lines: string[] = [];
  let lastKey = "";
  for (const ev of result.events) {
    const key = `${ev.inning}-${ev.half}`;
    if (key !== lastKey) {
      if (lastKey) lines.push("");
      const bat = ev.half === "top" ? away.name : home.name;
      lines.push(`${ev.half === "top" ? "Top" : "Bottom"} ${ev.inning} (${bat} batting)`);
      lastKey = key;
    }
    lines.push(`  ${playText(ev, names)}  [${ev.outsAfter} out, ${away.name} ${ev.scoreAfter.away} - ${home.name} ${ev.scoreAfter.home}]`);
  }
  return lines.join("\n");
}

export function formatLineScore(result: GameResult, away: Team, home: Team): string {
  const cols = result.innings;
  const pad = (s: string | number, w: number) => String(s).padStart(w);
  const nameW = Math.max(away.name.length, home.name.length, 4);
  const header = `${"".padEnd(nameW)} ${Array.from({ length: cols }, (_, i) => pad(i + 1, 2)).join(" ")} |  R  H`;
  const row = (name: string, runs: number[], r: number, h: number) =>
    `${name.padEnd(nameW)} ${Array.from({ length: cols }, (_, i) => pad(runs[i] === undefined ? "-" : runs[i]!, 2)).join(" ")} | ${pad(r, 2)} ${pad(h, 2)}`;
  return [
    header,
    row(away.name, result.lineScore.away, result.score.away, result.hits.away),
    row(home.name, result.lineScore.home, result.score.home, result.hits.home),
  ].join("\n");
}

export function formatPitching(result: GameResult, away: Team, home: Team): string {
  const names = nameMap(away, home);
  const fmt = (t: Team, lines: GameResult["pitching"]["away"]) =>
    `${t.name} pitchers (batters faced): ` + lines.map((l) => `${names.get(l.id)} ${l.battersFaced}`).join(", ");
  return [fmt(away, result.pitching.away), fmt(home, result.pitching.home)].join("\n");
}

export function formatFactors(result: GameResult): string {
  const f = result.factors;
  const dir = DIRECTION_NAMES[f.parkOrientation as Orientation] ?? f.parkOrientation;
  return `${f.timeOfDay}, ${f.dayOfWeek}, date digit ${f.dateDigit}, zodiac: ${f.zodiac}, home plate faces ${dir}`;
}
