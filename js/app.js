/* Elo Guard — app: views, the check flow and all rendering. */
(function (root) {
  'use strict';
  var EG = root.EG, A = EG.analysis, S = EG.scoring, api = EG.api, store = EG.store, D = EG.drills;
  var $ = function (id) { return document.getElementById(id); };
  var TCS = ['bullet', 'blitz', 'rapid', 'classical'];
  var TCN = { bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rapid', classical: 'Classical' };
  var PN = { lichess: 'Lichess', chesscom: 'Chess.com' };
  var HOUR = 3600000, DAY = 86400000;
  var STOP_CAP = 37;

  var state = { view: 'home', account: null, tc: null, games: {}, check: null, result: null, prefetch: null };
  var board, heroBoard;
  var mode = null;   // 'reflex' | 'puzzle' | null
  var pz = null;     // current puzzle state
  var rx = null;     // current reflex drill

  /* ---------------- helpers ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function signed(n) { n = Math.round(n); return n > 0 ? '+' + n : n < 0 ? '−' + Math.abs(n) : '±0'; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many || one + 's'); }
  function ago(t) {
    if (!t) return '';
    var m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return m + ' min ago';
    var h = Math.round(m / 60);
    if (h < 24) return h + ' h ago';
    var d = Math.round(h / 24);
    if (d < 60) return plural(d, 'day') + ' ago';
    return new Date(t).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  }
  function when(t) {
    return new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  function secs(s) { return s < 60 ? s.toFixed(1) + ' s' : Math.floor(s / 60) + ':' + ('0' + Math.floor(s % 60)).slice(-2); }
  function key(acc) { return acc.platform + ':' + acc.id; }
  function level(v) { return v >= 60 ? 'go' : v >= 50 ? 'warm' : v >= 38 ? 'casual' : 'rest'; }
  function uniq(a) { return a.filter(function (x, i) { return a.indexOf(x) === i; }); }
  function chessReady() { return typeof root.Chess === 'function'; }
  function focusTop(el) { if (el) { el.setAttribute('tabindex', '-1'); el.focus({ preventScroll: true }); } }

  /* ---------------- dial ---------------- */
  var ZONES = [[0, 38, 'rest'], [38, 50, 'casual'], [50, 60, 'warm'], [60, 100, 'go']];
  function pt(v, r) { var a = Math.PI * (1 - v / 100); return [60 + r * Math.cos(a), 62 - r * Math.sin(a)]; }
  function arc(v1, v2, r) {
    var a = pt(v1, r), b = pt(v2, r);
    return 'M' + a[0].toFixed(2) + ' ' + a[1].toFixed(2) + 'A' + r + ' ' + r + ' 0 0 1 ' + b[0].toFixed(2) + ' ' + b[1].toFixed(2);
  }
  function dial(el, score, mono) {
    var r = 48, html = '<svg viewBox="0 0 120 72" role="img" aria-label="Readiness ' + score + ' out of 100">';
    if (mono) {
      html += '<path d="' + arc(0, 100, r) + '" fill="none" stroke="currentColor" stroke-opacity=".25" stroke-width="11" stroke-linecap="round"/>';
      if (score > 0) html += '<path d="' + arc(0, Math.max(1, score), r) + '" fill="none" stroke="currentColor" stroke-width="11" stroke-linecap="round"/>';
    } else {
      ZONES.forEach(function (z) {
        html += '<path d="' + arc(z[0] + 0.6, z[1] - 0.6, r) + '" fill="none" stroke="var(--' + z[2] + ')" stroke-width="11"/>';
      });
    }
    html += '<g class="needle" style="transform:rotate(-90deg)"><circle cx="60" cy="' + (62 - r) + '" r="7.5" fill="' + (mono ? 'currentColor' : '#fff') + '" stroke="' + (mono ? 'rgba(0,0,0,.25)' : '#1d1814') + '" stroke-width="2.5"/></g>';
    html += '<text x="60" y="60" text-anchor="middle" font-size="31">' + score + '</text></svg>';
    el.innerHTML = html;
    var g = el.querySelector('.needle');
    requestAnimationFrame(function () { requestAnimationFrame(function () { g.style.transform = 'rotate(' + ((score / 100) * 180 - 90) + 'deg)'; }); });
  }

  /* ---------------- views & routing ---------------- */
  var VIEWS = ['home', 'profile', 'test', 'result', 'guard', 'review', 'games', 'drills', 'history', 'how'];
  var ticker = null;
  function show(v) {
    VIEWS.forEach(function (x) { $('v-' + x).hidden = x !== v; });
    var nav = v === 'test' && state.drill ? 'drills' : v === 'games' || v === 'drills' || v === 'history' || v === 'how' || v === 'guard' ? v : v === 'review' && state.rv && state.rv.from === 'games' ? 'games' : 'check';
    document.querySelectorAll('[data-nav]').forEach(function (a) {
      if (a.dataset.nav === nav) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    if (v === 'guard') $('g-pill').setAttribute('aria-current', 'page'); else $('g-pill').removeAttribute('aria-current');
    // The guard page shows a live "next check in…" countdown.
    if (v === 'guard' && !ticker) ticker = setInterval(renderGuardMeta, 1000);
    if (v !== 'guard' && ticker) { clearInterval(ticker); ticker = null; }
  }
  function go(view) {
    state.view = view;
    if (location.hash && location.hash !== '#check') history.replaceState(null, '', '#check');
    show(view);
    root.scrollTo(0, 0);
  }
  function route() {
    var h = location.hash.slice(1);
    if (h !== 'review') pauseReview(); // the engine stops when you leave a review; it resumes when you return
    if (h === 'games' || h === 'drills' || h === 'history' || h === 'how' || h === 'guard' || h === 'review') {
      if (state.view === 'test') abortCheck();
      if (h === 'games') openGames(); else if (h === 'drills') renderDrills(); else if (h === 'history') renderHistory(); else if (h === 'how') renderHow(); else if (h === 'guard') renderGuard(); else renderReview();
      show(h);
      if (h === 'history' && trendChart) trendChart.draw(); // charts need the page visible to measure their width
      root.scrollTo(0, h === 'games' ? gamesScroll : 0); // back from a review: where you left the list
      if (h === 'games') gamesScroll = 0;
      return;
    }
    if (state.view === 'profile' && state.account) { renderStart(); renderForm(); prefetchPuzzles(); }
    if (state.view === 'home') renderResume();
    show(state.view);
    if (state.scrollTo) { var t = $(state.scrollTo); state.scrollTo = null; if (t) t.scrollIntoView({ block: 'start' }); }
  }

  /* ---------------- home ---------------- */
  function renderRecent() {
    var list = (store.prefs().recent || []).slice(0, 4), el = $('recent');
    if (!list.length) { el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = '<span>Recent:</span>' + list.map(function (r, i) {
      return '<button type="button" class="chip" data-i="' + i + '">' + esc(r.username) + ' <small>' + PN[r.platform] + '</small></button>';
    }).join('');
    el.onclick = function (e) {
      var b = e.target.closest('.chip');
      if (!b) return;
      var r = list[+b.dataset.i];
      setPlatform(r.platform);
      $('username').value = r.username;
      connect(r.platform, r.username);
    };
  }
  function setPlatform(p) { $(p === 'chesscom' ? 'pf-chesscom' : 'pf-lichess').checked = true; }
  function platform() { return $('pf-chesscom').checked ? 'chesscom' : 'lichess'; }
  function connectError(msg) {
    var el = $('connect-err');
    el.textContent = msg || '';
    el.hidden = !msg;
  }
  function errorText(err, plat, user) {
    var name = PN[plat];
    if (!err) return 'Something went wrong.';
    if (err.kind === 'notfound') return 'No ' + name + ' account called “' + user + '”. Check the spelling and the platform.';
    if (err.kind === 'closed') return 'That ' + name + ' account is closed.';
    if (err.kind === 'ratelimit') return name + ' is rate-limiting requests right now. Wait a minute and try again.';
    if (err.kind === 'timeout') return name + ' took too long to answer. Try again in a moment.';
    if (err.kind === 'network') return 'Couldn’t reach ' + name + '. Check your connection and try again.';
    if (err.kind === 'norated') return err.message;
    if (err.kind === 'internal') return 'Something went wrong reading your ' + name + ' games.';
    return name + ' returned an error (' + (err.status || err.message) + '). Try again shortly.';
  }

  function connect(plat, username) {
    username = String(username || '').trim().replace(/^@/, '');
    if (!/^[A-Za-z0-9_-]{2,30}$/.test(username)) {
      connectError('Enter a ' + PN[plat] + ' username (letters, numbers, “-” and “_”).');
      $('username').focus();
      return Promise.resolve();
    }
    connectError('');
    var btn = $('go');
    btn.disabled = true;
    btn.textContent = 'Fetching…';
    return api.account(plat, username).then(function (acc) {
      if (!Object.keys(acc.ratings).length) {
        var e = new Error('“' + acc.username + '” has no rated bullet, blitz, rapid or classical games on ' + PN[plat] + ' yet.');
        e.kind = 'norated';
        throw e;
      }
      state.account = acc;
      state.games = {};
      state.result = null;
      state.prefetch = null;
      feedPick = null; // the Games tab follows the player you open
      store.remember(plat, acc.username);
      var saved = (store.prefs().tcs || {})[key(acc)];
      state.tc = acc.ratings[saved] ? saved : defaultTc(acc);
      renderProfile();
      go('profile');
      focusTop($('p-name'));
      loadGames(state.tc);
      prefetchPuzzles();
    }).catch(function (err) {
      connectError(errorText(err, plat, username));
    }).then(function () {
      btn.disabled = false;
      btn.textContent = 'Check my form';
      renderRecent();
    });
  }
  function defaultTc(acc) {
    var best = null, bestV = -1;
    TCS.forEach(function (tc) {
      var r = acc.ratings[tc];
      if (!r) return;
      var v = acc.platform === 'chesscom' ? r.asOf || 0 : r.games;
      if (v > bestV) { bestV = v; best = tc; }
    });
    return best;
  }

  /* ---------------- games & analysis ---------------- */
  function gameList(tc) {
    var g = state.games[tc];
    if (!g) return [];
    var seen = {};
    return g.list.filter(function (x) { if (seen[x.id]) return false; seen[x.id] = 1; return true; });
  }
  function analysisFor(tc) {
    var acc = state.account, g = state.games[tc];
    if (!acc || !g || (!g.done && !g.list.length)) return null;
    var r = acc.ratings[tc] || {}, list = gameList(tc);
    return A.analyse(list, tc, { rating: r.rating, lastPlayed: r.asOf, rules: store.rules(key(acc), tc), platform: acc.platform, engineAcc: engineAccMap(acc, list) });
  }
  // Your accuracy from Elo Guard's own engine reviews (Lichess's own analysis counts as the site's figure).
  function engineAccMap(acc, list) {
    var all = store.reviews(), out = {};
    list.forEach(function (g) {
      var r = all[acc.platform + ':' + g.id];
      if (r && r.engine !== 'lichess' && r.acc) {
        var v = r.acc[g.color === 'white' ? 'w' : 'b'];
        if (v != null) out[g.id] = v;
      }
    });
    return out;
  }

  function loadGames(tc, force) {
    var acc = state.account;
    if (!acc || !acc.ratings[tc]) return;
    var g = state.games[tc];
    if (g && !force && (g.loading || g.done)) { renderForm(); return; }
    g = state.games[tc] = { list: [], loading: true, done: false, deep: false, error: null };
    renderForm();
    var pending = null;
    function soon() {
      if (pending) return;
      pending = setTimeout(function () { pending = null; if (state.tc === tc && state.games[tc] === g) renderForm(); }, 300);
    }
    function push(n) { if (state.games[tc] === g) { g.list.push(n); soon(); } }
    var first;
    if (acc.platform === 'lichess') {
      first = api.games('lichess', acc.username, tc, { max: 40, onGame: push }).then(function (list) {
        g.loading = false;
        g.done = true;
        afterGames(tc, g);
        return list;
      });
      // Older games, for personal patterns, keep streaming in the background.
      first.then(function (list) {
        if (list.length < 40 || state.games[tc] !== g) return;
        var oldest = Math.min.apply(null, list.map(function (x) { return x.start || x.end; }));
        g.deep = true;
        renderForm();
        api.games('lichess', acc.username, tc, { max: 160, until: oldest - 1, onGame: push }).then(function () {
          g.deep = false;
          afterGames(tc, g);
        }, function () { g.deep = false; afterGames(tc, g); });
      }, function () {});
    } else {
      first = api.games('chesscom', acc.username, tc, { want: 150, maxMonths: 3 }).then(function (list) {
        g.list = list;
        g.loading = false;
        g.done = true;
        afterGames(tc, g);
      });
    }
    first.catch(function (err) {
      g.loading = false;
      g.deep = false;
      g.error = err;
      if (state.tc === tc && state.games[tc] === g) renderForm();
    });
    g.ready = first.then(function () {}, function () {});
  }

  // Add newly finished games to what we already have (keeps the older games for patterns).
  function mergeGames(g, fresh, platform) { g.list = A.merge(g.list, fresh, platform); }

  // Right before a check: live rating again and any games finished since the page loaded,
  // so streaks and stop rules reflect the last few minutes.
  function refreshForCheck(tc) {
    var acc = state.account;
    var latest = api.account(acc.platform, acc.username).then(function (fresh) {
      if (state.account === acc) state.account = fresh;
    }, function () {});
    return latest.then(function () {
      var cur = state.account, g = state.games[tc];
      if (!g || g.error) { loadGames(tc, true); return state.games[tc].ready; }
      if (!g.done) return g.ready;
      var req = cur.platform === 'lichess'
        ? api.games('lichess', cur.username, tc, { max: 30 })
        : api.games('chesscom', cur.username, tc, { want: 1, maxMonths: 1 });
      return req.then(function (fresh) {
        if (state.games[tc] !== g) return;
        mergeGames(g, fresh, cur.platform);
        g.refreshedAt = Date.now();
        afterGames(tc, g);
      });
    }).catch(function () {});
  }
  function afterGames(tc, g) {
    if (state.games[tc] !== g) return;
    updateOutcomes(tc);
    if (state.tc === tc) { renderForm(); renderStart(); }
  }

  // Record what happened after earlier checks for this player and time control. Each check owns
  // the games up to three hours later or until the next check, so no game is counted twice.
  function updateOutcomes(tc) {
    var acc = state.account, list = gameList(tc), now = Date.now();
    if (!acc || !list.length) return;
    var oldest = Math.min.apply(null, list.map(function (g) { return g.end; }));
    var mine = store.history().filter(function (h) { return h.account === key(acc) && h.tc === tc; })
      .sort(function (a, b) { return a.ts - b.ts; });
    mine.forEach(function (h, i) {
      if (h.outcome && h.outcome.final) return;
      if (h.ts < oldest && list.length >= 30) return; // our window no longer reaches back that far
      var until = Math.min(h.ts + 3 * HOUR, mine[i + 1] ? mine[i + 1].ts : Infinity);
      var o = A.outcomeAfter(list, h.ts, until);
      o.final = now > until + 15 * 60000;
      o.checkedAt = now;
      // Nothing new since the last look: don't rewrite it (that would also re-upload it when signed in).
      var p = h.outcome;
      if (p && p.final === o.final && p.games === o.games && p.net === o.net && p.score === o.score && p.expected === o.expected) return;
      store.updateCheck(h.id, { outcome: o });
    });
  }

  /* ---------------- player page ---------------- */
  function renderProfile() {
    var acc = state.account;
    $('p-name').innerHTML = (acc.title ? '<span class="title-badge">' + esc(acc.title) + '</span>' : '') + esc(acc.username);
    var meta = [PN[acc.platform]];
    if (acc.seenAt) meta.push((acc.platform === 'lichess' ? 'seen ' : 'online ') + ago(acc.seenAt));
    meta.push('ratings fetched ' + new Date(acc.fetchedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }));
    $('p-meta').innerHTML = esc(meta.join(' · ')) + ' · <a href="' + esc(acc.url) + '" target="_blank" rel="noopener" style="color:inherit">profile</a>';
    var av = $('p-avatar');
    if (acc.avatar) { av.src = acc.avatar; av.hidden = false; } else { av.hidden = true; av.removeAttribute('src'); }
    if (acc.flagged) $('p-meta').innerHTML += ' · <b>account flagged or closed</b>';

    $('p-tcs').innerHTML = TCS.filter(function (tc) { return acc.ratings[tc]; }).map(function (tc) {
      var r = acc.ratings[tc], bits = [plural(r.games, 'game')];
      if (r.prov) bits.push('provisional');
      var trend = '';
      if (acc.platform === 'lichess' && r.prog) trend = ' · <span class="' + (r.prog > 0 ? 'up' : 'down') + '">' + signed(r.prog) + ' recently</span>';
      if (r.asOf && Date.now() - r.asOf > 30 * DAY) bits.push('last played ' + new Date(r.asOf).toLocaleDateString(undefined, { month: 'short', year: 'numeric' }));
      return '<label class="tc' + (tc === state.tc ? ' on' : '') + '"><input type="radio" name="tc" value="' + tc + '"' + (tc === state.tc ? ' checked' : '') + '>' +
        '<span class="tn">' + TCN[tc] + '</span><span class="tr">' + esc(r.rating) + '</span>' +
        '<span class="tm">' + esc(bits.join(' · ')) + trend + '</span></label>';
    }).join('');
    renderForm();
    renderStart();
  }

  function sparkline(vals) {
    vals = vals.filter(function (v) { return typeof v === 'number' && isFinite(v); });
    if (vals.length < 2) return '';
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), span = Math.max(10, hi - lo);
    var W = 300, H = 80, n = vals.length;
    var pts = vals.map(function (v, i) { return [(i / (n - 1)) * W, H - 6 - ((v - lo) / span) * (H - 12)]; });
    var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join('');
    return '<svg class="spark" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true">' +
      '<path class="ar2" d="' + d + 'L' + W + ' ' + H + 'L0 ' + H + 'Z"/><path class="ln" d="' + d + '"/></svg>';
  }

  function renderForm() {
    var el = $('p-form'), acc = state.account, tc = state.tc;
    if (!acc || !tc) return;
    var g = state.games[tc];
    var head = '<h2>' + TCN[tc] + ' form</h2>';
    if (!g || (g.loading && !g.list.length)) {
      el.innerHTML = head + '<p class="loading"><span class="spin"></span>Reading your recent rated ' + tc + ' games…</p>';
      renderPatterns(null, g);
      renderGames(null, g);
      renderInstant();
      return;
    }
    if (g.error && !g.list.length) {
      el.innerHTML = head + '<p class="err">' + esc(errorText(g.error, acc.platform, acc.username)) + '</p><button type="button" class="btn ghost" id="p-retry">Try again</button>';
      $('p-retry').onclick = function () { loadGames(tc, true); };
      renderPatterns(null, g);
      renderGames(null, g);
      renderInstant();
      return;
    }
    var an = analysisFor(tc);
    var t = an.today, s = an.session, st = an.streak;
    var stats = [
      ['Today', t.games ? '<span class="' + (t.net > 0 ? 'pos' : t.net < 0 ? 'neg' : '') + '">' + signed(t.net) + '</span>' : '—',
        t.games ? plural(t.games, 'game') + ' · ' + t.w + 'W ' + t.d + 'D ' + t.l + 'L' : 'No games yet today'],
      ['This session', s.active ? plural(s.games, 'game') : '—',
        s.active ? A.duration(Math.max(1, s.minutes)) + ' · ' + signed(s.net) : an.last ? 'Not playing now. Last game ' + ago(an.last.end) : 'No recent games'],
      ['Streak', st.kind ? plural(st.n, { W: 'win', L: 'loss', D: 'draw' }[st.kind], { W: 'wins', L: 'losses', D: 'draws' }[st.kind]) : '—',
        st.kind ? (st.n > 1 ? 'in a row' : 'most recent game') : ''],
      ['Last ' + (an.last20.n || 20), an.last20.perf || '—', an.last20.n ? 'performance · ' + signed(an.last20.net) : '']
    ];
    var html = head + '<div class="stats">' + stats.map(function (x) {
      return '<div class="stat"><span>' + x[0] + '</span><b>' + x[1] + '</b><small>' + esc(x[2]) + '</small></div>';
    }).join('') + '</div>';

    var recent = an.games.slice(-20);
    if (recent.length) {
      var cells = recent.map(function (x) {
        var c = x.score === 1 ? 'w' : x.score === 0 ? 'l' : 'd';
        var label = { w: 'Win', l: 'Loss', d: 'Draw' }[c] + ' vs ' + x.oppName + ' (' + x.opp + ')' + (x.diff != null ? ', ' + signed(x.diff) : '') + ', ' + when(x.end);
        return '<a class="' + c + '" href="' + esc(x.url) + '" target="_blank" rel="noopener" title="' + esc(label) + '" aria-label="' + esc(label) + '"></a>';
      });
      for (var i = cells.length; i < 20; i++) cells.unshift('<i></i>');
      html += '<div class="strip-wrap"><div class="strip-h"><span>Last ' + recent.length + ' results, oldest first</span><span>' +
        (an.trend.length > 1 ? 'Rating ' + an.trend[0] + ' → ' + an.trend[an.trend.length - 1] : '') + '</span></div><div class="strip">' + cells.join('') + '</div></div>';
      html += sparkline(an.trend);
    }
    var order = { stop: 0, warn: 1, info: 2, good: 3 };
    var flags = an.flags.slice().sort(function (a, b) { return order[a.level] - order[b.level]; });
    if (!flags.length) flags = [{ level: 'good', title: 'Nothing worrying in your recent games', detail: 'No tilt streak, no long session and no big losses today.' }];
    html += '<ul class="flags">' + flags.map(function (f) {
      return '<li class="' + f.level + '"><b>' + esc(f.title) + '</b><span>' + esc(f.detail) + '</span></li>';
    }).join('') + '</ul>';
    if (g.deep) html += '<p class="fine loading"><span class="spin"></span>Reading older games for your personal patterns (' + an.n + ' so far)…</p>';
    else if (!an.n) html += '<p class="fine">' + (acc.platform === 'chesscom' ? 'No rated ' + tc + ' games in your last three months on Chess.com.' : 'No rated ' + tc + ' games found.') + '</p>';
    else html += '<p class="fine">Based on your last ' + plural(an.n, 'rated ' + tc + ' game') + '.' + (acc.platform === 'chesscom' ? ' Chess.com can take a few minutes to publish a finished game.' : '') + '</p>';
    el.innerHTML = html;
    renderPatterns(an, g);
    renderGames(an, g);
    renderInstant(); // keep the instant verdict in step with the games shown
  }

  function prow(label, st, weakNote) {
    var few = st.n < 8;
    var v = Math.max(-0.2, Math.min(0.2, st.raw)), w = (Math.abs(v) / 0.2) * 50;
    var weak = st.n >= 25 && st.shrunk <= -0.04;
    return '<div class="prow' + (few ? ' few' : '') + (weak ? ' weak' : '') + '"><div class="prow-h"><span>' + esc(label) + (weak && weakNote ? ' · possible weak spot' : '') + '</span><em>' +
      (st.n ? A.pct(st.raw) + ' · ' + plural(st.n, 'game') : 'no games') + '</em></div>' +
      '<div class="dv">' + (few ? '' : '<i class="' + (v >= 0 ? 'p' : 'n') + '" style="width:' + w.toFixed(1) + '%"></i>') + '</div></div>';
  }
  function renderPatterns(an, g) {
    var el = $('p-patterns'), tc = state.tc;
    if (!an || !an.patterns) {
      var why = !g || g.loading || g.deep ? 'Loading…' : 'Personal patterns appear once there are 30 or more rated ' + tc + ' games to learn from' + (an ? ' (found ' + an.n + ').' : '.');
      el.innerHTML = '<h2>Your patterns in ' + tc + '</h2><p class="sub">' + esc(why) + '</p>';
      return;
    }
    var P = an.patterns;
    el.innerHTML = '<h2>Your patterns in ' + tc + '</h2>' +
      '<p class="sub">Your score above or below what the ratings predicted, across your last ' + P.n + ' games. Bars to the left of the line mean you lose more than your rating says you should. Faded rows have too few games to mean much, and even 25–50 games can be noise, so treat these as hints.</p>' +
      '<div class="pat-grid">' +
      '<div class="pat"><h3>After a result</h3>' + prow('After a win', P.afterWin) + prow('After a loss', P.afterLoss, true) + prow('After two losses', P.after2Losses, true) + '</div>' +
      '<div class="pat"><h3>Deeper into a session</h3>' + P.position.map(function (b) { return prow(b.label, b, true); }).join('') + '</div>' +
      '<div class="pat"><h3>Time of day</h3>' + P.hours.map(function (b) { return prow(b.label, b, true); }).join('') + '</div></div>';
  }

  function currentMu() {
    var acc = state.account, tc = state.tc;
    var base = S.baseline(store.history(), key(acc), tc);
    return { mu: base ? base.tactics : S.puzzleTarget(acc.platform, tc, acc.ratings[tc].rating), base: base };
  }
  function puzzleCount() { var c = document.querySelector('input[name="len"]:checked'); return c ? +c.value : 6; }

  function renderStart() {
    var acc = state.account, tc = state.tc;
    if (!acc || !tc) return;
    var m = currentMu(), n = puzzleCount(), lad = api.ladder(m.mu, n, -400, 150);
    $('p-start-text').textContent = 'About ' + (n <= 4 ? 3 : n >= 10 ? 6 : 4) + ' minutes: a quick check-in, a 25-second reflex drill, then ' + n + ' timed puzzles. Tuned for ' + tc + '.';
    $('p-mu').textContent = m.base
      ? 'Puzzles from about ' + lad[0] + ' to ' + lad[lad.length - 1] + ', centred on your own average of ' + m.base.tactics + ' from ' + plural(m.base.n, 'earlier check') + '.'
      : 'Puzzles from about ' + lad[0] + ' to ' + lad[lad.length - 1] + ' (Lichess puzzle ratings), estimated from your ' + acc.ratings[tc].rating + ' ' + tc + ' rating. It calibrates to you after two checks.';
    var rules = store.rules(key(acc), tc);
    $('r-stop').value = rules.stopLoss;
    $('r-losses').value = rules.maxLosses;
    $('r-minutes').value = rules.maxMinutes;
    renderInstant();
    renderGuardPanel();
  }
  function saveRules() {
    var acc = state.account, tc = state.tc;
    if (!acc) return;
    var stop = Math.max(5, Math.min(300, Math.round(+$('r-stop').value || 0)));
    var losses = Math.max(2, Math.min(10, Math.round(+$('r-losses').value || 0)));
    var minutes = Math.max(15, Math.min(600, Math.round(+$('r-minutes').value || 0)));
    if (!stop || !losses || !minutes) return;
    store.setRules(key(acc), tc, { stopLoss: stop, maxLosses: losses, maxMinutes: minutes });
    renderForm();
    renderInstant();
    EG.guard.reevaluate();
  }

  // When a stop rule is already reached, the verdict is decided: say so before any puzzles.
  function renderInstant() {
    var el = $('p-instant'), btn = $('p-start-btn'), an = state.account && state.tc ? analysisFor(state.tc) : null;
    var on = !!(an && an.stop);
    el.hidden = !on;
    btn.textContent = on ? 'Run the full check anyway' : 'Start the check';
    btn.classList.toggle('primary', !on);
    btn.classList.toggle('ghost', on);
    if (!on) { el.innerHTML = ''; return; }
    el.innerHTML = '<h3>Instant verdict: rest</h3><p>' + esc(an.stop) + ' Your stop rules already decide today, so no puzzle result can change it.</p>' +
      '<button type="button" class="btn" id="p-instant-btn">See the verdict</button>';
    $('p-instant-btn').onclick = instantVerdict;
  }
  // Re-read the latest games first: a stop that has since cleared (a new day, a win) must not be recorded.
  function instantVerdict() {
    var acc = state.account, tc = state.tc, btn = $('p-instant-btn');
    if (!acc || !tc) return;
    if (btn) { btn.disabled = true; btn.textContent = 'Checking your latest games…'; }
    refreshForCheck(tc).then(function () {
      if (!state.account || key(state.account) !== key(acc) || state.tc !== tc) return;
      var an = analysisFor(tc);
      if (!an || !an.stop) { renderForm(); renderInstant(); return; }
      recordInstant(state.account, tc, an);
    });
  }
  function recordInstant(acc, tc, an) {
    var comb = S.combine({ form: an.formScore }, tc, { cap: STOP_CAP });
    var entry = {
      id: 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), kind: 'instant',
      ts: Date.now(), account: key(acc), platform: acc.platform, username: acc.username, tc: tc,
      rating: acc.ratings[tc].rating, mu: null, tactics: null, speedScore: null, reflex: null,
      checkin: {}, checkinScore: null, form: an.formScore,
      flags: an.flags.map(function (f) { return { id: f.id, level: f.level, title: f.title }; }),
      score: comb.score, verdict: comb.verdict.key, capped: true, shift: null, puzzles: [], outcome: null
    };
    store.addCheck(entry);
    state.histFilter = null; // History opens on the player and time control just checked
    state.result = {
      entry: entry, comb: comb, tactics: null, speed: null, reflex: null, checkin: null, form: an.formScore, an: an,
      c: { tc: tc, checkin: {}, base: null, prior: 0, kind: 'instant' }, capWhy: [an.stop], results: []
    };
    renderResult();
    go('result');
    focusTop($('r-label'));
  }

  function prefetchPuzzles() {
    if (!state.account || !state.tc) return;
    var m = currentMu(), n = puzzleCount(), k = m.mu + '|' + n;
    if (state.prefetch && state.prefetch.key === k) return state.prefetch.promise;
    var promise = api.puzzles(m.mu, n, [-400, 150]);
    promise.catch(function () {});
    state.prefetch = { key: k, promise: promise };
    return promise;
  }

  /* ---------------- the check ---------------- */
  function steps(now) {
    var order = ['checkin', 'reflex', 'puzzles'], idx = order.indexOf(now);
    var ci = document.querySelector('#t-steps li[data-step="checkin"]');
    if (ci) ci.hidden = !!(state.check && state.check.kind === 'mini');
    document.querySelectorAll('#t-steps li').forEach(function (li, i) {
      li.classList.toggle('now', i === idx);
      li.classList.toggle('done', i < idx);
    });
    $('t-steps').hidden = now === 'warmup';
  }
  function side(html) { $('t-side').innerHTML = html; }
  function overlay(html) { var o = $('t-overlay'); o.innerHTML = html ? '<div>' + html + '</div>' : ''; o.hidden = !html; }

  // Full check (check-in, 16-piece drill, 4–10 puzzles) or quick check (10-piece drill, 2 easy puzzles).
  function startCheck(len, mini) {
    var acc = state.account, tc = state.tc;
    if (!acc || !tc) return;
    if (len) { var r = $('len-' + len); if (r) r.checked = true; }
    state.drill = null;
    var m = currentMu(), n = mini ? 2 : puzzleCount();
    var prior = store.history().filter(function (h) { return h.account === key(acc) && h.tc === tc && h.tactics && S.isFull(h); }).length;
    // Quick checks use two easier puzzles; "Try again" after a failed load must ask for the same set.
    var loadPuzzles = mini
      ? function () { var p = api.puzzles(m.mu, 2, [-300, -100]); p.catch(function () {}); return p; }
      : function () { return prefetchPuzzles(); };
    state.check = {
      id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      kind: mini ? 'mini' : 'full', reflexTrials: mini ? [10, 3] : [16, 5],
      active: true, ts: Date.now(), tc: tc, rating: acc.ratings[tc].rating,
      mu: m.mu, ref: m.base ? m.base.tactics : m.mu, base: m.base, n: n, prior: prior,
      checkin: {}, reflex: null, results: [],
      loadPuzzles: loadPuzzles,
      puzzles: loadPuzzles(),
      refresh: refreshForCheck(tc)
    };
    go('test');
    if (mini) { startReflexStep(); return; }
    document.querySelectorAll('#t-checkin input[type="radio"]').forEach(function (i) { i.checked = false; });
    steps('checkin');
    $('t-checkin').hidden = false;
    $('t-arena').hidden = true;
    focusTop($('t-checkin').querySelector('h2'));
  }
  function abortCheck() {
    stopReflex();
    stopPuzzle();
    mode = null;
    set = null;
    state.drill = null;
    if (state.check) state.check.active = false;
    state.check = null;
    state.prefetch = null; // a restarted check gets new puzzles
    overlay('');
    if (board) { board.setInteractive(false); board.clear(); }
    if (state.view === 'test') state.view = state.account ? 'profile' : 'home';
  }
  function readCheckin() {
    var c = {};
    ['sleep', 'energy', 'mood', 'focus'].forEach(function (q) {
      var i = document.querySelector('#t-checkin input[name="' + q + '"]:checked');
      if (i) c[q] = i.value;
    });
    return c;
  }

  /* ---- reflex drill ---- */
  function startReflexStep() {
    var c = state.check;
    c.checkin = c.kind === 'mini' ? {} : readCheckin();
    steps('reflex');
    $('t-checkin').hidden = true;
    $('t-arena').hidden = false;
    mode = 'reflex';
    board.setInteractive(false);
    board.setOrientation('white');
    board.clear();
    overlay('Tap white pieces<small>Ignore black ones. ' + c.reflexTrials[0] + ' pieces, about ' + (c.kind === 'mini' ? 15 : 25) + ' seconds.</small>');
    side('<h2>Reflex drill</h2><p>Pieces appear one at a time. Tap <b>white</b> pieces as fast as you can. Don’t tap <b>black</b> pieces.</p>' +
      '<p class="fine">Keep this tab in front. Switching away pauses the drill.</p>' +
      '<button type="button" class="btn primary" id="rx-go">Start the drill</button>' +
      '<button type="button" class="linkish" id="rx-skip">Skip the drill</button>');
    $('rx-go').onclick = runReflex;
    $('rx-skip').onclick = function () { c.reflex = null; startPuzzleStep(); };
    focusTop($('t-side').querySelector('h2'));
  }

  // Shuffled go/no-go order: starts with a white piece, never three black pieces in a row.
  function trials(total, nogo) {
    var t;
    do {
      t = [];
      for (var i = 0; i < total; i++) t.push(i < nogo);
      for (var j = t.length - 1; j > 0; j--) { var k = Math.floor(Math.random() * (j + 1)); var x = t[j]; t[j] = t[k]; t[k] = x; }
    } while (t[0] || /111/.test(t.map(Number).join('')));
    return t.map(function (isNoGo) { return { go: !isNoGo }; });
  }

  function runReflex() {
    var c = state.check;
    var list = trials(c.reflexTrials[0], c.reflexTrials[1]), i = -1, rts = [], lapses = 0, fas = 0, timer = null, cur = null, last = null;
    var squares = [];
    for (var f = 0; f < 8; f++) for (var r = 1; r <= 8; r++) squares.push('abcdefgh'[f] + r);
    overlay('');
    side('<h2>Reflex drill</h2><p>Tap <b>white</b>. Leave <b>black</b> alone.</p><div class="meter"><div class="meter-h"><span id="rx-n">Piece 0 of ' + list.length + '</span><span id="rx-s"></span></div><div class="bar"><i id="rx-bar"></i></div></div>');
    rx = {
      running: true,
      tap: function (sq, e) {
        if (!rx || !rx.running) return;
        var t = e.timeStamp || performance.now();
        if (!cur || cur.done || !cur.onset) { fas++; board.flash(sq, 'bad'); EG.sfx.play('miss'); return; }
        cur.done = true;
        if (!cur.go) { fas++; board.flash(sq, 'bad'); EG.sfx.play('miss'); return; }
        if (sq !== cur.sq) { lapses++; board.flash(sq, 'bad'); EG.sfx.play('miss'); end(); return; }
        rts.push(Math.max(80, t - cur.onset));
        board.flash(sq, 'good');
        EG.sfx.play('tap');
        end();
      },
      stop: function () { clearTimeout(timer); rx = null; }
    };
    function end() { clearTimeout(timer); board.clear(); timer = setTimeout(next, 120); }
    function next() {
      i++;
      var nEl = $('rx-n');
      if (nEl) { nEl.textContent = 'Piece ' + Math.min(i + 1, list.length) + ' of ' + list.length; $('rx-bar').style.width = (i / list.length) * 100 + '%'; }
      if (i >= list.length) return finish();
      cur = null;
      timer = setTimeout(function () {
        var sq;
        do { sq = squares[Math.floor(Math.random() * 64)]; } while (sq === last);
        last = sq;
        var tr = list[i];
        board.pop(sq, (tr.go ? 'w' : 'b') + 'PNBRQK'.charAt(Math.floor(Math.random() * 6)));
        // Onset = now, refined to the next frame (closer to when the piece is painted).
        var mine = cur = { sq: sq, go: tr.go, onset: performance.now(), done: false };
        requestAnimationFrame(function () { if (cur === mine && !mine.done) mine.onset = performance.now(); });
        timer = setTimeout(function () {
          if (!mine.done) { mine.done = true; if (mine.go) lapses++; }
          end();
        }, tr.go ? 1100 : 900);
      }, 550 + Math.random() * 850);
    }
    function finish() {
      if (rx) rx.running = false;
      rx = null;
      board.clear();
      var med = A.median(rts);
      c.reflex = { median: med ? Math.round(med) : null, lapses: lapses, falseAlarms: fas, hits: rts.length };
      var base = c.base && c.base.reflexN >= 2 ? c.base.reflex : null;
      side('<h2>Reflex drill done</h2>' +
        '<div class="clock"><b>' + (c.reflex.median ? c.reflex.median + ' ms' : '—') + '</b><span>median tap</span></div>' +
        '<p>' + plural(lapses, 'missed white piece') + ' · ' + plural(fas, 'false tap') + '.<br>' +
        (base ? 'Your usual median is ' + base + ' ms.' : 'After two checks this compares with your own usual speed.') + '</p>' +
        '<button type="button" class="btn primary" id="rx-next">Next: ' + c.n + ' puzzles</button>');
      $('rx-next').onclick = startPuzzleStep;
      $('rx-next').focus();
    }
    next();
  }
  function stopReflex() { if (rx) rx.stop(); rx = null; }

  /* ---- puzzles ---- */
  function startPuzzleStep() {
    var c = state.check;
    if (!c) return;
    steps('puzzles');
    mode = 'puzzle';
    overlay('');
    if (!chessReady()) {
      side('<h2>Puzzles</h2><p class="err">The chess rules library didn’t load. Check your connection and reload the page.</p>');
      return;
    }
    side('<h2>Puzzles</h2><p class="loading"><span class="spin"></span>Picking ' + c.n + ' puzzles at your level…</p>');
    c.puzzles.then(function (set) {
      if (!state.check || state.check !== c) return;
      c.list = set.list.filter(function (p) { return new root.Chess().validate_fen(p.fen).valid; });
      c.source = set.source;
      if (!c.list.length) throw new Error('empty');
      runSet(c.list, { practice: false, onDone: finishCheck });
    }).catch(function () {
      if (!state.check || state.check !== c) return;
      side('<h2>Puzzles</h2><p class="err">Couldn’t load puzzles from the Lichess database or the Lichess API. Check your connection and try again.</p><button type="button" class="btn primary" id="pz-retry">Try again</button>');
      $('pz-retry').onclick = function () { state.prefetch = null; c.puzzles = c.loadPuzzles(); startPuzzleStep(); };
    });
  }

  function syncBoard(chess, animate) {
    board.setPosition(EG.Board.fromChess(chess), animate);
    var ksq = null;
    if (chess.in_check()) {
      var b = chess.board(), turn = chess.turn();
      for (var r = 0; r < 8; r++) for (var f = 0; f < 8; f++) {
        var p = b[r][f];
        if (p && p.type === 'k' && p.color === turn) ksq = 'abcdefgh'[f] + (8 - r);
      }
    }
    board.setCheck(ksq);
  }
  function uciMove(chess, uci) {
    return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.charAt(4) || undefined });
  }
  function sanOf(chess, uci) {
    var m = uciMove(chess, uci);
    if (!m) return uci;
    chess.undo();
    return m.san;
  }

  var set = null; // {list, i, opts, results}
  function runSet(list, opts) {
    set = { list: list, i: -1, opts: opts, results: [] };
    nextPuzzle();
  }
  function stopPuzzle() {
    if (pz) { cancelAnimationFrame(pz.raf); clearTimeout(pz.capTimer); clearTimeout(pz.next); clearTimeout(pz.wait); pz.done = true; }
    pz = null;
  }
  function nextPuzzle() {
    stopPuzzle();
    set.i++;
    if (set.i >= set.list.length) { mode = null; board.setInteractive(false); set.opts.onDone(set.results); return; }
    var p = set.list[set.i], c = state.check, practice = set.opts.practice;
    var chess = new root.Chess(p.fen);
    var solver = p.pre ? (chess.turn() === 'w' ? 'b' : 'w') : chess.turn();
    var tc = practice ? state.tc : c.tc, mu = practice ? set.opts.mu : c.mu;
    pz = { p: p, chess: chess, ply: 0, solver: solver, done: false, waiting: true, practice: practice, startedAt: 0 };
    pz.par = S.par(p, mu, tc);
    pz.cap = practice ? Infinity : S.cap(pz.par);
    board.setInteractive(false);
    board.setOrientation(solver === 'w' ? 'white' : 'black');
    board.clearMarks();
    board.clearArrows();
    syncBoard(chess, false);
    if (p.last) board.setLastMove(p.last.slice(0, 2), p.last.slice(2, 4));
    var dots = set.list.map(function (_, i) {
      var r = set.results[i];
      return '<li class="' + (r ? (r.solved ? (r.time > r.par && !practice ? 'slow' : 'ok') : 'no') : i === set.i ? 'now' : '') + '"></li>';
    }).join('');
    side('<div class="pz-top"><b>' + (set.opts.title || (practice ? 'Warm-up ' : 'Puzzle ')) + (set.i + 1) + ' of ' + set.list.length + '</b>' +
      '<span class="turn"><i class="' + solver + '"></i>' + (solver === 'w' ? 'White' : 'Black') + ' to move</span></div>' +
      (practice ? '<p class="fine">' + (set.opts.note || 'No clock, no score. Just get your eye in.') + '</p>'
        : '<div class="clock"><b id="pz-clock">0.0 s</b><span id="pz-par">target ' + Math.round(pz.par) + ' s</span></div><div class="bar time" id="pz-bar"><i></i></div>') +
      '<ol class="dots" aria-label="Progress">' + dots + '</ol>' +
      '<p class="fb" id="pz-fb">' + (p.pre ? 'Watch your opponent’s move…' : 'Find the best move.') + '</p>' +
      '<form class="typed" id="pz-typed" autocomplete="off"><label class="sr" for="pz-type">Type a move</label><input type="text" id="pz-type" placeholder="Or type a move, e.g. Nf3" spellcheck="false" autocapitalize="off"><button type="submit" class="btn ghost">Play</button></form>' +
      '<button type="button" class="btn primary" id="pz-next" hidden>Next puzzle</button>' +
      (set.opts.hint ? '<button type="button" class="linkish" id="pz-hint">Show me the piece</button>' : '') +
      '<button type="button" class="linkish" id="pz-give">I don’t see it</button>' +
      (practice ? '' : '<p class="fine">The clock keeps running if you switch tabs.</p>'));
    $('pz-typed').onsubmit = function (e) {
      e.preventDefault();
      var inp = $('pz-type'), txt = inp.value.trim();
      if (!pz || pz.done || pz.waiting || !txt) return;
      var m = pz.chess.move(txt, { sloppy: true });
      if (!m) { $('pz-fb').textContent = '“' + txt + '” isn’t a legal move here.'; $('pz-fb').className = 'fb no'; return; }
      pz.chess.undo();
      inp.value = '';
      userMove(m.from, m.to, m.promotion);
    };
    $('pz-give').onclick = function () { if (pz && !pz.done && !pz.waiting) puzzleDone(false, { gaveUp: true }); };
    $('pz-next').onclick = nextPuzzle;
    var cur = pz;
    if ($('pz-hint')) $('pz-hint').onclick = function () {
      if (pz !== cur || cur.done || cur.waiting) return;
      cur.hinted = true;
      board.mark(cur.p.solution[cur.ply].slice(0, 2), 'hint');
      $('pz-fb').textContent = 'The marked piece makes the move.';
      $('pz-fb').className = 'fb';
    };
    if (p.pre) {
      pz.wait = setTimeout(function () {
        if (pz !== cur) return;
        var m = uciMove(chess, p.pre);
        if (!m) { set.list.splice(set.i, 1); set.i--; nextPuzzle(); return; }
        syncBoard(chess, true);
        board.setLastMove(m.from, m.to);
        EG.sfx.move(m.san);
        beginSolve();
      }, 650);
    } else beginSolve();
  }

  function beginSolve() {
    var cur = pz;
    cur.waiting = false;
    cur.startedAt = performance.now();
    board.setInteractive(true);
    var fb = $('pz-fb');
    if (fb) { fb.textContent = 'Find the best move for ' + (cur.solver === 'w' ? 'White' : 'Black') + '.'; fb.className = 'fb'; }
    if (cur.practice) return;
    var clock = $('pz-clock'), bar = $('pz-bar');
    function tick() {
      if (pz !== cur || cur.done) return;
      var t = (performance.now() - cur.startedAt) / 1000;
      clock.textContent = secs(t);
      bar.firstChild.style.width = Math.min(100, (t / cur.cap) * 100) + '%';
      bar.classList.toggle('late', t > cur.par);
      bar.classList.toggle('over', t > cur.cap * 0.85);
      if (t >= cur.cap) { puzzleDone(false, { timeout: true }); return; }
      cur.raf = requestAnimationFrame(tick);
    }
    cur.raf = requestAnimationFrame(tick);
    cur.capTimer = setTimeout(function () { if (pz === cur && !cur.done) puzzleDone(false, { timeout: true }); }, cur.cap * 1000 + 50);
  }

  function userMove(from, to, promo) {
    var cur = pz;
    if (!cur || cur.done || cur.waiting) return;
    var expected = cur.p.solution[cur.ply];
    var m = cur.chess.move({ from: from, to: to, promotion: promo });
    if (!m) { syncBoard(cur.chess, true); return; }
    var uci = m.from + m.to + (m.promotion || '');
    board.clearMarks('hint');
    syncBoard(cur.chess, true);
    board.setLastMove(m.from, m.to);
    EG.sfx.move(m.san);
    var mate = cur.chess.in_checkmate();
    if (uci === expected || mate) {
      board.flash(m.to, 'good');
      cur.ply++;
      if (mate || cur.ply >= cur.p.solution.length) { puzzleDone(true); return; }
      cur.waiting = true;
      board.setInteractive(false);
      var fb = $('pz-fb');
      if (fb) { fb.textContent = 'Good. Keep going…'; fb.className = 'fb ok'; }
      cur.wait = setTimeout(function () {
        if (pz !== cur || cur.done) return;
        var r = uciMove(cur.chess, cur.p.solution[cur.ply]);
        cur.ply++;
        if (r) { syncBoard(cur.chess, true); board.setLastMove(r.from, r.to); EG.sfx.move(r.san); }
        if (!r || cur.ply >= cur.p.solution.length) { puzzleDone(true); return; }
        cur.waiting = false;
        board.setInteractive(true);
      }, 380);
    } else {
      board.flash(m.to, 'bad');
      puzzleDone(false, { played: m.san, undo: true });
    }
  }

  function puzzleDone(solved, info) {
    var cur = pz;
    if (!cur || cur.done) return;
    info = info || {};
    cur.done = true;
    cancelAnimationFrame(cur.raf);
    clearTimeout(cur.capTimer);
    clearTimeout(cur.wait);
    board.setInteractive(false);
    if (!info.gaveUp) EG.sfx.play(solved ? 'solved' : 'wrong', info.timeout ? 0 : 0.14); // just after the move itself
    var t = info.timeout ? cur.cap : (performance.now() - cur.startedAt) / 1000;
    var p = cur.p, res = {
      id: p.id, rating: p.rating, solved: solved, time: Math.round(t * 10) / 10, par: Math.round(cur.par * 10) / 10,
      cap: cur.cap, themes: p.themes, url: p.url, steps: Math.ceil(p.solution.length / 2),
      played: info.played || null, timeout: !!info.timeout, gaveUp: !!info.gaveUp, hinted: !!cur.hinted
    };
    var fb = $('pz-fb'), html, opts = set.opts, tail = opts.explain ? opts.explain(p) : '';
    board.clearMarks('hint');
    if ($('pz-hint')) $('pz-hint').hidden = true;
    if (solved) {
      html = cur.practice ? 'Solved.' : 'Solved in ' + secs(t) + (t > cur.par ? ', a bit slower than the ' + Math.round(cur.par) + ' s target.' : '.');
      if (fb) { fb.textContent = html + tail; fb.className = 'fb ok'; }
      set.results.push(res);
      cur.next = setTimeout(nextPuzzle, opts.delay || (cur.practice ? 700 : 900));
    } else {
      if (info.undo) { cur.chess.undo(); }
      var exp = p.solution[cur.ply];
      res.best = sanOf(cur.chess, exp);
      setTimeout(function () {
        if (pz !== cur) return;
        syncBoard(cur.chess, true);
        board.clearMarks('last');
        board.arrow(exp.slice(0, 2), exp.slice(2, 4), 'good');
      }, info.undo ? 450 : 0);
      var why = info.timeout ? 'Out of time.' : info.gaveUp ? 'No problem.' : res.played + ' isn’t it.';
      if (fb) { fb.textContent = why + ' The move was ' + res.best + '.' + tail; fb.className = 'fb no'; }
      set.results.push(res);
      var nb = $('pz-next');
      if (nb) {
        nb.hidden = false;
        nb.textContent = set.i + 1 >= set.list.length ? (opts.finish || (cur.practice ? 'Finish warm-up' : 'See my verdict')) : 'Next puzzle';
        nb.focus();
      }
      var give = $('pz-give');
      if (give) give.hidden = true;
    }
    if (opts.onResult) opts.onResult(p, res);
    var dots = document.querySelectorAll('#t-side .dots li');
    if (dots[set.i]) dots[set.i].className = solved ? (res.time > res.par && !cur.practice ? 'slow' : 'ok') : 'no';
  }

  /* ---------------- verdict ---------------- */
  // Wait (briefly) for the pre-check refresh so the verdict uses your latest games.
  function finishCheck(results) {
    var c = state.check;
    if (!c) return;
    c.active = false;
    side('<h2>Scoring</h2><p class="loading"><span class="spin"></span>Checking your latest games…</p>');
    var timeout = new Promise(function (r) { setTimeout(r, 10000); });
    Promise.race([c.refresh || Promise.resolve(), timeout]).then(function () {
      if (state.check === c) scoreCheck(c, results);
    });
  }

  function scoreCheck(c, results) {
    var acc = state.account;
    c.results = results;
    if (acc.ratings[c.tc]) c.rating = acc.ratings[c.tc].rating;
    var an = analysisFor(c.tc);
    var tactics = S.tacticsPart(results, c.mu, c.ref, c.tc);
    var speed = S.speedPart(tactics.speed, c.base ? c.base.speed : 1);
    var reflex = c.reflex ? S.reflexPart(c.reflex, c.base) : null;
    var checkin = S.checkinPart(c.checkin);
    var form = an ? an.formScore : null;
    var cap = null, capWhy = [];
    if (an && an.stop) { cap = STOP_CAP; capWhy.push(an.stop); }
    var recentLosses = an && an.streak.kind === 'L' && an.streak.n >= 2 && an.minutesSince != null && an.minutesSince < 180;
    if (c.checkin.mood === 'tilted' && recentLosses) { cap = STOP_CAP; capWhy.push('You feel frustrated after ' + an.streak.n + ' straight losses.'); }
    var comb = S.combine({
      tactics: tactics.score, speed: speed, reflex: reflex ? reflex.score : null, form: form, checkin: checkin
    }, c.tc, {
      reflexUncalibrated: !(c.base && c.base.reflexN >= 2),
      // Two puzzles is a tiny sample (one miss moves tactics ~40 points), so quick checks count them half.
      puzzlesUncalibrated: !c.base || c.kind === 'mini',
      cap: cap
    });
    var shift = S.eloShift(comb.score);
    var entry = {
      id: c.id, kind: c.kind || 'full', ts: c.ts, account: key(acc), platform: acc.platform, username: acc.username, tc: c.tc, rating: c.rating, mu: c.mu,
      tactics: { rHat: tactics.rHat, ref: tactics.ref, solved: tactics.solved, total: tactics.total, speed: tactics.speed, score: Math.round(tactics.score) },
      speedScore: Math.round(speed),
      reflex: c.reflex ? Object.assign({ score: Math.round(reflex.score) }, c.reflex) : null,
      checkin: c.checkin, checkinScore: checkin, form: form,
      flags: an ? an.flags.map(function (f) { return { id: f.id, level: f.level, title: f.title }; }) : [],
      score: comb.score, verdict: comb.verdict.key, capped: comb.capped, shift: shift,
      puzzles: results.map(function (r) { return { id: r.id, rating: r.rating, solved: r.solved, time: r.time, par: r.par }; }),
      outcome: null
    };
    store.addCheck(entry);
    state.histFilter = null; // History opens on the player and time control just checked
    state.result = { entry: entry, comb: comb, tactics: tactics, speed: speed, reflex: reflex, checkin: checkin, form: form, an: an, c: c, capWhy: capWhy, results: results };
    state.check = null;
    state.prefetch = null;
    prefetchPuzzles();
    renderResult();
    go('result');
    focusTop($('r-label'));
  }

  var SUMMARY = {
    go: 'You’re at or above your normal level today. Play your games, and keep to your stop rules.',
    warm: 'Close to your normal level, but not quite there. A few easy puzzles or one casual game should sharpen you up.',
    casual: 'You’re noticeably below your normal level today. If you want to play, play unrated.',
    rest: 'Today’s signals say rated games would probably cost you points. Take a break and come back fresh.'
  };

  function partRow(name, score, weight, text) {
    if (score == null) return '<div class="part"><div class="part-h"><b>' + name + '</b><span>—</span></div><div class="pbar"></div><p>' + esc(text) + '</p></div>';
    var v = Math.round(score);
    return '<div class="part"><div class="part-h"><b>' + name + '<em>' + Math.round(weight * 100) + '% of the verdict</em></b><span>' + v + '</span></div>' +
      '<div class="pbar"><i class="' + level(v) + '" style="width:' + v + '%"></i><u style="left:65%" title="Normal for you"></u></div><p>' + esc(text) + '</p></div>';
  }

  function renderResult() {
    var R = state.result, e = R.entry, an = R.an, c = R.c;
    var instant = c.kind === 'instant', mini = c.kind === 'mini';
    var band = $('r-band');
    band.className = 'band verdict ' + e.verdict;
    dial($('r-dial'), e.score, true);
    $('r-who').textContent = (instant ? 'Instant verdict · ' : mini ? 'Quick check · ' : '') + TCN[e.tc] + ' · ' + e.username + ' on ' + PN[e.platform] + ' · rated ' + e.rating +
      (instant || c.base ? '' : mini ? ' · calibrating' : ' · calibrating, check ' + Math.min(2, c.prior + 1) + ' of 2');
    $('r-label').textContent = R.comb.verdict.label;
    EG.sfx.play(e.verdict);
    $('r-puzzles').hidden = instant || !R.results.length;
    $('r-warm').hidden = e.verdict === 'rest';
    $('r-guard').hidden = !(e.verdict === 'go' || e.verdict === 'warm');
    $('r-guard').className = 'btn ' + (e.verdict === 'go' ? 'primary' : 'ghost');
    $('r-warm').className = 'btn ' + (e.verdict === 'warm' ? 'primary' : 'ghost');
    if (instant) {
      $('r-summary').innerHTML = esc(SUMMARY.rest) + '<br><b>Your stop rules decided this:</b> ' + esc(R.capWhy.join(' '));
      $('r-bars').innerHTML = partRow('Form', R.form, 1, an.flags.filter(function (f) { return f.penalty > 0; }).map(function (f) { return f.title; }).join(' · ')) +
        '<p class="fine">No puzzles, reflex drill or check-in this time: a stop rule caps the verdict at rest, so none of them could change it.</p>';
      renderReasons(R, an, c, null);
      return;
    }
    var swing = an ? an.swing : 7;
    var E = S.expectedVsEqual(e.shift);
    var ten = Math.round(10 * swing * 2 * (E - 0.5));
    $('r-summary').innerHTML = esc(SUMMARY[e.verdict]) +
      (R.capWhy.length ? '<br><b>Capped by your stop rules:</b> ' + esc(R.capWhy.join(' ')) : '') +
      '<span class="est" style="display:block;margin-top:10px">Rough estimate, not a measurement: you’re playing about ' + (e.shift === 0 ? 'at your rating' : Math.abs(e.shift) + ' points ' + (e.shift > 0 ? 'above' : 'below') + ' your rating') +
      ', so you’d score about ' + Math.round(E * 100) + '% against equal opponents (' + (ten === 0 ? 'roughly even' : signed(ten) + ' points') + ' over 10 games).</span>';

    var W = R.comb.weights, t = R.tactics;
    var refName = c.base ? 'your average of ' + c.base.tactics : 'the starting estimate of ' + Math.round(c.ref);
    var parts = [
      partRow('Tactics', t.score, W.tactics || 0, 'About ' + t.rHat + ' today vs ' + refName + ' (' + signed(t.delta) + '). Solved ' + t.solved + ' of ' + t.total + '.'),
      partRow('Speed', R.speed, W.speed || 0, t.speed != null ? 'Your solves took ' + t.speed.toFixed(2) + '× the target time' + (c.base ? ' (your usual is ' + c.base.speed.toFixed(2) + '×).' : '.') : 'No solves to time.'),
      partRow('Reflex', R.reflex ? R.reflex.score : null, W.reflex || 0, !c.reflex ? 'Skipped.' : (c.reflex.median ? 'Median ' + c.reflex.median + ' ms vs ' + (c.base && c.base.reflexN >= 2 ? 'your usual ' : 'a rough starting value of ') + R.reflex.ref + ' ms' : 'No white piece tapped in time') + ' · ' + plural(c.reflex.lapses, 'miss', 'misses') + ' · ' + plural(c.reflex.falseAlarms, 'false tap') + '.'),
      partRow('Form', R.form, W.form || 0, an ? (an.flags.filter(function (f) { return f.penalty > 0; }).map(function (f) { return f.title; }).join(' · ') || 'No warning signs in your recent games.') : 'Recent games unavailable.'),
      partRow('Check-in', R.checkin, W.checkin || 0, Object.keys(c.checkin).length ? Object.keys(c.checkin).map(function (k) { return { sleep: 'Sleep', energy: 'Energy', mood: 'Mood', focus: 'Surroundings' }[k] + ': ' + ({ poor: 'poor', ok: 'OK', good: 'good', low: 'low', high: 'high', tilted: 'frustrated', neutral: 'neutral', calm: 'calm', distracted: 'distracted', focused: 'quiet' }[c.checkin[k]]); }).join(' · ') : 'Skipped.')
    ];
    $('r-bars').innerHTML = parts.join('') + '<p class="fine">' +
      (mini
        ? 'Two puzzles is a tiny sample, so in a quick check they count half, and quick checks never change your baseline. ' + (c.base ? '' : 'Until you’ve done two full checks in ' + c.tc + ', the reflex drill counts half too. ')
        : c.base ? '' : 'Calibrating (check ' + Math.min(2, c.prior + 1) + ' of 2): until Elo Guard knows your normal level in ' + c.tc + ', puzzle results count half and the reflex drill counts half. ') +
      'The line on each bar marks a normal day for you (65). Scores of 60 and up overall mean play rated.</p>';

    renderReasons(R, an, c, t);

    $('r-plist').innerHTML = R.results.map(function (r, i) {
      var cls = r.solved ? (r.time > r.par ? 'slow' : 'ok') : 'no';
      var mark = r.solved ? '✓' : '✗';
      var line = r.solved ? 'Solved in ' + secs(r.time) + ' (target ' + Math.round(r.par) + ' s)' : (r.timeout ? 'Out of time' : r.gaveUp ? 'Gave up' : 'Played ' + r.played) + '. Best was ' + r.best;
      var themes = (r.themes || []).slice(0, 3).map(function (x) { return String(x).replace(/([a-z])([A-Z0-9])/g, '$1 $2').toLowerCase(); }).join(', ');
      return '<div class="prow2"><span class="st ' + cls + '" aria-label="' + (r.solved ? 'Solved' : 'Missed') + '">' + mark + '</span><div><b>Puzzle ' + (i + 1) + ' · rated ' + esc(r.rating) + '</b><small>' + esc(line) + (themes ? ' · ' + esc(themes) : '') + '</small></div>' +
        '<a href="' + esc(r.url) + '" target="_blank" rel="noopener">Open on Lichess</a></div>';
    }).join('') + '<p class="fine">Puzzles from the ' + esc(c.source || 'Lichess puzzle database') + '.</p>';
  }

  // "Why, and what to do": stop rules first, then form flags, then the test results.
  function renderReasons(R, an, c, t) {
    var e = R.entry, ci = c.checkin || {};
    var why = [];
    R.capWhy.forEach(function (w) { why.push(['stop', w]); });
    // The first stop rule is already in capWhy (as an.stop); list any others with the form flags.
    var firstStop = an ? an.flags.filter(function (f) { return f.level === 'stop'; })[0] : null;
    if (an) an.flags.forEach(function (f) {
      if (f === firstStop && R.capWhy.indexOf(an.stop) >= 0) return;
      why.push([f.level, f.title + '. ' + f.detail]);
    });
    if (t && t.delta <= -100) why.push(['warn', 'Tactics well below your normal: about ' + t.rHat + ' against ' + Math.round(t.ref) + '.']);
    else if (t && t.delta >= 100) why.push(['good', 'Tactics sharper than usual: about ' + t.rHat + ' against ' + Math.round(t.ref) + '.']);
    if (t && t.speed != null && t.speed > 1.4) why.push(['warn', 'Slow to find moves, ' + t.speed.toFixed(1) + '× the target time.']);
    if (c.reflex && R.reflex && R.reflex.score < 45) why.push(['warn', 'Reflexes below par: ' + c.reflex.median + ' ms median, ' + plural(c.reflex.falseAlarms, 'false tap') + '.']);
    if (ci.sleep === 'poor') why.push(['warn', 'Poor sleep last night.']);
    if (ci.mood === 'tilted' && !R.capWhy.length) why.push(['warn', 'You feel frustrated, which makes chasing losses more tempting.']);
    if (!why.length) why.push(['good', 'No red flags anywhere.']);

    var rules = an ? an.rules : EG.defaultRules(e.tc);
    var todo = [];
    if (e.verdict === 'go') todo.push('Play. Stop if you lose ' + rules.stopLoss + ' points today, ' + rules.maxLosses + ' games in a row, or pass ' + A.duration(rules.maxMinutes) + ' in one session. The session guard can watch this for you.');
    if (e.verdict === 'warm') { todo.push('Do five easier warm-up puzzles (button below), then run the one-minute quick check.'); todo.push('Or play one casual game first.'); }
    if (e.verdict === 'casual') { todo.push('Play unrated games today, or a slower time control.'); todo.push('If you play rated anyway, cap it at three games.'); }
    if (e.verdict === 'rest') { todo.push('Stop for today, or step away from the board for at least an hour.'); todo.push('Come back and check again before your next rated game.'); }
    var ids = an ? an.flags.map(function (f) { return f.id; }) : [];
    if (ids.indexOf('long') >= 0 || ids.indexOf('timelimit') >= 0) todo.push('Take a 15-minute break away from screens.');
    if (ids.indexOf('tilt2') >= 0 || ids.indexOf('afterloss') >= 0 || ids.indexOf('tilt') >= 0) todo.push('Don’t queue the next game straight away. Wait ten minutes.');
    if (ids.indexOf('rust') >= 0 || ids.indexOf('nogames') >= 0) todo.push('Treat your first game or two as a warm-up, or play them unrated.');
    if (ids.indexOf('hour') >= 0) todo.push('Your results at this time of day are below par. Consider stopping earlier.');
    if (ci.sleep === 'poor' && e.verdict !== 'rest') todo.push('After poor sleep, prefer longer time controls over bullet.');
    $('r-reasons').innerHTML = '<ul class="why">' + why.map(function (w) { return '<li class="' + w[0] + '">' + esc(w[1]) + '</li>'; }).join('') + '</ul>' +
      '<h3>What to do</h3><ol class="todo">' + todo.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ol>';
  }

  /* ---------------- warm-up ---------------- */
  /* ---------------- tactic drills ---------------- */
  var DRILL_N = 10, START_LEVELS = [['Beginner', 900], ['Club player', 1400], ['Strong', 1900], ['Expert', 2300]];
  // Where a new tactic starts: your puzzle level from a check or your rating, else the level you picked.
  function drillStart() {
    if (state.account && state.tc) return { level: currentMu().mu, known: true };
    var h = store.history().filter(function (e) { return e.tactics && S.isFull(e); }).pop();
    if (h) return { level: h.tactics, known: true };
    return { level: store.drills().start || 1400, known: false };
  }
  function drillLevel(id) { var s = store.drills().t[id]; return D.clamp(s ? s.lvl : drillStart().level); }

  function renderDrills() {
    var d = store.drills(), st = drillStart(), fresh = !Object.keys(d.t).length;
    $('dr-start').hidden = st.known || !fresh;
    $('dr-levels').innerHTML = START_LEVELS.map(function (l) {
      return '<label><input type="radio" name="dr-level" value="' + l[1] + '"' + (l[1] === st.level ? ' checked' : '') + '><span>' + l[0] + '</span></label>';
    }).join('');
    $('dr-grid').innerHTML = [D.MIXED].concat(D.THEMES).map(function (t) {
      var s = d.t[t.id];
      return '<li><button type="button" class="dcard' + (t.id === 'mixed' ? ' mix' : '') + '" data-drill="' + t.id + '">' +
        '<i style="background-image:' + esc(EG.pieceUrl(t.icon)) + '" aria-hidden="true"></i><b>' + t.name + '</b><span>' + t.what + '</span>' +
        '<small>' + (s ? 'Level ' + s.lvl + ' · ' + s.ok + ' of ' + s.n + ' solved' : 'Not tried yet') + '</small></button></li>';
    }).join('');
  }

  function startDrill(id, again) {
    var t = D.theme(id);
    if (!t) return;
    stopPuzzle();
    var me = state.drill = { id: id }, begin = drillLevel(id);
    go('test');
    steps('warmup');
    $('t-checkin').hidden = true;
    $('t-arena').hidden = false;
    mode = 'puzzle';
    overlay('');
    function fail(msg) {
      side('<h2>' + t.name + '</h2><p class="err">' + msg + '</p><button type="button" class="btn primary" id="dr-retry">Try again</button><a class="btn ghost" href="#drills">All drills</a>');
      $('dr-retry').onclick = function () { startDrill(id, again); };
    }
    if (!chessReady()) { fail('The chess rules library didn’t load. Check your connection and reload the page.'); return; }
    side('<h2>' + t.name + '</h2><p class="loading"><span class="spin"></span>Picking puzzles at your level…</p>');
    (again ? Promise.resolve(again) : D.build(id, begin, DRILL_N)).then(function (list) {
      if (state.drill !== me) return;
      if (!list.length) throw new Error('empty');
      list = list.slice();
      runSet(list, {
        practice: true, mu: begin, title: t.name + (again ? ' again: ' : ': '), note: t.look, finish: 'See how you did', delay: id === 'mixed' ? 2200 : 1100, hint: true,
        explain: function (p) { var x = D.theme(p.tactic); return id === 'mixed' ? ' This was ' + x.a + ': ' + x.what.charAt(0).toLowerCase() + x.what.slice(1) : ''; },
        onResult: function (p, res) { if (!again) D.record(id, begin, p, res); }, // a second try doesn't change your level
        onDone: function (res) { drillDone(t, list, res, begin, !!again); }
      });
    }).catch(function () { if (state.drill === me) fail('Couldn’t load the puzzles. Check your connection and try again.'); });
  }

  function drillDone(t, list, res, begin, again) {
    var ok = res.filter(function (r) { return r.solved; }).length, hinted = res.filter(function (r) { return r.solved && r.hinted; }).length;
    var missed = list.filter(function (p, i) { return res[i] && (!res[i].solved || res[i].hinted); });
    var now = drillLevel(t.id), diff = now - begin;
    board.clear();
    side('<h2>' + t.name + (again ? ': second try' : ' drill done') + '</h2>' +
      '<div class="clock"><b>' + ok + ' of ' + res.length + '</b><span>solved' + (hinted ? ', ' + hinted + ' with a hint' : '') + '</span></div>' +
      (again ? '' : '<p>Your level here is now <b>' + now + '</b>' + (diff ? ' (' + signed(diff) + ')' : '') + '. The next set starts from there.</p>') +
      (missed.length ? '<p class="fine">To look at again on Lichess: ' + missed.map(function (p) {
        return '<a href="' + esc(p.url) + '" target="_blank" rel="noopener">' + esc(sanOf(solveFrom(p), p.solution[0])) + '</a>';
      }).join(', ') + '</p>' : '') +
      (missed.length ? '<button type="button" class="btn primary" id="dr-missed">Retry ' + plural(missed.length, 'puzzle') + '</button>' : '') +
      '<button type="button" class="btn ' + (missed.length ? 'ghost' : 'primary') + '" id="dr-more">Another ' + DRILL_N + '</button><a class="btn ghost" href="#drills">All drills</a>');
    if (missed.length) $('dr-missed').onclick = function () { startDrill(t.id, missed); };
    $('dr-more').onclick = function () { startDrill(t.id); };
    focusTop($('t-side').querySelector('h2'));
  }
  function solveFrom(p) { var c = new root.Chess(p.fen); if (p.pre) uciMove(c, p.pre); return c; }

  function startWarmup() {
    var acc = state.account;
    if (!acc) return;
    state.drill = null;
    var m = currentMu();
    go('test');
    steps('warmup');
    $('t-checkin').hidden = true;
    $('t-arena').hidden = false;
    mode = 'puzzle';
    overlay('');
    side('<h2>Warm-up</h2><p class="loading"><span class="spin"></span>Finding five easier puzzles…</p>');
    var mu = m.mu - 250;
    api.puzzles(mu, 5, [-150, 50]).then(function (s) {
      if (state.view !== 'test') return;
      var list = s.list.filter(function (p) { return chessReady() && new root.Chess().validate_fen(p.fen).valid; });
      runSet(list, {
        practice: true, mu: mu, onDone: function (res) {
          var ok = res.filter(function (r) { return r.solved; }).length;
          side('<h2>Warm-up done</h2><p>' + ok + ' of ' + res.length + ' solved. If you feel switched on, run the quick check before you play rated.</p>' +
            '<button type="button" class="btn primary" id="w-check">Quick check · about 1 minute</button><button type="button" class="btn ghost" id="w-back">Back to player</button>');
          $('w-check').onclick = function () { startCheck(null, true); };
          $('w-back').onclick = function () { go('profile'); };
        }
      });
    }).catch(function () {
      side('<h2>Warm-up</h2><p class="err">Couldn’t load puzzles. Check your connection.</p><button type="button" class="btn ghost" id="w-back">Back to player</button>');
      $('w-back').onclick = function () { go('profile'); };
    });
  }

  /* ---------------- session guard ---------------- */
  function hhmm(t) { return new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }); }

  function guardOpts(acc, tc, extra) {
    return Object.assign({
      platform: acc.platform, username: acc.username, accountKey: key(acc), tc: tc,
      rating: acc.ratings[tc] && acc.ratings[tc].rating,
      list: gameList(tc),
      rules: function () { return store.rules(key(acc), tc); },
      // Keep the player page in step when it shows the same player.
      onGames: function (list, added) {
        var g = state.games[tc];
        if (!state.account || key(state.account) !== key(acc) || !g || !g.done) return;
        mergeGames(g, added, acc.platform);
        updateOutcomes(tc);
        if (state.tc === tc) { renderForm(); renderInstant(); }
      }
    }, extra || {});
  }

  function startGuard(tc) {
    var acc = state.account;
    tc = tc || state.tc;
    if (!acc || !tc || !acc.ratings[tc]) return;
    EG.guard.unlockAudio(); // must happen inside the click, or the alert sound can't play later
    var running = EG.guard.state();
    if (running && running.accountKey === key(acc) && running.tc === tc) { location.hash = '#guard'; return; } // already guarding this
    if (state.tc !== tc) { state.tc = tc; renderProfile(); }
    var g = state.games[tc];
    if (!g || g.error) { loadGames(tc, true); g = state.games[tc]; }
    var btn = $('p-guard-btn');
    btn.disabled = true;
    (g.done ? Promise.resolve() : g.ready).then(function () {
      btn.disabled = false;
      if (!state.account || key(state.account) !== key(acc)) return;
      EG.guard.start(guardOpts(acc, tc));
      renderResume();
      location.hash = '#guard';
    });
  }

  function renderGuardPanel() {
    var acc = state.account, tc = state.tc, gs = EG.guard.state(), btn = $('p-guard-btn');
    if (!acc || !tc) return;
    if (gs && gs.accountKey === key(acc) && gs.tc === tc) btn.textContent = 'Open the session guard';
    else if (gs) btn.textContent = 'Guard ' + tc + ' instead';
    else btn.textContent = 'Guard my ' + tc + ' session';
    $('p-guard-text').textContent = 'Keep Elo Guard open while you play. About once a minute it reads your newest rated ' + tc +
      ' games and alerts you the moment you hit one of these limits.';
  }

  function guardBlind(gs) { return !!gs && gs.failures >= 3; }
  function renderPill() {
    var gs = EG.guard.state(), p = $('g-pill');
    if (!gs) { p.hidden = true; return; }
    var lvl = gs.status ? gs.status.level : 'ok';
    if (guardBlind(gs) && lvl !== 'stop') lvl = 'stale';
    p.hidden = false;
    p.className = 'gpill ' + lvl;
    $('g-pill-t').textContent = { stop: 'Stop', warn: 'Careful', stale: 'Guard offline' }[lvl] || 'Guard on';
    p.title = 'Session guard: ' + (lvl === 'stale' ? 'can’t read your games right now' : gs.status ? gs.status.title : 'running');
  }

  function limitRow(name, value, frac, note) {
    frac = Math.max(0, Math.min(1, frac || 0));
    var cls = frac >= 1 ? 'rest' : frac >= 0.6 ? 'casual' : 'go';
    return '<div class="part"><div class="part-h"><b>' + esc(name) + '</b><span>' + esc(value) + '</span></div>' +
      '<div class="pbar"><i class="' + cls + '" style="width:' + (frac * 100).toFixed(1) + '%"></i></div><p>' + esc(note) + '</p></div>';
  }
  function limitRows(an, rules) {
    var t = an.today, down = Math.max(0, -t.net);
    var losses = an.streak.kind === 'L' && an.minutesSince != null && an.minutesSince < 180 ? an.streak.n : 0;
    var mins = an.session.active ? an.session.minutes : 0;
    return limitRow('Today’s rating', t.net < 0 ? signed(t.net) + ' of −' + rules.stopLoss : (t.games ? signed(t.net) : '±0'), down / rules.stopLoss,
        (t.games ? plural(t.games, 'rated game') + ' today, ' + t.w + 'W ' + t.d + 'D ' + t.l + 'L. ' : 'No rated games yet today. ') + 'Stop-loss at −' + rules.stopLoss + '.') +
      limitRow('Losses in a row', losses + ' of ' + rules.maxLosses, losses / rules.maxLosses, losses ? 'Resets with your next win or draw' : 'No losing streak') +
      limitRow('Session time', A.duration(mins) + ' of ' + A.duration(rules.maxMinutes), mins / rules.maxMinutes,
        an.session.active ? plural(an.session.games, 'game') + ' in this session' : 'Not in a session right now. It starts with your next game.');
  }

  function renderNotifyState() {
    var s = EG.guard.notifyState();
    $('g-notify-t').textContent = {
      granted: 'On. Alerts show up even when this tab is in the background.',
      denied: 'Blocked. Allow notifications for this site in your browser’s settings to turn them on.',
      'default': 'Off. Turn them on to get alerts while you play in another tab.',
      unsupported: 'Not available in this browser. The sound and the tab title still work.'
    }[s] || '';
    $('g-notify').hidden = s !== 'default';
  }

  function renderGuardMeta() {
    var gs = EG.guard.state(), el = $('g-meta');
    if (!gs || !el) return;
    var bits = [];
    if (gs.polling) bits.push('Checking your games…');
    else {
      if (gs.lastPoll) {
        var s = Math.round((Date.now() - gs.lastPoll) / 1000);
        bits.push('Last checked ' + (s < 10 ? 'just now' : s < 60 ? s + ' s ago' : ago(gs.lastPoll)));
      }
      if (gs.nextAt) bits.push('next check in ' + Math.max(0, Math.round((gs.nextAt - Date.now()) / 1000)) + ' s');
    }
    if (gs.error) bits.push(errorText(gs.error, gs.platform, gs.username));
    el.textContent = bits.join(' · ');
  }

  function renderGuard() {
    var gs = EG.guard.state();
    $('g-band').hidden = !gs;
    $('g-body').hidden = !gs;
    $('g-empty').hidden = !!gs;
    if (!gs) {
      // Not running: offer to resume a guard that a reload or a closed tab cut short, or to start one.
      var b = $('g-start-here'), saved = store.prefs().guard;
      if (saved && Date.now() - saved.startedAt > 12 * HOUR) saved = null;
      $('g-empty-t').textContent = saved
        ? 'The guard for ' + saved.username + ' (' + (TCN[saved.tc] || saved.tc) + ' on ' + (PN[saved.platform] || '') + ') stopped when the page reloaded or the tab was closed.'
        : 'Start it from a player page. It reads your newest rated games about once a minute and alerts you when you hit your limits.';
      if (saved) { b.hidden = false; b.textContent = 'Resume the guard'; b.onclick = function () { resumeGuard(saved); }; }
      else if (state.account && state.tc) { b.hidden = false; b.textContent = 'Guard ' + state.account.username + ' · ' + TCN[state.tc]; b.onclick = function () { startGuard(); }; }
      else b.hidden = true;
      return;
    }
    var st = gs.status || { level: 'ok', title: 'Watching', detail: '' };
    var blindNow = guardBlind(gs) && st.level !== 'stop';
    $('g-band').className = 'band gband ' + (blindNow ? 'stale' : st.level);
    $('g-who').textContent = 'Guarding rated ' + gs.tc + ' · ' + gs.username + ' on ' + PN[gs.platform] + ' · since ' + hhmm(gs.startedAt);
    $('g-title').textContent = blindNow ? 'Can’t read your games' : st.level === 'stop' ? 'Stop playing rated' : st.level === 'warn' ? 'Careful' : 'All clear';
    $('g-detail').textContent = blindNow
      ? errorText(gs.error, gs.platform, gs.username) + ' The guard keeps trying every minute, but your limits aren’t being watched until it reconnects.'
      : st.level === 'ok' ? 'Nothing close to your limits. Keep it that way.' : st.title + '. ' + st.detail;
    renderGuardMeta();
    $('g-limits').innerHTML = gs.an ? limitRows(gs.an, gs.rules()) : '<p class="loading"><span class="spin"></span>Reading your games…</p>';
    renderNotifyState();
    $('g-sound').checked = EG.guard.sound();
    if (!$('g-tip').dataset.msg) {
      $('g-tip').textContent = 'Play anywhere: another tab, the app or another device. The guard reads your games from ' + PN[gs.platform] +
        ', so just keep this page open, even in the background.' + (gs.platform === 'chesscom' ? ' Chess.com publishes finished games after a short delay, so alerts can lag by a few minutes.' : '');
    }
    var since = gs.list.filter(function (x) { return x.end >= gs.startedAt; });
    var w = 0, d = 0, l = 0, net = 0;
    since.forEach(function (x) { if (x.score === 1) w++; else if (x.score === 0) l++; else d++; net += x.diff || 0; });
    $('g-sess-h').textContent = 'Since you started guarding';
    $('g-stats').innerHTML = [
      ['Games', since.length, since.length ? w + 'W ' + d + 'D ' + l + 'L' : 'None yet'],
      ['Rating', since.length ? '<span class="' + (net > 0 ? 'pos' : net < 0 ? 'neg' : '') + '">' + signed(net) + '</span>' : '—', 'since ' + hhmm(gs.startedAt)],
      ['Today', gs.an && gs.an.today.games ? signed(gs.an.today.net) : '—', gs.an ? plural(gs.an.today.games, 'game') : ''],
      ['Alerts', gs.log.filter(function (x) { return x.kind === 'alert'; }).length, gs.lastAlert ? 'last at ' + hhmm(gs.lastAlert.at) : 'none so far']
    ].map(function (x) { return '<div class="stat"><span>' + x[0] + '</span><b>' + x[1] + '</b><small>' + esc(x[2]) + '</small></div>'; }).join('');
    $('g-log').innerHTML = gs.log.map(function (x) {
      var tone = x.kind === 'alert' ? x.tone + ' alert' : x.tone;
      return '<li class="' + esc(tone) + '"><time>' + esc(hhmm(x.at)) + '</time><i aria-hidden="true"></i><span>' + esc(x.text) + '</span></li>';
    }).join('');
  }

  // After a reload the guard is gone; offer to pick it up again (for up to 12 hours).
  function renderResume() {
    var el = $('resume'), saved = store.prefs().guard;
    if (saved && Date.now() - saved.startedAt > 12 * HOUR) { store.setPrefs({ guard: null }); saved = null; }
    if (!saved || EG.guard.active()) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    el.innerHTML = '<p>The session guard for <b>' + esc(saved.username) + '</b> (' + esc(TCN[saved.tc] || saved.tc) + ' on ' + esc(PN[saved.platform] || '') + ') stopped when the page reloaded.</p>' +
      '<button type="button" class="btn primary" id="resume-go">Resume the guard</button><button type="button" class="chip" id="resume-x">Dismiss</button>';
    $('resume-go').onclick = function () { resumeGuard(saved); };
    $('resume-x').onclick = function () { store.setPrefs({ guard: null }); renderResume(); };
  }
  function resumeGuard(saved) {
    EG.guard.unlockAudio();
    setPlatform(saved.platform);
    $('username').value = saved.username;
    connect(saved.platform, saved.username).then(function () {
      var acc = state.account;
      if (!acc || key(acc) !== saved.accountKey || !acc.ratings[saved.tc]) return;
      if (state.tc !== saved.tc) { state.tc = saved.tc; renderProfile(); loadGames(saved.tc); }
      var g = state.games[saved.tc];
      (g && !g.done ? g.ready : Promise.resolve()).then(function () {
        EG.guard.start(guardOpts(acc, saved.tc, { startedAt: saved.startedAt, resumed: true }));
        renderResume();
        location.hash = '#guard';
      });
    });
  }

  /* ---------------- recent games & accuracy ---------------- */
  var ENGINE_TAG = 'sf18lite-d' + EG.review.DEPTH;
  var LABEL_NAME = { best: 'Best', excellent: 'Excellent', good: 'Good', book: 'Book', forced: 'Forced', inaccuracy: 'Inaccuracy', mistake: 'Mistake', blunder: 'Blunder' };
  function fmtAcc(v) { return v == null ? '—' : (Math.round(v * 10) / 10).toFixed(v % 1 ? 1 : 0); }
  function siteName(p) { return PN[p] || p; }

  function accSpark(vals) {
    vals = vals.filter(function (v) { return typeof v === 'number' && isFinite(v); });
    if (vals.length < 2) return '';
    var W = 140, H = 36, lo = Math.min.apply(null, vals) - 2, hi = Math.max.apply(null, vals) + 2;
    var d = vals.map(function (v, i) { return (i ? 'L' : 'M') + ((i / (vals.length - 1)) * W).toFixed(1) + ' ' + (H - ((v - lo) / (hi - lo)) * H).toFixed(1); }).join('');
    return '<svg class="spark" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true"><path class="ln" d="' + d + '"/></svg>';
  }

  // One game in a list: result, opponent, details, accuracy and the review button.
  function gameRow(x, plat, reviews, meta) {
    var res = x.score === 1 ? 'w' : x.score === 0 ? 'l' : 'd';
    var rv = reviews[plat + ':' + x.id], side = x.color === 'white' ? 'w' : 'b';
    var eng = rv && rv.engine !== 'lichess' && rv.acc ? rv.acc[side] : null;
    var accHtml = x.acc != null ? '<b>' + fmtAcc(x.acc) + '</b><small>' + esc(siteName(plat)) + (eng != null ? ' · Elo Guard ' + fmtAcc(eng) : '') + '</small>'
      : eng != null ? '<b>' + fmtAcc(eng) + '</b><small>Elo Guard</small>' : x.variant ? '' : '<small>no accuracy yet</small>';
    return '<div class="grow"><span class="res ' + res + '" aria-label="' + { w: 'Win', l: 'Loss', d: 'Draw' }[res] + '">' + res.toUpperCase() + '</span>' +
      '<div class="who"><b>vs ' + esc(x.oppName) + ' (' + esc(x.opp) + ')</b><small>' + esc(meta.filter(Boolean).join(' · ')) + '</small></div>' +
      '<div class="acc">' + accHtml + '</div>' +
      (x.variant ? '<a class="btn ghost" href="' + esc(x.url) + '" target="_blank" rel="noopener">View game</a>' // the reviewer only knows standard chess
        : '<button type="button" class="btn ghost" data-review="' + esc(x.id) + '">' + (rv ? 'Open review' : 'Review') + '</button>') + '</div>';
  }

  function renderGames(an, g) {
    var el = $('p-games-list'), accEl = $('p-acc'), acc = state.account, tc = state.tc, btn = $('p-analyse');
    if (!acc) return;
    if (!an || !an.n) {
      accEl.innerHTML = '';
      el.innerHTML = '<p class="sub">' + (g && (g.loading || g.deep) ? 'Loading your games…' : 'No recent rated ' + esc(tc) + ' games.') + '</p>';
      btn.hidden = true;
      return;
    }
    var T = an.accuracy || { source: null, siteCount: 0 }, reviews = store.reviews();
    var src = T.source === 'site' ? siteName(acc.platform) + ' accuracy' : T.source === 'engine' ? 'Elo Guard engine accuracy' : null;
    accEl.innerHTML = src
      ? '<div class="acc-sum"><span>' + esc(src) + '</span><span>Last ' + T.recent.length + ' <b>' + Math.round(T.recentMean) + '%</b></span>' +
        (T.usual != null ? '<span>Usual <b>' + Math.round(T.usual) + '%</b></span>'
          : '<span class="fine">Your usual shows after ' + plural(8 - T.olderCount, 'more scored game') + ' before today</span>') +
        (T.today.n ? '<span>Today <b>' + Math.round(T.today.mean) + '%</b> in ' + plural(T.today.n, 'game') + '</span>' : '') +
        accSpark(T.recent) + '<span class="fine">latest scored game ' + esc(ago(T.latest)) + '</span></div>'
      : '<p class="sub">' + (acc.platform === 'lichess' ? 'Lichess only scores games that someone asked it to analyse, so most games have no accuracy yet. ' : '') +
        'Review a game, or analyse your last five with the engine, to start tracking your accuracy.</p>';
    var list = an.games.slice(-10).reverse();
    el.innerHTML = '<div class="glist">' + list.map(function (x) {
      return gameRow(x, acc.platform, reviews, [x.clock, x.color === 'white' ? 'White' : 'Black', ago(x.end), x.diff != null ? signed(x.diff) : '']);
    }).join('') + '</div>';
    el.onclick = function (e) {
      var b = e.target.closest('[data-review]');
      if (!b) return;
      var game = an.games.filter(function (x) { return x.id === b.dataset.review; })[0];
      if (game) openReview(game);
    };
    // Offer the batch where the site gives little (mostly Lichess), several recent games have no score,
    // or the engine trend still needs games for a baseline (and there are games left to score).
    var unscoredIn = function (gs) { return gs.filter(function (x) { return x.acc == null && !reviews[acc.platform + ':' + x.id]; }).length; };
    var needsBase = T.source === 'engine' && T.usual == null && unscoredIn(an.games.slice(-BATCH_WINDOW)) > 0;
    btn.hidden = !batch && T.siteCount >= 6 && unscoredIn(list) < 3 && !needsBase;
    btn.textContent = batch ? 'Stop analysing' : 'Analyse my last 5 games';
  }

  /* "Analyse my last 5 games": engine reviews of recent games that have no accuracy yet, one at a time. */
  var batch = null, BATCH_WINDOW = 30; // each click scores up to 5 unscored games among your latest 30
  function setBatchStatus(t) { $('p-analyse-status').textContent = t || ''; }
  function stopBatch(note) {
    if (!batch) return;
    batch.cancelled = true;
    if (batch.job) batch.job.cancel();
    batch = null;
    setBatchStatus(note || 'Stopped.');
    renderForm();
  }
  function analyseRecent() {
    if (batch) { stopBatch(); return; }
    var acc = state.account, an = analysisFor(state.tc);
    if (!acc || !an || !chessReady()) return;
    var reviews = store.reviews();
    var todo = an.games.slice(-BATCH_WINDOW).reverse().filter(function (g) { return g.acc == null && !reviews[acc.platform + ':' + g.id]; }).slice(0, 5);
    if (!todo.length) { setBatchStatus('Your recent games are already scored.'); return; }
    var b = batch = { cancelled: false, job: null };
    renderForm();
    var done = 0, t0 = performance.now();
    function next(i) {
      if (b.cancelled) return;
      if (i >= todo.length) {
        batch = null;
        setBatchStatus('Done: ' + plural(done, 'game') + ' scored in ' + Math.round((performance.now() - t0) / 1000) + ' s.');
        renderForm();
        return;
      }
      var g = todo[i];
      setBatchStatus('Game ' + (i + 1) + ' of ' + todo.length + ': reading the moves…');
      api.gameDetail(acc.platform, g, acc.username).then(function (d) {
        if (b.cancelled) return;
        var rep = EG.review.replay(d.moves, d.initialFen);
        if (!rep.moves.length || rep.moves.length < d.moves.length) return next(i + 1); // not replayable: skip it
        var s = d.server ? EG.review.fromServer(d.server, rep.moves.length, rep.end) : null;
        if (EG.review.serverComplete(s)) {
          saveReview(acc.platform + ':' + g.id, rep, s.evals, s.best, 'lichess', 0);
          done++;
          return next(i + 1);
        }
        return EG.engine.load(function (f, text) { if (!b.cancelled) setBatchStatus('Downloading the engine: ' + text); }).then(function () {
          if (b.cancelled) return;
          var s0 = performance.now();
          b.job = EG.review.analyse(rep, function (k, n) {
            if (!b.cancelled) setBatchStatus('Game ' + (i + 1) + ' of ' + todo.length + ' (vs ' + g.oppName + '): position ' + (k + 1) + ' of ' + n);
          });
          return b.job.promise.then(function (r) {
            if (b.cancelled) return;
            saveReview(acc.platform + ':' + g.id, rep, r.evals, r.best, ENGINE_TAG, performance.now() - s0);
            done++;
            renderForm();
            next(i + 1);
          });
        });
      }).catch(function (err) {
        if (b.cancelled || (err && err.message === 'cancelled')) return;
        batch = null;
        setBatchStatus('Stopped: ' + (err && err.kind ? errorText(err, acc.platform, acc.username) : (err && err.message) || 'something went wrong') + '.');
        renderForm();
      });
    }
    next(0);
  }

  function saveReview(gameKey, rep, evals, best, engine, ms) {
    var res = EG.review.classify(rep.moves, evals, best, 0);
    if (!res.complete) return res;
    store.saveReview(gameKey, {
      v: 1, ts: Date.now(), engine: engine, plies: rep.moves.length, ms: Math.round(ms || 0),
      acc: res.accuracy, counts: res.counts, evals: evals, best: best
    });
    return res;
  }

  /* ---------------- game review ---------------- */
  var rvBoard = null, rvTimer = null;

  /* ---------------- games tab: every game, newest first ---------------- */
  var SPEED = { ultraBullet: 'UltraBullet', bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rapid', classical: 'Classical', correspondence: 'Correspondence', daily: 'Daily' };
  var feed = null, feedPick = null, gamesScroll = 0; // the open feed; the player picked in the tab; where you were in the list
  function feedPlayers() {
    var list = (store.prefs().recent || []).filter(function (r) { return r && r.username && PN[r.platform]; });
    var acc = state.account;
    if (acc) list = [{ platform: acc.platform, username: acc.username }].concat(list);
    var seen = {};
    return list.filter(function (r) { var k = r.platform + ':' + r.username.toLowerCase(); r.k = k; return seen[k] ? false : (seen[k] = true); });
  }
  function runFeed(kind) {
    var f = feed;
    if (!f || f.busy) return;
    f.busy = kind;
    f.error = null;
    f.note = '';
    renderGamesTab();
    f.api[kind]().then(function (n) {
      if (kind === 'refresh') f.note = n ? plural(n, 'new game') : 'No new games';
      if (kind === 'refresh' || !f.checkedAt) f.checkedAt = Date.now();
    }, function (err) { f.error = err; }).then(function () {
      f.busy = null;
      f.list = f.api.games();
      if (feed === f && location.hash === '#games') renderGamesTab();
    });
  }
  function openGames() {
    var players = feedPlayers();
    var cur = players.filter(function (p) { return p.k === feedPick; })[0] || players[0];
    if (!cur) { feed = null; renderGamesTab(); return; }
    if (!feed || feed.k !== cur.k) {
      feed = { k: cur.k, platform: cur.platform, username: cur.username, api: api.feed(cur.platform, cur.username), list: [], busy: null, error: null, note: '', checkedAt: 0 };
      runFeed('more');
    } else renderGamesTab();
  }
  function dayName(t) {
    var days = Math.round((A.startOfDay(Date.now()) - A.startOfDay(t)) / DAY);
    return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : new Date(t).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  }
  function renderGamesTab() {
    var f = feed, players = feedPlayers();
    $('gm-empty').hidden = !!f;
    $('gm-panel').hidden = !f;
    $('gm-filters').hidden = !f;
    $('gm-refresh').hidden = !f;
    $('gm-status').textContent = '';
    if (!f) { $('gm-sub').textContent = 'Every game you’ve played on Lichess or Chess.com, in one list.'; return; }
    $('gm-sub').textContent = f.username + ' on ' + PN[f.platform] + ', every time control, rated and casual.';
    $('gm-who').innerHTML = players.map(function (p) { return '<option value="' + esc(p.k) + '">' + esc(p.username + ' · ' + PN[p.platform]) + '</option>'; }).join('');
    $('gm-who').value = f.k;
    $('gm-who-wrap').hidden = players.length < 2;

    // Time controls found so far; keep the chosen one even if this player hasn't any loaded.
    var tcSel = $('gm-tc'), tc = tcSel.value || 'all', have = {};
    f.list.forEach(function (x) { if (x.tc) have[x.tc] = 1; });
    if (tc !== 'all') have[tc] = 1;
    tcSel.innerHTML = '<option value="all">All time controls</option>' + Object.keys(SPEED).filter(function (k) { return have[k]; })
      .map(function (k) { return '<option value="' + k + '">' + SPEED[k] + '</option>'; }).join('');
    tcSel.value = tc;
    var res = $('gm-res').value;
    var list = f.list.filter(function (x) { return (tc === 'all' || x.tc === tc) && (res === 'all' || String(x.score) === res); });

    var btn = $('gm-refresh'), more = $('gm-more'), first = f.busy === 'more' && !f.list.length;
    btn.disabled = !!f.busy;
    btn.textContent = f.busy === 'refresh' ? 'Refreshing…' : 'Refresh';
    more.hidden = f.api.done() || first || (!f.list.length && !!f.error);
    more.disabled = !!f.busy;
    more.textContent = f.busy === 'more' ? 'Loading older games…' : 'Load older games';
    $('gm-status').textContent = [f.note, f.checkedAt ? 'checked ' + new Date(f.checkedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : ''].filter(Boolean).join(' · ');
    $('gm-err').hidden = !f.error;
    $('gm-err').textContent = f.error ? errorText(f.error, f.platform, f.username) : '';

    var w = 0, d = 0, l = 0;
    list.forEach(function (x) { if (x.score === 1) w++; else if (x.score === 0) l++; else d++; });
    $('gm-count').textContent = f.list.length ? (list.length === f.list.length ? plural(list.length, 'game') : list.length + ' of ' + plural(f.list.length, 'game')) +
      (f.api.done() ? '' : ' loaded') + ' · ' + w + 'W ' + d + 'D ' + l + 'L' : '';
    var reviews = store.reviews(), day = '', html = '';
    list.forEach(function (x) {
      var name = dayName(x.end);
      if (name !== day) { html += (day ? '</div>' : '') + '<h3 class="gday">' + esc(name) + '</h3><div class="glist">'; day = name; }
      html += gameRow(x, f.platform, reviews, [
        [x.variant ? x.variant.replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace(/^./, function (c) { return c.toUpperCase(); }) : '', SPEED[x.tc] || '', x.clock].filter(Boolean).join(' '),
        x.rated ? '' : 'Casual', x.color === 'white' ? 'White' : 'Black',
        new Date(x.end).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }), x.diff != null ? signed(x.diff) : '']);
    });
    $('gm-list').innerHTML = html ? html + '</div>'
      : first ? '<p class="loading"><span class="spin"></span>Loading your games…</p>'
      : f.list.length ? '<p class="sub">No games match among the ' + f.list.length + ' loaded.' + (f.api.done() ? '' : ' Older ones may.') + '</p>'
      : f.error ? '' : '<p class="sub">No finished games found.</p>';
  }

  // who: the player whose game it is, when it isn't the one on the Check page (Games tab).
  function openReview(game, who) {
    var acc = who || state.account;
    if (!acc || !game) return;
    if (batch) stopBatch('Paused so the engine can review the game you opened.');
    pauseReview();
    var rv = state.rv = {
      key: acc.platform + ':' + game.id, game: game, platform: acc.platform, username: acc.username, tc: game.tc || state.tc, from: who ? 'games' : null,
      ply: 0, orient: game.color === 'black' ? 'black' : 'white', mine: game.color === 'black' ? 'b' : 'w',
      detail: null, rep: null, evals: [], best: [], res: null, source: null, error: null, loading: true, progress: null, job: null
    };
    location.hash = '#review';
    api.gameDetail(acc.platform, game, acc.username).then(function (d) {
      if (state.rv !== rv) return;
      if (!chessReady()) throw new Error('The chess rules library didn’t load. Reload the page and try again.');
      rv.detail = d;
      rv.rep = EG.review.replay(d.moves, d.initialFen);
      if (!rv.rep.moves.length) throw new Error('This game has no moves to review.');
      if (rv.rep.moves.length < d.moves.length) {
        throw new Error('Move ' + (rv.rep.moves.length + 1) + ' (' + d.moves[rv.rep.moves.length].san + ') couldn’t be replayed, so this game can’t be reviewed.');
      }
      rv.loading = false;
      rv.bookPly = d.opening && d.opening.ply ? d.opening.ply : 0;
      var cached = store.review(rv.key);
      var s = d.server ? EG.review.fromServer(d.server, rv.rep.moves.length, rv.rep.end) : null;
      if (EG.review.serverComplete(s)) {
        rv.evals = s.evals; rv.best = s.best; rv.source = 'lichess';
        finishReview(rv);
      } else if (cached && cached.engine === ENGINE_TAG && cached.plies === rv.rep.moves.length) {
        rv.evals = cached.evals; rv.best = cached.best || []; rv.source = 'engine'; rv.ms = cached.ms;
        finishReview(rv);
      } else {
        rv.source = 'engine';
        runReviewEngine(rv);
      }
      if (!$('v-review').hidden) renderReview();
    }).catch(function (err) {
      if (state.rv !== rv) return;
      rv.loading = false;
      rv.error = err;
      if (!$('v-review').hidden) renderReview();
    });
  }

  function runReviewEngine(rv) {
    if (batch) stopBatch('Paused so the engine can finish the review you opened.'); // one engine user at a time
    rv.needsRun = false;
    rv.progress = { frac: 0, text: 'Starting the engine…' };
    renderProgress();
    EG.engine.load(function (frac, text) {
      if (state.rv !== rv || !rv.progress) return;
      rv.progress = { frac: frac, text: 'Downloading the engine (only the first time): ' + text };
      renderProgress();
    }).then(function () {
      if (state.rv !== rv || rv.needsRun) return;
      var t0 = performance.now();
      rv.job = EG.review.analyse(rv.rep, function (i, n, evals, best) {
        if (state.rv !== rv) return;
        rv.evals = evals;
        rv.best = best;
        rv.progress = { frac: (i + 1) / n, text: 'Analysing position ' + (i + 1) + ' of ' + n + ' with ' + EG.engine.NAME + ' (depth ' + EG.review.DEPTH + ')' };
        if (!rvTimer) rvTimer = setTimeout(function () { rvTimer = null; if (state.rv === rv && !$('v-review').hidden) { rv.res = EG.review.classify(rv.rep.moves, rv.evals, rv.best, rv.bookPly); renderReview(true); } }, 300);
      });
      return rv.job.promise.then(function (r) {
        if (state.rv !== rv) return;
        rv.job = null;
        rv.evals = r.evals;
        rv.best = r.best;
        rv.ms = performance.now() - t0;
        finishReview(rv);
        if (!$('v-review').hidden) renderReview();
      });
    }).catch(function (err) {
      if (state.rv !== rv || (err && err.message === 'cancelled')) return;
      rv.job = null;
      rv.progress = null;
      rv.error = err;
      if (!$('v-review').hidden) renderReview();
    });
  }

  function finishReview(rv) {
    rv.progress = null;
    rv.res = EG.review.classify(rv.rep.moves, rv.evals, rv.best, rv.bookPly);
    if (rv.res.complete) {
      store.saveReview(rv.key, {
        v: 1, ts: Date.now(), engine: rv.source === 'lichess' ? 'lichess' : ENGINE_TAG, plies: rv.rep.moves.length, ms: Math.round(rv.ms || 0),
        acc: rv.res.accuracy, counts: rv.res.counts, evals: rv.evals, best: rv.best
      });
      if (state.account && state.account.platform === rv.platform && state.view === 'profile') renderForm();
    }
  }

  // Leaving the review page stops the engine; coming back starts it again.
  function pauseReview() {
    var rv = state.rv;
    if (!rv || (!rv.job && !rv.progress)) return; // nothing running (a run still starting the engine counts)
    if (rv.job) rv.job.cancel();
    rv.job = null;
    rv.progress = null;
    rv.needsRun = true;
  }

  function evalText(e, long) {
    if (!e) return '';
    if (e.over) return e.over === 'draw' ? '½–½' : e.over === 'w' ? '1–0' : '0–1';
    if (e.mate != null) return long ? (e.mate > 0 ? 'White' : 'Black') + ' mates in ' + Math.abs(e.mate) : 'M' + Math.abs(e.mate);
    var v = (e.cp || 0) / 100;
    return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1);
  }

  // The strip above the board: reading, downloading, analysing (with Stop), stopped (Resume) or failed (Try again).
  function renderProgress() {
    var rv = state.rv, el = $('rv-progress'), btn = $('rv-cancel');
    var text = null, frac = 0, action = null;
    if (rv && rv.loading) text = 'Reading the game…';
    else if (rv && rv.progress) { text = rv.progress.text; frac = rv.progress.frac || 0; action = rv.job ? 'Stop' : null; }
    else if (rv && rv.rep && rv.error) { text = rv.error.kind ? errorText(rv.error, rv.platform, rv.username) : rv.error.message; action = 'Try again'; }
    else if (rv && rv.stopped) { text = 'Analysis stopped.'; action = 'Resume'; }
    el.hidden = !text;
    if (!text) return;
    $('rv-progress-t').textContent = text;
    $('rv-progress-bar').style.width = Math.round(frac * 100) + '%';
    btn.hidden = !action;
    btn.textContent = action || '';
  }
  function progressAction() {
    var rv = state.rv;
    if (!rv) return;
    if (rv.job) { pauseReview(); rv.needsRun = false; rv.stopped = true; renderReview(); return; }
    rv.error = null;
    rv.stopped = false;
    if (rv.rep) runReviewEngine(rv);
  }

  function renderReview(partial) {
    var rv = state.rv;
    $('rv-empty').hidden = !!rv;
    $('rv-head').hidden = !rv;
    $('rv-body').hidden = !rv;
    if (!rv) return;
    if (rv.needsRun && rv.rep && !rv.error) runReviewEngine(rv);
    renderProgress();
    var d = rv.detail, g = rv.game;
    $('rv-kicker').textContent = 'Game review · ' + (SPEED[rv.tc] || TCN[rv.tc] || '') + (g.clock ? ' ' + g.clock : '') + ' · ' + siteName(rv.platform) + ' · ' + when(g.end);
    if (!d) {
      $('rv-title').textContent = 'vs ' + g.oppName;
      $('rv-meta').textContent = rv.error ? '' : 'Loading the game…';
      $('rv-players').innerHTML = '';
      $('rv-moves').innerHTML = '';
      $('rv-comment').innerHTML = rv.error ? '<p class="err">' + esc(rv.error.kind ? errorText(rv.error, rv.platform, rv.username) : rv.error.message) + '</p>' : '';
      return;
    }
    var result = d.winner === 'white' ? '1–0' : d.winner === 'black' ? '0–1' : '½–½';
    $('rv-title').textContent = d.white.name + ' vs ' + d.black.name + ' · ' + result;
    $('rv-meta').textContent = [d.opening && d.opening.name, d.status ? String(d.status).replace(/^[a-z]/, function (c) { return c.toUpperCase(); }) : null, plural(Math.ceil(rv.rep.moves.length / 2), 'move')].filter(Boolean).join(' · ');
    var res = rv.res || EG.review.classify(rv.rep.moves, rv.evals, rv.best, rv.bookPly);
    rv.res = res;
    $('rv-players').innerHTML = ['w', 'b'].map(function (c) {
      var p = c === 'w' ? d.white : d.black, counts = res.counts[c] || {};
      var ours = res.accuracy[c];
      var site = p.acc != null && rv.source !== 'lichess' ? '<small>' + esc(d.siteName) + ' ' + esc(fmtAcc(p.acc)) + '</small>' : '';
      return '<div class="rvp' + (c === rv.mine ? ' me' : '') + '"><div class="rvp-h"><span><i class="' + (c === 'w' ? 'wh' : 'bl') + '"></i>' + esc(p.name) + (p.rating ? ' (' + esc(p.rating) + ')' : '') + '</span><span>' + (c === rv.mine ? 'You' : '') + '</span></div>' +
        '<div class="rvp-acc">' + (ours != null ? fmtAcc(ours) + '%' : '…') + site + '</div>' +
        '<div class="chips">' + EG.review.LABELS.filter(function (l) { return counts[l]; }).map(function (l) {
          return '<span class="chip2 lbl-' + l + '"><i></i>' + counts[l] + ' ' + LABEL_NAME[l].toLowerCase() + '</span>';
        }).join('') + '</div></div>';
    }).join('');
    var html = '';
    res.moves.forEach(function (m, i) {
      if (m.color === 'w' || i === 0) html += '<li class="no">' + Math.ceil(m.ply / 2) + '.</li>' + (m.color === 'b' ? '<li></li>' : '');
      html += '<li><button type="button" class="mv' + (m.label ? ' lbl-' + m.label : '') + (rv.ply === m.ply ? ' on' : '') + '" data-ply="' + m.ply + '"><i></i>' + esc(m.san) + (EG.review.GLYPH[m.label] ? '<b>' + EG.review.GLYPH[m.label] + '</b>' : '') + '</button></li>';
    });
    $('rv-moves').innerHTML = html;
    $('rv-source').textContent = rv.source === 'lichess'
      ? 'Evaluations from Lichess’s own analysis of this game. Accuracy and labels use Lichess’s published method.'
      : 'Evaluations by ' + EG.engine.NAME + ' in your browser at depth ' + EG.review.DEPTH + (rv.ms ? ', in ' + Math.round(rv.ms / 100) / 10 + ' s' : '') +
        '. Accuracy and labels use Lichess’s published method. ' + (rv.platform === 'chesscom'
          ? 'Chess.com uses its own method, so its figure (beside each player, when it has one) is usually lower: by about 10 points on average in our tests.'
          : 'In our tests its accuracy read a few points higher than Lichess’s own analysis of the same games.');
    renderMoments();
    showPly(rv.ply, false);
  }

  function renderMoments() {
    var rv = state.rv, res = rv.res;
    var mine = res.moves.filter(function (m) { return m.color === rv.mine && /inaccuracy|mistake|blunder/.test(m.label || ''); })
      .sort(function (a, b) { return (b.loss || 0) - (a.loss || 0); }).slice(0, 3);
    $('rv-moments').innerHTML = !res.complete ? '<p class="sub">These appear when the analysis finishes.</p>'
      : !mine.length ? '<p class="sub">No inaccuracies, mistakes or blunders from you in this game.</p>'
      : '<div class="moments">' + mine.map(function (m) {
        return '<div class="moment"><div><span class="lbl lbl-' + m.label + '"><i></i><b>' + esc(moveName(m)) + '</b></span> · ' + LABEL_NAME[m.label].toLowerCase() +
          '<small>Your winning chances ' + Math.round(m.winBefore) + '% → ' + Math.round(m.winAfter) + '%' + (m.best ? '. Better was ' + esc(bestSan(m)) : '') + '.</small></div>' +
          '<button type="button" class="btn ghost" data-ply="' + m.ply + '">Show</button></div>';
      }).join('') + '</div>';
  }

  function moveName(m) { return Math.ceil(m.ply / 2) + (m.color === 'w' ? '. ' : '… ') + m.san; }
  // The better move as UCI. Lichess may write castling as king-takes-rook (e1h1): make it e1g1.
  function bestUci(m) {
    var u = m.best;
    if (!u || !chessReady()) return u;
    try {
      var c = new root.Chess(state.rv.rep.positions[m.ply - 1]);
      var p = c.get(u.slice(0, 2)), q = c.get(u.slice(2, 4));
      if (p && q && p.type === 'k' && q.type === 'r' && p.color === q.color) u = u.slice(0, 2) + (u.charAt(2) === 'h' ? 'g' : 'c') + u.charAt(3);
    } catch (e) { /* keep it as given */ }
    return u;
  }
  function bestSan(m) {
    var u = bestUci(m);
    if (!u || !chessReady()) return '';
    try {
      var c = new root.Chess(state.rv.rep.positions[m.ply - 1]);
      var mv = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u.charAt(4) || undefined });
      return mv ? mv.san : u;
    } catch (e) { return u; }
  }

  function showPly(ply, animate) {
    var rv = state.rv;
    if (!rv || !rv.rep) return;
    var n = rv.rep.moves.length;
    ply = Math.max(0, Math.min(n, ply));
    rv.ply = ply;
    var c = new root.Chess(rv.rep.positions[ply]);
    rvBoard.setOrientation(rv.orient);
    rvBoard.setPosition(EG.Board.fromChess(c), animate);
    rvBoard.clearMarks();
    rvBoard.clearArrows();
    var m = ply ? rv.res.moves[ply - 1] : null;
    if (m) rvBoard.setLastMove(m.uci.slice(0, 2), m.uci.slice(2, 4));
    var ksq = null;
    if (c.in_check()) {
      var b = c.board();
      for (var r = 0; r < 8; r++) for (var f = 0; f < 8; f++) { var p = b[r][f]; if (p && p.type === 'k' && p.color === c.turn()) ksq = 'abcdefgh'[f] + (8 - r); }
    }
    rvBoard.setCheck(ksq);
    if (m && m.best && /inaccuracy|mistake|blunder/.test(m.label || '')) { var bu = bestUci(m); rvBoard.arrow(bu.slice(0, 2), bu.slice(2, 4), 'best'); }
    // evaluation bar (White at the bottom unless the board is flipped)
    var e = rv.evals[ply], bar = $('rv-evalbar');
    bar.classList.toggle('flip', rv.orient === 'black');
    var cp = EG.review.asCp(e), w = cp == null ? 50 : EG.review.winPct(cp);
    bar.firstChild.style.height = w + '%';
    var span = bar.lastChild;
    span.textContent = evalText(e);
    span.className = w < 50 ? 'top' : '';
    // comment
    var who = m && (m.color === rv.mine ? 'Your' : 'Their');
    var html;
    if (!m) html = '<h3>Starting position</h3><p>Step through the game with the arrows, your arrow keys, the move list or the graph.</p>';
    else if (!m.label) html = '<h3>' + esc(moveName(m)) + '</h3><p>' + (rv.error ? 'Not analysed.' : 'Analysing…') + '</p>';
    else {
      var lbl = LABEL_NAME[m.label];
      html = '<h3><span class="lbl lbl-' + m.label + '"><i></i></span>' + esc(moveName(m)) + (EG.review.GLYPH[m.label] || '') + ' · ' + esc(lbl.toLowerCase()) + '</h3><p>' +
        (m.label === 'book' ? 'A known opening move.' : m.label === 'forced' ? 'The only legal move.' :
          who + ' winning chances ' + Math.round(m.winBefore) + '% → ' + Math.round(m.winAfter) + '%.' + (m.best && /inaccuracy|mistake|blunder/.test(m.label) ? ' Better was ' + esc(bestSan(m)) + ' (green arrow).' : '')) +
        ' Evaluation ' + esc(evalText(e, true)) + '.' + clockText(m) + '</p>';
    }
    $('rv-comment').innerHTML = html;
    document.querySelectorAll('#rv-moves .mv').forEach(function (bt) { bt.classList.toggle('on', +bt.dataset.ply === ply); });
    // Keep the current move visible by scrolling the list itself, never the page (phones).
    var on = document.querySelector('#rv-moves .mv.on'), list = $('rv-moves');
    if (on && list.scrollHeight > list.clientHeight) {
      var lr = list.getBoundingClientRect(), br = on.getBoundingClientRect();
      if (br.top < lr.top) list.scrollTop -= lr.top - br.top + 6;
      else if (br.bottom > lr.bottom) list.scrollTop += br.bottom - lr.bottom + 6;
    }
    drawGraph();
  }

  function clockText(m) {
    var rv = state.rv;
    if (m.clock == null) return '';
    var prev = m.ply > 2 ? rv.rep.moves[m.ply - 3] : null;
    var inc = rv.game.clock ? +String(rv.game.clock).split('+')[1] || 0 : 0;
    var spent = prev && prev.clock != null ? Math.max(0, prev.clock - m.clock + inc) : null;
    return ' Clock ' + secs(m.clock) + (spent != null ? ', ' + secs(spent) + ' spent' : '') + '.';
  }

  function drawGraph() {
    var rv = state.rv, el = $('rv-graph');
    if (!rv || !rv.rep || el.offsetParent === null) return;
    var W = Math.max(200, el.clientWidth), H = el.clientHeight || 160, n = rv.rep.moves.length || 1;
    var pts = [];
    for (var i = 0; i <= n; i++) {
      var cp = EG.review.asCp(rv.evals[i]);
      if (cp == null) break;
      pts.push([(i / n) * W, H - (EG.review.winPct(cp) / 100) * H]);
    }
    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Winning chances through the game">';
    if (pts.length > 1) svg += '<path d="M0 ' + H + 'L' + pts.map(function (p) { return p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join('L') + 'L' + pts[pts.length - 1][0].toFixed(1) + ' ' + H + 'Z" fill="#f3ede4"/>';
    svg += '<line x1="0" y1="' + H / 2 + '" x2="' + W + '" y2="' + H / 2 + '" stroke="#9b9188" stroke-opacity=".6" stroke-dasharray="4 4"/>';
    rv.res.moves.forEach(function (m) {
      if (!/inaccuracy|mistake|blunder/.test(m.label || '') || !pts[m.ply]) return;
      svg += '<circle cx="' + pts[m.ply][0].toFixed(1) + '" cy="' + pts[m.ply][1].toFixed(1) + '" r="5" fill="var(--l-' + m.label + ')" stroke="#2b2622" stroke-width="1.5"/>';
    });
    var cx = (rv.ply / n) * W;
    svg += '<line x1="' + cx.toFixed(1) + '" y1="0" x2="' + cx.toFixed(1) + '" y2="' + H + '" stroke="var(--rest)" stroke-width="2"/></svg>';
    el.innerHTML = svg;
  }

  /* ---------------- history ---------------- */
  // Players and time controls with saved checks, most recently checked first.
  function historyGroups(all) {
    var by = {};
    all.forEach(function (x) {
      if (!x || typeof x.account !== 'string' || typeof x.tc !== 'string') return;
      var k = x.account + '|' + x.tc;
      var g = by[k] || (by[k] = { key: k, account: x.account, tc: x.tc, username: x.username, platform: x.platform, n: 0, last: -1 });
      g.n++;
      if ((+x.ts || 0) >= g.last) { g.last = +x.ts || 0; g.username = x.username || g.username; g.platform = x.platform || g.platform; }
    });
    return Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return b.last - a.last; });
  }
  function groupName(g) { return (g.username || 'Player') + ' · ' + (PN[g.platform] || g.platform || '') + ' ' + (TCN[g.tc] || g.tc); }

  var trendChart = null;
  function renderTrends(all, cur) {
    var sub = $('h-trends-sub'), box = $('h-trend');
    if (!trendChart && EG.trends) trendChart = EG.trends.create(box);
    box.hidden = true;
    if (!trendChart) { sub.textContent = 'The trend charts didn’t load. Reload the page to try again.'; return; }
    if (!cur) {
      sub.textContent = all.length ? 'Pick one player and time control above: each is compared with its own baseline.' : 'Your trends appear here once you have two checks for a player and time control.';
      return;
    }
    var checks;
    try { checks = EG.trends.series(all, cur.account, cur.tc); } catch (e) { checks = []; }
    if (checks.length < 2) {
      sub.innerHTML = esc((checks.length ? 'One check so far for ' : 'No checks yet for ') + groupName(cur) + '. Trends appear after your second check, so ') +
        '<a href="#check">run one</a> before your next session.';
      return;
    }
    sub.textContent = 'One column per check for ' + groupName(cur) + ', oldest on the left. Higher is better for readiness and tactics; for reflexes, lower is faster. Hover, tap or use the arrow keys to read a check. The table below lists every number.';
    box.hidden = false;
    try { trendChart.set({ checks: checks, base: EG.trends.baselines(all, cur.account, cur.tc) }); }
    catch (e) { box.hidden = true; sub.textContent = 'The trend charts couldn’t be drawn from your saved checks.'; }
  }

  function renderHistory() {
    // Saved checks from every version of Elo Guard; anything unreadable is left out rather than breaking the page.
    var all = store.history().filter(function (x) {
      return x && typeof x === 'object' && typeof x.ts === 'number' && isFinite(x.ts) && typeof x.score === 'number' && isFinite(x.score);
    });
    var groups = historyGroups(all), f = state.histFilter;
    // Default to the most recently checked player; "all" stays only if you picked it.
    if (f !== 'all' && !groups.some(function (g) { return g.key === f; })) f = groups.length ? groups[0].key : null;
    state.histFilter = f;
    var cur = f && f !== 'all' ? groups.filter(function (g) { return g.key === f; })[0] : null;
    $('h-filter').hidden = groups.length < 2;
    $('h-who').innerHTML = groups.map(function (g) {
      return '<option value="' + esc(g.key) + '">' + esc(groupName(g) + ' (' + plural(g.n, 'check') + ')') + '</option>';
    }).join('') + '<option value="all">' + esc('All players and time controls (' + plural(all.length, 'check') + ')') + '</option>';
    $('h-who').value = f || 'all';
    var h = (cur ? all.filter(function (x) { return x && x.account === cur.account && x.tc === cur.tc; }) : all).slice().reverse();
    var scope = cur ? ' <small>' + esc(groupName(cur)) + '</small>' : groups.length > 1 ? ' <small>all players</small>' : '';
    try { renderTrends(all, cur); } catch (e) { $('h-trend').hidden = true; }
    var withOut = h.filter(function (x) {
      var o = x.outcome;
      return o && o.games > 0 && isFinite(o.net) && isFinite(o.score) && isFinite(o.expected);
    });
    function group(list) {
      var g = 0, net = 0, sc = 0, ex = 0;
      list.forEach(function (x) { g += x.outcome.games; net += x.outcome.net; sc += x.outcome.score; ex += x.outcome.expected; });
      return { checks: list.length, games: g, perGame: g ? net / g : 0, vs: g ? (sc - ex) / g : 0 };
    }
    var cleared = group(withOut.filter(function (x) { return x.verdict === 'go'; }));
    var warned = group(withOut.filter(function (x) { return x.verdict !== 'go'; }));
    function card(title, gr) {
      if (!gr.checks) return '<div><strong>' + title + '</strong><b>—</b><span>No games played after these verdicts yet.</span></div>';
      return '<div><strong>' + title + '</strong><b class="' + (gr.perGame >= 0 ? 'pos' : 'neg') + '">' + (gr.perGame >= 0 ? '+' : '−') + Math.abs(gr.perGame).toFixed(1) + '</b><span>points per game · ' +
        plural(gr.games, 'game') + ' after ' + plural(gr.checks, 'check') + ' · ' + A.pct(gr.vs) + ' vs expected score</span></div>';
    }
    $('h-calib').innerHTML = '<h2>Did the verdicts hold?' + scope + '</h2>' +
      (withOut.length
        ? '<div class="calib">' + card('After “play rated”', cleared) + card('After a warning', warned) + '</div><p class="fine">Rated games played within three hours of each check, or until your next check if that came sooner, so no game counts twice. Updated when you load that player here. Small samples swing a lot.</p>'
        : '<p class="sub">Play some rated games after a check, then open that player here again. This fills in with what actually happened to your rating after each verdict.</p>');
    if (!h.length) {
      $('h-list').innerHTML = '<h2>All checks</h2><p class="empty">No checks yet. <a href="#check">Run your first one.</a></p>';
      return;
    }
    $('h-list').innerHTML = '<h2>' + (cur ? 'Checks' : 'All checks') + ' <small>' + h.length + '</small></h2><div class="scroll"><table class="stack"><thead><tr><th>When</th><th>Player</th><th>Verdict</th><th>Tactics</th><th>Reflex</th><th>Afterwards</th></tr></thead><tbody>' +
      h.map(function (x) {
        var v = S.VERDICTS.filter(function (d) { return d.key === x.verdict; })[0] || S.VERDICTS[3];
        var after = !x.outcome ? 'not checked yet' : x.outcome.games ? plural(x.outcome.games, 'game') + ', ' + signed(x.outcome.net) : x.outcome.final ? 'no games' : 'pending';
        return '<tr><td>' + esc(when(x.ts)) + '</td><td>' + esc(x.username) + ' · ' + esc(PN[x.platform] || '') + ' ' + esc(TCN[x.tc] || '') + ' ' + esc(x.rating) + '</td>' +
          '<td><span class="vd ' + esc(x.verdict) + '">' + esc((x.kind === 'mini' ? 'Quick · ' : x.kind === 'instant' ? 'Instant · ' : '') + x.score + ' · ' + v.short) + '</span></td>' +
          '<td>' + (x.tactics ? esc(x.tactics.rHat) + ' (' + esc(signed(x.tactics.rHat - x.tactics.ref)) + ')' : '—') + '</td>' +
          '<td>' + (x.reflex && x.reflex.median ? esc(x.reflex.median) + ' ms' : '—') + '</td><td>' + esc(after) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function renderHow() {
    var w = S.WEIGHTS, rows = ['tactics', 'speed', 'reflex', 'form', 'checkin'], names = { tactics: 'Tactics', speed: 'Speed', reflex: 'Reflex', form: 'Form', checkin: 'Check-in' };
    $('how-weights').innerHTML = '<thead><tr><th>Signal</th>' + TCS.map(function (t) { return '<th>' + TCN[t] + '</th>'; }).join('') + '</tr></thead><tbody>' +
      rows.map(function (r) { return '<tr><td>' + names[r] + '</td>' + TCS.map(function (t) { return '<td>' + Math.round(w[t][r] * 100) + '%</td>'; }).join('') + '</tr>'; }).join('') + '</tbody>';
  }

  /* ---------------- wiring ---------------- */
  function init() {
    var knight = EG.pieceUrl('bN');
    document.querySelectorAll('.logo').forEach(function (l) { l.style.backgroundImage = knight; });
    var fav = document.createElement('link');
    fav.rel = 'icon';
    fav.href = EG.guard.iconUrl('ok'); // the guard recolours it orange or red when you hit a limit
    document.head.appendChild(fav);

    // Hero: Morphy's Opera Game (1858), just before 16.Qb8+!!
    heroBoard = new EG.Board($('hero-board'));
    if (chessReady()) {
      var opera = new root.Chess('4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 1 16');
      heroBoard.setPosition(EG.Board.fromChess(opera), false);
    } else {
      heroBoard.setPosition({ e8: 'bK', f8: 'bB', h8: 'bR', a7: 'bP', d7: 'bN', f7: 'bP', g7: 'bP', h7: 'bP', e6: 'bQ', e5: 'bP', g5: 'wB', e4: 'wP', b3: 'wQ', a2: 'wP', b2: 'wP', c2: 'wP', f2: 'wP', g2: 'wP', h2: 'wP', c1: 'wK', d1: 'wR' }, false);
    }
    heroBoard.arrow('b3', 'b8', 'good');
    dial($('hero-dial'), 72, false);

    board = new EG.Board($('board'), {
      canMove: function (sq) { return mode === 'puzzle' && pz && !pz.done && !pz.waiting && board.pieces[sq] && board.pieces[sq].charAt(0) === pz.chess.turn(); },
      dests: function (sq) { return pz ? uniq(pz.chess.moves({ square: sq, verbose: true }).map(function (m) { return m.to; })) : []; },
      onMove: function (from, to, promo) { if (mode === 'puzzle') userMove(from, to, promo); },
      onTap: function (sq, e) { if (mode === 'reflex' && rx) rx.tap(sq, e); }
    });

    var prefs = store.prefs();
    if (prefs.platform) setPlatform(prefs.platform);
    if (prefs.username) $('username').value = prefs.username;
    renderRecent();

    $('connect').addEventListener('submit', function (e) { e.preventDefault(); connect(platform(), $('username').value); });
    $('p-change').onclick = function () { go('home'); $('username').select(); };
    $('p-refresh').onclick = function () {
      var acc = state.account;
      if (!acc) return;
      var btn = $('p-refresh');
      btn.disabled = true;
      api.account(acc.platform, acc.username).then(function (fresh) {
        state.account = fresh;
        if (!fresh.ratings[state.tc]) state.tc = defaultTc(fresh);
        state.games = {};
        renderProfile();
        loadGames(state.tc, true);
      }).catch(function (err) { alertForm(errorText(err, acc.platform, acc.username)); })
        .then(function () { btn.disabled = false; });
    };
    $('gm-refresh').onclick = function () { runFeed('refresh'); };
    $('gm-more').onclick = function () { runFeed('more'); };
    $('gm-tc').onchange = $('gm-res').onchange = renderGamesTab;
    $('gm-who').onchange = function () { feedPick = this.value; $('gm-tc').value = 'all'; openGames(); };
    $('gm-list').onclick = function (e) {
      var b = e.target.closest('[data-review]');
      var game = b && feed && feed.list.filter(function (x) { return x.id === b.dataset.review; })[0];
      if (!game) return;
      gamesScroll = root.scrollY;
      openReview(game, { platform: feed.platform, username: feed.username });
    };
    $('p-tcs').addEventListener('change', function (e) {
      if (e.target.name !== 'tc') return;
      state.tc = e.target.value;
      document.querySelectorAll('#p-tcs .tc').forEach(function (l) { l.classList.toggle('on', l.querySelector('input').checked); });
      var all = store.prefs().tcs || {};
      all[key(state.account)] = state.tc;
      store.setPrefs({ tcs: all });
      loadGames(state.tc);
      renderStart();
      prefetchPuzzles();
    });
    document.querySelectorAll('input[name="len"]').forEach(function (i) {
      i.addEventListener('change', function () { renderStart(); prefetchPuzzles(); });
    });
    $('r-stop').addEventListener('change', saveRules);
    $('r-losses').addEventListener('change', saveRules);
    $('r-minutes').addEventListener('change', saveRules);
    $('p-start-btn').onclick = function () { startCheck(); };
    $('p-quick').onclick = function () { startCheck(null, true); };
    $('p-guard-btn').onclick = function () {
      var gs = EG.guard.state();
      if (gs && state.account && gs.accountKey === key(state.account) && gs.tc === state.tc) location.hash = '#guard';
      else startGuard();
    };
    $('r-guard').onclick = function () { startGuard(state.result ? state.result.entry.tc : null); };

    // Session guard page
    $('g-now').onclick = function () { EG.guard.unlockAudio(); EG.guard.poll(); };
    $('g-stop').onclick = function () { EG.guard.stop(); renderGuard(); renderResume(); };
    $('g-notify').onclick = function () { EG.guard.askNotify().then(renderNotifyState); };
    $('g-sound').addEventListener('change', function (e) { EG.guard.setSound(e.target.checked); });
    $('g-test').onclick = function () {
      var shown = EG.guard.test(), s = EG.guard.notifyState(), tip = $('g-tip');
      tip.dataset.msg = '1';
      tip.textContent = shown ? 'Test notification sent' + (EG.guard.sound() ? ' with a tone.' : '.') :
        s === 'granted' ? 'Your browser didn’t show the notification. On phones, notifications from web pages often need the site installed.' :
          'Notifications are off, so only the tone played' + (EG.guard.sound() ? '.' : ' (and sound is off too).');
      setTimeout(function () { delete tip.dataset.msg; renderGuard(); }, 6000);
    };
    $('g-edit').onclick = function () { state.scrollTo = 'p-guard'; };
    EG.guard.subscribe(function () {
      renderPill();
      if (!$('v-guard').hidden) renderGuard();
      if (state.view === 'profile' && state.account) renderGuardPanel();
    });
    renderResume();

    // Recent games and game review
    $('p-analyse').onclick = analyseRecent;
    rvBoard = new EG.Board($('rv-board'));
    // Go to a move the user picked, with its sound (redraws and flips stay silent).
    function visit(ply, animate) {
      var rv = state.rv;
      if (!rv || !rv.rep) return;
      var was = rv.ply;
      showPly(ply, animate);
      if (rv.ply !== was) EG.sfx.move(rv.ply ? rv.rep.moves[rv.ply - 1].san : '');
    }
    function step(d) { var rv = state.rv; if (rv && rv.rep) visit(rv.ply + d, d === 1); }
    $('rv-first').onclick = function () { visit(0, false); };
    $('rv-prev').onclick = function () { step(-1); };
    $('rv-next').onclick = function () { step(1); };
    $('rv-last').onclick = function () { if (state.rv && state.rv.rep) visit(state.rv.rep.moves.length, false); };
    $('rv-flip').onclick = function () { var rv = state.rv; if (!rv) return; rv.orient = rv.orient === 'white' ? 'black' : 'white'; showPly(rv.ply, false); };
    $('rv-cancel').onclick = progressAction;
    $('rv-moves').addEventListener('click', function (e) { var b = e.target.closest('[data-ply]'); if (b) visit(+b.dataset.ply, false); });
    $('rv-moments').addEventListener('click', function (e) { var b = e.target.closest('[data-ply]'); if (b) { visit(+b.dataset.ply, false); $('rv-board').scrollIntoView({ block: 'center', behavior: 'smooth' }); } });
    $('rv-graph').addEventListener('click', function (e) {
      var rv = state.rv;
      if (!rv || !rv.rep) return;
      var r = this.getBoundingClientRect();
      visit(Math.round(((e.clientX - r.left) / r.width) * rv.rep.moves.length), false);
    });
    var graphResize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(function () { drawGraph(); }) : null;
    if (graphResize) graphResize.observe($('rv-graph'));
    root.addEventListener('keydown', function (e) {
      if ($('v-review').hidden || !state.rv || !state.rv.rep || /input|textarea|select/i.test((e.target && e.target.tagName) || '')) return;
      if (e.key === 'ArrowLeft') { step(-1); e.preventDefault(); }
      else if (e.key === 'ArrowRight') { step(1); e.preventDefault(); }
      else if (e.key === 'Home') { visit(0, false); e.preventDefault(); }
      else if (e.key === 'End') { visit(state.rv.rep.moves.length, false); e.preventDefault(); }
    });
    $('t-checkin-next').onclick = startReflexStep;
    $('t-cancel').onclick = function () { abortCheck(); go('profile'); };
    $('r-again').onclick = function () {
      go('profile');
      loadGames(state.tc, true);
    };
    $('r-warm').onclick = startWarmup;
    $('dr-grid').addEventListener('click', function (e) { var b = e.target.closest('[data-drill]'); if (b) startDrill(b.dataset.drill); });
    $('dr-levels').addEventListener('change', function (e) { var d = store.drills(); d.start = +e.target.value; store.setDrills(d); });
    // A drill runs at #check, so a click on Check or the logo changes no address: leave the drill here.
    document.addEventListener('click', function (e) {
      if (state.drill && state.view === 'test' && e.target.closest && e.target.closest('a[href="#check"]')) { abortCheck(); route(); }
    });

    var clearArmed = null;
    $('h-clear').onclick = function () {
      var b = $('h-clear'), signedIn = !!(EG.sync && EG.sync.state().user);
      if (!clearArmed) {
        b.textContent = signedIn ? 'Click again to delete everything, here and online' : 'Click again to delete everything';
        clearArmed = setTimeout(function () { clearArmed = null; b.textContent = 'Delete all saved data'; }, 4000);
        return;
      }
      clearTimeout(clearArmed);
      clearArmed = null;
      store.clearAll(); // when signed in, js/sync.js empties the online copy too
      b.textContent = 'Delete all saved data';
      $('h-status').textContent = signedIn
        ? 'Deleted from this browser. Deleting your online copy…'
        : 'All saved checks, players and rules deleted from this browser.';
      if (signedIn) {
        EG.sync.clearing().then(function (done) {
          $('h-status').textContent = done
            ? 'All saved checks, players and rules deleted, from this browser and your online copy.'
            : 'Deleted from this browser. Your online copy couldn’t be reached yet; Elo Guard will finish deleting it the next time it connects.';
        });
      }
      renderHistory();
      renderRecent();
    };
    // Synced data arrived from your online copy (another device added checks, say): redraw what's on
    // screen, but never in the middle of a check, and not over rules you're typing.
    root.addEventListener('eg:data', function () {
      renderRecent();
      var p = store.prefs();
      if (state.view === 'home' && !$('username').value && p.username) { if (p.platform) setPlatform(p.platform); $('username').value = p.username; }
      var h = location.hash.slice(1);
      if (h === 'history') renderHistory();
      else if (h === 'games') openGames();
      else if (state.view === 'profile' && state.account && h !== 'review' && h !== 'guard') {
        var typing = document.activeElement && /^r-/.test(document.activeElement.id || '');
        if (!typing) renderStart();
        renderForm();
      }
    });
    $('h-who').addEventListener('change', function () { state.histFilter = this.value; renderHistory(); });
    $('h-copy').onclick = function () {
      var txt = JSON.stringify(store.history(), null, 2);
      var done = function () { $('h-status').textContent = 'Copied ' + plural(store.history().length, 'check') + ' to the clipboard.'; };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, function () { $('h-status').textContent = 'Your browser blocked clipboard access.'; });
      else $('h-status').textContent = 'Your browser blocked clipboard access.';
    };
    document.querySelectorAll('[data-jump]').forEach(function (a) {
      a.addEventListener('click', function (e) {
        e.preventDefault();
        var t = $(a.dataset.jump);
        if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden && rx && rx.running) {
        stopReflex();
        board.clear();
        side('<h2>Drill paused</h2><p>The tab went to the background, so the timing would be off. Start again when you’re ready.</p><button type="button" class="btn primary" id="rx-go">Restart the drill</button>');
        $('rx-go').onclick = runReflex;
      }
    });
    root.addEventListener('hashchange', route);
    root.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && board && board.promoOpen) board.closePromo(null);
    });
    route();
  }
  function alertForm(msg) {
    var el = $('p-form');
    var p = document.createElement('p');
    p.className = 'err';
    p.textContent = msg;
    el.insertBefore(p, el.children[1] || null);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
