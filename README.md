# ODL league: public stats site and daily sim

This repository runs the league. Every hour on match days a GitHub job reads the **Command Center** (a private Google Sheet),
plays the day's games, and publishes the results that have happened so far to a public website. There is nothing to run on
your own computer.

- **The website** (GitHub Pages): standings, batting, pitching, splits, head to head, batter vs pitcher, history, game log.
  Anyone can open it. No accounts.
- **The Command Center** (Google Sheet, private): where you edit players, batting orders and the next season's start date.
- **This repository** (public): the sim code (`src/`), the public results (`data/state.json`), the website (`site/`), and the
  hourly job (`.github/workflows/sim.yml`).

> **Baserunning is invented.** Blaseball's own steal, advancement and double-play rolls were never solved, so the formulas in
> `src/baserunning.ts` are made up (from the stats believed to matter) and tuned to give real-baseball rates. Change them there.

> **The sim code is public.** Anyone can read how games are simulated, including the formulas. What stays private is the
> players' attributes, boons and banes, batting orders, the league's random seed, and games that have not finished yet.

## How a match day works

1. **First run of a match day (about 5:07am Eastern, before the 6am games).** The job reads the sheet and plays **every game of the day at once**,
   using the players exactly as the sheet has them at that moment. For a playoff day that includes the whole bracket. The
   results are kept in a hidden tab of the Command Center. Nothing about them is public yet.
2. **Every hour.** The job shows the games whose end time (start time + game length) has passed, in the order they finished.
   The standings, stats and game log on the website include only those games.
3. **After the last regular-season game of a day** is shown, the standings update. From season 2 on, the end-of-season roll is
   made then (see the sim rules); if the season ends, one more regular match day is played and the playoffs come on the match
   day after it (two match days from the roll).

**When edits take effect:** an edit to a player or a batting order applies from the **next match day**. The games of a day are
fixed when that day's first run happens; changing the sheet later that day does not change them.

The game clock is **Eastern time with daylight saving**: "6am" games start at 6am on a clock in New York all year. Time-of-day
boons and banes use that clock.

## Standings page

