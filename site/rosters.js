// Team rosters: every team's eight fielders (in batting order) and five pitchers, with career lines, from data/roster.json.
// Star ratings are in it only once season 1's first Thursday is over; before that it has `unlocksAt`, the time the page counts
// down to in the rating columns. Pitchers show their rotation spot: starters go 1 to 5 in turn.

(function () {
  "use strict";
  var B = window.Brand;
  var view = document.getElementById("view");
  var data = null, picked = null;

  function esc(s) { return String(s).replace(/[&<>"']/g, function (ch) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]; }); }
  function stars(v, label) { return '<span class="stars" style="--v:' + v + '" role="img" aria-label="' + label + " " + v + ' out of 5 stars">★★★★★</span>'; }

  function team(t) {
    var style = B.cardStyle(t.id);
    var fielders = t.players.filter(function (p) { return p.pos !== "P"; });
    var pitchers = t.players.filter(function (p) { return p.pos === "P"; });
    var un = data.unlocked, wait = !un && !!data.unlocksAt;
    // Fielders show batting, baserunning and defense; pitchers batting, baserunning and pitching (the file has only these three).
    function head(order) { return '<tr><th class="c"' + (order ? ' title="Batting order">Order' : ' title="Rotation spot: starters pitch 1 to 5 in turn">Spot') + '</th><th class="c" title="Jersey number">#</th><th>Pos</th><th>Player</th><th>Batting</th><th>Baserunning</th><th>' + (order ? "Defense" : "Pitching") + '</th><th>Career</th></tr>'; }
    function row(p) {
      var h = '<tr><td class="c">' + (p.order !== undefined ? p.order : "") + '</td><td class="c jn">' + (p.num !== undefined ? esc(p.num) : "") + "</td><td>" + esc(p.pos) + "</td><td>" + B.playerLink(t.id, p.name) + "</td>";
      if (un) h += "<td>" + stars(p.stars[0], "Batting") + "</td><td>" + stars(p.stars[1], "Baserunning") + "</td><td>" + stars(p.stars[2], p.pos === "P" ? "Pitching" : "Defense") + "</td>";
      else if (wait) h += '<td colspan="3" class="locked"><span class="lock" aria-hidden="true">🔒</span> <span data-cd>' + left() + "</span></td>";
      else h += '<td colspan="3" class="locked">Not yet</td>';
      return h + '<td class="line">' + esc(p.line || "") + "</td></tr>";
    }
    // both tables share these column widths, so the names and stars line up between the lineup and the rotation
    var cols = '<colgroup><col class="cn"><col class="cj"><col class="cp"><col class="cl"><col class="cs"><col class="cs"><col class="cs"><col class="cc"></colgroup>';
    return '<div class="teamhead" style="' + style + '">' + B.label(t.name) + "</div><div class=\"roster\">" +
      '<h2>Lineup</h2><table class="full">' + cols + "<thead>" + head(true) + "</thead><tbody>" + fielders.map(row).join("") + "</tbody></table>" +
      '<h2>Pitchers</h2><table class="full">' + cols + "<thead>" + head(false) + "</thead><tbody>" + pitchers.map(row).join("") + "</tbody></table></div>";
  }

  function teamName(t) { var b = B.byId(t.id); return b ? b.name : t.name || t.id; }

  function draw() {
    // Teams in alphabetical order by full name (Atlanta Reign first).
    var teams = data.teams.slice().sort(function (a, b) { return teamName(a).localeCompare(teamName(b)); });
    if (!picked) picked = teams.some(function (t) { return t.id === B.followed(); }) ? B.followed() : teams.length ? teams[0].id : "";
    var h = "";
    if (!data.unlocked && data.unlocksAt) {
      h += '<div class="note countdown"><span class="cdlabel">Ratings unlock in</span> <span class="cdbig" role="timer" data-cd>' + left() + "</span>" +
        '<span class="cdwhen">' + esc(when()) + ".</span></div>";
    } else if (!data.unlocked) h += '<p class="note">Star ratings are shown after season 1\'s first Thursday of games.</p>';
    h += '<div class="picker" role="group" aria-label="Teams">' + teams.map(function (t) {
      var b = B.byId(t.id);
      return '<button type="button" data-id="' + esc(t.id) + '" aria-pressed="' + (t.id === picked) + '"' + (B.isFollowed(t.id) ? ' class="star-follow" title="The team you follow"' : "") + ">" + esc((b && b.emoji ? b.emoji + " " : "") + t.id) + "</button>";
    }).join("") + "</div>";
    var t = teams.filter(function (x) { return x.id === picked; })[0];
    h += t ? team(t) : "";
    view.innerHTML = h;
  }

  // ---- The countdown to the ratings ----------------------------------------------------------------
  // The page's data only changes when the hourly job runs, so at zero it says so and checks for the new file every minute.

  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function left() {
    var ms = Date.parse(data.unlocksAt) - Date.now();
    if (ms <= 0) return "any minute now";
    var t = Math.floor(ms / 1000), d = Math.floor(t / 86400), hh = Math.floor(t % 86400 / 3600), mm = Math.floor(t % 3600 / 60), ss = t % 60;
    return (d ? d + "d " : "") + pad(hh) + "h " + pad(mm) + "m " + pad(ss) + "s";
  }
  function when() {
    var f = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
    return "Expected " + f.format(new Date(data.unlocksAt)) + ", the first site update after that day's last game";
  }
  var lastCheck = 0;
  function tick() {
    if (!data || data.unlocked || !data.unlocksAt) return;
    var text = left();
    var els = view.querySelectorAll("[data-cd]");
    for (var i = 0; i < els.length; i++) if (els[i].textContent !== text) els[i].textContent = text;
    if (Date.now() >= Date.parse(data.unlocksAt) && Date.now() - lastCheck > 60000) { lastCheck = Date.now(); load(); }
  }
  setInterval(tick, 1000);
  window.addEventListener("prefs", function () { if (data) draw(); });

  view.addEventListener("click", function (ev) {
    var b = ev.target.closest && ev.target.closest("button[data-id]");
    if (b) { picked = b.getAttribute("data-id"); location.hash = picked; draw(); }
  });

  function load() {
    return fetch("data/roster.json?t=" + Date.now(), { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error("not available yet");
      return r.json();
    }).then(function (d) {
      var first = !data;
      if (first || d.unlocked !== data.unlocked) { data = d; draw(); }
    });
  }

  B.ready.then(function () {
    var h = location.hash.replace("#", "");
    if (h) picked = h;
    return load();
  }).catch(function () {
    if (!data) view.innerHTML = '<p class="muted">The rosters are not available yet. They appear once the league has started.</p>';
  });
})();
