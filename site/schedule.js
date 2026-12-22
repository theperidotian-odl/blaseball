// Schedule page: who plays whom and when (data/schedule.json, no results) plus current records (data/standings.json).
// Start times are converted from the league's Eastern clock to the viewer's own time zone.
(function () {
  "use strict";
  var view = document.getElementById("view");
  var B = window.Brand;
  var data = null, rec = {}, ranked = [], elo = null, mode = "day", pickedTeam = null;
  var ET = "America/New_York";

  function esc(s) { return String(s).replace(/[&<>"']/g, function (ch) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]; }); }
  function name(id) { var t = B.byId(id); return t ? t.name : id; }
  function label(id) { return B.label(name(id)); }
  function rating(id) { return elo && elo.teams[id] !== undefined ? elo.teams[id] : null; }
  function record(id) {
    if (B.byId(id) && B.byId(id).event) return "";
    var r = rec[name(id)], e = rating(id);
    return (r ? ' <span class="rec">(' + r + ")</span>" : "") + (e !== null ? ' <span class="elo" title="Lifetime Elo">' + e + "</span>" : "");
  }
  // The favourite by Elo and its chance of winning (no home-field edge).
  function favored(g) {
    if (g.ev) return '<span class="evname">' + (g.ev === "Toilet Bowl" ? "🚽 " : "🌟 ") + esc(g.ev) + "</span>" + (g.tbd ? ' <span class="muted" title="A coin flip at the 1 AM draft decides who bats first; the team that picks second is at home">· drafted at 1 AM ET</span>' : "");
    var a = rating(g.away), h = rating(g.home);
    if (a === null || h === null) return "";
    var pa = 1 / (1 + Math.pow(10, (h - a) / 400)), fav = pa >= 0.5 ? g.away : g.home, p = Math.round(Math.max(pa, 1 - pa) * 100);
    if (p === 50) return '<span class="muted">Even</span>';
    var t = B.byId(fav);
    return '<span title="' + esc(name(fav) + " has a " + p + "% chance to win, by Elo") + '">' + esc(t && t.emoji ? t.emoji : fav) + " " + p + "%</span>";
  }

  // ---- Results (data/game-log.json): a finished game shows its score; one under way shows Live ----
  function secOf(t) { var p = String(t || "").split(":").map(Number); return (p[0] || 0) * 3600 + (p[1] || 0) * 60 + (p[2] || 0); }
  function idOf(n) { var t = B.byName ? B.byName(n) : null; return t ? t.id : n; }
  var results = {};
  function indexResults() {
    results = {};
    if (!log) return;
    var c = {}; log.header.forEach(function (n, i) { c[n] = i; });
    log.rows.forEach(function (r) {
      results[r[c.Date] + "|" + secOf(r[c.Start]) + "|" + idOf(r[c.Away]) + "|" + idOf(r[c.Home])] = { as: r[c["Away score"]], hs: r[c["Home score"]] };
    });
  }
  // A starter's record this regular season, from the same game log: the win or loss goes to each team's starter, as on League stats.
  var spRec = {};
  function indexPitchers() {
    spRec = {};
    if (!log) return;
    var c = {}; log.header.forEach(function (n, i) { c[n] = i; });
    var add = function (season, team, who, won) {
      var k = season + "|" + team + "|" + who, e = spRec[k] || (spRec[k] = [0, 0]);
      e[won ? 0 : 1]++;
    };
    log.rows.forEach(function (r) {
      if (r[c.Phase] !== "Regular") return;
      var as = r[c["Away score"]], hs = r[c["Home score"]];
      add(r[c.Season], idOf(r[c.Away]), r[c["Away starter"]], as > hs);
      add(r[c.Season], idOf(r[c.Home]), r[c["Home starter"]], hs > as);
    });
  }
  function starter(d, team, who) {
    var e = spRec[d.season + "|" + team + "|" + who] || [0, 0];
    return esc(who) + (log && !(B.byId(team) && B.byId(team).event) ? ' <span class="sprec" title="Win-loss record this season">(' + e[0] + "-" + e[1] + ")</span>" : "");
  }
  function resultOf(d, g) {
    if (g.ev) return typeof g.as === "number" ? { as: g.as, hs: g.hs } : null; // the All-Star game and the Toilet Bowl carry their own score
    return results[d.date + "|" + g.sec + "|" + g.away + "|" + g.home] || null; }
  function isLive(d, g) { return !resultOf(d, g) && instant(d.date, g.sec) <= Date.now() && d.date === todayET(); }
  function replay(d, g, r) {
    return '<a class="rcam" href="game.html#d=' + encodeURIComponent(d.date) + "&s=" + g.sec + "&a=" + encodeURIComponent(g.away) + "&h=" + encodeURIComponent(g.home) +
      '" title="' + esc("Watch " + name(g.away) + " at " + name(g.home) + " again: " + r.as + "–" + r.hs) + '" aria-label="' + esc("Replay " + name(g.away) + " at " + name(g.home)) + '">🎥</a>';
  }
  function tintOf(id) { var t = B.byId(id); return t && t.primary ? ' style="--tint:' + esc(t.primary) + '"' : ""; }
  // The cells of one game row: away, the middle (score, Live or @), home, and Favored (with the replay link once final).
  function gameCells(d, g) {
    var r = resultOf(d, g), live = isLive(d, g);
    var aw = r && r.as > r.hs, hw = r && r.hs > r.as;
    var sp = function (n, team) { return !r && !live && n ? '<span class="psp" title="Probable starting pitcher">⚾ ' + starter(d, team, n) + "</span>" : ""; };
    return '<td class="aw' + (aw ? ' won"' + tintOf(g.away) : '"') + ">" + label(g.away) + record(g.away) + sp(g.asp, g.away) + "</td>" +
      '<td class="at' + (r ? " final" : live ? " live" : "") + '">' + (r ? '<span class="score">' + r.as + " – " + r.hs + "</span>" : live ? '<a href="live.html" class="livetag">Live</a>' : "@") + "</td>" +
      '<td class="hm' + (hw ? ' won"' + tintOf(g.home) : '"') + ">" + label(g.home) + record(g.home) + sp(g.hsp, g.home) + "</td>" +
      (elo || g.ev ? '<td class="fv">' + favored(g) + (r ? " " + replay(d, g, r) : "") + "</td>" : r ? '<td class="fv">' + replay(d, g, r) + "</td>" : "");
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

  // Today first, then the days to come; days already played go to the bottom, the latest of them first.
  function todayFirst(days) {
    var t = todayET();
    return days.filter(function (d) { return d.date >= t; }).concat(days.filter(function (d) { return d.date < t; }).reverse());
  }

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
    var days = todayFirst(data.days), firstOpen = days[0].date >= todayET() ? 0 : -1;
    return days.map(function (d, i) {
      var open = openDays && d.date in openDays ? openDays[d.date] : i === firstOpen;
      var h = '<details class="sday" data-date="' + esc(d.date) + '"' + (open ? " open" : "") + "><summary><b>" + esc(dayText(d.date, d.games[0] ? d.games[0].sec : 43200)) + "</b> · " + esc(head(d)) + tag(d) + "</summary>";
      if (d.kind === "playoff") return h + bracket(d) + "</details>";
      var games = d.games.slice().sort(function (a, b) { return a.sec - b.sec; }), last = -1;
      // the followed team's games are pinned above the rest, with their own start times
      var mine = games.filter(function (g) { return B.isFollowed(g.home, g.away); });
      var rest = games.filter(function (g) { return !B.isFollowed(g.home, g.away); });
      h += '<table class="daytbl"><thead><tr><th class="st">Start</th><th class="aw">Away</th><th class="at" aria-hidden="true"></th><th class="hm">Home</th>' + (elo ? '<th class="fv">Favored</th>' : '<th class="fv"></th>') + "</tr></thead><tbody>";
      mine.forEach(function (g) {
        h += '<tr class="followed"><td class="st star-follow">' + esc(timeText(d.date, g.sec)) + "</td>" + gameCells(d, g) + "</tr>";
      });
      rest.forEach(function (g) {
        h += '<tr><td class="st">' + (g.sec !== last ? esc(timeText(d.date, g.sec)) : "") + "</td>" + gameCells(d, g) + "</tr>";
        last = g.sec;
      });
      return h + "</tbody></table></details>";
    }).join("");
  }

  // ---- Playoff bracket: projected from the current standings until the regular season is over, then the real one ----
  var ROUNDS = [["Quarterfinals", 3], ["Semifinals", 5], ["Final", 7]];
  var FIRST = [[1, 8], [4, 5], [2, 7], [3, 6]];
  function seasonOver(d) {
    if (d.season !== 1) return true; // later seasons list their playoff day only once the season has ended
    if (!log) return false;
    var want = 0, have = 0, si = log.header.indexOf("Season"), pi = log.header.indexOf("Phase");
    data.days.forEach(function (x) { if (x.season === d.season && x.kind === "regular") want += x.games.filter(function (g) { return !g.ev; }).length; });
    log.rows.forEach(function (r) { if (r[si] === d.season && r[pi] === "Regular") have++; });
    return want > 0 && have >= want;
  }
  // Series results from the game log: wins per team, keyed by round and the two names.
  function seriesWins(season) {
    var out = {}, h = log ? log.header : [], c = function (n) { return h.indexOf(n); };
    (log ? log.rows : []).forEach(function (r) {
      if (r[c("Season")] !== season || r[c("Phase")] === "Regular") return;
      var a = r[c("Away")], hm = r[c("Home")], k = r[c("Round")] + "|" + [a, hm].sort().join("|");
      var w = r[c("Away score")] > r[c("Home score")] ? a : hm;
      out[k] = out[k] || {}; out[k][w] = (out[k][w] || 0) + 1;
    });
    return out;
  }
  function seedLine(team, seed, wins, state) {
    if (!team) return '<div class="bteam tbd"><span class="seed"></span><span class="bn">' + esc(state) + "</span></div>";
    var r = rec[team];
    return '<div class="bteam' + (state === "won" ? " won" : state === "lost" ? " lost" : "") + '"><span class="seed">' + seed + '</span><span class="bn">' + B.label(team) +
      (r ? ' <span class="rec">' + esc(r) + "</span>" : "") + "</span>" + (wins !== null ? '<span class="bw">' + wins + "</span>" : "") + "</div>";
  }
  function bracket(d) {
    if (ranked.length < 8) return '<p class="muted">The matchups are set by the standings and appear here when they are known.</p>';
    var real = seasonOver(d), wins = real ? seriesWins(d.season) : {}, seedOf = {};
    ranked.slice(0, 8).forEach(function (t, i) { seedOf[t] = i + 1; });
    var round = FIRST.map(function (p) { return [ranked[p[0] - 1], ranked[p[1] - 1]]; });
    var h = '<div class="bracket' + (real ? "" : " projected") + '">' +
      '<p class="bhead">' + (real ? "<b>Bracket</b> · seeded from the final standings" : "<b>Projected bracket</b> · if the regular season ended now. Updates as games finish.") + "</p><div class=\"bcols\">";
    ROUNDS.forEach(function (rd, ri) {
      var need = Math.floor(rd[1] / 2) + 1, next = [];
      h += '<div class="bcol"><h4>' + rd[0] + ' <span class="muted">· best of ' + rd[1] + '</span></h4><div class="bstack">';
      round.forEach(function (pair, i) {
        var a = pair[0], b = pair[1];
        if (a && b && seedOf[b] < seedOf[a]) { var t = a; a = b; b = t; } // higher seed on top
        var w = a && b ? wins[rd[0] + "|" + [a, b].sort().join("|")] || {} : {};
        var wa = w[a] || 0, wb = w[b] || 0, winner = wa >= need ? a : wb >= need ? b : null;
        var show = real && a && b;
        h += '<div class="bmatch">' +
          seedLine(a, a ? seedOf[a] : "", show ? wa : null, winner ? (winner === a ? "won" : "lost") : a ? "" : (ri === 1 ? "Winner of " + FIRST[i * 2].join(" v ") : "Winner of semifinal 1")) +
          seedLine(b, b ? seedOf[b] : "", show ? wb : null, winner ? (winner === b ? "won" : "lost") : b ? "" : (ri === 1 ? "Winner of " + FIRST[i * 2 + 1].join(" v ") : "Winner of semifinal 2")) + "</div>";
        if (i % 2 === 0) next.push([winner, null]); else next[next.length - 1][1] = winner;
      });
      h += "</div></div>";
      round = next;
    });
    return h + "</div></div>";
  }

  function ids() {
    var s = {};
    data.days.forEach(function (d) { d.games.forEach(function (g) { if (!g.ev) { s[g.home] = 1; s[g.away] = 1; } }); });
    return Object.keys(s).sort(function (a, b) { return name(a) < name(b) ? -1 : 1; });
  }
  function gamesOf(id) {
    var out = [];
    todayFirst(data.days).forEach(function (d) {
      d.games.filter(function (g) { return g.home === id || g.away === id; }).sort(function (a, b) { return a.sec - b.sec; })
        .forEach(function (g) { out.push({ d: d, g: g }); });
    });
    return out;
  }
  // By team: the probable starters (this team's first) for a game not yet started.
  function probs(x, home) {
    var g = x.g; if (!g.asp || resultOf(x.d, g) || isLive(x.d, g)) return "";
    return '<span class="psp" title="Probable starting pitchers">⚾ ' + (home ? starter(x.d, g.home, g.hsp) + " vs " + starter(x.d, g.away, g.asp) : starter(x.d, g.away, g.asp) + " vs " + starter(x.d, g.home, g.hsp)) + "</span>";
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
      var r = resultOf(x.d, x.g), live = isLive(x.d, x.g), res = "";
      if (r) {
        var mine = home ? r.hs : r.as, theirs = home ? r.as : r.hs, won = mine > theirs;
        res = '<span class="res' + (won ? ' won"' + tintOf(pickedTeam) : '"') + "><b>" + (won ? "W" : "L") + "</b> " + mine + "–" + theirs + "</span> " + replay(x.d, x.g, r);
      } else if (live) res = '<a href="live.html" class="livetag">Live</a>';
      h += "<tr><td>" + esc(dayText(x.d.date, x.g.sec)) + "</td><td>" + esc(timeText(x.d.date, x.g.sec)) + "</td><td>" + (home ? "vs" : "@") + "</td><td>" + label(opp) + record(opp) + (res ? " " + res : "") + probs(x, home) + "</td></tr>";
    });
    return h + "</tbody></table>";
  }

  // Season grid: the match day result cards shared with Standings (scores from data/game-log.json, loaded on first use).
  var log = null, logAsked = false;
  function grid() {
    if (!logAsked) {
      logAsked = true;
      get("game-log.json").then(function (l) { log = l; }).catch(function () { log = null; }).then(function () { if (mode === "grid") draw(); });
    }
    return DayCards.render(Object.assign({}, data, { days: todayFirst(data.days) }), log) + '<p class="note">Away team on the left, home team on the right. The winner is in bold on a tint of its own colour; – means the game has not finished yet. Press 🎥 to watch a game again. Hide tucks a day away on this device.</p>';
  }

  var openDays = null; // which match days the viewer has opened or closed, kept across refreshes
  function draw() {
    indexResults(); indexPitchers();
    if (!data || !data.days.length) { view.innerHTML = '<p class="muted">The schedule is not published yet.</p>'; return; }
    var shown = view.querySelectorAll("details.sday");
    if (shown.length) { openDays = {}; shown.forEach(function (x) { openDays[x.dataset.date] = x.open; }); }
    var tabs = [["day", "By match day"], ["team", "By team"], ["grid", "Season grid"]];
    view.innerHTML = '<div class="tabs">' + tabs.map(function (t) { return '<button type="button" data-mode="' + t[0] + '" aria-pressed="' + (mode === t[0]) + '">' + t[1] + "</button>"; }).join("") + "</div>" +
      (mode === "day" ? byDay() : mode === "team" ? byTeam() : grid()) +
      '<p class="note">' + (LOCAL ? "Start times are shown in your time zone (" + esc(LOCAL) + ")." : "Your browser did not share a time zone, so start times are shown in Eastern time (the league's clock).") + " Records are the current standings." + (elo ? " The number after each record is the team’s lifetime Elo, and Favored is the better-rated team’s chance to win." : "") + "</p>";
  }

  view.addEventListener("click", function (ev) {
    var b = ev.target.closest && ev.target.closest("button");
    if (!b || b.classList.contains("hide")) return;
    if (b.dataset.mode) { mode = b.dataset.mode; draw(); }
    else if (b.dataset.team) { pickedTeam = b.dataset.team; draw(); }
  });

  window.addEventListener("prefs", function () { if (data) draw(); });

  function get(f) { return fetch("data/" + f + "?t=" + Date.now(), { cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error(f); return r.json(); }); }
  function useStandings(st) {
    if (!st) return;
    var h = st.header, ti = h.indexOf("Team"), wi = h.indexOf("W"), li = h.indexOf("L"), ri = h.indexOf("Rank");
    rec = {};
    st.rows.forEach(function (row) { rec[row[ti]] = row[wi] + "-" + row[li]; });
    ranked = st.rows.slice().sort(function (a, b) { return a[ri] - b[ri]; }).map(function (row) { return row[ti]; });
  }
  function load() {
    return Promise.all([get("schedule.json"), get("standings.json").catch(function () { return null; }), get("elo.json").catch(function () { return null; }), get("game-log.json").catch(function () { return null; })]);
  }
  B.ready.then(load).then(function (r) {
    data = r[0];
    elo = r[2];
    if (r[3]) { log = r[3]; logAsked = true; }
    useStandings(r[1]);
    draw();
    // The league updates every few minutes while games are on: records and the bracket follow (open days stay open).
    setInterval(function () {
      if (document.hidden) return;
      load().then(function (n) {
        data = n[0]; elo = n[2]; if (n[3]) log = n[3]; useStandings(n[1]);
        draw();
      }).catch(function () { /* keep what is shown */ });
    }, 60000);
  }).catch(function () { view.innerHTML = '<p class="muted">The schedule is not published yet.</p>'; });
})();