`site/standings.html` has the current standings table (rank, W, L, PCT, RS, RA, Diff, streak and last 10) and a grid of every
home-versus-away matchup's last result (`data/grid.json`, from the league's ledger, on the website only). Each row is a team and
each cell holds its two games with the team in that column ("vs" at home, "@" away, that team's score first); the winner's team
colours fill the result and the winning score is bold. A dot means the game has not been played yet. Standings carry over between
seasons, so a cell keeps the previous season's result until that matchup is played again. Streak and last 10 count every regular-season
game played. The stats page no longer has a Standings tab (its data file is still published for the new page and the schedule page).

## Jersey numbers

Every player can have a jersey number (0 to 99) in the Players tab's optional **Number** column. It is a label only and never
affects a game. A blank cell means no number, and a sheet without the column still works. It is shown as `#13 Ryann Gaines` on the
team rosters page, the live game page (batter, pitcher and the play-by-play), the game page and in Discord posts, and as a `#`
column on the Batting, Pitching and splits tables (the Game Log has "Away starter #" and "Home starter #" columns).

In `npm run sheet -- real`, the player list may have a **Jersey Number** column. If two players on the same team have the same
number, the one listed second moves up to the next free number (and the next, wrapping 99 to 0), and the tool prints every change.
Free agents are left as they are. Discord template fields: `{numbered}` (hitter lines: "#13 Name"), `{awayStarterNumbered}`,
`{homeStarterNumbered}`, `{winnerPitcherNumbered}`, `{loserPitcherNumbered}`, plus the bare `{number}` and `{awayStarterNumber}`.

## Walk-up songs (not switched on yet)

The Players tab may have an optional **Walk-up song** column (free text, such as `Song title - Artist`) and an optional
**Walk-up song link** column (a YouTube link; a start time in it, such as `&t=43`, is kept). They never affect a game. A sheet
without them still works, and a link that is not a YouTube video is ignored instead of stopping the job.

`CONFIG.walkUpSongs` is `false`, so songs are read but never published. Set to `true`, each song is added to its player in
`data/roster.json` as `song: { title, yt?, start? }`, and the live card shows the song under the batter at the plate (pitchers get theirs
only when they bat). The title opens YouTube, and 🔊 Play plays it on the page in YouTube's own player, which loads only after that click.

## Schedule page

`site/schedule.html` shows every match day in three views: by match day, by team and as a season grid. Data is
`data/schedule.json` (website only, never committed): pairings and start times, never results. Season 1 is shown in full,
played days included, because its schedule is fixed by the private seed; later seasons show the next match day. A playoff day
shows its date only, as its matchups depend on the standings. Start times are converted from Eastern to the viewer's own time
zone. Games show who is home and away, a "Played" mark once the day has passed (no scores) and the teams' current records
from `data/standings.json`. Today's games link to the live page.

## Discord posts

Each finished game is posted to a Discord channel through a webhook, once, by the `announce` job at the end of the hourly
workflow (after the site is published, so every link works). A failure here never fails the sim or the deploy: the run shows a
warning and the unposted games are tried again next run.

How it works: when the job reveals a game it records what is public at that moment (score, starting pitchers with W/L, the
best hitters, the standings just before and just after that one game, or the series score in the playoffs) in
`data/announce.json`. `announce` posts those in end-time order and moves each to the `posted` list only after Discord accepts
it. The file holds only revealed games, so it is safe in the public repository. A post never contains an unrevealed game,
end-of-day standings or player attributes.

- **Wording:** `data/discord-template.json` decides the layout (fields in `{braces}`, one line per entry; a line whose field is
  empty for that game is left out). The shipped file is a neutral placeholder. `topHittersPerTeam` sets how many hitters show.
  Hitters are ranked by home runs, then hits, then RBI, and only batters with a hit are listed.
- **Standings change:** record after the game, and rank before and after it (`{awayRankChange}` is positive when a team moved
  up). Before the first games of a season everyone is 0-0, so the starting rank order is arbitrary and early moves mean little.
- **Playoffs:** show the series score (`{awaySeriesWins}`, `{homeSeriesWins}`, `{seriesBestOf}`, `{seriesOver}`); the standings do not move.
- **Link:** each post links to `game.html#d=<date>&s=<first-pitch seconds>&a=<away id>&h=<home id>`, a page that reads the public
  Game Log and shows nothing for a game that is not in it.
- **Safety:** one embed per game, up to 10 per request and 6000 characters per request (Discord's limits), mentions switched
  off. A 429 waits for Discord's `retry_after` and retries a few times; any other failure leaves the game unposted. A refused
  webhook (401, 403, 404) stops the run after one try. The address is read only from the `DISCORD_WEBHOOK_URL` secret and is
  never logged or committed.

```bash
npm run league -- announce --dry-run --state data/state.json   # print what would be sent; changes nothing
npm run league -- announce --baseline --state data/state.json  # mark everything revealed so far as posted, send nothing
```

Before going live: add the `DISCORD_WEBHOOK_URL` repository secret, then run the workflow once by hand with "announce_baseline"
ticked, so old games are not posted. Games revealed before the first run with this feature were never recorded and are never posted.
If the webhook ever leaks, delete it in Discord, create a new one and replace the secret.

## Checking the schedule

```bash
npm run schedule-check -- --teams 20 --seed league-seed
```

Audits the schedules without playing anything and without private data (team ids and a seed only). Season 1 is checked in full:
structure (2 games a team a day after season 1's first two days of 5, no double-booking in a slot, no team in back-to-back slots, every pairing once, and the opening: **season 1's first match day starts with a full round, so every team plays exactly once in the first two slots, half the teams at 6am and the other half at 7am**), then balance (home games, first and last
slots). Later seasons are random day by day, so they are sampled (`--trials`, `--days`; the length of a later season is not set
by the rules, so `--days` is an assumption). Later seasons are random by design: the only rule is that every team plays the
same number of games each day, whoever the opponent is and wherever the game is played. The report shows the resulting
repeat opponents and home/away spread for information only; they are not checked. It changes no rule. Exit code 1 means a structure check failed.

## Watching games live

The website has a **Live Games** page (`live.html`, linked from the stats page). It lists the day's games and lets a viewer open
one: scoreboard, inning, balls, strikes and outs, the runners, the batter and pitcher, a box score by inning, and a play-by-play
feed written as plain facts ("Strike, swinging. 0-1."). It plays each game back on the clock of the viewer's device, so every
viewer sees the same moment, and a play appears only when its time comes.

> **This breaks the "nothing unrevealed is public" rule on purpose.** To let the page run without the job, the whole day's
> plays are put on the website (in `data/live.dat`) at the first run of the match day, **before** they are shown. They are
> scrambled with a simple shift cipher (`src/live.ts`, `site/live.js`), which stops casual reading only: anyone who reads the
> page's files can work out games early. They are not committed to the repository, only published with the site, and they hold
> names and plays, never attributes, picks or batting orders. If you do not want this, delete the live page's data from the job
> (the `live.dat` step in `src/job.ts`).

## Team rosters page

`rosters.html` lists each team's 8 fielders (in batting order) and 5 pitchers with their positions and a short career line
(from the public stats). Pitchers have no order: each game's starter is drawn at random. The four **star ratings** (batting,
pitching, baserunning, defense, in half-star steps) appear **once every game of season 1's fourth match day (the first Thursday)
has been shown** (`rosterUnlockMatchDays` in `src/config.ts`); until then they are not in the page's data at all, and the page
counts down, by the second, to the first hourly run after that day's last slot. The page reads the Players tab as it is at each
run, so an edit shows on the page
before it is used in games (edits play from the next match day).

> **The stars are not Blaseball's.** Each is a plain average of the attributes it covers (patheticism and tragicness counted
> inverted), scaled to 5 stars. Blaseball's own weights could not be found, so `starsFor` in `src/rosterpage.ts` is the one
> place to put them. Publishing stars shows each player's rough strength, which your handoff otherwise keeps private.

