// The status area the job keeps current on the Settings tab (columns E and F, so columns A to C stay the commissioner's).

import { fmtClock } from "../calendar.js";
import { simNow } from "../clock.js";
import type { SheetsApi } from "./api.js";

export interface Status {
  /** When the job ran. */
  at: Date;
  /** The match day simulated most recently ("2026-12-07, season 1 day 3"), or "" if none yet. */
  lastDay: string;
  /** Games of the day in progress that have been revealed, e.g. "12 of 50". */
  progress: string;
  nextDay: string;
  season: string;
  warnings: string[];
  /** For the commissioner's cells B4 and B5: when the last playoffs ended, and how many seasons have started. */
  lastPlayoffs: string;
  seasonsPlayed: number;
}

export const STATUS_RANGE = "Settings!E1:F8";

export function statusRows(s: Status): string[][] {
  const { date, sec } = simNow(s.at.getTime());
  return [
    ["Daily job status", ""],
    ["Last run (Eastern)", `${date} ${fmtClock(sec).replace(/:\d\d$/, "").padStart(5, "0")}`],
    ["Last match day simulated", s.lastDay],
    ["Games revealed today", s.progress],
    ["Next match day", s.nextDay],
    ["Season", s.season],
    ["Warning", s.warnings.join(" | ")],
    ["", ""],
  ];
}

/** Writes the status area, and keeps "Last playoffs ended" (B4) and "Seasons played" (B5) up to date. */
export async function writeStatus(api: SheetsApi, s: Status): Promise<void> {
  await api.setValues(STATUS_RANGE, statusRows(s));
  await api.setValues("Settings!B4:B5", [[s.lastPlayoffs], [s.seasonsPlayed]]);
}
