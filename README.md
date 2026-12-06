# Live Pitch

A Football Manager style 2D match screen for every Premier League game, live or
finished, driven by the Opta-style event feed ESPN publishes for each match.
Personal use only.

The whole app is static files in `docs/`, which is what GitHub Pages serves.
The browser reads ESPN's feeds directly (they allow cross-origin requests), so
live games, the fixtures list and any past game work with no server.

```
node server.mjs          # http://127.0.0.1:4610, serves docs/ and keeps the archive current
node scripts/backfill.mjs   # one-off: save every finished game not yet archived
```

`/?event=<espn event id>` opens a specific game. The Fixtures drawer filters by any number of teams and by date (presets or a range on the calendar); the filter is remembered and can be saved as named chips. With no id it opens the live
Chelsea game, then any live game, then the most recent finished one. The
Fixtures drawer (F) lists all 380 games of the season.

## Archive

Finished games are saved to `docs/archive/<event id>.json.gz` (gzipped JSON,
about 50 KB each, roughly 20 MB a season) with an `index.json`. The page loads
a game from the archive when it's there and from ESPN otherwise, so the archive
is a faster copy and a backup in case ESPN drops old games.

While `server.mjs` runs it snapshots live games every minute, saves them in
full at full time, and backfills missing finished games every hour.
`ARCHIVE_DIR` moves the archive; `CAPTURE=0` switches capture off.

## What's real and what's simulated

- **Ball:** real. Every pass, touch, tackle, shot and restart has a pitch x/y
  (and an end point for passes and shots).
- **Player on the ball:** real, drawn at the event's location at that moment.
- **Everyone else:** simulated from each player's real average position over
  the previous 20 minutes, the team shape around the ball, pressing, and
  set-piece layouts (corners, free kicks with a wall, penalties, kick-offs),
  plus goal celebrations and substitutes running on.
- **Ratings and condition** are estimates (from events and minutes played).

## Football Manager equivalents

| Football Manager | Here |
| --- | --- |
| 2D match view, discs with numbers, names, facing arrows | Same, plus ratings, condition, card and injury icons on the discs |
| Show all names / Ctrl-Alt-click names | Settings > Player names, Ctrl or Alt-click a disc |
| Camera zoom | Full pitch or follow the ball, with zoom level |
| Highlights: Full, Comprehensive, Extended, Key, Commentary only | Same modes, plus **My highlights** (keys 1–6, H): choose what counts (goals, shots on target, red cards by default; also all shots, big chances, penalties, yellows, corners, free kicks, VAR, offsides, subs) and how much build-up to show, play just those, or jump to any one from the list |
| Match speed | 0.25× to 16× for replays and finished games |
| Goal: crowd surge, flashing commentary, net moves, replay | Banner, score flash, net bulge, celebration, automatic replay, crowd roar |
| Match clock | Minutes and seconds for each half, added time counted separately, and a Paused badge |
| Instant replay, rewind | Replay (R), and scrubbing: the timeline lays both halves end to end (no half-time gap), tap to jump (goals and cards are magnetic), drag and move away from the bar for half, quarter or fine speed, with a bubble showing the clock, score and nearest moment. The jog wheel steps a second at a time when turned slowly and covers minutes when spun, and a flick keeps spinning. Mouse wheel and trackpad jog too; Left/Right 5 s, Shift 30 s, comma/full stop 1 s |
| Skip | Skip (K): ends a replay, skips a celebration or stoppage to the restart, skips half-time, or jumps to the next highlight; a Skip button also appears on the pitch |
| Live | Latest (L) jumps to the newest action ESPN has sent and stays as close to it as the feed allows |
| Alerts | Bell: goals, red cards and full time in this match (as notifications when the page is in the background) and goals in other live games |
| Timeline you can click to jump to a highlight | Clickable goal, card and sub markers |
| Commentary bar in team colours (plain option) | Same, with live play-by-play between official lines |
| Match Momentum, xG, pass maps, heat maps, average positions, action zones | Momentum strip, Analysis tab (shots, passes by length, heat map, average positions, xG flow, action zones) |
| Match stats, events tile, ratings, live scores, live table | Stats (with events list), Ratings, Teams, Scores (with live table) |
| Half-time and full-time reports | Card with result, scorers, key stats, top-rated players, other scores |
| VAR captions, sub board, offside flag, injuries | All shown from the feed |
| Crowd and whistle sound | Real stadium recordings (CC0, `docs/audio/CREDITS.md`): crowd that lifts and opens up as play nears goal, a swell when an attack reaches the box, goal roars, near-miss reactions, applause, the referee's whistle (S). A synthesised crowd is the fallback |
| Past-match no-spoiler results | Settings > Hide results |

Tactics, shouts, team talks and the dugout's advice have no equivalent: you
can't change a real match.

## Delay

ESPN's feed arrives in batches, usually 30 seconds to 3 minutes behind the
real match. Live mode plays at real speed a fixed distance behind the clock,
sized to the worst feed delay of the last six minutes plus 8 seconds, so it
doesn't run out of data or have to fast-forward.

## Data source

`site.api.espn.com` and `sports.core.api.espn.com` are ESPN's public but
undocumented endpoints. This is a personal tool; anything published would need
a licensed feed.

## Design rules

No emoji anywhere: icons are original SVGs in `docs/js/icons.js` (and canvas
drawings for the pitch and graphs). No native dropdowns: `docs/js/select.js`
is the custom, keyboard-accessible dropdown used everywhere.

## Checking the engine

`docs/dev/qa.js` replays a whole match through the engine without drawing and
reports ball jumps, impossible ball and player speeds, and how far each named
player is from the ball when their event happens. In the browser console:

```
const qa = await import('/dev/qa.js'); await qa.run('401879213')
```
