/* Elo Guard — tactic drills: the tactics, their puzzles and your level in each.
 * Puzzles are files on this site (data/drills, built by tools/build-drills.js from the CC0 Lichess database),
 * so a drill needs no outside service. The page and board code is in js/app.js. */
(function (root) {
  'use strict';
  var EG = (root.EG = root.EG || {});
  var DATA_VERSION = '1'; // raise after rebuilding data/drills, so browsers fetch the new files
  var MIN = 500, MAX = 2650, SEEN = 1500;

  var THEMES = [
    { id: 'fork', name: 'Fork', a: 'a fork', icon: 'wN', what: 'One piece attacks two or more targets at once.', look: 'Look for a square where one piece hits two targets. Checks come first.' },
    { id: 'pin', name: 'Pin', a: 'a pin', icon: 'wB', what: 'A piece can’t move without exposing something more valuable behind it.', look: 'Look for enemy pieces lined up with their king or queen, then attack the one that’s stuck.' },
    { id: 'skewer', name: 'Skewer', a: 'a skewer', icon: 'wR', what: 'A valuable piece must step aside, and you take what was behind it.', look: 'Look for the king or queen on the same line as a loose piece.' },
    { id: 'discoveredAttack', name: 'Discovered attack', a: 'a discovered attack', icon: 'wQ', what: 'One piece moves away and opens an attack by the piece behind it.', look: 'Find your own piece standing in the way, then the most forcing move it can make.' },
    { id: 'capturingDefender', name: 'Remove the defender', a: 'removing the defender', icon: 'bN', what: 'Capture the piece that guards something important.', look: 'Ask what each enemy piece is protecting, and whether you can take it.' },
    { id: 'deflection', name: 'Deflection', a: 'a deflection', icon: 'bR', what: 'Force a defender away from the square or piece it guards.', look: 'Find an overworked defender and give it something it has to take or chase.' },
    { id: 'trappedPiece', name: 'Trapped piece', a: 'a trapped piece', icon: 'bB', what: 'An enemy piece has no safe square left.', look: 'Look for an enemy piece with few safe squares, then take away the last one.' },
    { id: 'hangingPiece', name: 'Hanging piece', a: 'a hanging piece', icon: 'bQ', what: 'Something is undefended, or not defended enough.', look: 'Check every enemy piece: is it defended, and how many times?' },
    { id: 'backRankMate', name: 'Back-rank mate', a: 'a back-rank mate', icon: 'bK', what: 'The king is stuck behind its own pawns on the last rank.', look: 'Look for a king with no escape square, and a rook or queen that can reach its last rank.' }
  ];
  var MIXED = { id: 'mixed', name: 'Mixed', icon: 'wP', what: 'Any of the nine tactics, and you aren’t told which. This is the closest to a real game.', look: 'Nobody tells you the tactic. Try checks, captures and threats, in that order.' };
  function theme(id) { return id === 'mixed' ? MIXED : THEMES.filter(function (t) { return t.id === id; })[0] || null; }

  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function clamp(v) { return Math.max(MIN, Math.min(MAX, Math.round(v))); }

  var files = {};
  function load(id) {
    if (!files[id]) {
      files[id] = root.fetch('data/drills/' + id + '.json?v=' + DATA_VERSION).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).then(function (rows) {
        return rows.map(function (x) {
          var m = x[3].split(' ');
          return { id: x[0], rating: x[1], fen: x[2], pre: m[0], last: null, solution: m.slice(1), themes: [id], tactic: id, url: 'https://lichess.org/training/' + x[0] };
        });
      });
      files[id].catch(function () { delete files[id]; }); // a failed download can be tried again
    }
    return files[id];
  }

  // One puzzle per target rating: a random one of the closest few you haven't had. Only when nothing new is
  // left within 700 points do earlier puzzles come back.
  function pick(pool, targets, seen, used) {
    return targets.map(function (t) {
      function near(list) { return list.sort(function (a, b) { return Math.abs(a.rating - t) - Math.abs(b.rating - t); }).slice(0, 6); }
      var free = pool.filter(function (p) { return !used[p.id]; });
      var fresh = near(free.filter(function (p) { return !seen[p.id] && Math.abs(p.rating - t) <= 700; }));
      var from = fresh.length ? fresh : near(free);
      var p = from[Math.floor(Math.random() * from.length)];
      if (p) used[p.id] = true;
      return p;
    }).filter(Boolean);
  }

  // A set of n puzzles around your level, easier ones first.
  function build(id, level, n) {
    var seen = {};
    (EG.store.drills().seen || []).forEach(function (x) { seen[x] = true; });
    var targets = [];
    for (var i = 0; i < n; i++) targets.push(clamp(level - 150 + (300 * i) / Math.max(1, n - 1)));
    if (id !== 'mixed') return load(id).then(function (pool) { return pick(pool, targets, seen, {}); });
    var five = shuffle(THEMES.slice()).slice(0, 5);
    return Promise.all(five.map(function (t) { return load(t.id); })).then(function (pools) {
      var used = {}, order = shuffle(targets.map(function (_, i) { return i % pools.length; }));
      return targets.map(function (t, i) { return pick(pools[order[i]], [t], seen, used)[0]; }).filter(Boolean);
    });
  }

  // Your level moves like a rating: more in the first 20 puzzles, and a solve with a hint counts as half.
  function nextLevel(level, played, rating, score) {
    var expected = 1 / (1 + Math.pow(10, (rating - level) / 400));
    return clamp(level + (played < 20 ? 48 : 24) * (score - expected));
  }
  function record(id, startLevel, p, res) {
    var d = EG.store.drills();
    var s = d.t[id] || { lvl: clamp(startLevel), n: 0, ok: 0 };
    s.lvl = nextLevel(s.lvl, s.n, p.rating, res.solved ? (res.hinted ? 0.5 : 1) : 0);
    s.n++;
    if (res.solved && !res.hinted) s.ok++;
    s.ts = Date.now();
    d.t[id] = s;
    d.seen = (d.seen || []).filter(function (x) { return x !== p.id; }).concat(p.id).slice(-SEEN);
    EG.store.setDrills(d);
    return s;
  }

  EG.drills = { THEMES: THEMES, MIXED: MIXED, theme: theme, load: load, build: build, record: record, nextLevel: nextLevel, clamp: clamp };
})(typeof window !== 'undefined' ? window : globalThis);
