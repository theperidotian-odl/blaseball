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
  var MAJOR = ["Most Valuable Player", "Cy Young Award", "Rookie of the Year"];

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
    var h = '<h2>Most decorated</h2><div class="tablewrap"><table class="aw"><thead><tr><th>Player</th><th>Team</th><th class="n">MVP</th><th class="n">Cy Young</th><th class="n">ROY</th><th class="n">Silver Slugger</th><th class="n">Gold Glove</th><th class="n">Total</th></tr></thead><tbody>';
    rows.forEach(function (t) { h += "<tr><td>" + jn(t.num) + esc(t.player) + "</td><td>" + team(t.team) + '</td><td class="n">' + t.mvp + '</td><td class="n">' + t.cy + '</td><td class="n">' + t.roy + '</td><td class="n">' + t.ss + '</td><td class="n">' + t.gg + '</td><td class="n"><b>' + t.total + "</b></td></tr>"; });
    return h + "</tbody></table></div>";
  }

  function render(bySeason) {
    var seasons = Object.keys(bySeason).map(Number).sort(function (a, b) { return b - a; });
    if (!seasons.length) {
      view.innerHTML = '<p class="muted">No awards yet. They are announced right after each season\'s Final.</p>';
      return;
    }
    var m = /s=(\d+)/.exec(location.hash), pick = m && bySeason[+m[1]] ? +m[1] : seasons[0];
    var h = '<div class="seasons">' + seasons.map(function (s) { return '<a href="#s=' + s + '"' + (s === pick ? ' class="on"' : "") + ">Season " + s + "</a>"; }).join("") + "</div>";
    var rows = bySeason[pick];
    h += "<h2>Season " + pick + " awards</h2>" + majorCards(rows);
    h += "<h3>Silver Sluggers</h3>" + byPosition(rows, "Silver Slugger", true);
    h += "<h3>Gold Gloves</h3>" + byPosition(rows, "Gold Glove", false);
    h += '<p class="note">Awards use the regular season only. Hitters need 3.1 plate appearances per team game and pitchers one inning per team game. MVP and Rookie of the Year count runs above an average player (plus 3 for a playoff team in the MVP vote); the Cy Young adds 0.3 per win over losses; Silver Sluggers go to the best OPS at each position. The sim keeps no fielding record, so Gold Gloves are decided by hidden defensive ratings, and neither those nor any runners-up are shown. There is no Rookie of the Year in season 1; after that only players with no earlier games are rookies.</p>';
    h += decorated(bySeason);
    view.innerHTML = h;
  }

  get("awards.json").then(function (t) { render(load(t)); window.addEventListener("hashchange", function () { render(load(t)); }); })
    .catch(function () { view.innerHTML = '<p class="muted">The awards could not be loaded.</p>'; });
})();
