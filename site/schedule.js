// Schedule page: who plays whom and when (data/schedule.json, no results) plus current records (data/standings.json).
// Start times are converted from the league's Eastern clock to the viewer's own time zone.
(function () {
  "use strict";
  var view = document.getElementById("view");
  var B = window.Brand;
  var data = null, rec = {}, elo = null, mode = "day", pickedTeam = null;
  var ET = "America/New_York";

  function esc(s) { return String(s).replace(/[&<>"']/g, function (ch) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]; }); }
  function name(id) { var t = B.byId(id); return t ? t.name : id; }
  function label(id) { return B.label(name(id)); }
  function rating(id) { return elo && elo.teams[id] !== undefined ? elo.teams[id] : null; }
  function record(id) {
    var r = rec[name(id)], e = rating(id);
    return (r ? ' <span class="rec">(' + r + ")</span>" : "") + (e !== null ? ' <span class="elo" title="Lifetime Elo">' + e + "</span>" : "");
  }
  // The favourite by Elo and its chance of winning (no home-field edge).
  function favored(g) {
    var a = rating(g.away), h = rating(g.home);
    if (a === null || h === null) return "";
    var pa = 1 / (1 + Math.pow(10, (h - a) / 400)), fav = pa >= 0.5 ? g.away : g.home, p = Math.round(Math.max(pa, 1 - pa) * 100);
    if (p === 50) return '<span class="muted">Even</span>';
    var t = B.byId(fav);
    return '<span title="' + esc(name(fav) + " has a " + p + "% chance to win, by Elo") + '">' + esc(t && t.emoji ? t.emoji : fav) + " " + p + "%</span>";
  }

  // Eastern wall-clock (date + seconds after midnight) to a real instant.
  function offsetAt(ms) {
    var p = {}; new Intl.DateTimeFormat("en-US", { timeZone: ET, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
      .formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = +x.value; });
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
  }
  function instant(date, sec) {
    var d = date.split("-").map(Number), guess = Date.UTC(d[0], d[1] - 1, d[2]) + sec * 1000;
    var ms = guess - offsetAt(guess);
    return guess - offsetAt(ms);
  }
  // The viewer's own time zone. Browsers that will not say where the viewer is report none, "Etc/Unknown" or plain UTC
  // (privacy modes); the league's Eastern clock is used then.
  var LOCAL = (function () {
    var z = "";
    try { z = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) { /* very old browser */ }
    return z && !/^(UTC|Etc\/(UTC|GMT|Unknown|Universal|Zulu))$/i.test(z) ? z : "";
  })();
  var SHOWN_TZ = LOCAL || ET;
  function timeText(date, sec) {
    return new Date(instant(date, sec)).toLocaleTimeString([], { timeZone: SHOWN_TZ, hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  }
  function dayText(date, sec) {
    return new Date(instant(date, sec)).toLocaleDateString([], { timeZone: SHOWN_TZ, weekday: "short", month: "short", day: "numeric" });
  }
  function todayET() { return new Date().toLocaleDateString("en-CA", { timeZone: ET }); }

  function status(d) {
    var t = todayET();
    if (d.kind === "playoff" && !d.games.length) return d.date < t ? "played" : d.date === t ? "today" : "";
    return d.date < t ? "played" : d.date === t ? "today" : "";
  }
  function tag(d) {
    var s = status(d);
    return s === "played" ? '<span class="tag played">Played</span>' : s === "today" ? '<span class="tag today"><a href="live.html" style="color:inherit">Today · watch live</a></span>' : "";
  }
  function head(d) { return d.kind === "playoff" ? "Season " + d.season + " playoffs" : "Season " + d.season + ", match day " + d.seasonDay; }

  function byDay() {
    var t = todayET(), firstOpen = -1;
    data.days.forEach(function (d, i) { if (firstOpen < 0 && d.date >= t) firstOpen = i; });
    return data.days.map(function (d, i) {
      var h = '<details class="sday"' + (i === firstOpen ? " open" : "") + "><summary><b>" + esc(dayText(d.date, d.games[0] ? d.games[0].sec : 43200)) + "</b> · " + esc(head(d)) + tag(d) + "</summary>";
      if (d.kind === "playoff") return h + '<p class="muted">The matchups are set by the standings and appear here when they are known.</p></details>';
      var games = d.games.slice().sort(function (a, b) { return a.sec - b.sec; }), last = -1;
      // the followed team's games are pinned above the rest, with their own start times
      var mine = games.filter(function (g) { return B.isFollowed(g.home, g.away); });
      var rest = games.filter(function (g) { return !B.isFollowed(g.home, g.away); });
      h += '<table class="daytbl"><thead><tr><th class="st">Start</th><th class="aw">Away</th><th class="at" aria-hidden="true"></th><th class="hm">Home</th>' + (elo ? '<th class="fv">Favored</th>' : "") + "</tr></thead><tbody>";
      mine.forEach(function (g) {
        h += '<tr class="followed"><td class="st star-follow">' + esc(timeText(d.date, g.sec)) + "</td><td class=\"aw\">" + label(g.away) + record(g.away) + '</td><td class="at">@</td><td class="hm">' + label(g.home) + record(g.home) + "</td>" + (elo ? '<td class="fv">' + favored(g) + "</td>" : "") + "</tr>";
      });
      rest.forEach(function (g) {
        h += '<tr><td class="st">' + (g.sec !== last ? esc(timeText(d.date, g.sec)) : "") + "</td><td class=\"aw\">" + label(g.away) + record(g.away) + '</td><td class="at">@</td><td class="hm">' + label(g.home) + record(g.home) + "</td>" + (elo ? '<td class="fv">' + favored(g) + "</td>" : "") + "</tr>";
        last = g.sec;
      });
      return h + "</tbody></table></details>";
    }).join("");
  }

  function ids() {
    var s = {};
    data.days.forEach(function (d) { d.games.forEach(function (g) { s[g.home] = 1; s[g.away] = 1; }); });
    return Object.keys(s).sort(function (a, b) { return name(a) < name(b) ? -1 : 1; });
  }
  function gamesOf(id) {
    var out = [];
    data.days.forEach(function (d) { d.games.forEach(function (g) { if (g.home === id || g.away === id) out.push({ d: d, g: g }); }); });
    return out.sort(function (a, b) { return instant(a.d.date, a.g.sec) - instant(b.d.date, b.g.sec); });
  }
  function byTeam() {
    var all = ids();
    if (!pickedTeam || all.indexOf(pickedTeam) < 0) pickedTeam = all.indexOf(B.followed()) >= 0 ? B.followed() : all[0];
    var h = '<div class="teams">' + all.map(function (id) {
      var t = B.byId(id);
      return '<button type="button" data-team="' + esc(id) + '" aria-pressed="' + (id === pickedTeam) + '" title="' + esc(name(id)) + '">' + esc(t && t.emoji ? t.emoji : id) + "</button>";
    }).join("") + "</div>";
    h += "<h2>" + label(pickedTeam) + record(pickedTeam) + "</h2><table><thead><tr><th>Date</th><th>Start</th><th></th><th>Opponent</th></tr></thead><tbody>";
    gamesOf(pickedTeam).forEach(function (x) {
      var home = x.g.home === pickedTeam, opp = home ? x.g.away : x.g.home;
      h += "<tr><td>" + esc(dayText(x.d.date, x.g.sec)) + (status(x.d) === "played" ? ' <span class="tag played">Played</span>' : "") + "</td><td>" + esc(timeText(x.d.date, x.g.sec)) + "</td><td>" + (home ? "vs" : "@") + "</td><td>" + label(opp) + record(opp) + "</td></tr>";
    });
    return h + "</tbody></table>";
  }

  function grid() {
    var days = data.days.filter(function (d) { return d.kind === "regular"; });
    var h = '<div class="gridwrap"><table class="grid"><thead><tr><th class="l">Team</th>' + days.map(function (d) { return "<th>" + esc(dayText(d.date, 43200)) + "<br>Day " + d.seasonDay + "</th>"; }).join("") + "</tr></thead><tbody>";
    var order = ids();
    order.sort(function (a, b) { return B.isFollowed(b) - B.isFollowed(a); });
    order.forEach(function (id) {
      h += "<tr" + (B.isFollowed(id) ? ' class="followed"' : "") + '><th class="l" scope="row">' + label(id) + record(id) + "</th>";
      days.forEach(function (d) {
        var gs = d.games.filter(function (g) { return g.home === id || g.away === id; }).sort(function (a, b) { return a.sec - b.sec; });
        h += '<td class="' + (status(d) === "played" ? "past" : "") + '">' + gs.map(function (g) {
          var home = g.home === id, opp = home ? g.away : g.home, t = B.byId(opp);
          return '<span title="' + esc((home ? "vs " : "at ") + name(opp) + ", " + timeText(d.date, g.sec)) + '">' + (home ? "" : "@") + esc(t && t.emoji ? t.emoji : opp) + "</span>";
        }).join(" ") + "</td>";
      });
      h += "</tr>";
    });
    return h + '</tbody></table></div><p class="note">@ means away. Hover or tap a game for its start time. Played days are dimmed.</p>';
  }

  function draw() {
    if (!data || !data.days.length) { view.innerHTML = '<p class="muted">The schedule is not published yet.</p>'; return; }
    var tabs = [["day", "By match day"], ["team", "By team"], ["grid", "Season grid"]];
    view.innerHTML = '<div class="tabs">' + tabs.map(function (t) { return '<button type="button" data-mode="' + t[0] + '" aria-pressed="' + (mode === t[0]) + '">' + t[1] + "</button>"; }).join("") + "</div>" +
      (mode === "day" ? byDay() : mode === "team" ? byTeam() : grid()) +
      '<p class="note">' + (LOCAL ? "Start times are shown in your time zone (" + esc(LOCAL) + ")." : "Your browser did not share a time zone, so start times are shown in Eastern time (the league's clock).") + " Records are the current standings." + (elo ? " The number after each record is the team’s lifetime Elo, and Favored is the better-rated team’s chance to win." : "") + "</p>";
  }

  view.addEventListener("click", function (ev) {
    var b = ev.target.closest && ev.target.closest("button");
    if (!b) return;
    if (b.dataset.mode) { mode = b.dataset.mode; draw(); }
    else if (b.dataset.team) { pickedTeam = b.dataset.team; draw(); }
  });

  window.addEventListener("prefs", function () { if (data) draw(); });

  function get(f) { return fetch("data/" + f + "?t=" + Date.now(), { cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error(f); return r.json(); }); }
  B.ready.then(function () {
    return Promise.all([get("schedule.json"), get("standings.json").catch(function () { return null; }), get("elo.json").catch(function () { return null; })]);
  }).then(function (r) {
    data = r[0];
    elo = r[2];
    if (r[1]) { var h = r[1].header, ti = h.indexOf("Team"), wi = h.indexOf("W"), li = h.indexOf("L"); r[1].rows.forEach(function (row) { rec[row[ti]] = row[wi] + "-" + row[li]; }); }
    draw();
  }).catch(function () { view.innerHTML = '<p class="muted">The schedule is not published yet.</p>'; });
})();
