# Elo Guard

A pre-game "am I sharp?" check for chess players. Enter a Lichess or Chess.com username and Elo Guard:

1. Pulls your **live ratings** for bullet, blitz, rapid and classical.
2. Reads your **recent rated games** in the time control you're about to play. It looks for tilt (losing streaks), today's rating swing against your stop-loss, long sessions, rust and recent slumps. With 30+ games it also finds your **personal weak spots**: how you score after losses, deep into a session, and by time of day, compared with what the ratings predicted.
3. Runs a short **check**:
   - a four-question check-in (sleep, energy, mood, surroundings)
   - a 25-second **reflex drill**: tap white pieces, ignore black ones
   - **timed puzzles at your level**, picked by rating from the Lichess puzzle database
4. Gives a **verdict**: *play rated*, *warm up first*, *play casual today* or *rest*, with the reasons and what to do.
5. While you play, the **session guard** watches your games and alerts you mid-session the moment you hit a limit (see below).

Two shortcuts:
- **Instant verdict**: if a stop rule is already reached (stop-loss, losing streak, session time limit), the player page says *rest* straight away. No puzzle result could change it.
- **Quick check**: about a minute, for between games. A 10-piece reflex drill and two easy puzzles, no check-in. Two puzzles is a tiny sample, so they count half, and it never changes your baseline.

Every check is saved in the browser. After two checks, puzzle difficulty and scoring calibrate to your own normal. The History page then shows how your rating actually moved after each kind of verdict.

## Run it

It's a static site with no build step and no server code. From this folder:

```powershell
python -m http.server 8080
```

Then open http://localhost:8080. Any static file server works. Opening `index.html` directly from disk usually works too, because all the APIs it calls allow cross-origin requests, but a local server is more reliable.

## Deploy

Upload the folder as-is to any static host: GitHub Pages, Netlify, Cloudflare Pages, Vercel or plain S3. There is nothing to configure: no API keys, no environment variables.

## How the verdict is made

Five signals, each scored 0–100, where about 65 means "a normal day for you":

| Signal   | What it measures | Bullet | Blitz | Rapid | Classical |
|----------|------------------|-------:|------:|------:|----------:|
| Tactics  | Puzzle results turned into today's tactical rating, vs your normal | 25% | 32% | 38% | 42% |
| Speed    | Solve time vs a target time (by line length, difficulty, time control) | 15% | 10% | 6% | 3% |
| Reflex   | Go/no-go drill: median tap time, misses, false taps | 20% | 12% | 6% | 3% |
| Form     | Streaks, today's swing, session length, rust, slump, personal weak spots | 28% | 30% | 32% | 32% |
| Check-in | Sleep, energy, mood, surroundings | 12% | 16% | 18% | 20% |

60+ means play rated, 50–59 warm up, 38–49 casual, and below 38 rest. **Stop rules** cap the score at 37 whatever the puzzles say:
- hitting your daily stop-loss (35 points in blitz by default)
- losing three in a row in the last few hours
- passing your session time limit (2 hours of blitz by default)
- feeling frustrated after two straight losses

All limits can be changed for each player and time control.

## Session guard

Turn it on from the player page or from a verdict, then play as usual: in another tab, the Lichess or Chess.com app, or another device. About once a minute it reads your newest rated games in the chosen time control (Lichess: games since the last one it has; Chess.com: the current month's archive, which comes back as a cheap 304 when nothing changed). It then re-runs the form analysis against your limits.

- **Careful**: two or more losses in a row (below your limit), half your stop-loss gone, or a long session (80% of your time limit, or many games in a row).
- **Stop**: a limit is reached. You get another alert for every game played after that.

An alert fires once when a condition first appears, and again if it clears and comes back. Each alert plays a short tone (Web Audio, unlocked by the click that starts the guard), sends a browser notification if you allow it, and turns the tab title and favicon orange or red with the reason. The guard runs only while the page is open. Background tabs are fine, but phones usually pause background pages, and some desktop browsers put long-idle tabs to sleep (battery saver), so keep the tab visible or exempt the site. After three failed reads in a row it alerts you that it can't see your games. After a reload or a closed tab, the page offers to resume the guard for up to 12 hours.

The full explanation, including the limits, is on the site's "How it works" page. The weights live in `js/scoring.js` and the form rules in `js/analysis.js`, so they're easy to tune.

**Honest caveats.** There is no exact conversion between game ratings and puzzle ratings, so the first puzzle level is a rough estimate (Lichess-blitz-equivalent × 0.85 + 520). That's why puzzle and reflex scores count half until you've done two checks in a time control. The weights, thresholds and the reflex drill's timing (1.1-second window, 650 ms starting value) are sensible defaults, not research results. Personal patterns only affect the verdict with 25+ games behind them. The History page lets you check the verdicts against your own games.

## Data sources

All requests go straight from the visitor's browser:

- **Lichess API**: `GET /api/user/{name}` for live ratings, and `GET /api/games/user/{name}` (streamed ndjson, rated games of one time control) for form. Requests are made one at a time, as Lichess asks.
- **Chess.com Published-Data API**: `/pub/player/{name}`, `/stats` and monthly `/games/{YYYY}/{MM}` archives. Archive ratings are post-game, so per-game changes are taken from consecutive games.
- **Lichess puzzle database** (CC0) through the Hugging Face dataset viewer API (`datasets-server.huggingface.co/filter`, dataset `Lichess/chess-puzzles`), filtered by rating, popularity and play count. If that is unavailable it falls back to the Lichess puzzle API (`/api/puzzle/batch/mix`).

## Privacy

There are no accounts, no tracking and no backend. Checks, recent usernames and stop rules are kept in the browser's `localStorage`, and the History page has a button to delete them.

## Project layout

```
index.html        page structure and static copy
styles.css        all styling, light and dark
js/pieces.js      chess piece artwork (SVG)
js/board.js       interactive board: drag/click moves, promotion, arrows, highlights
js/api.js         Lichess, Chess.com and puzzle data, normalised
js/analysis.js    form, tilt and personal-pattern analysis
js/scoring.js     readiness model and personal baseline
js/store.js       localStorage persistence
js/guard.js       live session guard: polling, alert rules, notifications, sound, tab icon
js/app.js         views, the check flow and rendering
```

## Credits

- Move legality: [chess.js](https://github.com/jhlywa/chess.js) 0.10.3 (BSD-2-Clause), loaded from cdnjs with an integrity hash and a jsDelivr fallback.
- Pieces: Colin M.L. Burnett's set (multi-licensed BSD / GPL / GFDL).
- Puzzles: the Lichess puzzle database (CC0).
- Hero position: Morphy vs Duke Karl / Count Isouard, Paris 1858, just before 16.Qb8+!!

Elo Guard is independent and not affiliated with Lichess or Chess.com.
