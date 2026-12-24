// Standings page: the table as it stands (data/standings.json plus streak and last 10 from data/team-records.json) and one
// graph of every team's Elo by games played (data/elo.json, see elograph.js). Nothing here is computed from anything that is not already public.
(function () {
  "use strict";
  var view = document.getElementById("view");
  var B = window.Brand;
  function esc(s) { return String(s).replace(/[&<>"']/g, function (ch) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]; }); }
  function get(f) { return fetch("data/" + f + "?t=" + Date.now(), { cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error(f); return r.json(); }); }
  function name(id) { var t = B.byId(id); return t ? t.name : id; }
  function emoji(id) { var t = B.byId(id); return t && t.emoji ? t.emoji : id; }
  function pct(w, l) { return w + l > 0 ? (w / (w + l)).toFixed(3).replace(/^0/, "") : ""; }

  // Lifetime Elo (data/elo.json): the rating now, and how far it has moved over the team's last 7 games.
  function eloCell(elo, teamName) {
    var bt = B.byName(teamName), t = bt ? bt.id : teamName;
    if (!elo || elo.teams[t] === undefined) return "<td></td>";
    var r = elo.teams[t], d = r - (elo.week[t] === undefined ? r : elo.week[t]);
    return '<td class="elo" title="Lifetime Elo. ' + (d ? (d > 0 ? "Up " : "Down ") + Math.abs(d) + " over the last 7 games." : "No change over the last 7 games.") + '">' + r +
      // The arrow sits in a fixed-width slot, so every rating lines up whether or not it moved.
      '<span class="trend' + (d ? (d > 0 ? " up" : " down") : "") + '">' + (d ? (d > 0 ? "▲" : "▼") + Math.abs(d) : "") + "</span></td>";
  }

  // `out`: ids of the teams that can no longer reach the top 8 (data/eliminated.json); their rows are shaded and carry a mark.
  function table(st, rec, elo, out) {
    var c = {}; st.header.forEach(function (n, i) { c[n] = i; });
    var form = {};
    if (rec) {
      var r = {}; rec.header.forEach(function (n, i) { r[n] = i; });
      rec.rows.forEach(function (row) { if (row[r.Scope] === "Career" && row[r.Phase] === "Regular") form[row[r.Team]] = { streak: row[r.Streak], last10: row[r["Last 10"]] }; });
    }
    var h = '<div class="tablewrap"><table class="stand"><thead><tr><th>Rank</th><th class="l">Team</th><th>W</th><th>L</th><th>PCT</th><th>RS</th><th>RA</th><th>Diff</th><th class="c">Streak</th><th class="c">Last 10</th>' + (elo ? '<th class="elo">Elo</th>' : "") + '</tr></thead><tbody>';
    var ncol = 10 + (elo ? 1 : 0);
    st.rows.forEach(function (row, n) {
      // The top 8 make the playoffs: a line under 8th place.
      if (n === 8) h += '<tr class="cut"><td colspan="' + ncol + '"><span>🎟️ Playoff line</span></td></tr>';
      var t = row[c.Team], f = form[t] || {}, d = row[c.Diff];
      var bt = B.byName(t), gone = out.indexOf(bt ? bt.id : t) >= 0;
      var cls = [B.isFollowed(t) ? "followed" : "", gone ? "out" : ""].filter(Boolean).join(" ");
      h += "<tr" + (cls ? ' class="' + cls + '"' : "") + "><td>" + esc(row[c.Rank]) + '</td><td class="l">' + B.label(t) +
        (gone ? ' <span class="outtag" title="Eliminated from the playoffs">❌<span class="outword"> Eliminated</span></span>' : "") + "</td><td>" + esc(row[c.W]) + "</td><td>" + esc(row[c.L]) + "</td><td>" +
        esc(pct(row[c.W], row[c.L])) + "</td><td>" + esc(row[c.RS]) + "</td><td>" + esc(row[c.RA]) + "</td><td>" + (d > 0 ? "+" + d : d < 0 ? "\u2212" + Math.abs(d) : esc(d)) + '</td><td class="c">' +
        esc(f.streak || "") + '</td><td class="c">' + esc(f.last10 || "") + "</td>" + (elo ? eloCell(elo, t) : "") + "</tr>";
    });
    return h + "</tbody></table></div>";
  }

  var loaded = null;
  function show(r) {
    var out = r[2] && r[2].teams ? r[2].teams : [];
    view.innerHTML = "<h2>Standings</h2>" + table(r[0], r[1], r[3], out) +
      '<p class="note">Standings carry over between seasons: each home-versus-away matchup keeps its most recent result. Streak and last 10 count every regular-season game played.' +
      (out.length ? " Shaded teams marked ❌ are eliminated from the playoffs: no results in the games left can put them in the top 8." : "") +
      (r[3] ? " Elo is a lifetime rating that never resets: every team started at 1500, and every game, playoffs included, moves the winner up and the loser down by up to 20 points, more for beating a stronger team. The arrow is the change over the team’s last 7 games." : "") + "</p>" +
      '<h2>Elo by games played</h2><div id="elograph"></div>' +
      '<p class="note">One line per team, in its own colors: its Elo after each game of the season. The dashed line is 1500, where every team started. Hover or tap the graph to see a game; press a team below to bring its line forward (your team is highlighted).</p>';
    EloGraph.render(document.getElementById("elograph"), r[3]);
  }
  window.addEventListener("prefs", function () { if (loaded) show(loaded); });

  B.ready.then(function () {
    return Promise.all([get("standings.json"), get("team-records.json").catch(function () { return null; }), get("eliminated.json").catch(function () { return null; }), get("elo.json").catch(function () { return null; })]);
  }).then(function (r) {
    loaded = r;
    show(r);
  }).catch(function () { view.innerHTML = '<p class="muted">The standings are not available yet. They appear once the league has started.</p>'; });
})();
