// Team emoji and colours, from branding.json (one entry per team: emoji, primary and secondary colour as #rrggbb). A team with
// an empty entry has no emoji and gets neutral colours. Used by the stats page and the live page.

(function () {
  "use strict";
  var byId = {}, byName = {};
  var HEX = /^#[0-9a-fA-F]{6}$/;

  function luminance(hex) {
    var c = [1, 3, 5].map(function (i) {
      var v = parseInt(hex.substr(i, 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  /** Black or white text, whichever has the higher contrast ratio against this colour (white backgrounds get black text). */
  function textOn(hex) {
    var l = luminance(hex);
    var withBlack = (l + 0.05) / (0.0 + 0.05), withWhite = 1.05 / (l + 0.05);
    return withBlack >= withWhite ? "#000000" : "#ffffff";
  }

  function cb() { return !!(window.Prefs && window.Prefs.colorblind()); }

  // The ⚙️ Settings menu's switches, with the same names and order as the sister leagues' sites.
  var SWITCHES = [
    { key: "cb", label: "Colorblind mode", on: cb, flip: function () { window.Prefs.setColorblind(!cb()); } },
    { key: "dark", label: "Dark mode", on: function () { return window.Prefs.scheme() === "dark"; }, flip: function () { window.Prefs.setScheme(window.Prefs.scheme() === "dark" ? "light" : "dark"); } },
    { key: "emoji", label: "Emoji background", on: function () { return window.Prefs.emojiBackground(); }, flip: function () { window.Prefs.setEmojiBackground(!window.Prefs.emojiBackground()); } },
  ];

  // The viewer's choices, in the page header: the team to follow and the Settings menu, saved on this device (theme.js).
  function controls() {
    var top = document.querySelector("header.top");
    if (!top || !window.Prefs || document.getElementById("prefs")) return;
    // One row per team: byId also holds each renamed team's old codes, which point at the same team.
    var teams = Object.keys(byId).filter(function (k) { return byId[k].id === k && !byId[k].event; }).map(function (k) { return byId[k]; }).sort(function (a, b) { return a.name < b.name ? -1 : 1; });
    var bar = document.createElement("div");
    bar.id = "prefs";
    bar.className = "prefs";
    bar.innerHTML = '<div class="tod" id="todclock" title="The league\'s time of day and the time in New York. The site\'s colors follow it."></div><div class="prefrow">' +
      '<div class="follow"><button type="button" class="pill" id="followbtn" aria-haspopup="true" aria-expanded="false" aria-controls="followmenu"></button>' +
      '<ul class="menu" id="followmenu" role="menu" hidden>' +
      '<li role="none"><button type="button" role="menuitemradio" data-id="">No team</button></li>' +
      teams.map(function (t) { return '<li role="none"><button type="button" role="menuitemradio" data-id="' + esc(t.id) + '">' + esc(t.name) + (t.emoji ? " " + esc(t.emoji) : "") + "</button></li>"; }).join("") +
      "</ul></div>" +
      '<div class="follow settings"><button type="button" class="pill" id="setbtn" aria-haspopup="true" aria-expanded="false" aria-controls="setmenu" aria-label="Settings" title="Settings">⚙️<span class="setlbl"> Settings</span></button>' +
      '<ul class="menu" id="setmenu" role="menu" hidden>' +
      SWITCHES.map(function (s) { return '<li role="none"><button type="button" role="menuitemcheckbox" data-set="' + s.key + '"><span>' + s.label + '</span><i class="switch" aria-hidden="true"></i></button></li>'; }).join("") +
      "</ul></div></div>";
    // the title and these controls share the title strip, a deeper shade than the rest of the header
    var strip = document.createElement("div");
    strip.className = "titlebar";
    var h1 = top.querySelector("h1");
    top.insertBefore(strip, top.firstChild);
    if (h1) strip.appendChild(h1);
    // The time-of-day tracker between the title and the clock: this block's emoji travels along the bar towards the next one's.
    var track = document.createElement("div");
    track.className = "todbar";
    track.id = "todbar";
    track.innerHTML = '<div class="todtrack" role="progressbar" aria-valuemin="0" aria-valuemax="100"><div class="todfill"></div><span class="todnow" aria-hidden="true"></span></div>' +
      '<span class="todnext" aria-hidden="true"></span><div class="todleft"></div>';
    strip.appendChild(track);
    strip.appendChild(bar);
    if (window.Prefs && window.Prefs.tick) window.Prefs.tick();
    var btn = bar.querySelector("#followbtn"), menu = bar.querySelector("#followmenu"), setBtn = bar.querySelector("#setbtn"), setMenu = bar.querySelector("#setmenu");
    function sync() {
      var t = byId[window.Prefs.followed()];
      btn.innerHTML = "Your team" + (t && t.emoji ? " " + esc(t.emoji) : "") + ' <span aria-hidden="true">▾</span>';
      btn.title = t ? "Following " + t.name : "Follow a team";
      Array.prototype.forEach.call(menu.querySelectorAll("button"), function (b) { b.setAttribute("aria-checked", String(b.getAttribute("data-id") === (t ? t.id : ""))); });
      SWITCHES.forEach(function (s) { setMenu.querySelector('[data-set="' + s.key + '"]').setAttribute("aria-checked", String(s.on())); });
    }
    // Both menus: a click on the button opens or closes, arrows move, Esc or a click elsewhere closes.
    function dropdown(b, m) {
      function open(on) { m.hidden = !on; b.setAttribute("aria-expanded", String(on)); if (on) (m.querySelector('[role="menuitemradio"][aria-checked="true"]') || m.querySelector("button")).focus(); }
      b.addEventListener("click", function () { open(m.hidden); });
      m.addEventListener("keydown", function (e) {
        var items = Array.prototype.slice.call(m.querySelectorAll("button")), i = items.indexOf(document.activeElement);
        if (e.key === "ArrowDown") { e.preventDefault(); items[Math.min(items.length - 1, i + 1)].focus(); }
        else if (e.key === "ArrowUp") { e.preventDefault(); items[Math.max(0, i - 1)].focus(); }
        else if (e.key === "Escape") { open(false); b.focus(); }
      });
      document.addEventListener("click", function (e) { if (!m.hidden && !b.parentNode.contains(e.target)) open(false); });
      return open;
    }
    var openTeams = dropdown(btn, menu);
    dropdown(setBtn, setMenu);
    // The switches stay open while the viewer tries them.
    setMenu.addEventListener("click", function (e) {
      var b = e.target.closest("button[data-set]");
      if (b) SWITCHES.filter(function (s) { return s.key === b.getAttribute("data-set"); })[0].flip();
    });
    menu.addEventListener("click", function (e) {
      var b = e.target.closest("button[data-id]");
      if (!b) return;
      window.Prefs.setFollowed(b.getAttribute("data-id"));
      openTeams(false); btn.focus();
    });
    window.addEventListener("prefs", sync);
    sync();
    if (window.Prefs.tick) window.Prefs.tick();
  }


  function esc(s) { return String(s).replace(/[&<>"']/g, function (ch) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]; }); }

  function fetchTeams() {
    return fetch("branding.json?t=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : { teams: [] }; }).catch(function () { return { teams: [] }; }).then(function (b) {
      (b.teams || []).forEach(function (t) {
        var team = { id: t.id, code: t.code || t.id, name: t.name, event: t.event || "", emoji: t.emoji || "", primary: HEX.test(t.primary || "") ? t.primary : "", secondary: HEX.test(t.secondary || "") ? t.secondary : "" };
        byId[t.id] = team; byName[t.name] = team;
        // A renamed team is still found by its old code and name (old links, and a team followed before the rename).
        (t.formerly || []).forEach(function (old) { byId[old] = byId[old] || team; byName[old] = byName[old] || team; if (window.Prefs && window.Prefs.followed() === old) window.Prefs.setFollowed(t.id); });
      });
    });
  }
  // A tessellated pattern of every league team's emoji behind the page (grey and faint, like the one behind a game card).
  // Exhibition sides are left out. Settings > Emoji background hides it (style.css).
  function pageTile() {
    var seen = {}, list = [];
    Object.keys(byId).forEach(function (k) { var t = byId[k]; if (t.id === k && !t.event && t.emoji && !seen[k]) { seen[k] = 1; list.push(t.emoji); } });
    if (!list.length) return;
    // A large tile (24 by 14, wider than most screens) with the teams in a shuffled order in tidy offset rows, so the repeat is hard to spot.
    // The shuffle is seeded, so every page draws the same background. A team never sits close to another copy of itself.
    var cols = 24, rows = 14, cell = 84, w = cols * cell, h = rows * cell, body = "", seed = 20270101;
    function rand() { seed = (seed * 48271) % 2147483647; return seed / 2147483647; }
    var grid = [], used = list.map(function () { return 0; });
    function near(i, t) {
      var r = Math.floor(i / cols), c = i % cols;
      for (var dr = -2; dr <= 2; dr++) for (var dc = -2; dc <= 2; dc++)
        if (grid[((r + dr + rows) % rows) * cols + ((c + dc + cols) % cols)] === t) return true;
      return false;
    }
    for (var i = 0; i < cols * rows; i++) {
      var free = [];
      list.forEach(function (e, t) { if (!near(i, t)) free.push(t); });
      var least = Math.min.apply(null, free.map(function (t) { return used[t]; }));
      var pool = free.filter(function (t) { return used[t] <= least + 1; });
      var pick = pool[Math.floor(rand() * pool.length)];
      grid[i] = pick; used[pick]++;
      var row = Math.floor(i / cols);
      var x = (i % cols) * cell + (row % 2 ? cell / 2 : 0) + cell / 4 + 0 * rand(); // the draw keeps the shuffle as approved
      var y = row * cell + cell / 2 + 0 * rand(); // the draw keeps the shuffle as approved
      var tilt = rand() < 0.5 ? -18 : 14;
      for (var dx = -w; dx <= w; dx += w) for (var dy = -h; dy <= h; dy += h) {
        var px = x + dx, py = y + dy;
        if (px > -40 && px < w + 40 && py > -40 && py < h + 40)
          body += '<text x="' + px + '" y="' + py + '" font-size="38" transform="rotate(' + tilt + " " + px + " " + py + ')">' + esc(list[pick]) + "</text>";
      }
    }
    function url(op) {
      return 'url("data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '"><filter id="g"><feColorMatrix type="saturate" values="0"/></filter>' +
        '<g filter="url(#g)" opacity="' + op + '" text-anchor="middle" dominant-baseline="central">' + body + "</g></svg>") + '")';
    }
    var root = document.documentElement.style;
    root.setProperty("--page-tile-l", url(0.11));
    root.setProperty("--page-tile-d", url(0.07));
  }

  var refreshing = null;

  window.Brand = {
    ready: fetchTeams().then(function () {
      pageTile();
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", controls); else controls();
    }),
    /** Reads branding.json again (a page left open while a team was renamed or recoloured). Resolves when done. */
    refresh: function () {
      if (!refreshing) refreshing = fetchTeams().then(function () { setTimeout(function () { refreshing = null; }, 60000); });
      return refreshing;
    },
    byId: function (id) { return byId[id]; },
    byName: function (name) { return byName[name]; },
    /** The player page of a player (team id or full team name, and the player's name). */
    playerHref: function (team, name) {
      var t = byId[team] || byName[team], id = t ? t.id : team;
      return "player.html#t=" + encodeURIComponent(id) + "&p=" + encodeURIComponent(name);
    },
    /** A player's name as a link to their page, as safe HTML. */
    playerLink: function (team, name, text) {
      var e = function (s) { return String(s).replace(/[&<>"']/g, function (ch) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]; }); };
      return '<a class="plink" href="' + e(window.Brand.playerHref(team, name)) + '">' + e(text === undefined ? name : text) + "</a>";
    },
    /** The team's name with its emoji in front, as safe HTML. Anything that is not a team name comes back escaped as it is.
     *  In colorblind mode the team's code is added, so a team never depends on its colours to be told apart. */
    label: function (name) {
      var t = byName[name];
      if (!t) return esc(name);
      var code = cb() ? '<span class="abbr">' + esc(t.code) + "</span> " : "";
      return (t.emoji ? esc(t.emoji) + " " : "") + code + esc(name);
    },
    /** Inline style that fills a card with the team's colours (primary, with a secondary stripe) and a readable text colour.
     *  In colorblind mode the card stays on the page colours and the team's colours become a stripe at its left edge. */
    cardStyle: function (id) {
      var t = byId[id];
      if (!t || !t.primary) return "";
      if (cb()) return "background:var(--panel);color:var(--ink);box-shadow:inset 6px 0 0 " + t.primary + ",inset 12px 0 0 " + (t.secondary || t.primary) + ";padding-left:20px;--on2:var(--ink);";
      var sec = t.secondary || t.primary;
      return "background:linear-gradient(90deg," + t.primary + " 0," + t.primary + " 88%," + sec + " 88%," + sec + " 100%);color:" + textOn(t.primary) + ";--on2:" + textOn(sec) + ";";
    },
    textOn: textOn,
    /** A team colour for a bar or line on the background `bg`: the colour itself, or, when it would fade into the background, the
     *  nearest mix towards white (dark mode) or black (light mode) that stands out at 3 to 1. */
    visible: function (hex, bg) {
      var dark = window.Prefs && window.Prefs.scheme() === "dark", b = luminance(bg), out = hex;
      for (var t = 0.05; t <= 1; t += 0.05) {
        var l = luminance(out);
        if ((Math.max(l, b) + 0.05) / (Math.min(l, b) + 0.05) >= 3) break;
        out = window.Prefs.mix(hex, dark ? "#ffffff" : "#000000", t);
      }
      return out;
    },
    /** The team the viewer follows on this device ("" for none). */
    followed: function () { return window.Prefs ? window.Prefs.followed() : ""; },
    /** True when the game, row or team involves the followed team. Takes team ids or names. */
    isFollowed: function () {
      var f = window.Prefs ? window.Prefs.followed() : "";
      if (!f) return false;
      var t = byId[f];
      for (var i = 0; i < arguments.length; i++) if (arguments[i] === f || (t && arguments[i] === t.name)) return true;
      return false;
    },
    colorblind: cb,
    /** A favicon (SVG data address) showing the team's emoji. */
    favicon: function (id) {
      var t = byId[id];
      if (!t || !t.emoji) return "";
      return "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text y=".9em" font-size="90">' + t.emoji + "</text></svg>");
    },
  };
})();
