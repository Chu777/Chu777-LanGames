/* Tetris: 10x20 board, 7-bag randomizer, line clears, state machine (idle, running, paused, over). */
(function () {
  'use strict';
  const W = 10, H = 20, C = 30;
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const bus = GameBus.fromLocation('tetris');
  const SHAPES = {
    I: [[0, 1], [1, 1], [2, 1], [3, 1]], O: [[1, 0], [2, 0], [1, 1], [2, 1]],
    T: [[1, 0], [0, 1], [1, 1], [2, 1]], S: [[1, 0], [2, 0], [0, 1], [1, 1]],
    Z: [[0, 0], [1, 0], [1, 1], [2, 1]], J: [[0, 0], [0, 1], [1, 1], [2, 1]],
    L: [[2, 0], [0, 1], [1, 1], [2, 1]],
  };
  const COLORS = { I: '#22d3ee', O: '#facc15', T: '#a855f7', S: '#10b981', Z: '#ef4444', J: '#3b82f6', L: '#f59e0b' };
  const st = { phase: 'idle', grid: [], piece: null, bag: [], score: 0, lines: 0, timer: null, speed: 700 };

  function refill() {
    const keys = Object.keys(SHAPES);
    for (let i = keys.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [keys[i], keys[j]] = [keys[j], keys[i]]; }
    st.bag.push(...keys);
  }
  function nextType() { if (st.bag.length < 2) refill(); return st.bag.shift(); }
  function spawn() {
    const t = nextType();
    st.piece = { t, x: 3, y: 0, r: 0, cells: SHAPES[t].map(([x, y]) => [x, y]) };
    if (collide(st.piece.cells, st.piece.x, st.piece.y)) gameOver();
  }
  function rotate(cells) { return cells.map(([x, y]) => [-y + 1, x]); }
  function collide(cells, px, py) {
    return cells.some(([x, y]) => {
      const gx = px + x, gy = py + y;
      return gx < 0 || gx >= W || gy >= H || (gy >= 0 && st.grid[gy][gx]);
    });
  }
  function lock() {
    st.piece.cells.forEach(([x, y]) => { st.grid[st.piece.y + y][st.piece.x + x] = COLORS[st.piece.t]; });
    let cleared = 0;
    st.grid = st.grid.filter((row) => { const full = row.every(Boolean); if (full) cleared++; return !full; });
    while (st.grid.length < H) st.grid.unshift(Array(W).fill(null));
    st.lines += cleared;
    st.score += [0, 100, 300, 500, 800][cleared] || 0;
    st.speed = Math.max(120, 700 - st.lines * 30);
    spawn();
    restartTimer();
  }
  function gameOver() { st.phase = 'over'; clearInterval(st.timer); st.piece = null; draw(); }
  function restartTimer() {
    clearInterval(st.timer);
    if (st.phase === 'running') st.timer = setInterval(() => step(0, 1), st.speed);
  }
  function step(dx, dy) {
    if (st.phase !== 'running' || !st.piece) return false;
    if (!collide(st.piece.cells, st.piece.x + dx, st.piece.y + dy)) { st.piece.x += dx; st.piece.y += dy; draw(); return true; }
    if (dy > 0) lock();
    draw();
    return false;
  }
  function hardDrop() { while (step(0, 1)); }
  function tryRotate() {
    if (st.phase !== 'running' || st.piece.t === 'O') return;
    const r = rotate(st.piece.cells);
    for (const k of [0, -1, 1, -2, 2]) {
      if (!collide(r, st.piece.x + k, st.piece.y)) { st.piece.cells = r; st.piece.x += k; draw(); return; }
    }
  }
  function start() {
    st.grid = Array.from({ length: H }, () => Array(W).fill(null));
    st.bag = []; st.score = 0; st.lines = 0; st.speed = 700; st.phase = 'running';
    spawn(); restartTimer(); draw();
  }
  function draw() {
    ctx.fillStyle = '#18181b'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    st.grid.forEach((row, y) => row.forEach((c, x) => {
      if (c) { ctx.fillStyle = c; ctx.fillRect(x * C + 1, y * C + 1, C - 2, C - 2); }
    }));
    if (st.piece) {
      ctx.fillStyle = COLORS[st.piece.t];
      st.piece.cells.forEach(([x, y]) => ctx.fillRect((st.piece.x + x) * C + 1, (st.piece.y + y) * C + 1, C - 2, C - 2));
    }
    if (st.phase === 'paused' || st.phase === 'over' || st.phase === 'idle') {
      ctx.fillStyle = 'rgba(18,18,20,0.75)'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#e4e4e7'; ctx.textAlign = 'center'; ctx.font = '16px Inter, sans-serif';
      ctx.fillText(st.phase === 'over' ? 'Game over. Space to restart' : st.phase === 'paused' ? 'Paused (P)' : 'Space to start', 150, 300);
    }
    document.getElementById('score').textContent = 'Score ' + st.score + ' · Lines ' + st.lines;
  }
  function resetEmpty() { st.grid = Array.from({ length: H }, () => Array(W).fill(null)); }

  window.addEventListener('keydown', (e) => {
    if (e.key === ' ') {
      e.preventDefault();
      if (st.phase === 'running') hardDrop(); else if (st.phase !== 'paused') start();
      return;
    }
    if (e.key === 'p' || e.key === 'P') {
      if (st.phase === 'running') st.phase = 'paused'; else if (st.phase === 'paused') st.phase = 'running';
      restartTimer(); draw(); return;
    }
    if (st.phase !== 'running') return;
    if (e.key === 'ArrowLeft') step(-1, 0);
    else if (e.key === 'ArrowRight') step(1, 0);
    else if (e.key === 'ArrowDown') step(0, 1);
    else if (e.key === 'ArrowUp') tryRotate();
    else return;
    e.preventDefault();
  });

  bus.on('room_joined', (m) => {
    document.getElementById('room-label').textContent = m.room.name;
    document.getElementById('dot').classList.add('on');
  });
  bus.on('open', () => { document.getElementById('status').textContent = 'Connected'; });
  bus.on('close', () => { document.getElementById('status').textContent = 'Reconnecting'; });
  bus.connect().catch(() => { document.getElementById('status').textContent = 'Offline'; });
  resetEmpty();
  draw();
})();
