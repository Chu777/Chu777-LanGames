/* 俄罗斯方块：10x20 棋盘，七种方块随机袋，消行计分，等级随消行数提升。状态：待开始、进行中、暂停、结束。多人对战：一次消 2 行发送 1 行垃圾，消 3 行发送 2 行，消 4 行发送 4 行；垃圾行带随机空洞。收到的垃圾在落下前可被本地消行抵消；顶出棋盘即被淘汰，最后存活者获胜。 */
(function () {
  'use strict';
  const W = 10, H = 20, C = 30;
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const nextCanvas = document.getElementById('next');
  const nctx = nextCanvas.getContext('2d');
  const bus = GameBus.fromLocation('tetris');
  const FONT = '"PingFang SC", "Microsoft YaHei", Inter, sans-serif';
  const SHAPES = {
    I: [[0, 1], [1, 1], [2, 1], [3, 1]], O: [[1, 0], [2, 0], [1, 1], [2, 1]],
    T: [[1, 0], [0, 1], [1, 1], [2, 1]], S: [[1, 0], [2, 0], [0, 1], [1, 1]],
    Z: [[0, 0], [1, 0], [1, 1], [2, 1]], J: [[0, 0], [0, 1], [1, 1], [2, 1]],
    L: [[2, 0], [0, 1], [1, 1], [2, 1]],
  };
  // 霓虹配色：每种方块一个主色，渲染时派生高光与暗部
  const COLORS = { I: '#22d3ee', O: '#facc15', T: '#a855f7', S: '#10b981', Z: '#ef4444', J: '#3b82f6', L: '#f59e0b' };
  const GARBAGE_COLOR = '#6b7280';
  // 攻击表：消 2 行 -> 1 行垃圾，消 3 行 -> 2 行，消 4 行（Tetris）-> 4 行
  const ATTACK = [0, 0, 1, 2, 4];
  const st = {
    phase: 'idle', grid: [], piece: null, bag: [], score: 0, lines: 0, timer: null, speed: 700, lastClear: 0,
    incoming: 0,   // 待落下的垃圾行数（尚未插入棋盘）
  };
  let dead = false; // 本局是否已被淘汰

  // 颜色混合：t > 0 向白色提亮，t < 0 向黑色压暗
  function mix(hex, t) {
    const n = parseInt(hex.slice(1), 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    const target = t < 0 ? 0 : 255, p = Math.abs(t);
    const m = (v) => Math.round(v + (target - v) * p);
    return 'rgb(' + m(r) + ',' + m(g) + ',' + m(b) + ')';
  }
  function rr(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }
  // 立体方块：渐变底色、内侧高光与暗边、霓虹外发光
  function drawBlock(px, py, color) {
    const s = C - 2, x = px + 1, y = py + 1;
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 12;
    const g = ctx.createLinearGradient(x, y, x, y + s);
    g.addColorStop(0, mix(color, 0.3));
    g.addColorStop(1, mix(color, -0.35));
    ctx.fillStyle = g;
    rr(ctx, x, y, s, s, 4);
    ctx.fill();
    ctx.restore();
    ctx.save();
    rr(ctx, x, y, s, s, 4);
    ctx.clip();
    ctx.fillStyle = 'rgba(255,255,255,0.38)';
    ctx.fillRect(x + 2, y + 2, s - 4, 3);
    ctx.fillRect(x + 2, y + 2, 3, s - 4);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(x + 2, y + s - 4, s - 4, 3);
    ctx.fillRect(x + s - 4, y + 2, 3, s - 4);
    ctx.restore();
  }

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
  function level() { return Math.floor(st.lines / 10) + 1; }

  // 把待处理的垃圾行插入棋盘底部，每行随机留一个空洞；超出顶部即淘汰。
  function flushIncoming() {
    while (st.incoming > 0) {
      const hole = Math.floor(Math.random() * W);
      const row = Array.from({ length: W }, (_, x) => (x === hole ? null : GARBAGE_COLOR));
      if (st.grid[0].some(Boolean)) { topOut(); return; }
      st.grid.shift();
      st.grid.push(row);
      st.incoming--;
    }
  }

  function lock() {
    st.piece.cells.forEach(([x, y]) => { st.grid[st.piece.y + y][st.piece.x + x] = COLORS[st.piece.t]; });
    let cleared = 0;
    st.grid = st.grid.filter((row) => { const full = row.every(Boolean); if (full) cleared++; return !full; });
    while (st.grid.length < H) st.grid.unshift(Array(W).fill(null));
    st.lines += cleared;
    st.lastClear = cleared;
    st.score += [0, 100, 300, 500, 800][cleared] || 0;
    st.speed = Math.max(120, 700 - st.lines * 30);

    // 攻击：先用本次消行抵消待收到的垃圾，剩余部分发送给对手。
    const attack = ATTACK[cleared] || 0;
    const cancelled = Math.min(attack, st.incoming);
    st.incoming -= cancelled;
    const outgoing = attack - cancelled;
    if (outgoing > 0) bus.send({ kind: 'garbage', lines: outgoing });

    if (dead) return;
    flushIncoming();
    if (dead) return;
    spawn();
    if (st.phase === 'running') restartTimer();
    broadcast();
  }

  // 顶出棋盘：本地淘汰并广播。
  function topOut() {
    if (dead) return;
    dead = true;
    bus.send({ kind: 'dead' });
    gameOver();
  }

  function gameOver() {
    st.phase = 'over';
    clearInterval(st.timer);
    st.piece = null;
    broadcast();
    draw();
  }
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
    st.bag = []; st.score = 0; st.lines = 0; st.speed = 700; st.phase = 'running'; st.lastClear = 0;
    st.incoming = 0; dead = false;
    spawn(); restartTimer(); draw(); broadcast();
  }
  function drawGrid() {
    ctx.fillStyle = '#0d1117';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = 'rgba(48,54,61,0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 1; x < W; x++) { ctx.moveTo(x * C + 0.5, 0); ctx.lineTo(x * C + 0.5, H * C); }
    for (let y = 1; y < H; y++) { ctx.moveTo(0, y * C + 0.5); ctx.lineTo(W * C, y * C + 0.5); }
    ctx.stroke();
  }
  function drawNext() {
    nctx.fillStyle = '#0d1117';
    nctx.fillRect(0, 0, nextCanvas.width, nextCanvas.height);
    if (!st.bag.length || st.phase === 'idle') return;
    const t = st.bag[0];
    const cells = SHAPES[t];
    const xs = cells.map((c) => c[0]), ys = cells.map((c) => c[1]);
    const w = Math.max(...xs) - Math.min(...xs) + 1, h = Math.max(...ys) - Math.min(...ys) + 1;
    const size = 22;
    const ox = (nextCanvas.width - w * size) / 2 - Math.min(...xs) * size;
    const oy = (nextCanvas.height - h * size) / 2 - Math.min(...ys) * size;
    cells.forEach(([x, y]) => {
      const px = ox + x * size, py = oy + y * size, s = size - 2;
      nctx.save();
      nctx.shadowColor = COLORS[t];
      nctx.shadowBlur = 8;
      const g = nctx.createLinearGradient(px, py, px, py + s);
      g.addColorStop(0, mix(COLORS[t], 0.3));
      g.addColorStop(1, mix(COLORS[t], -0.35));
      nctx.fillStyle = g;
      rr(nctx, px + 1, py + 1, s, s, 3);
      nctx.fill();
      nctx.restore();
    });
  }
  function draw() {
    drawGrid();
    st.grid.forEach((row, y) => row.forEach((c, x) => { if (c) drawBlock(x * C, y * C, c); }));
    if (st.piece) {
      st.piece.cells.forEach(([x, y]) => drawBlock((st.piece.x + x) * C, (st.piece.y + y) * C, COLORS[st.piece.t]));
    }
    if (st.phase === 'paused' || st.phase === 'over' || st.phase === 'idle') {
      ctx.fillStyle = 'rgba(13,17,23,0.82)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#e6edf3';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 20px ' + FONT;
      const title = st.phase === 'over' ? (dead ? '你已淘汰' : '游戏结束') : st.phase === 'paused' ? '已暂停' : '俄罗斯方块';
      const sub = st.phase === 'over' ? '按空格键重新开始' : st.phase === 'paused' ? '按 P 键继续' : '按空格键开始';
      ctx.fillText(title, canvas.width / 2, canvas.height / 2 - 14);
      ctx.font = '14px ' + FONT;
      ctx.fillStyle = '#8b949e';
      ctx.fillText(sub, canvas.width / 2, canvas.height / 2 + 16);
    }
    document.getElementById('score').textContent = String(st.score);
    document.getElementById('lines').textContent = String(st.lines);
    document.getElementById('level').textContent = String(level());
    const hints = [];
    if (st.lastClear >= 2) hints.push('本次消除 ' + st.lastClear + ' 行，连击加分！');
    if (st.incoming > 0) hints.push('待落垃圾 ' + st.incoming + ' 行');
    document.getElementById('combo').textContent = hints.join('  ');
    drawNext();
  }
  function resetEmpty() { st.grid = Array.from({ length: H }, () => Array(W).fill(null)); }

  // 对战同步：每位玩家在方块锁定、开局、结束时广播自己的棋盘与分数。
  // 对手棋盘只用于展示，不参与本地判定。
  const rivals = new Map(); // 玩家 id -> { name, grid, score, lines, over, dead }
  let inRoom = false;
  let myId = null;
  function broadcast() {
    if (!inRoom) return;
    bus.send({ kind: 'board', grid: st.grid, score: st.score, lines: st.lines, over: st.phase === 'over', dead: dead });
    renderRivals();
    checkSurvivor();
  }
  // 最后存活者获胜：本地未淘汰、对局已开始，且其余在房间内的对手全部已淘汰。
  function checkSurvivor() {
    if (!inRoom || dead || st.phase === 'idle' || st.phase === 'over') return;
    const others = [...rivals.values()];
    if (others.length === 0) return;
    if (others.every((r) => r.dead || r.over)) {
      const box = document.getElementById('combo');
      if (box) box.textContent = '所有对手已淘汰，你是最后的幸存者，获胜！';
    }
  }
  function renderRivals() {
    const box = document.getElementById('rivals');
    if (!box) return;
    box.innerHTML = '';
    if (!inRoom) return;
    rivals.forEach((r) => {
      const card = document.createElement('div');
      card.className = 'rival';
      const title = document.createElement('div');
      title.className = 'rival-name';
      const tag = r.dead ? ' · 已淘汰' : (r.over ? ' · 已结束' : '');
      title.textContent = r.name + '  ' + r.score + ' 分 · ' + r.lines + ' 行' + tag;
      const cv = document.createElement('canvas');
      cv.width = W * 12; cv.height = H * 12;
      const c2 = cv.getContext('2d');
      c2.fillStyle = '#0d1117';
      c2.fillRect(0, 0, cv.width, cv.height);
      (r.grid || []).forEach((row, y) => row.forEach((col, x) => {
        if (col) { c2.fillStyle = col; c2.fillRect(x * 12 + 1, y * 12 + 1, 10, 10); }
      }));
      card.append(title, cv);
      box.append(card);
    });
  }
  bus.on('relay', (m) => {
    const d = m.data || {};
    if (!m.from) return;
    const id = m.from.id;
    if (id === myId) return;
    if (d.kind === 'garbage') {
      // 收到攻击：加入待落垃圾队列，之后在本地锁定方块时落到棋盘上。
      if (st.phase === 'running' && !dead) { st.incoming += Math.max(0, Number(d.lines) || 0); draw(); }
      return;
    }
    if (d.kind === 'dead') {
      const prev = rivals.get(id) || { name: m.from.name, grid: [], score: 0, lines: 0 };
      rivals.set(id, Object.assign(prev, { dead: true }));
      renderRivals();
      checkSurvivor();
      return;
    }
    if (d.kind !== 'board') return;
    rivals.set(id, { name: m.from.name, grid: d.grid, score: d.score, lines: d.lines, over: !!d.over, dead: !!d.dead });
    renderRivals();
    checkSurvivor();
  });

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
    inRoom = true;
    myId = m.you;
    // 只保留当前房间里仍在场的对手
    const present = new Set((m.room.members || []).map((x) => x.id));
    [...rivals.keys()].forEach((id) => { if (!present.has(id)) rivals.delete(id); });
    renderRivals();
  });
  bus.on('room_updated', (m) => {
    const present = new Set((m.room.members || []).map((x) => x.id));
    [...rivals.keys()].forEach((id) => { if (!present.has(id)) rivals.delete(id); });
    renderRivals();
    checkSurvivor();
  });
  bus.on('player_left', (m) => { rivals.delete(m.id); renderRivals(); checkSurvivor(); });
  bus.on('open', () => { document.getElementById('status').textContent = '已连接'; });
  bus.on('close', () => { document.getElementById('status').textContent = '重连中'; });
  bus.connect().catch(() => { document.getElementById('status').textContent = '离线'; });
  resetEmpty();
  draw();
})();
