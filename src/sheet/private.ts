// The private side of the Command Center: a hidden tab that keeps what must never reach the public repository.
//
//   - the league's seed (so nobody can work out future results from the public code), and
//   - the match day that has been simulated but not fully revealed yet (the day buffer).
//
// Layout of the hidden "Sim private" tab:  A1 "seed", B1 the seed.  Two columns, C and D, each hold one saved match
// day: row 1 is its label ("key|number of cells"), rows 2 down are the day's text in cell-sized pieces. Days alternate
// between the two columns, so the day before the current one is still there if a run has to be repeated.
// The label is written last: a day that was cut off half way through saving has no label and is ignored.

import { chunkText } from "../daybuffer.js";
import type { SheetsApi } from "./api.js";

export const PRIVATE_TAB = "Sim private";
const MAX_ROWS = 400;

/** What identifies a match day in the private tab. */
export const dayKey = (d: { season: number; day: number; date: string; kind: string }): string => `s${d.season}|d${d.day}|${d.date}|${d.kind}`;

export class PrivateStore {
  constructor(private readonly api: SheetsApi) {}

  /** Creates the hidden tab if it is missing. */
  async ensure(): Promise<void> {
    if (!(await this.api.tabs()).includes(PRIVATE_TAB)) await this.api.addTab(PRIVATE_TAB, true);
  }

  private q = `'${PRIVATE_TAB}'`;

  async loadSeed(): Promise<string | undefined> {
    const rows = await this.api.getValues(`${this.q}!A1:B1`);
    const seed = rows[0]?.[0] === "seed" ? rows[0][1] : undefined;
    return seed ? seed : undefined;
  }

  async saveSeed(seed: string): Promise<void> {
    await this.api.setValues(`${this.q}!A1:B1`, [["seed", seed]]);
  }

  private column(day: number): "C" | "D" {
    return day % 2 === 0 ? "C" : "D";
  }

  /** Keeps the day's text under its key (replacing the day saved two days ago, never the one before). */
  async saveDay(key: string, day: number, text: string): Promise<void> {
    const col = this.column(day);
    const cells = chunkText(text);
    if (cells.length + 1 > MAX_ROWS) throw new Error(`The match day is too big to keep in the sheet (${cells.length} cells)`);
    await this.api.clearValues(`${this.q}!${col}1:${col}${MAX_ROWS}`);
    await this.api.setValues(`${this.q}!${col}2:${col}${cells.length + 1}`, cells.map((c) => [c]));
    await this.api.setValues(`${this.q}!${col}1`, [[`${key}|${cells.length}`]]);
  }

  /** The text saved under `key`, or undefined if that day is not saved (or was cut off). */
  async loadDay(key: string): Promise<string | undefined> {
    for (const col of ["C", "D"]) {
      const head = (await this.api.getValues(`${this.q}!${col}1`))[0]?.[0];
      if (!head || !head.startsWith(`${key}|`)) continue;
      const n = Number(head.slice(key.length + 1));
      if (!Number.isInteger(n) || n < 1) continue;
      const rows = await this.api.getValues(`${this.q}!${col}2:${col}${n + 1}`);
      if (rows.length !== n || rows.some((r) => r[0] === undefined || r[0] === "")) continue;
      return rows.map((r) => r[0]).join("");
    }
    return undefined;
  }
}
