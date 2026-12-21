/* Elo Guard — live session guard.
 * While this tab stays open it re-reads your newest rated games about once a minute,
 * re-runs the form analysis and alerts you (browser notification, sound, tab title
 * and tab icon) the moment one of your stop rules trips. No server: it uses the same
 * public Lichess / Chess.com endpoints as the rest of the site. */
(function (root) {
  'use strict';
  var EG = (root.EG = root.EG || {});
  var POLL_MS = 60000, BACKOFF_MS = 120000;
  var RANK = { ok: 0, warn: 1, stop: 2 };
  var WARN_IDS = ['tilt2', 'down', 'long']; // below a stop, these are worth an alert

  /* ---------- pure decisions (tested in isolation) ---------- */

  // The guard's headline for an analysis.
  function status(an) {
    if (!an) return { level: 'ok', id: 'none', title: 'Watching', detail: '' };
    var stop = an.flags.filter(function (f) { return f.level === 'stop'; })[0];
    if (stop) return { level: 'stop', id: stop.id, title: stop.title, detail: stop.detail };
    for (var i = 0; i < WARN_IDS.length; i++) {
      var id = WARN_IDS[i];
      var w = an.flags.filter(function (f) { return f.id === id; })[0];
      if (w) return { level: 'warn', id: w.id, title: w.title, detail: w.detail };
    }
    return { level: 'ok', id: 'clear', title: 'All clear', detail: 'Nothing close to your limits.' };
  }

  // The conditions that can raise an alert: every stop rule, plus the "careful" ones.
  function alertable(an) {
    if (!an) return [];
    return an.flags.filter(function (f) { return f.level === 'stop' || WARN_IDS.indexOf(f.id) >= 0; });
  }

  /* Alert when a condition first appears (or comes back after clearing), and for every
   * game played while a stop rule holds. `known` = ids already alerted and still present.
   * Never on the first look: you're watching the screen when you start the guard. */
  function decide(known, an, newGames, firstLook) {
    var present = alertable(an), ids = present.map(function (f) { return f.id; });
    var fresh = present.filter(function (f) { return !known[f.id]; });
    fresh.sort(function (a, b) { return RANK[b.level] - RANK[a.level]; });
    var stopNow = present.filter(function (f) { return f.level === 'stop'; })[0];
    var next = {};
    ids.forEach(function (id) { next[id] = true; });
    if (firstLook) return { alert: null, known: next };
    if (fresh.length) return { alert: { flag: fresh[0], playedOn: false }, known: next };
    if (stopNow && newGames > 0) return { alert: { flag: stopNow, playedOn: true }, known: next };
    return { alert: null, known: next };
  }

  /* ---------- tab icon, sound, notifications ---------- */
  var ICON_BG = { ok: '#efd9b6', warn: '#e2711d', stop: '#cc3a2d' };
  function iconUrl(level) {
    var inner = EG.pieceSvg ? EG.pieceSvg('bN').replace(/^<svg[^>]*>|<\/svg>$/g, '') : '';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 45 45"><rect width="45" height="45" rx="10" fill="' + (ICON_BG[level] || ICON_BG.ok) + '"/>' +
      '<svg x="3" y="2" width="39" height="39" viewBox="0 0 45 45">' + inner + '</svg></svg>');
  }

  var actx = null;
  var soundOn = true;
  try { soundOn = EG.store ? EG.store.prefs().guardSound !== false : true; } catch (e) { /* ignore */ }

  // Browsers only allow audio after a click, so this runs inside the click that starts the guard.
  function unlockAudio() {
    try {
      var AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return;
      if (!actx) actx = new AC();
      if (actx.state === 'suspended') actx.resume();
    } catch (e) { actx = null; }
  }
  function beep(level) {
    if (!actx || !soundOn) return;
    try {
      var t = actx.currentTime + 0.02;
      var tones = level === 'stop' ? [880, 622, 880, 622] : [740, 740];
      tones.forEach(function (f) {
        var o = actx.createOscillator(), v = actx.createGain();
        o.type = 'sine';
        o.frequency.value = f;
        v.gain.setValueAtTime(0.0001, t);
        v.gain.exponentialRampToValueAtTime(0.28, t + 0.02);
        v.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
        o.connect(v);
        v.connect(actx.destination);
        o.start(t);
        o.stop(t + 0.26);
        t += 0.3;
      });
    } catch (e) { /* no sound is fine */ }
  }
  function setSound(on) {
    soundOn = !!on;
    if (EG.store) EG.store.setPrefs({ guardSound: soundOn });
    if (soundOn) unlockAudio();
  }

  function notifyState() {
    if (!('Notification' in root)) return 'unsupported';
    return root.Notification.permission; // 'granted' | 'denied' | 'default'
  }
  function askNotify() {
    if (!('Notification' in root)) return Promise.resolve('unsupported');
    return new Promise(function (resolve) {
      var p;
      try { p = root.Notification.requestPermission(resolve); } catch (e) { resolve(notifyState()); return; }
      if (p && p.then) p.then(resolve, function () { resolve(notifyState()); });
    });
  }
  function sendNotification(title, body, level) {
    if (notifyState() !== 'granted') return false;
    try {
      var n = new root.Notification(title, { body: body, tag: 'eloguard', renotify: true, requireInteraction: level === 'stop', icon: iconUrl(level) });
      n.onclick = function () { try { root.focus(); } catch (e) { /* ignore */ } n.close(); };
      return true;
    } catch (e) {
      return false; // some phones only allow notifications from a service worker
    }
  }

  /* ---------- the running guard ---------- */
  var g = null, timer = null, listeners = [], baseTitle = null;

  function emit() { listeners.forEach(function (fn) { try { fn(g); } catch (e) { /* keep others running */ } }); }
  function byEnd(a, b) { return a.end - b.end; }
  // Only well-formed games may reach the analysis (and the player page through onGames).
  function valid(x) {
    return !!x && !!x.id && isFinite(x.end) && (x.score === 0 || x.score === 0.5 || x.score === 1) &&
      isFinite(x.before) && isFinite(x.after) && isFinite(x.opp);
  }
  function signed(n) { n = Math.round(n); return n > 0 ? '+' + n : n < 0 ? '−' + Math.abs(n) : '±0'; }

  function addLog(kind, text, tone, at) {
    if (!g) return;
    g.log.unshift({ kind: kind, text: text, tone: tone || '', at: at || Date.now() });
    if (g.log.length > 40) g.log.length = 40;
  }
  function gameLine(x) {
    var r = x.score === 1 ? 'Win' : x.score === 0 ? 'Loss' : 'Draw';
    return r + ' vs ' + x.oppName + ' (' + x.opp + ')' + (x.diff != null ? ', ' + signed(x.diff) : '');
  }

  function setTitleIcon(st) {
    if (typeof document === 'undefined') return;
    if (baseTitle == null) baseTitle = document.title;
    document.title = st && st.level !== 'ok' ? (st.level === 'stop' ? 'Stop: ' : 'Careful: ') + st.title + ' · Elo Guard' : baseTitle;
    var link = document.querySelector('link[rel="icon"]');
    if (link) link.href = iconUrl(st ? st.level : 'ok');
  }

  function raise(f, playedOn) {
    var title = f.level === 'stop' ? (playedOn ? 'You played on after a stop rule' : 'Stop playing rated') : 'Careful';
    var body = f.title + '. ' + f.detail;
    beep(f.level);
    var shown = sendNotification(title, body, f.level);
    g.lastAlert = { title: title, body: body, level: f.level, at: Date.now(), shown: shown };
    addLog('alert', title + ': ' + f.title, f.level);
  }

  function evaluate(newGames) {
    if (!g) return;
    var an = EG.analysis.analyse(g.list, g.tc, { rules: g.rules(), rating: g.rating, now: Date.now() });
    var d = decide(g.known, an, newGames, !g.status);
    g.known = d.known;
    g.an = an;
    g.status = status(an);
    if (d.alert) raise(d.alert.flag, d.alert.playedOn);
    setTitleIcon(g.status);
  }

  function since() {
    var latest = 0;
    g.list.forEach(function (x) { latest = Math.max(latest, x.start || x.end); });
    return latest ? latest + 1 : Date.now() - 24 * 3600000;
  }
  function schedule(ms) {
    clearTimeout(timer);
    if (!g) return;
    g.nextAt = Date.now() + ms;
    timer = setTimeout(poll, ms);
  }

  // Three failed reads in a row: say so once, so nobody plays on thinking they're covered.
  function blind() {
    var site = g.platform === 'lichess' ? 'Lichess' : 'Chess.com';
    beep('warn');
    var shown = sendNotification('Session guard can’t read your games', 'It can’t reach ' + site + ' right now and keeps trying every minute. Your limits aren’t being watched until it reconnects.', 'warn');
    g.lastAlert = { title: 'Can’t read your games', body: '', level: 'warn', at: Date.now(), shown: shown };
    addLog('alert', 'Can’t read your games from ' + site + '. Still trying every minute.', 'warn');
  }

  function poll() {
    if (!g || g.polling) return;
    var cur = g;
    cur.polling = true;
    clearTimeout(timer);
    emit();
    var req;
    try { req = EG.api.latestGames(cur.platform, cur.username, cur.tc, since()); } catch (e) { req = Promise.reject(e); }
    req.then(function (fresh) {
      if (g !== cur) return;
      fresh = (fresh || []).filter(valid);
      var added = fresh.filter(function (x) { return !cur.seen[x.id]; }).sort(byEnd);
      cur.list = EG.analysis.merge(cur.list, fresh, cur.platform);
      added.forEach(function (x) {
        cur.seen[x.id] = 1;
        addLog('game', gameLine(x), x.score === 1 ? 'good' : x.score === 0 ? 'bad' : 'draw', x.end);
      });
      cur.error = null;
      cur.failures = 0;
      cur.lastPoll = Date.now();
      if (added.length && cur.onGames) {
        try { cur.onGames(cur.list, added); } catch (e) { /* keeping the player page in step is best-effort */ }
      }
      evaluate(added.length);
    }).catch(function (err) {
      if (g !== cur) return;
      cur.error = err && err.kind ? err : { kind: 'internal', message: String((err && err.message) || err) };
      cur.failures = (cur.failures || 0) + 1;
      cur.lastPoll = Date.now();
      try { evaluate(0); } catch (e) { /* time-based rules will catch up next time */ }
      if (cur.failures === 3) blind();
    }).then(function () {
      // Always runs: clear the flag and book the next check, whatever happened above.
      if (g !== cur) return;
      cur.polling = false;
      schedule(cur.error && cur.error.kind === 'ratelimit' ? BACKOFF_MS : POLL_MS);
      emit();
    });
  }

  function start(opts) {
    stop(true);
    unlockAudio();
    g = {
      platform: opts.platform, username: opts.username, accountKey: opts.accountKey, tc: opts.tc,
      startedAt: opts.startedAt || Date.now(), rating: opts.rating,
      rules: opts.rules, onGames: opts.onGames,
      list: (opts.list || []).slice().sort(byEnd), seen: {}, log: [], known: {},
      status: null, an: null, lastPoll: 0, nextAt: 0, polling: false, error: null, failures: 0, lastAlert: null
    };
    g.list.forEach(function (x) { g.seen[x.id] = 1; });
    if (EG.store) EG.store.setPrefs({ guard: { platform: g.platform, username: g.username, accountKey: g.accountKey, tc: g.tc, startedAt: g.startedAt } });
    addLog('start', opts.resumed ? 'Guard resumed.' : 'Guard started for rated ' + g.tc + '.');
    evaluate(0);
    poll();
    emit();
  }

  function stop(keepSaved) {
    clearTimeout(timer);
    timer = null;
    var was = !!g;
    g = null;
    if (!keepSaved && EG.store) EG.store.setPrefs({ guard: null });
    if (was) setTitleIcon(null);
    emit();
  }

  // Limits changed: judge the games we already have again, without waiting for the next check.
  function reevaluate() {
    if (!g) return;
    evaluate(0);
    emit();
  }

  function test() {
    unlockAudio();
    beep('stop');
    return sendNotification('Test alert from Elo Guard', 'This is how a stop alert looks and sounds.', 'warn');
  }

  if (typeof document !== 'undefined') {
    // Coming back to the tab: check straight away instead of waiting for the next minute.
    document.addEventListener('visibilitychange', function () {
      if (g && !document.hidden && !g.polling && Date.now() - g.lastPoll > 20000) poll();
    });
  }

  EG.guard = {
    start: start, stop: stop, poll: poll, reevaluate: reevaluate,
    active: function () { return !!g; },
    state: function () { return g; },
    subscribe: function (fn) { listeners.push(fn); },
    status: status, decide: decide, iconUrl: iconUrl,
    notifyState: notifyState, askNotify: askNotify, test: test,
    setSound: setSound, sound: function () { return soundOn; },
    unlockAudio: unlockAudio, POLL_MS: POLL_MS
  };
})(typeof window !== 'undefined' ? window : globalThis);