## Awards

When the last game of a season's Final is revealed, the league hands out its awards, modelled on MLB's, all league-wide: **Most Valuable Player**, **Bly Bloung**, **Rookie of the Year** (from season 2), a **Silver Slugger** at each of the eight fielding positions and a **Gold Glove** at each position including pitcher. Winners (and the next five for every award) are worked out by a fixed formula from the **regular season only**, so there is no vote and nothing to edit. The rules, in words, are on the Awards page (`awards.html`) and in `src/awards.ts`.

- **Qualifying:** hitters need 3.1 plate appearances per team game, pitchers one inning per team game.
- **MVP and Rookie of the Year:** runs above an average player (hitters by runs created, pitchers by runs saved); the MVP adds 3 for a player on a playoff team. There is **no Rookie of the Year in season 1**; from season 2 on, a rookie is a player with no games in an earlier season.
- **Bly Bloung:** a pitcher's runs saved plus 0.3 for each win over his losses.
- **Silver Slugger:** best OPS at each position, then home runs, then RBI.
- **Gold Glove:** the sim keeps no fielding record (no errors, putouts or assists), so it goes to the best defender at each position by his **hidden defensive ratings**. Only the winner's name is ever published, never the ratings and never runners-up.

The result is stored in the public state (`data/state.json`), shown on the **Awards** page (winners, finalists, stat lines, and a "most decorated" table) and published as the `awards.json` table. The Discord post for the ceremony uses the optional `awards` block of `data/discord-template.json` (built-in wording if the block is missing); it goes out once, after the Final's game post, and is tracked in `data/announce.json` like the games. The **Players tab needs a Fielding position** for each fielder (it already does) for the position awards to find them.

## Concessions (switched off until season 2)

Players eat ballpark food during games and digest it over their next games (src/concessions.ts). Off until
`CONFIG.concessions.enabled` is set to true.

- Every regular-season and playoff game, one player on the field eats one item from the menu, picked at random by its Chance.
  The play feed and the Discord game post say so ("🌭 Ryann Gaines eats a Hot Dog."). Nothing changes in that game.
- From the player's next game on (later the same match day too), the food is digesting: its effect is on for its number of
  games (only games the player plays count), then it wears off. Every effect is temporary. Eating the same item restarts it.
- Up to 3 items at once. Each item already digesting raises the chance of a Tummy Ache (5%, 25%, 50%; a 4th item always
  gives one). A Tummy Ache empties the stomach and is digested like food, with its own bad effect.
- The menu is the Command Center's "Concessions" tab: Item, Emoji, Games, Chance, Effects, Flavor, and optional Eats (how
  the feed says it, like "some Peanuts"). Effects look like `musclitude +30, groundFriction -20, everything x1.15`: points
  on the 0-100 scale (plus always helps, so it lowers Patheticism and Tragicness), groups batting, pitching, baserunning,
  defense, vibes, everything, and a multiplier (`everything x1.2`, added to the boon/bane multiplier). The row named
  "Tummy Ache" is the Tummy Ache. Without the tab the placeholder menu is used; `npm run sheet -- concessions --out x.csv`
  writes it. A bad row is skipped and named in the Settings tab's status; it never stops the games.
