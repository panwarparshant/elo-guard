/* Elo Guard — optional Google sign-in, and your saved data on every device.
 * Signing in (Firebase Authentication, popup) keeps your players, stop rules and check history in
 * one Cloud Firestore document, users/{uid}. The database rules let no other signed-in person read or write it
 * (the project's owner can still see it in the Firebase console).
 * Without a Firebase config (js/firebase-config.js) none of this loads and the site stays browser-only.
 *
 * Three parts: pure merge functions (tested in Node), a small backend (the Firebase Auth SDK from
 * Google's CDN for sign-in; Firestore's REST API for the one document), and the sync loop. Every
 * write is conditional on the copy it was merged from, so two devices can't overwrite each other. */
(function (root) {
  'use strict';
  var EG = (root.EG = root.EG || {});
  var SDK = 'https://www.gstatic.com/firebasejs/13.5.1/';
  var MAX_CHECKS = 300;        // the same cap the browser keeps
  var MAX_BYTES = 900000;      // a Firestore document holds at most 1 MiB
  var META = 'eloguard.v1.sync'; // this browser: whose data it holds, and the last "deleted everything" it saw
  var PUSH_DELAY = 2000;       // batch quick changes (several results updated at once) into one write

  /* ---------------- merging (pure) ---------------- */
  function empty() { return { players: { platform: null, username: null, recent: [] }, rules: {}, history: [] }; }
  // Stable JSON (sorted keys) to tell whether two copies hold the same data.
  function canon(x) {
    if (x === null || typeof x !== 'object') return JSON.stringify(x === undefined ? null : x);
    if (Array.isArray(x)) return '[' + x.map(canon).join(',') + ']';
    return '{' + Object.keys(x).filter(function (k) { return x[k] !== undefined; }).sort()
      .map(function (k) { return JSON.stringify(k) + ':' + canon(x[k]); }).join(',') + '}';
  }
  function obj(x) { return x && typeof x === 'object' && !Array.isArray(x) ? x : {}; }
  // Every tie is broken by the data itself, never by which side it came from: two devices merging the
  // same two copies must get the same result, or they would rewrite the cloud back and forth forever.
  function newer(x, y, tsX, tsY) {
    if (tsX !== tsY) return tsX > tsY ? x : y;
    return canon(x) >= canon(y) ? x : y;
  }

  // Recent players: both lists, newest first, five kept.
  function mergePlayers(a, b) {
    a = obj(a); b = obj(b);
    var by = {};
    (Array.isArray(a.recent) ? a.recent : []).concat(Array.isArray(b.recent) ? b.recent : []).forEach(function (r) {
      if (!r || typeof r.username !== 'string' || !r.username) return;
      var k = (r.platform || '') + ':' + r.username.toLowerCase();
      by[k] = by[k] ? newer(by[k], r, by[k].ts || 0, r.ts || 0) : r;
    });
    var recent = Object.keys(by).sort(function (x, y) { return ((by[y].ts || 0) - (by[x].ts || 0)) || (x < y ? -1 : x > y ? 1 : 0); })
      .map(function (k) { return by[k]; }).slice(0, 5);
    var top = recent[0];
    var last = newer({ platform: a.platform || null, username: a.username || null }, { platform: b.platform || null, username: b.username || null }, 0, 0);
    return { platform: top ? top.platform : last.platform, username: top ? top.username : last.username, recent: recent };
  }
  // Stop rules per player and time control: the newest edit wins.
  function mergeRules(a, b) {
    a = obj(a); b = obj(b);
    var out = {};
    [a, b].forEach(function (side) {
      Object.keys(side).forEach(function (k) {
        var r = side[k];
        if (!r || typeof r !== 'object') return;
        out[k] = out[k] ? newer(out[k], r, out[k].ts || 0, r.ts || 0) : r;
      });
    });
    return out;
  }
  // Checks: every check from both sides, once. A check only ever changes when its result fills in,
  // so the copy with the more final result wins.
  function rank(c) { var o = c.outcome; return !o ? 0 : o.final ? 3 : o.games > 0 ? 2 : 1; }
  function pick(cur, next) {
    var a = rank(cur), b = rank(next);
    if (a !== b) return b > a ? next : cur;
    return newer(cur, next, (cur.outcome && cur.outcome.checkedAt) || 0, (next.outcome && next.outcome.checkedAt) || 0);
  }
  function mergeHistory(a, b) {
    var by = {};
    (Array.isArray(a) ? a : []).concat(Array.isArray(b) ? b : []).forEach(function (c) {
      if (!c || typeof c !== 'object' || c.id == null) return;
      var k = String(c.id);
      by[k] = by[k] ? pick(by[k], c) : c;
    });
    return Object.keys(by).sort(function (x, y) { return ((+by[x].ts || 0) - (+by[y].ts || 0)) || (x < y ? -1 : x > y ? 1 : 0); })
      .map(function (k) { return by[k]; }).slice(-MAX_CHECKS);
  }
  function merge(local, cloud) {
    local = obj(local); cloud = obj(cloud);
    return {
      players: mergePlayers(local.players, cloud.players),
      rules: mergeRules(local.rules, cloud.rules),
      history: mergeHistory(local.history, cloud.history)
    };
  }
  // Keep the document under Firestore's size limit by dropping the oldest checks if ever needed.
  function fit(d) {
    while (d.history.length && JSON.stringify(d).length > MAX_BYTES) d.history = d.history.slice(Math.max(1, Math.floor(d.history.length / 10)));
    return d;
  }

  /* ---------------- backend: Firebase ---------------- */
  function FirebaseBackend(cfg) { this.cfg = cfg; this.A = null; this.auth = null; }
  FirebaseBackend.prototype.load = function () {
    var self = this;
    // Dynamic import keeps the SDK off the page unless sign-in is configured; a blocked CDN just turns sign-in off.
    return Promise.all([import(SDK + 'firebase-app.js'), import(SDK + 'firebase-auth.js')]).then(function (m) {
      self.A = m[1];
      self.auth = self.A.getAuth(m[0].initializeApp(self.cfg));
    });
  };
  FirebaseBackend.prototype.ready = function () { return !!this.auth; };
  FirebaseBackend.prototype.watch = function (fn) {
    this.A.onAuthStateChanged(this.auth, function (u) {
      fn(u ? { uid: u.uid, name: u.displayName || '', email: u.email || '', photo: u.photoURL || '' } : null);
    });
  };
  // Must run straight from a click, or the browser blocks the popup.
  FirebaseBackend.prototype.signIn = function () { return this.A.signInWithPopup(this.auth, new this.A.GoogleAuthProvider()); };
  FirebaseBackend.prototype.reauth = function () { return this.A.reauthenticateWithPopup(this.auth.currentUser, new this.A.GoogleAuthProvider()); };
  FirebaseBackend.prototype.signOut = function () { return this.A.signOut(this.auth); };
  FirebaseBackend.prototype.deleteUser = function () { return this.A.deleteUser(this.auth.currentUser); };
  FirebaseBackend.prototype.token = function (fresh) {
    var u = this.auth && this.auth.currentUser;
    return u ? u.getIdToken(!!fresh) : Promise.reject(Object.assign(new Error('Signed out.'), { code: 'signed-out' }));
  };
  FirebaseBackend.prototype.req = function (method, uid, query, body) {
    var url = 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(this.cfg.projectId) +
      '/databases/(default)/documents/users/' + encodeURIComponent(uid) + (query || '');
    return this.token().then(function (t) {
      var headers = { Authorization: 'Bearer ' + t };
      if (body) headers['Content-Type'] = 'application/json';
      return fetch(url, { method: method, headers: headers, body: body ? JSON.stringify(body) : undefined });
    }).then(function (res) {
      if (res.ok) return res.json().catch(function () { return {}; });
      return res.json().catch(function () { return {}; }).then(function (j) {
        var st = (j.error && j.error.status) || '';
        var e = new Error((j.error && j.error.message) || 'HTTP ' + res.status);
        e.http = res.status;
        e.code = st;
        e.missing = res.status === 404 || st === 'NOT_FOUND';
        e.conflict = e.missing || res.status === 409 || /FAILED_PRECONDITION|ALREADY_EXISTS|ABORTED/.test(st);
        throw e;
      });
    });
  };
  // The document: {v, clearedAt, data}. data is a JSON string, which sidesteps Firestore's rules on
  // nested arrays and undefined values; clearedAt marks the last "delete all saved data".
  FirebaseBackend.prototype.get = function (uid) {
    return this.req('GET', uid).then(function (j) {
      var f = (j && j.fields) || {}, data = null;
      try { data = f.data && f.data.stringValue ? JSON.parse(f.data.stringValue) : null; } catch (e) { data = null; }
      return { data: data, clearedAt: f.clearedAt ? +f.clearedAt.integerValue || 0 : 0, updateTime: j.updateTime };
    }, function (e) { if (e.missing) return null; throw e; });
  };
  // Write only if the document is still the copy we merged from (or still doesn't exist).
  FirebaseBackend.prototype.put = function (uid, doc, updateTime) {
    var q = updateTime ? '?currentDocument.updateTime=' + encodeURIComponent(updateTime) : '?currentDocument.exists=false';
    return this.req('PATCH', uid, q, {
      fields: { v: { integerValue: '1' }, clearedAt: { integerValue: String(doc.clearedAt || 0) }, data: { stringValue: JSON.stringify(doc.data) } }
    }).then(function (j) { return j.updateTime; });
  };
  FirebaseBackend.prototype.remove = function (uid) {
    return this.req('DELETE', uid).catch(function (e) { if (e.missing) return null; throw e; });
  };

  /* ---------------- the sync loop ---------------- */
  var backend = null, user = null, status = 'off', error = '', lastSync = 0, deleting = false;
  var cloud = null;            // the last copy read from or written to the cloud: {data, clearedAt, updateTime}
  var timer = null, retryTimer = null, busy = null, again = false;
  var listeners = [];

  function meta() { try { return JSON.parse(root.localStorage.getItem(META)) || {}; } catch (e) { return {}; } }
  function setMeta(m) { try { root.localStorage.setItem(META, JSON.stringify(m)); } catch (e) { /* private mode */ } }
  function state() { return { status: status, user: user, error: error, lastSync: lastSync }; }
  function emit() { listeners.forEach(function (fn) { try { fn(state()); } catch (e) { /* keep going */ } }); }
  function setStatus(s, err) { status = s; error = err || ''; emit(); }
  // Tell the page its saved data changed underneath it (another device added checks, say).
  function dataChanged() {
    if (typeof root.dispatchEvent === 'function' && typeof root.CustomEvent === 'function') root.dispatchEvent(new root.CustomEvent('eg:data'));
  }
  function explain(e) {
    var code = (e && e.code) || '';
    if (code === 'auth/popup-blocked') return 'Your browser blocked the sign-in window. Allow pop-ups for this site, then try again.';
    if (code === 'auth/unauthorized-domain') return 'This website isn’t on the Firebase project’s list of authorized domains yet.';
    if (code === 'auth/operation-not-allowed' || code === 'auth/configuration-not-found') return 'Google sign-in isn’t switched on in the Firebase project yet.';
    if (code === 'auth/network-request-failed' || (e && e.name === 'TypeError')) return 'Couldn’t reach Google. Check your connection; Elo Guard will try again.';
    if (code === 'PERMISSION_DENIED' || (e && e.http === 403)) return 'The database refused access. Check the Firestore rules in the Firebase project.';
    if (code === 'auth/requires-recent-login') return 'For your safety, Google wants you to sign in again first.';
    return (e && e.message) || 'Something went wrong.';
  }
  function retryLater() {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(function () { if (user && status === 'error') sync(true); }, 30000);
  }

  // One round: merge the cloud copy with this browser, then save the result on both sides.
  function round(uid, doc, tries) {
    if (!user || user.uid !== uid || deleting) return null;
    var m = meta(), local = EG.store.synced();
    function again(e) {
      // Another device wrote first: read its copy and merge again.
      if (e.conflict && tries < 3) return backend.get(uid).then(function (d) { return round(uid, d, tries + 1); });
      throw e;
    }
    // A "delete all saved data" that hasn't reached the cloud yet: finish it before anything else, and
    // never merge the old cloud copy back in. (Anything saved here since then is kept.)
    if (m.pendingClear && m.uid === uid) {
      var stamp = m.pendingClear, kept = fit(merge(local, empty()));
      return backend.put(uid, { data: kept, clearedAt: stamp }, doc ? doc.updateTime : null).then(function (t) {
        cloud = { data: kept, clearedAt: stamp, updateTime: t };
        setMeta({ uid: uid, clearedAt: stamp });
      }, again);
    }
    // Someone used "Delete all saved data" on another device after this browser last synced: drop ours too.
    if (doc && doc.clearedAt > (m.clearedAt || 0) && m.uid === uid) local = empty();
    var base = doc && doc.data ? doc.data : empty();
    var merged = fit(merge(local, base));
    if (canon(merged) !== canon(EG.store.synced())) { EG.store.applySynced(merged); dataChanged(); }
    setMeta({ uid: uid, clearedAt: doc ? doc.clearedAt || 0 : m.clearedAt || 0 });
    if (doc && canon(merged) === canon(base)) { cloud = doc; return null; } // the cloud already has all of it
    var go = Promise.resolve();
    // This browser synced with this account before, yet the document is gone: the account may have been
    // deleted elsewhere. A fresh token proves the account still exists before anything is re-created.
    if (!doc && m.uid === uid) go = backend.token(true);
    var next = { data: merged, clearedAt: doc ? doc.clearedAt || 0 : 0 };
    return go.then(function () { return backend.put(uid, next, doc ? doc.updateTime : null); }).then(function (t) {
      cloud = { data: merged, clearedAt: next.clearedAt, updateTime: t };
    }, again);
  }
  function sync(read) {
    if (!user || !backend || deleting) return Promise.resolve();
    if (busy) { again = true; return busy; }
    var uid = user.uid;
    setStatus('syncing');
    busy = (read || !cloud ? backend.get(uid) : Promise.resolve(cloud)).then(function (doc) { return round(uid, doc, 0); })
      .then(function () { if (user && user.uid === uid) { lastSync = Date.now(); setStatus('synced'); } },
        function (e) { if (user && user.uid === uid) { setStatus('error', explain(e)); retryLater(); } })
      .then(function () {
        busy = null;
        if (again) { again = false; return sync(false); }
      });
    return busy;
  }
  function flush() {
    if (!timer) return busy || Promise.resolve();
    clearTimeout(timer);
    timer = null;
    return sync(false);
  }

  function onUser(u) {
    var was = user;
    user = u;
    cloud = null;
    clearTimeout(timer); timer = null;
    if (!u) { setStatus('out'); return; }
    var m = meta();
    // This browser holds another account's data: never upload it into this one. Start from this account's copy.
    if (m.uid && m.uid !== u.uid) {
      EG.store.applySynced(empty());
      setMeta({ uid: u.uid, clearedAt: 0 });
      dataChanged();
    }
    if (!was || was.uid !== u.uid) sync(true);
  }

  // "Delete all saved data" while signed in: empty the online copy too, and mark it so other signed-in
  // devices drop their copies instead of uploading them again. The request is remembered in this
  // browser (pendingClear) until the cloud has it, so a failed attempt is finished on the next sync
  // instead of the old copy flowing back. Resolves true once the online copy is empty.
  var clearing = null;
  function clearCloud() {
    if (!user) return Promise.resolve(false);
    var uid = user.uid, m = meta();
    setMeta({ uid: uid, clearedAt: m.uid === uid ? m.clearedAt || 0 : 0, pendingClear: Date.now() });
    clearTimeout(timer); timer = null;
    clearing = (busy || Promise.resolve()).then(function () { return sync(true); }).then(function () { return !meta().pendingClear; });
    return clearing;
  }

  function start() {
    var cfg = root.EG_FIREBASE;
    if (!cfg || !cfg.apiKey || !cfg.projectId || !cfg.authDomain || !root.location || root.location.protocol === 'file:' || !EG.store) return;
    backend = new FirebaseBackend(cfg);
    setStatus('loading');
    backend.load().then(function () { backend.watch(onUser); }, function () {
      backend = null;
      setStatus('off', 'Sign-in couldn’t load.');
    });
  }

  if (EG.store && EG.store.onChange) {
    EG.store.onChange(function (what) {
      if (!user || !backend || deleting) return;
      if (what === 'clear') { clearCloud(); return; }
      clearTimeout(timer);
      timer = setTimeout(function () { timer = null; sync(false); }, PUSH_DELAY);
    });
  }
  if (typeof root.addEventListener === 'function') {
    root.addEventListener('online', function () { if (user && status === 'error') sync(true); });
    // Coming back to the tab: pick up what other devices saved meanwhile (one read).
    root.addEventListener('focus', function () { if (user && status !== 'syncing' && Date.now() - lastSync > 60000) sync(true); });
  }

  EG.sync = {
    state: state,
    onState: function (fn) { listeners.push(fn); },
    // Call straight from a click handler (popup rules).
    signIn: function () {
      if (!backend || !backend.ready()) return Promise.reject(Object.assign(new Error('Sign-in is still loading.'), { code: 'not-ready' }));
      return backend.signIn().then(function () { error = ''; emit(); }, function (e) {
        if (e && /popup-closed-by-user|cancelled-popup-request/.test(e.code || '')) return;
        setStatus(user ? status : 'out', explain(e));
        throw e;
      });
    },
    // Sign out; with clear, also remove everything Elo Guard keeps in this browser (shared computers):
    // players, rules, checks, reviews, a paused session guard. The online copy stays.
    signOut: function (clear) {
      if (!backend) return Promise.resolve();
      return flush().then(function () { return backend.signOut(); }).then(function () {
        if (!clear) return;
        if (EG.guard && typeof EG.guard.stop === 'function') { try { EG.guard.stop(); } catch (e) { /* not running */ } }
        EG.store.wipeLocal();
        dataChanged();
      });
    },
    // Delete the online copy and the sign-in record. Call straight from a click: Google first confirms it's
    // you in a popup (deleting needs a recent sign-in), so nothing is deleted unless that succeeds, and
    // the account is never left half-deleted. Resolves false if you closed the popup.
    deleteAccount: function () {
      if (!user || !backend) return Promise.resolve(false);
      var uid = user.uid;
      var confirm = backend.reauth(); // opens the popup now, inside the click
      deleting = true;
      clearTimeout(timer); timer = null;
      return confirm.then(function () { return backend.remove(uid); })
        .then(function () { return backend.deleteUser(); })
        .then(function () { deleting = false; setMeta({}); return true; }, function (e) {
          deleting = false;
          if (e && /popup-closed-by-user|cancelled-popup-request/.test(e.code || '')) return false;
          setStatus(status === 'syncing' ? 'synced' : status, explain(e));
          throw e;
        });
    },
    retry: function () { return sync(true); },
    // The latest "delete all saved data" while signed in: resolves true once the online copy is empty.
    clearing: function () { return clearing || Promise.resolve(true); },
    // for tests and the merge rules
    merge: merge, mergePlayers: mergePlayers, mergeRules: mergeRules, mergeHistory: mergeHistory, canon: canon, empty: empty, fit: fit,
    _useBackend: function (b) { backend = b; user = null; cloud = null; setStatus('out'); b.watch(onUser); },
    _FirebaseBackend: FirebaseBackend
  };
  start();
})(typeof window !== 'undefined' ? window : globalThis);
