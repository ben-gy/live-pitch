# Live Pitch

A Football Manager style 2D match view for Premier League games, driven by the
Opta-style event feed that ESPN publishes for each match.

```
node server.mjs          # http://127.0.0.1:4610
```

Open `/?event=<espn event id>` for a specific game. With no id it picks the live
Chelsea game, then any live game, then the first game on today's scoreboard.

## Where the movement comes from

- **Ball:** real. Every pass, touch, tackle, shot and restart comes with a pitch
  x/y (and an end point for passes and shots). The ball travels between those
  points at realistic speeds.
- **Player on the ball:** real. Each event names the player, so that player is
  drawn at the event's location at that moment and moves toward their next
  touch beforehand.
- **Everyone else:** simulated. Each player's usual spot is their real average
  touch position over the previous 20 minutes (falling back to the published
  formation early on). The team shape slides and compresses with the ball, the
  nearest defenders press, and corners, attacking free kicks and kick-offs use
  set-piece layouts.

## Delay

ESPN's feed arrives in batches roughly 1 to 3 minutes behind the real match.
Live mode plays at real speed a fixed distance behind the clock, sized to the
worst feed delay seen in the last six minutes plus 8 seconds, so it doesn't run
out of data or have to fast-forward.

## Data source caveat

`site.api.espn.com` and `sports.core.api.espn.com` are ESPN's public but
undocumented endpoints. Fine for a personal prototype; anything published would
need a licensed feed (Sportmonks, Stats Perform, Genius Sports).
