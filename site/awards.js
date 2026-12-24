// Awards page: the end-of-season awards from data/awards.json (written when a season's Final ends), newest season first, plus how
// many awards each player has won. Everything shown is already public; the Gold Glove has no runners-up and shows no ratings.
(function () {
  "use strict";
  var view = document.getElementById("view");
  var B = window.Brand;
  function esc(s) { return String(s).replace(/[&<>"']/g, function (ch) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]; }); }
  function get(f) { return fetch("data/" + f + "?t=" + Date.now(), { cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error(f); return r.json(); }); }
  function jn(n) { return n === null || n === undefined || n === "" ? "" : '<span class="jn">#' + esc(n) + "</span>"; }
  function team(name) { return B && B.label ? B.label(name) : esc(name); }
  var POS = ["C", "1B", "2B", "SS", "3B", "LF", "CF", "RF", "P"];
  var MAJOR = ["Most Valuable Player", "Bly Bloung Award", "Rookie of the Year"];

  function load(t) {
    var c = {}; t.header.forEach(function (n, i) { c[n] = i; });
    var out = {};
    t.rows.forEach(function (r) {
      var s = r[c.Season];
      (out[s] = out[s] || []).push({ award: r[c.Award], pos: r[c.Position], place: r[c.Place], player: r[c.Player], num: r[c["#"]], team: r[c.Team], plays: r[c.Plays], line: r[c.Line] });
    });
    return out;
  }

  function color(teamName) { var t = B && B.byName ? B.byName(teamName) : null; return t && t.primary ? t.primary : "var(--line)"; }

  function majorCards(rows) {
    var h = '<div class="major">';
    MAJOR.forEach(function (a) {
      if (!rows.some(function (r) { return r.award === a; }) && a === MAJOR[2]) return; // no Rookie of the Year in season 1
      var w = rows.filter(function (r) { return r.award === a && r.place === "Winner"; })[0];
      var others = rows.filter(function (r) { return r.award === a && r.place !== "Winner"; });
      if (!w) { h += '<div class="card"><div class="award">' + esc(a) + '</div><div class="who">No qualified player</div></div>'; return; }
      h += '<div class="card" style="border-top-color:' + esc(color(w.team)) + '"><div class="award">' + esc(a) + '</div><div class="who">' + jn(w.num) + esc(w.player) +
        '</div><div>' + team(w.team) + ' · ' + esc(w.plays) + '</div><div class="line">' + esc(w.line || "") + "</div>" +
        (others.length ? '<div class="also">Also: ' + others.map(function (o) { return jn(o.num) + esc(o.player) + " (" + esc(o.team) + ")"; }).join(", ") + "</div>" : "") + "</div>";
    });
    return h + "</div>";
  }

  function byPosition(rows, award, withLine) {
    var list = rows.filter(function (r) { return r.award === award && r.place === "Winner"; })
      .sort(function (a, b) { return POS.indexOf(a.pos) - POS.indexOf(b.pos); });
    if (!list.length) return '<p class="muted">None awarded.</p>';
    var h = '<div class="tablewrap"><table class="aw"><thead><tr><th>Pos</th><th>Player</th><th>Team</th>' + (withLine ? "<th>Line</th>" : "") + "</tr></thead><tbody>";
    list.forEach(function (r) { h += "<tr><td>" + esc(r.pos) + "</td><td>" + jn(r.num) + esc(r.player) + "</td><td>" + team(r.team) + "</td>" + (withLine ? "<td>" + esc(r.line || "") + "</td>" : "") + "</tr>"; });
    return h + "</tbody></table></div>";
  }

  function decorated(bySeason) {
    var tally = {};
    Object.keys(bySeason).forEach(function (s) {
      bySeason[s].forEach(function (r) {
        if (r.place !== "Winner") return;
        var k = r.player + "|" + r.team;
        var t = tally[k] = tally[k] || { player: r.player, num: r.num, team: r.team, mvp: 0, cy: 0, roy: 0, ss: 0, gg: 0, last: 0 };
        if (r.award === MAJOR[0]) t.mvp++; else if (r.award === MAJOR[1]) t.cy++; else if (r.award === MAJOR[2]) t.roy++;
        else if (r.award === "Silver Slugger") t.ss++; else if (r.award === "Gold Glove") t.gg++;
        t.last = Math.max(t.last, +s);
      });
    });
    var rows = Object.keys(tally).map(function (k) { var t = tally[k]; t.total = t.mvp + t.cy + t.roy + t.ss + t.gg; return t; })
      .sort(function (a, b) { return b.total - a.total || b.mvp - a.mvp || b.cy - a.cy || a.player.localeCompare(b.player); }).slice(0, 15);
    if (!rows.length) return "";
    var h = '<h2>Most decorated</h2><div class="tablewrap"><table class="aw"><thead><tr><th>Player</th><th>Team</th><th class="n">MVP</th><th class="n">Bly Bloung</th><th class="n">ROY</th><th class="n">Silver Slugger</th><th class="n">Gold Glove</th><th class="n">Total</th></tr></thead><tbody>';
    rows.forEach(function (t) { h += "<tr><td>" + jn(t.num) + esc(t.player) + "</td><td>" + team(t.team) + '</td><td class="n">' + t.mvp + '</td><td class="n">' + t.cy + '</td><td class="n">' + t.roy + '</td><td class="n">' + t.ss + '</td><td class="n">' + t.gg + '</td><td class="n"><b>' + t.total + "</b></td></tr>"; });
    return h + "</tbody></table></div>";
  }

  function render(bySeason) {
    var seasons = Object.keys(bySeason).map(Number).sort(function (a, b) { return b - a; });
    if (!seasons.length) {
      view.innerHTML = '<h2>Past seasons</h2><p class="muted">No awards yet. They are announced right after each season\'s Final.</p>';
      return;
    }
    var m = /s=(\d+)/.exec(location.hash), pick = m && bySeason[+m[1]] ? +m[1] : seasons[0];
    var h = '<div class="seasons">' + seasons.map(function (s) { return '<a href="#s=' + s + '"' + (s === pick ? ' class="on"' : "") + ">Season " + s + "</a>"; }).join("") + "</div>";
    var rows = bySeason[pick];
    h += "<h2>Season " + pick + " awards</h2>" + majorCards(rows);
    h += "<h3>Silver Sluggers</h3>" + byPosition(rows, "Silver Slugger", true);
    h += "<h3>Gold Gloves</h3>" + byPosition(rows, "Gold Glove", false);
    h += '<p class="note">Awards use the regular season only. Hitters need 3.1 plate appearances per team game and pitchers one inning per team game. The MVP counts runs above an average hitter (hitting only, no playoff bonus); Rookie of the Year counts runs above an average player; the Bly Bloung adds 0.3 per win over losses; Silver Sluggers go to the best OPS at each position, pitchers included (they need one plate appearance per five team games); Gold Gloves go to the best share of balls in play turned into outs (counted from Dec 9). There is no Rookie of the Year in season 1; after that only players with no earlier games are rookies.</p>';
    h += decorated(bySeason);
    view.innerHTML = h;
  }

  // ---- The race (data/award-race.json): every award's top 10 so far, or the finished season's winners and the next five ----
  var raceEl = document.createElement("section"), histEl = document.createElement("section");
  raceEl.id = "race"; view.innerHTML = ""; view.appendChild(raceEl); view.appendChild(histEl);
  var race = null, ssPos = "C", ggPos = "C";
  function raceTable(a, final) {
    var list = final ? (a.winner ? [a.winner].concat(a.finalists || []) : []) : (a.race || []);
    if (!list.length) return '<p class="muted">' + (a.key.indexOf("gg") === 0 && !final ? "Nobody qualifies yet. Fielding is counted from Dec 9." : "Nobody qualifies yet.") + "</p>";
    var cols = a.columns || [];
    var h = '<div class="tablewrap"><table class="aw race"><thead><tr><th class="n">#</th><th>Player</th><th>Team</th><th>Pos</th>' +
      cols.map(function (c, i) { return '<th class="n' + (i === 0 ? " key" : "") + '">' + esc(c) + "</th>"; }).join("") + "</tr></thead><tbody>";
    list.forEach(function (p, i) {
      var win = final && i === 0;
      h += "<tr" + (win ? ' class="winner"' : "") + '><td class="n">' + (win ? "🏆" : i + 1) + "</td><td>" + jn(p.number) + B.playerLink(p.team, p.name) + "</td><td>" + team(p.team) + "</td><td>" + esc(p.pos) + "</td>" +
        (p.values || []).map(function (v, k) { return '<td class="n' + (k === 0 ? " key" : "") + '">' + esc(v) + "</td>"; }).join("") + "</tr>";
    });
    return h + "</tbody></table></div>";
  }
  // The tentative All-Star and Toilet Bowl players (not yet split into teams): two lists side by side, one row per player.
  function eventTable(title, sub, list) {
    var h = '<div class="evlist"><h3>' + title + '</h3><p class="note">' + sub + "</p>";
    if (!list || !list.length) return h + '<p class="muted">Nobody qualifies yet.</p></div>';
    h += '<div class="tablewrap"><table class="aw race ev"><thead><tr><th>Pos</th><th>Player</th><th>Team</th><th class="n key">Value</th></tr></thead><tbody>';
    list.forEach(function (p, i) {
      h += "<tr" + (i % 2 === 0 && i ? ' class="newpos"' : "") + "><td>" + esc(p.pos) + "</td><td>" + jn(p.number) + B.playerLink(p.team, p.name) + '<div class="line">' + esc(p.line) + "</div></td><td>" + team(p.team) + '</td><td class="n key">' + esc((p.values || [])[0] || "") + "</td></tr>";
    });
    return h + "</tbody></table></div></div>";
  }
  // A time on the Eastern clock (seconds after midnight) in the viewer's own time zone.
  function at(sec, date) { return window.When.time(window.When.instant(date || window.When.todayET(), sec)); }
  // After the 1 AM draft: each event's two teams, in pick order (snake: 1, 4, 5, 8 ... for the team that picked first).
  function draftView(drafts) {
    var h = '<h2 id="events">All-Star Game and Toilet Bowl</h2><p class="note">Drafted at ' + esc(at(3600)) + ' from the regular-season stats before the last day: a coin flip picked who chose first, then a snake draft. The team that picked second is at home. These games don\'t count toward any stats, standings or Elo.</p>';
    drafts.slice().sort(function (a, b) { return b.startSec - a.startSec; }).forEach(function (d) {
      var icon = d.key === "toiletBowl" ? "🚽 " : "🌟 ", when = at(d.startSec);
      var score = d.score ? " · Final: " + esc(d.sides[0].name) + " " + d.score.away + ", " + esc(d.sides[1].name) + " " + d.score.home : " · " + when;
      h += "<h3>" + icon + esc(d.label) + score + "</h3>";
      h += '<div class="evgrid">' + d.sides.map(function (side, t) {
        var T = B && B.byId ? B.byId(side.id) : null;
        var head = (T && T.emoji ? esc(T.emoji) + " " : "") + esc(side.name) + (t === 0 ? " · picked first, bats first" : " · home");
        var rows = side.picks.map(function (p, k) {
          var overall = k * 2 + (k % 2 === 0 ? t : 1 - t) + 1;
          return '<tr><td class="n">' + overall + "</td><td>" + esc(p.pos) + "</td><td>" + jn(p.number) + B.playerLink(p.team, p.name) + '<div class="line">' + esc(p.line) + "</div></td><td>" + team(p.team) + '</td><td class="n key">' + (p.value >= 0 ? "+" : "") + Number(p.value).toFixed(1) + "</td></tr>";
        }).join("");
        return '<div class="evlist"><div class="evhead" style="' + (B && B.cardStyle ? B.cardStyle(side.id) : "") + '">' + head + '</div><div class="tablewrap"><table class="aw race ev"><thead><tr><th class="n">Pick</th><th>Pos</th><th>Player</th><th>Team</th><th class="n key">Value</th></tr></thead><tbody>' + rows + "</tbody></table></div></div>";
      }).join("") + "</div>";
    });
    return h;
  }
  function eventLists(ev, final) {
    if (!ev || final) return "";
    var when = ev.date ? window.When.day(window.When.instant(ev.date, 57600)) : "the last day of the regular season";
    var h = '<h2 id="events">Tentative All-Stars and Toilet Bowl players</h2><p class="note">If the season ended now, these players would make the two exhibition games on ' + esc(when) +
      ": the two best (or worst) qualified players at each position, hitters by MVP value and pitchers by Bly Bloung value. The lists lock at " + esc(at(3600, ev.date)) + " that day (that day's games don't count), then a coin-flip snake draft splits each list into two teams. The games don't count toward any stats, standings or Elo.</p>";
    h += '<div class="evgrid">' +
      eventTable("🌟 All-Stars", "👑 Aurum vs 🪙 Gold · " + esc(at(61200, ev.date)), ev.allStar) +
      eventTable("🚽 Toilet Bowl", "💦 Number 1 vs 💩 Number 2 · " + esc(at(57600, ev.date)), ev.toiletBowl) + "</div>";
    return h;
  }
  function posTabs(kind, picked, list) {
    return '<div class="seasons postabs" data-kind="' + kind + '">' + list.map(function (a) {
      return '<button type="button" data-pos="' + esc(a.pos) + '"' + (a.pos === picked ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"') + ">" + esc(a.pos) + "</button>";
    }).join("") + "</div>";
  }
  function drawRace() {
    if (!race || !race.season) { raceEl.innerHTML = ""; return; }
    var final = race.final, byKey = {};
    race.awards.forEach(function (a) { byKey[a.key] = a; });
    var h = "<h2>Season " + race.season + (final ? " awards" : " award race") + "</h2>" +
      '<p class="note">' + (final ? "The winners, with the next five in each race." : "The top 10 qualified players for each award so far, from the regular season. Updates as games finish.") + "</p>";
    [["mvp", race.rules.mvp], ["cy", race.rules.cy], ["roy", race.rules.roy]].forEach(function (k) {
      var a = byKey[k[0]]; if (!a) return;
      h += "<h3>" + esc(a.label) + "</h3>" + raceTable(a, final) + '<p class="note">' + esc(k[1]) + "</p>";
    });
    var ss = race.awards.filter(function (a) { return a.key.indexOf("ss-") === 0; }), gg = race.awards.filter(function (a) { return a.key.indexOf("gg-") === 0; });
    if (ss.length) {
      var s1 = ss.filter(function (a) { return a.pos === ssPos; })[0] || ss[0];
      h += "<h3>Silver Slugger</h3>" + posTabs("ss", s1.pos, ss) + raceTable(s1, final) + '<p class="note">' + esc(race.rules.ss) + "</p>";
    }
    if (gg.length) {
      var g1 = gg.filter(function (a) { return a.pos === ggPos; })[0] || gg[0];
      h += "<h3>Gold Glove</h3>" + posTabs("gg", g1.pos, gg) + raceTable(g1, final) + '<p class="note">' + esc(race.rules.gg) + "</p>";
    }
    h += '<p class="note">' + esc(race.rules.qualify) + "</p>";
    h += race.drafts && race.drafts.length ? draftView(race.drafts) : eventLists(race.events, final);
    raceEl.innerHTML = h;
  }
  raceEl.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest(".postabs button");
    if (!b) return;
    if (b.parentNode.dataset.kind === "ss") ssPos = b.dataset.pos; else ggPos = b.dataset.pos;
    drawRace();
  });
  function loadRace() { return get("award-race.json").then(function (r) { race = r; drawRace(); }).catch(function () { /* keep what is shown */ }); }
  // Team emoji come from branding.json: wait for it before the first draw, so names never show without their emoji.
  var brandReady = B && B.ready ? B.ready.catch(function () {}) : Promise.resolve();
  brandReady.then(loadRace);
  setInterval(function () { if (!document.hidden) loadRace(); }, 60000);

  // ---- Past seasons (data/awards.json) ----
  function renderHist(bySeason) { var keep = view; view = histEl; render(bySeason); view = keep; }
  var hist = null;
  window.addEventListener("prefs", function () { if (race) drawRace(); if (hist) renderHist(load(hist)); });
  brandReady.then(function () { return get("awards.json"); }).then(function (t) { hist = t; renderHist(load(t)); window.addEventListener("hashchange", function () { renderHist(load(t)); }); })
    .catch(function () { histEl.innerHTML = '<p class="muted">The awards could not be loaded.</p>'; });
})();
