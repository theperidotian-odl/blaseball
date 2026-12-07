// Standings page: the table as it stands (data/standings.json plus streak and last 10 from data/team-records.json) and the grid
// of every matchup's last result (data/grid.json). Nothing here is computed from anything that is not already public.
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
    st.rows.forEach(function (row) {
      var t = row[c.Team], f = form[t] || {}, d = row[c.Diff];
      h += "<tr" + (B.isFollowed(t) ? ' class="followed"' : "") + "><td>" + esc(row[c.Rank]) + '</td><td class="l">' + B.label(t) + "</td><td>" + esc(row[c.W]) + "</td><td>" + esc(row[c.L]) + "</td><td>" +
        esc(pct(row[c.W], row[c.L])) + "</td><td>" + esc(row[c.RS]) + "</td><td>" + esc(row[c.RA]) + "</td><td>" + (d > 0 ? "+" + d : esc(d)) + "</td><td>" +
        esc(f.streak || "") + "</td><td>" + esc(f.last10 || "") + "</td>" + (elo ? eloCell(elo, t) : "") + "</tr>";
    });
    return h + "</tbody></table></div>";
  }

  // One half of a grid cell: the row team's result in one of its two games with the column team. The winning team's colours fill it.
  function half(g, rowId, colId, rowHosts) {
    var k = rowHosts ? rowId + ">" + colId : colId + ">" + rowId;
    var e = g.by[k];
    var tag = rowHosts ? "vs" : "@";
    if (!e) return '<span class="half none" title="' + esc(name(rowId) + (rowHosts ? " hosts " : " visits ") + name(colId) + ": not played yet") + '">' + tag + " ·</span>";
    var mine = rowHosts ? e[2] : e[3], theirs = rowHosts ? e[3] : e[2];
    var winner = (e[2] > e[3]) ? e[0] : e[1];
    var w = B.byId(winner), fill = w && w.primary && !B.colorblind() ? w.primary : "", ink = fill ? B.textOn(fill) : "inherit";
    var txt = (B.colorblind() ? (mine > theirs ? "W " : "L ") : "") + tag + " " + (mine > theirs ? "<b>" + mine + "</b>–" + theirs : mine + "–<b>" + theirs + "</b>");
    var tip = name(e[0]) + " " + e[2] + ", " + name(e[1]) + " " + e[3] + " (season " + e[4] + ", day " + e[5] + "). " + name(winner) + " won.";
    var style = ' style="' + (fill ? "background:" + fill + ";color:" + ink : "") + '" title="' + esc(tip) + '"';
    // A result whose game is in the game log links to that game's page (final score, line score and plays).
    if (e[6] && e[7] !== undefined) return '<a class="half" href="game.html#d=' + encodeURIComponent(e[6]) + "&s=" + e[7] + "&a=" + encodeURIComponent(e[1]) + "&h=" + encodeURIComponent(e[0]) + '"' + style + ">" + txt + "</a>";
    return '<span class="half"' + style + ">" + txt + "</span>";
  }

  function grid(g) {
    g.by = {};
    g.results.forEach(function (e) { g.by[e[0] + ">" + e[1]] = e; });
    var h = '<div class="gridwrap"><table class="grid"><thead><tr><th class="corner"></th>' +
      g.teams.map(function (id) { return '<th scope="col" title="' + esc(name(id)) + '">' + esc(emoji(id)) + "</th>"; }).join("") + "</tr></thead><tbody>";
    g.teams.forEach(function (row) {
      h += "<tr" + (B.isFollowed(row) ? ' class="followed"' : "") + '><th class="rowh" scope="row">' + B.label(name(row)) + "</th>";
      g.teams.forEach(function (col) {
        h += row === col ? '<td class="self"></td>' : '<td class="cell">' + half(g, row, col, true) + half(g, row, col, false) + "</td>";
      });
      h += "</tr>";
    });
    return h + "</tbody></table></div>";
  }

  var loaded = null;
  function show(r) {
    view.innerHTML = "<h2>Standings</h2>" + table(r[0], r[1], r[3]) +
      '<p class="note">Standings carry over between seasons: each home-versus-away matchup keeps its most recent result. Streak and last 10 count every regular-season game played.' +
      (r[3] ? " Elo is a lifetime rating that never resets: every team started at 1500, and every game, playoffs included, moves the winner up and the loser down by up to 20 points, more for beating a stronger team. The arrow is the change over the team’s last 7 games." : "") + "</p>" +
      "<h2>Last result of every matchup</h2>" + grid(r[2]) +
      '<p class="note">Each row is a team; each cell holds its two games with the team in that column, "vs" at home and "@" away, with that team’s score first. ' +
      (B.colorblind() ? "W or L says how the row team did" : "The winner’s team colours fill the result") +
      ' and the winning score is bold. A dot means that game has not been played yet. Hover over a result for the full score, or click it to see the game: final score, line score and every play.</p>';
  }
  window.addEventListener("prefs", function () { if (loaded) show(loaded); });

  B.ready.then(function () {
    return Promise.all([get("standings.json"), get("team-records.json").catch(function () { return null; }), get("grid.json"), get("elo.json").catch(function () { return null; })]);
  }).then(function (r) {
    loaded = r;
    show(r);
  }).catch(function () { view.innerHTML = '<p class="muted">The standings are not available yet. They appear once the league has started.</p>'; });
})();
