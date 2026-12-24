// Stat glossary: hovering any table header that names a stat shows its full name, what it means and how it is worked out
// (a small tooltip on hover; phones, which cannot hover, are left as they are). Loaded on every page; it watches the page so tables drawn later
// (tabs, pop-outs, refreshes) get their tooltips too. In this sim there are no errors, hit-by-pitches or sacrifices, which keeps
// some formulas simpler than MLB's.
(function () {
  "use strict";
  // header text -> [full name, meaning, formula or ""]
  var G = {
    "G": ["Games", "Games played (for a fielder: games with fielding recorded).", ""],
    "WAR": ["Wins above replacement", "Wins a player has added over a fill-in anyone could pick up. 0 is a fill-in. Batting table: everything but pitching. Pitching table: pitching only. Regular season only.", "wins above average + wins of an average player over a .294 team, by playing time"],
    "WAA": ["Wins above average", "The same runs turned into wins, compared with an average player: 0 is average.", ""],
    "Bat runs": ["Batting runs", "Runs added at the plate compared with an average hitter. Pitchers are compared with other pitchers.", ""],
    "Steal runs": ["Steal runs", "Runs from stolen bases and lost to being caught, compared with the league average.", "0.15 × SB − 0.5 × CS − average"],
    "DP runs": ["Double play runs", "Runs saved by hitting into fewer double plays than average.", ""],
    "Field runs": ["Fielding runs", "Runs saved by turning more balls into outs than an average fielder. Counted from Wed, Dec 9, 2026.", "0.87 × (plays made − lg out rate × chances)"],
    "Pos runs": ["Position adjustment", "Runs for how hard the position is in MLB: catcher and shortstop get the most, first base the least.", ""],
    "Pitch runs": ["Pitching runs", "Runs allowed compared with an average pitcher over the same innings, less the help from his fielders.", ""],
    "PA": ["Plate appearances", "Every time a batter finishes a turn at the plate.", "AB + BB"],
    "AB": ["At bats", "Plate appearances that are not walks.", "PA − BB"],
    "H": ["Hits", "Batters: times reaching base on a hit. Pitchers: hits allowed.", "1B + 2B + 3B + HR"],
    "2B": ["Doubles", "Hits where the batter reaches second base.", ""],
    "3B": ["Triples", "Hits where the batter reaches third base.", ""],
    "HR": ["Home runs", "Batters: home runs hit. Pitchers: home runs allowed.", ""],
    "R": ["Runs", "Batters: times crossing home plate. Pitchers and teams: runs scored (or allowed, for a pitcher).", ""],
    "RBI": ["Runs batted in", "Runs that score because of the batter's plate appearance (not on a double play).", ""],
    "BB": ["Walks (bases on balls)", "Four balls: the batter goes to first. Pitchers: walks allowed.", ""],
    "K": ["Strikeouts", "Three strikes. Batters: times struck out. Pitchers: batters struck out.", ""],
    "SB": ["Stolen bases", "Times a runner stole a base.", ""],
    "CS": ["Caught stealing", "Times a runner was thrown out trying to steal.", ""],
    "AVG": ["Batting average", "How often an at bat ends in a hit.", "H ÷ AB"],
    "OBP": ["On-base percentage", "How often a batter reaches base on a hit or a walk.", "(H + BB) ÷ PA"],
    "SLG": ["Slugging percentage", "Bases per at bat: rewards extra-base hits.", "(1B + 2×2B + 3×3B + 4×HR) ÷ AB"],
    "OPS": ["On-base plus slugging", "Getting on base and hitting for power, in one number.", "OBP + SLG"],
    "OPS+": ["Adjusted OPS", "OPS compared with the league average in the same season and phase. 100 is average; 120 is 20% better, 80 is 20% worse.", "100 × (OBP ÷ lg OBP + SLG ÷ lg SLG − 1) ÷ park factor"],
    "W": ["Wins", "Teams: games won. Pitchers: wins credited to the starter of the winning team.", ""],
    "L": ["Losses", "Teams: games lost. Pitchers: losses charged to the starter of the losing team.", ""],
    "PCT": ["Winning percentage", "Share of games won.", "W ÷ (W + L)"],
    "IP": ["Innings pitched", "Outs recorded while pitching, in innings. .1 and .2 mean one and two extra outs.", "outs ÷ 3"],
    "BF": ["Batters faced", "Plate appearances against the pitcher.", ""],
    "ER": ["Earned runs", "Runs allowed. The sim has no errors, so every run is earned.", ""],
    "ERA": ["Earned run average", "Runs allowed per nine innings.", "9 × ER ÷ IP"],
    "ERA+": ["Adjusted ERA", "ERA compared with the league average in the same season and phase. 100 is average and higher is better; a dash means no runs allowed yet.", "100 × lg ERA ÷ ERA × park factor"],
    "WHIP": ["Walks plus hits per inning pitched", "Base runners allowed per inning.", "(BB + H) ÷ IP"],
    "K/9": ["Strikeouts per nine innings", "", "9 × K ÷ IP"],
    "BB/9": ["Walks per nine innings", "", "9 × BB ÷ IP"],
    "H/9": ["Hits per nine innings", "", "9 × H ÷ IP"],
    "K/BB": ["Strikeout-to-walk ratio", "Strikeouts for every walk.", "K ÷ BB"],
    "Opp AVG": ["Opponents' batting average", "How often an at bat against the pitcher ends in a hit.", "H ÷ (BF − BB)"],
    "PC": ["Pitch count", "Pitches thrown.", ""],
    "RS": ["Runs scored", "Runs a team scored.", ""],
    "RA": ["Runs allowed", "Runs scored against a team.", ""],
    "Diff": ["Run differential", "Runs scored minus runs allowed. A tiebreaker in the standings.", "RS − RA"],
    "RS/G": ["Runs scored per game", "", "RS ÷ (W + L)"],
    "RA/G": ["Runs allowed per game", "", "RA ÷ (W + L)"],
    "Streak": ["Streak", "Current run of wins (W) or losses (L) in a row.", ""],
    "Last 10": ["Last 10 games", "Wins and losses in the team's last ten games.", ""],
    "Tiebreak": ["Tiebreak", "How teams level on wins were ordered: run differential, then the last head-to-head game, then runs scored.", ""],
    "Elo": ["Elo rating", "Lifetime team strength: starts at 1500, goes up with wins and down with losses, more for beating a stronger team. Never resets.", "change = 20 × (result − expected)"],
    "Favored": ["Favored", "The better-rated team and its chance to win, from the Elo ratings.", "1 ÷ (1 + 10^((other Elo − Elo) ÷ 400))"],
    "Value": ["Value", "MVP: runs created above an average hitter. Bly Bloung: runs saved against the league rate, plus 0.3 per win over losses. Rookie of the Year: either, by role.", "MVP: RC − league RC per PA × PA, where RC = (H + BB) × TB ÷ (AB + BB)"],
    "Out rate": ["Out rate", "Share of balls hit to a fielder that he turned into outs.", "plays made ÷ chances"],
    "Chances": ["Chances", "Balls in play hit to this fielder (his defense decides hit or out).", ""],
    "Plays made": ["Plays made", "Chances turned into outs.", ""],
    "Pos": ["Position", "C catcher, 1B first base, 2B second base, SS shortstop, 3B third base, LF/CF/RF left/center/right field, P pitcher.", ""],
  };
  G["Position"] = G.Pos;

  function tip(text) {
    var e = G[text];
    if (!e) return "";
    return e[0] + (e[0] !== text ? " (" + text + ")" : "") + (e[1] ? "\n" + e[1] : "") + (e[2] ? "\nFormula: " + e[2] : "");
  }
  function label(th) {
    var b = th.querySelector("button");
    return ((b || th).textContent || "").replace(/[▲▼↑↓]/g, "").trim();
  }
  function apply(root) {
    var ths = (root.querySelectorAll ? root : document).querySelectorAll("th");
    for (var i = 0; i < ths.length; i++) {
      var th = ths[i];
      if (th.hasAttribute("data-tip")) continue;
      var t = tip(label(th));
      th.setAttribute("data-tip", t ? "1" : "0");
      if (t) th.setAttribute("data-tip-text", t);
    }
  }

  // The tooltip: one box, placed under the header being hovered (kept on screen).
  var box = null;
  function show(th) {
    if (!box) { box = document.createElement("div"); box.className = "stattip"; box.setAttribute("role", "tooltip"); document.body.appendChild(box); }
    var lines = th.getAttribute("data-tip-text").split("\n");
    box.innerHTML = "";
    lines.forEach(function (l, i) {
      var d = document.createElement("div");
      d.className = i === 0 ? "st-name" : l.indexOf("Formula: ") === 0 ? "st-formula" : "st-what";
      d.textContent = l;
      box.appendChild(d);
    });
    box.style.display = "block";
    var r = th.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
    var left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
    var top = r.bottom + 6 + h > window.innerHeight ? r.top - h - 6 : r.bottom + 6;
    box.style.left = left + window.scrollX + "px";
    box.style.top = top + window.scrollY + "px";
  }
  function hide() { if (box) box.style.display = "none"; }
  var canHover = window.matchMedia ? window.matchMedia("(hover: hover)").matches : true;
  if (canHover) {
    document.addEventListener("mouseover", function (e) {
      var th = e.target.closest && e.target.closest('th[data-tip="1"]');
      if (th) show(th); else hide();
    });
    document.addEventListener("scroll", hide, true);
  }
  window.StatGlossary = { entries: G, tip: tip };
  function start() {
    apply(document);
    var pending = false;
    new MutationObserver(function () {
      if (pending) return;
      pending = true;
      requestAnimationFrame(function () { pending = false; apply(document); });
    }).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
