// Standings page: the table as it stands (data/standings.json plus streak and last 10 from data/team-records.json) and one
// card of results per match day (data/schedule.json for the games, data/game-log.json for the scores). Nothing here is computed from anything that is not already public.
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
      (d ? ' <span class="trend ' + (d > 0 ? "up" : "down") + '">' + (d > 0 ? "▲" : "▼") + Math.abs(d) + "</span>" : "") + "</td>";
  }

  function table(st, rec, elo) {
    var c = {}; st.header.forEach(function (n, i) { c[n] = i; });
    var form = {};
    if (rec) {
      var r = {}; rec.header.forEach(function (n, i) { r[n] = i; });
      rec.rows.forEach(function (row) { if (row[r.Scope] === "Career" && row[r.Phase] === "Regular") form[row[r.Team]] = { streak: row[r.Streak], last10: row[r["Last 10"]] }; });
    }
    var h = '<div class="tablewrap"><table class="stand"><thead><tr><th>Rank</th><th class="l">Team</th><th>W</th><th>L</th><th>PCT</th><th>RS</th><th>RA</th><th>Diff</th><th>Streak</th><th>Last 10</th>' + (elo ? "<th>Elo</th>" : "") + '</tr></thead><tbody>';
    var ncol = 10 + (elo ? 1 : 0);
    st.rows.forEach(function (row, n) {
      // The top 8 make the playoffs: a line under 8th place.
      if (n === 8) h += '<tr class="cut"><td colspan="' + ncol + '"><span>🎟️ Playoff line</span></td></tr>';
      var t = row[c.Team], f = form[t] || {}, d = row[c.Diff];
      h += "<tr" + (B.isFollowed(t) ? ' class="followed"' : "") + "><td>" + esc(row[c.Rank]) + '</td><td class="l">' + B.label(t) + "</td><td>" + esc(row[c.W]) + "</td><td>" + esc(row[c.L]) + "</td><td>" +
        esc(pct(row[c.W], row[c.L])) + "</td><td>" + esc(row[c.RS]) + "</td><td>" + esc(row[c.RA]) + "</td><td>" + (d > 0 ? "+" + d : esc(d)) + "</td><td>" +
        esc(f.streak || "") + "</td><td>" + esc(f.last10 || "") + "</td>" + (elo ? eloCell(elo, t) : "") + "</tr>";
    });
    return h + "</tbody></table></div>";
  }

  var loaded = null;
  function show(r) {
    view.innerHTML = "<h2>Standings</h2>" + table(r[0], r[1], r[3]) +
      '<p class="note">Standings carry over between seasons: each home-versus-away matchup keeps its most recent result. Streak and last 10 count every regular-season game played.' +
      (r[3] ? " Elo is a lifetime rating that never resets: every team started at 1500, and every game, playoffs included, moves the winner up and the loser down by up to 20 points, more for beating a stronger team. The arrow is the change over the team’s last 7 games." : "") + "</p>" +
      "<h2>Results by match day</h2>" + DayCards.render(r[2], r[4]) +
      '<p class="note">Away team on the left, home team on the right. The winner is in bold on a tint of its own colour; – means the game has not finished yet. Press 🎥 to watch a game again: final score, line score and every play. Hide tucks a day away on this device.</p>';
  }
  window.addEventListener("prefs", function () { if (loaded) show(loaded); });

  B.ready.then(function () {
    return Promise.all([get("standings.json"), get("team-records.json").catch(function () { return null; }), get("schedule.json"), get("elo.json").catch(function () { return null; }), get("game-log.json").catch(function () { return null; })]);
  }).then(function (r) {
    loaded = r;
    show(r);
  }).catch(function () { view.innerHTML = '<p class="muted">The standings are not available yet. They appear once the league has started.</p>'; });
})();
