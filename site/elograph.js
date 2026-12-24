// Standings page: "Elo by games played", one line per team, one tab per season. Data: data/elo.json "games"
// ([season, date, phase, away, home, away score, home score, away Elo after, home Elo after], in the order they counted).
// x is the team's own game number in that season (0 = the rating it brought into the season); y is its Elo after that game.
(function () {
  "use strict";
  var B = function () { return window.Brand; };
  var NS = "http://www.w3.org/2000/svg";
  var state = { season: null, focus: null };
  function esc(s) { return String(s).replace(/[&<>"']/g, function (ch) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]; }); }
  function team(id) { return B().byId(id) || { id: id, code: id, name: id, emoji: "", primary: "" }; }
  // Games are played in the daytime, so noon Eastern stands in for the start time the file leaves out.
  function fmtDate(d) { return window.When.day(window.When.instant(d, 43200)); }

  // Per season, per team: [{ elo, game info }...] starting with the rating carried in.
  function series(games) {
    var bySeason = {}, last = {};
    games.forEach(function (g) {
      var s = g[0], S = bySeason[s] || (bySeason[s] = {});
      [[g[3], g[4], g[5], g[6], g[7], "@"], [g[4], g[3], g[6], g[5], g[8], "vs"]].forEach(function (x) {
        var id = x[0], line = S[id];
        if (!line) line = S[id] = [{ elo: last[id] === undefined ? 1500 : last[id] }];
        var prev = line[line.length - 1].elo;
        line.push({ elo: x[4], d: x[4] - prev, opp: x[1], my: x[2], their: x[3], where: x[5], date: g[1], phase: g[2] });
        last[id] = x[4];
      });
    });
    return bySeason;
  }

  function el(name, attrs) { var e = document.createElementNS(NS, name); for (var k in attrs) e.setAttribute(k, attrs[k]); return e; }

  function render(box, elo) {
    if (!elo || !elo.games || !elo.games.length) { box.innerHTML = '<p class="muted">The graph appears once the first game has finished.</p>'; return; }
    var all = series(elo.games), seasons = Object.keys(all).map(Number).sort(function (a, b) { return a - b; });
    if (state.season === null || !all[state.season]) state.season = seasons[seasons.length - 1];
    if (state.focus === null) state.focus = B().followed() || "";
    var S = all[state.season], ids = Object.keys(S);
    var tabs = '<div class="egtabs" role="tablist">' + seasons.map(function (s) {
      return '<button role="tab" data-season="' + s + '" aria-selected="' + (s === state.season) + '">Season ' + s + "</button>";
    }).join("") + "</div>";
    var legend = '<div class="eglegend">' + ids.slice().sort(function (a, b) { return S[b][S[b].length - 1].elo - S[a][S[a].length - 1].elo; }).map(function (id) {
      var t = team(id);
      return '<button data-team="' + esc(id) + '" aria-pressed="' + (state.focus === id) + '" style="--c:' + esc(t.primary || "var(--muted)") + '"><i></i>' + esc(t.emoji) + " " + esc(t.code) + " " + S[id][S[id].length - 1].elo + "</button>";
    }).join("") + "</div>";
    box.innerHTML = tabs + '<div class="egwrap"><div class="egtip" hidden></div></div>' + legend;
    draw(box.querySelector(".egwrap"), S, ids);
    box.querySelectorAll(".egtabs button").forEach(function (b) { b.onclick = function () { state.season = +b.dataset.season; render(box, elo); }; });
    box.querySelectorAll(".eglegend button").forEach(function (b) { b.onclick = function () { state.focus = state.focus === b.dataset.team ? "" : b.dataset.team; render(box, elo); }; });
  }

  function draw(wrap, S, ids) {
    var W = Math.max(320, wrap.clientWidth || 800), narrow = W < 600, H = narrow ? 300 : 380;
    var m = { l: 44, r: narrow ? 42 : 52, t: 12, b: 44 };
    var maxN = 1, lo = 1500, hi = 1500;
    ids.forEach(function (id) { maxN = Math.max(maxN, S[id].length - 1); S[id].forEach(function (p) { lo = Math.min(lo, p.elo); hi = Math.max(hi, p.elo); }); });
    lo = Math.floor((lo - 10) / 25) * 25; hi = Math.ceil((hi + 10) / 25) * 25;
    var x = function (n) { return m.l + (W - m.l - m.r) * n / maxN; }, y = function (v) { return m.t + (H - m.t - m.b) * (hi - v) / (hi - lo); };
    var svg = el("svg", { viewBox: "0 0 " + W + " " + H, width: W, height: H, role: "img", "aria-label": "Elo by games played, one line per team" });
    var grid = el("g", { class: "eggrid" });
    var step = hi - lo > 200 ? 50 : 25;
    for (var v = lo; v <= hi; v += step) {
      grid.appendChild(el("line", { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: v === 1500 ? "base" : "" }));
      var tl = el("text", { x: m.l - 6, y: y(v) + 4, "text-anchor": "end" }); tl.textContent = v; grid.appendChild(tl);
    }
    var every = Math.max(1, Math.ceil(maxN / (narrow ? 6 : 12)));
    for (var n = 0; n <= maxN; n += every) { var tx = el("text", { x: x(n), y: H - 26, "text-anchor": "middle" }); tx.textContent = n; grid.appendChild(tx); }
    var xl = el("text", { x: m.l + (W - m.l - m.r) / 2, y: H - 6, "text-anchor": "middle", class: "axis" }); xl.textContent = "Games played"; grid.appendChild(xl);
    svg.appendChild(grid);
    var lines = el("g", {}), focusG = el("g", {}), labels = el("g", { class: "eglabels" });
    var ends = [];
    var order = ids.slice().sort(function (a, b) { return (a === state.focus) - (b === state.focus); });
    order.forEach(function (id) {
      var t = team(id), pts = S[id].map(function (p, i) { return x(i).toFixed(1) + "," + y(p.elo).toFixed(1); }).join(" ");
      var on = state.focus === id, dim = state.focus && !on;
      var g = el("g", { class: "egline" + (on ? " on" : "") + (dim ? " dim" : ""), "data-team": id, style: "--c:" + (t.primary || "var(--muted)") });
      g.appendChild(el("polyline", { points: pts, class: "halo" }));
      g.appendChild(el("polyline", { points: pts, class: "ln" }));
      (on ? focusG : lines).appendChild(g);
      var lp = S[id][S[id].length - 1];
      ends.push({ id: id, code: t.code, y: y(lp.elo), x: x(S[id].length - 1), on: on, dim: dim, c: t.primary });
    });
    // Labels at the end of each line, nudged apart so none overlap.
    ends.sort(function (a, b) { return a.y - b.y; });
    for (var i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 11) ends[i].y = ends[i - 1].y + 11;
    var over = ends.length ? ends[ends.length - 1].y - (H - m.b) : 0;
    if (over > 0) for (var j = ends.length - 1; j >= 0; j--) { ends[j].y -= over; if (j && ends[j - 1].y > ends[j].y - 11) over = ends[j - 1].y - (ends[j].y - 11); else break; }
    ends.forEach(function (e) {
      var lt = el("text", { x: W - m.r + 6, y: e.y + 3.5, class: (e.on ? "on" : "") + (e.dim ? " dim" : ""), style: "--c:" + (e.c || "var(--ink)"), "data-team": e.id }); lt.textContent = e.code; labels.appendChild(lt);
    });
    svg.appendChild(lines); svg.appendChild(focusG); svg.appendChild(labels);
    var dot = el("circle", { r: 4.5, class: "egdot", visibility: "hidden" }); svg.appendChild(dot);
    wrap.insertBefore(svg, wrap.firstChild);

    // Hover or tap: the nearest team's point at that game number.
    var tip = wrap.querySelector(".egtip");
    function at(ev) {
      var r = svg.getBoundingClientRect(), sx = (ev.clientX - r.left) * W / r.width, sy = (ev.clientY - r.top) * H / r.height;
      var n = Math.round((sx - m.l) / (W - m.l - m.r) * maxN); n = Math.max(0, Math.min(maxN, n));
      var best = null, bd = 1e9;
      ids.forEach(function (id) { var p = S[id][n]; if (!p) return; var dd = Math.abs(y(p.elo) - sy) - (id === state.focus ? 6 : 0); if (dd < bd) { bd = dd; best = id; } });
      if (!best) return hide();
      var p = S[best][n], t = team(best);
      dot.setAttribute("cx", x(n)); dot.setAttribute("cy", y(p.elo)); dot.setAttribute("visibility", "visible"); dot.style.fill = t.primary || "var(--ink)";
      svg.querySelectorAll(".egline.hov").forEach(function (g) { g.classList.remove("hov"); });
      var g = svg.querySelector('.egline[data-team="' + best + '"]'); if (g) { g.classList.add("hov"); g.parentNode.appendChild(g); }
      var o = p.opp ? team(p.opp) : null;
      tip.innerHTML = "<b>" + esc(t.emoji + " " + t.name) + "</b><br>" + (n === 0 ? "Start of season " + state.season :
        "Game " + n + " · " + esc(fmtDate(p.date)) + (p.phase === "Playoffs" ? " · Playoffs" : "") + "<br>" + (p.my > p.their ? "W" : p.my < p.their ? "L" : "T") + " " + p.my + "–" + p.their + " " + p.where + " " + esc(o.emoji + " " + o.code)) +
        "<br>Elo <b>" + p.elo + "</b>" + (n ? ' <span class="' + (p.d >= 0 ? "up" : "down") + '">(' + (p.d >= 0 ? "+" : "") + p.d + ")</span>" : "");
      tip.hidden = false;
      var left = x(n) * r.width / W, top = y(p.elo) * r.height / H;
      tip.style.left = Math.min(r.width - tip.offsetWidth - 4, Math.max(4, left + 12)) + "px";
      tip.style.top = Math.max(4, top - tip.offsetHeight - 10) + "px";
    }
    function hide() { tip.hidden = true; dot.setAttribute("visibility", "hidden"); svg.querySelectorAll(".egline.hov").forEach(function (g) { g.classList.remove("hov"); }); }
    svg.addEventListener("pointermove", at); svg.addEventListener("pointerdown", at); svg.addEventListener("pointerleave", hide);
  }

  var last = null, lastBox = null;
  window.addEventListener("prefs", function () { state.focus = null; });
  window.addEventListener("resize", function () { if (lastBox) render(lastBox, last); });
  window.EloGraph = { render: function (box, elo) { last = elo; lastBox = box; render(box, elo); } };
})();
