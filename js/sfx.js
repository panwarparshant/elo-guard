/* Elo Guard — sound effects for the board, puzzles, reflex drill and verdict.
 * Everything is generated with Web Audio (no audio files). One on/off setting per device, separate from
 * the session guard's alert sound. Without audio support, or before your first click, it stays silent. */
(function (root) {
  'use strict';
  var EG = (root.EG = root.EG || {});
  var ctx = null, out = null, noise = null, on = true, last = {};
  try { on = EG.store.prefs().sounds !== false; } catch (e) { /* default on */ }

  // Browsers allow audio only after a click, tap or key press, so the first one switches it on.
  function unlock() {
    if (!on) return;
    try {
      if (!ctx) {
        var AC = root.AudioContext || root.webkitAudioContext;
        if (!AC) return;
        ctx = new AC();
        out = ctx.createGain();
        out.gain.value = 0.5;
        out.connect(ctx.destination);
        noise = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.1), ctx.sampleRate);
        var d = noise.getChannelData(0);
        for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      if (ctx.state !== 'running') ctx.resume().catch(function () {});
    } catch (e) { ctx = null; }
  }

  // A piece on wood: a short filtered click over a low thump.
  function knock(t, vol, pitch) {
    var s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise;
    f.type = 'bandpass'; f.frequency.value = 1500 * pitch; f.Q.value = 1.1;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    s.connect(f); f.connect(g); g.connect(out);
    s.start(t); s.stop(t + 0.06);
    tone(t, 190 * pitch, 0.08, vol * 0.7, 'sine', 110 * pitch);
  }
  function tone(t, freq, len, vol, type, to) {
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + len);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g); g.connect(out);
    o.start(t); o.stop(t + len + 0.02);
  }
  function run(notes, vol, gap, len) { return function (t) { notes.forEach(function (f, i) { tone(t + i * gap, f, len, vol, 'triangle'); }); }; }

  var SOUNDS = {
    move: function (t) { knock(t, 0.8, 1); },
    capture: function (t) { knock(t, 0.9, 1.35); knock(t + 0.055, 0.7, 0.8); },
    castle: function (t) { knock(t, 0.8, 1); knock(t + 0.11, 0.7, 0.9); },
    check: function (t) { knock(t, 0.8, 1.1); tone(t + 0.03, 880, 0.16, 0.16, 'triangle'); },
    mate: function (t) { knock(t, 0.9, 0.9); tone(t + 0.05, 660, 0.18, 0.18, 'triangle'); tone(t + 0.19, 440, 0.32, 0.18, 'triangle'); },
    solved: run([659, 880], 0.2, 0.09, 0.2),
    wrong: function (t) { tone(t, 220, 0.24, 0.24, 'triangle', 150); },
    tap: function (t) { tone(t, 980, 0.06, 0.16); },
    miss: function (t) { tone(t, 190, 0.13, 0.26, 'triangle', 140); },
    go: run([523, 659, 784, 1047], 0.18, 0.1, 0.28),
    warm: run([523, 659], 0.18, 0.14, 0.28),
    casual: run([523, 440], 0.18, 0.16, 0.3),
    rest: run([440, 349, 262], 0.18, 0.17, 0.36)
  };
  function play(name, delay) {
    if (!on || !ctx || !SOUNDS[name] || root.document.hidden) return false;
    if (ctx.state !== 'running') { // the very click that asked for this sound may still be waking the audio up
      var asked = Date.now();
      ctx.resume().then(function () { if (Date.now() - asked < 300 && ctx.state === 'running') play(name, delay); }, function () {});
      return false;
    }
    var t = ctx.currentTime;
    if (last[name] && t - last[name] < 0.05) return false; // a held-down arrow key
    last[name] = t;
    try { SOUNDS[name](t + 0.005 + (delay || 0)); return true; } catch (e) { return false; }
  }
  // The sound of a move, from its notation: Nxf7+ captures and checks, O-O castles.
  function kind(san) {
    return /#/.test(san) ? 'mate' : /\+/.test(san) ? 'check' : /x/.test(san) ? 'capture' : /^O-O/.test(san) ? 'castle' : 'move';
  }

  function paint() {
    root.document.querySelectorAll('[data-sound]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(on));
      b.title = on ? 'Sounds are on' : 'Sounds are off';
      b.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="' +
        (on ? 'M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11' : 'M16.5 9.5l5 5M21.5 9.5l-5 5') + '" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' +
        '<span' + (b.dataset.sound === 'icon' ? ' class="sr"' : '') + '>Sounds' + (b.dataset.sound === 'icon' ? '' : on ? ' on' : ' off') + '</span>';
    });
  }
  function set(v) {
    on = !!v;
    if (EG.store) EG.store.setPrefs({ sounds: on });
    if (on) { unlock(); play('move'); }
    paint();
  }

  EG.sfx = { play: play, move: function (san) { return play(kind(String(san || ''))); }, kind: kind, on: function () { return on; }, set: set, names: Object.keys(SOUNDS) };
  if (root.document) {
    ['pointerdown', 'pointerup', 'keydown'].forEach(function (ev) { root.addEventListener(ev, unlock, true); });
    root.document.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('[data-sound]')) set(!on); });
    paint();
  }
})(typeof window !== 'undefined' ? window : globalThis);
