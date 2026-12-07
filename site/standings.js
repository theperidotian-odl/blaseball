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
    st.rows.forEach(function (row) {
      var t = row[c.Team], f = form[t] || {}, d = row[c.Diff];
      h += "<tr" + (B.isFollowed(t) ? ' class="followed"' : "") + "><td>" + esc(row[c.Rank]) + '</td><td class="l">' + B.label(t) + "</td><td>" + esc(row[c.W]) + "</td><td>" + esc(row[c.L]) + "</td><td>" +
        esc(pct(row[c.W], row[c.L])) + "</td><td>" + esc(row[c.RS]) + "</td><td>" + esc(row[c.RA]) + "</td><td>" + (d > 0 ? "+" + d : esc(d)) + "</td><td>" +
        esc(f.streak || "") + "</td><td>" + esc(f.last10 || "") + "</td>" + (elo ? eloCell(elo, t) : "") + "</tr>";
    });
    return h + "</tbody></table></div>";
  }

  // Eastern wall-clock (date + seconds after midnight) to a real instant, shown in the viewer's own time zone (as on the schedule).
  var ET = "America/New_York";
  function offsetAt(ms) {
    var p = {}; new Intl.DateTimeFormat("en-US", { timeZone: ET, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
      .formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = +x.value; });
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
  }
  function instant(date, sec) {
    var d = date.split("-").map(Number), guess = Date.UTC(d[0], d[1] - 1, d[2]) + sec * 1000;
    return guess - offsetAt(guess - offsetAt(guess));
  }
  var TZ = (function () {
    var z = "";
    try { z = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) { /* very old browser */ }
    return z && !/^(UTC|Etc\/(UTC|GMT|Unknown|Universal|Zulu))$/i.test(z) ? z : ET;
  })();
  function timeText(date, sec) { return new Date(instant(date, sec)).toLocaleTimeString([], { timeZone: TZ, hour: "numeric", minute: "2-digit", timeZoneName: "short" }); }
  function dayText(date, sec) { return new Date(instant(date, sec)).toLocaleDateString([], { timeZone: TZ, weekday: "short", month: "short", day: "numeric" }); }
  function secOf(hhmm) { var p = String(hhmm).split(":").map(Number); return p[0] * 3600 + p[1] * 60 + (p[2] || 0); }
  function idOf(teamName) { var t = B.byName(teamName); return t ? t.id : teamName; }

  // Cards the viewer hid stay hidden on this device.
  var HIDE_KEY = "odl.hiddenDays";
  function hidden() { try { return JSON.parse(localStorage.getItem(HIDE_KEY) || "{}"); } catch (e) { return {}; } }
  function setHidden(key, on) {
    var h = hidden(); if (on) h[key] = 1; else delete h[key];
    try { localStorage.setItem(HIDE_KEY, JSON.stringify(h)); } catch (e) { /* private mode */ }
  }

  // One side of a result row. The winner's side is tinted with its own primary colour and set in bold.
  function side(id, runs, won, home) {
    var t = B.byId(id), tint = won && t && t.primary ? ' style="--tint:' + esc(t.primary) + '"' : "";
    var tri = '<span class="tri" title="' + esc(name(id)) + '">' + esc(t ? t.id : id) + "</span>", em = '<span class="em" aria-hidden="true">' + esc(emoji(id)) + "</span>";
    var sc = '<span class="sc">' + (runs === null ? "–" : esc(runs)) + "</span>";
    return '<span class="side ' + (home ? "home" : "away") + (won ? " won" : "") + (B.isFollowed(t ? t.name : id) ? " followed" : "") + '"' + tint + ">" +
      (home ? sc + em + tri : tri + em + sc) + "</span>";
  }

  // One card per match day: a subheader for each start time, then a row per game with the 📹 button to replay it.
  function cards(sched, log) {
    var res = {}, byDate = {};
    if (log) {
      var c = {}; log.header.forEach(function (n, i) { c[n] = i; });
      log.rows.forEach(function (r) {
        var g = { sec: secOf(r[c.Start]), away: idOf(r[c.Away]), home: idOf(r[c.Home]), as: r[c["Away score"]], hs: r[c["Home score"]], round: r[c.Round] };
        res[r[c.Date] + "|" + g.sec + "|" + g.away + "|" + g.home] = g;
        (byDate[r[c.Date]] = byDate[r[c.Date]] || []).push(g);
      });
    }
    var hid = hidden(), seasons = {};
    sched.days.forEach(function (d) { seasons[d.season] = 1; });
    var many = Object.keys(seasons).length > 1, lastSeason = null, h = "";
    sched.days.forEach(function (d) {
      // Playoff days are scheduled without matchups; their games come from the game log once played.
      var games = d.games.length ? d.games : (d.kind === "playoff" ? byDate[d.date] || [] : []);
      if (!games.length) return;
      if (many && d.season !== lastSeason) { h += (lastSeason === null ? "" : "</div>") + "<h3>Season " + esc(d.season) + '</h3><div class="cards">'; lastSeason = d.season; }
      else if (lastSeason === null) { h += '<div class="cards">'; lastSeason = d.season; }
      var key = d.date, off = !!hid[key];
      var title = d.kind === "playoff" ? "Playoffs" : "Match Day " + d.seasonDay;
      var body = "", slot = null;
      games.slice().sort(function (a, b) { return a.sec - b.sec || String(a.away).localeCompare(String(b.away)); }).forEach(function (g) {
        if (g.sec !== slot) { slot = g.sec; body += '<div class="slot">' + esc(timeText(d.date, g.sec)) + "</div>"; }
        var r = res[d.date + "|" + g.sec + "|" + g.away + "|" + g.home] || (g.as !== undefined ? g : null);
        var played = r && r.as !== "" && r.as !== undefined && r.as !== null;
        var as = played ? +r.as : null, hs = played ? +r.hs : null;
        var mid = played
          ? '<a class="cam" href="game.html#d=' + encodeURIComponent(d.date) + "&s=" + g.sec + "&a=" + encodeURIComponent(g.away) + "&h=" + encodeURIComponent(g.home) + '" title="' + esc("Watch " + name(g.away) + " at " + name(g.home) + ": " + as + "–" + hs) + '" aria-label="' + esc("Replay " + name(g.away) + " at " + name(g.home)) + '">📹</a>'
          : '<span class="cam none" title="Not played yet">·</span>';
        body += '<div class="match">' + side(g.away, as, played && as > hs, false) + mid + side(g.home, hs, played && hs > as, true) + "</div>";
      });
      h += '<section class="mday' + (off ? " off" : "") + '" data-day="' + esc(key) + '"><header><div><b>' + esc(title) + '</b><span class="date">' + esc(dayText(d.date, games[0].sec)) + '</span></div>' +
        '<button type="button" class="hide" aria-expanded="' + (off ? "false" : "true") + '">' + (off ? "Show" : "Hide") + "</button></header>" +
        '<div class="mbody"' + (off ? " hidden" : "") + ">" + body + "</div></section>";
    });
    return lastSeason === null ? '<p class="muted">No games are scheduled yet.</p>' : h + "</div>";
  }
  view.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("button.hide");
    if (!b) return;
    var card = b.closest(".mday"), off = !card.classList.contains("off");
    card.classList.toggle("off", off);
    card.querySelector(".mbody").hidden = off;
    b.textContent = off ? "Show" : "Hide";
    b.setAttribute("aria-expanded", off ? "false" : "true");
    setHidden(card.getAttribute("data-day"), off);
  });

  var loaded = null;
  function show(r) {
    view.innerHTML = "<h2>Standings</h2>" + table(r[0], r[1], r[3]) +
      '<p class="note">Standings carry over between seasons: each home-versus-away matchup keeps its most recent result. Streak and last 10 count every regular-season game played.' +
      (r[3] ? " Elo is a lifetime rating that never resets: every team started at 1500, and every game, playoffs included, moves the winner up and the loser down by up to 20 points, more for beating a stronger team. The arrow is the change over the team’s last 7 games." : "") + "</p>" +
      "<h2>Results by match day</h2>" + cards(r[2], r[4]) +
      '<p class="note">Away team on the left, home team on the right. The winner is in bold on a tint of its own colour; – means the game has not finished yet. Press 📹 to watch a game again: final score, line score and every play. Hide tucks a day away on this device.</p>';
  }
  window.addEventListener("prefs", function () { if (loaded) show(loaded); });

  B.ready.then(function () {
    return Promise.all([get("standings.json"), get("team-records.json").catch(function () { return null; }), get("schedule.json"), get("elo.json").catch(function () { return null; }), get("game-log.json").catch(function () { return null; })]);
  }).then(function (r) {
    loaded = r;
    show(r);
  }).catch(function () { view.innerHTML = '<p class="muted">The standings are not available yet. They appear once the league has started.</p>'; });
})();
