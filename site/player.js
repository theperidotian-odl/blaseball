// Player page (player.html#t=<team id>&p=<player name>): who the player is (number, team, position, star ratings), batting and
// pitching by season with a career row, the last 10 games (each linking to its replay) and any awards or award-race spots.
// Built in the browser from data/roster.json, batting.json, pitching.json, game-log.json, awards.json, award-race.json and the
// saved plays of each recent game (worked out with the box score's own code, window.BoxScore.compute).
// Player names on box scores, Rosters, League stats and Awards link here through Brand.playerHref.
(function () {
  "use strict";
  var B = window.Brand, view = document.getElementById("view");
  function esc(s) { return String(s).replace(/[&<>"']/g, function (ch) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]; }); }
  function get(f) { return fetch("data/" + f + "?t=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); }
  function stars(v, label) { return '<span class="stars" style="--v:' + v + '" role="img" aria-label="' + label + " " + v + ' out of 5 stars">★★★★★</span>'; }
  var POS = { C: "Catcher", "1B": "First base", "2B": "Second base", "3B": "Third base", SS: "Shortstop", LF: "Left field", CF: "Center field", RF: "Right field", P: "Pitcher" };
  var DEC = { WAR: 1, WAA: 1, "Bat runs": 1, "Steal runs": 1, "DP runs": 1, "Field runs": 1, "Pitch runs": 1, "OPS+": 0, "ERA+": 0, AVG: 3, OBP: 3, SLG: 3, OPS: 3, "Opp AVG": 3, ERA: 2, WHIP: 2, "K/9": 2, "BB/9": 2, "H/9": 2, "K/BB": 2, IP: 1 };
  var WAR = ["G", "WAR", "WAA", "Bat runs", "Steal runs", "DP runs", "Field runs"], PWAR = ["G", "WAR", "WAA", "Pitch runs", "Bat runs", "Steal runs", "DP runs"];
  var BAT = ["G", "PA", "AB", "R", "H", "2B", "3B", "HR", "RBI", "BB", "K", "SB", "AVG", "OBP", "SLG", "OPS", "OPS+"];
  var PIT = ["G", "W", "L", "IP", "BF", "H", "R", "ER", "HR", "BB", "K", "ERA", "ERA+", "WHIP", "K/9"];

  function params() {
    var o = {};
    location.hash.replace(/^#/, "").split("&").forEach(function (kv) { var i = kv.indexOf("="); if (i > 0) o[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1)); });
    return o;
  }
  function fmt(h, v) {
    if (v === null || v === undefined || v === "" || v === Infinity) return "–";
    if (typeof v !== "number") return esc(v);
    var d = DEC[h], s = d === undefined ? String(v) : window.Rates.minus(v.toFixed(d));
    return d === 3 ? s.replace(/^0\./, ".") : s;
  }
  // Rows of a stats table for this player, seasons first (regular then playoffs), career last.
  function rowsFor(table, name, teamName, cols, parkFactors) {
    if (!table) return [];
    if (!table.filled) { table.rows.forEach(function (r) { window.Rates.fillRates(table.header, r); }); window.Rates.fillPlus(table.header, table.rows, parkFactors); table.filled = true; }
    var c = {}; table.header.forEach(function (n, i) { c[n] = i; });
    var rows = table.rows.filter(function (r) { return r[c.Player] === name && r[c.Team] === teamName; });
    function rank(r) { var m = /^Season (\d+)$/.exec(r[c.Scope]); return (m ? +m[1] : 1e6) * 2 + (r[c.Phase] === "Regular" ? 0 : 1); }
    rows.sort(function (a, b) { return rank(a) - rank(b); });
    return rows.map(function (r) { return { label: r[c.Scope] + (r[c.Phase] === "Regular" ? "" : " · " + r[c.Phase]), career: r[c.Scope] === "Career", v: cols.map(function (k) { return r[c[k]]; }) }; });
  }
  // WAR and the runs behind it: one row a season, career last (the table has no playoff rows).
  function warRows(table, name, teamName, cols) {
    if (!table) return [];
    var c = {}; table.header.forEach(function (n, i) { c[n] = i; });
    var rows = table.rows.filter(function (r) { return r[c.Player] === name && r[c.Team] === teamName; });
    return rows.filter(function (r) { return r[c.Scope] !== "Career"; }).concat(rows.filter(function (r) { return r[c.Scope] === "Career"; }))
      .map(function (r) { return { label: r[c.Scope], career: r[c.Scope] === "Career", v: cols.map(function (k) { return r[c[k]]; }) }; });
  }
  function statTable(title, cols, rows) {
    if (!rows.length) return "";
    return "<h2>" + esc(title) + '</h2><div class="pscroll"><table class="pstats"><thead><tr><th class="l"></th>' + cols.map(function (k) { return "<th>" + esc(k) + "</th>"; }).join("") + "</tr></thead><tbody>" +
      rows.map(function (r) { return "<tr" + (r.career ? ' class="career"' : "") + '><td class="l">' + esc(r.label) + "</td>" + r.v.map(function (v, i) { return "<td>" + fmt(cols[i], v) + "</td>"; }).join("") + "</tr>"; }).join("") + "</tbody></table></div>";
  }

  // ---- Recent games ----
  function secOf(start) { var p = String(start).split(":").map(Number); return p[0] * 3600 + (p[1] || 0) * 60 + (p[2] || 0); }
  function recentGames(log, name, team, pitcher, idOf) {
    if (!log) return [];
    var c = {}; log.header.forEach(function (n, i) { c[n] = i; });
    var mine = log.rows.filter(function (r) {
      var away = r[c.Away] === team.name, home = r[c.Home] === team.name;
      if (!away && !home) return false;
      return !pitcher || r[c[away ? "Away starter" : "Home starter"]] === name;
    });
    return mine.slice(-10).reverse().map(function (r) {
      var away = r[c.Away] === team.name;
      return { date: r[c.Date], sec: secOf(r[c.Start]), away: idOf(r[c.Away]), home: idOf(r[c.Home]), as: r[c["Away score"]], hs: r[c["Home score"]], mineAway: away, phase: r[c.Phase] };
    });
  }
  function gameLine(g, plays, name, pitcher) {
    if (!plays || !window.BoxScore) return null;
    var box = window.BoxScore.compute(plays, Infinity), side = g.mineAway ? "away" : "home", out = null;
    plays.P.forEach(function (n, i) {
      if (n !== name) return;
      var b = box.bat[i], p = box.pit[i];
      if (b && b.side === side) { out = out || {}; out.bat = b; }
      if (p && p.side === side) { out = out || {}; out.pit = p; out.dec = box.dec[i]; }
    });
    return out;
  }
  function batText(b) {
    if (!b) return "Did not bat";
    var bits = [b.h + "-for-" + b.ab];
    if (b.hr) bits.push((b.hr > 1 ? b.hr + " " : "") + "HR");
    if (b.rbi) bits.push(b.rbi + " RBI");
    if (b.r) bits.push(b.r + " R");
    if (b.bb) bits.push(b.bb + " BB");
    if (b.k) bits.push(b.k + " K");
    if (b.sb) bits.push(b.sb + " SB");
    return bits.join(", ");
  }
  function pitText(p, dec) {
    return (dec ? dec + ", " : "") + Math.floor(p.outs / 3) + "." + (p.outs % 3) + " IP, " + p.h + " H, " + p.r + " R, " + p.bb + " BB, " + p.k + " K, " + p.pc + " pitches";
  }
  function recentTable(games, lines, name, pitcher, teamId) {
    if (!games.length) return "<h2>Last 10 games</h2><p class=\"muted\">No games yet.</p>";
    var h = '<h2>Last 10 games</h2><div class="pscroll"><table class="pstats recent"><thead><tr><th class="l">Date</th><th class="l">Opponent</th><th class="l">Result</th><th class="l">' + (pitcher ? "Pitching" : "Batting") + '</th><th class="l"></th></tr></thead><tbody>';
    games.forEach(function (g, i) {
      var opp = g.mineAway ? g.home : g.away, mine = g.mineAway ? g.as : g.hs, theirs = g.mineAway ? g.hs : g.as, won = mine > theirs;
      var t = B.byId(opp), l = lines[i];
      var line = !l ? "–" : pitcher ? (l.pit ? pitText(l.pit, l.dec) : "–") + (l.bat ? '<div class="line">At bat: ' + esc(batText(l.bat)) + "</div>" : "") : batText(l.bat);
      var href = "game.html#d=" + encodeURIComponent(g.date) + "&s=" + g.sec + "&a=" + encodeURIComponent(g.away) + "&h=" + encodeURIComponent(g.home);
      h += '<tr><td class="l">' + esc(window.When.day(window.When.instant(g.date, g.sec))) + (g.phase !== "Regular" ? ' <span class="muted">' + esc(g.phase) + "</span>" : "") + '</td><td class="l">' + (g.mineAway ? "@ " : "vs ") + (t ? B.label(t.name) : esc(opp)) +
        '</td><td class="l"><span class="res' + (won ? ' won" style="--tint:' + esc((B.byId(teamId) || {}).primary || "") + '"' : '"') + "><b>" + (won ? "W" : "L") + "</b> " + mine + "–" + theirs + "</span></td><td class=\"l\">" + line +
        '</td><td class="l"><a class="rcam" href="' + href + '" title="Watch this game again" aria-label="Replay">🎥</a></td></tr>';
    });
    return h + "</tbody></table></div>";
  }

  // ---- Awards ----
  function ordinal(n) { var s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
  function awardsBlock(awards, race, name, teamName) {
    var items = [];
    if (awards && awards.rows) {
      var c = {}; awards.header.forEach(function (n, i) { c[n] = i; });
      awards.rows.forEach(function (r) {
        if (r[c.Player] !== name || r[c.Team] !== teamName) return;
        var place = r[c.Place];
        items.push((place === 1 || place === "1" || place === "Winner" ? "🏆 " : "") + "Season " + r[c.Season] + " · " + r[c.Award] + (r[c.Position] ? " (" + r[c.Position] + ")" : "") + " · " + (typeof place === "number" ? ordinal(place) : place));
      });
    }
    if (race && race.season && !race.final && race.awards) {
      race.awards.forEach(function (a) {
        (a.race || []).forEach(function (p, i) {
          if (p.name === name && p.team === teamName) items.push("📈 Season " + race.season + " " + a.label + (a.pos ? " (" + a.pos + ")" : "") + " race: " + ordinal(i + 1));
        });
      });
    }
    return "<h2>Awards</h2>" + (items.length ? '<ul class="awlist">' + items.map(function (t) { return "<li>" + esc(t) + "</li>"; }).join("") + "</ul>" : '<p class="muted">None yet.</p>');
  }

  function draw() {
    var q = params(), name = q.p || "", teamId = q.t || "";
    if (!name) { view.innerHTML = '<p>No player picked. Find one on <a href="rosters.html">Team Rosters</a>.</p>'; return; }
    document.title = name + " · ODL's Blaseball";
    Promise.all([get("roster.json"), get("batting.json"), get("pitching.json"), get("game-log.json"), get("awards.json"), get("award-race.json"), get("index.json"), get("war.json")]).then(function (r) {
      var pf = r[6] && r[6].parkFactors;
      var roster = r[0], teams = roster ? roster.teams : [];
      var has = function (t) { return t.players.some(function (x) { return x.name === name; }); };
      // the team in the link, or (All-Star and Toilet Bowl box scores, a player who moved) the team the player is on now
      var team = teams.filter(function (t) { return t.id === teamId && has(t); })[0] || teams.filter(has)[0] ||
        teams.filter(function (t) { return t.id === teamId; })[0] || { id: teamId, name: (B.byId(teamId) || {}).name || teamId, players: [] };
      var p = team.players.filter(function (x) { return x.name === name; })[0] || null;
      var pitcher = p ? p.pos === "P" : rowsFor(r[2], name, team.name, PIT, pf).length > 0;
      var idOf = function (full) { var t = teams.filter(function (x) { return x.name === full; })[0]; return t ? t.id : full; };
      var T = B.byId(team.id) || {};
      var head = '<div class="teamhead phead" style="' + B.cardStyle(team.id) + '"><div class="pname">' + (p && p.num !== undefined ? '<span class="pnum">#' + esc(p.num) + "</span> " : "") + esc(name) + "</div>" +
        '<div class="psub">' + (T.emoji ? esc(T.emoji) + " " : "") + esc(team.name) + (p ? " · " + esc(POS[p.pos] || p.pos) + (p.order !== undefined ? " · " + (pitcher ? "Rotation spot " : "Bats ") + p.order + (pitcher ? "" : ordinal(p.order).replace(/^\d+/, "")) : "") : "") + "</div></div>";
      var ratings = "";
      if (p && roster.unlocked && p.stars) {
        var labels = ["Batting", "Baserunning", pitcher ? "Pitching" : "Defense"];
        ratings = '<div class="pstars">' + labels.map(function (l, i) { return '<div><span class="muted">' + l + "</span> " + stars(p.stars[i], l) + "</div>"; }).join("") + "</div>";
      }
      // concessions being digested (no numbers: attributes are private)
      var food = p && p.digest && p.digest.length ? "<h2>Digesting</h2>" + '<ul class="awlist digest">' + p.digest.map(function (d) {
        return "<li>" + esc(d.e) + " <b>" + esc(d.i) + "</b> · " + d.left + (d.left === 1 ? " game" : " games") + " left" + (d.f ? ' <span class="muted">' + esc(d.f) + "</span>" : "") + "</li>";
      }).join("") + "</ul>" : "";
      var bat = statTable("Batting", BAT, rowsFor(r[1], name, team.name, BAT, pf));
      var pit = statTable("Pitching", PIT, rowsFor(r[2], name, team.name, PIT, pf));
      var war = statTable("WAR", pitcher ? PWAR : WAR, warRows(r[7], name, team.name, pitcher ? PWAR : WAR));
      var games = recentGames(r[3], name, team, pitcher, idOf);
      var body = '<div class="roster pbody">' + ratings + food + war + (pitcher ? pit + bat : bat + pit) + '<div id="recent">' + recentTable(games, [], name, pitcher, team.id) + "</div>" + awardsBlock(r[4], r[5], name, team.name) + "</div>";
      view.innerHTML = head + body;
      // each recent game's line, from its saved plays
      Promise.all(games.map(function (g) {
        return fetch("data/plays/" + g.date + "/" + g.sec + "-" + g.away + "-" + g.home + ".json").then(function (x) { return x.ok ? x.json() : null; }).catch(function () { return null; });
      })).then(function (plays) {
        var lines = games.map(function (g, i) { return gameLine(g, plays[i], name, pitcher); });
        var el = document.getElementById("recent");
        if (el) el.innerHTML = recentTable(games, lines, name, pitcher, team.id);
      });
    });
  }
  B.ready.then(draw);
  window.addEventListener("hashchange", draw);
  window.addEventListener("prefs", draw);
})();
