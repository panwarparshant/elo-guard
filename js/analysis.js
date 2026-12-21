/* Elo Guard — form and tilt analysis from a player's recent rated games.
 * Input: games normalised by api.js ({end, score, before, diff, after, opp, ...}).
 * Output: today's and the current session's numbers, streaks, personal patterns
 * (how this player scores after losses, deep into sessions, by time of day) and flags. */
(function (root) {
  'use strict';
  var EG = (root.EG = root.EG || {});
  var MIN = 60000, HOUR = 3600000, DAY = 86400000;

  // Minutes between the end of one game and the end of the next that still count as one sitting.
  var GAP = { bullet: 25, blitz: 35, rapid: 55, classical: 95 };
  // A sitting this long starts to cost most players.
  var LONG = { bullet: 30, blitz: 14, rapid: 6, classical: 3 };
  // Typical game length, to estimate when a session started if only end times are known (Chess.com).
  var GAME_MIN = { bullet: 2, blitz: 7, rapid: 20, classical: 60 };
  var POS_BUCKETS = {
    bullet: [[1, 5, 'Games 1–5'], [6, 15, 'Games 6–15'], [16, 30, 'Games 16–30'], [31, 999, 'Game 31+']],
    blitz: [[1, 3, 'Games 1–3'], [4, 7, 'Games 4–7'], [8, 12, 'Games 8–12'], [13, 999, 'Game 13+']],
    rapid: [[1, 2, 'Games 1–2'], [3, 4, 'Games 3–4'], [5, 999, 'Game 5+']],
    classical: [[1, 1, 'Game 1'], [2, 2, 'Game 2'], [3, 999, 'Game 3+']]
  };
  var HOURS = [[6, 12, 'Morning'], [12, 18, 'Afternoon'], [18, 23, 'Evening'], [23, 30, 'Late night']];

  EG.defaultRules = function (tc) {
    return {
      stopLoss: { bullet: 50, blitz: 35, rapid: 25, classical: 20 }[tc] || 30,
      maxLosses: 3,
      maxMinutes: { bullet: 90, blitz: 120, rapid: 180, classical: 360 }[tc] || 120
    };
  };

  function expected(me, opp) { return 1 / (1 + Math.pow(10, (opp - me) / 400)); }
  function startOfDay(t) { var d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function sum(a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s; }
  function median(a) {
    if (!a.length) return null;
    var s = a.slice().sort(function (x, y) { return x - y; }), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  function hourBucket(t) {
    var h = new Date(t).getHours();
    if (h < 6) h += 24;
    for (var i = 0; i < HOURS.length; i++) if (h >= HOURS[i][0] && h < HOURS[i][1]) return HOURS[i][2];
    return 'Late night';
  }
  function wdl(gs) {
    var w = 0, d = 0, l = 0;
    gs.forEach(function (g) { if (g.score === 1) w++; else if (g.score === 0) l++; else d++; });
    return { w: w, d: d, l: l };
  }
  function net(gs) { return sum(gs.map(function (g) { return g.diff || 0; })); }
  // Linear performance rating (average opponent ± 400 × net score).
  function perf(gs) {
    if (!gs.length) return null;
    var r = wdl(gs);
    return Math.round(sum(gs.map(function (g) { return g.opp; })) / gs.length + (400 * (r.w - r.l)) / gs.length);
  }

  /* Score-minus-expectation per bucket, shrunk towards zero so that small samples
   * don't produce confident "weak spots" (k pseudo-games at the overall average). */
  function bucketStats(items, base) {
    var n = items.length;
    var raw = n ? sum(items) / n : 0;
    var k = 20;
    return { n: n, raw: raw - base, shrunk: n ? ((raw - base) * n) / (n + k) : 0 };
  }

  function patterns(gs, tc) {
    if (gs.length < 30) return null;
    var sur = gs.map(function (g) { return g.score - expected(g.before, g.opp); });
    var base = sum(sur) / sur.length;
    var after1 = [], after2 = [], afterWin = [], pos = {}, hrs = {};
    var buckets = POS_BUCKETS[tc] || POS_BUCKETS.blitz;
    gs.forEach(function (g, i) {
      var s = sur[i];
      if (g.pos > 1 && gs[i - 1].score === 0) after1.push(s);
      if (g.pos > 2 && gs[i - 1].score === 0 && gs[i - 2].score === 0) after2.push(s);
      if (g.pos > 1 && gs[i - 1].score === 1) afterWin.push(s);
      buckets.forEach(function (b) { if (g.pos >= b[0] && g.pos <= b[1]) (pos[b[2]] = pos[b[2]] || []).push(s); });
      var hb = hourBucket(g.start || g.end);
      (hrs[hb] = hrs[hb] || []).push(s);
    });
    return {
      n: gs.length,
      base: base,
      afterLoss: bucketStats(after1, base),
      after2Losses: bucketStats(after2, base),
      afterWin: bucketStats(afterWin, base),
      position: buckets.map(function (b) { var st = bucketStats(pos[b[2]] || [], base); st.label = b[2]; st.lo = b[0]; st.hi = b[1]; return st; }),
      hours: HOURS.map(function (h) { var st = bucketStats(hrs[h[2]] || [], base); st.label = h[2]; return st; })
    };
  }

  /* Accuracy over recent games from one source only: the site's own figures (Lichess or Chess.com)
   * or Elo Guard's engine reviews. Different methods give different numbers, so they never mix. */
  function accuracyTrend(gs, now, engineAcc) {
    var site = gs.filter(function (g) { return g.acc != null; }).map(function (g) { return { end: g.end, acc: g.acc }; });
    var own = gs.filter(function (g) { return engineAcc[g.id] != null; }).map(function (g) { return { end: g.end, acc: engineAcc[g.id] }; });
    // One source only (the scales differ), and the baseline comes from it too. Pick the one that
    // scored more of today's games; failing that, the one covering your latest 20 games best
    // (Lichess rarely scores recent games, so old site scores mustn't shut out fresh engine reviews).
    var dayStart = startOfDay(now);
    var siteToday = site.filter(function (x) { return x.end >= dayStart; }).length;
    var ownToday = own.filter(function (x) { return x.end >= dayStart; }).length;
    var latest = gs.slice(-20);
    var siteRecent = latest.filter(function (g) { return g.acc != null; }).length;
    var ownRecent = latest.filter(function (g) { return engineAcc[g.id] != null; }).length;
    var lastSite = site.length ? site[site.length - 1].end : 0, lastOwn = own.length ? own[own.length - 1].end : 0;
    var source = siteToday !== ownToday ? (ownToday > siteToday ? 'engine' : 'site')
      : siteRecent || ownRecent ? (ownRecent > siteRecent || (ownRecent === siteRecent && lastOwn > lastSite) ? 'engine' : 'site')
      : site.length >= own.length ? (site.length ? 'site' : null) : 'engine';
    var list = source === 'site' ? site : source === 'engine' ? own : [];
    var today = list.filter(function (x) { return x.end >= dayStart; });
    var older = list.filter(function (x) { return x.end < dayStart; });
    function avg(a) { return a.length ? sum(a.map(function (x) { return x.acc; })) / a.length : null; }
    return {
      source: list.length ? source : null,
      n: list.length,
      siteCount: site.length,
      engineCount: own.length,
      siteRecent: siteRecent,
      engineRecent: ownRecent,
      latest: list.length ? list[list.length - 1].end : null,
      usual: older.length >= 8 ? median(older.map(function (x) { return x.acc; })) : null,
      olderCount: older.length,
      today: { n: today.length, mean: avg(today) },
      recent: list.slice(-10).map(function (x) { return x.acc; }),
      recentMean: avg(list.slice(-10))
    };
  }

  var WEAK = -0.04;   // shrunk score-vs-expectation that counts as a possible personal weak spot
  var WEAK_N = 25;    // fewer games than this is too noisy to act on

  function analyse(games, tc, opts) {
    opts = opts || {};
    var now = opts.now || Date.now();
    var rules = opts.rules || EG.defaultRules(tc);
    var gap = (GAP[tc] || 40) * MIN;

    var gs = games.slice().sort(function (a, b) { return a.end - b.end; }).map(function (g) { return Object.assign({}, g); });
    var sessionStart = 0;
    gs.forEach(function (g, i) {
      if (i === 0 || g.end - gs[i - 1].end > gap) { sessionStart = i; g.pos = 1; }
      else g.pos = gs[i - 1].pos + 1;
      g.session = sessionStart;
    });

    var n = gs.length, last = n ? gs[n - 1] : null;
    var out = { tc: tc, n: n, games: gs, last: last, rules: rules, flags: [], penalties: 0 };
    out.minutesSince = last ? Math.round((now - last.end) / MIN) : null;
    out.daysSince = last ? (now - last.end) / DAY : null;

    var today = gs.filter(function (g) { return g.end >= startOfDay(now); });
    out.today = Object.assign({ games: today.length, net: net(today) }, wdl(today));

    var active = !!last && now - last.end <= gap;
    var sess = last ? gs.filter(function (g) { return g.session === last.session; }) : [];
    // Session time keeps running for about one game after the last finished game (you may be
    // mid-game, so a time limit can trip then), but a longer break doesn't count as playing.
    var sessStart = sess.length ? sess[0].start || sess[0].end - (GAME_MIN[tc] || 7) * MIN : null;
    var liveEnd = last ? Math.min(now, last.end + (GAME_MIN[tc] || 7) * MIN) : now;
    out.session = Object.assign({
      active: active,
      start: active ? sessStart : null,
      games: active ? sess.length : 0,
      net: active ? net(sess) : 0,
      minutes: active && sessStart ? Math.max(0, Math.round((liveEnd - sessStart) / MIN)) : 0
    }, wdl(active ? sess : []));

    var streak = { kind: null, n: 0 };
    for (var i = n - 1; i >= 0; i--) {
      var k = gs[i].score === 1 ? 'W' : gs[i].score === 0 ? 'L' : 'D';
      if (!streak.kind) streak.kind = k;
      if (k !== streak.kind) break;
      streak.n++;
    }
    out.streak = streak;

    var last20 = gs.slice(-20), last10 = gs.slice(-10);
    out.last20 = Object.assign({ n: last20.length, net: net(last20), perf: perf(last20) }, wdl(last20));
    out.last10 = { n: last10.length, perf: perf(last10) };
    out.trend = gs.slice(-60).map(function (g) { return g.after; });
    var swings = gs.slice(-40).filter(function (g) { return g.diff != null && g.diff !== 0; }).map(function (g) { return Math.abs(g.diff); });
    out.swing = median(swings) || 7;
    out.patterns = patterns(gs, tc);

    /* ---- flags for the current situation ---- */
    var recent = !!last && now - last.end < 3 * HOUR;
    var P = out.patterns;
    function flag(id, level, title, detail, penalty) {
      out.flags.push({ id: id, level: level, title: title, detail: detail || '', penalty: penalty || 0 });
      out.penalties += penalty || 0;
    }
    var tcName = tc.charAt(0).toUpperCase() + tc.slice(1);

    if (!n) {
      var gapDays = opts.lastPlayed ? Math.floor((now - opts.lastPlayed) / DAY) : null;
      if (gapDays != null && gapDays >= 10) {
        out.daysSince = gapDays;
        flag('rust', gapDays >= 45 ? 'warn' : 'info', 'Long break from ' + tc, 'Your last rated ' + tc + ' game was ' + gapDays + ' days ago. Expect rust, and treat your first games as a warm-up.', gapDays >= 45 ? 14 : 8);
      } else {
        flag('nogames', 'info', 'No recent rated ' + tc + ' games', 'Form signals are neutral. Treat your first games as a warm-up.', 6);
      }
    } else {
      if (out.today.games && out.today.net <= -rules.stopLoss) {
        out.stop = 'Stop-loss reached: ' + out.today.net + ' today (your limit is −' + rules.stopLoss + ').';
        flag('stoploss', 'stop', 'Stop-loss reached', 'You are ' + out.today.net + ' in ' + tc + ' today. Your limit is −' + rules.stopLoss + '.', 30);
      } else if (out.today.games && out.today.net <= -Math.round(rules.stopLoss / 2)) {
        flag('down', 'warn', 'Down ' + Math.abs(out.today.net) + ' today', 'Halfway to your stop-loss of −' + rules.stopLoss + '.', 8);
      }
      if (recent && streak.kind === 'L' && streak.n >= rules.maxLosses) {
        out.stop = out.stop || streak.n + ' losses in a row.';
        flag('tilt', 'stop', streak.n + ' losses in a row', 'Classic tilt territory. A break resets more than another game does.', 26);
      } else if (recent && streak.kind === 'L' && streak.n >= 2) {
        var weak2 = P && P.after2Losses.n >= WEAK_N && P.after2Losses.shrunk <= WEAK;
        var left = rules.maxLosses - streak.n;
        flag('tilt2', 'warn', streak.n + ' losses in a row', weak2
          ? 'After two straight losses you score ' + pct(P.after2Losses.raw) + ' vs expectation (' + P.after2Losses.n + ' games).'
          : (left === 1 ? 'One more' : left + ' more') + ' and you hit your limit of ' + rules.maxLosses + '.', (weak2 ? 16 : 10) + 4 * (streak.n - 2));
      } else if (recent && streak.kind === 'L' && streak.n === 1 && P && P.afterLoss.n >= WEAK_N && P.afterLoss.shrunk <= WEAK) {
        flag('afterloss', 'warn', 'Just lost a game', 'Right after a loss you score ' + pct(P.afterLoss.raw) + ' vs expectation (' + P.afterLoss.n + ' games).', 7);
      }
      var limit = rules.maxMinutes || 120;
      if (active && out.session.minutes >= limit) {
        out.stop = out.stop || 'Session time limit: ' + duration(out.session.minutes) + ' (your limit is ' + duration(limit) + ').';
        flag('timelimit', 'stop', 'Session time limit reached', 'You have been playing ' + tc + ' for ' + duration(out.session.minutes) + '. Your limit is ' + duration(limit) + '.', 20);
      } else if (active && (out.session.games >= (LONG[tc] || 12) || out.session.minutes >= limit * 0.8)) {
        flag('long', 'warn', 'Long session', out.session.games + ' games in ' + duration(out.session.minutes) + ' (your limit is ' + duration(limit) + '). Fatigue builds quietly.', 14);
      }
      if (P && active) {
        var nextPos = out.session.games + 1;
        P.position.forEach(function (b) {
          if (nextPos >= b.lo && nextPos <= b.hi && b.n >= WEAK_N && b.shrunk <= WEAK) {
            flag('pos', 'warn', b.label + ' of a session', 'You score ' + pct(b.raw) + ' vs expectation this deep into a session (' + b.n + ' games).', 7);
          }
        });
      }
      if (P) {
        var hb = hourBucket(now);
        P.hours.forEach(function (b) {
          if (b.label === hb && b.n >= WEAK_N && b.shrunk <= WEAK) {
            flag('hour', 'warn', b.label + ' may be a weak time for you', 'You score ' + pct(b.raw) + ' vs expectation in the ' + b.label.toLowerCase() + ' (' + b.n + ' games).', 7);
          }
        });
      }
      if (out.daysSince >= 45) flag('rust', 'warn', 'Long break from ' + tc, 'Last rated ' + tc + ' game was ' + Math.floor(out.daysSince) + ' days ago. Expect rust.', 14);
      else if (out.daysSince >= 10) flag('rust', 'info', 'A bit rusty', 'Last rated ' + tc + ' game was ' + Math.floor(out.daysSince) + ' days ago.', 8);
      if (out.last20.n >= 15 && out.last20.net <= -60) flag('slump', 'warn', 'Recent slump', 'Down ' + Math.abs(out.last20.net) + ' over your last ' + out.last20.n + ' ' + tcName.toLowerCase() + ' games.', 10);
      // Accuracy: compared only within one source, and only today's games can count against you.
      var T = out.accuracy = accuracyTrend(gs, now, opts.engineAcc || {});
      if (T.source && T.today.n >= 3 && T.usual != null) {
        var label = T.source === 'site' ? (opts.platform === 'chesscom' ? 'Chess.com' : 'Lichess') + ' accuracy' : 'Elo Guard engine accuracy';
        var gap = T.today.mean - T.usual;
        if (gap <= -6) flag('accuracy', 'warn', 'Accuracy down today', Math.round(T.today.mean) + '% over ' + T.today.n + ' games today vs your usual ' + Math.round(T.usual) + '% (' + label + ').', gap <= -10 ? 8 : 5);
        else if (gap >= 4) flag('accurate', 'good', 'Accurate today', Math.round(T.today.mean) + '% over ' + T.today.n + ' games vs your usual ' + Math.round(T.usual) + '% (' + label + ').', -3);
      }
      var cur = opts.rating || (last ? last.after : null);
      if (cur && out.last10.n >= 8 && out.last10.perf >= cur + 80) flag('hot', 'good', 'In form', 'Performance ' + out.last10.perf + ' over your last ' + out.last10.n + ' games.', -8);
      if (out.today.games >= 2 && out.today.net > 0 && !out.stop) flag('up', 'good', 'Up +' + out.today.net + ' today', 'Nice. Protect it: decide now how many more games you will play.', -4);
    }
    out.formScore = Math.max(5, Math.min(95, 70 - out.penalties));
    return out;
  }

  function pct(x) { var v = Math.round(x * 100); return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + '%'; }
  function duration(m) { return m >= 60 ? Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '') : m + ' min'; }

  // What happened between a check and `until` (3 hours later, or the next check if sooner).
  function outcomeAfter(games, ts, until) {
    var gs = games.filter(function (g) { return g.end > ts && g.end <= until; });
    if (!gs.length) return { games: 0 };
    return {
      games: gs.length,
      score: sum(gs.map(function (g) { return g.score; })),
      expected: sum(gs.map(function (g) { return expected(g.before, g.opp); })),
      net: net(gs)
    };
  }

  /* Add newly fetched games to a list (keeps older games for patterns). Chess.com ratings are
   * post-game, so a game whose change was unknown takes it from the game before it. */
  function merge(list, fresh, platform) {
    var byId = {};
    list.forEach(function (x) { byId[x.id] = x; });
    fresh.forEach(function (x) { if (!byId[x.id] || x.diff != null) byId[x.id] = x; });
    var out = Object.keys(byId).map(function (k) { return byId[k]; }).sort(function (a, b) { return a.end - b.end; });
    if (platform === 'chesscom') {
      for (var i = 1; i < out.length; i++) {
        if (out[i].diff == null) out[i] = Object.assign({}, out[i], { before: out[i - 1].after, diff: out[i].after - out[i - 1].after });
      }
    }
    return out;
  }

  EG.analysis = { analyse: analyse, expected: expected, outcomeAfter: outcomeAfter, merge: merge, pct: pct, duration: duration, median: median, startOfDay: startOfDay };
})(typeof window !== 'undefined' ? window : globalThis);
