/* Poetry Match engine: pure logic, no DOM. Mahjong-style board of radical components, two side draw piles flanking the 7-slot tray.
   The tray auto-fuses components into any unfinished character of the poem excerpt. Layered occlusion (0.85 overlap rule), undo, shuffle, Race and Endless modes. */
(function (global) {
  'use strict';

  const TILE_W = 44;
  const TILE_H = 52;
  const STEP_X = 22; // half-tile horizontal grid step
  const STEP_Y = 26; // half-tile vertical grid step
  const GRID_X = 23;
  const GRID_Y = 11;
  const BOARD_W = (GRID_X - 1) * STEP_X + TILE_W;
  const BOARD_H = (GRID_Y - 1) * STEP_Y + TILE_H;
  const TRAY_CAP = 7;
  const SHORT_MAX = 60; // poems whose full text is at most this many characters are played whole
  const EXCERPT_MIN = 30;
  const EXCERPT_MAX = 50;
  const LAYER_MIN = 5;
  const LAYER_MAX = 7;
  const LAYER_WEIGHT = 0.7; // each layer above holds 0.7x the tiles of the layer below
  const LAYER_ATTEMPTS = 40;
  const OVERLAP_RATIO = 0.85; // two tiles overlap when both axis distances are under 85% of tile size
  const SIDE_FRACTION = 0.12; // share of all tiles placed into the two side draw piles
  const SIDE_MAX = 14; // per side pile
  const WAVE_SEED_STEP = 0x9E3779B9;
  const MODES = { RACE: 'race', ENDLESS: 'endless' };

  // Hand-set radical decomposition for compound characters that the dictionary keeps whole.
  const ATOM_OVERRIDES = {
    '春': ['三', '人', '日'],
    '砌': ['石', '七', '刀'],
    '恰': ['忄', '合'],
    '堪': ['土', '甚'],
    '流': ['氵', '𠫓', '川'],
  };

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

  // Components of one character. CHAR_ATOMS comes from char_atoms.js; a missing dictionary is a load error.
  function atomsOf(ch) {
    if (ATOM_OVERRIDES[ch]) return ATOM_OVERRIDES[ch].slice();
    const dict = global.CHAR_ATOMS;
    if (!dict) throw new Error('char_atoms.js not loaded: CHAR_ATOMS missing');
    const s = dict[ch];
    return s ? [...s] : [ch];
  }

  // Pick a random contiguous run of whole sentences inside ONE poem, totalling EXCERPT_MIN..EXCERPT_MAX characters.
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

  // Hands-free round selection. Every client calls this with the same seed and gets the same poem and excerpt.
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

  // Occlusion rule: two board tiles overlap when both axis distances are under 85% of the tile size.
  function overlaps(a, b) {
    return Math.abs(a.px - b.px) < TILE_W * OVERLAP_RATIO && Math.abs(a.py - b.py) < TILE_H * OVERLAP_RATIO;
  }

  function layerCountFor(count) {
    return Math.max(LAYER_MIN, Math.min(LAYER_MAX, Math.round(count / 8)));
  }

  function exposedCount(pts) {
    let n = 0;
    for (const p of pts) {
      let covered = false;
      for (const q of pts) {
        if (q.layer > p.layer && overlaps(p, q)) { covered = true; break; }
      }
      if (!covered) n++;
    }
    return n;
  }

  // Returns null when this random attempt cannot place every tile without same-layer overlap.
  function makeLayoutOnce(rng, count, layers) {
    const weights = [];
    let wsum = 0;
    for (let l = 0; l < layers; l++) { const w = Math.pow(LAYER_WEIGHT, l); weights.push(w); wsum += w; }
    const quota = weights.map((w) => Math.floor(count * w / wsum));
    let rest = count - quota.reduce((a, b) => a + b, 0);
    for (let i = 0; rest > 0; i++, rest--) quota[i % layers]++;
    const out = [];
    for (let l = 0; l < layers; l++) {
      const same = [];
      let need = quota[l];
      for (let guard = 0; need > 0 && guard < 20000; guard++) {
        const p = {
          px: Math.floor(rng() * (GRID_X - 1)) * STEP_X,
          py: Math.floor(rng() * (GRID_Y - 1)) * STEP_Y,
          layer: l,
        };
        if (same.some((q) => overlaps(p, q))) continue;
        same.push(p);
        out.push(p);
        need--;
      }
      if (need > 0) return null;
    }
    return out;
  }

  // Deep stacking: prefer the normal layer count, then allow more layers if packing fails.
  function makeLayout(rng, count) {
    const minExposed = Math.max(4, Math.floor(count * 0.2));
    let best = null;
    for (let layers = layerCountFor(count); layers <= LAYER_MAX + 2; layers++) {
      for (let attempt = 0; attempt < LAYER_ATTEMPTS; attempt++) {
        const pts = makeLayoutOnce(rng, count, layers);
        if (!pts) continue;
        const ex = exposedCount(pts);
        if (!best || ex > best.ex) best = { pts, ex };
        if (ex >= minExposed) return pts;
      }
      if (best) return best.pts;
    }
    if (best) return best.pts;
    throw new Error('layout failed');
  }

  // Builds every tile. Board tiles get grid positions and layers. The last tiles of the shuffled list fill two side piles.
  // stack is the pile order (higher = nearer the top). home records where a tile belongs when moved back out.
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

  // The top-most tile of a side pile (the only revealed one), or null when the pile is empty.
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

  // Multiset of components still needed for an unfinished character, given the tray contents.
  // Returns the first poem character (lowest index among the easiest) that the tray can complete, or null.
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
      this.trayCap = TRAY_CAP;
      this.waveBonus = 0;
      this.reset();
    }

    reset() {
      const tileChars = [];
      this.atomsByIdx.forEach((atoms, idx) => {
        atoms.forEach((glyph) => tileChars.push({ glyph, owner: idx }));
      });
      this.tiles = makeBoard(this.seed, tileChars);
      this.seq = this.tiles.length + 1; // next stack number for a tile returning to a side pile
      this.tray = [];
      this.filled = this.chars.map(() => false);
      this.matched = 0;
      this.moves = 0;
      this.shuffles = 0;
      this.history = [];
      this.state = 'READY';
      this.startAt = 0;
      this.final = 0;
    }

    get total() { return this.chars.length; }

    percent() { return Math.round(this.matched * 1000 / this.total) / 10; }

    elapsed(now) {
      return this.carry + (this.state === 'PLAYING' ? now - this.startAt : this.final);
    }

    _pending() {
      const out = [];
      this.filled.forEach((done, idx) => { if (!done) out.push({ idx }); });
      return out;
    }

    _snap() {
      this.history.push(JSON.stringify({
        t: this.tiles, tray: this.tray, f: this.filled, m: this.matched, mv: this.moves, s: this.score, c: this.combo, q: this.seq,
      }));
      if (this.history.length > 200) this.history.shift();
    }

    // Fuse as long as the tray can complete any unfinished character. Each fusion clears its component tiles.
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

    // Locked: tray is full and no unfinished character can fuse with what is in it.
    _locked() {
      if (this.tray.length < this.trayCap) return false;
      const trayGlyphs = this.tray.map((id) => this.tiles[id].char);
      return !findFusion(trayGlyphs, this._pending(), this.atomsByIdx);
    }

    // Click an available tile (unblocked board tile or top of a side pile). It moves to the tray, then fusion runs.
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
      this.filled = s.f;
      this.matched = s.m;
      this.moves = s.mv;
      this.score = s.s;
      this.combo = s.c;
      this.seq = s.q;
      if (this.state === 'LOCKED') { this.state = 'PLAYING'; this.startAt = now - this.final; }
      return true;
    }

    // Re-scatter remaining board tiles with a fresh layout. Tray tiles and side piles stay put.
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

    // Move-out: the most recent tray tile returns to its home. Board tiles go back to the board, side-pile tiles go back on top of their pile.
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
      mode,
      seed: round.seed,
      baseSeed,
      wave,
      score: opts.score,
      combo: opts.combo,
      bestCombo: opts.bestCombo,
      carry: opts.carry,
      round,
      chars,
      atomsByIdx,
    });
  }

  global.PoetryEngine = {
    TILE_W, TILE_H, BOARD_W, BOARD_H, TRAY_CAP, SHORT_MAX, LAYER_MIN, LAYER_MAX, MODES,
    ATOM_OVERRIDES, SIDE_FRACTION,
    mulberry32, buildRound, sliceWithin, waveSeed, layerCountFor, exposedCount,
    makeLayout, makeBoard, isBlocked, isAvailable, topOfSide, findFusion, atomsOf, createGame, PoetryGame,
  };
})(window);
