import { stealAttemptChance, stealSuccessChance, extraBaseChance, tagUpChance, groundAdvanceChance, doublePlayChance, fieldersChoiceChance, type Fielders, type Runner } from "./baserunning.js";
import { CONFIG } from "./config.js";
import { deriveFactors } from "./factors.js";
import { parkEffects } from "./ballpark.js";
import { effectiveStats, validateJerseys, validatePlayer } from "./modifiers.js";
import { makeRng, type Rng } from "./rng.js";
import { INVERSE_STATS } from "./modifiers.js";
import * as X from "./explain.js";
import type { Explained } from "./explain.js";
import { fmtProfile, fmtFactorHeader } from "./tracefmt.js";
import type { ModContext, ModHooks, ModRegistry, Role, RollName } from "./mods.js";
import {
  NEUTRAL_PARK,
  contactOnBallThreshold,
  contactOnStrikeThreshold,
  doubleThreshold,
  flyThreshold,
  foulThreshold,
  hitThreshold,
  homeRunThreshold,
  strikeThreshold,
  swingOnBallThreshold,
  swingOnStrikeThreshold,
  tripleThreshold,
  vibes,
  type Matchup,
} from "./thresholds.js";
import { STAT_NAMES, type Player } from "./types.js";
import type {
  GameResult,
  GameSchedule,
  GameSetup,
  PAOutcome,
  ParkStats,
  PlayEvent,
  Stats,
  Team,
} from "./types.js";

type Bases = [string | null, string | null, string | null]; // [1st, 2nd, 3rd]

// ---- Setup & validation -----------------------------------------------------

export function validateTeam(team: Team): void {
  const problems: string[] = [];
  const ids = new Set(team.players.map((p) => p.id));
  if (ids.size !== team.players.length) problems.push(`${team.name}: duplicate player ids`);
  if (team.lineup.length !== 8) problems.push(`${team.name}: lineup must have 8 position players (the pitcher bats 9th)`);
  if (team.rotation.length < 1) problems.push(`${team.name}: needs at least one starting pitcher`);
  const groups: [string, string[]][] = [["lineup", team.lineup], ["rotation", team.rotation], ["bullpen", team.bullpen]];
  const seen = new Set<string>();
  for (const [label, list] of groups) {
    for (const id of list) {
      if (!ids.has(id)) problems.push(`${team.name}: ${label} id "${id}" not on roster`);
      if (seen.has(id)) problems.push(`${team.name}: "${id}" appears more than once across lineup/rotation/bullpen`);
      seen.add(id);
    }
  }
  if (team.positions) {
    const used = Object.values(team.positions);
    if (new Set(used).size !== used.length) problems.push(`${team.name}: two players share a fielding position`);
    for (const id of Object.keys(team.positions)) if (!team.lineup.includes(id)) problems.push(`${team.name}: position given to "${id}" who is not in the lineup`);
  }
  for (const p of team.players) problems.push(...validatePlayer(p));
  problems.push(...validateJerseys(team));
  if (problems.length) throw new Error(problems.join("\n"));
}

// ---- Baserunning (invented formulas in baserunning.ts; Blaseball's rolls were never solved) -----

interface PlayOutcome {
  outcome: PAOutcome;
  bases: Bases;
  scored: string[];
  outsMade: number;
}

/** What the baserunning rolls need: each runner's chances, from baserunning.ts, for the game being played. */
interface RunModel {
  extra(id: string, hit: "1B" | "2B", from: 1 | 2 | 3): number;
  tagUp(id: string, from: 1 | 2 | 3): number;
  ground(id: string, from: 2 | 3): number;
  doublePlay(batterId: string, fielderId: string): number;
  fieldersChoice(leadRunnerId: string): number;
}

/** One yes/no roll: true if a fresh random number is below the threshold. The label is for the trace. */
type Roller = (label: string, threshold: number) => boolean;

