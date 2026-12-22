/* Elo Guard — local persistence. Nothing leaves the browser.
 * Keys are versioned; reading tolerates missing or broken storage. */
(function (root) {
  'use strict';
  var EG = (root.EG = root.EG || {});
  var K = { prefs: 'eloguard.v1.prefs', history: 'eloguard.v1.history', rules: 'eloguard.v1.rules', reviews: 'eloguard.v1.reviews', drills: 'eloguard.v1.drills' };
  var MAX_REVIEWS = 60; // finished game reviews kept (oldest dropped first); about 2 KB each
  // The parts that follow you between devices when you sign in (js/sync.js). The live guard session,
  // sound settings, game reviews and drill levels stay on each device.
  var SYNCED_PREFS = ['platform', 'username', 'recent']; // (the last time control picked stays per device)
  var hooks = [];
  function changed(what) { hooks.forEach(function (fn) { try { fn(what); } catch (e) { /* a listener must not break saving */ } }); }

  function read(key, fallback) {
    try {
      var raw = root.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  function write(key, value) {
    try { root.localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
  }

  EG.store = {
    prefs: function () { return read(K.prefs, {}) || {}; },
    setPrefs: function (patch) {
      var p = Object.assign(EG.store.prefs(), patch);
      write(K.prefs, p);
      if (Object.keys(patch).some(function (k) { return SYNCED_PREFS.indexOf(k) >= 0; })) changed('prefs');
      return p;
    },

    // Recently checked players, newest first (ts lets two devices' lists merge in order).
    remember: function (platform, username) {
      var p = EG.store.prefs(), top = (p.recent || [])[0];
      // Already the latest player, seen within the hour: nothing to save (or to upload when signed in).
      if (top && top.platform === platform && top.username === username && p.platform === platform && p.username === username &&
        top.ts && Date.now() - top.ts < 3600000) return;
      var list = (p.recent || []).filter(function (r) {
        return !(r.platform === platform && r.username.toLowerCase() === username.toLowerCase());
      });
      list.unshift({ platform: platform, username: username, ts: Date.now() });
      EG.store.setPrefs({ platform: platform, username: username, recent: list.slice(0, 5) });
    },
    forget: function (platform, username) {
      var p = EG.store.prefs();
      EG.store.setPrefs({ recent: (p.recent || []).filter(function (r) { return !(r.platform === platform && r.username === username); }) });
    },

    rules: function (accountKey, tc) {
      var all = read(K.rules, {}) || {};
      return Object.assign(EG.defaultRules(tc), all[accountKey + '|' + tc] || {});
    },
    setRules: function (accountKey, tc, rules) {
      var all = read(K.rules, {}) || {};
      all[accountKey + '|' + tc] = Object.assign({}, rules, { ts: Date.now() }); // newest edit wins across devices
      write(K.rules, all);
      changed('rules');
    },

    history: function () { var h = read(K.history, []); return Array.isArray(h) ? h : []; },
    addCheck: function (entry) {
      var h = EG.store.history();
      h.push(entry);
      write(K.history, h.slice(-300));
      changed('history');
    },
    updateCheck: function (id, patch) {
      var h = EG.store.history();
      h.forEach(function (e) { if (e.id === id) Object.assign(e, patch); });
      write(K.history, h);
      changed('history');
    },
    removeCheck: function (id) { write(K.history, EG.store.history().filter(function (e) { return e.id !== id; })); changed('history'); },

    // Finished game reviews, keyed "platform:gameId": evaluations plus each side's accuracy and labels.
    reviews: function () { var r = read(K.reviews, {}); return r && typeof r === 'object' ? r : {}; },
    review: function (gameKey) { return EG.store.reviews()[gameKey] || null; },
    saveReview: function (gameKey, data) {
      var all = EG.store.reviews();
      all[gameKey] = data;
      var keys = Object.keys(all).sort(function (a, b) { return (all[a].ts || 0) - (all[b].ts || 0); });
      while (keys.length > MAX_REVIEWS) delete all[keys.shift()];
      if (!write(K.reviews, all)) { // storage full: keep the newest half and try again
        keys.slice(0, Math.floor(keys.length / 2)).forEach(function (k) { delete all[k]; });
        write(K.reviews, all);
      }
    },
    // Tactic drills: {start, t: {tactic: {lvl, n, ok, ts}}, seen: [puzzle ids]}
    drills: function () { var d = read(K.drills, null); d = d && typeof d === 'object' ? d : {}; if (!d.t || typeof d.t !== 'object') d.t = {}; return d; },
    setDrills: function (d) { write(K.drills, d); },
    clearAll: function () {
      Object.keys(K).forEach(function (k) { try { root.localStorage.removeItem(K[k]); } catch (e) { /* ignore */ } });
      changed('clear');
    },
    // Remove everything Elo Guard keeps in this browser, without telling sync (so the online copy stays):
    // for "Sign out and clear this browser" on a shared computer.
    wipeLocal: function () {
      try {
        Object.keys(root.localStorage).filter(function (k) { return k.indexOf('eloguard.') === 0; })
          .forEach(function (k) { root.localStorage.removeItem(k); });
      } catch (e) { /* storage unavailable */ }
    },

    /* ---- for sync (js/sync.js) ---- */
    onChange: function (fn) { hooks.push(fn); },
    // Everything that syncs, as one object.
    synced: function () {
      var p = EG.store.prefs();
      return {
        players: { platform: p.platform || null, username: p.username || null, recent: Array.isArray(p.recent) ? p.recent : [] },
        rules: read(K.rules, {}) || {},
        history: EG.store.history()
      };
    },
    // Replace the synced parts with merged data (no change event: this is the sync writing).
    applySynced: function (d) {
      var p = EG.store.prefs();
      p.platform = d.players.platform; p.username = d.players.username; p.recent = d.players.recent;
      write(K.prefs, p);
      write(K.rules, d.rules);
      write(K.history, d.history);
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
