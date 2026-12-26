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
      '<h2>Pitchers</h2><table class="full">' + cols + "<thead>" + head(false) + "</thead><tbody>" + pitchers.map(row).join("") + "</tbody></table>" + parkBlock(t) + "</div>";
  }

  // ---- Ballpark: the home park's outfield, drawn to scale from roster.json's park (only there while ballparks are switched on) ----
  var PTS = [["lf", "LF", 135], ["lcf", "LCF", 112.5], ["cf", "CF", 90], ["rcf", "RCF", 67.5], ["rf", "RF", 45]];
  var TYPICAL = { lf: 330, lcf: 375, cf: 400, rcf: 375, rf: 330 };
  function at(d, deg) { var r = deg * Math.PI / 180; return [d * Math.cos(r), -d * Math.sin(r)]; }
  function fence(p) {
    // A smooth wall through the five points (Catmull-Rom as cubic curves), foul pole to foul pole.
    var q = PTS.map(function (x) { return at(p[x[0]], x[2]); }), d = "M" + q[0][0].toFixed(1) + "," + q[0][1].toFixed(1);
    for (var i = 0; i < 4; i++) {
      var p0 = q[Math.max(0, i - 1)], p1 = q[i], p2 = q[i + 1], p3 = q[Math.min(4, i + 2)];
      var c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6], c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
      d += " C" + [c1, c2, p2].map(function (c) { return c[0].toFixed(1) + "," + c[1].toFixed(1); }).join(" ");
    }
    return d;
  }
  function wallAt(p, i) { var w = p.wall; return [w[0], (w[0] + w[1]) / 2, w[1], (w[1] + w[2]) / 2, w[2]][i]; }
  function parkSvg(p, color) {
    var f = fence(p), lf = at(p.lf, 135), rf = at(p.rf, 45), b = at(90, 90);
    var labels = PTS.map(function (x, i) {
      var pt = at(p[x[0]] + 40 + wallAt(p, i) * 0.4, x[2]), dx = i === 0 ? -14 : i === 4 ? 14 : 0;
      return '<text x="' + (pt[0] + dx).toFixed(0) + '" y="' + (pt[1] + 8).toFixed(0) + '">' + p[x[0]] + "</text>";
    }).join("");
    // The wall is drawn as thick as it is tall: a thicker line where the wall is higher (one stroke per stretch).
    var walls = PTS.slice(0, 4).map(function (x, i) {
      var seg = { lf: p.lf, lcf: p.lcf, cf: p.cf, rcf: p.rcf, rf: p.rf }, h = (wallAt(p, i) + wallAt(p, i + 1)) / 2;
      return '<path class="wall" d="' + fenceSeg(seg, i) + '" stroke-width="' + (5 + h * 0.6).toFixed(1) + '"/>';
    }).join("");
    return '<svg class="parksvg" viewBox="-410 -480 820 500" role="img" aria-label="Outfield of ' + esc(p.name) + ": " +
      PTS.map(function (x) { return x[1] + " " + p[x[0]] + " feet"; }).join(", ") + '" style="--park:' + esc(color) + '">' +
      '<path class="grass" d="M0,0 L' + lf[0].toFixed(1) + "," + lf[1].toFixed(1) + " " + f.slice(f.indexOf("C")) + ' Z"/>' +
      '<path class="typical" d="' + fence(TYPICAL) + '"/>' +
      '<path class="foul" d="M' + lf[0].toFixed(1) + "," + lf[1].toFixed(1) + " L0,0 L" + rf[0].toFixed(1) + "," + rf[1].toFixed(1) + '"/>' +
      '<path class="infield" d="M0,0 L63.6,-63.6 L0,-127.3 L-63.6,-63.6 Z"/>' + walls +
      '<g class="dist">' + labels + "</g></svg>";
  }
  function fenceSeg(p, i) {
    var q = PTS.map(function (x) { return at(p[x[0]], x[2]); });
    var p0 = q[Math.max(0, i - 1)], p1 = q[i], p2 = q[i + 1], p3 = q[Math.min(4, i + 2)];
    var c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6], c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    return "M" + [p1, c1, c2, p2].map(function (c) { return c[0].toFixed(1) + "," + c[1].toFixed(1); }).join(" ").replace(" ", " C");
  }
  function parkBlock(t) {
    var p = t.park; if (!p) return "";
    var b = B.byId(t.id), color = (b && b.primary) || "var(--accent)", w = p.wall;
    var wall = w[0] === w[1] && w[1] === w[2] ? w[0] + " ft all the way round" : w[0] + " ft in left, " + w[1] + " ft in center, " + w[2] + " ft in right";
    return '<h2>Ballpark</h2><div class="park">' + parkSvg(p, color) + '<div class="parkinfo"><div class="parkname">' + esc(p.name) + "</div>" +
      '<table class="dims"><thead><tr>' + PTS.map(function (x) { return "<th>" + x[1] + "</th>"; }).join("") + "</tr></thead><tbody><tr>" +
      PTS.map(function (x) { return "<td>" + p[x[0]] + " ft</td>"; }).join("") + "</tr></tbody></table>" +
      '<p class="wallnote">Wall: ' + esc(wall) + '</p><p class="key"><span class="keyline" aria-hidden="true"></span> A typical park (330, 375, 400, 375, 330 ft)</p></div></div>';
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
    return "Expected " + window.When.dayTime(Date.parse(data.unlocksAt)) + ", the first site update after that day's last game";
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