/** Move runners after a batted ball in play. Hits move everyone by the hit's length, then may take an extra base. */
function advanceOnHit(n: 1 | 2 | 3 | 4, batterId: string, bases: Bases, roll: Roller, m: RunModel): PlayOutcome {
  const outcome: PAOutcome = (["1B", "2B", "3B", "HR"] as const)[n - 1]!;
  const scored: string[] = [];
  const nb: Bases = [null, null, null];
  const origin = new Map<string, 1 | 2 | 3>();
  bases.forEach((r, i) => {
    if (!r) return;
    origin.set(r, (i + 1) as 1 | 2 | 3);
    const pos = i + n;
    if (pos >= 3) scored.push(r);
    else nb[pos] = r;
  });
  if (n === 4) {
    scored.push(batterId);
    return { outcome, bases: nb, scored, outsMade: 0 };
  }
  nb[n - 1] = batterId;
  if (n <= 2) {
    // Each runner (last base first, never the batter) with an open base ahead may take one more.
    for (let pos = 2; pos >= 0; pos--) {
      const r = nb[pos];
      if (!r || r === batterId) continue;
      if (pos === 2) {
        if (roll(`runner from base ${origin.get(r)} takes an extra base home`, m.extra(r, n === 1 ? "1B" : "2B", origin.get(r)!))) { scored.push(r); nb[pos] = null; }
      } else if (nb[pos + 1] === null && roll(`runner from base ${origin.get(r)} takes an extra base`, m.extra(r, "1B", origin.get(r)!))) {
        nb[pos + 1] = r;
        nb[pos] = null;
      }
    }
  }
  return { outcome, bases: nb, scored, outsMade: 0 };
}

function advanceOnWalk(batterId: string, bases: Bases): PlayOutcome {
  const [b1, b2, b3] = bases;
  const scored: string[] = [];
  const n: Bases = [null, null, null];
  if (b1 && b2 && b3) scored.push(b3);
  n[2] = b1 && b2 ? b2 : b3;
  n[1] = b1 ? b1 : b2;
  n[0] = batterId;
  return { outcome: "BB", bases: n, scored, outsMade: 0 };
}

function advanceOnFlyOut(bases: Bases, outsBefore: number, roll: Roller, m: RunModel): PlayOutcome {
  const scored: string[] = [];
  const nb: Bases = [...bases];
  if (outsBefore + 1 < CONFIG.outsPerHalf) {
    for (let pos = 2; pos >= 0; pos--) {
      const r = nb[pos];
      if (!r) continue;
      if (pos < 2 && nb[pos + 1] !== null) continue;
      if (roll(`runner on base ${pos + 1} tags up`, m.tagUp(r, (pos + 1) as 1 | 2 | 3))) {
        if (pos === 2) scored.push(r);
        else nb[pos + 1] = r;
        nb[pos] = null;
      } else break;
    }
  }
  return { outcome: "FO", bases: nb, scored, outsMade: 1 };
}

/** Forced runners always move; the rest move with the placeholder chance. Nobody moves if the inning just ended. */
function groundAdvance(before: Bases, remaining: Bases, outsAfter: number, roll: Roller, m: RunModel): { bases: Bases; scored: string[] } {
  const scored: string[] = [];
  const nb: Bases = [...remaining];
  if (outsAfter >= CONFIG.outsPerHalf) return { bases: nb, scored };
  let forcedUntil = 0;
  while (forcedUntil < 3 && before[forcedUntil]) forcedUntil++;
  for (let pos = 2; pos >= 0; pos--) {
    const r = nb[pos];
    if (!r) continue;
    const forced = pos < forcedUntil;
    if (!forced && !roll(`unforced runner on base ${pos + 1} advances`, m.ground(r, (pos + 1) as 2 | 3))) continue;
    if (pos === 2) { scored.push(r); nb[pos] = null; }
    else if (nb[pos + 1] === null) { nb[pos + 1] = r; nb[pos] = null; }
  }
  return { bases: nb, scored };
}

function advanceOnGroundOut(batterId: string, bases: Bases, outsBefore: number, fielderId: string, roll: Roller, m: RunModel): PlayOutcome {
  const runnerOnFirst = bases[0];
  if (runnerOnFirst && outsBefore < CONFIG.outsPerHalf - 1) {
    if (roll("double play", m.doublePlay(batterId, fielderId))) {
      const rem: Bases = [null, bases[1], bases[2]];
      const g = groundAdvance(bases, rem, outsBefore + 2, roll, m);
      return { outcome: "DP", bases: g.bases, scored: g.scored, outsMade: 2 };
    }
    if (roll("fielder's choice", m.fieldersChoice(runnerOnFirst))) {
      const rem: Bases = [null, bases[1], bases[2]];
      const g = groundAdvance(bases, rem, outsBefore + 1, roll, m);
      const nb: Bases = [...g.bases];
      nb[0] = batterId;
      return { outcome: "FC", bases: nb, scored: g.scored, outsMade: 1 };
    }
  }
  const g = groundAdvance(bases, bases, outsBefore + 1, roll, m);
  return { outcome: "GO", bases: g.bases, scored: g.scored, outsMade: 1 };
}

