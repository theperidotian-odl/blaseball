// Site colours by the league's time of day, plus the viewer's saved choices (followed team, colorblind mode).
//
// The colours follow the sim's own time-of-day blocks on the Eastern clock (the same blocks as the boons and banes):
//   dawn 5-7am (pink), morning 8-10am (yellow), midday 11am-1pm (sky blue), afternoon 2-4pm (orange), night 5pm-4am (purple).
// Around each change the colours fade from one block to the next over 10 minutes (5 before the hour to 5 after).
// Light or dark follows the viewer's device. Every pair used for text meets WCAG AA contrast in both (see tools/contrast.mjs).
//
// Loaded in <head> without defer on every page, so the colours are set before the page is drawn.

(function () {
  "use strict";
  var ET = "America/New_York";
  var FADE_MIN = 10;

  // bg: page, panel: cards and tables, stripe/hover: table rows, line: borders, muted: secondary text,
  // accent/accentInk: table headers, buttons, active tabs; head/headInk: the page header band; follow: a followed team's rows;
  // chip/chipInk: the Your team and Colorblind buttons, a deeper shade of the header so they stand out from the page pills.
  var PALETTES = {
    light: {
      dawn:      { bg: "#fbeef3", panel: "#ffffff", stripe: "#fdf6f9", hover: "#f7e1ea", line: "#ebd3dd", muted: "#5e5560", accent: "#9c2257", accentInk: "#ffffff", head: "#f6bfd5", headInk: "#2a0f1c", follow: "#fde2ec", focus: "#9c2257", chip: "#ee9dbd", chipInk: "#2a0f1c" },
      morning:   { bg: "#fbf5d9", panel: "#ffffff", stripe: "#fdfaeb", hover: "#f4ebc0", line: "#e6dcae", muted: "#5b5745", accent: "#6e5400", accentInk: "#ffffff", head: "#f7d94f", headInk: "#2b2300", follow: "#fbeea6", focus: "#6e5400", chip: "#eec52a", chipInk: "#2b2300" },
      midday:    { bg: "#e9f4fc", panel: "#ffffff", stripe: "#f4f9fd", hover: "#d8eaf7", line: "#cbdfee", muted: "#4f5d69", accent: "#1b5c8c", accentInk: "#ffffff", head: "#9dd3f5", headInk: "#0b2638", follow: "#d2ebfb", focus: "#1b5c8c", chip: "#6dbbeb", chipInk: "#0b2638" },
      afternoon: { bg: "#fcefe2", panel: "#ffffff", stripe: "#fef7f0", hover: "#f7dfc8", line: "#edd3bb", muted: "#5f5348", accent: "#9a4300", accentInk: "#ffffff", head: "#fbb574", headInk: "#2e1400", follow: "#fde0c4", focus: "#9a4300", chip: "#f6964a", chipInk: "#2e1400" },
      night:     { bg: "#f0ecf8", panel: "#ffffff", stripe: "#f8f6fc", hover: "#e4dcf3", line: "#d9d0ec", muted: "#575168", accent: "#56379a", accentInk: "#ffffff", head: "#cbb6f0", headInk: "#1d1238", follow: "#e6dcfa", focus: "#56379a", chip: "#b39be6", chipInk: "#1d1238" },
    },
    dark: {
      dawn:      { bg: "#1c1317", panel: "#261a20", stripe: "#2b1e25", hover: "#33232c", line: "#45303b", muted: "#c0a9b4", accent: "#f4a6c6", accentInk: "#2a0f1c", head: "#5a2340", headInk: "#fde8f0", follow: "#4a2236", focus: "#f4a6c6", chip: "#7a2d55", chipInk: "#fde8f0" },
      morning:   { bg: "#1a1810", panel: "#232017", stripe: "#29261b", hover: "#312d20", line: "#433d2a", muted: "#bdb594", accent: "#f2d56b", accentInk: "#2b2300", head: "#4b3d08", headInk: "#fff6cf", follow: "#3d3510", focus: "#f2d56b", chip: "#66530c", chipInk: "#fff6cf" },
      midday:    { bg: "#10181f", panel: "#17222b", stripe: "#1b2832", hover: "#21303b", line: "#2e4150", muted: "#a2b6c5", accent: "#8ccbf2", accentInk: "#0b2638", head: "#123e5c", headInk: "#e3f3fd", follow: "#143650", focus: "#8ccbf2", chip: "#1a5579", chipInk: "#e3f3fd" },
      afternoon: { bg: "#1d150f", panel: "#271d15", stripe: "#2d221a", hover: "#36291f", line: "#4a382a", muted: "#c7ad96", accent: "#f7ad6e", accentInk: "#2e1400", head: "#5a2d0b", headInk: "#feeadb", follow: "#4a2a12", focus: "#f7ad6e", chip: "#7a3e10", chipInk: "#feeadb" },
      night:     { bg: "#16121e", panel: "#1f1a2a", stripe: "#251f32", hover: "#2c253b", line: "#3c3350", muted: "#b3a8c9", accent: "#bba4ee", accentInk: "#1d1238", head: "#3a2468", headInk: "#efe8fd", follow: "#33255a", focus: "#bba4ee", chip: "#4f3289", chipInk: "#efe8fd" },
    },
  };
  // Text colours that carry a meaning, the same all day: good (an Elo gain, a win), bad (a loss) and live. Colorblind mode swaps
  // green and red for blue and orange.
  var STATUS = {
    light: { good: "#1a6b38", bad: "#b3261e", live: "#b3261e" },
    dark: { good: "#6fdc98", bad: "#ffa8a0", live: "#ff8a80" },
    lightCb: { good: "#00598c", bad: "#964200", live: "#964200" },
    darkCb: { good: "#7cc4f5", bad: "#ffb070", live: "#ffb070" },
  };
  var INK = { light: "#1c1f23", dark: "#e8eaed" };
  var ORDER = ["night", "dawn", "morning", "midday", "afternoon"];
  var LABEL = { dawn: "Dawn", morning: "Morning", midday: "Midday", afternoon: "Afternoon", night: "Night" };
  // the hour (Eastern) each block starts
  var STARTS = [[5, "dawn"], [8, "morning"], [11, "midday"], [14, "afternoon"], [17, "night"]];

  function blockAt(hour) {
    var b = "night";
    STARTS.forEach(function (s) { if (hour >= s[0]) b = s[1]; });
    return b;
  }

  /** Seconds after midnight on the Eastern clock. */
  function easternSec(ms) {
    var p = {};
    new Intl.DateTimeFormat("en-US", { timeZone: ET, hourCycle: "h23", hour: "numeric", minute: "numeric", second: "numeric" })
      .formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = +x.value; });
    return p.hour * 3600 + p.minute * 60 + p.second;
  }

  /** The block now, and if a change is within 5 minutes, the block being faded to or from and how far (0 to 1). */
  // ?tod=midday (or dawn, morning, afternoon, night) previews a block; ?tod=10:57 previews an Eastern clock time
  var preview = (location.search.match(/[?&]tod=([\w:]+)/) || [])[1];
  if (preview === "noon") preview = "midday"; // the old name of the block

  function phaseAt(ms) {
    var sec = easternSec(ms), half = FADE_MIN * 30;
    if (preview && LABEL[preview]) return { block: preview, from: preview, to: preview, t: 0 };
    if (preview && /^\d{1,2}:\d\d$/.test(preview)) { var hm = preview.split(":"); sec = +hm[0] * 3600 + +hm[1] * 60; }
    for (var i = 0; i < STARTS.length; i++) {
      var edge = STARTS[i][0] * 3600;
      if (Math.abs(sec - edge) < half) {
        var from = blockAt(STARTS[i][0] - 1), to = STARTS[i][1];
        return { block: sec < edge ? from : to, from: from, to: to, t: (sec - (edge - half)) / (2 * half) };
      }
    }
    var b = blockAt(Math.floor(sec / 3600));
    return { block: b, from: b, to: b, t: 0 };
  }

  function hex(h) { return [1, 3, 5].map(function (i) { return parseInt(h.substr(i, 2), 16); }); }
  function mix(a, b, t) {
    if (a === b || t <= 0) return a;
    if (t >= 1) return b;
    var x = hex(a), y = hex(b);
    return "#" + x.map(function (v, i) { var n = Math.round(v + (y[i] - v) * t); return (n < 16 ? "0" : "") + n.toString(16); }).join("");
  }

  var darkQuery = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  // Light or dark: the viewer's own pick (the header's toggle, saved on this device) or else the device's setting.
  function scheme() { return prefs.theme === "dark" || prefs.theme === "light" ? prefs.theme : darkQuery && darkQuery.matches ? "dark" : "light"; }
  function applyTheme() {
    if (prefs.theme) root.setAttribute("data-theme", prefs.theme); else root.removeAttribute("data-theme");
    root.style.colorScheme = scheme();
  }

  var root = document.documentElement, current = "";
  function apply() {
    var s = scheme(), ph = phaseAt(Date.now());
    var a = PALETTES[s][ph.from], b = PALETTES[s][ph.to];
    var vars = { "--ink": INK[s] }, st = STATUS[s + (prefs.cb ? "Cb" : "")];
    Object.keys(st).forEach(function (k) { vars["--" + k] = st[k]; });
    Object.keys(a).forEach(function (k) { vars["--" + k.replace(/[A-Z]/g, function (c) { return "-" + c.toLowerCase(); })] = mix(a[k], b[k], ph.t); });
    var key = JSON.stringify(vars) + ph.block;
    clock();
    if (key === current) return;
    current = key;
    Object.keys(vars).forEach(function (k) { root.style.setProperty(k, vars[k]); });
    root.setAttribute("data-tod", ph.block);
    clock();
  }

  // The header's clock: the league's time-of-day block and the time in New York, to the minute.
  function clock() {
    var el = document.getElementById("todclock");
    if (!el) return;
    var t = new Date().toLocaleTimeString("en-US", { timeZone: ET, hour: "numeric", minute: "2-digit" });
    if (preview && /^\d{1,2}:\d\d$/.test(preview)) { var hm = preview.split(":"); t = ((+hm[0] + 11) % 12 + 1) + ":" + hm[1] + (+hm[0] < 12 ? " AM" : " PM"); }
    var text = LABEL[phaseAt(Date.now()).block] + " · " + t + " ET";
    if (el.textContent !== text) el.textContent = text;
  }

  // The tracker bar (built in branding.js): how far through this block the Eastern clock is, with the next block's emoji at the end.
  var EMOJI = { dawn: "🐓", morning: "🍳", midday: "🌞", afternoon: "🫖", night: "🌛" };
  var SPAN = { dawn: [5, 8], morning: [8, 11], midday: [11, 14], afternoon: [14, 17], night: [17, 29] }; // night runs to 5am
  var NEXT = { dawn: "morning", morning: "midday", midday: "afternoon", afternoon: "night", night: "dawn" };
  function trackerAt(ms) {
    var sec = easternSec(ms);
    if (preview && /^\d{1,2}:\d\d$/.test(preview)) { var hm = preview.split(":"); sec = +hm[0] * 3600 + +hm[1] * 60; }
    var b = blockAt(Math.floor(sec / 3600));
    if (preview && LABEL[preview]) { b = preview; sec = (SPAN[b][0] + (SPAN[b][1] - SPAN[b][0]) * 0.4) * 3600 % 86400; }
    var start = SPAN[b][0] * 3600, len = (SPAN[b][1] - SPAN[b][0]) * 3600;
    var into = (sec - start + 86400) % 86400;
    return { block: b, next: NEXT[b], frac: Math.min(1, into / len), left: Math.max(0, len - into) };
  }
  function inWords(s) {
    var m = Math.ceil(s / 60);
    if (m < 60) return m + " min";
    var h = Math.floor(m / 60), r = m % 60;
    return h + " hr" + (r ? " " + r + " min" : "");
  }
  function tracker() {
    var el = document.getElementById("todbar");
    if (!el) return;
    var t = trackerAt(Date.now()), pct = (t.frac * 100).toFixed(3) + "%";
    el.querySelector(".todfill").style.width = pct;
    var now = el.querySelector(".todnow");
    now.style.left = pct;
    if (now.textContent !== EMOJI[t.block]) now.textContent = EMOJI[t.block];
    var nx = el.querySelector(".todnext");
    if (nx.textContent !== EMOJI[t.next]) nx.textContent = EMOJI[t.next];
    var words = LABEL[t.next] + " in " + inWords(t.left);
    var left = el.querySelector(".todleft");
    if (left.textContent !== words) left.textContent = words;
    var bar = el.querySelector(".todtrack");
    bar.setAttribute("aria-valuenow", String(Math.round(t.frac * 100)));
    bar.setAttribute("aria-label", LABEL[t.block] + ", " + Math.round(t.frac * 100) + "% through; " + words);
  }

  // ---- Saved choices (this device only) -----------------------------------------------------------

  function read(k) { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } }
  function write(k, v) { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch (e) { /* private mode: keep it for this page only */ } }
  var prefs = { follow: read("odl.follow"), cb: read("odl.colorblind") === "1", theme: read("odl.theme"), plain: read("odl.emojiBackground") === "off" };
  function applyCb() { root.classList.toggle("cb", prefs.cb); root.classList.toggle("plain", prefs.plain); }

  window.Prefs = {
    followed: function () { return prefs.follow; },
    setFollowed: function (id) { prefs.follow = id || ""; write("odl.follow", prefs.follow); changed(); },
    colorblind: function () { return prefs.cb; },
    setColorblind: function (on) { prefs.cb = !!on; write("odl.colorblind", on ? "1" : ""); applyCb(); apply(); changed(); },
    /** The faint pattern of both teams' emoji behind a game card. */
    emojiBackground: function () { return !prefs.plain; },
    setEmojiBackground: function (on) { prefs.plain = !on; write("odl.emojiBackground", on ? "" : "off"); applyCb(); changed(); },
    mix: mix,
    /** "light" or "dark", as the page is showing now. */
    scheme: function () { return scheme(); },
    /** Switches between light and dark and remembers it on this device. */
    setScheme: function (s) { prefs.theme = s === "dark" || s === "light" ? s : ""; write("odl.theme", prefs.theme); applyTheme(); current = ""; apply(); changed(); },
    block: function () { return phaseAt(Date.now()).block; },
    tick: function () { clock(); tracker(); },
    label: LABEL,
    order: ORDER,
    palettes: PALETTES,
    ink: INK,
    status: STATUS,
  };
  function changed() { window.dispatchEvent(new CustomEvent("prefs")); }

  applyCb();
  applyTheme();
  apply();
  setInterval(apply, 5000);
  setInterval(tracker, 1000); // the bar's own transition fills in between, so it glides
  if (darkQuery && darkQuery.addEventListener) darkQuery.addEventListener("change", function () { applyTheme(); current = ""; apply(); changed(); });
  document.addEventListener("DOMContentLoaded", apply);
})();
