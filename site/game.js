// One finished game, found in the public Game Log (data/game-log.json). The address says which game:
//   game.html#d=<date>&s=<first-pitch seconds after midnight>&a=<away team id>&h=<home team id>
// Nothing is shown for a game that is not in the Game Log, so a link can never show a result before it is public.
// When the game's play-by-play was saved (data/plays, from 2026-12-07 on), the game is shown as it stood at the final out:
// scoreboard, line score and every play, the same card as the Live games page. Older games show the final score only.
(function () {
  "use strict";
  var view = document.getElementById("view");
  var B = window.Brand;
  function esc(s) { return String(s).replace(/[&<>"']/g, function (ch) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]; }); }
  function clock(sec) { var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60); return ((h + 11) % 12 + 1) + ":" + (m < 10 ? "0" : "") + m + (h < 12 ? " AM" : " PM") + " ET"; }
  function withNo(n, name) { return (n !== null && n !== undefined && n !== "" ? "#" + esc(n) + " " : "") + esc(name); }
  function notFound() { view.innerHTML = '<p class="muted">That game is not in the game log (yet). <a href="index.html#game-log">Open the game log</a>.</p>'; }

  var q = new URLSearchParams(location.hash.replace(/^#/, ""));
  var d = q.get("d"), s = Number(q.get("s")), a = q.get("a"), h = q.get("h");
  if (!d || !a || !h || isNaN(s)) { notFound(); return; }

  B.ready.then(function () {
    var A = B.byId(a), H = B.byId(h);
    if (!A || !H) throw new Error("team");
    a = A.id; h = H.id; // a link made before a team was renamed carries its old code
    return fetch("data/game-log.json", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error("log"); return r.json(); }).then(function (t) {
      var c = {}; t.header.forEach(function (n, i) { c[n] = i; });
      var row = t.rows.filter(function (r) {
        var p = String(r[c.Start]).split(":").map(Number);
        return r[c.Date] === d && p[0] * 3600 + p[1] * 60 + (p[2] || 0) === s && r[c.Away] === A.name && r[c.Home] === H.name;
      })[0];
      if (!row) return notFound();
      document.title = A.name + " at " + H.name;
      return fetch("data/plays/" + d + "/" + s + "-" + encodeURIComponent(a) + "-" + encodeURIComponent(h) + ".json", { cache: "no-cache" })
        .then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
        .then(function (g) { show(row, c, A, H, g); });
    });
  }).catch(function () { notFound(); });

  var shown = null;
  view.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest(".boxopen");
    if (b && shown && shown[4]) window.BoxScore.open(shown[4], function () { return Infinity; }, { playoff: shown[0][shown[1].Phase] !== "Regular" });
  });
  window.addEventListener("prefs", function () { if (shown) show.apply(null, shown); });
  function show(row, c, A, H, g) {
    shown = [row, c, A, H, g];
      var round = row[c.Round] ? " · " + esc(row[c.Round]) : "";
      view.innerHTML =
        '<h2>' + B.label(A.name) + " " + esc(row[c["Away score"]]) + " at " + B.label(H.name) + " " + esc(row[c["Home score"]]) + "</h2>" +
        '<p class="muted">' + esc(row[c.Date]) + ", " + esc(clock(s)) + " · season " + esc(row[c.Season]) + round + (row[c.Innings] > 9 ? " · " + esc(row[c.Innings]) + " innings" : "") + "</p>" +
        (g && window.BoxScore ? '<p><button type="button" class="boxopen">📋 Box score</button></p>' : "") +
        (g && window.LiveView ? window.LiveView.watch(g, Infinity) : '<p class="note">The play-by-play was not saved for this game (only games from December 7, 2026 on have it).</p>') +
        "<table><thead><tr><th>Starting pitchers</th><th></th></tr></thead><tbody>" +
        "<tr><td>" + B.label(A.name) + "</td><td>" + withNo(row[c["Away starter #"]], row[c["Away starter"]]) + "</td></tr>" +
        "<tr><td>" + B.label(H.name) + "</td><td>" + withNo(row[c["Home starter #"]], row[c["Home starter"]]) + "</td></tr></tbody></table>" +
        '<p><a href="index.html#game-log">See the whole game log</a></p>';
  }
})();
