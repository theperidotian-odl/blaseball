// Keeps the betting book in three tabs of a Google Sheet, one row per entry. Each tab has one writer, so nobody overwrites
// anybody: tickets are added by whatever takes the bets, results by the daily run, money by the daily run or the commissioner.

import type { SheetsApi } from "../sheet/api.js";
import type { Book, Grant, Ticket, TicketResult } from "./book.js";

const TABS = {
  grants: { tab: "Bet money", header: ["ref", "account", "amount (hundredths)", "time", "note"] },
  tickets: { tab: "Bet tickets", header: ["ticket", "account", "stake (hundredths)", "time", "bets"] },
  results: { tab: "Bet results", header: ["ticket", "outcome", "paid (hundredths)", "time", "each bet"] },
} as const;
type Kind = keyof typeof TABS;

export class BetStore {
  constructor(private readonly api: SheetsApi) {}

  /** Creates the tabs that are missing. */
  async ensure(): Promise<void> {
    const have = await this.api.tabs();
    for (const { tab, header } of Object.values(TABS)) if (!have.includes(tab)) { await this.api.addTab(tab, false); await this.api.setValues(`'${tab}'!A1:E1`, [[...header]]); }
  }

  private async rows(kind: Kind): Promise<string[][]> {
    return (await this.api.getValues(`'${TABS[kind].tab}'`)).slice(1).map((r) => Array.from({ length: 5 }, (_, i) => r[i] ?? ""));
  }

  async load(): Promise<Book> {
    const num = (v: string, what: string): number => { const n = Number(v); if (v.trim() === "" || !Number.isSafeInteger(n)) throw new Error(`Betting sheet: "${v}" is not a whole number (${what})`); return n; };
    const [g, t, r] = await Promise.all([this.rows("grants"), this.rows("tickets"), this.rows("results")]);
    const real = (rows: string[][]): string[][] => rows.filter((x) => x[0] !== "");
    return {
      grants: real(g).map(([ref, account, amount, at, note]): Grant => ({ ref: ref!, account: account!, amount: num(amount!, `money ${ref}`), at: num(at!, `money ${ref}`), ...(note ? { note } : {}) })),
      tickets: real(t).map(([id, account, stake, at, legs]): Ticket => ({ id: id!, account: account!, stake: num(stake!, `ticket ${id}`), at: num(at!, `ticket ${id}`), legs: JSON.parse(legs!) as Ticket["legs"] })),
      results: real(r).map(([ticket, outcome, paid, at, legs]): TicketResult => ({ ticket: ticket!, outcome: outcome as TicketResult["outcome"], paid: num(paid!, `result ${ticket}`), at: num(at!, `result ${ticket}`), legs: JSON.parse(legs!) as TicketResult["legs"] })),
    };
  }

  /** Everything is written as text, so the sheet can't restyle a number into something that reads back differently. */
  private async add(kind: Kind, rows: (string | number)[][]): Promise<void> {
    if (rows.length) await this.api.appendValues(TABS[kind].tab, rows.map((r) => r.map(String)));
  }
  addGrants(list: Grant[]): Promise<void> { return this.add("grants", list.map((g) => [g.ref, g.account, g.amount, g.at, g.note ?? ""])); }
  addTickets(list: Ticket[]): Promise<void> { return this.add("tickets", list.map((t) => [t.id, t.account, t.stake, t.at, JSON.stringify(t.legs)])); }
  addResults(list: TicketResult[]): Promise<void> { return this.add("results", list.map((r) => [r.ticket, r.outcome, r.paid, r.at, JSON.stringify(r.legs)])); }
}
