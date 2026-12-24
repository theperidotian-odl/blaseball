// Dates and times, written one way on every page: "Wed, Dec 23", "7:00 AM EST" and "Wed, Dec 23 · 7:00 AM EST", always in the
// viewer's own time zone. The league keeps its schedule on the Eastern clock (a date plus seconds after midnight).
(function () {
  "use strict";
  var ET = "America/New_York";
  // Browsers that will not say where the viewer is report none, "Etc/Unknown" or plain UTC (privacy modes); the league's Eastern
  // clock is used then.
  var LOCAL = (function () {
    var z = "";
    try { z = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) { /* very old browser */ }
    return z && !/^(UTC|Etc\/(UTC|GMT|Unknown|Universal|Zulu))$/i.test(z) ? z : "";
  })();
  var ZONE = LOCAL || ET;

  function offsetAt(ms) {
    var p = {}; new Intl.DateTimeFormat("en-US", { timeZone: ET, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
      .formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = +x.value; });
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
  }
  function time(ms) { return new Date(ms).toLocaleTimeString("en-US", { timeZone: ZONE, hour: "numeric", minute: "2-digit", timeZoneName: "short" }); }
  function day(ms) { return new Date(ms).toLocaleDateString("en-US", { timeZone: ZONE, weekday: "short", month: "short", day: "numeric" }); }

  window.When = {
    /** An Eastern date ("2026-12-23") and seconds after midnight, as a real instant in milliseconds. */
    instant: function (date, sec) {
      var d = date.split("-").map(Number), guess = Date.UTC(d[0], d[1] - 1, d[2]) + sec * 1000;
      return guess - offsetAt(guess - offsetAt(guess));
    },
    /** "15:00:00" as seconds after midnight. */
    secOf: function (hhmm) { var p = String(hhmm || "").split(":").map(Number); return (p[0] || 0) * 3600 + (p[1] || 0) * 60 + (p[2] || 0); },
    time: time,
    day: day,
    dayTime: function (ms) { return day(ms) + " · " + time(ms); },
    todayET: function () { return new Date().toLocaleDateString("en-CA", { timeZone: ET }); },
    /** The one note about time zones. */
    note: LOCAL ? "Times are in your time zone." : "Your browser did not share a time zone, so times are Eastern.",
  };
})();
