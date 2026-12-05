# Handoff: daily Match Day Recap (scheduled task in Claude)

Give this whole document to a Claude session. Its job: create **one scheduled task** that, every day at **4:00pm Eastern**, reads the Blaseball ODL league's public data and writes a **300-500 word sportscaster-style recap** of that day's match day, as an **editable Claude Doc** the owner can read and edit. Nothing is posted anywhere else.

## 1. Decisions already made (do not re-ask)

| Topic | Decision |
|---|---|
| Output | One new Claude Doc per match day, titled `Match Day Recap: Season <S>, Day <D>`. The owner reads and edits it in Claude. No Discord, no site page. |
| Voice and length | Sportscaster, energetic prose, **300-500 words**. |
| Schedule | Daily, **4:00pm America/New_York** (follows daylight saving). Cron form: `CRON_TZ=America/New_York 0 16 * * *`. A fresh session on every firing. |
| Context to use | (1) team head-to-head and season series, (2) player career and season stats, (3) streaks, last 10 and standings movement. Playoff-race detail was **not** requested; mention playoffs only if the day's games are playoff games. |
| Data source | Only the league's **public** site data (section 3). No logins, no private sheet. |

## 2. The league in brief

- Match days run **Monday to Thursday only**; the daily task simply finds nothing on Friday to Sunday (see the no-games rule below).
- 20 teams, 13 players each (8 fielders in a batting order, 5 starting pitchers in a rotation). Season 1 is a full double round robin: 380 games over 8 match days. Later seasons are random pairings, with every team playing the same number of games per day.
- Each match day has **10 hourly game slots**; the first game starts at **6:00am Eastern**, the last at **3:00pm Eastern**. A game appears in the public data only **after its end time has passed**, so nothing is spoiled early.
- Scores are results of a hidden simulation. Player attributes are private and **never appear** in public data. Do not guess or invent attributes, injuries or motives.
- Public site: https://theperidotian-odl.github.io/blaseball/ (pages: Standings, Schedule, Rosters, Live, League stats; each game has a page `game.html#d=<date>&s=<startSec>&a=<away id>&h=<home id>`).

## 3. Data sources (all public JSON, no key needed)

Base URL: `https://theperidotian-odl.github.io/blaseball/data/`

Each stats file is `{ "name": ..., "header": [...], "rows": [[...], ...] }`. Rows are arrays that line up with `header`. Fetch `index.json` first: it lists every file and has `updated` (ISO time of the last publish), `seasons` and `lastPlayed`.

| File | What it holds | Use it for |
|---|---|---|
| `index.json` | Table list, `updated`, current season, last played day | Freshness check; find today's season and day |
| `game-log.json` | One row per **revealed** game. Columns: Season, Day, Date, Start, Phase, Round, Away, Away score, Home, Home score, Away starter, Home starter, Innings, Away starter #, Home starter # | Today's results, starters, season series, extra-inning games |
| `standings.json` | Current table. Columns: Rank, Team, W, L, PCT, RS, RA, Diff, Tiebreak | Standings after today |
| `team-records.json` | Per team, by Scope (Career / Season N) and Phase (Regular / Playoffs): W, L, RS, RA, Diff, Home, Away, **Streak**, **Last 10** | Streaks, last 10, home/away form |
| `head-to-head.json` | Per team vs opponent by Phase: W, L, RS, RA, Diff (all seasons combined) | All-time head-to-head |
| `batting.json`, `pitching.json` | Per player by Scope and Phase, with jersey number `#` and Team | Season and career lines, milestones |
| `batting-splits.json`, `pitching-splits.json` | Same players split by game condition | Optional colour only |
| `batter-vs-pitcher.json` | Batter vs pitcher head-to-head by Phase | Matchup narratives |
| `standings-history.json`, `playoff-history.json` | Final table and playoff series of finished seasons | Past champions, "last season" context |
| `schedule.json` | Match days and games, with start times | Tell which games belong to today and whether any are still to come |
| `grid.json` | `[home, away, homeScore, awayScore, season, day]` last result per home-vs-away pairing | Rivalry colour |

Table file names are the table names lowercased with spaces turned into hyphens (`Batter vs Pitcher` is `batter-vs-pitcher.json`). If a file name differs, read `index.json`, which lists the exact `file` for each table.

### Gotchas the recap must handle

1. **Rate columns are blank in the published files.** AVG, OBP, SLG, OPS, ERA, WHIP, K/9, BB/9, H/9, K/BB, Opp AVG, PCT, RS/G and RA/G come back `null`. Compute them from the counts:
   - AVG = H / AB; OBP = (H + BB) / PA; SLG = total bases / AB, where total bases = (H - 2B - 3B - HR) + 2*2B + 3*3B + 4*HR; OPS = OBP + SLG
   - PCT = W / (W + L)
   - IP is shown as `6.2` meaning six and two thirds innings. Convert to outs first: `outs = floor(IP)*3 + round((IP - floor(IP))*10)`, then ERA = 9 * R / (outs/3); WHIP = (BB + H) / (outs/3). In this league ER equals R.
2. **There is no per-game box score in the public data.** The Game Log has scores, starters and innings only. For player-of-the-day style stories, compare a player's **Season** line against what you know from earlier editions (see section 5, memory), or lean on the starters and the team results. Never invent a batting line.
3. **Standings movement for the day must be computed.** Public standings show only the current table. Rebuild "before today" by taking each team's W-L from the Game Log for all games before today's date, rank by wins then PCT, and compare with the current table. Tiebreaks are decided by a hidden stream, so label any tie-broken order as unofficial.
4. **Jersey numbers:** write players as `#13 Ryann Gaines`. Pitchers have numbers in `Away starter #` / `Home starter #`.
5. **Date and time:** the Game Log `Date` and `Start` columns are text in Eastern time. Inspect the first rows to confirm the format before filtering.

