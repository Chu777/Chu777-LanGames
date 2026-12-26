/* Poetry Match engine: pure logic, no DOM. Seed-driven rounds, deep 5-7 layer seeded layouts, occlusion, sentence matching, undo and shuffle, Race and Endless (wave) modes with scoring. */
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
  const WAVE_SEED_STEP = 0x9E3779B9;
  const MODES = { RACE: 'race', ENDLESS: 'endless' };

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
    // Deterministic fallback: take sentences from the start until the minimum is reached.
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

  // Endless wave seed: deterministic per (base seed, wave number), so every client plays the same wave sequence.
  function waveSeed(baseSeed, wave) {
    return ((baseSeed >>> 0) + Math.imul(wave, WAVE_SEED_STEP)) >>> 0;
  }

  function overlaps(a, b) {
    return Math.abs(a.px - b.px) < TILE_W && Math.abs(a.py - b.py) < TILE_H;
  }

  // Layer count scales with tile count: about one layer per 8 tiles, clamped to 5..7.
  function layerCountFor(count) {
    return Math.max(LAYER_MIN, Math.min(LAYER_MAX, Math.round(count / 8)));
  }

  // Number of tiles with no uncovered-by-higher-layer overlap, i.e. the accessible top surface.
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

  // One attempt at a pyramid-like stack. Lower layers are heavier. Tiles on the same layer never overlap.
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
      if (need > 0) throw new Error('layout failed');
    }
    return out;
  }

  // Deep layout with an accessibility guarantee: retry until the top surface has enough open tiles
  // (at least 20 percent, minimum 4), so a player is never bricked on the opening move.
  function makeLayout(rng, count) {
    const layers = layerCountFor(count);
    const minExposed = Math.max(4, Math.floor(count * 0.2));
    let best = null;
    for (let attempt = 0; attempt < LAYER_ATTEMPTS; attempt++) {
      const pts = makeLayoutOnce(rng, count, layers);
      const ex = exposedCount(pts);
      if (!best || ex > best.ex) best = { pts, ex };
      if (ex >= minExposed) return pts;
    }
    return best.pts;
  }

  // Build tiles for a seed and a list of characters. Identical seed and chars yield identical boards.
  function makeBoard(seed, chars) {
    const rng = mulberry32(seed);
    const layout = makeLayout(rng, chars.length);
    const order = chars.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = order[i]; order[i] = order[j]; order[j] = tmp;
    }
    return layout.map((p, id) => ({
      id, px: p.px, py: p.py, layer: p.layer, char: chars[order[id]], removed: false,
    }));
  }

  // A tile is blocked if any uncollected tile on a higher layer overlaps its bounding box.
  function isBlocked(t, tiles) {
    for (const o of tiles) {
      if (!o.removed && o.layer > t.layer && overlaps(o, t)) return true;
    }
    return false;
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
      this.carry = opts.carry || 0; // ms of run time from earlier waves
      this.round = opts.round || null;
      this.chars = opts.chars.slice();
      this.sentenceLens = opts.sentenceLens.slice();
      this.trayCap = TRAY_CAP;
      this.waveBonus = 0;
      this.reset();
    }

    // Clears board state only. Score, combo and run time carry over between waves.
    reset() {
      this.tiles = makeBoard(this.seed, this.chars);
      this.tray = [];
      this.matched = 0;
      this.moves = 0;
      this.shuffles = 0;
      this.history = [];
      this.state = 'READY'; // READY | PLAYING | WON | LOCKED
      this.startAt = 0;
      this.final = 0;
    }

    get total() { return this.chars.length; }
    get nextChar() { return this.chars[this.matched]; }

    percent() { return Math.round(this.matched * 1000 / this.total) / 10; }

    // Total run time: carried time from earlier waves plus the current wave.
    elapsed(now) {
      return this.carry + (this.state === 'PLAYING' ? now - this.startAt : this.final);
    }

    _snap() {
      this.history.push(JSON.stringify({
        t: this.tiles, tray: this.tray, m: this.matched, mv: this.moves, s: this.score, c: this.combo,
      }));
      if (this.history.length > 300) this.history.shift();
    }

    _lockedCheck() {
      if (this.tray.length < this.trayCap) return false;
      const next = this.nextChar;
      return !this.tiles.some((t) => !t.removed && t.char === next && !isBlocked(t, this.tiles));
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
      } else if (this._lockedCheck()) {
        this.state = 'LOCKED';
        this.final = now - this.startAt;
      }
    }

    // Click an unblocked tile. A tile matching the next needed character fills the blank directly and builds combo.
    // Otherwise it waits in the tray and breaks the combo. Tray tiles auto-clear when their character becomes next.
    clickTile(id, now) {
      if (this.state !== 'READY' && this.state !== 'PLAYING') return { ok: false, reason: 'not_playing' };
      const t = this.tiles[id];
      if (!t || t.removed) return { ok: false, reason: 'gone' };
      if (isBlocked(t, this.tiles)) return { ok: false, reason: 'blocked' };
      if (this.state === 'READY') { this.state = 'PLAYING'; this.startAt = now; }
      const direct = t.char === this.nextChar;
      if (!direct && this.tray.length >= this.trayCap) return { ok: false, reason: 'tray_full' };
      this._snap();
      t.removed = true;
      this.moves++;
      let gained = 0;
      if (direct) {
        this.matched++;
        gained++;
        this.combo++;
        if (this.combo > this.bestCombo) this.bestCombo = this.combo;
        this.score += 10 * (1 + Math.floor(this.combo / 5));
      } else {
        this.tray.push(id);
        this.combo = 0;
      }
      let moved = true;
      while (moved && this.matched < this.total) {
        moved = false;
        const k = this.tray.findIndex((i) => this.tiles[i].char === this.nextChar);
        if (k >= 0) {
          this.tray.splice(k, 1);
          this.matched++;
          gained++;
          this.score += 5;
          moved = true;
        }
      }
      this._finishCheck(now);
      return { ok: true, direct, gained, state: this.state };
    }

    undo(now) {
      if (this.state === 'WON' || !this.history.length) return false;
      const s = JSON.parse(this.history.pop());
      this.tiles = s.t;
      this.tray = s.tray;
      this.matched = s.m;
      this.moves = s.mv;
      this.score = s.s;
      this.combo = s.c;
      if (this.state === 'LOCKED') { this.state = 'PLAYING'; this.startAt = now - this.final; }
      return true;
    }

    // Re-scatter the remaining board tiles with a fresh deep layout. Characters and order are kept.
    shuffle(now) {
      if (this.state === 'WON') return false;
      const remain = this.tiles.filter((t) => !t.removed);
      this._snap();
      this.shuffles++;
      const rng = mulberry32((this.seed ^ Math.imul(this.shuffles, 2654435761)) >>> 0);
      const layout = makeLayout(rng, remain.length);
      remain.forEach((t, i) => { t.px = layout[i].px; t.py = layout[i].py; t.layer = layout[i].layer; });
      if (this.state === 'LOCKED') { this.state = 'PLAYING'; this.startAt = now - this.final; }
      this._finishCheck(now);
      return true;
    }
  }

  // Single entry point for both modes.
  // Race: opts.seed is the room seed. Endless: opts.baseSeed plus opts.wave picks the wave's poem and board.
  function createGame(opts) {
    const mode = opts.mode === MODES.ENDLESS ? MODES.ENDLESS : MODES.RACE;
    const baseSeed = (opts.baseSeed === undefined ? opts.seed : opts.baseSeed) >>> 0;
    const wave = mode === MODES.ENDLESS ? (opts.wave || 1) : 1;
    const seed = mode === MODES.ENDLESS ? waveSeed(baseSeed, wave) : baseSeed;
    const round = buildRound(seed);
    const chars = round.sentences.join('').split('');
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
      sentenceLens: round.sentences.map((s) => s.length),
    });
  }

  global.PoetryEngine = {
    TILE_W, TILE_H, BOARD_W, BOARD_H, TRAY_CAP, SHORT_MAX, LAYER_MIN, LAYER_MAX, MODES,
    mulberry32, buildRound, sliceWithin, waveSeed, layerCountFor, exposedCount,
    makeLayout, makeBoard, isBlocked, createGame, PoetryGame,
  };
})(window);
