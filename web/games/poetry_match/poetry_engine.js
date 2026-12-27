/* Poetry Match engine: pure logic, no DOM.
   Board: a centered half-tile stepped pyramid of radical tiles (5 to 8 layers, bottom widest).
   Every component set is duplicated MULTIPLIER times, so a round has roughly 80 to 110 tiles.
   Side piles: two draw piles beside the tray. The tray auto-fuses components into any unfinished character copy.
   Win: board clear. Every tile (board, piles, tray) is consumed; each fusion removes exactly one copy of a character.
   Dictionary: window.CHAR_ATOMS (char_atoms.js) maps each corpus character to its 1 to 3 components. */
(function (global) {
  'use strict';

  const TILE_W = 44;
  const TILE_H = 52;
  const BOARD_W = 520; // logical board extent (last tile right edge is at most BOARD_W)
  const BOARD_H = 420;
  const GX = 44; // same-layer grid step: adjacent tiles on one layer never overlap
  const GY = 52;
  const PARITY_DX = 22; // odd layers are offset half a tile so they interlock with the layer below
  const PARITY_DY = 26;
  const TRAY_CAP = 7;
  const SHORT_MAX = 60;
  const EXCERPT_MIN = 30;
  const EXCERPT_MAX = 50;
  const MULTIPLIER = 2; // every component set is duplicated this many times
  const TILES_PER_LAYER = 20; // target board tiles per layer
  const LAYER_MIN = 5;
  const LAYER_MAX = 8;
  const LAYER_TAPER = 0.6; // top layer ellipse radius is (1 - LAYER_TAPER) of the bottom one
  const SIDE_FRACTION = 0.12;
  const SIDE_MAX = 14;
  const WAVE_SEED_STEP = 0x9E3779B9;
  const MODES = { RACE: 'race', ENDLESS: 'endless' };
  const OVERLAP_RATIO = 0.85;

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Components of one character from the dictionary. A missing dictionary is a load error.
  function atomsOf(ch) {
    const dict = global.CHAR_ATOMS;
    if (!dict) throw new Error('char_atoms.js not loaded: CHAR_ATOMS missing');
    const s = dict[ch];
    return s ? [...s] : [ch];
  }

  // Random run of whole sentences inside ONE poem, totalling EXCERPT_MIN..EXCERPT_MAX characters.
  function sliceWithin(sents, rng) {
    const n = sents.length;
    for (let attempt = 0; attempt < 200; attempt++) {
      const si = Math.floor(rng() * n);
      const picked = [];
      let total = 0;
      for (let j = si; j < n; j++) {
        if (total + sents[j].length > EXCERPT_MAX) break;
        picked.push(sents[j]);
        total += sents[j].length;
        if (total >= EXCERPT_MIN && rng() < 0.5) break;
      }
      if (total >= EXCERPT_MIN) return picked;
    }
    const out = [];
    let t = 0;
    for (let j = 0; j < n && t < EXCERPT_MIN; j++) {
      if (t + sents[j].length > EXCERPT_MAX) break;
      out.push(sents[j]);
      t += sents[j].length;
    }
    return out;
  }

  // Every client derives the same poem and excerpt from the shared seed.
  function buildRound(seed) {
    const lib = global.PoemLibrary;
    const s = seed >>> 0;
    const rng = mulberry32(s);
    const idx = Math.floor(rng() * lib.POEMS.length);
    const poem = lib.POEMS[idx];
    const full = poem.sents.join('');
    const excerpt = full.length > SHORT_MAX;
    const sentences = excerpt ? sliceWithin(poem.sents, rng) : poem.sents.slice();
    return {
      seed: s,
      poem: { title: poem.title, author: poem.author, dynasty: poem.dynasty },
      sentences,
      excerpt,
    };
  }

  function waveSeed(baseSeed, wave) {
    return ((baseSeed >>> 0) + Math.imul(wave, WAVE_SEED_STEP)) >>> 0;
  }

  // Two tiles overlap when both axis distances are under 85% of the tile size.
  function overlaps(a, b) {
    return Math.abs(a.px - b.px) < TILE_W * OVERLAP_RATIO && Math.abs(a.py - b.py) < TILE_H * OVERLAP_RATIO;
  }

  // About TILES_PER_LAYER board tiles per layer, clamped to LAYER_MIN..LAYER_MAX layers.
  function layerCountFor(count) {
    return Math.max(LAYER_MIN, Math.min(LAYER_MAX, Math.round(count / TILES_PER_LAYER)));
  }

  // Pyramid layout. Layer l (0 is the bottom) uses parity l % 2 so it interlocks with its neighbours
  // at half-tile offsets. Each layer is an ellipse that shrinks toward the top, so the mesh tapers like a pyramid.
  // Positions on one layer never overlap (grid step 44 x 52 is larger than the 85% overlap threshold).
  function makeLayout(rng, count) {
    if (count <= 0) return [];
    const L = layerCountFor(count);
    const cx = (BOARD_W - TILE_W) / 2;
    const cy = (BOARD_H - TILE_H) / 2;
    const weights = [];
    let wsum = 0;
    for (let l = 0; l < L; l++) {
      const w = 1 - 0.5 * (l / L); // bottom layers are heavier
      weights.push(w);
      wsum += w;
    }
    const quota = weights.map((w) => Math.floor(count * w / wsum));
    let rest = count - quota.reduce((a, b) => a + b, 0);
    for (let i = 0; rest > 0; i = (i + 1) % L, rest--) quota[i]++;

    const out = [];
    const used = new Set();
    let leftover = 0;
    for (let l = 0; l < L; l++) {
      const need = quota[l] + leftover;
      const scale = 1 - LAYER_TAPER * (l / Math.max(1, L - 1));
      const rx = cx * scale;
      const ry = cy * scale;
      const par = l % 2;
      const cand = [];
      for (let x = par * PARITY_DX; x <= BOARD_W - TILE_W + 0.01; x += GX) {
        for (let y = par * PARITY_DY; y <= BOARD_H - TILE_H + 0.01; y += GY) {
          const nx = (x - cx) / Math.max(1, rx);
          const ny = (y - cy) / Math.max(1, ry);
          const d = nx * nx + ny * ny;
          if (d <= 1.0001) cand.push({ x, y, d: d + rng() * 0.12 });
        }
      }
      cand.sort((a, b) => a.d - b.d);
      let taken = 0;
      for (const c of cand) {
        if (taken >= need) break;
        const key = l + ':' + c.x + ':' + c.y;
        if (used.has(key)) continue;
        used.add(key);
        out.push({ px: c.x, py: c.y, layer: l });
        taken++;
      }
      leftover = need - taken;
    }
    // Capacity fallback: fill any remaining slots on the lower layers, so no tile is dropped.
    for (let l = 0; leftover > 0 && l < L; l++) {
      const par = l % 2;
      for (let x = par * PARITY_DX; leftover > 0 && x <= BOARD_W - TILE_W + 0.01; x += GX) {
        for (let y = par * PARITY_DY; leftover > 0 && y <= BOARD_H - TILE_H + 0.01; y += GY) {
          const key = l + ':' + x + ':' + y;
          if (used.has(key)) continue;
          used.add(key);
          out.push({ px: x, py: y, layer: l });
          leftover--;
        }
      }
    }
    if (out.length !== count) throw new Error('layout failed: placed ' + out.length + ' of ' + count);
    return out;
  }

  // Builds every tile. The shuffled list is split: board tiles get pyramid positions, the rest fill two side piles.
  // home records where a tile returns to on move-out.
  function makeBoard(seed, tileChars) {
    const rng = mulberry32(seed);
    const order = tileChars.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = order[i]; order[i] = order[j]; order[j] = tmp;
    }
    const total = tileChars.length;
    const sideEach = Math.min(SIDE_MAX, Math.floor(total * SIDE_FRACTION));
    const boardN = total - 2 * sideEach;
    const layout = makeLayout(rng, boardN);
    const tiles = [];
    for (let k = 0; k < total; k++) {
      const src = tileChars[order[k]];
      const t = { id: k, char: src.glyph, owner: src.owner, stack: k + 1, px: -1, py: -1, layer: -1, loc: 'board', home: 'board' };
      if (k < boardN) {
        t.px = layout[k].px;
        t.py = layout[k].py;
        t.layer = layout[k].layer;
      } else if (k < boardN + sideEach) {
        t.loc = 'left';
        t.home = 'left';
      } else {
        t.loc = 'right';
        t.home = 'right';
      }
      tiles.push(t);
    }
    return tiles;
  }

  // A board tile is blocked when any tile on a higher layer overlaps it.
  function isBlocked(t, tiles) {
    if (t.loc !== 'board') return false;
    for (const o of tiles) {
      if (o.loc === 'board' && o.layer > t.layer && overlaps(o, t)) return true;
    }
    return false;
  }

  // Top tile of a side pile (the only revealed one), or null.
  function topOfSide(tiles, side) {
    let best = null;
    for (const t of tiles) {
      if (t.loc === side && (!best || t.stack > best.stack)) best = t;
    }
    return best;
  }

  // Clickable now: an unblocked board tile, or the top tile of a side pile.
  function isAvailable(t, tiles) {
    if (t.loc === 'board') return !isBlocked(t, tiles);
    if (t.loc === 'left' || t.loc === 'right') {
      const top = topOfSide(tiles, t.loc);
      return !!top && top.id === t.id;
    }
    return false;
  }

  // Finds a pending character copy (easiest first, then lowest index) whose components the tray holds.
  function findFusion(trayGlyphs, pending, atomsByIdx) {
    let best = null;
    for (const p of pending) {
      const need = atomsByIdx[p.idx];
      const have = trayGlyphs.slice();
      const used = [];
      let ok = true;
      for (const g of need) {
        const k = have.indexOf(g);
        if (k < 0) { ok = false; break; }
        have.splice(k, 1);
        used.push(g);
      }
      if (ok && (!best || need.length < best.need.length || (need.length === best.need.length && p.idx < best.idx))) {
        best = { idx: p.idx, need: used };
      }
    }
    return best;
  }

  class PoetryGame {
    constructor(opts) {
      this.mode = opts.mode === MODES.ENDLESS ? MODES.ENDLESS : MODES.RACE;
      this.seed = opts.seed >>> 0;
      this.baseSeed = (opts.baseSeed === undefined ? opts.seed : opts.baseSeed) >>> 0;
      this.wave = opts.wave || 1;
      this.score = opts.score || 0;
      this.combo = opts.combo || 0;
      this.bestCombo = opts.bestCombo || 0;
      this.carry = opts.carry || 0;
      this.round = opts.round || null;
      this.chars = opts.chars.slice();
      this.atomsByIdx = opts.atomsByIdx.map((a) => a.slice());
      this.multiplier = MULTIPLIER;
      this.trayCap = TRAY_CAP;
      this.waveBonus = 0;
      this.reset();
    }

    reset() {
      const tileChars = [];
      for (let m = 0; m < this.multiplier; m++) {
        this.atomsByIdx.forEach((atoms, idx) => {
          atoms.forEach((glyph) => tileChars.push({ glyph, owner: idx }));
        });
      }
      this.tiles = makeBoard(this.seed, tileChars);
      this.seq = this.tiles.length + 1;
      this.tray = [];
      this.copies = this.chars.map(() => 0); // fused copies per character position
      this.filled = this.chars.map(() => false); // lit on the target bar once one copy is fused
      this.matched = 0;
      this.moves = 0;
      this.shuffles = 0;
      this.history = [];
      this.state = 'READY';
      this.startAt = 0;
      this.final = 0;
    }

    // Fusions needed to clear the board: every character position times its copies.
    get total() { return this.chars.length * this.multiplier; }

    percent() { return Math.round(this.matched * 1000 / this.total) / 10; }

    elapsed(now) {
      return this.carry + (this.state === 'PLAYING' ? now - this.startAt : this.final);
    }

    // Pending = character positions that still have copies to fuse.
    _pending() {
      const out = [];
      this.copies.forEach((n, idx) => { if (n < this.multiplier) out.push({ idx }); });
      return out;
    }

    _snap() {
      this.history.push(JSON.stringify({
        t: this.tiles, tray: this.tray, cp: this.copies, f: this.filled, m: this.matched, mv: this.moves, s: this.score, c: this.combo, q: this.seq,
      }));
      if (this.history.length > 200) this.history.shift();
    }

    // Fuses while the tray can complete any pending copy. Each fusion clears its component tiles.
    _fuseAll() {
      let gained = 0;
      for (;;) {
        const trayGlyphs = this.tray.map((id) => this.tiles[id].char);
        const f = findFusion(trayGlyphs, this._pending(), this.atomsByIdx);
        if (!f) break;
        for (const g of f.need) {
          const k = this.tray.findIndex((id) => this.tiles[id].char === g);
          this.tiles[this.tray[k]].loc = 'gone';
          this.tray.splice(k, 1);
        }
        this.copies[f.idx]++;
        this.filled[f.idx] = true;
        this.matched++;
        gained++;
        this.score += 5 + 5 * f.need.length;
      }
      return gained;
    }

    _finishCheck(now) {
      if (this.matched >= this.total) {
        this.state = 'WON';
        this.final = now - this.startAt;
        if (this.mode === MODES.ENDLESS) {
          const secs = Math.floor(this.final / 1000);
          this.waveBonus = 100 * this.wave + Math.max(0, 120 - secs) * 5;
          this.score += this.waveBonus;
        }
      } else if (this._locked()) {
        this.state = 'LOCKED';
        this.final = now - this.startAt;
      }
    }

    // Locked: tray full and no pending copy can fuse.
    _locked() {
      if (this.tray.length < this.trayCap) return false;
      const trayGlyphs = this.tray.map((id) => this.tiles[id].char);
      return !findFusion(trayGlyphs, this._pending(), this.atomsByIdx);
    }

    clickTile(id, now) {
      if (this.state !== 'READY' && this.state !== 'PLAYING') return { ok: false, reason: 'not_playing' };
      const t = this.tiles[id];
      if (!t || t.loc === 'gone' || t.loc === 'tray') return { ok: false, reason: 'gone' };
      if (!isAvailable(t, this.tiles)) {
        return { ok: false, reason: t.loc === 'board' ? 'blocked' : 'buried' };
      }
      if (this.tray.length >= this.trayCap) return { ok: false, reason: 'tray_full' };
      if (this.state === 'READY') { this.state = 'PLAYING'; this.startAt = now; }
      this._snap();
      t.loc = 'tray';
      this.moves++;
      this.tray.push(id);
      const before = this.matched;
      const fused = this._fuseAll();
      if (fused > 0) {
        this.combo++;
        if (this.combo > this.bestCombo) this.bestCombo = this.combo;
      } else {
        this.combo = 0;
      }
      this._finishCheck(now);
      return { ok: true, fused, gained: this.matched - before, state: this.state };
    }

    undo(now) {
      if (this.state === 'WON' || !this.history.length) return false;
      const s = JSON.parse(this.history.pop());
      this.tiles = s.t;
      this.tray = s.tray;
      this.copies = s.cp;
      this.filled = s.f;
      this.matched = s.m;
      this.moves = s.mv;
      this.score = s.s;
      this.combo = s.c;
      this.seq = s.q;
      if (this.state === 'LOCKED') { this.state = 'PLAYING'; this.startAt = now - this.final; }
      return true;
    }

    // Re-lays the remaining board tiles on a fresh pyramid. Tray and side piles stay put.
    shuffle(now) {
      if (this.state === 'WON') return false;
      const remain = this.tiles.filter((t) => t.loc === 'board');
      this._snap();
      this.shuffles++;
      const rng = mulberry32((this.seed ^ Math.imul(this.shuffles, 2654435761)) >>> 0);
      const layout = makeLayout(rng, remain.length);
      remain.forEach((t, i) => { t.px = layout[i].px; t.py = layout[i].py; t.layer = layout[i].layer; });
      if (this.state === 'LOCKED') { this.state = 'PLAYING'; this.startAt = now - this.final; }
      this._finishCheck(now);
      return true;
    }

    // Move-out: the latest tray tile returns home. Side-pile tiles go back on top of their pile.
    moveOut(now) {
      if (this.state === 'WON' || !this.tray.length) return false;
      this._snap();
      const id = this.tray.pop();
      const t = this.tiles[id];
      if (t.home === 'board') {
        t.loc = 'board';
      } else {
        t.loc = t.home;
        t.stack = this.seq++;
      }
      this.moves++;
      if (this.state === 'LOCKED') { this.state = 'PLAYING'; this.startAt = now - this.final; }
      this._finishCheck(now);
      return true;
    }
  }

  function createGame(opts) {
    const mode = opts.mode === MODES.ENDLESS ? MODES.ENDLESS : MODES.RACE;
    const baseSeed = (opts.baseSeed === undefined ? opts.seed : opts.baseSeed) >>> 0;
    const wave = mode === MODES.ENDLESS ? (opts.wave || 1) : 1;
    const seed = mode === MODES.ENDLESS ? waveSeed(baseSeed, wave) : baseSeed;
    const round = buildRound(seed);
    const chars = round.sentences.join('').split('');
    const atomsByIdx = chars.map((c) => atomsOf(c));
    return new PoetryGame({
      mode, seed: round.seed, baseSeed, wave,
      score: opts.score, combo: opts.combo, bestCombo: opts.bestCombo, carry: opts.carry,
      round, chars, atomsByIdx,
    });
  }

  global.PoetryEngine = {
    TILE_W, TILE_H, BOARD_W, BOARD_H, TRAY_CAP, SHORT_MAX, LAYER_MIN, LAYER_MAX, MULTIPLIER, MODES, SIDE_FRACTION,
    mulberry32, buildRound, sliceWithin, waveSeed, layerCountFor,
    makeLayout, makeBoard, isBlocked, isAvailable, topOfSide, findFusion, atomsOf, createGame, PoetryGame,
  };
})(window);
