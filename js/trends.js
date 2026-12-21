/* Elo Guard — trend charts for the History page.
 * One column per check for one player and time control, oldest on the left. Four small charts
 * share that column axis (never two scales on one plot): readiness score inside its verdict zones,
 * tactics rating from puzzles, reflex median, and rating change per game in the games afterwards.
 * Hand-drawn SVG. The "All checks" table under the charts is their table view. */
(function (root) {
  'use strict';
  var EG = (root.EG = root.EG || {});

  var GUTTER_L = 42;  // y-axis numbers
  var GUTTER_R = 78;  // zone names and "Usual" labels, where reference lines end
  var SLOT_MIN = 14;  // narrowest column per check; fewer, newer checks are shown below this
  var SVG_NS = 'http://www.w3.org/2000/svg';

  function num(v) { return typeof v === 'number' && isFinite(v); }
  function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }
  function signed(n, digits) {
    var r = digits ? Math.abs(n).toFixed(digits) : String(Math.round(Math.abs(n)));
    if (+r === 0) return '±0';
    return (n > 0 ? '+' : '−') + r;
  }
  function day(ts) { return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); }
  function when(ts) { return day(ts) + ', ' + new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }); }

  function verdictOf(h) {
    var V = EG.scoring.VERDICTS;
    for (var i = 0; i < V.length; i++) if (V[i].key === h.verdict) return V[i];
    return EG.scoring.verdict(h.score);
  }
  // Verdict zones by score, top to bottom: [lo, hi) with the name the verdict goes by.
  function zones() {
    var V = EG.scoring.VERDICTS, out = [];
    for (var i = 0; i < V.length; i++) out.push({ key: V[i].key, name: V[i].short, lo: Math.max(0, V[i].min), hi: i ? V[i - 1].min : 100 });
    return out;
  }

  /* The checks for one player and time control, oldest first. Entries from every version of
   * Elo Guard are accepted (the first had no `kind`; instant verdicts have no puzzles or reflex)
   * and anything malformed is skipped, so one odd entry can't break the page. */
  function clean(history) {
    return (Array.isArray(history) ? history : []).filter(function (h) {
      return h && typeof h === 'object' && typeof h.account === 'string' && typeof h.tc === 'string' && num(h.ts) && num(h.score) &&
        (!h.tactics || num(h.tactics.rHat));
    });
  }
  function series(history, accountKey, tc) {
    return clean(history).filter(function (h) { return h.account === accountKey && h.tc === tc; })
      .sort(function (a, b) { return a.ts - b.ts; })
      .map(function (h) {
        var kind = h.kind === 'mini' ? 'mini' : h.kind === 'instant' ? 'instant' : 'full';
        var full = kind === 'full';
        var t = full && h.tactics ? h.tactics : null;
        var o = h.outcome && typeof h.outcome === 'object' ? h.outcome : null;
        var played = !!o && num(o.games) && o.games > 0 && num(o.net);
        return {
          id: String(h.id), ts: h.ts, kind: kind, score: clamp(h.score, 0, 100), verdict: verdictOf(h),
          capped: !!h.capped && kind !== 'instant',
          tactics: t ? t.rHat : null,
          tacticsRef: t && num(t.ref) ? t.ref : null,
          // Quick checks run a shorter drill and never set the baseline, so only full checks are charted.
          reflex: full && h.reflex && num(h.reflex.median) && h.reflex.median > 0 ? h.reflex.median : null,
          games: played ? o.games : 0,
          net: played ? o.net : null,
          perGame: played ? o.net / o.games : null,
          // No result yet: either Elo Guard hasn't looked (it does when that player's page loads)
          // or it looked and the three-hour window is still open.
          unchecked: !o,
          waiting: !!o && !played && !o.final
        };
      });
  }
  // The current baselines, exactly as the next check will use them (EG.scoring.baseline).
  function baselines(history, accountKey, tc) {
    var b = EG.scoring.baseline(clean(history), accountKey, tc);
    return {
      fullChecks: clean(history).filter(function (h) { return h.account === accountKey && h.tc === tc && h.tactics && EG.scoring.isFull(h); }).length,
      tactics: b && num(b.tactics) ? b.tactics : null,
      tacticsN: b ? b.n : 0,
      reflex: b && b.reflexN >= 2 && num(b.reflex) ? b.reflex : null
    };
  }

  /* ---------------- drawing helpers ---------------- */
  function niceStep(span, count) {
    var raw = span / Math.max(1, count), mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), f = raw / mag;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * mag;
  }
  function niceDomain(lo, hi, count, minSpan) {
    if (hi - lo < minSpan) { var mid = (lo + hi) / 2; lo = mid - minSpan / 2; hi = mid + minSpan / 2; }
    var step = niceStep(hi - lo, count);
    var a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step, ticks = [];
    for (var v = a; v <= b + step / 2; v += step) ticks.push(Math.round(v * 1000) / 1000);
    return { lo: a, hi: b, ticks: ticks };
  }
  function f1(x) { return (Math.round(x * 10) / 10).toFixed(1).replace(/\.0$/, ''); }
  function linePath(pts) {
    return pts.map(function (p, i) { return (i ? 'L' : 'M') + f1(p[0]) + ' ' + f1(p[1]); }).join('');
  }
  // A bar from the zero line, square there and rounded (4px) at its data end.
  function barPath(x, w, y0, y1) {
    var h = Math.abs(y1 - y0), r = Math.min(4, w / 2, h);
    if (h < 0.5) return '';
    if (y1 < y0) { // grows upwards
      return 'M' + f1(x) + ' ' + f1(y0) + 'V' + f1(y1 + r) + 'Q' + f1(x) + ' ' + f1(y1) + ' ' + f1(x + r) + ' ' + f1(y1) +
        'H' + f1(x + w - r) + 'Q' + f1(x + w) + ' ' + f1(y1) + ' ' + f1(x + w) + ' ' + f1(y1 + r) + 'V' + f1(y0) + 'Z';
    }
    return 'M' + f1(x) + ' ' + f1(y0) + 'V' + f1(y1 - r) + 'Q' + f1(x) + ' ' + f1(y1) + ' ' + f1(x + r) + ' ' + f1(y1) +
      'H' + f1(x + w - r) + 'Q' + f1(x + w) + ' ' + f1(y1) + ' ' + f1(x + w) + ' ' + f1(y1 - r) + 'V' + f1(y0) + 'Z';
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function text(x, y, s, cls, anchor) {
    return '<text x="' + f1(x) + '" y="' + f1(y) + '"' + (anchor ? ' text-anchor="' + anchor + '"' : '') + (cls ? ' class="' + cls + '"' : '') + '>' + esc(s) + '</text>';
  }
  function hline(x1, x2, y, cls) { return '<line class="' + cls + '" x1="' + f1(x1) + '" x2="' + f1(x2) + '" y1="' + f1(y) + '" y2="' + f1(y) + '"/>'; }

  /* ---------------- the chart ---------------- */
  function Trend(el) {
    this.el = el;
    this.data = null;
    this.active = null;
    this.lastW = 0;
    var self = this;
    // Mouse: follow the pointer, click to pin. Touch and pen: a tap (pointerup), so a scroll that
    // starts on the chart (pointerdown, then pointercancel) never opens or leaves a readout.
    el.addEventListener('pointermove', function (e) { if (e.pointerType === 'mouse') self.pointAt(e.clientX, e.clientY); });
    el.addEventListener('pointerdown', function (e) { if (e.pointerType === 'mouse') self.pointAt(e.clientX, e.clientY); });
    el.addEventListener('pointerup', function (e) { if (e.pointerType !== 'mouse') self.pointAt(e.clientX, e.clientY); });
    el.addEventListener('pointercancel', function () { if (document.activeElement !== el) self.setActive(null); });
    el.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse' && document.activeElement !== el) self.setActive(null); });
    el.addEventListener('focus', function () { if (self.active == null && self.n) { self.row = null; self.setActive(self.n - 1); } });
    el.addEventListener('blur', function () { self.setActive(null); });
    el.addEventListener('keydown', function (e) {
      if (!self.n) return;
      var i = self.active == null ? self.n - 1 : self.active;
      if (e.key === 'ArrowLeft') i--;
      else if (e.key === 'ArrowRight') i++;
      else if (e.key === 'Home') i = 0;
      else if (e.key === 'End') i = self.n - 1;
      else if (e.key === 'Escape') { self.setActive(null); return; }
      else return;
      e.preventDefault();
      self.row = null; // keys: place the readout by the first chart in view
      self.setActive(clamp(i, 0, self.n - 1));
    });
    if (typeof ResizeObserver !== 'undefined') {
      // Also catches the page becoming visible: the History view is rendered before it is shown.
      new ResizeObserver(function () { if (self.el.clientWidth !== self.lastW) self.draw(); }).observe(el);
    }
  }

  // data: {checks (from series), base (from baselines)}
  Trend.prototype.set = function (data) {
    this.data = data;
    this.active = null;
    this.lastW = 0;
    this.draw();
  };

  Trend.prototype.draw = function () {
    var el = this.el, data = this.data;
    var W = el.clientWidth;
    if (!data || !W || el.offsetParent === null) return; // hidden: drawn when it appears
    this.lastW = W;
    this.row = null; // the rows are about to be rebuilt
    var plotL = GUTTER_L, plotR = W - GUTTER_R, plotW = Math.max(60, plotR - plotL);
    var maxN = Math.max(6, Math.floor(plotW / SLOT_MIN));
    var pts = data.checks.slice(-maxN), n = pts.length, slot = plotW / n;
    this.pts = pts; this.n = n; this.geo = { plotL: plotL, plotR: plotL + plotW, slot: slot, W: W };
    function cx(i) { return plotL + slot * (i + 0.5); }
    var base = data.base, html = '';
    var shown = n < data.checks.length ? 'Your latest ' + n + ' of ' + data.checks.length + ' checks.' : '';

    function row(title, note, svgH, body, label) {
      return '<div class="tr-row"><div class="tr-h"><h3>' + esc(title) + '</h3><span>' + esc(note) + '</span></div>' +
        '<svg class="tr-svg" width="' + W + '" height="' + svgH + '" viewBox="0 0 ' + W + ' ' + svgH + '" role="img" aria-label="' + esc(label) + '">' + body +
        '<line class="tr-cross" x1="0" x2="0" y1="0" y2="' + svgH + '" visibility="hidden"/></svg></div>';
    }
    function dots(list, y, cls) {
      var out = '';
      list.forEach(function (p) { out += '<circle class="tr-dot' + (cls ? ' ' + cls : '') + '" data-i="' + p.i + '" cx="' + f1(cx(p.i)) + '" cy="' + f1(y(p.v)) + '" r="4"/>'; });
      return out;
    }
    function yTicks(dom, y, fmt) {
      return dom.ticks.map(function (t) { return hline(plotL, plotL + plotW, y(t), 'tr-grid') + text(plotL - 8, y(t) + 4, fmt(t), 'tr-tick', 'end'); }).join('');
    }
    function refLine(v, y, name, value) {
      var yy = y(v);
      return hline(plotL, plotL + plotW + 4, yy, 'tr-ref') + text(plotL + plotW + 8, yy - 3, name, 'tr-lab') + text(plotL + plotW + 8, yy + 11, value, 'tr-lab');
    }
    function series1(key) {
      var list = [];
      pts.forEach(function (p, i) { if (num(p[key])) list.push({ i: i, v: p[key] }); });
      return list;
    }

    // 1. Readiness score, inside the verdict zones (position and zone name carry the verdict, not colour alone)
    (function () {
      var H = 132, top = 6, bot = 6, y = function (v) { return top + (1 - v / 100) * (H - top - bot); };
      var body = '', Z = zones(), lastY = -99;
      Z.forEach(function (z) {
        body += '<rect class="tr-zone ' + z.key + '" x="' + f1(plotL) + '" width="' + f1(plotW) + '" y="' + f1(y(z.hi)) + '" height="' + f1(y(z.lo) - y(z.hi)) + '"/>';
        if (z.lo > 0) body += hline(plotL, plotL + plotW, y(z.lo), 'tr-grid');
      });
      Z.forEach(function (z) { // zone names in the right gutter, kept apart where bands are thin
        var ly = Math.max((y(z.hi) + y(z.lo)) / 2 + 4, lastY + 12);
        lastY = ly;
        body += text(plotL + plotW + 8, ly, z.name, 'tr-lab');
      });
      [0, 50, 100].forEach(function (t) { body += text(plotL - 8, y(t) + 4, String(t), 'tr-tick', 'end'); });
      var list = pts.map(function (p, i) { return { i: i, v: p.score }; });
      if (list.length > 1) body += '<path class="tr-line" d="' + linePath(list.map(function (p) { return [cx(p.i), y(p.v)]; })) + '"/>';
      body += dots(list, y);
      var last = pts[n - 1];
      html += row('Readiness score', 'by verdict zone', H, body,
        'Readiness score for ' + n + ' checks, from ' + Math.min.apply(null, list.map(function (p) { return p.v; })) + ' to ' + Math.max.apply(null, list.map(function (p) { return p.v; })) +
        '. Latest ' + last.score + ', ' + last.verdict.short + '.');
    })();

    // 2. Tactics rating from puzzles (full checks), with the baseline the next check will use
    (function () {
      var list = series1('tactics');
      var note = base.tactics != null ? 'full checks · dashed line: your usual, the average of your last ' + base.tacticsN
        : 'full checks · your usual appears after 2 full checks (' + Math.max(0, 2 - base.fullChecks) + ' more)';
      if (!list.length) { html += '<div class="tr-row"><div class="tr-h"><h3>Tactics rating from puzzles</h3><span>' + esc(note) + '</span></div><p class="fine">No full checks among these yet. Quick checks have only two puzzles, too few to rate.</p></div>'; return; }
      var vals = list.map(function (p) { return p.v; }).concat(base.tactics != null ? [base.tactics] : []);
      var dom = niceDomain(Math.min.apply(null, vals), Math.max.apply(null, vals), 3, 100);
      var H = 112, top = 8, bot = 8, y = function (v) { return top + (1 - (v - dom.lo) / (dom.hi - dom.lo)) * (H - top - bot); };
      var body = yTicks(dom, y, function (t) { return String(Math.round(t)); });
      if (base.tactics != null) body += refLine(base.tactics, y, 'Usual', String(base.tactics));
      if (list.length > 1) body += '<path class="tr-line" d="' + linePath(list.map(function (p) { return [cx(p.i), y(p.v)]; })) + '"/>';
      body += dots(list, y);
      html += row('Tactics rating from puzzles', note, H, body,
        'Tactics rating over ' + list.length + ' full checks, latest ' + list[list.length - 1].v + (base.tactics != null ? ', your usual ' + base.tactics : '') + '.');
    })();

    // 3. Reflex: median tap time (lower is faster)
    (function () {
      var list = series1('reflex');
      var note = 'lower is faster · full checks' + (base.reflex != null ? ' · dashed line: your usual' : ' · your usual appears after 2 full checks with the drill');
      if (!list.length) { html += '<div class="tr-row"><div class="tr-h"><h3>Reflex: median tap time</h3><span>' + esc(note) + '</span></div><p class="fine">No reflex drills in full checks here yet (skipped drills leave gaps).</p></div>'; return; }
      var vals = list.map(function (p) { return p.v; }).concat(base.reflex != null ? [base.reflex] : []);
      var dom = niceDomain(Math.min.apply(null, vals), Math.max.apply(null, vals), 3, 100);
      var H = 112, top = 8, bot = 8, y = function (v) { return top + (1 - (v - dom.lo) / (dom.hi - dom.lo)) * (H - top - bot); };
      var body = yTicks(dom, y, function (t) { return String(Math.round(t)); });
      if (base.reflex != null) body += refLine(base.reflex, y, 'Usual', base.reflex + ' ms');
      if (list.length > 1) body += '<path class="tr-line" d="' + linePath(list.map(function (p) { return [cx(p.i), y(p.v)]; })) + '"/>';
      body += dots(list, y);
      html += row('Reflex: median tap time, in ms', note, H, body,
        'Reflex median over ' + list.length + ' full checks, latest ' + list[list.length - 1].v + ' milliseconds' + (base.reflex != null ? ', your usual ' + base.reflex : '') + '. Lower is faster.');
    })();

    // 4. Rating change per game in the rated games after each check
    (function () {
      var list = series1('perGame'), open = pts.filter(function (p) { return p.waiting || p.unchecked; }).length;
      var note = 'rated games within 3 hours of the check' + (open ? ' · ' + open + ' without a result yet' : '');
      if (!list.length) { html += '<div class="tr-row"><div class="tr-h"><h3>Rating change per game afterwards</h3><span>' + esc(note) + '</span></div><p class="fine">Play rated games after a check, then open that player here again: what happened to your rating fills in.</p></div>'; return; }
      var m = niceDomain(0, Math.max(4, Math.max.apply(null, list.map(function (p) { return Math.abs(p.v); }))), 2, 0).hi;
      var H = 104, top = 8, bot = 8, y = function (v) { return top + (1 - (v + m) / (2 * m)) * (H - top - bot); };
      var body = '', bw = Math.min(24, Math.max(3, slot * 0.6));
      [m, -m].forEach(function (t) { body += hline(plotL, plotL + plotW, y(t), 'tr-grid') + text(plotL - 8, y(t) + 4, signed(t), 'tr-tick', 'end'); });
      body += text(plotL - 8, y(0) + 4, '0', 'tr-tick', 'end');
      list.forEach(function (p) {
        var d = barPath(cx(p.i) - bw / 2, bw, y(0), y(p.v));
        if (d) body += '<path class="tr-bar ' + (p.v >= 0 ? 'up' : 'down') + '" data-i="' + p.i + '" d="' + d + '"/>';
      });
      body += hline(plotL, plotL + plotW, y(0), 'tr-axis') + text(plotL + plotW + 8, y(0) + 4, 'per game', 'tr-lab');
      var up = list.filter(function (p) { return p.v > 0; }).length;
      html += row('Rating change per game afterwards', note, H, body,
        'Rating change per game after ' + list.length + ' checks: ' + up + ' up, ' + (list.length - up) + ' down or level.');
    })();

    // shared x axis: dates under the columns, spaced so labels never touch
    (function () {
      var H = 20, body = '', lastX = -1e9, lastDay = '', minGap = 58, idx = [];
      for (var i = 0; i < n; i++) idx.push(i);
      idx.forEach(function (i) {
        var d = day(pts[i].ts), x = cx(i);
        var isLast = i === n - 1;
        if (d === lastDay) return;
        if (x - lastX < minGap) {
          if (!isLast) return;
          if (body) body = body.slice(0, body.lastIndexOf('<text')); // the newest date wins over the one before it
        }
        body += text(clamp(x, plotL + 20, plotL + plotW - 20), 14, d, 'tr-tick', 'middle');
        lastX = x;
        lastDay = d;
      });
      html += '<svg class="tr-x" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true">' + body + '</svg>';
    })();

    el.innerHTML = '<div class="tr-rows">' + html + '</div>' + (shown ? '<p class="fine">' + esc(shown) + '</p>' : '') +
      '<div class="tr-tip" role="status" aria-live="polite" hidden></div>';
    this.tip = el.querySelector('.tr-tip');
    if (this.active != null) this.setActive(Math.min(this.active, n - 1));
  };

  Trend.prototype.pointAt = function (clientX, clientY) {
    if (!this.n || !this.geo) return;
    var r = this.el.getBoundingClientRect(), x = clientX - r.left, g = this.geo;
    if (x < g.plotL - 24 || x > g.plotR + 8) { if (document.activeElement !== this.el) this.setActive(null); return; }
    // the chart row under the pointer: the readout goes above or below it, never over it
    var rows = this.el.querySelectorAll('.tr-row'), row = null;
    for (var k = 0; k < rows.length; k++) { var rr = rows[k].getBoundingClientRect(); if (clientY >= rr.top - 9 && clientY <= rr.bottom + 9) { row = rows[k]; break; } }
    var i = clamp(Math.floor((x - g.plotL) / g.slot), 0, this.n - 1);
    if (row !== this.row) { this.row = row; this.active = null; }
    this.setActive(i);
  };

  // Vertical place for the readout: next to the row being read, inside the window.
  Trend.prototype.placeTip = function () {
    var tip = this.tip, el = this.el, er = el.getBoundingClientRect(), h = tip.offsetHeight, vh = root.innerHeight || 800;
    var rows = el.querySelectorAll('.tr-row'), row = this.row;
    if (!row) { // keyboard: the first chart in view
      for (var k = 0; k < rows.length; k++) { if (rows[k].getBoundingClientRect().bottom > 40) { row = rows[k]; break; } }
      row = row || rows[0];
    }
    if (!row) return;
    var rr = row.getBoundingClientRect(), first = row === rows[0];
    var above = rr.top - h - 6, below = rr.bottom + 6, top;
    if (!first && above >= 8) top = above;                 // above the row, in view
    else if (below + h <= vh - 8) top = below;              // or below it
    else if (above >= 8) top = above;
    else top = Math.max(8, Math.min(vh - h - 8, rr.top));  // no room either side: keep it on screen
    tip.style.top = Math.round(top - er.top) + 'px';
  };

  Trend.prototype.setActive = function (i) {
    var el = this.el;
    if (!this.n || !this.tip) return;
    if (i === this.active && i != null && !this.tip.hidden) return;
    this.active = i;
    var g = this.geo, x = i == null ? 0 : g.plotL + g.slot * (i + 0.5);
    el.querySelectorAll('.tr-cross').forEach(function (c) {
      c.setAttribute('x1', f1(x)); c.setAttribute('x2', f1(x));
      c.setAttribute('visibility', i == null ? 'hidden' : 'visible');
    });
    el.querySelectorAll('.tr-dot').forEach(function (d) { d.setAttribute('r', +d.getAttribute('data-i') === i ? '5.5' : '4'); });
    el.querySelectorAll('.tr-bar').forEach(function (b) { b.classList.toggle('on', +b.getAttribute('data-i') === i); });
    var tip = this.tip;
    if (i == null) { tip.hidden = true; return; }
    fillTip(tip, this.pts[i], this.data.base);
    tip.hidden = false;
    var w = tip.offsetWidth, left = x + 14;
    if (left + w > g.W) left = x - 14 - w;
    tip.style.left = Math.max(0, Math.min(g.W - w, left)) + 'px';
    this.placeTip();
  };

  // Tooltip rows: the value first and strong, then what it is. Built with textContent only.
  function fillTip(tip, p, base) {
    while (tip.firstChild) tip.removeChild(tip.firstChild);
    var head = document.createElement('h4');
    head.textContent = when(p.ts) + ' · ' + (p.kind === 'mini' ? 'Quick check' : p.kind === 'instant' ? 'Instant verdict' : 'Full check');
    tip.appendChild(head);
    function line(value, label) {
      var d = document.createElement('div'), b = document.createElement('b'), s = document.createElement('span');
      b.textContent = value; s.textContent = label;
      d.appendChild(b); d.appendChild(s);
      tip.appendChild(d);
    }
    line(String(p.score), 'readiness · ' + p.verdict.short + (p.capped ? ' (capped by a stop rule)' : ''));
    if (p.tactics != null) line(String(p.tactics), 'tactics' + (p.tacticsRef != null ? ' · ' + signed(p.tactics - p.tacticsRef) + ' vs expected then' : ''));
    else line('—', p.kind === 'full' ? 'tactics' : p.kind === 'mini' ? 'tactics · quick checks aren’t rated' : 'tactics · no puzzles');
    line(p.reflex != null ? p.reflex + ' ms' : '—', p.reflex != null ? 'reflex median' : p.kind === 'full' ? 'reflex · drill skipped' : 'reflex · full checks only');
    if (p.perGame != null) line(signed(p.perGame, 1), 'per game afterwards · ' + p.games + (p.games === 1 ? ' game, ' : ' games, ') + signed(p.net));
    else line('—', p.unchecked ? 'afterwards · not checked yet: open this player’s page to update'
      : p.waiting ? 'afterwards · waiting for games' : 'afterwards · no rated games within 3 hours');
  }

  EG.trends = {
    series: series,
    baselines: baselines,
    create: function (el) { return new Trend(el); }
  };
})(typeof window !== 'undefined' ? window : globalThis);
