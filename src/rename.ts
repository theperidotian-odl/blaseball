// Renamed team codes. The league's saved data uses each team's code as its key, so a rename has to reach everything saved
// under the old code: the public state (data/state.json), the Discord queue (data/announce.json), the saved play-by-play
// (data/plays) and a match day already simulated and kept in the Command Center's hidden tab. The job applies this map every
// time it loads one of those, so the switch happens on its next run and stays correct for anything saved before it.
//
// 2026-12-07: the Miami Mutineers became the Florida Mutineers, code FLA (the commissioner's decision, made mid-match-day).

import { existsSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { join } from "node:path";
import type { Book, TeamLine } from "./stats.js";

export const TEAM_RENAMES: Record<string, string> = { MIA: "FLA" };
export const NAME_RENAMES: Record<string, string> = { "Miami Mutineers": "Florida Mutineers" };
// 2026-12-07: the "noon" time-of-day block became "midday" (the commissioner's decision). The same token rule moves it.
export const VALUE_RENAMES: Record<string, string> = { noon: "midday", Noon: "Midday" };
const TOKENS: Record<string, string> = { ...TEAM_RENAMES, ...VALUE_RENAMES };

const OLD = Object.keys(TOKENS);
// An old code as a whole token: on its own, or between "|", ">" or "-" (keys such as "s1|d0|slot3|MIA>PHI" or "2026|Regular|MIA|All|All").
const TOKEN = OLD.length ? new RegExp(`(^|[|>-])(${OLD.join("|")})(?=$|[|>-])`, "g") : /$^/;

export function renameText(s: string): string {
  if (NAME_RENAMES[s] !== undefined) return NAME_RENAMES[s]!;
  return s.replace(TOKEN, (_, pre: string, code: string) => pre + TOKENS[code]!);
}

/** A copy of `x` with every old code (in values and in object keys) and every old team name replaced. */
export function renameDeep<T>(x: T): T {
  if (typeof x === "string") return renameText(x) as T;
  if (Array.isArray(x)) return x.map((v) => renameDeep(v)) as T;
  if (x && typeof x === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x as Record<string, unknown>)) out[renameText(k)] = renameDeep(v);
    return out as T;
  }
  return x;
}

/** True when `x` still holds an old code or name somewhere. */
export function needsRename(x: unknown): boolean {
  return JSON.stringify(x) !== JSON.stringify(renameDeep(x));
}

/**
 * The head-to-head lines are keyed "phase|A|B" with A before B in sort order, and the line's w/rs belong to A. A renamed code
 * can change which of the two comes first, so those lines are put back in order (the two sides swapped).
 */
export function reorderHeadToHead(book: Book): Book {
  const out: Record<string, TeamLine> = {};
  for (const [k, l] of Object.entries(book.teamH2H)) {
    const [phase, a, b] = k.split("|") as [string, string, string];
    if (a <= b) { out[k] = l; continue; }
    out[`${phase}|${b}|${a}`] = { ...l, w: l.l, l: l.w, rs: l.ra, ra: l.rs };
  }
  return { ...book, teamH2H: out };
}

/** Renames saved play-by-play files (<date>/<start>-<away>-<home>.json) that carry an old code. Returns how many were renamed. */
export function renamePlayFiles(dir: string): number {
  if (!existsSync(dir)) return 0;
  let n = 0;
  for (const day of readdirSync(dir)) {
    const d = join(dir, day);
    if (!statSync(d).isDirectory()) continue;
    for (const f of readdirSync(d)) {
      const to = renameText(f.replace(/\.json$/, "")) + ".json";
      if (to === f) continue;
      const text = readFileSync(join(d, f), "utf8");
      if (existsSync(join(d, to))) unlinkSync(join(d, f));
      else { writeFileSync(join(d, f), JSON.stringify(renameDeep(JSON.parse(text)))); renameSync(join(d, f), join(d, to)); }
      n++;
    }
  }
  return n;
}

/** A saved match day as kept in the hidden tab (gzip + base64 of its JSON), with old codes and names replaced. Unchanged text when there is nothing to rename. */
export function renamePackedDay(text: string): string {
  const json = JSON.parse(gunzipSync(Buffer.from(text, "base64")).toString("utf8")) as unknown;
  if (!needsRename(json)) return text;
  return gzipSync(JSON.stringify(renameDeep(json))).toString("base64");
}