- The player page lists what a player is digesting and the games left, with the flavor line, never numbers.
- Not counted: the All-Star game and the Toilet Bowl.

## Setting it up (once)

You need a GitHub account and a Google account. Claude Code can do the command-line parts if you ask.

1. **The repository.** It is public (`theperidotian-odl/blaseball`). Make sure its default branch holds this code: scheduled
   workflows only run from the default branch.
2. **A Google service account** (this is how the job reads your sheet without your password):
   1. In [Google Cloud Console](https://console.cloud.google.com/), create a project.
   2. Enable the **Google Sheets API** for it (APIs & Services, Library).
   3. Create a **service account** (IAM & Admin, Service Accounts). Open it, Keys, Add key, Create new key, **JSON**. A file downloads.
   4. Open your Command Center sheet, Share, and add the service account's email address (it ends in `iam.gserviceaccount.com`)
      as an **Editor**. The job writes the status area and the hidden tab, so it needs edit access.
3. **Secrets.** In the repository: Settings, Secrets and variables, Actions, New repository secret:
   - `GOOGLE_SERVICE_ACCOUNT_JSON`: the whole contents of the JSON file.
   - `COMMAND_CENTER_SHEET_ID`: the long ID in the sheet's address (`docs.google.com/spreadsheets/d/<this part>/edit`).

   Or from a terminal: `gh secret set GOOGLE_SERVICE_ACCOUNT_JSON < key.json` and `gh secret set COMMAND_CENTER_SHEET_ID`.
   Never commit the key file.
4. **GitHub Pages.** Settings, Pages, Source: **GitHub Actions**.
5. **The Players tab needs three extra columns** (see below). If you have the old tab as a CSV, `npm run sheet -- upgrade --in old.csv --out new.csv` adds them
   from the Role column and row order. Import the result over the Players tab.
6. **Set the first season's start**: Settings tab, cell B2 (`next_season_start`): a Monday, written `YYYY-MM-DD`.
7. **First run:** Actions tab, "Daily sim", Run workflow. It creates the hidden tab and the first public data, and the status
   area on the Settings tab fills in. After that it runs by itself.

## The Command Center

### Players tab

One row per player. Columns are found by their heading, so their order does not matter.

| Column | Meaning |
| --- | --- |
| ID | The sim matches players by ID. Do not change it. |
| Name | Shown on the site. Must be unique. |
| Team | Team code (PHI, NYXL, LV, SC, ...). Empty means free agent: the player is not on any team. |
| Role | For reading only; the job ignores it. |
| 26 attributes | Whole or decimal numbers from 0 to 100. |
| 12 boon/bane columns | Pick from the list, or leave empty for none. |
| **Batting order** | 1 to 8 for the eight players who bat, no repeats. Empty for everyone else. |
| **Rotation spot** | 1 to 5 for the starting pitchers, no repeats and no gaps. |
| **Fielding position** | C, 1B, 2B, 3B, SS, LF, CF, RF for the batting-order players; no two the same. Optional (not used by the sim yet). |

A team has exactly 13 players: 8 fielders (batting order 1 to 8) and 5 pitchers (rotation spots 1 to 5). A player is in one or the other. There is no bullpen and no bench.
The teams in the league cannot change once it has started.

If anything on the tab is wrong, the job changes nothing, the run is marked failed (GitHub usually emails you about failed runs), and the Warning line in
the status area names the row. Fix the sheet; the next run catches up on everything that ended in the meantime.

### Settings tab

- **B2 `next_season_start`**: the first day of the next season. A Monday, `YYYY-MM-DD`, after the last playoffs ended. The job
  looks at it only when no season is running. Season 1 starts on the date in B2 when the job first sees it. A start date that
  passes without any match day being played is not used: set a new one.
- **B4, B5**: "Last playoffs ended" and "Seasons played". The job keeps these current.
- **E1:F8, the status area** (written by the job): last run time, last match day simulated, games shown so far, next match day,
  the season, and a **Warning**. When a season has ended and no valid start date is set, the Warning says so.

### The hidden "Sim private" tab

Holds the league's random seed (cell B1) and the day that has been played but not fully shown. **Do not edit or delete it.**
Anyone with edit access to the sheet can unhide it and would see games before they are shown, so it is a spoiler, not a lock.

## Schedule

GitHub starts the job every few minutes, Monday to Thursday, covering both summer and winter clocks (the workflow file
explains the hours). **No games are played Friday to Sunday** unless the commissioner approves a date: the only one so far is
season 1's playoffs on Friday 2027-01-01 (`CONFIG.schedule.season1.playoffDate`, plus that date in `ticker.yml`'s
`EXTRA_GAME_DATES` and the Jan 1 lines in both workflows' schedules). Hours with nothing to do finish quickly and change nothing. GitHub sometimes delays scheduled runs by many
minutes; games are shown by their end time, so a late run simply shows more at once.

**GitHub switches off scheduled workflows after about 60 days with no activity in the repository.** If the site stops updating
and the Actions tab shows "This scheduled workflow is disabled", open Actions, Daily sim, and click **Enable workflow**.
Any commit to the repository also resets the timer.

## When something goes wrong

Open the repository's **Actions** tab, then the red run, then the "Run the sim" step. The message names the problem.

| Message | What to do |
| --- | --- |
| `The Players tab needs fixing ...` | Fix the rows it names. The next run catches up. |
| `Google Sheets answered 403/404 ...` | The sheet is not shared with the service account as Editor, or `COMMAND_CENTER_SHEET_ID` is wrong. |
| `Google refused the service account ...` | The `GOOGLE_SERVICE_ACCOUNT_JSON` secret is wrong or the key was deleted. Make a new key and update the secret. |
| `Season N is over. Set next_season_start ...` | Not an error. Put the next season's Monday in Settings B2. |
| `... was due to start on ..., which has passed` | The start date went by without a run. Set a new date in B2. |
| `... saved results are missing from the hidden "Sim private" tab` | The hidden tab was edited or deleted in the middle of a match day. Ask for help before changing anything. |
| `The league's private seed is missing` | Cell B1 of the hidden tab was cleared. The seed cannot be recovered from the repository; restore it from the sheet's version history (File, Version history). |

A run that stops half way is safe to repeat: a played day is saved before anything is shown, and a repeated run shows the same games
again without changing anything. To run it by hand: Actions, Daily sim, Run workflow.

## For developers

```bash
npm ci
npm test          # the sim, day-by-day play, and the job against an in-memory sheet
npm run typecheck
npm run job       # one run of the daily job (needs the two secrets as environment variables)
npm run sheet -- real --players real-players.csv --out players-tab.csv   # a Players tab from the real player list
```

Layout: `src/league.ts` plays a match day (`simulateDay`, then `reveal`); `src/job.ts` is one hourly run; `src/sheet/` reads and
writes the Command Center; `src/publicdata.ts` and `src/export.ts` build what is public; `site/` is the website; `src/clock.ts`
is the Eastern-time clock. `npm run league` (a local command-line league, not used by the job) and the tools in `tools/` are
from the earlier setup.

Keep player CSVs and any `league.json` out of the repository (`.gitignore` already skips the usual names).

## Site colours, following a team, colorblind mode

- **Time of day.** `site/theme.js` recolours every page (background, header band, accents) by the league's time-of-day block
  on the Eastern clock: dawn 5-7am pink, morning 8-10am yellow, midday 11am-1pm sky blue, afternoon 2-4pm orange, night 5pm-4am
  purple. Around each change it fades over 10 minutes (5 before the hour to 5 after). Light or dark follows the viewer's device;
  each block has its own light and dark palette. `node tools/contrast.mjs` checks every palette and the fades against WCAG AA.
  Add `?tod=midday` (or `?tod=10:57`) to a page's address to preview a block.
- **Follow a team.** The header's Follow menu saves a team on that device. Its games are pinned to the top and highlighted on the
  live and schedule pages, its rows are highlighted on the standings and stats tables, and the rosters page opens on it.
- **Colorblind mode.** A header checkbox, saved on the device. Team cards keep the page colours with a team-colour stripe,
  every team name gets its code (ATL), the matchup grid shows W or L instead of a colour fill, and the live scoreboard's bases
  and lamps are filled or hollow rather than told apart by colour.
