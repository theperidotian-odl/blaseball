// A SheetsApi that lives in memory, for tests: tabs are grids of text. It understands the range forms the job uses:
// "Tab", "Tab!A1:B6", "'Tab name'!C1:C400".

import type { SheetsApi } from "./api.js";

interface Tab { title: string; hidden: boolean; cells: Map<string, string> }

const colNumber = (letters: string): number => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

function parseRange(range: string): { tab: string; r1: number; c1: number; r2: number; c2: number } {
  const bang = range.lastIndexOf("!");
  const rawTab = bang < 0 ? range : range.slice(0, bang);
  const tab = rawTab.replace(/^'(.*)'$/, "$1").replace(/''/g, "'");
  if (bang < 0) return { tab, r1: 1, c1: 1, r2: Infinity, c2: Infinity };
  const m = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(range.slice(bang + 1));
  if (!m) throw new Error(`MemorySheets cannot read the range "${range}"`);
  const c1 = colNumber(m[1]!), r1 = Number(m[2]);
  return { tab, r1, c1, r2: m[4] ? Number(m[4]) : r1, c2: m[3] ? colNumber(m[3]) : c1 };
}

export class MemorySheets implements SheetsApi {
  private readonly data = new Map<string, Tab>();
  /** Every call, for tests that check what was (not) touched. */
  readonly calls: string[] = [];
  /** Make the next calls fail (a test of a Google outage). */
  failWith: Error | undefined;

  constructor(tabs: Record<string, string[][]> = {}) {
    for (const [title, rows] of Object.entries(tabs)) this.put(title, rows);
  }

  private tab(title: string): Tab {
    const t = this.data.get(title);
    if (!t) throw new Error(`Unable to parse range: no tab named "${title}"`);
    return t;
  }

  private put(title: string, rows: string[][], hidden = false): void {
    const cells = new Map<string, string>();
    rows.forEach((row, r) => row.forEach((v, c) => { if (v !== "") cells.set(`${r + 1},${c + 1}`, v); }));
    this.data.set(title, { title, hidden, cells });
  }

  /** Replace a whole tab (as if the commissioner edited it). */
  setTab(title: string, rows: string[][]): void {
    this.put(title, rows, this.data.get(title)?.hidden ?? false);
  }

  isHidden(title: string): boolean | undefined {
    return this.data.get(title)?.hidden;
  }

  /** The tab as rows (for tests). */
  rows(title: string): string[][] {
    return this.readRange({ tab: title, r1: 1, c1: 1, r2: Infinity, c2: Infinity });
  }

  private readRange(r: ReturnType<typeof parseRange>): string[][] {
    const t = this.tab(r.tab);
    let maxR = 0, maxC = 0;
    for (const key of t.cells.keys()) {
      const [row, col] = key.split(",").map(Number) as [number, number];
      if (row >= r.r1 && row <= r.r2 && col >= r.c1 && col <= r.c2) { maxR = Math.max(maxR, row); maxC = Math.max(maxC, col); }
    }
    const out: string[][] = [];
    for (let row = r.r1; row <= maxR; row++) {
      const cells: string[] = [];
      for (let col = r.c1; col <= maxC; col++) cells.push(t.cells.get(`${row},${col}`) ?? "");
      while (cells.length && cells[cells.length - 1] === "") cells.pop();
      out.push(cells);
    }
    return out;
  }

  private check(): void {
    if (this.failWith) throw this.failWith;
  }

  async getValues(range: string): Promise<string[][]> {
    this.check();
    this.calls.push(`get ${range}`);
    return this.readRange(parseRange(range));
  }

  async setValues(range: string, values: (string | number)[][]): Promise<void> {
    this.check();
    this.calls.push(`set ${range}`);
    const r = parseRange(range);
    const t = this.tab(r.tab);
    values.forEach((row, i) => row.forEach((v, j) => {
      const key = `${r.r1 + i},${r.c1 + j}`;
      if (String(v) === "") t.cells.delete(key); else t.cells.set(key, String(v));
    }));
  }

  async appendValues(tab: string, values: (string | number)[][]): Promise<void> {
    const n = this.rows(tab).length;
    await this.setValues(`'${tab}'!A${n + 1}`, values);
  }

  async clearValues(range: string): Promise<void> {
    this.check();
    this.calls.push(`clear ${range}`);
    const r = parseRange(range);
    const t = this.tab(r.tab);
    for (const key of [...t.cells.keys()]) {
      const [row, col] = key.split(",").map(Number) as [number, number];
      if (row >= r.r1 && row <= r.r2 && col >= r.c1 && col <= r.c2) t.cells.delete(key);
    }
  }

  async tabs(): Promise<string[]> {
    this.check();
    return [...this.data.keys()];
  }

  async addTab(title: string, hidden: boolean): Promise<void> {
    this.check();
    this.calls.push(`addTab ${title}`);
    if (this.data.has(title)) throw new Error(`A tab named "${title}" already exists`);
    this.put(title, [], hidden);
  }
}
