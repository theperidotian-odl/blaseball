// Shows the arithmetic behind each threshold in thresholds.ts, term by term, for the trace output.
// Mirrors the formulas there exactly; a test checks every `value` against the real function.
// "*" after an attribute means it is already multiplied by (1 + 0.2 x the player's vibes).

import { CONFIG } from "./config.js";
import type { Matchup } from "./thresholds.js";

export interface Explained {
  value: number;
  lines: string[];
}

const f = (n: number) => (Number.isNaN(n) ? "NaN" : n.toFixed(3));
const v = (value: number, vibe: number) => value * (1 + 0.2 * vibe);
const mid = (x: number) => x - 0.5;

interface Term { label: string; coef: number; x: number }
const total = (base: number, terms: Term[]) => base + terms.reduce((a, t) => a + t.coef * t.x, 0);
const expr = (base: number, terms: Term[]) =>
  f(base) + terms.map((t) => ` ${t.coef < 0 ? "-" : "+"} ${f(Math.abs(t.coef))}*${t.label}[${f(t.x)}]`).join("");

function contactParkSum(p: Matchup["park"]): number {
  return (mid(p.fortification) + 3 * mid(p.viscosity) - 6 * mid(p.forwardness)) / 10;
}

export function explainStrike(m: Matchup, flinching = false): Explained {
  const c = CONFIG.strike;
  const ruth = v(m.pitcher.ruthlessness, m.pitcherVibes);
  const base = c.constant + (flinching ? 0.2 : 0);
  const terms: Term[] = [
    { label: "pitcher ruthlessness*", coef: c.ruthlessness, x: ruth },
    { label: "park forwardness", coef: c.forwardness, x: m.park.forwardness },
    { label: "batter musclitude", coef: c.musclitude, x: m.batter.musclitude },
  ];
  const raw = total(base, terms);
  const value = Math.min(raw, c.cap);
  return { value, lines: [`${expr(base, terms)} = ${f(raw)}${raw > c.cap ? `, capped at ${f(c.cap)}` : ""}`] };
}

export function explainSwingOnStrike(m: Matchup): Explained {
  const b = m.batter;
  const div = v(b.divinity, m.batterVibes);
  const musc = v(b.musclitude, m.batterVibes);
  const thwack = v(b.thwackability, m.batterVibes);
  const invpath = (1 - b.patheticism) * (1 + 0.2 * m.batterVibes);
  const ruth = v(m.pitcher.ruthlessness, m.pitcherVibes);
  const combined = (div + musc + invpath + thwack) / 4;
  const terms: Term[] = [
    { label: "batter combined", coef: 0.35, x: combined },
    { label: "pitcher ruthlessness*", coef: -0.4, x: ruth },
    { label: "park viscosity-0.5", coef: 0.2, x: mid(m.park.viscosity) },
  ];
  return {
    value: total(0.7, terms),
    lines: [
      `batter combined = (divinity* ${f(div)} + musclitude* ${f(musc)} + (1-patheticism)* ${f(invpath)} + thwackability* ${f(thwack)}) / 4 = ${f(combined)}`,
      `${expr(0.7, terms)} = ${f(total(0.7, terms))}`,
    ],
  };
}

export function explainSwingOnBall(m: Matchup): Explained {
  const moxie = v(m.batter.moxie, m.batterVibes);
  const path = m.batter.patheticism;
  const ruth = v(m.pitcher.ruthlessness, m.pitcherVibes);
  const combined = (12 * ruth - 5 * moxie + 5 * path + 4 * m.park.viscosity) / 20;
  const head = `combined = (12*ruthlessness* ${f(ruth)} - 5*moxie* ${f(moxie)} + 5*patheticism ${f(path)} + 4*park viscosity ${f(m.park.viscosity)}) / 20 = ${f(combined)}`;
  if (combined < 0) return { value: NaN, lines: [head, "negative, so this swing check can never pass (NaN)"] };
  const pw = combined ** 1.5;
  const value = Math.max(Math.min(pw, 0.95), 0.1);
  return { value, lines: [head, `combined^1.5 = ${f(pw)}, kept between 0.100 and 0.950 = ${f(value)}`] };
}

