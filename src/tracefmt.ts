// Text formatting for the calculation trace (engine.ts calls these; nothing here affects the game).

import { CONFIG } from "./config.js";
import type { StatBreakdown } from "./modifiers.js";
import { INVERSE_STATS } from "./modifiers.js";
import type { GameFactors, GameSchedule, Player, Team } from "./types.js";
import { STAT_NAMES } from "./types.js";

const S = CONFIG.statScale;
const pts = (n: number) => (n * S).toFixed(1).padStart(6);
const f3 = (n: number) => n.toFixed(3);

export function fmtFactorHeader(
  away: Team, home: Team, schedule: GameSchedule, factors: GameFactors, day: number,
  starter: { away: string; home: string },
): string {
  return [
    "=".repeat(78),
    `${away.name} at ${home.name} (${home.park.name}) - ${schedule.date}, first pitch hour ${schedule.hour} Eastern, vibes day ${day}`,
    `Factors today: time of day = ${factors.timeOfDay}; weekday = ${factors.dayOfWeek}; date digit = ${factors.dateDigit}; zodiac = ${factors.zodiac}; park orientation = ${factors.parkOrientation}; location = home or away by side`,
    `Starting pitchers: ${away.name} ${starter.away}, ${home.name} ${starter.home}`,
    "",
    "HOW TO READ THIS",
    `  Attributes are shown on the 0-${S} entry scale; the math below runs on the same numbers divided by ${S} (so 55 is 0.550).`,
    "  Multiplier = 1 + 0.1 x (boons matching today - banes matching today); a night pick counts 3 and a dawn pick 1.5. Effective attribute = base x multiplier",
    "  (base / multiplier for patheticism, tragicness, buoyancy), plus jersey points, then kept between " + `${CONFIG.statMin * S} and ${CONFIG.statMax * S}.`,
    "  A '*' after an attribute in a formula means it is multiplied by (1 + 0.2 x that player's vibes).",
    "  Every yes/no check is: draw a random number from 0 to 1; YES if it is below the threshold.",
    "  Lines tagged [invented] use the baserunning formulas in baserunning.ts, which are invented, not Blaseball's.",
    "=".repeat(78),
  ].join("\n");
}

/** Printed the first time a player takes part in a calculation. */
export function fmtProfile(p: Player, b: StatBreakdown, vibe: number, day: number, role: string, anyJersey: boolean): string {
  const lines: string[] = [];
  lines.push(`    ---- ${p.name} (${role}) ----`);
  const hits = (names: string[], picks: Player["boons"]) => (names.length ? names.map((n) => `${n} (${picks[n as keyof typeof picks]})`).join(", ") : "none");
  lines.push(
    `    boons matching today: ${hits(b.boonsHit, p.boons)}; banes matching today: ${hits(b.banesHit, p.banes)}  =>  multiplier 1 + 0.1 x (${b.boonCount} - ${b.baneCount}) = ${f3(b.combined)}`,
  );
  const freq = 6 + Math.round(10 * p.stats.buoyancy);
  const phase = Math.sin(Math.PI * ((2 / freq) * day + 0.5));
  lines.push(
    `    vibes: frequency 6 + round(10 x buoyancy ${f3(p.stats.buoyancy)}) = ${freq}; phase = sin(pi x (2/${freq} x day ${day} + 0.5)) = ${f3(phase)}; ` +
      `vibes = 0.5 x ((phase-1) x pressurization* ${f3(b.effective.pressurization)} + (phase+1) x cinnamon* ${f3(b.effective.cinnamon)}) = ${f3(vibe)}`,
  );
  lines.push(`    attribute            base   x/÷mult  ${anyJersey ? "jersey " : ""}effective`);
  for (const stat of STAT_NAMES) {
    const inv = INVERSE_STATS.includes(stat);
    const scaled = inv ? p.stats[stat] / b.combined : p.stats[stat] * b.combined;
    lines.push(
      `    ${stat.padEnd(18)} ${pts(p.stats[stat])} ${pts(scaled)}${inv ? "÷" : " "} ${anyJersey ? pts(b.jersey[stat]) + " " : ""}${pts(b.effective[stat])}`,
    );
  }
  return lines.join("\n");
}
