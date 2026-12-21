/* Elo Guard — the account button and menu for the optional Google sign-in, and the notes on the
 * home and History pages that say where your data is kept. Everything here talks to EG.sync only;
 * with sign-in off (no Firebase config) it all stays hidden and the old wording stays. */
(function (root) {
  'use strict';
  var EG = root.EG;
  if (!EG || !EG.sync) return;
  var doc = root.document;
  function $(id) { return doc.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function ago(t) {
    var s = Math.round((Date.now() - t) / 1000);
    if (s < 45) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    return new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  }
  // Google's "G" mark, as on Google's own sign-in buttons.
  var G = '<svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">' +
    '<path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>' +
    '<path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>' +
    '<path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>' +
    '<path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';

  var notice = '';      // one-off message in the menu (after deleting the account, say)
  var armed = null;     // "click again to delete"
  var S = function () { return EG.sync.state(); };

  // Sign in straight from the click (browsers only allow the popup then).
  function signIn() {
    notice = '';
    EG.sync.signIn().then(function () { closeMenu(); }, function () { render(); });
  }

  function avatar(u, size) {
    if (u.photo) return '<img src="' + esc(u.photo) + '" alt="" width="' + size + '" height="' + size + '" referrerpolicy="no-referrer">';
    return '<span class="acct-init" aria-hidden="true">' + esc((u.name || u.email || '?').trim().charAt(0).toUpperCase()) + '</span>';
  }

  function render() {
    var s = S(), on = s.status !== 'off';
    $('acct').hidden = !on;
    notes(s);
    if (!on) return;
    var btn = $('acct-btn'), av = $('acct-av'), label = $('acct-l');
    if (s.user) {
      av.innerHTML = avatar(s.user, 28);
      av.hidden = false;
      label.textContent = s.user.name ? s.user.name.split(' ')[0] : 'Account';
      btn.setAttribute('aria-label', 'Your account: ' + (s.user.name || s.user.email) + (s.status === 'error' ? ', not saved' : ''));
    } else {
      av.hidden = true;
      av.innerHTML = '';
      label.textContent = 'Sign in';
      btn.setAttribute('aria-label', 'Sign in with Google');
    }
    btn.classList.toggle('in', !!s.user);
    btn.classList.toggle('busy', s.status === 'syncing');
    btn.classList.toggle('bad', s.status === 'error');
    if (!$('acct-menu').hidden) menu();
  }

  function menu() {
    var s = S(), m = $('acct-menu'), html;
    if (!s.user) {
      html = '<h3 id="acct-h">Keep your data on every device</h3>' +
        '<p>Sign in with Google to save your players, stop rules and checks online, so they appear on every device where you sign in. It’s optional: everything works without it.</p>' +
        '<button type="button" class="gbtn" id="acct-in"' + (s.status === 'loading' ? ' disabled' : '') + '>' + G + '<span>' + (s.status === 'loading' ? 'Loading sign-in…' : 'Sign in with Google') + '</span></button>' +
        '<p class="fine">They’re kept in Elo Guard’s own Firebase database, under your sign-in. Other Elo Guard users can’t see them; the person who runs Elo Guard can. <a href="#how" id="acct-privacy">Data and privacy</a></p>';
    } else {
      var u = s.user, st;
      if (s.status === 'syncing') st = '<i class="busy"></i>Saving online…';
      else if (s.status === 'error') st = '<i class="bad"></i>Not saved yet. ' + esc(s.error) + ' <button type="button" class="linkish" id="acct-retry">Try again</button>';
      else st = '<i class="ok"></i>Saved online' + (s.lastSync ? ' · ' + ago(s.lastSync) : '');
      html = '<div class="acct-who">' + avatar(u, 40) + '<div><b id="acct-h">' + esc(u.name || 'Signed in') + '</b><small>' + esc(u.email) + '</small></div></div>' +
        '<p class="acct-st" role="status">' + st + '</p>' +
        '<div class="acct-acts">' +
        '<button type="button" class="btn ghost" id="acct-out">Sign out</button>' +
        '<button type="button" class="btn ghost" id="acct-out-clear">Sign out and clear this browser</button>' +
        '<button type="button" class="btn ghost danger" id="acct-del">' + (armed ? 'Click again: Google will confirm it’s you' : 'Delete my account') + '</button>' +
        '</div>' +
        '<p class="fine">Signing out keeps this browser’s copy. On a shared computer, use “Sign out and clear this browser”. Deleting your account removes the online copy and your sign-in, after Google confirms it’s you; this browser keeps its copy until you delete it on the History page.</p>';
    }
    var err = !s.user && s.error ? s.error : s.user && s.error && s.status !== 'error' ? s.error : '';
    if (notice) html += '<p class="acct-note" role="status">' + esc(notice) + '</p>';
    if (err) html += '<p class="err" role="alert">' + esc(err) + '</p>';
    m.innerHTML = html;
    var on = function (id, fn) { var el = $(id); if (el) el.onclick = fn; };
    on('acct-in', signIn);
    on('acct-retry', function () { EG.sync.retry(); });
    on('acct-out', function () { notice = ''; EG.sync.signOut(false).then(function () { notice = 'Signed out. This browser keeps its copy.'; render(); }); });
    on('acct-out-clear', function () {
      notice = '';
      // Everything is wiped, then the page starts afresh so nothing of yours stays on screen either.
      EG.sync.signOut(true).then(function () {
        try { root.sessionStorage.setItem('eg-cleared', '1'); } catch (e) { /* fine */ }
        root.location.replace(root.location.pathname + root.location.search + '#home');
        root.location.reload();
      });
    });
    on('acct-del', function () {
      if (!armed) {
        armed = setTimeout(function () { armed = null; render(); }, 5000);
        render();
        return;
      }
      clearTimeout(armed);
      armed = null;
      EG.sync.deleteAccount().then(function (done) { // opens Google's confirmation popup inside this click
        notice = done ? 'Your account and its online copy are deleted. This browser keeps its copy until you delete it on the History page.'
          : 'Nothing was deleted: the Google confirmation was closed.';
        render();
      }, function () { render(); });
    });
    on('acct-privacy', function () {
      closeMenu();
      setTimeout(function () { var t = $('h-data'); if (t) t.scrollIntoView({ block: 'start' }); }, 80);
    });
  }

  // The sentence under the home form and the line on the History page.
  function notes(s) {
    var home = $('acct-note'), hist = $('h-sync'), privacy = $('h-data-acct');
    if (privacy) privacy.hidden = s.status === 'off';
    if (s.status === 'off') { if (hist) hist.hidden = true; return; } // keep the browser-only wording
    if (home) {
      home.innerHTML = s.user
        ? 'Signed in as ' + esc(s.user.name || s.user.email) + ': your players, stop rules and checks are saved online, so they follow you to other devices.'
        : 'No login needed: your results stay in this browser. <button type="button" class="linkish" id="acct-note-in">Sign in with Google</button> to keep your players and checks on every device.';
      var b = $('acct-note-in');
      if (b) { b.disabled = s.status === 'loading'; b.onclick = signIn; }
    }
    if (hist) {
      hist.hidden = false;
      hist.textContent = s.user
        ? 'Also saved online under your sign-in (' + (s.user.email || s.user.name) + '), so they appear on every device where you sign in.'
        : 'Saved in this browser only. Sign in with Google (top right) to keep your checks on every device.';
    }
  }

  function openMenu() {
    var m = $('acct-menu');
    m.hidden = false;
    $('acct-btn').setAttribute('aria-expanded', 'true');
    menu();
    var first = m.querySelector('button:not([disabled]), a');
    if (first) first.focus();
  }
  function closeMenu(refocus) {
    var m = $('acct-menu');
    if (m.hidden) return;
    m.hidden = true;
    $('acct-btn').setAttribute('aria-expanded', 'false');
    if (refocus) $('acct-btn').focus();
  }

  // After "Sign out and clear this browser" the page reloads: say so once.
  try {
    if (root.sessionStorage.getItem('eg-cleared')) {
      root.sessionStorage.removeItem('eg-cleared');
      notice = 'Signed out, and everything Elo Guard kept in this browser was removed. Your online copy is still there.';
      setTimeout(openMenu, 0);
    }
  } catch (e) { /* storage unavailable */ }
  $('acct-btn').addEventListener('click', function () { if ($('acct-menu').hidden) openMenu(); else closeMenu(); });
  doc.addEventListener('pointerdown', function (e) { if (!$('acct').contains(e.target)) closeMenu(); });
  doc.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('acct-menu').hidden) closeMenu(true); });
  root.addEventListener('hashchange', function () { closeMenu(); });
  EG.sync.onState(function () { render(); });
  render();
})(window);
