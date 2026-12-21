/* Elo Guard — game review: move-by-move evaluation, accuracy and move labels.
 * The maths follows what Lichess publishes (lichess.org/page/accuracy and the lila/scalachess source):
 * Win% from centipawns, move accuracy from the Win% drop, game accuracy as the mean of a
 * volatility-weighted mean and a harmonic mean, and inaccuracy / mistake / blunder thresholds on the
 * drop in winning chances. Labels above "good" are Elo Guard's own. Chess.com's accuracy uses a
 * different, unpublished method, so its numbers are shown beside these, never mixed with them. */
(function (root) {
  'use strict';
  var EG = (root.EG = root.EG || {});
  var CEIL = 1000;        // centipawn ceiling; a forced mate counts as ±1000
  var INITIAL_CP = 15;    // evaluation Lichess assumes for the starting position
  var DEPTH = 14;         // fixed depth: the same result on a fast or a slow device
  var SEARCH_TIMEOUT = 20000; // one position normally takes 0.1–0.3 s on a laptop; past this the engine is stuck

  /* ---------------- maths ---------------- */
  function ceiled(cp) { return Math.max(-CEIL, Math.min(CEIL, cp)); }
  function winningChances(cp) { return Math.max(-1, Math.min(1, 2 / (1 + Math.exp(-0.00368208 * ceiled(cp))) - 1)); }
  function winPct(cp) { return 50 + 50 * winningChances(cp); }

  // Accuracy of one move from the mover's Win% before and after it (Lichess adds 1 for engine uncertainty).
  function moveAccuracy(before, after) {
    if (after >= before) return 100;
    var raw = 103.1668100711649 * Math.exp(-0.04354415386753951 * (before - after)) - 3.166924740191411;
    return Math.max(0, Math.min(100, raw + 1));
  }

  function stdDev(xs) {
    if (!xs.length) return 0;
    var m = xs.reduce(function (s, x) { return s + x; }, 0) / xs.length;
    return Math.sqrt(xs.reduce(function (s, x) { return s + (x - m) * (x - m); }, 0) / xs.length);
  }

  /* Game accuracy for each side. cps[i] = evaluation (White's view, mates as ±1000) after ply i+1.
   * Windows of the Win% series give each move a weight: calm stretches count less than sharp ones. */
  function gameAccuracy(cps, whiteFirst) {
    if (whiteFirst == null) whiteFirst = true;
    var all = [INITIAL_CP].concat(cps).map(winPct);
    var size = Math.max(2, Math.min(8, Math.floor(cps.length / 10)));
    var windows = [], first = all.slice(0, size);
    for (var k = 0; k < Math.min(size, all.length) - 2; k++) windows.push(first);
    if (all.length < size) windows.push(all.slice());
    for (var i = 0; i + size <= all.length; i++) windows.push(all.slice(i, i + size));
    var weights = windows.map(function (w) { return Math.max(0.5, Math.min(12, stdDev(w))); });
    var side = { w: [], b: [] };
    for (var j = 0; j < all.length - 1 && j < weights.length; j++) {
      var white = (j % 2 === 0) === whiteFirst;
      var acc = white ? moveAccuracy(all[j], all[j + 1]) : moveAccuracy(100 - all[j], 100 - all[j + 1]);
      side[white ? 'w' : 'b'].push([acc, weights[j]]);
    }
    function colour(list) {
      if (!list.length) return null;
      var sw = 0, sv = 0, inv = 0;
      list.forEach(function (p) { sv += p[0] * p[1]; sw += p[1]; inv += 1 / Math.max(1, p[0]); });
      var weighted = sw ? sv / sw : 0, harmonic = list.length / inv;
      return (weighted + harmonic) / 2;
    }
    return { w: colour(side.w), b: colour(side.b) };
  }

  /* ---------------- evaluations ---------------- */
  // An evaluation, always from White's view: {cp}, {mate: n} (n>0: White mates) or {over: 'w'|'b'|'draw'}.
  function asCp(e) {
    if (!e) return null;
    if (e.over) return e.over === 'draw' ? 0 : e.over === 'w' ? CEIL : -CEIL;
    if (e.mate != null) return e.mate > 0 ? CEIL : -CEIL;
    return e.cp;
  }
  // The same evaluation from one side's view, in Lichess's terms.
  function pov(e, white) {
    var s = white ? 1 : -1;
    if (!e) return null;
    if (e.over) return e.over === 'draw' ? { cp: 0 } : (e.over === 'w') === white ? { won: true } : { mated: true };
    if (e.mate != null) return { mate: e.mate * s };
    return { cp: e.cp * s };
  }

  /* Lichess's judgement of a move from the evaluations before and after it (mover's view):
   * a drop in winning chances of 0.1 / 0.2 / 0.3 is an inaccuracy / mistake / blunder; mates
   * that appear or slip away are judged by how big the advantage was. */
  function judge(before, after, white) {
    var p = pov(before, white), n = pov(after, white);
    if (!p || !n) return null;
    var pCp = p.cp != null, nCp = n.cp != null;
    if (pCp && nCp) {
      var delta = winningChances(p.cp) - winningChances(n.cp);
      return delta >= 0.3 ? 'blunder' : delta >= 0.2 ? 'mistake' : delta >= 0.1 ? 'inaccuracy' : null;
    }
    var created = pCp && ((n.mate != null && n.mate < 0) || n.mated);
    var lost = p.mate != null && p.mate > 0 && (nCp || (n.mate != null && n.mate < 0) || n.mated);
    if (created) return p.cp < -999 ? 'inaccuracy' : p.cp < -700 ? 'mistake' : 'blunder';
    if (lost) { var c = nCp ? n.cp : 0; return c > 999 ? 'inaccuracy' : c > 700 ? 'mistake' : 'blunder'; }
    return null;
  }

  var LABELS = ['book', 'forced', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder'];
  var GLYPH = { inaccuracy: '?!', mistake: '?', blunder: '??' };

  /* Label every move. positions[i] = {fen, legal, ...} before ply i+1; moves[i] = {san, uci, color};
   * evals[i] = evaluation of positions[i] (White's view); best[i] = engine move there, if known. */
  function classify(moves, evals, best, bookPly) {
    var cps = [];
    var out = moves.map(function (m, i) {
      var white = m.color === 'w';
      var before = evals[i], after = evals[i + 1];
      var cb = asCp(before), ca = asCp(after);
      var wb = cb == null ? null : white ? winPct(cb) : 100 - winPct(cb);
      var wa = ca == null ? null : white ? winPct(ca) : 100 - winPct(ca);
      var loss = wb == null || wa == null ? null : Math.max(0, wb - wa);
      var j = before && after ? judge(before, after, white) : null;
      var label;
      if (m.legal === 1) label = 'forced';
      else if (j) label = j;
      else if (bookPly && i < bookPly) label = 'book';
      else if (loss == null) label = null;
      else if ((best[i] && best[i] === m.uci) || loss < 0.5) label = 'best';
      else label = loss < 2 ? 'excellent' : 'good';
      if (ca != null) cps.push(ca);
      return {
        ply: i + 1, san: m.san, uci: m.uci, color: m.color, label: label, loss: loss, winBefore: wb, winAfter: wa,
        accuracy: wb == null || wa == null ? null : moveAccuracy(wb, wa),
        best: best[i] && best[i] !== m.uci ? best[i] : null, clock: m.clock
      };
    });
    var complete = cps.length === moves.length;
    var acc = complete ? gameAccuracy(cps, moves.length ? moves[0].color === 'w' : true) : { w: null, b: null };
    var counts = { w: {}, b: {} };
    out.forEach(function (x) { if (x.label) counts[x.color][x.label] = (counts[x.color][x.label] || 0) + 1; });
    return { moves: out, accuracy: acc, counts: counts, complete: complete };
  }

  /* ---------------- parsing ---------------- */
  // Moves from a Chess.com PGN (with {[%clk 0:02:59.9]} comments) or a Lichess SAN list.
  function parsePgn(pgn) {
    var body = String(pgn || '').split(/\r?\n/).filter(function (l) { return l.charAt(0) !== '['; }).join(' ');
    var clocks = [];
    body = body.replace(/\{([^}]*)\}/g, function (_, c) {
      var m = /%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(c);
      if (m) clocks.push({ t: +m[1] * 3600 + +m[2] * 60 + +m[3] });
      return ' {' + (m ? 'c' + (clocks.length - 1) : '') + '} ';
    });
    while (/\([^()]*\)/.test(body)) body = body.replace(/\([^()]*\)/g, ' '); // drop side variations
    var tokens = body.replace(/\$\d+/g, ' ').split(/\s+/), lastPly = -1, out = [];
    tokens.forEach(function (t) {
      if (!t) return;
      var cm = /^\{c(\d+)\}$/.exec(t);
      if (cm) { if (lastPly >= 0) out[lastPly].clock = clocks[+cm[1]].t; return; }
      if (t === '{}' || /^\d+\.+$/.test(t) || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(t)) return;
      t = t.replace(/^\d+\.+/, '');
      if (!t) return;
      out.push({ san: t });
      lastPly = out.length - 1;
    });
    return out;
  }

  // Replay moves with chess.js: positions before each move, legal-move counts, the final position's result.
  function replay(list, startFen) {
    var Chess = root.Chess;
    var c = startFen ? new Chess(startFen) : new Chess();
    var positions = [c.fen()], moves = [];
    for (var i = 0; i < list.length; i++) {
      var legal = c.moves().length;
      var m = c.move(list[i].san, { sloppy: true });
      if (!m) break;
      moves.push({ san: m.san, uci: m.from + m.to + (m.promotion || ''), color: m.color, legal: legal, clock: list[i].clock != null ? list[i].clock : null });
      positions.push(c.fen());
    }
    var end = null;
    if (c.in_checkmate()) end = c.turn() === 'w' ? 'b' : 'w';
    else if (c.in_stalemate() || c.insufficient_material() || c.in_threefold_repetition()) end = 'draw';
    return { positions: positions, moves: moves, end: end };
  }

  /* ---------------- running an analysis ---------------- */
  /* Evaluate every position of a replayed game with the engine. Returns {promise, cancel}.
   * onStep(i, total, evals, best) fires as each position is done, so the page can fill in live. */
  function analyse(game, onStep) {
    var cancelled = false, n = game.positions.length;
    var evals = new Array(n), best = new Array(n);
    // Only a full-depth result (or a found mate) is kept: a search cut short is retried once, then fails.
    function full(r) { return !!r && (r.mate != null || (r.cp != null && r.depth >= DEPTH)); }
    function attempt(fen) {
      return EG.engine.evaluate(fen, DEPTH, SEARCH_TIMEOUT).then(function (r) {
        if (cancelled || full(r)) return r;
        return EG.engine.evaluate(fen, DEPTH, SEARCH_TIMEOUT);
      }).then(function (r) {
        if (cancelled) throw new Error('cancelled');
        if (!full(r)) throw new Error('The engine returned an incomplete evaluation. Try again.');
        return r;
      });
    }
    // A search that hangs or crashes shuts the engine down (engine.js): start a fresh one and try the
    // position once more before giving up, so a rare hiccup doesn't end the review.
    var restarted = false;
    function deep(fen) {
      return attempt(fen).catch(function (err) {
        if (cancelled || restarted || EG.engine.loaded()) throw err;
        restarted = true;
        return EG.engine.load().then(function () { return attempt(fen); });
      });
    }
    var promise = EG.engine.load().then(function () {
      EG.engine.newGame();
      var i = 0;
      function next() {
        if (cancelled) return Promise.reject(new Error('cancelled'));
        if (i >= n) return { evals: evals, best: best };
        var idx = i++;
        // The last position may be over already: score it from the rules, not the engine.
        if (idx === n - 1 && game.end) {
          evals[idx] = { over: game.end };
          if (onStep) onStep(idx, n, evals, best);
          return next();
        }
        var whiteToMove = / w /.test(game.positions[idx]);
        return deep(game.positions[idx]).then(function (r) {
          var s = whiteToMove ? 1 : -1;
          evals[idx] = r.mate != null ? { mate: r.mate * s } : { cp: (r.cp || 0) * s };
          best[idx] = r.best;
          if (onStep) onStep(idx, n, evals, best);
          return next();
        });
      }
      return next();
    });
    return {
      promise: promise,
      cancel: function () { if (!cancelled) { cancelled = true; EG.engine.stop(); } }
    };
  }

  /* Lichess's own analysis as evaluations of every position. Entry i describes the position after
   * ply i+1; on a judged move its `best` is the move Lichess preferred instead (position i). */
  function fromServer(serverEvals, plies, end) {
    var evals = [{ cp: INITIAL_CP }], best = [];
    for (var i = 0; i < plies; i++) {
      var a = serverEvals[i] || {};
      if (i === plies - 1 && end) evals.push({ over: end });
      else if (a.mate != null) evals.push({ mate: a.mate });
      else if (a.eval != null) evals.push({ cp: a.eval });
      else evals.push(null);
      best[i] = a.best || null;
    }
    return { evals: evals, best: best };
  }

  // True when Lichess's own analysis covers every position (a gap means: use the engine instead).
  function serverComplete(s) { return !!s && s.evals.every(function (e) { return !!e; }); }

  EG.review = {
    DEPTH: DEPTH, LABELS: LABELS, GLYPH: GLYPH, serverComplete: serverComplete,
    winPct: winPct, moveAccuracy: moveAccuracy, gameAccuracy: gameAccuracy, judge: judge,
    asCp: asCp, classify: classify, parsePgn: parsePgn, replay: replay, analyse: analyse, fromServer: fromServer
  };
})(typeof window !== 'undefined' ? window : globalThis);
