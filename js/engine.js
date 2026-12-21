/* Elo Guard — chess engine in the browser.
 * Stockfish.js 18 Lite (single-threaded WebAssembly, GPLv3, https://github.com/nmrugg/stockfish.js),
 * loaded from unpkg only when a review starts. A tiny same-origin worker imports the loader from the
 * CDN; the loader reads the .wasm address from the worker URL's #fragment. Single-threaded, so it needs
 * no special server headers (GitHub Pages can't send them). */
(function (root) {
  'use strict';
  var EG = (root.EG = root.EG || {});
  var VERSION = '18.0.8';
  var BASE = 'https://unpkg.com/stockfish@' + VERSION + '/bin/';
  var JS = BASE + 'stockfish-18-lite-single.js';
  var WASM = BASE + 'stockfish-18-lite-single.wasm';
  var NAME = 'Stockfish 18 Lite';

  var worker = null, ready = null, handlers = [], chain = Promise.resolve(), current = null;

  function send(cmd) { if (worker) worker.postMessage(cmd); }
  function onLine(fn) { handlers.push(fn); return function () { handlers = handlers.filter(function (h) { return h !== fn; }); }; }

  function terminate() {
    if (worker) { try { worker.terminate(); } catch (e) { /* ignore */ } }
    worker = null;
    ready = null;
    handlers = [];
    chain = Promise.resolve();
    var c = current;
    current = null;
    if (c) c.fail(new Error('The engine stopped.'));
  }

  // Start the engine (once). onProgress(fraction, text) reports the 7 MB download.
  function load(onProgress) {
    if (ready) return ready;
    var attempt = ready = new Promise(function (resolve, reject) {
      if (typeof Worker === 'undefined' || typeof WebAssembly === 'undefined') {
        reject(new Error('This browser can’t run the engine (no Web Worker or WebAssembly support).'));
        return;
      }
      var url;
      try {
        url = URL.createObjectURL(new Blob(['importScripts(' + JSON.stringify(JS) + ');'], { type: 'application/javascript' }));
        worker = new Worker(url + '#' + encodeURIComponent(WASM));
      } catch (e) { reject(new Error('Couldn’t start the engine: ' + e.message)); return; }
      var done = false;
      var timer = setTimeout(function () { finish(new Error('The engine took too long to load. Check your connection and try again.')); }, 90000);
      function finish(err) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (err) { terminate(); reject(err); } else resolve(NAME);
      }
      worker.onmessage = function (e) {
        var line = typeof e.data === 'string' ? e.data : '';
        if (!line) return;
        handlers.slice().forEach(function (h) { h(line); });
        if (line === 'uciok') { send('setoption name Hash value 32'); send('isready'); }
        else if (line === 'readyok') finish(null);
      };
      worker.onerror = function (e) {
        e.preventDefault && e.preventDefault();
        if (!done) finish(new Error('The engine couldn’t be downloaded from unpkg.com. Check your connection, or try again later.'));
        else if (current) current.fail(new Error('The engine crashed. Try again.')); // after loading: fail the running search
      };
      if (onProgress && typeof MessageChannel !== 'undefined') {
        var ch = new MessageChannel();
        ch.port1.onmessage = function (e) {
          var p = e.data || {};
          if (typeof p.percent === 'number') onProgress(Math.min(1, p.percent), Math.round((p.loaded || 0) / 1048576 * 10) / 10 + ' of ' + Math.round((p.total || 0) / 1048576 * 10) / 10 + ' MB' + (p.speedText ? ' · ' + p.speedText : ''));
        };
        try { worker.postMessage({ progressPort: ch.port2 }, [ch.port2]); } catch (e) { /* progress is optional */ }
      }
      send('uci');
    });
    // A failed start must not stick: the next load() (e.g. "Try again") starts afresh.
    attempt.catch(function () { if (ready === attempt) { if (worker) { try { worker.terminate(); } catch (e) { /* ignore */ } } worker = null; ready = null; } });
    return attempt;
  }

  /* Evaluate one position at a fixed depth (device-independent). Calls are queued: the engine
   * only ever works on one position. Resolves {cp | mate (side to move's view), best, depth}.
   * A search that never answers (timeout) or a crashed worker rejects and shuts the engine down,
   * so the next load() starts a fresh one. */
  function evaluate(fen, depth, timeoutMs) {
    var job = chain.then(function () {
      if (!worker) throw new Error('The engine isn’t running. Try again.');
      return new Promise(function (resolve, reject) {
        var last = null, settled = false;
        var off = onLine(function (line) {
          if (line.indexOf('info depth') === 0 && line.indexOf(' score ') > 0 && line.indexOf('lowerbound') < 0 && line.indexOf('upperbound') < 0) last = line;
          else if (line.indexOf('bestmove') === 0) finish(null, parse(last, line));
        });
        var timer = setTimeout(function () { finish(new Error('The engine stopped responding. Try again.')); }, timeoutMs || 30000);
        function finish(err, value) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          off();
          if (current === me) current = null;
          if (err) { reject(err); if (worker) terminate(); } else resolve(value);
        }
        var me = current = { fail: function (err) { finish(err); } };
        send('position fen ' + fen);
        send('go depth ' + depth);
      });
    });
    chain = job.catch(function () {});
    return job;
  }

  function parse(info, bestLine) {
    var out = { cp: null, mate: null, best: null, depth: 0 };
    var b = /^bestmove (\S+)/.exec(bestLine || '');
    if (b && b[1] !== '(none)') out.best = b[1];
    if (info) {
      var d = / depth (\d+)/.exec(info); if (d) out.depth = +d[1];
      var cp = / score cp (-?\d+)/.exec(info); if (cp) out.cp = +cp[1];
      var m = / score mate (-?\d+)/.exec(info); if (m) out.mate = +m[1];
    }
    return out;
  }

  // Stop the current search; its result still arrives (and is ignored by the caller).
  function stop() { send('stop'); }
  // Clear the engine's memory between games, but only once any running search has finished.
  function newGame() {
    chain = chain.then(function () {
      if (!worker) return;
      return new Promise(function (resolve) {
        var timer = setTimeout(function () { off(); terminate(); resolve(); }, 15000); // a dead worker mustn't block the queue
        var off = onLine(function (line) { if (line === 'readyok') { clearTimeout(timer); off(); resolve(); } });
        send('ucinewgame');
        send('isready');
      });
    });
    return chain;
  }

  EG.engine = {
    load: load, evaluate: evaluate, stop: stop, newGame: newGame, terminate: terminate,
    loaded: function () { return !!worker; }, NAME: NAME, VERSION: VERSION, SOURCE: 'https://github.com/nmrugg/stockfish.js'
  };
})(typeof window !== 'undefined' ? window : globalThis);
