// Box score pop-out: batters, pitchers and game notes for one game, worked out from its saved plays (the same game data the
// live page and the 🎥 replay page use). Tabs for each team and one with both. On the live page it shows the game as far as
// it has been played and keeps itself up to date. Season AVG, OPS and ERA come from data/batting.json and data/pitching.json,
// positions from data/roster.json. Needs branding.js (window.Brand).
(function () {
  "use strict";
  var B = window.Brand;
  function esc(s) { return String(s).replace(/[&<>"']/g, function (ch) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]; }); }
  var ORD = ["1st", "2nd", "3rd"];
  function ordinal(n) { return n <= 3 ? ORD[n - 1] : n + "th"; }
  var HITS = { "1B": 1, "2B": 1, "3B": 1, HR: 1 };

  // ---- Season lines, positions --------------------------------------------------------------------------------
  var ctx = null, ctxP = null;
  function getJson(f) { return fetch("data/" + f + "?t=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); }
  function loadCtx() {
    if (ctxP) return ctxP;
    ctxP = Promise.all([getJson("batting.json"), getJson("pitching.json"), getJson("roster.json")]).then(function (r) {
      ctx = { bat: r[0], pit: r[1], pos: {} };
      if (r[2]) r[2].teams.forEach(function (t) { t.players.forEach(function (p) { ctx.pos[t.id + "|" + p.name] = p.pos; }); });
      return ctx;
    });
    return ctxP;
  }
  // The newest season line of a player on a team (regular season, or playoffs on a playoff day).
  function seasonLine(table, name, teamName, playoff, cols) {
    if (!table) return null;
    var c = {}; table.header.forEach(function (n, i) { c[n] = i; });
    var best = null, bestN = -1;
    table.rows.forEach(function (r) {
      var m = /^Season (\d+)$/.exec(r[c.Scope]);
      if (!m || r[c.Player] !== name || r[c.Team] !== teamName || (r[c.Phase] === "Regular") === !!playoff) return;
      if (+m[1] > bestN) { bestN = +m[1]; best = r; }
    });
    if (!best) return null;
    var out = {}; cols.forEach(function (k) { out[k] = best[c[k]]; });
    return out;
  }
  function rate(x, d) { return typeof x === "number" ? x.toFixed(d).replace(/^0\./, ".") : "–"; }

  // ---- The box score from the plays -------------------------------------------------------------------------
  function compute(g, tick) {
    var bat = {}, pit = {}, order = { away: [], home: [] }, pOrder = { away: [], home: [] }, notes = { away: { hr: [], blk: [] }, home: { hr: [], blk: [] } };
    function batter(i, side) { if (!bat[i]) { bat[i] = { i: i, side: side, ab: 0, r: 0, h: 0, hr: 0, rbi: 0, bb: 0, k: 0, sb: 0 }; order[side].push(i); } return bat[i]; }
    function pitcher(i, side) { if (!pit[i]) { pit[i] = { i: i, side: side, outs: 0, h: 0, r: 0, bb: 0, k: 0, hr: 0, pc: 0, blk: 0 }; pOrder[side].push(i); } return pit[i]; }
    var lead = 0, decided = null; // the play that put the eventual winner ahead for good
    var played = g.e.filter(function (e) { return e.t <= tick && e.r !== "EVENT"; });
    played.forEach(function (e, n) {
      var bs = e.b === 0 ? "away" : "home", ps = e.b === 0 ? "home" : "away";
      var P = pitcher(e.p, ps);
      P.outs += Math.max(0, e.oa - e.o);
      // The runs on a play are the lead runners (runners never pass each other), then the batter.
      var scorers = e.sr ? e.sr : e.r === "SB" && e.sc > 0 ? [e.ru] : [e.bs[2], e.bs[1], e.bs[0], e.h].filter(function (x) { return x !== undefined && x >= 0; }).slice(0, e.sc);
      scorers.forEach(function (i) { batter(i, bs).r++; });
      P.r += e.sc;
      if (e.r === "SB" || e.r === "CS") { if (e.r === "SB" && e.ru !== undefined) batter(e.ru, bs).sb++; }
      else {
        var b = batter(e.h, bs);
        if (e.r === "BB") { b.bb++; P.bb++; } else b.ab++;
        if (HITS[e.r]) { b.h++; P.h++; }
        if (e.r === "HR") {
          b.hr++; P.hr++;
          var on = e.bs.filter(function (x) { return x >= 0; }).length;
          notes[bs].hr.push({ b: e.h, p: e.p, inn: e.i, on: on });
        }
        if (e.r === "K") {
          b.k++; P.k++;
          if (e.bs[0] >= 0 && e.bs[1] >= 0 && e.bs[2] >= 0) { P.blk++; notes[bs].blk.push({ b: e.h, p: e.p, inn: e.i, outs: e.o }); }
        }
        if (e.r !== "DP") b.rbi += e.sc;
        P.pc += e.pc ? e.pc.length : 0;
      }
      var d = e.sa - e.sh, was = lead;
      lead = d > 0 ? 1 : d < 0 ? -1 : 0;
      if (lead !== was && lead !== 0) decided = { n: n, e: e, side: lead > 0 ? "away" : "home" };
      if (lead === 0) decided = null;
    });
    var last = played[played.length - 1];
    var final = !g.e.some(function (e) { return e.t > tick; });
    // Pitchers of record, once the game is over: the losing pitcher gave up the go-ahead run, the winning pitcher was his
    // team's pitcher at that moment (or the last one before it).
    var dec = {};
    if (final && decided) {
      dec[decided.e.p] = "L";
      var wSide = decided.side, w = null;
      for (var k = decided.n; k >= 0 && w === null; k--) { var x = played[k]; if ((x.b === 0 ? "home" : "away") === wSide) w = x.p; }
      if (w === null) for (var k2 = decided.n; k2 < played.length && w === null; k2++) { var y = played[k2]; if ((y.b === 0 ? "home" : "away") === wSide) w = y.p; }
      if (w !== null) dec[w] = "W";
    }
    return { bat: bat, pit: pit, order: order, pOrder: pOrder, notes: notes, dec: dec, final: final, away: last ? last.sa : 0, home: last ? last.sh : 0 };
  }

  // ---- Drawing --------------------------------------------------------------------------------------------------
  function shortName(full) { var p = String(full).split(" "); return p.length > 1 ? p.slice(1).join(" ") : full; }
  function num(g, i) { var n = g.N && g.N[i]; return n !== undefined && n >= 0 ? '<span class="bxn">#' + n + "</span> " : ""; }
  function teamOf(g, side) { return side === "away" ? g.away : g.home; }
  function tri(g, side) { var t = B.byId(teamOf(g, side).id); return t ? t.id : teamOf(g, side).id; }

  function battersTable(g, box, side, playoff) {
    var team = teamOf(g, side), t = { ab: 0, r: 0, h: 0, hr: 0, rbi: 0, bb: 0, k: 0, sb: 0 };
    var h = '<table class="bx"><thead><tr><th class="l">Batters – ' + esc(tri(g, side)) + "</th><th>AB</th><th>R</th><th>H</th><th>HR</th><th>RBI</th><th>BB</th><th>K</th><th>SB</th><th>AVG</th><th>OPS</th></tr></thead><tbody>";
    box.order[side].forEach(function (i) {
      var b = box.bat[i], name = g.P[i], pos = ctx && ctx.pos[team.id + "|" + name], s = ctx && seasonLine(ctx.bat, name, team.n, playoff, ["AVG", "OPS"]);
      Object.keys(t).forEach(function (k) { t[k] += b[k]; });
      h += '<tr><td class="l">' + num(g, i) + '<span class="bxname">' + B.playerLink(team.id, name) + "</span>" + (pos ? ' <span class="bxpos">' + esc(pos) + "</span>" : "") + "</td><td>" + b.ab + "</td><td>" + b.r + "</td><td>" + b.h + "</td><td>" + b.hr + "</td><td>" + b.rbi + "</td><td>" + b.bb + "</td><td>" + b.k + "</td><td>" + b.sb +
        '</td><td class="bxs">' + (s ? rate(s.AVG, 3) : "–") + '</td><td class="bxs">' + (s ? rate(s.OPS, 3) : "–") + "</td></tr>";
    });
    if (!box.order[side].length) h += '<tr><td class="l muted" colspan="11">No one has batted yet.</td></tr>';
    return h + '</tbody><tfoot><tr><td class="l">Totals</td><td>' + t.ab + "</td><td>" + t.r + "</td><td>" + t.h + "</td><td>" + t.hr + "</td><td>" + t.rbi + "</td><td>" + t.bb + "</td><td>" + t.k + "</td><td>" + t.sb + '</td><td></td><td></td></tr></tfoot></table>';
  }

  function pitchersTable(g, box, side, playoff) {
    var team = teamOf(g, side), t = { outs: 0, h: 0, r: 0, bb: 0, k: 0, hr: 0, pc: 0 };
    var h = '<table class="bx"><thead><tr><th class="l">Pitchers – ' + esc(tri(g, side)) + "</th><th>IP</th><th>H</th><th>R</th><th>ER</th><th>BB</th><th>K</th><th>HR</th><th>PC</th><th>ERA</th></tr></thead><tbody>";
    box.pOrder[side].forEach(function (i) {
      var p = box.pit[i], name = g.P[i], s = ctx && seasonLine(ctx.pit, name, team.n, playoff, ["ERA"]), d = box.dec[i];
      Object.keys(t).forEach(function (k) { t[k] += p[k]; });
      h += '<tr><td class="l">' + num(g, i) + '<span class="bxname">' + B.playerLink(team.id, name) + "</span>" + (d ? ' <span class="bxdec ' + (d === "W" ? "w" : "l") + '">(' + d + ")</span>" : "") + "</td><td>" + Math.floor(p.outs / 3) + "." + (p.outs % 3) + "</td><td>" + p.h + "</td><td>" + p.r + "</td><td>" + p.r + "</td><td>" + p.bb + "</td><td>" + p.k + "</td><td>" + p.hr + "</td><td>" + p.pc +
        '</td><td class="bxs">' + (s ? rate(s.ERA, 2) : "–") + "</td></tr>";
    });
    if (!box.pOrder[side].length) h += '<tr><td class="l muted" colspan="10">No pitches yet.</td></tr>';
    return h + '</tbody><tfoot><tr><td class="l">Totals</td><td>' + Math.floor(t.outs / 3) + "." + (t.outs % 3) + "</td><td>" + t.h + "</td><td>" + t.r + "</td><td>" + t.r + "</td><td>" + t.bb + "</td><td>" + t.k + "</td><td>" + t.hr + "</td><td>" + t.pc + "</td><td></td></tr></tfoot></table>";
  }

  function notesFor(g, box, side) {
    var n = box.notes[side], out = [];
    if (n.hr.length) out.push("<b>HR:</b> " + n.hr.map(function (x) {
      return esc(shortName(g.P[x.b])) + " (" + ordinal(x.inn) + " inning, " + (x.on === 3 ? "grand slam" : x.on ? x.on + " on" : "solo") + ", off " + esc(shortName(g.P[x.p])) + ")";
    }).join("; ") + ".");
    if (n.blk.length) out.push("<b>Struck out with the bases loaded:</b> " + n.blk.map(function (x) {
      return esc(shortName(g.P[x.b])) + " (" + ordinal(x.inn) + " inning, " + x.outs + " out" + (x.outs === 1 ? "" : "s") + ", by " + esc(shortName(g.P[x.p])) + ")";
    }).join("; ") + ".");
    // The pitching side's escapes: strikeouts this team's pitchers got with the bases loaded.
    var esc2 = box.pOrder[side].filter(function (i) { return box.pit[i].blk > 0; });
    if (esc2.length) out.push("<b>Bases-loaded strikeouts:</b> " + esc2.map(function (i) { return esc(shortName(g.P[i])) + " " + box.pit[i].blk; }).join(", ") + ".");
    return out.length ? '<ul class="bxnotes">' + out.map(function (x) { return "<li>" + x + "</li>"; }).join("") + "</ul>" : '<p class="bxnotes muted">No home runs or bases-loaded strikeouts.</p>';
  }

  function teamBlock(g, box, side, playoff) {
    return '<div class="bxteam">' + battersTable(g, box, side, playoff) + pitchersTable(g, box, side, playoff) + notesFor(g, box, side) + "</div>";
  }

  // ---- The pop-out ----------------------------------------------------------------------------------------------
  var pop = null, cur = null; // cur: { g, now(), playoff, tab }
  function tabBtn(id, label) { return '<button type="button" role="tab" data-bxtab="' + id + '" aria-selected="' + (cur.tab === id) + '">' + label + "</button>"; }
  function emo(id) { var t = B.byId(id); return t && t.emoji ? esc(t.emoji) + " " : ""; }
  // A team's score tag: primary colour, with the emoji logo on a block of the secondary colour at the left end.
  function tag(id, code, runs) {
    var t = B.byId(id);
    if (!t || !t.primary || B.colorblind()) return '<span class="bxtag" style="' + B.cardStyle(id) + '">' + emo(id) + esc(code) + " <b>" + runs + "</b></span>";
    return '<span class="bxtag" style="background:' + esc(t.primary) + ";color:" + B.textOn(t.primary) + '">' + (t.emoji ? '<span class="bxlogo" style="background:' + esc(t.secondary || t.primary) + '">' + esc(t.emoji) + "</span>" : "") +
      '<span class="bxcode">' + esc(code) + " <b>" + runs + "</b></span></span>";
  }
  function render() {
    if (!pop || !cur) return;
    var g = cur.g, tick = cur.now(), box = compute(g, tick);
    var status = box.final ? "Final" : g.e.length && g.e[0].t > tick ? "Not started" : "In progress";
    var head = '<div class="bxhead"><div class="bxscore">' + tag(g.away.id, tri(g, "away"), box.away) + '<span class="bxat">@</span>' + tag(g.home.id, tri(g, "home"), box.home) + '<span class="bxstatus">' + status + '</span></div><button type="button" class="bxclose" aria-label="Close the box score">✕</button></div>';
    var tabs = '<div class="bxtabs" role="tablist">' + tabBtn("away", emo(g.away.id) + '<span class="full">' + esc(teamOf(g, "away").n) + '</span><span class="short">' + esc(tri(g, "away")) + "</span>") + tabBtn("home", emo(g.home.id) + '<span class="full">' + esc(teamOf(g, "home").n) + '</span><span class="short">' + esc(tri(g, "home")) + "</span>") + tabBtn("both", '<span class="full">Both teams</span><span class="short">Both</span>') + "</div>";
    var body = cur.tab === "both" ? '<div class="bxboth">' + teamBlock(g, box, "away", cur.playoff) + teamBlock(g, box, "home", cur.playoff) + "</div>" : teamBlock(g, box, cur.tab, cur.playoff);
    var html = head + tabs + '<div class="bxbody">' + body + '</div><p class="bxfoot muted">IP: innings pitched (5.2 = five and two thirds). PC: pitches thrown. ER equals R, since the league has no errors. AVG, OPS and ERA are season figures. A W or L marks the pitchers of record.</p>';
    if (html !== cur.last) {
      var sc = pop.querySelector(".bxbody"), top = sc ? sc.scrollTop : 0;
      pop.querySelector(".bxcard").innerHTML = html; cur.last = html;
      var nb = pop.querySelector(".bxbody"); if (nb) nb.scrollTop = top;
    }
    if (box.final && cur.timer) { clearInterval(cur.timer); cur.timer = null; }
  }
  function close() {
    if (!pop) return;
    if (cur && cur.timer) clearInterval(cur.timer);
    pop.remove(); pop = null; document.documentElement.classList.remove("bxopen");
    if (cur && cur.from) try { cur.from.focus(); } catch (e) { /* gone */ }
    cur = null;
  }
  /** Opens the box score of game `g`. `now` returns the tick to show (Infinity for a finished game). */
  function open(g, now, opts) {
    opts = opts || {};
    close();
    cur = { g: g, now: now, playoff: !!opts.playoff, tab: opts.tab || "away", from: document.activeElement, last: "" };
    pop = document.createElement("div");
    pop.className = "bxpop";
    pop.innerHTML = '<div class="bxcard" role="dialog" aria-modal="true" aria-label="' + esc("Box score: " + g.away.n + " at " + g.home.n) + '" tabindex="-1"></div>';
    document.body.appendChild(pop);
    document.documentElement.classList.add("bxopen");
    render();
    pop.querySelector(".bxcard").focus();
    loadCtx().then(function () { if (cur) { cur.last = ""; render(); } });
    cur.timer = setInterval(render, 1000);
  }
  document.addEventListener("click", function (e) {
    if (!pop) return;
    if (e.target === pop || (e.target.closest && e.target.closest(".bxclose"))) { close(); return; }
    var t = e.target.closest && e.target.closest("[data-bxtab]");
    if (t && cur) { cur.tab = t.getAttribute("data-bxtab"); cur.last = ""; render(); }
  });
  document.addEventListener("keydown", function (e) { if (pop && e.key === "Escape") { e.stopPropagation(); close(); } }, true);
  window.addEventListener("prefs", function () { if (cur) { cur.last = ""; render(); } });

  window.BoxScore = { open: open, close: close, compute: compute };
})();