## 4. What the recap must contain

Work out **today's match day first**: take the games in `game-log.json` whose Date equals today's date in America/New_York, and confirm the Season and Day. Then:

1. **Headline and lede (1-2 sentences):** the biggest story of the day.
2. **The day in results:** every game once, briefly (score, starters with numbers, extra innings, blowouts, shutouts, one-run games). Group or skip routine games to stay inside 500 words, but never leave a game unmentioned if it matters to a storyline.
3. **Head-to-head and season series:** for the 2-3 most interesting games, the series so far this season (count from the Game Log) and the all-time head-to-head from `head-to-head.json`.
4. **Player stories:** 2-3 players, using Season and Career lines from `batting.json` / `pitching.json` (milestones, hot streak in the numbers, a starter's season ERA or record). Only state a streak if it is visible in the data.
5. **Standings and form:** who moved up or down, leaders, the closest race, streaks and last-10 from `team-records.json`.
6. **One line looking ahead:** the next match day's most interesting matchup, from `schedule.json`.

Rules: every number must come from the data you fetched; no invented quotes, injuries, trades or attribute talk; if a figure is unavailable, leave it out rather than guess. Keep to 300-500 words in the body.

## 5. Edge cases

- **No games today** (nothing for today's date in the Game Log and nothing scheduled): create no doc. Finish the session with a one-line note saying why.
- **Some of today's games are not revealed yet** (compare today's `schedule.json` entry with the Game Log; also `index.json.updated` may be older than 4pm): do not wait. Write the recap for the games that are in, and add one line at the top of the doc: `Games still to come: <teams and start times>`. Never describe an unrevealed result.
- **Fetch failure:** retry twice, then create a short doc stating which file failed. Do not write a recap from memory.
- **Playoff days:** the Game Log `Phase` is `Playoffs` and `Round` is set. Use `playoff-history.json` and the day's series status (count wins per series from the Game Log) instead of regular-season standings movement.
- **Memory between days (optional but recommended):** the task is a fresh session each time. To mention "last week's champion" or "yesterday's top story" keep nothing locally; instead look up the previous recap doc by title if you have a Docs connector, or rely only on the public history tables.

## 6. Creating the scheduled task

1. Create it with the scheduled-task tool as a recurring task, **create a new session on each firing**, cron `CRON_TZ=America/New_York 0 16 * * *`. If the task runs a little late, that is fine. Do **not** move it earlier. Game length has not been measured: the 3:00pm slot's games may still be unrevealed at 4:00pm, which is why section 5 has the "games still to come" rule.
2. The firing session's environment must allow outbound HTTPS to **`theperidotian-odl.github.io`**. If the fetch is refused by a proxy, tell the owner which host to add to the environment's network allowlist; do not try to bypass it.
3. The task prompt must be **self-contained** (the session starts from nothing). Use the prompt in section 7.
4. Output: a Claude Doc per day via the Docs connector, titled as in section 1. Tell the owner the doc link on completion.
5. After creating the task, run it **once now** (fire it manually) so the owner can read a first recap. Before the first match day the Game Log is empty, so the first doc may only say there are no games yet. That is the correct behaviour; the first real match day is **Monday 2026-12-07**.

## 7. Prompt to store in the scheduled task

```
You write the daily Match Day Recap for the Blaseball ODL league.

1. Fetch https://theperidotian-odl.github.io/blaseball/data/index.json, then game-log.json, standings.json, team-records.json, head-to-head.json, batting.json, pitching.json, batter-vs-pitcher.json, schedule.json and standings-history.json from the same folder. Tables are {name, header, rows}; rows line up with header. Use only this data.
2. Today is the current date in America/New_York. Today's games are the Game Log rows whose Date is today. If there are none, create nothing and say so in one line.
3. Published rate columns (AVG, OBP, SLG, OPS, ERA, WHIP, K/9, BB/9, H/9, K/BB, Opp AVG, PCT, RS/G, RA/G) are blank. Compute them from the counts (IP 6.2 means 6 2/3 innings; ER equals R).
4. Rebuild the standings from before today using the Game Log (rank by wins then PCT) and compare with standings.json to describe movement; call tie-broken orders unofficial.
5. Write a 300-500 word sportscaster-style recap: a headline and lede, every game of the day in brief, head-to-head and season series for the most interesting games (season series from the Game Log, all-time from head-to-head.json), 2-3 player stories from season and career lines, standings and form (streaks and last 10 from team-records.json), and one line on the next match day's best matchup from schedule.json. Write players as "#13 Name". Never invent a number, quote, injury or attribute. If a game of today is scheduled but not in the Game Log yet, say "Games still to come" at the top and do not describe it.
6. Create a Claude Doc titled "Match Day Recap: Season <S>, Day <D>" containing the recap, and report its link.
```

## 8. Known gaps (worth deciding later)

- **No per-game box scores or standings-before/after in public data.** The recap works around this (sections 3 and 4), but it cannot name a game's top hitter. If that matters, the league job can be extended to publish a small `recap.json` per match day (each game's top hitters, starters' decisions, standings before and after). Ask the repo owner's Claude session to add it, then update section 3 here.
- **Tiebreaks are hidden,** so before-today rankings can differ from the official order when teams are level.
- **Star ratings and park factors in the sim are placeholders;** do not describe players as "stars" or parks as hitter- or pitcher-friendly.