export function explainContactOnStrike(m: Matchup): Explained {
  const b = m.batter;
  const combined = ((b.divinity + b.musclitude + b.thwackability - b.patheticism) / 2) * (1 + 0.2 * m.batterVibes);
  const head = `combined = ((divinity ${f(b.divinity)} + musclitude ${f(b.musclitude)} + thwackability ${f(b.thwackability)} - patheticism ${f(b.patheticism)}) / 2) x vibes ${f(1 + 0.2 * m.batterVibes)} = ${f(combined)}`;
  if (combined < 0) return { value: NaN, lines: [head, "negative, so contact can never pass (NaN)"] };
  const ruth = v(m.pitcher.ruthlessness, m.pitcherVibes);
  const c = CONFIG.contactOnStrike;
  const ps = contactParkSum(m.park);
  const terms: Term[] = [
    { label: "pitcher ruthlessness*", coef: -0.08, x: ruth },
    { label: "park sum", coef: 0.16, x: ps },
    { label: "combined^1.2", coef: c.batting, x: combined ** 1.2 },
  ];
  const raw = total(c.constant, terms);
  return { value: Math.min(c.cap, raw), lines: [head, `${expr(c.constant, terms)} = ${f(raw)}${raw > c.cap ? `, capped at ${f(c.cap)}` : ""}`] };
}

export function explainContactOnBall(m: Matchup): Explained {
  const invpath = Math.max((1 - m.batter.patheticism) * (1 + 0.2 * m.batterVibes), 0);
  const ruth = v(m.pitcher.ruthlessness, m.pitcherVibes);
  const c = CONFIG.contactOnBall;
  const terms: Term[] = [
    { label: "pitcher ruthlessness*", coef: -0.1, x: ruth },
    { label: "(1-patheticism)*^1.5", coef: c.patheticism, x: invpath ** 1.5 },
    { label: "park sum", coef: 0.14, x: contactParkSum(m.park) },
  ];
  const raw = total(c.constant, terms);
  return { value: Math.min(c.cap, raw), lines: [`${expr(c.constant, terms)} = ${f(raw)}${raw > c.cap ? `, capped at ${f(c.cap)}` : ""}`] };
}

export function explainFoul(m: Matchup): Explained {
  const b = m.batter;
  const sum = (v(b.musclitude, m.batterVibes) + v(b.thwackability, m.batterVibes) + v(b.divinity, m.batterVibes)) / 3;
  const batterHype = m.topOfInning ? 0 : m.park.hype;
  const pitcherHype = m.topOfInning ? m.park.hype : 0;
  const hypediff = (batterHype - pitcherHype) * (1 + 0.2 * m.batterVibes);
  const terms: Term[] = [
    { label: "park forwardness", coef: 0.1, x: m.park.forwardness },
    { label: "park obtuseness", coef: -0.1, x: m.park.obtuseness },
    { label: "batter avg(musc*,thwack*,div*)", coef: 0.1, x: sum },
    { label: "hype difference", coef: 0.02, x: hypediff },
  ];
  return { value: total(0.25, terms), lines: [`${expr(0.25, terms)} = ${f(total(0.25, terms))}`] };
}

export function explainHit(m: Matchup): Explained {
  const p = m.park;
  const thwack = v(m.batter.thwackability, m.batterVibes);
  const unthwack = v(m.pitcher.unthwackability, m.pitcherVibes);
  const omni = v(m.fielder.omniscience, m.fielderVibes);
  const bp =
    (55 * mid(p.grandiosity) + 51 * mid(p.forwardness) + 40 * mid(p.obtuseness) - 17 * mid(p.viscosity) - 17 * mid(p.ominousness) - 10 * mid(p.inconvenience)) / 100;
  const terms: Term[] = [
    { label: "batter thwackability*", coef: 0.1, x: thwack },
    { label: "pitcher unthwackability*", coef: -0.08, x: unthwack },
    { label: "fielder omniscience*", coef: -0.064, x: omni },
    { label: "park sum", coef: 0.02, x: bp },
  ];
  return { value: total(CONFIG.out.constant, terms), lines: [`${expr(CONFIG.out.constant, terms)} = ${f(total(CONFIG.out.constant, terms))}`] };
}

