/* Elo Guard — local persistence. Nothing leaves the browser.
 * Keys are versioned; reading tolerates missing or broken storage. */
(function (root) {
  'use strict';
  var EG = (root.EG = root.EG || {});
  var K = { prefs: 'eloguard.v1.prefs', history: 'eloguard.v1.history', rules: 'eloguard.v1.rules' };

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
    setPrefs: function (patch) { var p = Object.assign(EG.store.prefs(), patch); write(K.prefs, p); return p; },

    // Recently checked players, newest first.
    remember: function (platform, username) {
      var p = EG.store.prefs(), list = (p.recent || []).filter(function (r) {
        return !(r.platform === platform && r.username.toLowerCase() === username.toLowerCase());
      });
      list.unshift({ platform: platform, username: username });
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
      all[accountKey + '|' + tc] = rules;
      write(K.rules, all);
    },

    history: function () { var h = read(K.history, []); return Array.isArray(h) ? h : []; },
    addCheck: function (entry) {
      var h = EG.store.history();
      h.push(entry);
      write(K.history, h.slice(-300));
    },
    updateCheck: function (id, patch) {
      var h = EG.store.history();
      h.forEach(function (e) { if (e.id === id) Object.assign(e, patch); });
      write(K.history, h);
    },
    removeCheck: function (id) { write(K.history, EG.store.history().filter(function (e) { return e.id !== id; })); },
    clearAll: function () { Object.keys(K).forEach(function (k) { try { root.localStorage.removeItem(K[k]); } catch (e) { /* ignore */ } }); }
  };
})(typeof window !== 'undefined' ? window : globalThis);
