/* Elo Guard — readiness model.
 * Every part is scored 0–100 where about 65 means "a normal day for you".
 * The weights depend on the time control you are about to play. */
(function (root) {
  'use strict';
  var EG = (root.EG = root.EG || {});

  function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }
  function log2(x) { return Math.log(x) / Math.LN2; }

  /* Rough translation of a game rating into a Lichess puzzle rating.
   * Not an established equivalence: it only picks a starting difficulty.
   * After two checks your own results replace it. */
  function puzzleTarget(platform, tc, rating) {
    var e;
    if (platform === 'lichess') e = rating + ({ bullet: 60, blitz: 0, rapid: -80, classical: -150 }[tc] || 0);
    else if (tc === 'bullet') e = 0.78 * rating + 520;
    else if (tc === 'rapid') e = 0.72 * rating + 580;
    else e = 0.8 * rating + 480;
    return clamp(Math.round((0.85 * e + 520) / 10) * 10, 600, 2950);
  }

  var TC_TIME = { bullet: 0.6, blitz: 1, rapid: 1.4, classical: 1.8 };
  // Target solve time in seconds: longer lines and harder puzzles get more time.
  function par(p, mu, tc) {
    var k = Math.ceil(p.solution.length / 2);
    return clamp((7 + 8 * k) * Math.pow(2, (p.rating - mu) / 400) * (TC_TIME[tc] || 1), 6, 150);
  }
  function cap(parSeconds) { return clamp(Math.round(parSeconds * 3), 25, 240); }

  // Full credit within par, sliding to half credit at the time cap.
  function credit(r) {
    if (!r.solved) return 0;
    if (r.time <= r.par) return 1;
    return Math.max(0.5, 1 - (0.5 * (r.time - r.par)) / Math.max(1, r.cap - r.par));
  }

  /* Today's tactical rating: the most likely rating given the credited results,
   * with a normal prior (sd 220) around what we expected. */
  function estimate(results, mu, sd) {
    sd = sd || 220;
    var best = mu, bestLL = -Infinity;
    for (var R = mu - 900; R <= mu + 900; R += 2) {
      var ll = -((R - mu) * (R - mu)) / (2 * sd * sd);
      for (var i = 0; i < results.length; i++) {
        var E = 1 / (1 + Math.pow(10, (results[i].rating - R) / 400));
        E = clamp(E, 1e-6, 1 - 1e-6);
        ll += results[i].credit * Math.log(E) + (1 - results[i].credit) * Math.log(1 - E);
      }
      if (ll > bestLL) { bestLL = ll; best = R; }
    }
    return best;
  }

  function geomean(xs) {
    if (!xs.length) return null;
    var s = 0;
    xs.forEach(function (x) { s += Math.log(Math.max(0.05, x)); });
    return Math.exp(s / xs.length);
  }

  function tacticsPart(results, mu, ref, tc) {
    results.forEach(function (r) { r.credit = credit(r); });
    var rHat = estimate(results, mu);
    var solved = results.filter(function (r) { return r.solved; });
    var speed = geomean(solved.map(function (r) { return r.time / r.par; }));
    return {
      rHat: rHat,
      ref: ref,
      delta: rHat - ref,
      solved: solved.length,
      total: results.length,
      speed: speed,
      score: clamp(65 + (rHat - ref) / 4.5, 0, 100)
    };
  }
  function speedPart(speed, refSpeed) {
    if (speed == null) return 15;
    return clamp(65 - 35 * log2(speed / (refSpeed || 1)), 0, 100);
  }

  var REFLEX_NORM = 650; // ms, typical median for this drill before a personal baseline exists
  function reflexPart(rx, base) {
    var ref = base && base.reflexN >= 2 ? base.reflex : REFLEX_NORM;
    if (!rx || rx.median == null) return { score: 20, ref: ref };
    return {
      ref: ref,
      score: clamp(65 - (rx.median / ref - 1) * 130 - rx.falseAlarms * 9 - rx.lapses * 8, 0, 100)
    };
  }

  var CHECKIN = {
    sleep: { poor: -22, ok: 0, good: 8 },
    energy: { low: -16, ok: 0, high: 5 },
    mood: { tilted: -26, neutral: 0, calm: 7 },
    focus: { distracted: -12, focused: 0 }
  };
  function checkinPart(c) {
    if (!c) return null;
    var s = 68, any = false;
    Object.keys(CHECKIN).forEach(function (k) { if (c[k] != null) { any = true; s += CHECKIN[k][c[k]] || 0; } });
    return any ? clamp(s, 0, 100) : null;
  }

  var WEIGHTS = {
    bullet: { tactics: 0.25, speed: 0.15, reflex: 0.2, form: 0.28, checkin: 0.12 },
    blitz: { tactics: 0.32, speed: 0.1, reflex: 0.12, form: 0.3, checkin: 0.16 },
    rapid: { tactics: 0.38, speed: 0.06, reflex: 0.06, form: 0.32, checkin: 0.18 },
    classical: { tactics: 0.42, speed: 0.03, reflex: 0.03, form: 0.32, checkin: 0.2 }
  };

  var VERDICTS = [
    { min: 60, key: 'go', label: 'Cleared to play rated', short: 'Play rated' },
    { min: 50, key: 'warm', label: 'Warm up first', short: 'Warm up' },
    { min: 38, key: 'casual', label: 'Play casual today', short: 'Casual only' },
    { min: -1, key: 'rest', label: 'Rest. Protect your rating', short: 'Rest' }
  ];
  function verdict(score) {
    for (var i = 0; i < VERDICTS.length; i++) if (score >= VERDICTS[i].min) return VERDICTS[i];
    return VERDICTS[VERDICTS.length - 1];
  }

  function combine(parts, tc, opts) {
    opts = opts || {};
    var w = Object.assign({}, WEIGHTS[tc] || WEIGHTS.blitz);
    if (opts.reflexUncalibrated) w.reflex *= 0.5;
    // Until two checks exist, puzzle scores rest on the rough rating-to-puzzle estimate: count them half.
    if (opts.puzzlesUncalibrated) { w.tactics *= 0.5; w.speed *= 0.5; }
    var total = 0, wsum = 0, used = {};
    Object.keys(w).forEach(function (k) {
      if (parts[k] == null) return;
      total += parts[k] * w[k];
      wsum += w[k];
    });
    Object.keys(w).forEach(function (k) { if (parts[k] != null) used[k] = w[k] / wsum; });
    var score = wsum ? total / wsum : 50;
    var capped = false;
    if (opts.cap != null && score > opts.cap) { score = opts.cap; capped = true; }
    score = Math.round(score);
    return { score: score, weights: used, capped: capped, verdict: verdict(score) };
  }

  // Rough form estimate in rating points (a heuristic, shown as such).
  function eloShift(score) { return clamp(Math.round((score - 65) * 2.5), -150, 75); }
  function expectedVsEqual(shift) { return 1 / (1 + Math.pow(10, -shift / 400)); }

  // Baseline from a player's earlier full checks in the same time control (needs two):
  // target times differ by time control, so a bullet check isn't judged against rapid ones.
  // Quick checks (2 easy puzzles) and instant verdicts are too thin to set a baseline.
  function isFull(h) { return !h.kind || h.kind === 'full'; }
  function baseline(history, accountKey, tc, beforeTs) {
    var past = history.filter(function (h) {
      return h.account === accountKey && h.tactics && isFull(h) && (!tc || h.tc === tc) && (!beforeTs || h.ts < beforeTs);
    }).slice(-8);
    if (past.length < 2) return null;
    var rx = past.filter(function (h) { return h.reflex && h.reflex.median; }).map(function (h) { return h.reflex.median; }).sort(function (a, b) { return a - b; });
    var sp = past.filter(function (h) { return h.tactics.speed; }).map(function (h) { return h.tactics.speed; });
    return {
      n: past.length,
      tactics: Math.round(past.reduce(function (s, h) { return s + h.tactics.rHat; }, 0) / past.length),
      speed: geomean(sp) || 1,
      reflex: rx.length ? rx[rx.length >> 1] : null,
      reflexN: rx.length
    };
  }

  EG.scoring = {
    puzzleTarget: puzzleTarget, par: par, cap: cap, credit: credit, estimate: estimate,
    tacticsPart: tacticsPart, speedPart: speedPart, reflexPart: reflexPart, checkinPart: checkinPart,
    combine: combine, verdict: verdict, VERDICTS: VERDICTS, WEIGHTS: WEIGHTS,
    eloShift: eloShift, expectedVsEqual: expectedVsEqual, baseline: baseline, isFull: isFull, REFLEX_NORM: REFLEX_NORM
  };
})(typeof window !== 'undefined' ? window : globalThis);
