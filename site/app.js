// The league stats site: static, no accounts. Each table is a JSON file in data/ (see index.json), loaded when its tab is opened.
// Counting stats come from the data; rates (AVG, ERA, PCT ...) are worked out here from the counts in the same row.

(function () {
  "use strict";

  var PAGE = 250;
  var DATA = "data/";
  var tabsEl = document.getElementById("tabs");
  var view = document.getElementById("view");
  var updatedEl = document.getElementById("updated");

  var index = null;
  var cache = {};
  var ABOUT = "About";

  // ---- Rates ---------------------------------------------------------------------------------

  var DEC = { "OPS+": 0, "ERA+": 0, AVG: 3, OBP: 3, SLG: 3, OPS: 3, PCT: 3, "Opp AVG": 3, ERA: 2, WHIP: 2, "K/9": 2, "BB/9": 2, "H/9": 2, "K/BB": 2, "RS/G": 2, "RA/G": 2, IP: 1 };

  function num(v) { return typeof v === "number" ? v : 0; }
  function ratio(a, b) { return b > 0 ? a / b : null; }

  /** Fills in the empty rate cells of a row from the counts beside them. `c` gives a column's value by its heading. */
  function fillRates(header, row) {
    var at = {};
    header.forEach(function (h, i) { at[h] = i; });
    var c = function (h) { return num(row[at[h]]); };
    var put = function (h, v) { if (h in at) row[at[h]] = v; };
    if ("AB" in at && "OBP" in at) {
      var tb = c("H") + c("2B") + 2 * c("3B") + 3 * c("HR");
      var obp = ratio(c("H") + c("BB"), c("PA")), slg = ratio(tb, c("AB"));
      put("AVG", ratio(c("H"), c("AB"))); put("OBP", obp); put("SLG", slg);
      put("OPS", c("PA") > 0 ? (obp || 0) + (slg || 0) : null);
    }
    if ("ERA" in at && "IP" in at) {
      var ip = c("IP"), whole = Math.trunc(ip), outs = whole * 3 + Math.round((ip - whole) * 10);
      put("ERA", ratio(27 * c("ER"), outs)); put("WHIP", ratio(3 * (c("BB") + c("H")), outs));
      put("K/9", ratio(27 * c("K"), outs)); put("BB/9", ratio(27 * c("BB"), outs)); put("H/9", ratio(27 * c("H"), outs));
      put("K/BB", c("BB") > 0 ? c("K") / c("BB") : null);
      put("Opp AVG", ratio(c("H"), c("BF") - c("BB")));
    }
    if ("PCT" in at && "W" in at && "L" in at) put("PCT", ratio(c("W"), c("W") + c("L")));
    if ("RS/G" in at && "W" in at) {
      put("RS/G", ratio(c("RS"), c("W") + c("L"))); put("RA/G", ratio(c("RA"), c("W") + c("L")));
    }
  }

  // ---- OPS+ and ERA+ ------------------------------------------------------------------------------
  // Compared with the league in the same Scope and Phase (every row of the table counts, pitchers' batting included),
  // then adjusted for the player's team park (index.json parkFactors, by team id; 1 = neutral, which every park is for now).
  //   OPS+ = 100 x (OBP / league OBP + SLG / league SLG - 1) / park factor
  //   ERA+ = 100 x league ERA / ERA x park factor   (a 0.00 ERA shows a dash)

  function parkFactor(team) {
    var pf = index && index.parkFactors, t = window.Brand && window.Brand.byName(team), id = t ? t.id : team;
    return pf && typeof pf[id] === "number" && pf[id] > 0 ? pf[id] : 1;
  }

  function fillPlus(header, rows) {
    var at = {};
    header.forEach(function (h, i) { at[h] = i; });
    var bat = "OPS+" in at, pit = "ERA+" in at;
    if (!bat && !pit) return;
    var key = function (r) { return r[at.Scope] + "|" + r[at.Phase]; };
    var c = function (r, h) { return num(r[at[h]]); };
    var outsOf = function (r) { var ip = c(r, "IP"), w = Math.trunc(ip); return w * 3 + Math.round((ip - w) * 10); };
    var lg = {};
    rows.forEach(function (r) {
      var L = lg[key(r)] || (lg[key(r)] = { pa: 0, ob: 0, ab: 0, tb: 0, er: 0, outs: 0 });
      if (bat) { L.pa += c(r, "PA"); L.ob += c(r, "H") + c(r, "BB"); L.ab += c(r, "AB"); L.tb += c(r, "H") + c(r, "2B") + 2 * c(r, "3B") + 3 * c(r, "HR"); }
      if (pit) { L.er += c(r, "ER"); L.outs += outsOf(r); }
    });
    rows.forEach(function (r) {
      var L = lg[key(r)], pf = parkFactor(r[at.Team]);
      if (bat) {
        var lobp = ratio(L.ob, L.pa), lslg = ratio(L.tb, L.ab), obp = r[at.OBP], slg = r[at.SLG];
        r[at["OPS+"]] = lobp && lslg && c(r, "PA") > 0 ? Math.round(100 * ((obp || 0) / lobp + (slg || 0) / lslg - 1) / pf) : null;
      }
      if (pit) {
        var lera = ratio(27 * L.er, L.outs), era = r[at.ERA];
        r[at["ERA+"]] = era === null || era === undefined || lera === null ? null : era === 0 ? Infinity : Math.round(100 * lera / era * pf);
      }
    });
  }

  // ---- Small helpers ---------------------------------------------------------------------------

  function esc(s) { return String(s).replace(/[&<>"']/g, function (ch) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]; }); }
  function slug(name) { return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }
  function el(html) { var t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstChild; }

  function fmt(header, v) {
    if (v === null || v === undefined || v === "") return "";
    if (v === Infinity) return "–";
    if (typeof v !== "number") return window.Brand ? window.Brand.label(v) : esc(v);
    var d = DEC[header];
    return d === undefined ? String(v) : v.toFixed(d);
  }

  function getJson(file) {
    if (cache[file]) return cache[file];
    cache[file] = fetch(DATA + file, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("Could not load " + file + " (" + r.status + ")");
      return r.json();
    });
    cache[file].catch(function () { delete cache[file]; });
    return cache[file];
  }

  // ---- Table view ---------------------------------------------------------------------------------

  var FILTERS = ["Scope", "Phase", "Category", "Value", "Season", "Round", "Team", "Opponent", "Batter's team", "Pitcher's team", "Made playoffs", "Result", "Higher seed", "Lower seed", "Winner", "Away", "Home"];
  var SEARCH = ["Player", "Batter", "Pitcher", "Team", "Opponent", "Away", "Home", "Higher seed", "Lower seed", "Winner"];
  var TEXT_COLS = { Scope: 1, Phase: 1, Category: 1, Value: 1, Player: 1, Team: 1, Opponent: 1, Batter: 1, Pitcher: 1, "Batter's team": 1, "Pitcher's team": 1, Round: 1, Date: 1, Start: 1, Away: 1, Home: 1, "Away starter": 1, "Home starter": 1, "Higher seed": 1, "Lower seed": 1, Winner: 1, Result: 1, Tiebreak: 1, Streak: 1, "Last 10": 1, "Made playoffs": 1, "Series (high-low)": 1, Home_: 1, Away_: 1 };

  function distinct(rows, i) {
    var seen = {}, out = [];
    rows.forEach(function (r) { var v = r[i]; if (v !== null && v !== "" && !(v in seen)) { seen[v] = 1; out.push(v); } });
    return out;
  }

  function showTable(t) {
    var header = t.header, rows = t.rows;
    rows.forEach(function (r) { fillRates(header, r); });
    fillPlus(header, rows);
    var col = {};
    header.forEach(function (h, i) { col[h] = i; });
    // The column that stays in view when scrolling sideways: the player or team name.
    var sticky = -1;
    ["Player", "Batter", "Team", "Away"].some(function (h) { if (h in col) { sticky = col[h]; return true; } return false; });

    var state = { filters: {}, search: "", sort: -1, dir: 1, shown: PAGE };
    var filterCols = FILTERS.filter(function (h) {
      if (!(h in col)) return false;
      var n = distinct(rows, col[h]).length;
      return n > 1 && n <= 80;
    });
    filterCols.forEach(function (h) {
      var opts = distinct(rows, col[h]);
      if (h === "Scope") state.filters[h] = opts.indexOf("Career") >= 0 ? "Career" : opts[0];
      else if (h === "Phase") state.filters[h] = opts.indexOf("Regular") >= 0 ? "Regular" : opts[0];
      else if (h === "Category") state.filters[h] = opts[0];
      else state.filters[h] = "";
    });
    var hasSearch = SEARCH.some(function (h) { return h in col; });

    view.innerHTML = "";
    var bar = el('<div class="filters"></div>');
    var selects = {};
    filterCols.forEach(function (h) {
      var label = el("<label>" + esc(h) + "<select></select></label>");
      selects[h] = label.querySelector("select");
      selects[h].addEventListener("change", function () { state.filters[h] = selects[h].value; state.shown = PAGE; if (h === "Category") fillValue(); redraw(); });
      bar.appendChild(label);
    });
    var searchBox = null;
    if (hasSearch) {
      var sl = el('<label>Search<input type="search" placeholder="Player or team" autocomplete="off"></label>');
      searchBox = sl.querySelector("input");
      searchBox.addEventListener("input", function () { state.search = searchBox.value.trim().toLowerCase(); state.shown = PAGE; redraw(); });
      bar.appendChild(sl);
    }
    var count = el('<p class="count" aria-live="polite"></p>');
    var wrap = el('<div class="wrap" tabindex="0" role="region" aria-label="' + esc(t.name) + ' table"></div>');
    var more = el('<div class="more"></div>');
    view.appendChild(bar); view.appendChild(count); view.appendChild(wrap); view.appendChild(more);

    function fillSelect(h, opts) {
      var s = selects[h], keepAll = h !== "Category";
      var cur = state.filters[h];
      s.innerHTML = (keepAll ? '<option value="">All</option>' : "") + opts.map(function (o) { return '<option value="' + esc(o) + '">' + esc(o) + "</option>"; }).join("");
      if (opts.indexOf(cur) < 0 && !(keepAll && cur === "")) state.filters[h] = keepAll ? "" : opts[0];
      s.value = state.filters[h];
    }
    function fillValue() {
      if (!("Value" in selects)) return;
      var rowsFor = "Category" in col && state.filters.Category ? rows.filter(function (r) { return r[col.Category] === state.filters.Category; }) : rows;
      fillSelect("Value", distinct(rowsFor, col.Value));
    }
    filterCols.forEach(function (h) { if (h !== "Value") fillSelect(h, distinct(rows, col[h])); });
    fillValue();

    function visible() {
      var searchCols = SEARCH.filter(function (h) { return h in col; }).map(function (h) { return col[h]; });
      var out = rows.filter(function (r) {
        for (var h in state.filters) { var f = state.filters[h]; if (f !== "" && String(r[col[h]]) !== f) return false; }
        if (state.search) {
          var hit = searchCols.some(function (i) { return String(r[i] === null ? "" : r[i]).toLowerCase().indexOf(state.search) >= 0; });
          if (!hit) return false;
        }
        return true;
      });
      if (state.sort >= 0) {
        var i = state.sort, d = state.dir;
        out = out.slice().sort(function (a, b) {
          var x = a[i], y = b[i];
          if (x === y) return 0;
          if (x === null || x === "") return (y === null || y === "") ? 0 : 1;
          if (y === null || y === "") return -1;
          if (typeof x === "number" && typeof y === "number") return (x - y) * d;
          return String(x).localeCompare(String(y), undefined, { numeric: true }) * d;
        });
      }
      return out;
    }

    function redraw() {
      var list = visible();
      var shownRows = list.slice(0, state.shown);
      var head = "<thead><tr>" + header.map(function (h, i) {
        var cls = (h in TEXT_COLS ? "l" : "") + (i === sticky ? " first" : "");
        var sort = state.sort === i ? (state.dir === 1 ? "ascending" : "descending") : "none";
        return '<th scope="col" class="' + cls + '" aria-sort="' + sort + '"><button type="button" data-i="' + i + '">' + esc(h) + "</button></th>";
      }).join("") + "</tr></thead>";
      var body = "<tbody>" + shownRows.map(function (r) {
        return "<tr" + (window.Brand && window.Brand.isFollowed.apply(null, r.filter(function (v) { return typeof v === "string"; })) ? ' class="followed"' : "") + ">" + r.map(function (v, i) {
          var h = header[i];
          var cls = (h in TEXT_COLS || typeof v === "string" ? "l" : "") + (i === sticky ? " first" : "");
          return '<td class="' + cls + '">' + fmt(h, v) + "</td>";
        }).join("") + "</tr>";
      }).join("") + "</tbody>";
      var scrollTop = wrap.scrollTop, scrollLeft = wrap.scrollLeft;
      wrap.innerHTML = list.length ? "<table>" + head + body + "</table>" : '<p class="muted" style="padding:12px">No rows yet.</p>';
      wrap.scrollTop = scrollTop; wrap.scrollLeft = scrollLeft;
      count.textContent = list.length + (list.length === 1 ? " row" : " rows") + (list.length > shownRows.length ? ", showing " + shownRows.length : "");
      more.innerHTML = "";
      if (list.length > shownRows.length) {
        var b = el('<button type="button" class="btn">Show more</button>');
        b.addEventListener("click", function () { state.shown += PAGE; redraw(); });
        more.appendChild(b);
      }
    }
    wrap.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("button[data-i]");
      if (!b) return;
      var i = Number(b.getAttribute("data-i"));
      if (state.sort === i) state.dir = -state.dir;
      else { state.sort = i; state.dir = (header[i] in TEXT_COLS) ? 1 : -1; }
      state.shown = PAGE;
      redraw();
    });
    currentRedraw = redraw;
    redraw();
  }
  var currentRedraw = null;
  window.addEventListener("prefs", function () { if (currentRedraw && document.body.contains(view.querySelector("table"))) currentRedraw(); });

  // ---- About ------------------------------------------------------------------------------------------

  function showAbout() {
    var seasons = index ? index.seasons : 0;
    var last = index && index.lastPlayed ? index.lastPlayed : "n/a";
    view.innerHTML =
      '<div class="about">' +
      "<h2>League stats</h2>" +
      "<p>Seasons played: " + esc(seasons) + ". Last playoffs ended " + esc(last) + ".</p>" +
      "<h2>How to read this site</h2>" +
      "<p>Every table has filters above it. Use them to pick a Scope (Career or a single season), a Phase (Regular or Playoffs), a player or a team. Click a column heading to sort.</p>" +
      "<p>The Splits tables break each line down by game conditions. Category is one of Time, Day, Date, Zodiac, Direction or Location; Value is the setting in that category (for example Time = Night, Day = Friday, Location = Home).</p>" +
      "<p>Head to Head and Batter vs Pitcher are all-time totals. Head to Head has one row per team per opponent, so filter either column to see a team’s record against everyone.</p>" +
      "<p>Standings carry over between seasons: each home-versus-away matchup keeps its most recent result. Standings History holds each season’s final table.</p>" +
      "<h2>Definitions</h2>" +
      "<p>PA = plate appearances. AB = PA minus walks. AVG = H / AB. OBP = (H + BB) / PA. SLG = total bases / AB. OPS = OBP + SLG. OPS+ compares a hitter's OPS with the league's in the same season and phase: 100 is league average, 120 is 20% better. OPS+ = 100 × (OBP ÷ league OBP + SLG ÷ league SLG − 1), divided by the park factor (every park is neutral for now).</p>" +
      "<p>RBI = runs that scored on the play (none on a double play). The sim has no errors, hit-by-pitch or sacrifices.</p>" +
      "<p>IP is written the baseball way: 6.2 means six and two thirds innings. ERA = 9 x ER / IP. Every run allowed is earned. WHIP = (BB + H) / IP. ERA+ = 100 × league ERA ÷ ERA, times the park factor: 100 is league average and higher is better. A pitcher who has allowed no runs shows a dash.</p>" +
      "<p>W and L go to the two starting pitchers. Pitchers also bat, so they appear on the Batting tables.</p>" +
      "<p>Streak is the current run of wins (W) or losses (L). Last 10 is the record in the final ten games of that scope.</p>" +
      "<p>A player’s Team is the team they play for now.</p>" +
      "</div>";
  }

  // ---- Tabs ---------------------------------------------------------------------------------------------

  function currentName() {
    var h = decodeURIComponent(location.hash.replace(/^#/, ""));
    var names = index.tables.map(function (t) { return t.name; }).concat([ABOUT]);
    for (var i = 0; i < names.length; i++) if (slug(names[i]) === h) return names[i];
    return index.tables.length ? index.tables[0].name : ABOUT;
  }

  function route() {
    var name = currentName();
    Array.prototype.forEach.call(tabsEl.querySelectorAll("a"), function (a) {
      if (a.getAttribute("data-name") === name) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    if (name === ABOUT) { showAbout(); return; }
    var entry = index.tables.filter(function (t) { return t.name === name; })[0];
    view.innerHTML = '<p class="muted">Loading…</p>';
    getJson(entry.file).then(function (t) {
      if (currentName() === name) showTable(t);
    }).catch(function (e) {
      view.innerHTML = '<p class="error">' + esc(e.message) + '</p><p><button type="button" class="btn" id="retry">Try again</button></p>';
      document.getElementById("retry").addEventListener("click", route);
    });
  }

  function fmtUpdated(iso) {
    try {
      return new Intl.DateTimeFormat(undefined, { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) + " ET";
    } catch (e) { return ""; }
  }

  (window.Brand ? window.Brand.ready : Promise.resolve()).then(function () { return getJson("index.json"); }).then(function (idx) {
    index = idx;
    updatedEl.textContent = idx.updated ? "Updated " + fmtUpdated(idx.updated) : "";
    var names = idx.tables.map(function (t) { return t.name; }).concat([ABOUT]);
    tabsEl.innerHTML = names.map(function (n) { return '<a href="#' + slug(n) + '" data-name="' + esc(n) + '">' + esc(n) + "</a>"; }).join("");
    window.addEventListener("hashchange", route);
    route();
  }).catch(function (e) {
    view.innerHTML = '<p class="error">The stats are not available right now (' + esc(e.message) + "). Try again in a few minutes.</p>";
  });
})();
