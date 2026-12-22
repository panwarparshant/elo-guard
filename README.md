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
6. **Game review**: pick any recent game for a move-by-move review. It shows an evaluation graph, labels from best to blunder, the better move as an arrow, clock times, your key moments, and accuracy for both players (see below).
7. **Games** tab: every game you've played on Lichess or Chess.com, newest first, in all time controls, rated and casual. Filter by time control or result, press **Refresh** for new games, load older ones, and open any standard game in the review.
8. **Sounds** for moves, captures, checks, puzzle results, the reflex drill and the verdict. Switch them off with the speaker button on the check page, in a review or in the footer. The session guard keeps its own alert sound setting.
9. **Drills** tab: ten-puzzle sets for one tactic at a time (fork, pin, skewer, discovered attack, remove the defender, deflection, trapped piece, hanging piece, back-rank mate) or mixed, where you aren't told which. No clock. Each tactic keeps its own level, which moves like a rating. Drills never change your baseline or a verdict.

Two shortcuts:
- **Instant verdict**: if a stop rule is already reached (stop-loss, losing streak, session time limit), the player page says *rest* straight away. No puzzle result could change it.
- **Quick check**: about a minute, for between games. A 10-piece reflex drill and two easy puzzles, no check-in. Two puzzles is a tiny sample, so they count half, and it never changes your baseline.

Every check is saved in the browser. After two checks, puzzle difficulty and scoring calibrate to your own normal. The History page then shows how your rating actually moved after each kind of verdict.

**Trends** (History page): once a player and time control has two checks, four small charts share one column per check, oldest on the left:
- readiness score, inside its verdict zones;
- tactics rating from the puzzles, with a dashed line at your usual (the baseline the next check will use);
- reflex median tap time (lower is faster), also with your usual;
- rating change per game in the rated games within three hours of each check.

Tactics and reflex come from full checks only; quick checks are too short and never set the baseline. Hover, tap or use the arrow keys to read every number for one check; the checks table below the charts lists them all. A filter at the top picks the player and time control.

## Run it

It's a static site with no build step and no server code. From this folder:

```powershell
python -m http.server 8080
```

Then open http://localhost:8080. Any static file server works. Opening `index.html` directly from disk usually works too, because all the APIs it calls allow cross-origin requests, but a local server is more reliable.

## Deploy

Upload the folder as-is to any static host: GitHub Pages, Netlify, Cloudflare Pages, Vercel or plain S3. There is nothing to configure: no API keys, no environment variables. The one exception is the optional Google sign-in below, which needs a Firebase project.

Before each release, run `node tools/stamp.js`. It gives every script and the stylesheet a version in `index.html`, so returning visitors never get a new page with an old cached script.

## Optional Google sign-in (Firebase)

Signing in keeps your players, stop rules and check history online, in the site's own Firestore database under your Google sign-in, so they follow you to other devices. Without a Firebase config (`window.EG_FIREBASE = null` in `js/firebase-config.js`), the button stays hidden and the site is browser-only.

To switch it on:

