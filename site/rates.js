// Rate stats shared by League stats (app.js) and the player page (player.js): AVG/OBP/SLG/OPS, ERA/WHIP/per-9 and the like
// filled in from the counts in each row, and OPS+ / ERA+ against the league in the same Scope and Phase.
(function () {
  "use strict";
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

  function parkFactor(parkFactors, team) {
    var pf = parkFactors, t = window.Brand && window.Brand.byName(team), id = t ? t.id : team;
    return pf && typeof pf[id] === "number" && pf[id] > 0 ? pf[id] : 1;
  }

  function fillPlus(header, rows, parkFactors) {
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
      var L = lg[key(r)], pf = parkFactor(parkFactors, r[at.Team]);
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

  /** A number's text with a true minus sign, and no minus on a zero. */
  function minus(s) { return /^-0(\.0*)?$/.test(s) ? s.slice(1) : s.replace(/^-/, "\u2212"); }

  window.Rates = { fillRates: fillRates, fillPlus: fillPlus, minus: minus };
})();
