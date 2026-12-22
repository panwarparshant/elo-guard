/* Elo Guard — data sources.
 * Lichess API (lichess.org/api), Chess.com Published-Data API (api.chess.com/pub)
 * and the Lichess puzzle database (CC0) through the Hugging Face dataset viewer API.
 * Everything runs in the visitor's browser; all three send CORS headers. */
(function (root) {
  'use strict';
  var EG = (root.EG = root.EG || {});

  /* One request at a time per host: Lichess asks for it, Chess.com rate-limits parallel bursts. */
  var queues = {};
  function queued(host, fn) {
    var run = (queues[host] || Promise.resolve()).then(fn, fn);
    queues[host] = run.catch(function () {});
    return run;
  }

  function apiError(kind, message, status) {
    var e = new Error(message);
    e.kind = kind;
    e.status = status || 0;
    return e;
  }

  function request(url, opts) {
    opts = opts || {};
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, opts.timeout || 15000) : null;
    return fetch(url, { headers: opts.headers || { Accept: 'application/json' }, signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) {
        if (timer) clearTimeout(timer);
        if (r.status === 404) throw apiError('notfound', 'Not found', 404);
        if (r.status === 410) throw apiError('notfound', 'Gone', 410);
        if (r.status === 429) throw apiError('ratelimit', 'Too many requests', 429);
        if (!r.ok) throw apiError('http', 'HTTP ' + r.status, r.status);
        return r;
      }, function (err) {
        if (timer) clearTimeout(timer);
        throw apiError(err && err.name === 'AbortError' ? 'timeout' : 'network', (err && err.message) || 'Network error');
      });
  }
  function getJSON(url, opts) {
    return request(url, opts).then(function (r) { return r.json(); });
  }

  /* ---------------- Lichess ---------------- */
  var LI = 'https://lichess.org';
  var LI_PERF = { bullet: 'bullet', blitz: 'blitz', rapid: 'rapid', classical: 'classical' };

  function lichessAccount(username) {
    return queued('lichess', function () {
      return getJSON(LI + '/api/user/' + encodeURIComponent(username));
    }).then(function (u) {
      if (!u || u.disabled) throw apiError('closed', 'This Lichess account is closed.');
      var perfs = u.perfs || {}, ratings = {};
      Object.keys(LI_PERF).forEach(function (tc) {
        var p = perfs[LI_PERF[tc]];
        if (p && p.games > 0) {
          ratings[tc] = { rating: p.rating, games: p.games, rd: p.rd, prov: !!p.prov, prog: p.prog || 0, asOf: null };
        }
      });
      return {
        platform: 'lichess',
        id: u.id,
        username: u.username,
        title: u.title || null,
        url: LI + '/@/' + encodeURIComponent(u.username),
        avatar: null,
        seenAt: u.seenAt || null,
        flagged: !!u.tosViolation,
        ratings: ratings,
        puzzle: perfs.puzzle && perfs.puzzle.games ? { rating: perfs.puzzle.rating, games: perfs.puzzle.games } : null,
        fetchedAt: Date.now()
      };
    });
  }

  var LI_SKIP = { created: 1, started: 1, aborted: 1, noStart: 1, unknownFinish: 1 };
  function normLichess(g, uid) {
    if (!g || !g.players || LI_SKIP[g.status] || g.variant !== 'standard') return null;
    var w = g.players.white || {}, b = g.players.black || {};
    var color = w.user && w.user.id === uid ? 'white' : b.user && b.user.id === uid ? 'black' : null;
    if (!color) return null;
    var me = g.players[color], op = g.players[color === 'white' ? 'black' : 'white'];
    if (typeof me.rating !== 'number') return null;
    var score = g.winner ? (g.winner === color ? 1 : 0) : 0.5;
    var diff = typeof me.ratingDiff === 'number' ? me.ratingDiff : null;
    return {
      id: g.id,
      url: LI + '/' + g.id + (color === 'black' ? '/black' : ''),
      start: g.createdAt || null,
      end: g.lastMoveAt || g.createdAt,
      color: color,
      score: score,
      before: me.rating,
      diff: diff,
      after: me.rating + (diff || 0),
      opp: typeof op.rating === 'number' ? op.rating : me.rating,
      oppName: op.user ? op.user.name : op.aiLevel ? 'Stockfish ' + op.aiLevel : 'Anonymous',
      result: g.status,
      // Accuracy only exists for games someone asked Lichess to analyse.
      acc: me.analysis && typeof me.analysis.accuracy === 'number' ? me.analysis.accuracy : null,
      oppAcc: op.analysis && typeof op.analysis.accuracy === 'number' ? op.analysis.accuracy : null,
      clock: g.clock ? Math.round(g.clock.initial / 60 * 10) / 10 + '+' + g.clock.increment : null
    };
  }

  // Streams ndjson so the page can update as games arrive (the export is throttled to ~25 games/s).
  function lichessGames(username, tc, opts) {
    opts = opts || {};
    var uid = username.toLowerCase();
    var url = LI + '/api/games/user/' + encodeURIComponent(username) +
      '?max=' + (opts.max || 40) + '&rated=true&perfType=' + LI_PERF[tc] + '&moves=false&tags=false&finished=true&accuracy=true' +
      (opts.until ? '&until=' + opts.until : '') + (opts.since ? '&since=' + opts.since : '');
    return queued('lichess', function () {
      return request(url, { headers: { Accept: 'application/x-ndjson' }, timeout: 60000 }).then(function (r) {
        var games = [];
        function handle(line) {
          line = line.trim();
          if (!line) return;
          var g;
          try { g = JSON.parse(line); } catch (e) { return; }
          var n = normLichess(g, uid);
          if (n) { games.push(n); if (opts.onGame) opts.onGame(n, games.length); }
        }
        if (!r.body || !r.body.getReader || typeof TextDecoder === 'undefined') {
          return r.text().then(function (t) { t.split('\n').forEach(handle); return games; });
        }
        var reader = r.body.getReader(), dec = new TextDecoder(), buf = '';
        function pump() {
          return reader.read().then(function (res) {
            if (res.done) { handle(buf); return games; }
            buf += dec.decode(res.value, { stream: true });
            var lines = buf.split('\n');
            buf = lines.pop();
            lines.forEach(handle);
            return pump();
          });
        }
        return pump();
      });
    });
  }

  /* ---------------- Chess.com ---------------- */
  var CC = 'https://api.chess.com/pub/player/';
  var CC_TC = { bullet: 'chess_bullet', blitz: 'chess_blitz', rapid: 'chess_rapid' };
  var CC_DRAWS = { agreed: 1, repetition: 1, stalemate: 1, insufficient: 1, '50move': 1, timevsinsufficient: 1 };

  function chesscomAccount(username) {
    var u = encodeURIComponent(username.toLowerCase());
    var profile;
    return queued('chesscom', function () { return getJSON(CC + u); })
      .then(function (p) {
        profile = p;
        return queued('chesscom', function () { return getJSON(CC + u + '/stats'); });
      })
      .then(function (s) {
        var ratings = {};
        Object.keys(CC_TC).forEach(function (tc) {
          var x = s[CC_TC[tc]];
          if (x && x.last && typeof x.last.rating === 'number') {
            var rec = x.record || {};
            ratings[tc] = {
              rating: x.last.rating,
              rd: x.last.rd,
              prov: typeof x.last.rd === 'number' && x.last.rd >= 110,
              games: (rec.win || 0) + (rec.loss || 0) + (rec.draw || 0),
              asOf: x.last.date ? x.last.date * 1000 : null,
              best: x.best ? x.best.rating : null
            };
          }
        });
        var display = profile.username || username;
        if (profile.url) {
          var seg = String(profile.url).split('/').pop();
          if (seg && seg.toLowerCase() === display.toLowerCase()) display = decodeURIComponent(seg);
        }
        var status = String(profile.status || '');
        return {
          platform: 'chesscom',
          id: (profile.username || username).toLowerCase(),
          username: display,
          title: profile.title || null,
          url: 'https://www.chess.com/member/' + encodeURIComponent(display),
          avatar: typeof profile.avatar === 'string' && profile.avatar.indexOf('https://') === 0 ? profile.avatar : null,
          seenAt: profile.last_online ? profile.last_online * 1000 : null,
          flagged: status.indexOf('closed') === 0,
          ratings: ratings,
          puzzle: null,
          fetchedAt: Date.now()
        };
      });
  }

  // Chess.com archive ratings are post-game, so the change for each game is the
  // difference from the previous rated game in the same time class.
  function normChesscom(raw, uid) {
    raw.sort(function (a, b) { return a.end_time - b.end_time; });
    var out = [], prevAfter = null;
    raw.forEach(function (g) {
      var color = g.white && String(g.white.username).toLowerCase() === uid ? 'white'
        : g.black && String(g.black.username).toLowerCase() === uid ? 'black' : null;
      if (!color) return;
      var me = g[color], op = g[color === 'white' ? 'black' : 'white'];
      var after = me.rating;
      var diff = prevAfter == null ? null : after - prevAfter;
      out.push({
        id: g.uuid || g.url,
        url: /^https:\/\/www\.chess\.com\//.test(g.url) ? g.url : 'https://www.chess.com/member/' + encodeURIComponent(uid),
        start: g.start_time ? g.start_time * 1000 : null,
        end: g.end_time * 1000,
        color: color,
        score: me.result === 'win' ? 1 : CC_DRAWS[me.result] ? 0.5 : 0,
        before: prevAfter == null ? after : prevAfter,
        diff: diff,
        after: after,
        opp: op.rating + (diff || 0),
        oppName: op.username,
        result: me.result === 'win' ? op.result : me.result,
        acc: g.accuracies && typeof g.accuracies[color] === 'number' ? g.accuracies[color] : null,
        oppAcc: g.accuracies && typeof g.accuracies[color === 'white' ? 'black' : 'white'] === 'number' ? g.accuracies[color === 'white' ? 'black' : 'white'] : null,
        clock: ccClock(g.time_control),
        tc: g.time_class,
        rated: !!g.rated,
        variant: g.rules && g.rules !== 'chess' ? String(g.rules) : null,
        pgn: typeof g.pgn === 'string' ? g.pgn : null // kept in memory for the game review
      });
      prevAfter = after;
    });
    return out;
  }
  function ccClock(tc) {
    var m = /^(\d+)(?:\+(\d+))?$/.exec(String(tc || ''));
    return m ? Math.round(+m[1] / 60 * 10) / 10 + '+' + (m[2] || 0) : null;
  }

  function chesscomGames(username, tc, opts) {
    opts = opts || {};
    var uid = username.toLowerCase();
    var want = opts.want || 120, maxMonths = opts.maxMonths || 3;
    return queued('chesscom', function () {
      return getJSON(CC + encodeURIComponent(uid) + '/games/archives');
    }).then(function (a) {
      var months = (a.archives || []).slice().reverse();
      var raw = [], i = 0;
      // Early in a month, also read the previous one so a session that started last month is complete.
      var minMonths = new Date().getUTCDate() <= 2 ? 2 : 1;
      function next() {
        if (i >= months.length || i >= maxMonths || (raw.length >= want && i >= minMonths)) return normChesscom(raw, uid);
        var url = months[i++];
        if (url.indexOf('https://api.chess.com/') !== 0) return next();
        return queued('chesscom', function () { return getJSON(url, { timeout: 30000 }); }).then(function (m) {
          (m.games || []).forEach(function (g) {
            if (g.rules === 'chess' && g.rated && g.time_class === tc && g.end_time) raw.push(g);
          });
          if (opts.onProgress) opts.onProgress(raw.length);
          return next();
        });
      }
      return next();
    });
  }

  /* ---------------- every game, newest first (the Games tab) ---------------- */
  /* A feed covers all time controls, rated and casual, and variants. more() loads older games,
   * refresh() looks for new ones and resolves with how many it found; games() is the list so far.
   * A failed call leaves the list as it was. */
  var PAGE = 50;
  function newestFirst(a, b) { return b.end - a.end; }

  function lichessFeed(username) {
    var uid = username.toLowerCase(), byId = {}, oldest = null, done = false;
    function page(until) {
      return queued('lichess', function () {
        return request(LI + '/api/games/user/' + encodeURIComponent(username) + '?max=' + PAGE +
          '&moves=false&tags=false&finished=true&accuracy=true' + (until ? '&until=' + until : ''),
          { headers: { Accept: 'application/x-ndjson' }, timeout: 60000 }).then(function (r) { return r.text(); });
      }).then(function (t) {
        var raw = [];
        t.split('\n').forEach(function (line) { if (line.trim()) { try { raw.push(JSON.parse(line)); } catch (e) { /* skip a broken line */ } } });
        return raw;
      });
    }
    function norm(g) {
      var n = normLichess(Object.assign({}, g, { variant: 'standard' }), uid);
      if (!n) return null;
      n.tc = g.speed || null;
      n.rated = !!g.rated;
      // Games from a set-up position replay normally; other variants don't.
      n.variant = g.variant && g.variant !== 'standard' && g.variant !== 'fromPosition' ? g.variant : null;
      return n;
    }
    function add(raw) {
      var fresh = 0;
      raw.forEach(function (g) {
        var n = norm(g);
        if (n) { if (!byId[n.id]) fresh++; byId[n.id] = n; }
      });
      return fresh;
    }
    function reach(raw) { raw.forEach(function (g) { if (g.createdAt && (oldest == null || g.createdAt < oldest)) oldest = g.createdAt; }); }
    return {
      games: function () { return Object.keys(byId).map(function (k) { return byId[k]; }).sort(newestFirst); },
      done: function () { return done; },
      more: function () {
        return page(oldest == null ? null : oldest - 1).then(function (raw) {
          reach(raw);
          if (raw.length < PAGE) done = true;
          return add(raw);
        });
      },
      refresh: function () {
        return page(null).then(function (raw) {
          // More new games than one page holds: start the list again rather than leave a hole in it.
          var overlaps = raw.length < PAGE || raw.some(function (g) { return byId[g.id]; });
          if (!overlaps) { byId = {}; oldest = null; done = false; }
          if (!overlaps || oldest == null) { reach(raw); if (raw.length < PAGE) done = true; }
          return add(raw);
        });
      }
    };
  }

  function chesscomFeed(username) {
    var uid = username.toLowerCase(), months = null, loaded = {}, next = 0;
    function archives() {
      return queued('chesscom', function () { return getJSON(CC + encodeURIComponent(uid) + '/games/archives'); }).then(function (a) {
        return (a.archives || []).filter(function (u) { return u.indexOf('https://api.chess.com/') === 0; }).reverse();
      });
    }
    function month(url) {
      return queued('chesscom', function () { return getJSON(url, { timeout: 30000 }); })
        .then(function (m) { return (m.games || []).filter(function (g) { return g.end_time; }); });
    }
    function games() {
      // Rating changes come from the game before in the same pool, so rated games are worked out pool by pool.
      var pools = {}, out = [];
      Object.keys(loaded).forEach(function (u) {
        loaded[u].forEach(function (g) {
          if (!g.rated) out = out.concat(normChesscom([g], uid));
          else { var k = g.time_class + '|' + g.rules; (pools[k] = pools[k] || []).push(g); }
        });
      });
      Object.keys(pools).forEach(function (k) { out = out.concat(normChesscom(pools[k], uid)); });
      return out.sort(newestFirst);
    }
    function count() { return Object.keys(loaded).reduce(function (n, u) { return n + loaded[u].length; }, 0); }
    return {
      games: games,
      done: function () { return !!months && next >= months.length; },
      more: function () {
        var before = count(), tries = 0;
        function step() {
          if (next >= months.length || count() - before >= PAGE || tries++ >= 6) return count() - before;
          return month(months[next]).then(function (gs) { loaded[months[next]] = gs; next++; return step(); });
        }
        return (months ? Promise.resolve() : archives().then(function (m) { months = m; })).then(step);
      },
      refresh: function () {
        var had = {};
        games().forEach(function (g) { had[g.id] = 1; });
        return archives().then(function (list) {
          // The newest month we had may have grown, and newer months may have appeared since.
          var newest = months && months.length ? list.indexOf(months[0]) : -1;
          var urls = list.slice(0, newest < 0 ? 1 : newest + 1), got = [];
          return urls.reduce(function (p, u) {
            return p.then(function () { return month(u); }).then(function (gs) { got.push(gs); });
          }, Promise.resolve()).then(function () {
            next = newest < 0 ? urls.length : next + newest;
            months = list;
            urls.forEach(function (u, i) { loaded[u] = got[i]; });
            return games().filter(function (g) { return !had[g.id]; }).length;
          });
        });
      }
    };
  }

  /* ---------------- Puzzles ---------------- */
  var HF = 'https://datasets-server.huggingface.co/filter?dataset=Lichess/chess-puzzles&config=default&split=train';

  function normHF(row) {
    if (!row || !row.FEN || !row.Moves) return null;
    var moves = String(row.Moves).trim().split(/\s+/);
    if (moves.length < 2) return null;
    var themes = Array.isArray(row.Themes) ? row.Themes : String(row.Themes || '').split(/\s+/).filter(Boolean);
    return {
      id: String(row.PuzzleId),
      fen: row.FEN,
      pre: moves[0],           // opponent's move that sets up the puzzle
      last: null,
      solution: moves.slice(1), // solver, reply, solver, ...
      rating: +row.Rating,
      themes: themes,
      url: LI + '/training/' + encodeURIComponent(row.PuzzleId)
    };
  }

  function hfPool(lo, hi) {
    var where = '"Rating">=' + lo + ' AND "Rating"<=' + hi + ' AND "Popularity">=80 AND "NbPlays">=400 AND "RatingDeviation"<=95';
    var base = HF + '&where=' + encodeURIComponent(where);
    return getJSON(base + '&offset=0&length=1', { timeout: 9000 }).then(function (j) {
      var total = j.num_rows_total || 0;
      if (total < 12) throw apiError('empty', 'Not enough puzzles in range');
      var len = Math.min(100, total);
      var off = Math.floor(Math.random() * Math.max(1, total - len));
      return getJSON(base + '&offset=' + off + '&length=' + len, { timeout: 9000 });
    }).then(function (j) {
      return (j.rows || []).map(function (r) { return normHF(r.row); }).filter(Boolean);
    });
  }

  function normLichessPuzzle(x) {
    var p = x && x.puzzle, g = x && x.game;
    if (!p || !p.solution || !p.solution.length) return null;
    var fen = p.fen, last = p.lastMove || null;
    if (!fen && g && g.pgn && root.Chess) {
      var c = new root.Chess();
      var ok = String(g.pgn).trim().split(/\s+/).every(function (san) { return !!c.move(san, { sloppy: true }); });
      if (!ok) return null;
      fen = c.fen();
      var h = c.history({ verbose: true }).pop();
      if (h && !last) last = h.from + h.to;
    }
    if (!fen) return null;
    return {
      id: p.id, fen: fen, pre: null, last: last, solution: p.solution.slice(),
      rating: p.rating, themes: p.themes || [], url: LI + '/training/' + encodeURIComponent(p.id)
    };
  }

  function lichessPool(mu, n) {
    var d = mu < 1050 ? 'easiest' : mu < 1350 ? 'easier' : mu < 1650 ? 'normal' : mu < 1950 ? 'harder' : 'hardest';
    return queued('lichess', function () {
      return getJSON(LI + '/api/puzzle/batch/mix?nb=' + Math.min(50, Math.max(15, n * 3)) + '&difficulty=' + d, { timeout: 12000 });
    }).then(function (j) { return (j.puzzles || []).map(normLichessPuzzle).filter(Boolean); });
  }

  function solverMoves(p) { return Math.ceil(p.solution.length / 2); }

  // For each target rating take the closest unused puzzle, discouraging long lines.
  function pick(pool, targets) {
    var used = {}, out = [];
    targets.forEach(function (t) {
      var best = null, bestCost = Infinity;
      pool.forEach(function (p) {
        if (used[p.id]) return;
        var k = solverMoves(p);
        var cost = Math.abs(p.rating - t) + (k > 3 ? 140 * (k - 3) : 0);
        if (cost < bestCost) { bestCost = cost; best = p; }
      });
      if (best) { used[best.id] = true; out.push(best); }
    });
    return out.sort(function (a, b) { return a.rating - b.rating; });
  }

  // Ratings for an easy-to-hard ladder around mu.
  function ladder(mu, n, from, to) {
    from = from == null ? -300 : from;
    to = to == null ? 250 : to;
    var out = [];
    for (var i = 0; i < n; i++) out.push(Math.round(mu + from + ((to - from) * i) / Math.max(1, n - 1)));
    return out;
  }

  function puzzles(mu, n, spread) {
    var targets = ladder(mu, n, spread && spread[0], spread && spread[1]);
    var lo = Math.max(300, targets[0] - 70), hi = Math.min(3300, targets[targets.length - 1] + 70);
    if (hi - lo < 200) { lo = Math.max(300, lo - 100); hi = Math.min(3300, hi + 100); }
    return hfPool(lo, hi).then(function (pool) {
      if (pool.length < n) throw apiError('empty', 'Not enough puzzles');
      return { list: pick(pool, targets), source: 'Lichess puzzle database' };
    }).catch(function () {
      return lichessPool(mu, n).then(function (pool) {
        if (pool.length < n) throw apiError('empty', 'Could not load puzzles');
        return { list: pick(pool, targets), source: 'Lichess puzzle API' };
      });
    });
  }

  /* Newest games only, for the session guard's once-a-minute check.
   * Lichess: games created after `since`. Chess.com: this UTC month's archive
   * (cheap to re-read: it's sent with an ETag, so unchanged months come back as 304). */
  function latestGames(platform, username, tc, since) {
    if (platform === 'lichess') return lichessGames(username, tc, { max: 50, since: since });
    var uid = username.toLowerCase(), d = new Date();
    var url = CC + encodeURIComponent(uid) + '/games/' + d.getUTCFullYear() + '/' + ('0' + (d.getUTCMonth() + 1)).slice(-2);
    return queued('chesscom', function () { return getJSON(url, { timeout: 30000 }); }).then(function (m) {
      var raw = (m.games || []).filter(function (g) { return g.rules === 'chess' && g.rated && g.time_class === tc && g.end_time; });
      return normChesscom(raw, uid);
    }, function (err) {
      if (err.kind === 'notfound') return [];
      throw err;
    });
  }

  /* Everything a game review needs: moves, clocks, both players, the opening and, when the site has
   * them, its accuracy figures and (Lichess) its own per-move evaluations. */
  function pgnTag(pgn, tag) {
    var m = new RegExp('\\[' + tag + ' "([^"]*)"\\]').exec(pgn || '');
    return m ? m[1] : null;
  }
  function gameDetail(platform, game, username) {
    if (platform === 'lichess') {
      return queued('lichess', function () {
        return getJSON(LI + '/game/export/' + encodeURIComponent(game.id) + '?moves=true&clocks=true&evals=true&accuracy=true&opening=true', { timeout: 20000 });
      }).then(function (j) {
        var sans = String(j.moves || '').trim().split(/\s+/).filter(Boolean);
        var clocks = Array.isArray(j.clocks) ? j.clocks : [];
        function player(c) {
          var p = (j.players || {})[c] || {};
          return { name: p.user ? p.user.name : p.aiLevel ? 'Stockfish ' + p.aiLevel : 'Anonymous', rating: p.rating || null, acc: p.analysis && typeof p.analysis.accuracy === 'number' ? p.analysis.accuracy : null };
        }
        return {
          moves: sans.map(function (san, i) { return { san: san, clock: typeof clocks[i] === 'number' ? clocks[i] / 100 : null }; }),
          server: Array.isArray(j.analysis) && j.analysis.length ? j.analysis : null,
          opening: j.opening ? { name: j.opening.name, ply: j.opening.ply || 0 } : null,
          white: player('white'), black: player('black'),
          winner: j.winner || null, status: j.status, siteName: 'Lichess',
          initialFen: j.initialFen || null
        };
      });
    }
    var pgn = game.pgn || '';
    var eco = pgnTag(pgn, 'ECOUrl');
    var opening = eco ? decodeURIComponent(eco.split('/').pop()).replace(/-/g, ' ').replace(/\.\.\./g, '…') : null;
    var w = pgnTag(pgn, 'White'), b = pgnTag(pgn, 'Black'), result = pgnTag(pgn, 'Result');
    var mineWhite = game.color === 'white';
    return Promise.resolve({
      moves: EG.review.parsePgn(pgn),
      server: null,
      opening: opening ? { name: opening, ply: 0 } : null,
      white: { name: w || (mineWhite ? username : game.oppName), rating: +pgnTag(pgn, 'WhiteElo') || null, acc: mineWhite ? game.acc : game.oppAcc },
      black: { name: b || (mineWhite ? game.oppName : username), rating: +pgnTag(pgn, 'BlackElo') || null, acc: mineWhite ? game.oppAcc : game.acc },
      winner: result === '1-0' ? 'white' : result === '0-1' ? 'black' : null,
      status: pgnTag(pgn, 'Termination'), siteName: 'Chess.com',
      initialFen: pgnTag(pgn, 'SetUp') === '1' ? pgnTag(pgn, 'FEN') : null
    });
  }

  /* ---------------- public ---------------- */
  EG.api = {
    gameDetail: gameDetail,
    account: function (platform, username) {
      return platform === 'lichess' ? lichessAccount(username) : chesscomAccount(username);
    },
    games: function (platform, username, tc, opts) {
      return platform === 'lichess' ? lichessGames(username, tc, opts) : chesscomGames(username, tc, opts);
    },
    latestGames: latestGames,
    feed: function (platform, username) { return platform === 'lichess' ? lichessFeed(username) : chesscomFeed(username); },
    puzzles: puzzles,
    ladder: ladder,
    _norm: { lichess: normLichess, chesscom: normChesscom, hf: normHF, lichessPuzzle: normLichessPuzzle }
  };
})(typeof window !== 'undefined' ? window : globalThis);
