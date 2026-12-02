// Packing a simulated match day (a DayBuffer) into text and back, so it can be kept in a private place between runs.
// A day is a few hundred kilobytes of JSON (every plate appearance of every game), so it is compressed and cut into
// pieces that each fit in one spreadsheet cell.

import { gunzipSync, gzipSync } from "node:zlib";
import type { DayBuffer, GameRecord } from "./league.js";
import type { Bracket, Series } from "./playoffs.js";

/** Google Sheets allows 50,000 characters in a cell; stay well under. */
export const CHUNK_CHARS = 40_000;

type SlimSeries = Omit<Series<GameRecord>, "games"> & { games: string[] };
type SlimBracket = Omit<Bracket<GameRecord>, "rounds"> & { rounds: { name: string; series: SlimSeries[] }[] };

interface Packed extends Omit<DayBuffer, "bracket"> {
  bracket?: SlimBracket;
}

/** The bracket holds the same game records as `games`; keep only their keys there. */
function slim(b: Bracket<GameRecord>): SlimBracket {
  return { ...b, rounds: b.rounds.map((r) => ({ ...r, series: r.series.map((s) => ({ ...s, games: s.games.map((g) => g.key) })) })) };
}

function fatten(b: SlimBracket, byKey: Map<string, GameRecord>): Bracket<GameRecord> {
  const get = (k: string): GameRecord => {
    const g = byKey.get(k);
    if (!g) throw new Error(`The saved match day is damaged: no game "${k}"`);
    return g;
  };
  return { ...b, rounds: b.rounds.map((r) => ({ ...r, series: r.series.map((s) => ({ ...s, games: s.games.map(get) })) })) };
}

/** The day as one text: JSON, gzip, base64. */
export function packDayBuffer(buf: DayBuffer): string {
  const { bracket, ...rest } = buf;
  const packed: Packed = { ...rest, ...(bracket ? { bracket: slim(bracket) } : {}) };
  return gzipSync(JSON.stringify(packed)).toString("base64");
}

export function unpackDayBuffer(text: string): DayBuffer {
  const packed = JSON.parse(gunzipSync(Buffer.from(text, "base64")).toString("utf8")) as Packed;
  if (packed.version !== 1) throw new Error(`Unknown match day file version ${String(packed.version)}`);
  const { bracket, ...rest } = packed;
  const byKey = new Map(packed.games.map((g) => [g.key, g]));
  return { ...rest, ...(bracket ? { bracket: fatten(bracket, byKey) } : {}) };
}

/** Cuts a long text into cell-sized pieces. */
export function chunkText(text: string, size = CHUNK_CHARS): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out.length ? out : [""];
}
