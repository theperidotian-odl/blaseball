// Upcoming matches: pairings and start times only, read from data/upcoming.json. No results are ever in that file.
(function () {
  "use strict";
  var el = document.getElementById("upcoming");
  if (!el || !window.Brand) return;
  var B = window.Brand;
  function esc(s) { return String(s).replace(/[&<>"']/g, function (ch) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]; }); }
  function team(id) { var t = B.byId(id); return t ? B.label(t.name) : esc(id); }
  function dateText(iso) {
    var p = iso.split("-").map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2], 12)).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });
  }
  function clock(sec) {
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
    return ((h + 11) % 12 + 1) + ":" + (m < 10 ? "0" : "") + m + " " + (h < 12 ? "AM" : "PM") + " ET";
  }
  function heading(d) {
    if (d.kind === "playoff") return "Season " + d.season + " playoffs";
    return "Season " + d.season + ", match day " + d.seasonDay;
  }
  function dayHtml(d, open) {
    var h = '<details class="updays"' + (open ? " open" : "") + "><summary><b>" + esc(dateText(d.date)) + "</b> · " + esc(heading(d)) + "</summary>";
    if (d.kind === "playoff") return h + '<p class="muted">The matchups are set by the standings and appear here when they are known.</p></details>';
    var slots = {};
    d.games.forEach(function (g) { (slots[g.sec] = slots[g.sec] || []).push(g); });
    h += "<table><thead><tr><th>Start</th><th>Away</th><th>Home</th></tr></thead><tbody>";
    Object.keys(slots).map(Number).sort(function (a, b) { return a - b; }).forEach(function (s) {
      slots[s].forEach(function (g, i) {
        h += "<tr><td>" + (i === 0 ? esc(clock(s)) : "") + "</td><td>" + team(g.away) + "</td><td>" + team(g.home) + "</td></tr>";
      });
    });
    return h + "</tbody></table></details>";
  }
  B.ready.then(function () {
    return fetch("data/upcoming.json?t=" + Date.now(), { cache: "no-store" });
  }).then(function (r) { if (!r.ok) throw new Error("none"); return r.json(); }).then(function (data) {
    if (!data.days || !data.days.length) return;
    el.innerHTML = "<h2>Upcoming matches</h2>" + data.days.map(function (d, i) { return dayHtml(d, i === 0); }).join("");
  }).catch(function () { el.innerHTML = ""; });
})();