// ---- Game loop --------------------------------------------------------------

export function simulateGame(
  away: Team,
  home: Team,
  schedule: GameSchedule,
  seed: string | number,
  setup: GameSetup = {},
): GameResult {
  validateTeam(away);
  validateTeam(home);

  const rng = makeRng(seed);
  const factors = deriveFactors(schedule, home.park);
  const teams = { away, home };
  const day = schedule.day ?? 0;
  const park: ParkStats = { ...NEUTRAL_PARK, ...(home.park.stats ?? {}) };
  // Outfield size and shape (src/ballpark.ts). Without dimensions (always, while CONFIG.ballparks is off) nothing below changes.
  const dims = home.park.dims;
  const pe = parkEffects(dims);
  const scaled = (e: Explained, by: number, what: string): Explained =>
    by === 1 ? e : { value: e.value * by, lines: [...e.lines, `x ${by.toFixed(3)} for ${home.park.name}'s outfield (${what})`] };

  // Mods and weather: names are looked up in setup.modDefs. Unknown names fail early.
  const registry: ModRegistry = setup.modDefs ?? {};
  const weather = setup.weather;
  const playerById = new Map<string, Player>();
  for (const t of [away, home]) for (const p of t.players) playerById.set(p.id, p);
  const hooksOf = (names: readonly (string | undefined)[], where: string): ModHooks[] =>
    names.filter((n): n is string => n !== undefined).map((n) => {
      const h = registry[n];
      if (!h) throw new Error(`${where}: mod "${n}" is not defined in modDefs`);
      return h;
    });
  hooksOf([weather], "weather");
  hooksOf(home.park.mods ?? [], `${home.name} park`);
  for (const t of [away, home]) {
    hooksOf(t.mods ?? [], t.name);
    for (const p of t.players) hooksOf(p.mods ?? [], p.name);
  }

  // Context-adjusted attributes are fixed for the whole game (the factors don't change mid-game).
  const T = setup.trace;
  const eff = new Map<string, Stats>();
  const bd = new Map<string, ReturnType<typeof effectiveStats>>();
  const vibe = new Map<string, number>();
  const jerseyOf = (t: Team, name?: string) => {
    if (name === undefined) return undefined;
    const adj = t.jerseys?.[name];
    if (!adj) throw new Error(`${t.name}: no jersey named "${name}"`);
    return adj;
  };
  const worn = { away: jerseyOf(away, setup.awayJersey), home: jerseyOf(home, setup.homeJersey) };
  for (const side of ["away", "home"] as const) {
    for (const p of teams[side].players) {
      const b = effectiveStats(p, factors, side, worn[side]);
      const e = b.effective;
      bd.set(p.id, b);
      eff.set(p.id, e);
      // Vibes use the player's own buoyancy (before multipliers), as in the original.
      vibe.set(p.id, vibes(p.stats.buoyancy, e.pressurization, e.cinnamon, day));
    }
  }

  const starter = {
    away: setup.awayStarterId ?? away.rotation[0]!,
    home: setup.homeStarterId ?? home.rotation[0]!,
  };
  for (const side of ["away", "home"] as const) {
    const ids = new Set(teams[side].players.map((p) => p.id));
    if (!ids.has(starter[side])) throw new Error(`${teams[side].name}: pitcher "${starter[side]}" is not on the roster`);
  }
  const battersFaced = { away: 0, home: 0 }; // by the pitching side

  // ---- Trace (text lines only; never changes any roll) ----
  const f3 = (n: number) => (Number.isNaN(n) ? "NaN" : n.toFixed(3));
  const shown = new Set<string>();
  const nameOf = (id: string) => playerById.get(id)?.name ?? id;
  const showPlayer = (id: string, role: string) => {
    if (!T || shown.has(id)) return;
    shown.add(id);
    const p = playerById.get(id)!;
    T(fmtProfile(p, bd.get(id)!, vibe.get(id)!, day, role, !!worn.away || !!worn.home));
  };
  if (T) T(fmtFactorHeader(away, home, schedule, factors, day, starter));
  /** An attribute of a player as the baserunning formulas see it: effective, with vibes, kept between 0 and 1. */
  const sk = (id: string, stat: "baseThirst" | "laserlikeness" | "continuation" | "indulgence" | "anticapitalism" | "watchfulness" | "tenaciousness"): number =>
    Math.min(1, Math.max(0, eff.get(id)![stat] * (1 + 0.2 * vibe.get(id)!)));
  const asRunner = (id: string): Runner => ({ baseThirst: sk(id, "baseThirst"), laserlikeness: sk(id, "laserlikeness"), continuation: sk(id, "continuation"), indulgence: sk(id, "indulgence") });
  const avgOf = (ids: string[], stat: "anticapitalism" | "watchfulness") => ids.reduce((a, id) => a + sk(id, stat), 0) / ids.length;
  const asFielders = (ids: string[]): Fielders => ({ anticapitalism: avgOf(ids, "anticapitalism"), watchfulness: avgOf(ids, "watchfulness") });
  const run: RunModel = {
    extra: (id, hit, from) => extraBaseChance(asRunner(id), hit, from),
    tagUp: (id, from) => tagUpChance(asRunner(id), from),
    ground: (id, from) => groundAdvanceChance(asRunner(id), from),
    doublePlay: (batter, fielder) => doublePlayChance(sk(batter, "laserlikeness"), sk(fielder, "tenaciousness"), park),
    fieldersChoice: (lead) => fieldersChoiceChance(sk(lead, "laserlikeness")),
  };
  /** Yes/no roll used by the baserunning rules. */
  const roll: Roller = (label, threshold) => {
    const r = rng();
    const yes = r < threshold;
    T?.(`      [invented] ${label}: roll ${f3(r)} < ${f3(threshold)}? ${yes ? "YES" : "no"}`);
    return yes;
  };

  const score = { away: 0, home: 0 };
  const hits = { away: 0, home: 0 };
  const lineScore = { away: [] as number[], home: [] as number[] };
  const events: PlayEvent[] = [];
  const batIdx = { away: 0, home: 0 };
  let innings = 0;
  let ticks = 0; // one per pitch-loop pass: pitches, steal attempts and mod/weather events
  let gameOver = false;

  for (let inning = 1; inning <= CONFIG.maxInnings && !gameOver; inning++) {
    innings = inning;
    for (const half of ["top", "bottom"] as const) {
      const off = half === "top" ? "away" : "home";
      const def = half === "top" ? "home" : "away";

      // Home team doesn't bat in the bottom of the final inning if already ahead.
      if (half === "bottom" && inning >= CONFIG.regulationInnings && score.home > score.away) {
        gameOver = true;
        break;
      }

      const st = { outs: 0, bases: [null, null, null] as Bases };
      let runsThisHalf = 0;
      const pitcherId = starter[def];
      const defense = [...teams[def].lineup, pitcherId]; // the nine fielders, picked uniformly
      const parkHooks = hooksOf([...(home.park.mods ?? []), weather], "game");
      const pickFielder = () => defense[Math.floor(rng() * defense.length)]!;
      // Where a ball in play goes. In a park with dimensions, a bigger part of the outfield gets more of the balls (one draw, as before).
      const ofWeight = (id: string): number => {
        const pos = teams[def].positions?.[id];
        return pos === "LF" || pos === "CF" || pos === "RF" ? pe.outfield[pos] : 1;
      };
      const weights = dims ? defense.map(ofWeight) : undefined;
      const totalWeight = weights?.reduce((a, b) => a + b, 0) ?? 0;
      const pickInPlay = (): string => {
        if (!weights) return pickFielder();
        let u = rng() * totalWeight;
        for (let i = 0; i < defense.length; i++) if ((u -= weights[i]!) < 0) return defense[i]!;
        return defense[defense.length - 1]!;
      };

      const record = (ev: Omit<PlayEvent, "inning" | "half" | "scoreAfter" | "scored">, scored: string[]) => {
        score[off] += scored.length;
        runsThisHalf += scored.length;
        events.push({ inning, half, ...ev, t: ticks, scored, scoreAfter: { ...score } });
      };

      while (st.outs < CONFIG.outsPerHalf) {
        const slot = batIdx[off] % 9;
        const batterId = slot < 8 ? teams[off].lineup[slot]! : starter[off];

        let balls = 0;
        let strikes = 0;
        let pitchCodes = "";
        const pitchTicks: number[] = [];
        const mark = (code: string): void => { pitchCodes += code; pitchTicks.push(ticks); }; // for the live view; changes no roll

        const ctx = (): ModContext => ({
          weather, day, inning, half, outs: st.outs, balls, strikes, bases: st.bases,
          batterId, pitcherId, score, rng,
        });
        // Who can affect each role's attributes (their own mods, their team's, the ballpark's, the weather's).
        const roleHooks = (id: string, role: Role): ModHooks[] => {
          const team = role === "batter" ? teams[off] : teams[def];
          return [...hooksOf(playerById.get(id)?.mods ?? [], "player"), ...hooksOf(team.mods ?? [], team.name), ...parkHooks];
        };
        const tickHooks: ModHooks[] = [...new Set([
          ...roleHooks(batterId, "batter"), ...roleHooks(pitcherId, "pitcher"),
        ])];
        /** Attributes with the mods' multiplier on top: 1 + sum of bonuses (divided instead for lower-is-better ones). */
        const statsFor = (id: string, role: Role): Stats => {
          const base = eff.get(id)!;
          const hooks = roleHooks(id, role).filter((h) => h.attributeBonus);
          if (!hooks.length) return base;
          const c = ctx();
          const out = { ...base };
          for (const attr of STAT_NAMES) {
            const mult = 1 + hooks.reduce((sum, h) => sum + h.attributeBonus!(attr, role, c), 0);
            out[attr] = INVERSE_STATS.includes(attr) ? base[attr] / mult : base[attr] * mult;
          }
          return out;
        };
        const matchup = (fielderId: string): Matchup => ({
          batter: statsFor(batterId, "batter"),
          pitcher: statsFor(pitcherId, "pitcher"),
          fielder: statsFor(fielderId, "fielder"),
          batterVibes: vibe.get(batterId)!,
          pitcherVibes: vibe.get(pitcherId)!,
          fielderVibes: vibe.get(fielderId)!,
          park,
          topOfInning: half === "top",
        });
        /** Let mods adjust a named threshold just before it is rolled against. */
        const th = (name: RollName, value: number): number =>
          tickHooks.reduce((v, h) => (h.threshold ? h.threshold(name, v, ctx()) : v), value);

        /** One named roll: random number first, then the (mod-adjusted) threshold, as before. Logs the arithmetic. */
        const check = (name: RollName, value: number, ex: () => Explained, gate = true): boolean => {
          const r = gate ? rng() : NaN;
          const t = gate ? th(name, value) : NaN;
          const yes = gate && r < t;
          if (T) {
            const e = ex();
            T(`      ${name}: threshold ${f3(value)}${Math.abs(e.value - value) > 1e-12 && !(Number.isNaN(e.value) && Number.isNaN(value)) ? `   !!! MISMATCH explain=${f3(e.value)}` : ""}`);
            for (const l of e.lines) T(`          ${l}`);
            if (gate && t !== value && !(Number.isNaN(t) && Number.isNaN(value))) T(`          after mods: ${f3(t)}`);
            const meaning: Partial<Record<RollName, string>> = { hit: yes ? " (a hit)" : " (an out)", strike: yes ? " (strike)" : " (ball)", foul: yes ? " (foul)" : " (fair ball)" };
            T(`          roll ${gate ? f3(r) : "(none)"} < ${f3(gate ? t : value)}? ${yes ? "YES" : "no"}${meaning[name] ?? ""}`);
          }
          return yes;
        };

        /** Between pitches: each runner with an open base ahead may try to steal (invented formulas). */
        const trySteal = (): boolean => {
          for (const pos of [1, 0] as const) {
            const r = st.bases[pos];
            if (!r || st.bases[pos + 1] !== null) continue;
            const fielders = asFielders([...teams[def].lineup, pitcherId]);
            const pAttempt = stealAttemptChance(asRunner(r), fielders, (pos + 1) as 1 | 2, park);
            const ra = rng();
            T?.(`      [invented] steal attempt by ${nameOf(r)} from base ${pos + 1}: roll ${f3(ra)} < ${f3(pAttempt)}? ${ra < pAttempt ? "YES" : "no"}`);
            if (ra >= pAttempt) continue;
            const pSafe = stealSuccessChance(asRunner(r), fielders, park);
            const basesBefore = [...st.bases] as Bases;
            const outsBefore = st.outs;
            const rs = rng();
            T?.(`      [invented] steal success: roll ${f3(rs)} < ${f3(pSafe)}? ${rs < pSafe ? "YES (safe)" : "no (caught)"}`);
            if (rs < pSafe) {
              st.bases[pos + 1] = r;
              st.bases[pos] = null;
              record({ outsBefore, outsAfter: st.outs, basesBefore, batterId, pitcherId, outcome: "SB", runnerId: r }, []);
            } else {
              st.bases[pos] = null;
              st.outs++;
              record({ outsBefore, outsAfter: st.outs, basesBefore, batterId, pitcherId, outcome: "CS", runnerId: r }, []);
            }
            return true;
          }
          return false;
        };

        T?.(`\n  ${half === "top" ? "Top" : "Bottom"} ${inning}, ${st.outs} out, bases ${st.bases.map((b) => (b ? nameOf(b) : "-")).join(" / ")}. ${nameOf(batterId)} (${teams[off].name}) bats against ${nameOf(pitcherId)}.`);
        showPlayer(batterId, "batter");
        showPlayer(pitcherId, "pitcher");
        let play: PlayOutcome | undefined;
        let fielderId: string | undefined;
        let chanceFielderId: string | undefined;
        let aborted = false;

        for (let pitch = 0; pitch < CONFIG.maxPitchesPerPA && !play; pitch++) {
          ticks++;
          // Weather and mod events come first and end the tick, as in Blaseball.
          let tickEvent: { note: string } | undefined;
          for (const h of tickHooks) {
            tickEvent = h.preTick?.(ctx());
            if (tickEvent) break;
          }
          if (tickEvent) {
            record(
              { outsBefore: st.outs, outsAfter: st.outs, basesBefore: [...st.bases] as Bases, batterId, pitcherId, outcome: "EVENT", note: tickEvent.note },
              [],
            );
            continue;
          }
          if (trySteal()) {
            if (st.outs >= CONFIG.outsPerHalf) { aborted = true; break; }
            continue;
          }
          const f0 = pickFielder();
          const m = matchup(f0); // the fielder only matters once the ball is in play
          const flinching = tickHooks.some((h) => h.flinching?.(ctx())); // flinch: automatic no-swing, zone constant +0.2
          T?.(`    Pitch ${pitch + 1} (count ${balls}-${strikes}, ${st.outs} out, bases ${st.bases.map((b) => (b ? "X" : "-")).join("")}); fielder drawn for the matchup: ${nameOf(f0)}`);
          showPlayer(f0, "fielder");
          const isStrike = check("strike", strikeThreshold(m, flinching), () => X.explainStrike(m, flinching));
          const swung = isStrike
            ? check("swingOnStrike", swingOnStrikeThreshold(m), () => X.explainSwingOnStrike(m), !flinching)
            : check("swingOnBall", swingOnBallThreshold(m), () => X.explainSwingOnBall(m), !flinching);
          T?.(`      -> ${isStrike ? "strike" : "ball"}, ${flinching ? "flinched (no swing)" : swung ? "swings" : "takes it"}`);
          if (!swung) {
            mark(isStrike ? "C" : "B");
            if (!isStrike) {
              if (++balls >= CONFIG.ballsForWalk) play = advanceOnWalk(batterId, st.bases);
            } else if (++strikes >= CONFIG.strikesForOut) {
              play = { outcome: "K", bases: [...st.bases] as Bases, scored: [], outsMade: 1 };
            }
            continue;
          }
          const contact = isStrike
            ? check("contactOnStrike", contactOnStrikeThreshold(m), () => X.explainContactOnStrike(m))
            : check("contactOnBall", contactOnBallThreshold(m), () => X.explainContactOnBall(m));
          if (!contact) {
            mark("S");
            if (++strikes >= CONFIG.strikesForOut) {
              play = { outcome: "K", bases: [...st.bases] as Bases, scored: [], outsMade: 1 };
            }
            continue;
          }
          if (check("foul", foulThreshold(m), () => X.explainFoul(m))) {
            mark("F");
            strikes = Math.min(strikes + 1, CONFIG.strikesForOut - 1); // a foul can't be strike three
            continue;
          }

          // Ball in play. The fielder it goes to feeds the hit-or-out roll.
          mark("X");
          const outFielder = pickInPlay();
          chanceFielderId = outFielder; // recorded for the fielding stats (no random draw)
          const mp = matchup(outFielder);
          T?.(`      ball in play; fielder drawn for the hit check: ${nameOf(outFielder)}`);
          showPlayer(outFielder, "fielder");
          if (!check("hit", hitThreshold(mp), () => X.explainHit(mp))) {
            const isFly = check("fly", flyThreshold(mp), () => X.explainFly(mp));
            fielderId = pickInPlay(); // who makes the play
            T?.(`      fielder who makes the play: ${nameOf(fielderId)}`);
            showPlayer(fielderId, "fielder");
            play = isFly
              ? advanceOnFlyOut(st.bases, st.outs, roll, run)
              : advanceOnGroundOut(batterId, st.bases, st.outs, fielderId, roll, run);
          } else if (check("homeRun", homeRunThreshold(mp) * pe.hr, () => scaled(X.explainHomeRun(mp), pe.hr, "home runs"))) {
            play = advanceOnHit(4, batterId, st.bases, roll, run);
          } else {
            const hitFielder = pickInPlay();
            const mh = matchup(hitFielder);
            T?.(`      fielder drawn for the extra-base checks: ${nameOf(hitFielder)}`);
            showPlayer(hitFielder, "fielder");
            const dbl = check("double", doubleThreshold(mh) * pe.double, () => scaled(X.explainDouble(mh), pe.double, "doubles"));
            const trp = check("triple", tripleThreshold(mh) * pe.triple, () => scaled(X.explainTriple(mh), pe.triple, "triples"));
            play = advanceOnHit(trp ? 3 : dbl ? 2 : 1, batterId, st.bases, roll, run);
          }
        }
        if (aborted) break; // caught stealing ended the inning; the same batter leads off next time

        // Safety valve: an endless at-bat is recorded as a strikeout.
        play ??= { outcome: "K", bases: [...st.bases] as Bases, scored: [], outsMade: 1 };

        batIdx[off]++;
        battersFaced[def]++;
        const basesBefore = [...st.bases] as Bases;
        const outsBefore = st.outs;
        st.outs += play.outsMade;
        st.bases = play.bases;
        if (play.outcome === "1B" || play.outcome === "2B" || play.outcome === "3B" || play.outcome === "HR") hits[off]++;
        record(
          {
            outsBefore,
            outsAfter: st.outs,
            basesBefore,
            basesAfter: [...st.bases] as Bases,
            batterId,
            pitcherId,
            outcome: play.outcome,
            ...(pitchCodes !== "" ? { pitches: pitchCodes, pt: pitchTicks } : {}),
            ...(fielderId !== undefined ? { fielderId } : {}),
            ...(chanceFielderId !== undefined ? { chanceFielderId } : {}),
          },
          play.scored,
        );
        {
          const ev = events[events.length - 1]!;
          T?.(`  RESULT: ${nameOf(batterId)} ${play.outcome}; outs ${outsBefore}->${st.outs}; runs scored: ${play.scored.length ? play.scored.map(nameOf).join(", ") : "none"}; score ${teams.away.name} ${ev.scoreAfter.away}, ${teams.home.name} ${ev.scoreAfter.home}`);
        }
        for (const h of tickHooks) h.afterPlay?.(ctx(), events[events.length - 1]!);

        // Walk-off: home takes the lead in the bottom of the final inning or later.
        if (half === "bottom" && inning >= CONFIG.regulationInnings && score.home > score.away) {
          gameOver = true;
          break;
        }
      }
      lineScore[off].push(runsThisHalf);
    }

    if (!gameOver && inning >= CONFIG.regulationInnings && score.home !== score.away) gameOver = true;
  }

  const winner = score.home > score.away ? "home" : score.away > score.home ? "away" : "tie";
  return {
    awayId: away.id,
    homeId: home.id,
    factors,
    ...(weather !== undefined ? { weather } : {}),
    jerseys: {
      ...(setup.awayJersey !== undefined ? { away: setup.awayJersey } : {}),
      ...(setup.homeJersey !== undefined ? { home: setup.homeJersey } : {}),
    },
    events,
    score,
    lineScore,
    hits,
    pitching: {
      away: [{ id: starter.away, battersFaced: battersFaced.away }],
      home: [{ id: starter.home, battersFaced: battersFaced.home }],
    },
    winner,
    innings,
    ticks,
  };
}
