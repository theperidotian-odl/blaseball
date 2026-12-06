// Team rosters: every team's eight fielders and five pitchers. Star ratings, batting order, rotation and career lines come from
// data/roster.json, which holds them only after the first week of season 1 (before that, names and positions only).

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
    var un = data.unlocked;
    var head = '<tr>' + (un ? '<th class="c">#</th>' : "") + "<th>Pos</th><th>Player</th>" + (un ? '<th>Batting</th><th>Pitching</th><th>Baserunning</th><th>Defense</th><th>Career</th>' : "") + "</tr>";
    function row(p) {
      var h = "<tr>" + (un ? '<td class="c">' + p.order + "</td>" : "") + "<td>" + esc(p.pos) + "</td><td>" + (p.num !== undefined ? '<span class="jn">#' + p.num + "</span> " : "") + esc(p.name) + "</td>";
      if (un) h += "<td>" + stars(p.stars[0], "Batting") + "</td><td>" + stars(p.stars[1], "Pitching") + "</td><td>" + stars(p.stars[2], "Baserunning") + "</td><td>" + stars(p.stars[3], "Defense") + '</td><td class="line">' + esc(p.line || "") + "</td>";
      return h + "</tr>";
    }
    // both tables share these column widths, so the names and stars line up between the lineup and the rotation
    var cols = "<colgroup>" + (un ? '<col class="cn">' : "") + '<col class="cp"><col class="cl">' + (un ? '<col class="cs"><col class="cs"><col class="cs"><col class="cs"><col class="cc">' : "") + "</colgroup>";
    return '<div class="teamhead" style="' + style + '">' + B.label(t.name) + "</div><div class=\"roster\">" +
      "<h2>Lineup</h2><table class=\"" + (un ? "full" : "short") + "\">" + cols + "<thead>" + head + "</thead><tbody>" + fielders.map(row).join("") + "</tbody></table>" +
      "<h2>Rotation</h2><table class=\"" + (un ? "full" : "short") + "\">" + cols + "<thead>" + head + "</thead><tbody>" + pitchers.map(row).join("") + "</tbody></table></div>";
  }

  function draw() {
    var teams = data.teams;
    if (!picked) picked = teams.some(function (t) { return t.id === B.followed(); }) ? B.followed() : teams.length ? teams[0].id : "";
    var h = "";
    if (!data.unlocked) h += '<p class="note">Star ratings, batting orders and rotations are shown after the first week of season 1' + (data.unlocksOn ? " (from " + esc(data.unlocksOn) + ")" : "") + ". Until then this page lists players and positions only.</p>";
    h += '<div class="picker" role="group" aria-label="Teams">' + teams.map(function (t) {
      var b = B.byId(t.id);
      return '<button type="button" data-id="' + esc(t.id) + '" aria-pressed="' + (t.id === picked) + '"' + (B.isFollowed(t.id) ? ' class="star-follow" title="The team you follow"' : "") + ">" + esc((b && b.emoji ? b.emoji + " " : "") + t.id) + "</button>";
    }).join("") + "</div>";
    var t = teams.filter(function (x) { return x.id === picked; })[0];
    h += t ? team(t) : "";
    view.innerHTML = h;
  }

  window.addEventListener("prefs", function () { if (data) draw(); });

  view.addEventListener("click", function (ev) {
    var b = ev.target.closest && ev.target.closest("button[data-id]");
    if (b) { picked = b.getAttribute("data-id"); location.hash = picked; draw(); }
  });

  B.ready.then(function () { return fetch("data/roster.json", { cache: "no-cache" }); }).then(function (r) {
    if (!r.ok) throw new Error("not available yet");
    return r.json();
  }).then(function (d) {
    data = d;
    var h = location.hash.replace("#", "");
    if (h) picked = h;
    draw();
  }).catch(function () {
    view.innerHTML = '<p class="muted">The rosters are not available yet. They appear once the league has started.</p>';
  });
})();