export function explainHomeRun(m: Matchup): Explained {
  const p = m.park;
  const div = v(m.batter.divinity, m.batterVibes);
  const opw = v(m.pitcher.overpowerment, m.pitcherVibes);
  const supp = v(m.pitcher.suppression, m.pitcherVibes);
  const parkSum =
    0.4 * mid(p.grandiosity) + 0.2 * mid(p.fortification) + 0.08 * mid(p.viscosity) + 0.08 * mid(p.ominousness) - 0.24 * mid(p.forwardness);
  const terms: Term[] = [
    { label: "batter divinity*", coef: 0.16, x: div },
    { label: "pitcher (10*overpowerment*+suppression*)/11", coef: -0.08, x: (10 * opw + supp) / 11 },
    { label: "park sum", coef: -0.18, x: parkSum },
  ];
  return { value: total(0.12, terms), lines: [`${expr(0.12, terms)} = ${f(total(0.12, terms))}`] };
}

export function explainFly(m: Matchup): Explained {
  const hype = m.park.hype * (m.topOfInning ? 1 : -1);
  const buoy = m.batter.buoyancy;
  const supp = m.batter.suppression;
  const terms: Term[] = [
    { label: "batter buoyancy+0.2*hype", coef: 0.3, x: buoy + 0.2 * hype },
    { label: "batter suppression+0.2*hype", coef: -0.16, x: supp + 0.2 * hype },
    { label: "park ominousness-0.5", coef: -0.1, x: mid(m.park.ominousness) },
  ];
  const raw = total(0.18, terms);
  return { value: Math.max(raw, 0.01), lines: [`${expr(0.18, terms)} = ${f(raw)}${raw < 0.01 ? ", floored at 0.010" : ""}`] };
}

export function explainDouble(m: Matchup): Explained {
  const p = m.park;
  const musc = v(m.batter.musclitude, m.batterVibes);
  const opw = v(m.pitcher.overpowerment, m.pitcherVibes);
  const chase = v(m.fielder.chasiness, m.fielderVibes);
  const parkSum = 0.027 * mid(p.forwardness) - 0.015 * mid(p.elongation) - 0.01 * mid(p.ominousness) - 0.008 * mid(p.viscosity);
  const terms: Term[] = [
    { label: "batter musclitude*", coef: 0.2, x: musc },
    { label: "pitcher overpowerment*", coef: -0.04, x: opw },
    { label: "fielder chasiness*", coef: -0.08, x: chase },
    { label: "park sum", coef: 1, x: parkSum },
  ];
  return { value: total(CONFIG.double.constant, terms), lines: [`${expr(CONFIG.double.constant, terms)} = ${f(total(CONFIG.double.constant, terms))}`] };
}

export function explainTriple(m: Matchup): Explained {
  const p = m.park;
  const hype = p.hype * (m.topOfInning ? 1 : -1);
  const gf = (m.batter.groundFriction - 0.2 * hype) * (1 + 0.2 * m.batterVibes);
  const opw = (m.pitcher.overpowerment + 0.2 * hype) * (1 + 0.2 * m.pitcherVibes);
  const chase = (m.fielder.chasiness + 0.2 * hype) * (1 + 0.2 * m.fielderVibes);
  const parkSum =
    (3 * mid(p.forwardness) + 5 * mid(p.grandiosity) + 5 * mid(p.obtuseness) - mid(p.viscosity) - mid(p.ominousness)) / 15;
  const terms: Term[] = [
    { label: "batter groundFriction*", coef: 0.2, x: gf },
    { label: "pitcher overpowerment*", coef: -0.04, x: opw },
    { label: "fielder chasiness*", coef: -0.05, x: chase },
    { label: "park sum", coef: 0.1, x: parkSum },
  ];
  return { value: total(CONFIG.triple.constant, terms), lines: [`${expr(CONFIG.triple.constant, terms)} = ${f(total(CONFIG.triple.constant, terms))}`] };
}
