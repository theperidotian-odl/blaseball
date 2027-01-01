// Live games: shows today's games as they "happen". The data (data/live.dat) holds every play with the tick it happens on;
// this page shows a play only once its time has come on the viewer's clock. The data is scrambled with a simple shift cipher,
// which only stops casual reading. Plays are shown as plain facts.

(function () {
  "use strict";

  var SHIFT = 19; // the same number as LIVE_SHIFT in src/live.ts
  var ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var B = window.Brand, W = window.When;
  var view = document.getElementById("view");
  var day = null;
  var elo = null; // lifetime Elo (data/elo.json); the game page has none
  var UPSET_GAP = 150, UPSET_INNING = 7;
  var loadedAt = 0;
  var lastHtml = "";

  function esc(s) { return String(s).replace(/[&<>"']/g, function (ch) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]; }); }

  function decode(text) {
    var out = "";
    text = text.trim();
    for (var i = 0; i < text.length; i++) {
      var k = ALPHABET.indexOf(text.charAt(i));
      out += k < 0 ? text.charAt(i) : ALPHABET.charAt((k - SHIFT + 64) % 64);
    }
    var bin = atob(out), bytes = new Uint8Array(bin.length);
    for (var j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  var recs = {}, seeds = {}, orders = {}, pitchers = {}, songs = {}, anySongs = false, sched = null, log = null, pitching = null;
  function recOf(id) { var t = B.byId(id); return recs[id] || (t && recs[t.name]) || ""; }
  // A team's playoff seed: its place in the final regular-season standings ("" when this is not a playoff day).
  function seedOf(id) { var t = B.byId(id); return (day && day.kind === "playoff" && (seeds[id] || (t && seeds[t.name]))) || ""; }
  /** The seed, between the team's emoji and its name. */
  function seeded(id, html) {
    var no = seedOf(id), t = B.byId(id);
    if (!no) return html;
    var tag = '<span class="pseed" title="Playoff seed">' + no + "</span> ", at = html.indexOf('</span> ');
    if (html.indexOf('<span class="logo"') === 0) return html.slice(0, at + 8) + tag + html.slice(at + 8);
    var e = t && t.emoji ? esc(t.emoji) + " " : "";
    return e && html.indexOf(e) === 0 ? e + tag + html.slice(e.length) : tag + html;
  }
  function load() {
    fetch("data/standings.json?t=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j) return;
      var c = {}; j.header.forEach(function (n, i) { c[n] = i; });
      var out = {}, no = {}; j.rows.forEach(function (row) { out[row[c.Team]] = row[c.W] + "-" + row[c.L]; no[row[c.Team]] = row[c.Rank]; });
      recs = out; seeds = no; lastHtml = "";
    }).catch(function () { /* no standings yet */ });
    // The schedule and the game log, for Up next and Recent results, and the pitchers' records (the game page has none of them:
    // a replay would show today's record, not the one the pitcher had then).
    if (focusable) ["schedule", "game-log", "pitching"].forEach(function (f) {
      fetch("data/" + f + ".json?t=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
        if (!j) return;
        if (f === "schedule") sched = j; else if (f === "pitching") pitching = j; else log = j;
        lastHtml = "";
      }).catch(function () { /* not published yet */ });
    });
    // Batting orders (public on the Rosters page), for the on-deck batter.
    fetch("data/roster.json?t=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.teams) return;
      // Fielders only: a pitcher's order is his rotation spot, not a place in the batting order.
      var o = {}, ps = {}, so = {}; j.teams.forEach(function (t) {
        o[t.id] = (t.players || []).filter(function (p) { return p.order && p.pos !== "P"; }).sort(function (a, b) { return a.order - b.order; }).map(function (p) { return p.name; });
        (t.players || []).forEach(function (p) { if (p.pos === "P") ps[p.name] = true; if (p.song) so[p.name] = p.song; });
      });
      orders = o; pitchers = ps; songs = so; anySongs = Object.keys(so).length > 0; lastHtml = "";
    }).catch(function () { /* no rosters yet */ });
    fetch("data/elo.json?t=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { elo = j; lastHtml = ""; }).catch(function () { /* no ratings yet */ });
    return fetch("data/live.dat?t=" + Date.now(), { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error("none");
      return r.text();
    }).then(function (t) {
      day = decode(t); loadedAt = Date.now();
      // A team the page doesn't know (renamed since the page was opened): read the branding again, then redraw.
      var unknown = day && (day.games || []).some(function (g) { return !B.byId(g.away.id) || !B.byId(g.home.id); });
      if (unknown && B.refresh) return B.refresh().then(function () { lastHtml = ""; });
    }).catch(function () { day = null; loadedAt = Date.now(); });
  }

  // ---- What has happened by now --------------------------------------------------------------------

  var LABEL = { "1B": "Single", "2B": "Double", "3B": "Triple", HR: "Home run", BB: "Walk", K: "Strikeout", FO: "Fly out", GO: "Ground out", DP: "Double play", FC: "Fielder's choice" };
  var ORD = ["1st", "2nd", "3rd"];
  // A player's name with the jersey number in front: "#13 Ryann Gaines".
  function pn(g, i) { var n = g.N && g.N[i]; return (n !== undefined && n >= 0 ? "#" + n + " " : "") + g.P[i]; }
  function ordinal(n) { return n <= 3 ? ORD[n - 1] : n + "th"; }
  function halfName(i, b) { return (b === 0 ? "Top" : "Bottom") + " of the " + ordinal(i); }

  function tickNow(g, now) { return Math.floor((now - g.s) / g.d); }

  /** The game as it stands at `now`: finished plays, the play in progress, and the running score. */
  function stateAt(g, now) {
    var tick = tickNow(g, now), s = { tick: tick, started: tick >= 0, done: [], current: null, final: false, away: 0, home: 0 };
    if (!s.started) return s;
    for (var i = 0; i < g.e.length; i++) {
      var e = g.e[i];
      if (e.t <= tick) { s.done.push(e); s.away = e.sa; s.home = e.sh; } else { s.current = e; break; }
    }
    if (!s.current) s.final = true;
    return s;
  }

  function countAt(pc, pt, tick) {
    var balls = 0, strikes = 0;
    if (!pc) return { b: 0, s: 0, seen: "" };
    for (var i = 0; i < pc.length; i++) {
      if (pt && pt[i] > tick) break;
      var c = pc.charAt(i);
      if (c === "B") balls++; else if (c === "C" || c === "S") strikes++; else if (c === "F") strikes = Math.min(strikes + 1, 2);
    }
    return { b: Math.min(balls, 3), s: Math.min(strikes, 2) };
  }

  // ---- Play text (MLB Gameday style): who did what, to which fielder, and what every runner did --------------------------------
  var POS = { C: "catcher", "1B": "first baseman", "2B": "second baseman", "3B": "third baseman", SS: "shortstop", LF: "left fielder", CF: "center fielder", RF: "right fielder", P: "pitcher" };
  var BASE = ["1st", "2nd", "3rd", "home"];
  var VERB = { "1B": "singles", "2B": "doubles", "3B": "triples", HR: "homers", BB: "walks", GO: "grounds out", FO: "flies out", DP: "grounds into a double play", FC: "reaches on a fielder's choice" };
  var OUTFIELD = { LF: 1, CF: 1, RF: 1 };
  function fielderName(g, e) {
    if (e.f === undefined || e.f < 0) return "";
    var pos = g.Q && POS[g.Q[e.f]];
    return (pos ? pos + " " : "") + pn(g, e.f);
  }
  /** The verb and fielder of a ball in play, worded for where the ball went: "doubles to left fielder X", "singles past shortstop X",
   *  "pops out to catcher X", "lines out to center fielder X". Without a fielder (older files), the plain verb. */
  function inPlay(g, e) {
    var f = fielderName(g, e), q = g.Q && e.f !== undefined && e.f >= 0 ? g.Q[e.f] : "", of = !!OUTFIELD[q];
    if (!f) return VERB[e.r];
    switch (e.r) {
      case "1B": case "2B": case "3B": return VERB[e.r] + (of ? " to " : " past ") + f;
      case "GO": return (of ? "lines out to " : "grounds out to ") + f;
      case "FO": return (of ? "flies out to " : "pops out to ") + f;
      case "DP": return (of ? "lines into a double play, " : "grounds into a double play, ") + f;
      case "FC": return VERB.FC + " to " + f;
    }
    return VERB[e.r];
  }
  /** Bases after play k: saved with the play, or read from the next play of the same half (older files). */
  function basesAfter(g, k) {
    var e = g.e[k], nx = g.e[k + 1];
    if (e.ba) return e.ba;
    if (nx && nx.i === e.i && nx.b === e.b) return nx.bs;
    return null; // the half ended: who was left on is not known
  }
  /** The runner clauses of play k: outs on the bases, who scores and who moves up, each as a sentence. */
  function runnerText(g, k) {
    var e = g.e[k], after = basesAfter(g, k), out = [];
    var scorers = e.sr ? e.sr.slice() : null;
    if (!scorers) {
      // older files: the runners missing afterwards, lead runner first, up to the runs scored (and the batter on a home run)
      scorers = [];
      if (after) for (var b = 2; b >= 0 && scorers.length < e.sc; b--) if (e.bs[b] >= 0 && after.indexOf(e.bs[b]) < 0) scorers.push(e.bs[b]);
      if (e.r === "HR" && scorers.length < e.sc) scorers.push(e.h);
    }
    if (after) {
      for (var b2 = 2; b2 >= 0; b2--) {
        var r = e.bs[b2];
        if (r < 0 || r === e.h || scorers.indexOf(r) >= 0) continue;
        var now = after.indexOf(r);
        if (now < 0) out.push(pn(g, r) + (e.r === "FO" ? " out trying to advance." : " out at " + BASE[b2 + 1] + "."));
      }
    }
    scorers.forEach(function (r) { out.push(pn(g, r) + " scores."); });
    if (after) {
      for (var b3 = 2; b3 >= 0; b3--) {
        var r3 = e.bs[b3];
        if (r3 < 0 || r3 === e.h) continue;
        var at = after.indexOf(r3);
        if (at > b3) out.push(pn(g, r3) + " to " + BASE[at] + ".");
      }
    }
    return out.join(" ");
  }
  function playText(g, e, k) {
    var who = pn(g, e.h);
    if (e.r === "SB") return pn(g, e.ru) + " steals a base.";
    if (e.r === "CS") return pn(g, e.ru) + " is caught stealing.";
    if (e.r === "EVENT") return e.n || "Event.";
    var main;
    if (e.r === "K") main = who + " strikes out " + (e.pc && e.pc.charAt(e.pc.length - 1) === "C" ? "looking" : "swinging") + ".";
    else if (VERB[e.r]) main = who + " " + (e.r === "BB" || e.r === "HR" ? VERB[e.r] : inPlay(g, e)) + ".";
    else main = who + ": " + (LABEL[e.r] || e.r) + ".";
    var rest = k === undefined ? "" : runnerText(g, k);
    return main + (rest ? " " + rest : "");
  }
  /** After a scoring play k: the scoring team's win chance and its change, e.g. "DAL 64% (+7)". */
  function chanceSwing(g, k) {
    if (!preElo(g)) return "";
    var e = g.e[k], prev = k > 0 ? g.e[k - 1] : null;
    var before = winChance(g, { started: true, current: e, away: prev ? prev.sa : 0, home: prev ? prev.sh : 0 });
    var nx = g.e[k + 1], after = nx ? winChance(g, { started: true, current: nx, away: e.sa, home: e.sh }) : (e.sa > e.sh ? 1 : 0);
    var mine = e.b === 0, t = B.byId(mine ? g.away.id : g.home.id), p = Math.round((mine ? after : 1 - after) * 100), d = Math.round(((mine ? after : 1 - after) - (mine ? before : 1 - before)) * 100);
    return " " + (t ? t.code : (mine ? g.away.id : g.home.id)) + " " + p + "% (" + (d >= 0 ? "+" : "−") + Math.abs(d) + ").";
  }

  /** The pitches of one plate appearance that have been thrown by `tick`, as feed lines. The last pitch of a finished play is left out (the play line says it). */
  function pitchLines(pc, pt, tick, skipLast) {
    var out = [], b = 0, s = 0;
    pc = pc || "";
    for (var i = 0; i < pc.length; i++) {
      if (pt && pt[i] > tick) break;
      var c = pc.charAt(i);
      if (c === "B") b++; else if (c === "C" || c === "S") s++; else if (c === "F") s = Math.min(s + 1, 2);
      if (!(skipLast && i === pc.length - 1)) out.push({ k: "pitch", t: pitchText(c, Math.min(b, 3), Math.min(s, 2)) });
    }
    return out;
  }

  function pitchText(c, b, s) {
    var word = c === "B" ? "Ball" : c === "C" ? "Strike, looking" : c === "S" ? "Strike, swinging" : c === "F" ? "Foul ball" : "In play";
    return word + (c === "X" ? "." : ". " + b + "-" + s + ".");
  }

  // ---- Drawing --------------------------------------------------------------------------------------

  function statusOf(g, st, now) {
    if (!st.started) return { text: "Starts " + W.time(g.s), live: false };
    if (st.final) return { text: "Final" + (g.e.length && g.e[g.e.length - 1].i > 9 ? " / " + g.e[g.e.length - 1].i : ""), live: false };
    return { text: halfName(st.current.i, st.current.b), live: true };
  }

  function lamps(n, on, cls) {
    var h = "";
    for (var i = 0; i < n; i++) h += '<span class="lamp ' + (cls || "") + (i < on ? " on" : "") + '"></span>';
    return '<span class="lamps">' + h + "</span>";
  }

  // Occupied bases take the batting team's primary colour (`color`). The view box leaves room around the outer bases so their
  // corners and outlines are never cut off.
  // Home plate flashes softly in the scoring team's colour for a few seconds after a run scores (any number of runs).
  var FLASH_SEC = 2.4; // four gentle pulses of 0.6 s
  function plateFlash(g, st, now) {
    for (var i = st.done.length - 1; i >= 0; i--) {
      var e = st.done[i];
      if (!e.sc) continue;
      var ago = (now - (g.s + e.t * g.d)) / 1000;
      if (ago < 0 || ago >= FLASH_SEC) return null;
      var t = B.byId(e.b === 0 ? g.away.id : g.home.id);
      return { ago: ago, color: t && t.primary ? t.primary : "" };
    }
    return null;
  }
  function diamond(bs, color, flash) {
    function base(x, y, on, extra) { return '<rect class="base' + (on ? " on" : "") + (extra || "") + '" x="' + (x - 9) + '" y="' + (y - 9) + '" width="18" height="18" transform="rotate(45 ' + x + " " + y + ')"/>'; }
    var n = bs.filter(function (v) { return v >= 0; }).length;
    return '<svg class="diamond" viewBox="-4 -2 118 106"' + (color ? ' style="--runner:' + esc(color) + '"' : "") + ' role="img" aria-label="Runners on base: ' + (n || "none") + '">' +
      '<polygon class="field" points="55,8 102,52 55,92 8,52"/>' +
      base(98, 52, bs[0] >= 0) + base(55, 14, bs[1] >= 0) + base(12, 52, bs[2] >= 0) +
      (flash ? base(55, 88, false, ' plate flash" style="--flash:' + esc(flash.color || "var(--lamp-on)") + ";animation-delay:-" + flash.ago.toFixed(2) + 's') : base(55, 88, false, " plate")) + "</svg>";
  }

  // ---- Elo and the upset alert ------------------------------------------------------------------------

  /** The two teams' ratings before first pitch, [away, home], or null. */
  function preElo(g) { return elo && elo.live && elo.live[g.k] ? elo.live[g.k] : null; }
  // Player Elo is still worked out (data/elo.json) but hidden on the page for now (commissioner's call, 2026-12-07). Set true to show it.
  var SHOW_PLAYER_ELO = false;
  function playerElo(g, i) {
    var id = g.I && g.I[i];
    if (!SHOW_PLAYER_ELO || !id || !elo || !elo.players) return "";
    var p = elo.players[id] || [1500, 0];
    return ' <span class="pelo" title="Lifetime Elo, ' + p[1] + ' plate appearances">' + p[0] + "</span>";
  }
  /** From the 7th inning on, a team rated 150 or more below its opponent that is leading (or, once it is over, has won). */
  function upset(g, st) {
    var pre = preElo(g);
    if (!pre || !st.started || st.away === st.home) return null;
    var inning = st.current ? st.current.i : (g.e.length ? g.e[g.e.length - 1].i : 0);
    if (inning < UPSET_INNING) return null;
    var awayLeads = st.away > st.home, gap = awayLeads ? pre[1] - pre[0] : pre[0] - pre[1];
    if (gap < UPSET_GAP) return null;
    var lead = awayLeads ? g.away : g.home, trail = awayLeads ? g.home : g.away;
    return { final: st.final, lead: lead, trail: trail, gap: gap, leadElo: awayLeads ? pre[0] : pre[1], trailElo: awayLeads ? pre[1] : pre[0] };
  }
  // ---- Win chance ---------------------------------------------------------------------------------------------------
  // Runs in a half-inning follow a zero-heavy curve (about 73% of halves are scoreless): P(0) = 1 - a, then each extra run is
  // RHO times as likely as the one before. Both teams' remaining runs are added up half by half (the half in progress starts
  // from the bases and outs right now, using MLB run expectancy), and each side's scoring is nudged so that, before first
  // pitch, the chance matches the Elo odds. A tie after the last inning goes to extras, where the favourite keeps a small edge.
  var RHO = 0.4375, A0 = 0.27, MAXR = 30;
  // Runs expected for the rest of a half-inning by bases (1st, 2nd, 3rd as bits) and outs.
  var RE = [[0.48, 0.25, 0.10], [0.86, 0.51, 0.22], [1.10, 0.66, 0.32], [1.44, 0.88, 0.43], [1.35, 0.95, 0.35], [1.78, 1.13, 0.48], [1.96, 1.35, 0.57], [2.29, 1.54, 0.75]];
  function halfDist(mean) {
    var a = Math.min(0.9, mean * (1 - RHO)), rho = a > 0 ? Math.max(RHO, 1 - a / Math.max(mean, 1e-6)) : RHO, d = [1 - a];
    for (var k = 1; k <= MAXR; k++) d.push(a * (1 - rho) * Math.pow(rho, k - 1));
    return d;
  }
  function conv(x, y) { var o = []; for (var i = 0; i <= MAXR; i++) o.push(0); for (var i2 = 0; i2 <= MAXR; i2++) if (x[i2]) for (var j = 0; j + i2 <= MAXR; j++) o[i2 + j] += x[i2] * y[j]; return o; }
  function runsDist(halves, mean, now) { var d = now === null ? [1] : halfDist(now); while (d.length <= MAXR) d.push(0); var h = halfDist(mean); for (var k = 0; k < halves; k++) d = conv(d, h); return d; }
  function awayWins(lead, aw, hm, extras) {
    var p = 0, tie = 0;
    for (var i = 0; i <= MAXR; i++) for (var j = 0; j <= MAXR; j++) { var q = aw[i] * hm[j]; if (!q) continue; var d = lead + i - j; if (d > 0) p += q; else if (d === 0) tie += q; }
    return p + tie * extras;
  }
  function preOdds(g) { var pre = preElo(g); return pre ? 1 / (1 + Math.pow(10, (pre[1] - pre[0]) / 400)) : 0.5; }
  var edgeCache = {};
  // The scoring nudge e (away scores x(1+e), home x(1-e)) that makes a fresh nine-inning game match the Elo odds p0.
  function edgeFor(p0) {
    var key = p0.toFixed(3);
    if (edgeCache[key] !== undefined) return edgeCache[key];
    var lo = -0.6, hi = 0.6, ex = 0.5 + (p0 - 0.5) * 0.3;
    for (var k = 0; k < 18; k++) { var m = (lo + hi) / 2; if (awayWins(0, runsDist(9, HALF * (1 + m), null), runsDist(9, HALF * (1 - m), null), ex) < p0) lo = m; else hi = m; }
    return (edgeCache[key] = (lo + hi) / 2);
  }
  var HALF = A0 / (1 - RHO);
  /** The away team's chance of winning, 0..1. */
  function winChance(g, st) {
    var p0 = preOdds(g), cur = st.current;
    if (!st.started || !cur) return p0;
    var e = edgeFor(p0), ex = 0.5 + (p0 - 0.5) * 0.3, last = Math.max(9, cur.i);
    var bits = (cur.bs[0] >= 0 ? 1 : 0) + (cur.bs[1] >= 0 ? 2 : 0) + (cur.bs[2] >= 0 ? 4 : 0), re = RE[bits][Math.min(2, cur.o)] / 0.48 * HALF;
    var awayFull = last - cur.i, homeFull = last - cur.i + (cur.b === 0 ? 1 : 0);
    var aw = runsDist(awayFull, HALF * (1 + e), cur.b === 0 ? re * (1 + e) : null), hm = runsDist(homeFull, HALF * (1 - e), cur.b === 1 ? re * (1 - e) : null);
    return Math.min(0.995, Math.max(0.005, awayWins(st.away - st.home, aw, hm, ex)));
  }
  // The colour a card shows behind its win bar: the page's stripe colour with 15% of the home team's (see .game.tinted).
  function cardColor(homeT) {
    var base = document.documentElement.style.getPropertyValue("--stripe").trim() || "#ffffff";
    return homeT && homeT.primary ? window.Prefs.mix(base, homeT.primary, 0.15) : base;
  }
  function winBar(g, st) {
    if (!preElo(g)) return "";
    var p = st.final ? preOdds(g) : winChance(g, st), a = Math.round(p * 100), A = B.byId(g.away.id), H = B.byId(g.home.id), bg = cardColor(H);
    var aw = st.final && st.away > st.home, hw = st.final && st.home > st.away;
    function side(t, id, pct, won, right) {
      var code = esc(t ? t.code : id), emo = t && t.emoji ? esc(t.emoji) : "", ck = won ? " ✅" : "";
      return '<span class="wside' + (right ? " r" : "") + '">' + (right ? pct + "% " + code + " " + emo + ck : ck.trim() + (ck ? " " : "") + emo + " " + code + " " + pct + "%") + "</span>";
    }
    return '<div class="winbar' + (st.final ? " pre" : "") + '" title="' + (st.final ? "Pre-game odds (Elo)" : "Win chance") + '">' + side(A, g.away.id, a, aw, false) +
      '<span class="wtrack"><i style="width:' + a + "%;background:" + esc(A && A.primary ? B.visible(A.primary, bg) : "var(--muted)") + '"></i><i style="background:' + esc(H && H.primary ? B.visible(H.primary, bg) : "var(--line)") + '"></i></span>' +
      side(H, g.home.id, 100 - a, hw, true) + "</div>";
  }

  function upsetBanner(u, st) {
    if (!u) return "";
    var who = esc(u.lead.n) + " (" + u.leadElo + ")", them = esc(u.trail.n) + " (" + u.trailElo + ")";
    return '<div class="upset' + (u.final ? " done" : "") + '" role="status"><b>' + (u.final ? "🚨 Upset!" : "🚨 Upset alert") + "</b> " +
      (u.final ? who + " beat " + them + ", " + u.gap + " Elo points the underdog." : who + " lead " + them + " in the " + ordinal(st.current.i) + ". They were " + u.gap + " Elo points the underdog.") + "</div>";
  }

  // Head to head, beside the batter and pitcher: this batter against this pitcher in every game so far (earlier games from
  // data/elo.json, plus this game's plate appearances up to now), and the two teams' record against each other before today's game.
  var PAS = { K: 1, BB: 1, "1B": 1, "2B": 1, "3B": 1, HR: 1, GO: 1, FO: 1, DP: 1, FC: 1 };
  // Each team's record this season on this weekday, in this time block, and both together (before today's first pitch).
  function dayTime(rec, ca, ch) {
    if (!rec) return "";
    var labels = [rec.day + "s", rec.tod, rec.day + " " + rec.tod];
    return labels.map(function (lbl, i) {
      return '<div class="h2hrow"><span class="h2hk">' + esc(lbl) + "</span><b><span class=\"nb\">" + esc(ca) + " " + rec.a[i][0] + "-" + rec.a[i][1] + "<i class=\"sep\"> ·</i></span> <span class=\"nb\">" + esc(ch) + " " + rec.h[i][0] + "-" + rec.h[i][1] + "</span></b></div>";
    }).join("");
  }

  // Batter i against the pitcher on the mound: earlier games from data/elo.json plus this game's plate appearances so far.
  // Sits at the right of the batter's and on-deck batter's names in the matchup box.
  function batterVsPitcher(g, st, cur, i) {
    var hh = elo && elo.h2h && elo.h2h[g.k];
    if (!hh || !g.I || i < 0) return "";
    var bid = g.I[i], pid = g.I[cur.p], l = (hh.bvp[bid + ">" + pid] || [0, 0, 0, 0, 0]).slice();
    st.done.forEach(function (e) {
      if (!PAS[e.r] || g.I[e.h] !== bid || g.I[e.p] !== pid) return;
      if (e.r !== "BB") l[0]++;
      if (e.r === "1B" || e.r === "2B" || e.r === "3B" || e.r === "HR") l[1]++;
      if (e.r === "HR") l[2]++;
      if (e.r === "K") l[3]++;
      if (e.r === "BB") l[4]++;
    });
    var t;
    if (l[0] + l[4] === 0) t = "First meeting";
    else {
      var avg = l[0] ? (l[1] / l[0]).toFixed(3).replace(/^0/, "") : ".000";
      t = l[1] + "-for-" + l[0] + (l[2] ? ", " + l[2] + " HR" : "") + (l[3] ? ", " + l[3] + " K" : "") + (l[4] ? ", " + l[4] + " BB" : "") + " (" + avg + ")";
    }
    return '<span class="bvp" title="Against this pitcher, every game so far">vs pitcher: <b>' + esc(t) + "</b></span>";
  }

  // The pitcher on the mound, at the right of his name in the matchup box: win-loss record this season (regular season, finished
  // games only), then his strikeouts and pitches in this game so far, counting each pitch of the current at-bat as it shows.
  function pitcherLine(g, st, cur) {
    var k = 0, n = 0, rec = "";
    st.done.forEach(function (e) {
      if (e.p !== cur.p || !PAS[e.r]) return;
      if (e.r === "K") k++;
      n += e.pc ? e.pc.length : 0;
    });
    if (cur.pc) for (var i = 0; i < cur.pc.length && !(cur.pt && cur.pt[i] > st.tick); i++) n++;
    if (pitching && day && day.season) {
      var c = {}, team = cur.b === 0 ? g.home : g.away, num = g.N && g.N[cur.p], w = 0, l = 0;
      pitching.header.forEach(function (h, j) { c[h] = j; });
      pitching.rows.forEach(function (r) {
        if (r[c.Scope] !== "Season " + day.season || r[c.Phase] !== "Regular" || r[c.Player] !== g.P[cur.p]) return;
        // Two pitchers can share a name: go by team, or by jersey number in the exhibitions, where they play for another team.
        if (g.x ? r[c["#"]] !== num : r[c.Team] !== team.n) return;
        w += r[c.W] || 0; l += r[c.L] || 0;
      });
      rec = "season: <b>" + w + "-" + l + "</b> · ";
    }
    return '<span class="bvp" title="Win-loss record this season, before this game. Strikeouts and pitches in this game so far.">' + rec + "today: <b>" + k + " K, " + n + (n === 1 ? " pitch" : " pitches") + "</b></span>";
  }

  function headToHead(g, st, cur) {
    var hh = elo && elo.h2h && elo.h2h[g.k];
    if (!hh || !g.I) return "";
    function emo(id) { var t = B.byId(id); return t && t.emoji ? esc(t.emoji) + " " : ""; }
    var A = B.byId(g.away.id), H = B.byId(g.home.id), ca = A ? A.code : g.away.id, ch = H ? H.code : g.home.id, w = hh.t, teams;
    if (w[0] + w[1] === 0) teams = "First Meeting";
    else if (w[0] === w[1]) teams = "Tied " + w[0] + "-" + w[1];
    else teams = (w[0] > w[1] ? emo(g.away.id) + esc(ca) : emo(g.home.id) + esc(ch)) + " leads " + Math.max(w[0], w[1]) + "-" + Math.min(w[0], w[1]);
    // On phones in the focus view the records fold away under a "Head to head" button (closed to start); elsewhere it is a plain label.
    return '<div class="h2h' + (h2hOpen ? "" : " shut") + '"><button type="button" class="lbl h2hbtn" aria-expanded="' + String(h2hOpen) + '">Head to head<span class="h2harrow" aria-hidden="true">' + (h2hOpen ? " ▾" : " ▸") + '</span></button><div class="h2hrows">' +
      '<div class="h2hrow"><span class="h2hk">' + esc(ca) + " vs " + esc(ch) + " all-time</span><b>" + teams + "</b></div>" + dayTime(hh.rec, ca, ch) + "</div></div>";
  }

  // Each team's pitcher in a finished game, with H, R, ER, BB, K and pitches (every run is earned in this league).
  var HITS = { "1B": 1, "2B": 1, "3B": 1, HR: 1 };
  function finalPitching(g, st) {
    var side = [null, null];
    st.done.forEach(function (e) {
      if (!PAS[e.r] && !e.pc) return;
      var k = e.b === 0 ? 1 : 0, P = side[k] || (side[k] = { p: e.p, h: 0, r: 0, bb: 0, k: 0, pc: 0 });
      if (HITS[e.r]) P.h++;
      if (e.r === "BB") P.bb++;
      if (e.r === "K") P.k++;
      P.r += e.sc || 0; P.pc += e.pc ? e.pc.length : 0;
    });
    function emo(id) { var t = B.byId(id); return t && t.emoji ? esc(t.emoji) + " " : ""; }
    var rows = [[g.away.id, side[0]], [g.home.id, side[1]]].map(function (x) {
      var P = x[1];
      if (!P) return "";
      return '<div class="h2hrow"><span class="h2hk">' + emo(x[0]) + esc(pn(g, P.p)) + "</span><b>" + P.h + " H · " + P.r + " R · " + P.r + " ER · " + P.bb + " BB · " + P.k + " K · " + P.pc + " pitches</b></div>";
    }).join("");
    return '<div class="h2h pitfinal"><span class="lbl">⚾ Pitching</span>' + rows + "</div>";
  }

  /** The batting team's next batter after the one at the plate, from what has happened so far: whoever followed this batter last
   *  time through the order, or else the team's batting order on the Rosters page. Never looks at plays still to come. */
  function onDeck(g, st, cur) {
    var seq = [];
    st.done.forEach(function (e) { if (e.b === cur.b && e.r !== "SB" && e.r !== "CS" && e.r !== "EVENT" && seq[seq.length - 1] !== e.h) seq.push(e.h); });
    for (var i = seq.length - 2; i >= 0; i--) if (seq[i] === cur.h) return seq[i + 1];
    // First time through: the eight fielders in Rosters order, then the team's own pitcher bats 9th (the one seen pitching for it today).
    var order = orders[cur.b === 0 ? g.away.id : g.home.id];
    if (!order || !order.length) return -1;
    var at = order.indexOf(g.P[cur.h]);
    if (at < 0) return g.P.indexOf(order[0]);
    if (at < order.length - 1) return g.P.indexOf(order[at + 1]);
    var own = -1;
    st.done.concat([cur]).forEach(function (e) { if (e.b !== cur.b) own = e.p; });
    return own;
  }

  /** ⚾ after a batter who is one of the league's pitchers (any rotation spot), or who has pitched for his own team today. */
  function pitcherMark(g, st, cur, i) {
    var own = g.P[i] && pitchers[g.P[i]];
    if (!own) st.done.concat([cur]).forEach(function (e) { if (e.b !== cur.b && e.p === i) own = true; });
    return own ? ' <span class="pmark" title="Pitcher" aria-label="Pitcher">⚾</span>' : "";
  }

  // ---- Walk-up songs ------------------------------------------------------------------------------------
  // The batter's song sits under his name: the title opens YouTube, 🔊 Play plays it in a small YouTube player in the corner.
  // The player sits outside the cards (they are redrawn every second) and loads only once Play is pressed.
  var songOn = null; // name of the player whose song is on
  function songLine(g, cur) {
    if (!anySongs) return "";
    var name = g.P[cur.h], s = songs[name];
    // An empty line keeps the card the same height when a batter has no song.
    if (!s) return '<div class="song"></div>';
    var href = s.yt ? "https://www.youtube.com/watch?v=" + encodeURIComponent(s.yt) + (s.start ? "&t=" + Number(s.start) + "s" : "") : "";
    var on = songOn === name;
    return '<div class="song"><span aria-hidden="true">🎵</span>' +
      (href ? '<a href="' + esc(href) + '" target="_blank" rel="noopener" title="' + esc(s.title) + ' (opens YouTube)">' + esc(s.title) + "</a>" : '<span class="stitle" title="' + esc(s.title) + '">' + esc(s.title) + "</span>") +
      (href && focusable ? '<button type="button" class="songbtn" data-song="' + esc(name) + '" aria-pressed="' + String(on) + '" aria-label="' + esc((on ? "Stop " : "Play ") + s.title) + '">' + (on ? "🔇 Stop" : "🔊 Play") + "</button>" : "") + "</div>";
  }
  function playSong(name) {
    var old = document.getElementById("songdock"), s = name && songs[name];
    if (old) old.parentNode.removeChild(old);
    songOn = s && s.yt ? name : null;
    if (songOn) {
      var dock = document.createElement("section");
      dock.id = "songdock";
      dock.setAttribute("aria-label", "Walk-up song");
      dock.innerHTML = '<div class="sdhead"><span>🎵 <b>' + esc(name) + "</b> · " + esc(s.title) + '</span><button type="button" title="Stop the song" aria-label="Stop the song">✕</button></div>' +
        '<iframe title="' + esc(s.title + " on YouTube") + '" src="https://www.youtube-nocookie.com/embed/' + encodeURIComponent(s.yt) + "?autoplay=1&playsinline=1&rel=0" + (s.start ? "&start=" + Number(s.start) : "") +
        '" allow="autoplay; encrypted-media; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin"></iframe>';
      dock.querySelector("button").addEventListener("click", function () { playSong(null); });
      document.body.appendChild(dock);
    }
    lastHtml = ""; draw();
  }

  // The team's emoji sits in a small box of its secondary colour, so it stands out on the primary-coloured bar.
  function named(id, n) {
    var t = B.byId(id), html = B.label(n);
    if (!t || !t.emoji || !t.secondary || B.colorblind()) return html;
    var e = esc(t.emoji);
    return html.indexOf(e + " ") === 0 ? '<span class="logo" style="background:' + esc(t.secondary) + '">' + e + "</span> " + html.slice(e.length + 1) : html;
  }

  function watch(g, now) {
    var series = seriesScore(g, now);
    var st = stateAt(g, now), sx = statusOf(g, st, now), cur = st.current, pre = preElo(g), up = upset(g, st);
    // Each team's record (the standings as published; a game in progress is not in them yet).
    function tElo(k) { var r = recOf(k === 0 ? g.away.id : g.home.id); return r ? '<span class="telo" title="Record">' + esc(r) + "</span>" : ""; }
    // While a game is on, 🏏 and ⚾ sit beside the team names.
    var batId = cur ? (cur.b === 0 ? g.away.id : g.home.id) : "", batT = batId && B.byId(batId);
    // The card is tinted with the home team's colour (its ballpark), for the whole game.
    var homeT = B.byId(g.home.id);
    // ...and both teams' emoji tiled faintly, in grey, behind the scoreboard and plays: diagonal stripes, away and home in turn,
    // each emoji tilted, as an SVG background.
    var awayT = B.byId(g.away.id), ea = awayT && awayT.emoji, eh = homeT && homeT.emoji;
    function glyph(e, x, y, r, z) { return '<text x="' + x + '" y="' + y + '" font-size="' + z + '" transform="rotate(' + r + " " + x + " " + y + ')">' + e + "</text>"; }
    // A checkerboard of the two teams, turned askew: a square lattice tilted about 18° (steps of (3,1) and (-1,3) units), so it
    // still repeats seamlessly on a 250px tile; away and home alternate like the squares of a checkerboard. Each emoji is drawn
    // with its copies one tile over, so the ones near an edge join up across tiles.
    var U = 25, P = 10 * U, CELLS = [];
    for (var ci = -4; ci <= 4; ci++) for (var cj = -4; cj <= 4; cj++) {
      var px = ((3 * ci - cj) * U % P + P) % P, py = ((ci + 3 * cj) * U % P + P) % P;
      if (!CELLS.some(function (c) { return c[0] === px && c[1] === py; })) CELLS.push([px, py, ((ci + cj) % 2 + 2) % 2]);
    }
    function tileOf(op) {
      var body = "";
      CELLS.forEach(function (c) {
        var e = c[2] ? eh || ea : ea || eh;
        for (var dx = -P; dx <= P; dx += P) for (var dy = -P; dy <= P; dy += P) body += glyph(e, c[0] + dx + U / 2, c[1] + dy + U / 2, c[2] ? -18 : 14, 44);
      });
      return "url(&quot;data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="' + P + '" height="' + P + '"><filter id="g"><feColorMatrix type="saturate" values="0"/></filter>' +
        '<g filter="url(#g)" opacity="' + op + '" text-anchor="middle" dominant-baseline="central">' + body + "</g></svg>").replace(/'/g, "%27") + "&quot;)";
    }
    var tile = ea || eh ? "--tile-l:" + tileOf(0.2) + ";--tile-d:" + tileOf(0.08) : "";
    var tint = homeT && homeT.primary ? ' style="--tint:' + esc(homeT.primary) + (tile ? ";" + tile : "") + '"' : "";
    function role(b) { return cur ? '<span class="role" aria-label="' + (cur.b === b ? "batting" : "pitching") + '">' + (cur.b === b ? "🏏" : "⚾") + "</span>" : ""; }
    function emo(id) { var t = B.byId(id); return t && t.emoji ? esc(t.emoji) + " " : ""; }
    var h = '<section class="game' + (B.isFollowed(g.away.id, g.home.id) ? " followed-card" : "") + (tint ? " tinted" : "") + (up ? " upset-card" : "") + (focusable && st.final ? " finished" : "") + '"' + tint + ' data-k="' + esc(g.k) + '" aria-label="' + esc(g.away.n + " at " + g.home.n) + '">' +
      (focusable ? '<button type="button" class="focusbtn" data-focus="' + esc(g.k) + '" aria-pressed="' + String(focusK === g.k) + '" title="' + (focusK === g.k ? "Show all games" : "Show only this game") + '">' + (focusK === g.k ? "✕" : "⛶") + "</button>" : "") +
      (focusable && window.BoxScore && st.started ? '<button type="button" class="boxbtn" data-box="' + esc(g.k) + '" title="Box score" aria-label="Box score">📊</button>' : "") +
      '<div class="board">' + (g.x ? '<div class="evtag">' + (g.x === "Toilet Bowl" ? "🚽 " : "🌟 ") + esc(g.x) + " · exhibition</div>" : "") + upsetBanner(up, st);
    h += '<div class="scorehead"><div class="teams">' +
      '<div class="teamrow' + (cur && cur.b === 0 ? " bat" : "") + '" style="' + B.cardStyle(g.away.id) + '"><span>' + seeded(g.away.id, named(g.away.id, g.away.n)) + tElo(0) + role(0) + "</span><span>" + (st.started ? st.away : "–") + "</span></div>" +
      '<div class="teamrow' + (cur && cur.b === 1 ? " bat" : "") + '" style="' + B.cardStyle(g.home.id) + '"><span>' + seeded(g.home.id, named(g.home.id, g.home.n)) + tElo(1) + role(1) + "</span><span>" + (st.started ? st.home : "–") + "</span></div>" +
      '<div class="inning' + (sx.live ? " on" : "") + '">' + (sx.live ? '<b class="livemark">● LIVE</b> ' : "") + esc(sx.text) + (series ? " · " + esc(series) : "") + "</div></div></div>";
    var field = "";
    if (cur) {
      var c = countAt(cur.pc, cur.pt, st.tick);
      // The bases and the count: in the scoreboard on phones, above the plays from 800px (live.css shows one of the two copies).
      field = diamond(cur.bs, batT && batT.primary, plateFlash(g, st, now)) +
        '<div class="counts"><span>Balls</span>' + lamps(3, c.b) + "<span>Strikes</span>" + lamps(2, c.s) + "<span>Outs</span>" + lamps(2, cur.o, "out") + "</div>";
      h += '<div class="sit">' + field +
        '<div class="matchup"><span class="lbl">⚾ Pitching</span><b class="hasbvp"><span>' + emo(cur.b === 0 ? g.home.id : g.away.id) + esc(pn(g, cur.p)) + playerElo(g, cur.p) + "</span>" + (focusable ? pitcherLine(g, st, cur) : "") + "</b>" +
          '<span class="lbl">🏏 Batting</span><b class="hasbvp"><span>' + emo(batId) + esc(pn(g, cur.h)) + pitcherMark(g, st, cur, cur.h) + playerElo(g, cur.h) + "</span>" + batterVsPitcher(g, st, cur, cur.h) + "</b>" + songLine(g, cur) +
          (function () { var d = onDeck(g, st, cur); return d >= 0 && d !== cur.h ? '<span class="lbl odlbl">🔜 On deck</span><b class="ondeck hasbvp"><span>' + emo(batId) + esc(pn(g, d)) + pitcherMark(g, st, cur, d) + "</span>" + batterVsPitcher(g, st, cur, d) + "</b>" : ""; })() +
          "</div>" + headToHead(g, st, cur) + "</div>";
    }
    // A finished game keeps its pitchers (one per team) and their lines, where the head to head sat during the game.
    if (st.final && st.started) h += '<div class="sit finalsit">' + finalPitching(g, st) + "</div>";
    // Box score by inning, for the innings begun.
    var innings = Math.max(0, Math.max.apply(null, [0].concat(st.done.map(function (e) { return e.i; }), cur ? [cur.i] : [])));
    if (innings > 0) {
      var runs = { 0: {}, 1: {} };
      st.done.forEach(function (e) { runs[e.b][e.i] = (runs[e.b][e.i] || 0) + e.sc; });
      h += '<div class="linescore"><table><thead><tr><th class="l"></th>';
      for (var i = 1; i <= innings; i++) h += "<th>" + i + "</th>";
      h += "<th>R</th></tr></thead><tbody>";
      [[g.away.n, 0, st.away, g.away.id], [g.home.n, 1, st.home, g.home.id]].forEach(function (t) {
        // Team emoji, then the full name; phones show the team code instead, so all the innings fit.
        var lt = B.byId(t[3]);
        h += '<tr><td class="l">' + emo(t[3]) + '<span class="lsname">' + esc(t[0]) + '</span><span class="lscode">' + esc(lt && lt.code ? lt.code : t[0]) + "</span></td>";
        for (var j = 1; j <= innings; j++) h += "<td>" + (runs[t[1]][j] === undefined ? (cur && (cur.i > j || (cur.i === j && cur.b >= t[1])) || st.final ? 0 : "") : runs[t[1]][j]) + "</td>";
        h += "<td><b>" + t[2] + "</b></td></tr>";
      });
      h += "</tbody></table></div>";
    }
    h += "</div>";
    // Feed, newest first.
    var lines = [], lastHalf = "";
    var all = st.done.slice();
    all.forEach(function (e, k) {
      var half = halfName(e.i, e.b);
      if (half !== lastHalf) { lines.push({ k: "head", t: half }); lastHalf = half; }
      lines = lines.concat(pitchLines(e.pc, e.pt, st.tick, true));
      var scorer = e.sc > 0 && B.byId(e.b === 0 ? g.away.id : g.home.id);
      lines.push({ k: e.sc > 0 ? "run" : "play", c: scorer && scorer.primary, t: playText(g, e, k) + (e.sc > 0 ? " " + g.away.n + " " + e.sa + ", " + g.home.n + " " + e.sh + "." + chanceSwing(g, k) : "") });
    });
    if (cur) {
      var half2 = halfName(cur.i, cur.b);
      if (half2 !== lastHalf) lines.push({ k: "head", t: half2 });
      lines = lines.concat(pitchLines(cur.pc, cur.pt, st.tick, false));
    }
    if (st.final) lines.push({ k: "final", t: "Game over. " + g.away.n + " " + st.away + ", " + g.home.n + " " + st.home + "." });
    if (!st.started) lines.push({ k: "final", t: "The game starts at " + W.time(g.s) + "." });
    h += '<div class="plays">' + winBar(g, st) + (field ? '<div class="sidesit">' + field + "</div>" : "") + '<ul class="feed">' + lines.reverse().map(function (l) { return '<li class="' + l.k + '"' + (l.c ? ' style="--rc:' + esc(l.c) + ";--rci:" + esc(B.textOn(l.c)) + '"' : "") + ">" + esc(l.t) + "</li>"; }).join("") + "</ul></div></section>";
    return h;
  }

  // ---- Playoffs: the next match of every series still open, as a greyed-out card with a countdown -------
  // The day's data already holds games not yet played, so a matchup and its start time are read from it only once the
  // games that decide them have finished on the viewer's clock.
  var ROUNDS = [["Quarterfinals", 3, 4], ["Semifinals", 5, 2], ["Final", 7, 1]];
  function upcoming(now) {
    var byKey = {}, winners = {}, out = [];
    day.games.forEach(function (g) { var p = g.k.split("|"); byKey[p[2] + "|" + p[3] + "|" + p[4]] = g; });
    ROUNDS.forEach(function (rd, r) {
      for (var i = 0; i < rd[2]; i++) {
        var teams = r ? [winners[(r - 1) + "|" + 2 * i], winners[(r - 1) + "|" + (2 * i + 1)]] : null;
        var known = !teams || (teams[0] && teams[1]), wins = {}, n = 1, g, st;
        while ((g = byKey[rd[0] + "|" + i + "|" + n]) && known && (st = stateAt(g, now)).final) {
          var w = st.away > st.home ? g.away : g.home;
          wins[w.id] = (wins[w.id] || 0) + 1; n++;
          if (wins[w.id] > rd[1] / 2) { winners[r + "|" + i] = w; g = null; break; }
        }
        if (winners[r + "|" + i] || (known && (!g || g.s <= now))) continue; // decided, or being played
        out.push({ round: rd[0], bestOf: rd[1], n: n, wins: wins, s: known ? g.s : null, teams: known ? [g.away, g.home] : teams });
      }
    });
    // Soonest first; the ones still waiting on a team keep the bracket's order.
    return out.sort(function (a, b) { return (a.s || Infinity) - (b.s || Infinity) || 0; });
  }
  /** "ATL leads 2-1", "Series tied 1-1", or "ATL wins series 3-1" once a team has `need` wins. */
  function seriesText(a, h, wins, need) {
    var wa = wins[a] || 0, wh = wins[h] || 0, lead = B.byId(wa > wh ? a : h);
    if (wa === wh) return "Series tied " + wa + "-" + wh;
    return (lead ? lead.code : "") + (Math.max(wa, wh) >= need ? " wins series " : " leads ") + Math.max(wa, wh) + "-" + Math.min(wa, wh);
  }
  /** A playoff card's series score: the games of its series before it, and this one once it is over on the viewer's clock. */
  function seriesScore(g, now) {
    if (!day || day.kind !== "playoff") return "";
    var p = g.k.split("|"), rd = ROUNDS.filter(function (r) { return r[0] === p[2]; })[0], wins = {};
    if (!rd) return "";
    day.games.forEach(function (x) {
      var q = x.k.split("|");
      if (q[2] !== p[2] || q[3] !== p[3] || +q[4] > +p[4]) return;
      var st = stateAt(x, now), w = st.away > st.home ? x.away : x.home;
      if (st.final) wins[w.id] = (wins[w.id] || 0) + 1;
    });
    return seriesText(g.away.id, g.home.id, wins, Math.floor(rd[1] / 2) + 1);
  }
  function countdown(ms) {
    var t = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60;
    return (h ? h + ":" + (m < 10 ? "0" : "") : "") + m + ":" + (s < 10 ? "0" : "") + s;
  }
  function nextCard(x, now) {
    function row(t) {
      if (!t) return '<div class="teamrow tbd"><span><span class="logo">❔</span> To Be Decided</span><span>–</span></div>';
      var r = recOf(t.id);
      return '<div class="teamrow" style="' + B.cardStyle(t.id) + '"><span>' + seeded(t.id, named(t.id, t.n)) + (r ? '<span class="telo" title="Record">' + esc(r) + "</span>" : "") + "</span><span>–</span></div>";
    }
    var a = x.teams[0], h = x.teams[1], series = x.n > 1 ? " · " + seriesText(a.id, h.id, x.wins) : "";
    var label = x.round + " · Game " + x.n + " · best of " + x.bestOf + series;
    return '<section class="game upcoming' + (x.s ? " timed" : "") + '" aria-label="' + esc("Next: " + (a ? a.n : "To Be Decided") + " at " + (h ? h.n : "To Be Decided") + ", " + label) + '"><div class="board">' +
      '<div class="teams">' + row(a) + row(h) + '<div class="inning">' + esc(label) + "</div></div></div>" +
      // No start time yet (a team is still to be decided): no timer.
      (x.s ? '<div class="cdown" role="timer"><b>⏳ ' + countdown(x.s - now) + "</b><span>Starts " + esc(W.time(x.s)) + "</span></div>" : "") + "</section>";
  }

  // Focus view: the ⛶ button on a card shows only that game, larger, until it is pressed again (or Esc), or until the game
  // leaves the page when the next round starts. Not on the game page, which shows one game anyway.
  var h2hOpen = false, focusK = null, focusable = !document.body.classList.contains("replaypage");

  // ---- Up next and Recent results ---------------------------------------------------------------------
  var NEXT = 6, RECENT = 8;
  function gameKey(g) { return g.s + "|" + g.away + "|" + g.home; }
  function idOf(n) { var t = B.byName(n); return t ? t.id : n; }
  /** The next games on the schedule, up to six, all from one match day. */
  function upNext(now) {
    var out = [], date = null;
    ((sched && sched.days) || []).forEach(function (d) {
      d.games.forEach(function (g) { var s = W.instant(d.date, g.sec); if (s > now) out.push({ s: s, date: d.date, away: g.away, home: g.home, ev: g.ev, tbd: g.tbd }); });
    });
    out.sort(function (a, b) { return a.s - b.s; });
    if (out.length) date = out[0].date;
    return out.filter(function (g) { return g.date === date; }).slice(0, NEXT);
  }
  /** The last eight finished games, newest first, leaving out the ones still up as cards. Games that just ended come from today's
   *  plays; they get their replay link once they are in the game log. */
  function recent(now, shown) {
    var out = [], seen = {};
    if (log) {
      var c = {}; log.header.forEach(function (n, i) { c[n] = i; });
      log.rows.forEach(function (r) {
        var sec = W.secOf(r[c.Start]);
        out.push({ s: W.instant(r[c.Date], sec), away: idOf(r[c.Away]), home: idOf(r[c.Home]), as: r[c["Away score"]], hs: r[c["Home score"]], href: "d=" + r[c.Date] + "&s=" + sec });
      });
    }
    out.forEach(function (g) { seen[gameKey(g)] = 1; });
    ((day && day.games) || []).forEach(function (g) {
      var st = stateAt(g, now), x = { s: g.s, away: g.away.id, home: g.home.id, as: st.away, hs: st.home };
      if (st.final && !seen[gameKey(x)]) out.push(x);
    });
    return out.filter(function (g) { return g.s <= now && !shown[gameKey(g)]; }).sort(function (a, b) { return b.s - a.s; }).slice(0, RECENT);
  }
  function sideName(id) {
    var t = B.byId(id), code = B.colorblind() ? "" : '<span class="nmcode">' + esc(t ? t.code : id) + "</span>";
    if (!t) return esc(id);
    return (t.emoji ? esc(t.emoji) + " " : "") + (B.colorblind() ? '<span class="abbr">' + esc(t.code) + "</span> " : code) + '<span class="nmfull">' + esc(t.name) + "</span>";
  }
  /** Rows of games: when, away, "@" or the score, home. The date shows whenever the list isn't all today's. */
  function rows(list, now) {
    var today = W.day(now), dated = list.some(function (g) { return W.day(g.s) !== today; });
    return '<table class="glines"><tbody>' + list.map(function (g) {
      var done = g.as !== undefined, aw = done && g.as > g.hs, hw = done && g.hs > g.as, rec = function (id) { var r = done ? "" : recOf(id); return r ? ' <span class="rec">(' + esc(r) + ")</span>" : ""; };
      return "<tr" + (B.isFollowed(g.away, g.home) ? ' class="followed"' : "") + '><td class="when">' + (dated ? "<span>" + esc(W.day(g.s)) + " · </span>" : "") + "<span>" + esc(W.time(g.s)) + "</span></td>" +
        '<td class="aw' + (aw ? " won" : "") + '">' + (g.tbd ? "Drafted that day" : sideName(g.away) + rec(g.away)) + '</td><td class="mid">' + (done ? "<b>" + g.as + "–" + g.hs + "</b>" : "@") +
        '</td><td class="hm' + (hw ? " won" : "") + '">' + (g.tbd ? esc(g.ev) : sideName(g.home) + rec(g.home) + (g.ev ? " · " + esc(g.ev) : "")) + "</td>" +
        (done ? '<td class="cam">' + (g.href ? '<a href="game.html#' + esc(g.href + "&a=" + encodeURIComponent(g.away) + "&h=" + encodeURIComponent(g.home)) + '" title="Watch this game again" aria-label="' + esc("Replay " + ((B.byId(g.away) || {}).name || g.away) + " @ " + ((B.byId(g.home) || {}).name || g.home)) + '">🎥</a>' : "") + "</td>" : "") + "</tr>";
    }).join("") + "</tbody></table>";
  }

  // Three sections, as on the sister leagues' sites: Live now (the games being played, one under the other, the followed team's
  // first), Up next and Recent results.
  function draw() {
    var now = Date.now();
    // The latest round to start stays up, finished games marked Final, until the next round starts. A game from an
    // earlier round that is still being played stays too.
    var live = [], next = Infinity, round = -Infinity;
    var games = (day && day.games) || [];
    games.forEach(function (g) { if (g.s <= now) round = Math.max(round, g.s); else next = Math.min(next, g.s); });
    games.forEach(function (g, i) {
      var st = stateAt(g, now);
      if (st.started && (g.s === round || !st.final)) live.push({ g: g, i: i, f: B.isFollowed(g.away.id, g.home.id), done: st.final });
    });
    // Games carried over from an earlier round (still being played after the next round started) stay at the top.
    live.sort(function (a, b) { return ((a.g.s === round) - (b.g.s === round)) || (a.done - b.done) || (b.f - a.f) || (a.i - b.i); });
    var playing = live.filter(function (x) { return !x.done; }).length;
    if (focusK !== null && !live.some(function (x) { return x.g.k === focusK; })) focusK = null; // the next round has started
    view.classList.toggle("focusing", focusK !== null);
    document.documentElement.classList.toggle("focusmode", focusK !== null);
    if (focusK !== null) live = live.filter(function (x) { return x.g.k === focusK; });
    var cards = live.map(function (x) { return watch(x.g, now); }).join("");
    if (focusK !== null) { html('<p class="count">Showing one game (✕ or Esc shows all)</p>' + cards); return; }
    var soon = upNext(now), shown = {};
    live.forEach(function (x) { shown[x.g.s + "|" + x.g.away.id + "|" + x.g.home.id] = 1; });
    if (soon.length) next = Math.min(next, soon[0].s);
    var nextText = next < Infinity ? (W.day(next) === W.day(now) ? "at " + W.time(next) : W.dayTime(next)) : "", past = recent(now, shown);
    var h = "<h2>Live now</h2>";
    if (playing) h += '<p class="count">' + (day.kind === "playoff" ? "Playoffs, season " : "Season ") + esc(day.season) + " · " + esc(W.day(round)) + " · " + playing + (playing === 1 ? " game" : " games") + " live" + (live.length > playing ? ", " + (live.length - playing) + " final" : "") + "</p>";
    else h += '<p class="muted none">No games are being played right now. ' + (nextText ? "The next game starts " + esc(nextText) + "." : "The next games appear here once they are scheduled.") + "</p>";
    var waiting = day && day.kind === "playoff" && W.todayET() === day.date ? upcoming(now) : [];
    // On the playoff day the greyed cards fill Up next (the schedule lists no playoff games).
    h += cards + "<h2>Up next</h2>" + (waiting.length ? '<div class="upgrid">' + waiting.map(function (x) { return nextCard(x, now); }).join("") + "</div>"
      : soon.length ? rows(soon, now) : '<p class="muted none">' + (nextText ? "The next game starts " + esc(nextText) + "." : "No more games are scheduled yet.") + "</p>");
    h += "<h2>Recent results</h2>" + (past.length ? rows(past, now) : '<p class="muted none">No games have finished yet. Results appear here as games end.</p>');
    html(h + '<p class="note">' + esc(W.note) + " The away team is always first.</p>");
  }

  // Redraws only when something changed, keeping each play list where its reader scrolled it.
  function html(h) {
    if (h === lastHtml) return;
    lastHtml = h;
    var tops = {};
    Array.prototype.forEach.call(view.querySelectorAll(".game"), function (el) { var f = el.querySelector(".feed"); if (f) tops[el.getAttribute("data-k")] = f.scrollTop; });
    view.innerHTML = h;
    Array.prototype.forEach.call(view.querySelectorAll(".game"), function (el) { var f = el.querySelector(".feed"), t = tops[el.getAttribute("data-k")]; if (f && t) f.scrollTop = t; });
    fitFocus();
  }

  // Focus view on a computer: the scoreboard side shrinks (CSS zoom on its parts) until all of it fits the window, whatever
  // the browser's bars, taskbar and display scaling leave; only the play-by-play scrolls.
  var fitZoom = 1;
  function fitFocus() {
    var board = focusK !== null && window.innerWidth >= 800 && view.querySelector(".game .board");
    if (!board) return;
    var parts = Array.prototype.slice.call(board.children), set = function (z) { parts.forEach(function (c) { c.style.zoom = z === 1 ? "" : String(z); }); };
    set(fitZoom);
    var have = board.clientHeight, need = board.scrollHeight;
    if (need > have + 1 || (fitZoom < 1 && need < have * 0.97)) {
      set(1);
      need = board.scrollHeight; have = board.clientHeight;
      fitZoom = need > have ? Math.max(0.45, Math.floor((have / need) * 100) / 100) : 1;
      set(fitZoom);
      // Zoomed text can wrap differently: step down until it really fits.
      while (fitZoom > 0.45 && board.scrollHeight > board.clientHeight + 1) { fitZoom = Math.round((fitZoom - 0.03) * 100) / 100; set(fitZoom); }
    }
  }
  window.addEventListener("resize", function () { fitZoom = 1; fitFocus(); });

  // The game page (game.html) borrows the game card to replay a finished game as it stood at the final out.
  window.LiveView = { watch: watch };
  if (document.body.classList.contains("replaypage")) return;

  window.addEventListener("prefs", function () { lastHtml = ""; draw(); });
  function setFocus(k) { focusK = k; fitZoom = 1; lastHtml = ""; draw(); window.scrollTo(0, 0); var b = view.querySelector(".focusbtn"); if (b) b.focus(); }
  view.addEventListener("click", function (e) {
    // A click on the dimmed area around the focused game (the page itself, not the card) closes the focus view.
    if (focusK !== null && e.target === view) { setFocus(null); return; }
    var sb = e.target.closest && e.target.closest(".songbtn");
    if (sb) { var who = sb.getAttribute("data-song"); playSong(songOn === who ? null : who); return; }
    var bx = e.target.closest && e.target.closest(".boxbtn");
    if (bx && day && window.BoxScore) {
      var bg = (day.games || []).filter(function (x) { return x.k === bx.getAttribute("data-box"); })[0];
      if (bg) window.BoxScore.open(bg, function () { return tickNow(bg, Date.now()); }, { playoff: day.kind === "playoff" });
      return;
    }
    var hb = e.target.closest && e.target.closest(".h2hbtn");
    if (hb && focusK !== null && window.matchMedia("(max-width: 600px)").matches) { h2hOpen = !h2hOpen; lastHtml = ""; draw(); return; }
    var b = e.target.closest && e.target.closest(".focusbtn");
    if (b) setFocus(focusK === b.getAttribute("data-focus") ? null : b.getAttribute("data-focus"));
  });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && focusK !== null) setFocus(null); });
  B.ready.then(load).then(function () { draw(); });
  setInterval(function () {
    if (Date.now() - loadedAt > 5 * 60 * 1000) load().then(draw); else draw();
  }, 1000);
})();