1. In the [Firebase console](https://console.firebase.google.com), create a project and add a **Web app**. Copy its `firebaseConfig` into `js/firebase-config.js` as `window.EG_FIREBASE = { ... }`. These values are public by design; the database rule is what keeps data private.
2. Under **Authentication**:
   - in **Sign-in method**, enable **Google**;
   - in **Settings → Authorized domains**, add your site's domain (for example `panwarparshant.github.io`).
3. Under **Firestore**, create a database in **production mode**. Paste [`firestore.rules`](firestore.rules) into its **Rules** tab and publish. It lets each signed-in person read and write only `users/{their uid}`.

How it works (`js/sync.js`):

- **Sign-in:** a Firebase Authentication popup. The popup is the method Firebase recommends for sites not hosted on Firebase.
  - The Firebase Auth SDK 13.5.1 loads from Google's CDN only when a config is present.
  - The database is reached through Firestore's REST API with your ID token, so no Firestore SDK is loaded.
- **Storage:** one document per person, `users/{uid}`, holding `{v, clearedAt, data}`. `data` is a JSON string with your players, stop rules and up to 300 checks, about 425 KB at most.
  - Game reviews and the live session guard stay on each device.
- **Merging:** the merge never overwrites.
  - Checks combine from both sides by id; when a result has filled in on one side, that copy wins.
  - Stop rules: the newest edit wins.
  - Recent players: both lists combine, newest first.
  - Every write is conditional on the copy it was merged from (`currentDocument.updateTime`). If another device wrote first, Elo Guard reads again and re-merges.
- **First sign-in on a browser:** that browser's existing data joins your account. If a *different* Google account signs in on the same browser, the earlier account's data is not uploaded into it.
- **Deleting:**
  - "Delete all saved data" (History) also empties the online copy. It records `clearedAt`, so your other signed-in devices drop their copies instead of uploading them again.
  - "Delete my account" (account menu) deletes the document and your Firebase sign-in record.
- **Write volume:** local changes are batched (2 s) and written only when the merged data differs from the cloud copy. A page load reads the document once.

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

## Game review and accuracy

- **Engine**: [Stockfish.js](https://github.com/nmrugg/stockfish.js) 18 Lite (GPLv3), single-threaded WebAssembly. It's loaded from unpkg only when a review starts; jsDelivr refuses this package because of its size. A small same-origin worker imports the loader and passes the `.wasm` address in its URL fragment. Being single-threaded, it needs no cross-origin-isolation headers, which GitHub Pages can't send. Positions are evaluated at a fixed depth of 14, so results don't depend on the device: 2–8 s a game on the laptop we tested (33–210 plies). Phones are slower. Finished reviews are cached in `localStorage` (the newest 60).
- **Lichess games that Lichess already analysed** use Lichess's own per-move evaluations instead of the engine, so they load instantly.
- **Accuracy and labels** follow Lichess's published method ([lichess.org/page/accuracy](https://lichess.org/page/accuracy) and the lila source):
  - Win% = 50 + 50·(2/(1+e^(−0.00368208·cp)) − 1), with cp capped at ±1000 and mates counted as ±1000.
  - Move accuracy = 103.1668·e^(−0.04354·ΔWin%) − 3.1669 + 1.
  - Game accuracy is the mean of a volatility-weighted mean and a harmonic mean.
  - Inaccuracy, mistake and blunder are a 0.1, 0.2 or 0.3 drop in winning chances, plus Lichess's rules for mates.
  - Fed Lichess's own evaluations of six analysed games, this matched Lichess's accuracy within a point, and its counts exactly in 10 of 12 sides (off by one in 2).
  - With the in-browser engine's evaluations instead, the same games read 4 points higher on average (from −0.3 to +9.8).
  - In the one game compared move by move, the engine rated decisive positions at under half Lichess's figure (for example +1.9 where Lichess had +5.6), so drops in winning chances look smaller.
  - Whether that comes from the small 7 MB network or the shallower search isn't settled. On two games, searching deeper (depth 16–18, 3–14× slower) moved three of four accuracy figures by a point or less, and one by 4.4 points toward Lichess's.
  - Best, excellent, good, book and forced are Elo Guard's own labels.
- **Chess.com's accuracy** uses an unpublished method, so it is shown beside Elo Guard's, not mixed with it. On 9 games from three ordinary Chess.com players (rated 1200–1430), Elo Guard read 10 points higher on average (from −0.5 to +21).
- **Accuracy in your form**: Chess.com returns accuracy only for games that have had a Game Review: 7% to 100% of games across the five accounts we sampled. Lichess returns it only for analysed games: 1–6 of 50 for typical players we sampled. The trend uses one source at a time: whichever scored more of today's games, or else more of your latest 20. "Analyse my last 5 games" fills in Elo Guard scores where the site has none. Only today's games (3 or more, 6+ points below your usual) can lower the verdict, and only slightly. The session guard ignores accuracy.

The full explanation, including the limits, is on the site's "How it works" page. The weights live in `js/scoring.js` and the form rules in `js/analysis.js`, so they're easy to tune.

**Honest caveats.** There is no exact conversion between game ratings and puzzle ratings, so the first puzzle level is a rough estimate (Lichess-blitz-equivalent × 0.85 + 520). That's why puzzle and reflex scores count half until you've done two checks in a time control. The weights, thresholds and the reflex drill's timing (1.1-second window, 650 ms starting value) are sensible defaults, not research results. Personal patterns only affect the verdict with 25+ games behind them. The History page lets you check the verdicts against your own games.

## Data sources

All requests go straight from the visitor's browser:

- **Lichess API**: `GET /api/user/{name}` for live ratings, and `GET /api/games/user/{name}` (streamed ndjson, rated games of one time control) for form. Requests are made one at a time, as Lichess asks.
- **Chess.com Published-Data API**: `/pub/player/{name}`, `/stats` and monthly `/games/{YYYY}/{MM}` archives. Archive ratings are post-game, so per-game changes are taken from consecutive games.
- **Lichess puzzle database** (CC0) through the Hugging Face dataset viewer API (`datasets-server.huggingface.co/filter`, dataset `Lichess/chess-puzzles`), filtered by rating, popularity and play count. If that is unavailable it falls back to the Lichess puzzle API (`/api/puzzle/batch/mix`).
- **Drill puzzles** are files in `data/drills`, sampled from the same CC0 database by `node tools/build-drills.js`. They are stored here because the database viewer can't search by tactic and the Lichess API gives anonymous visitors the same 50 puzzles per tactic each time. After rebuilding them, raise `DATA_VERSION` in `js/drills.js`.

## Privacy

There is no tracking and no server of our own. Checks, recent usernames, stop rules, game reviews and drill levels are kept in the browser's `localStorage`, and the History page has a button to delete them.

Accounts are optional. If someone signs in with Google, the site's Firebase project receives their name, email address and profile picture. It also keeps their players, stop rules and check history in a Firestore document tied to their sign-in. The database rules stop other users from reading or changing it; the project's owner can see it in the Firebase console. That copy can be deleted from the History page ("Delete all saved data") or the account menu ("Delete my account", which also removes the sign-in record). With sign-in configured, every page load also fetches the Firebase Auth SDK from `www.gstatic.com`, signed in or not. A signed-in browser also talks to `elo-guard.firebaseapp.com` (the sign-in window) and `*.googleapis.com` (tokens and the database).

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
js/engine.js      Stockfish.js worker wrapper (load on demand, UCI, fixed-depth evaluation queue)
js/review.js      game review: PGN parsing, Lichess-method accuracy and move labels, analysis runs
js/drills.js      tactic drills: the tactics, puzzle choice and your level in each
data/drills/      drill puzzles, one file per tactic: [id, rating, fen, moves]
js/sfx.js         sound effects (generated, no audio files) and the sound on/off buttons
js/trends.js      History page trend charts (hand-drawn SVG): data prep, drawing, hover and keyboard readout
js/firebase-config.js  Firebase project settings for the optional Google sign-in (null = off)
js/sync.js        optional Google sign-in and sync: merge rules, Firebase Auth + Firestore REST, sync loop
js/account.js     the account button and menu, and the "where your data is kept" notes
firestore.rules   the Firestore rule for the sign-in feature (each person reads and writes only their own document)
js/app.js         views, the check flow and rendering
```

## Credits

- Move legality: [chess.js](https://github.com/jhlywa/chess.js) 0.10.3 (BSD-2-Clause), loaded from cdnjs with an integrity hash and a jsDelivr fallback.
- Game reviews: [Stockfish.js](https://github.com/nmrugg/stockfish.js) 18.0.8 Lite (GPLv3), loaded at run time from unpkg and not bundled here, so its source and licence are at that link. It's based on [Stockfish](https://github.com/official-stockfish/Stockfish).
- Accuracy maths: Lichess's published method ([lichess.org/page/accuracy](https://lichess.org/page/accuracy)), reimplemented.
- Pieces: Colin M.L. Burnett's set (multi-licensed BSD / GPL / GFDL).
- Puzzles: the Lichess puzzle database (CC0).
- Hero position: Morphy vs Duke Karl / Count Isouard, Paris 1858, just before 16.Qb8+!!

Elo Guard is independent and not affiliated with Lichess or Chess.com.
