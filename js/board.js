/* Elo Guard — interactive chessboard (drag or click to move, promotion picker, arrows, highlights).
 * The board knows nothing about chess rules: the owner passes canMove(sq) and dests(sq)
 * callbacks and receives onMove(from, to, promotion). */
(function (root) {
  'use strict';
  var EG = (root.EG = root.EG || {});
  var FILES = 'abcdefgh';
  var reduceMotion = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function Board(el, opts) {
    this.el = el;
    this.opts = opts || {};
    this.orientation = this.opts.orientation || 'white';
    this.pieces = {};      // square -> code ('wN')
    this.els = {};         // square -> piece element
    this.interactive = false;
    this.selected = null;
    this.dests = [];
    this.drag = null;
    this.marks = {};
    this.build();
  }

  Board.prototype.build = function () {
    var el = this.el;
    el.classList.add('board');
    el.innerHTML = '<div class="sqs"></div><div class="pcs"></div><svg class="arrows" viewBox="0 0 8 8" aria-hidden="true"></svg>' +
      '<div class="promo" hidden></div>';
    this.sqsEl = el.querySelector('.sqs');
    this.pcsEl = el.querySelector('.pcs');
    this.arrowsEl = el.querySelector('.arrows');
    this.promoEl = el.querySelector('.promo');
    this.buildSquares();
    var self = this;
    el.addEventListener('pointerdown', function (e) { self.down(e); });
    el.addEventListener('pointermove', function (e) { self.move(e); });
    el.addEventListener('pointerup', function (e) { self.up(e); });
    el.addEventListener('pointercancel', function () { self.cancelDrag(); });
    el.addEventListener('contextmenu', function (e) { if (self.interactive) e.preventDefault(); });
  };

  Board.prototype.buildSquares = function () {
    var html = '';
    for (var row = 0; row < 8; row++) {
      for (var col = 0; col < 8; col++) {
        var sq = this.sqName(col, row);
        var fi = FILES.indexOf(sq[0]), rk = +sq[1];
        var light = (fi + rk) % 2 === 0; // fi counts from 0, rk from 1: a1 is dark, h1 is light
        var coords = '';
        if (col === 0) coords += '<span class="co r">' + rk + '</span>';
        if (row === 7) coords += '<span class="co f">' + sq[0] + '</span>';
        html += '<div class="sq ' + (light ? 'l' : 'd') + '" data-sq="' + sq + '">' + coords + '</div>';
      }
    }
    this.sqsEl.innerHTML = html;
    this.sqEls = {};
    var list = this.sqsEl.children;
    for (var i = 0; i < list.length; i++) this.sqEls[list[i].dataset.sq] = list[i];
  };

  Board.prototype.sqName = function (col, row) {
    var f = this.orientation === 'white' ? col : 7 - col;
    var r = this.orientation === 'white' ? 7 - row : row;
    return FILES[f] + (r + 1);
  };
  Board.prototype.colRow = function (sq) {
    var f = FILES.indexOf(sq[0]), r = +sq[1] - 1;
    return this.orientation === 'white' ? [f, 7 - r] : [7 - f, r];
  };
  Board.prototype.sqAt = function (x, y) {
    var r = this.el.getBoundingClientRect();
    var col = Math.floor(((x - r.left) / r.width) * 8);
    var row = Math.floor(((y - r.top) / r.height) * 8);
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    return this.sqName(col, row);
  };

  Board.prototype.setOrientation = function (o) {
    if (o === this.orientation) return;
    this.orientation = o;
    var keep = this.marks;
    this.buildSquares();
    this.marks = {};
    for (var sq in keep) this.mark(sq, keep[sq]);
    for (var s in this.els) this.place(s, this.els[s], false);
    this.clearArrows();
  };

  /* ---------- pieces ---------- */
  Board.prototype.place = function (sq, el, animate) {
    var cr = this.colRow(sq);
    el.style.transition = animate && !reduceMotion ? '' : 'none';
    el.style.transform = 'translate(' + cr[0] * 100 + '%,' + cr[1] * 100 + '%)';
    if (!animate || reduceMotion) { void el.offsetWidth; el.style.transition = ''; }
  };
  Board.prototype.makePiece = function (code) {
    var el = document.createElement('div');
    el.className = 'pc';
    el.style.backgroundImage = EG.pieceUrl(code);
    el.dataset.code = code;
    return el;
  };

  // Diff the displayed pieces against a new {square: code} map, animating moved pieces.
  Board.prototype.setPosition = function (map, animate) {
    var oldEls = this.els, newEls = {}, used = {};
    var sq, code;
    var pending = [];
    for (sq in map) {
      if (oldEls[sq] && oldEls[sq].dataset.code === map[sq]) { newEls[sq] = oldEls[sq]; used[sq] = true; }
      else pending.push(sq);
    }
    var self = this;
    pending.forEach(function (to) {
      code = map[to];
      var best = null, bestD = 99, tcr = self.colRow(to);
      for (var from in oldEls) {
        if (used[from] || oldEls[from].dataset.code !== code || map[from] === code) continue;
        var fcr = self.colRow(from), d = Math.abs(fcr[0] - tcr[0]) + Math.abs(fcr[1] - tcr[1]);
        if (d < bestD) { bestD = d; best = from; }
      }
      var el;
      if (best) { el = oldEls[best]; used[best] = true; self.place(to, el, animate); }
      else { el = self.makePiece(code); self.place(to, el, false); self.pcsEl.appendChild(el); }
      newEls[to] = el;
    });
    for (sq in oldEls) {
      if (!used[sq]) {
        var gone = oldEls[sq];
        if (animate && !reduceMotion) { gone.classList.add('gone'); setTimeout(rm.bind(null, gone), 200); }
        else rm(gone);
      }
    }
    this.els = newEls;
    this.pieces = Object.assign({}, map);
  };
  function rm(el) { if (el.parentNode) el.parentNode.removeChild(el); }

  Board.prototype.clear = function () { this.setPosition({}, false); this.clearMarks(); this.clearArrows(); };

  // Show a single piece instantly (reflex drill).
  Board.prototype.pop = function (sq, code) {
    var map = {}; map[sq] = code;
    this.setPosition(map, false);
    var el = this.els[sq];
    if (el) { el.classList.add('popin'); }
  };

  /* ---------- highlights ---------- */
  Board.prototype.mark = function (sq, cls) {
    if (!sq || !this.sqEls[sq]) return;
    if (this.marks[sq]) this.sqEls[sq].classList.remove.apply(this.sqEls[sq].classList, this.marks[sq].split(' '));
    this.marks[sq] = cls;
    this.sqEls[sq].classList.add.apply(this.sqEls[sq].classList, cls.split(' '));
  };
  Board.prototype.clearMarks = function (cls) {
    for (var sq in this.marks) {
      if (cls && this.marks[sq].indexOf(cls) < 0) continue;
      this.sqEls[sq] && this.sqEls[sq].classList.remove.apply(this.sqEls[sq].classList, this.marks[sq].split(' '));
      delete this.marks[sq];
    }
  };
  Board.prototype.setLastMove = function (from, to) {
    this.clearMarks('last');
    if (from) this.mark(from, 'last');
    if (to) this.mark(to, 'last');
  };
  Board.prototype.setCheck = function (sq) {
    var cur = this.el.querySelector('.sq.check');
    if (cur) cur.classList.remove('check');
    if (sq && this.sqEls[sq]) this.sqEls[sq].classList.add('check');
  };
  Board.prototype.flash = function (sq, cls) {
    var el = this.sqEls[sq];
    if (!el) return;
    el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls);
    setTimeout(function () { el.classList.remove(cls); }, 900);
  };

  function svgEl(name, attrs) {
    var n = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (var k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  }
  // Arrow from one square to another, drawn as a line plus a triangular head.
  Board.prototype.arrow = function (from, to, cls) {
    var a = this.colRow(from), b = this.colRow(to);
    var x1 = a[0] + 0.5, y1 = a[1] + 0.5, x2 = b[0] + 0.5, y2 = b[1] + 0.5;
    var dx = x2 - x1, dy = y2 - y1, len = Math.sqrt(dx * dx + dy * dy) || 1;
    var ux = dx / len, uy = dy / len, head = 0.44, hw = 0.27;
    var bx = x2 - ux * head, by = y2 - uy * head;
    var g = svgEl('g', { 'class': 'ar ' + (cls || '') });
    g.appendChild(svgEl('line', { x1: x1 + ux * 0.18, y1: y1 + uy * 0.18, x2: bx, y2: by }));
    g.appendChild(svgEl('polygon', { points: [x2, y2, bx - uy * hw, by + ux * hw, bx + uy * hw, by - ux * hw].join(' ') }));
    this.arrowsEl.appendChild(g);
  };
  Board.prototype.clearArrows = function () {
    while (this.arrowsEl.firstChild) this.arrowsEl.removeChild(this.arrowsEl.firstChild);
  };

  /* ---------- selection & moving ---------- */
  Board.prototype.setInteractive = function (on) {
    this.interactive = !!on;
    this.el.classList.toggle('live', this.interactive);
    if (!on) { this.deselect(); this.cancelDrag(); this.closePromo(null); }
  };
  Board.prototype.select = function (sq) {
    this.deselect();
    this.selected = sq;
    this.mark(sq, 'sel');
    this.dests = (this.opts.dests && this.opts.dests(sq)) || [];
    var self = this;
    this.dests.forEach(function (d) { self.mark(d, self.pieces[d] ? 'dest cap' : 'dest'); });
  };
  Board.prototype.deselect = function () {
    if (this.selected) {
      var sel = this.selected;
      this.clearMarks('dest');
      if (this.marks[sel] === 'sel') { this.sqEls[sel].classList.remove('sel'); delete this.marks[sel]; }
    }
    this.selected = null;
    this.dests = [];
  };
  Board.prototype.down = function (e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    var sq = this.sqAt(e.clientX, e.clientY);
    if (!sq) return;
    if (this.opts.onTap) this.opts.onTap(sq, e);
    if (!this.interactive || this.promoOpen) return;
    e.preventDefault();
    if (this.selected && this.selected !== sq) {
      var target = this.castleAlias(this.selected, sq);
      if (this.dests.indexOf(target) >= 0) { this.tryMove(this.selected, target); return; }
    }
    var mine = this.pieces[sq] && this.opts.canMove && this.opts.canMove(sq);
    if (!mine) { this.deselect(); return; }
    var was = this.selected === sq;
    this.select(sq);
    this.drag = { sq: sq, x: e.clientX, y: e.clientY, started: false, was: was, el: this.els[sq], id: e.pointerId };
    try { this.el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  };
  Board.prototype.move = function (e) {
    var d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    if (!d.started) {
      if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) < 5) return;
      d.started = true;
      d.el.classList.add('drag');
    }
    var r = this.el.getBoundingClientRect(), s = r.width / 8;
    d.el.style.transition = 'none';
    d.el.style.transform = 'translate(' + (e.clientX - r.left - s / 2) + 'px,' + (e.clientY - r.top - s / 2) + 'px)';
    var over = this.sqAt(e.clientX, e.clientY);
    var hov = this.el.querySelector('.sq.hov');
    if (hov) hov.classList.remove('hov');
    if (over && this.dests.indexOf(over) >= 0) this.sqEls[over].classList.add('hov');
  };
  Board.prototype.up = function (e) {
    var d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    this.drag = null;
    var hov = this.el.querySelector('.sq.hov');
    if (hov) hov.classList.remove('hov');
    if (!d.started) { if (d.was) this.deselect(); return; }
    d.el.classList.remove('drag');
    var to = this.sqAt(e.clientX, e.clientY);
    if (to && to !== d.sq) {
      var target = this.castleAlias(d.sq, to);
      if (this.dests.indexOf(target) >= 0) { this.tryMove(d.sq, target); return; }
    }
    this.place(d.sq, d.el, true);
    if (to !== d.sq) this.deselect();
  };
  Board.prototype.cancelDrag = function () {
    if (!this.drag) return;
    var d = this.drag;
    this.drag = null;
    if (d.el) { d.el.classList.remove('drag'); this.place(d.sq, d.el, true); }
  };
  // King dropped on its own rook → the castling destination.
  Board.prototype.castleAlias = function (from, to) {
    var p = this.pieces[from], t = this.pieces[to];
    if (!p || p[1] !== 'K' || !t || t !== p[0] + 'R' || from[1] !== to[1]) return to;
    return (to[0] > from[0] ? 'g' : 'c') + from[1];
  };
  Board.prototype.tryMove = function (from, to) {
    var code = this.pieces[from];
    this.deselect();
    var self = this;
    var lastRank = code === 'wP' ? '8' : code === 'bP' ? '1' : null;
    if (lastRank && to[1] === lastRank) {
      this.place(from, this.els[from], true);
      this.askPromotion(code[0]).then(function (p) { if (p) self.opts.onMove(from, to, p); });
      return;
    }
    this.opts.onMove(from, to);
  };

  Board.prototype.askPromotion = function (color) {
    var self = this;
    return new Promise(function (resolve) {
      self.promoOpen = true;
      self.promoResolve = resolve;
      var html = '<div class="promo-box" role="dialog" aria-label="Promote to"><p>Promote to</p><div>';
      ['q', 'n', 'r', 'b'].forEach(function (p) {
        var names = { q: 'Queen', n: 'Knight', r: 'Rook', b: 'Bishop' };
        html += '<button type="button" data-p="' + p + '" aria-label="' + names[p] + '" style="background-image:' + EG.pieceUrl(color + p.toUpperCase()).replace(/"/g, '&quot;') + '"></button>';
      });
      html += '</div><button type="button" class="promo-x" data-p="">Cancel</button></div>';
      self.promoEl.innerHTML = html;
      self.promoEl.hidden = false;
      self.promoEl.onclick = function (e) {
        var b = e.target.closest('button');
        if (b) self.closePromo(b.dataset.p || null);
      };
      var first = self.promoEl.querySelector('button');
      if (first) first.focus();
    });
  };
  Board.prototype.closePromo = function (p) {
    if (!this.promoOpen) return;
    this.promoOpen = false;
    this.promoEl.hidden = true;
    this.promoEl.innerHTML = '';
    var r = this.promoResolve;
    this.promoResolve = null;
    if (r) r(p);
  };

  // {square: code} from a chess.js instance.
  Board.fromChess = function (chess) {
    var map = {}, b = chess.board();
    for (var r = 0; r < 8; r++) {
      for (var f = 0; f < 8; f++) {
        var p = b[r][f];
        if (p) map[FILES[f] + (8 - r)] = p.color + p.type.toUpperCase();
      }
    }
    return map;
  };

  EG.Board = Board;
})(typeof window !== 'undefined' ? window : globalThis);
