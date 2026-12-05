# Live Pitch

A Football Manager style 2D match screen for every Premier League game, live or
finished, driven by the Opta-style event feed ESPN publishes for each match.
Personal use only.

```
node server.mjs          # http://127.0.0.1:4610
```

`/?event=<espn event id>` opens a specific game. With no id it opens the live
Chelsea game, then any live game, then the most recent finished one. The
Fixtures drawer (F) lists all 380 games of the season.

## Capture

While the server runs it saves every Premier League match to `data/matches/`
(gzipped JSON, about 50 KB each, so roughly 20 MB for a season):

- live games are snapshotted every minute and saved in full at full time;
- on start-up and every hour it backfills any finished game it doesn't have;
- saved games load from disk, so they keep working if ESPN drops them.

Set `DATA_DIR` to keep the archive elsewhere, or `CAPTURE=0` to switch it off.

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
| Highlights: Full, Comprehensive, Extended, Key, Commentary only | Same five modes (keys 1–5) |
| Match speed | 0.25× to 16× for replays and finished games |
| Goal: crowd surge, flashing commentary, net moves, replay | Banner, score flash, net bulge, celebration, automatic replay, crowd roar |
| Instant replay, rewind | Replay button (R), −30s, timeline scrubbing |
| Timeline you can click to jump to a highlight | Clickable goal, card and sub markers |
| Commentary bar in team colours (plain option) | Same, with live play-by-play between official lines |
| Match Momentum, xG, pass maps, heat maps, average positions, action zones | Momentum strip, Analysis tab (shots, passes by length, heat map, average positions, xG flow, action zones) |
| Match stats, events tile, ratings, live scores, live table | Stats (with events list), Ratings, Teams, Scores (with live table) |
| Half-time and full-time reports | Card with result, scorers, key stats, top-rated players, other scores |
| VAR captions, sub board, offside flag, injuries | All shown from the feed |
| Crowd and whistle sound | Synthesised crowd, roar, "ooh", whistles (S) |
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
