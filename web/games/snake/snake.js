/* 贪吃蛇：单人循环，状态：待开始、进行中、结束。最高分保存在本地浏览器中。 */
(function () {
  'use strict';
  const G = 22, CANVAS = 560, S = CANVAS / G;
  const HEAD = [52, 211, 153];
  const TAIL = [4, 120, 87];
  const HIGH_KEY = 'snake-high-score';
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const bus = GameBus.fromLocation('snake');
  const FONT = '"PingFang SC", "Microsoft YaHei", Inter, sans-serif';
  const state = { phase: 'idle', snake: [], dir: [1, 0], pending: [], food: null, score: 0, high: 0 };
  let timer = null;

  // 多人对战：每位玩家广播自己的蛇与食物，对手蛇以暗色绘制在同一棋盘上。
  // 对手只用于展示，不参与本地碰撞判定；自己撞到任何蛇身或墙即结束。
  const rivals = new Map(); // 玩家 id -> { name, snake, over }
  let inRoom = false;
  let myId = null;
  let lastSent = 0;

  try { state.high = Number(localStorage.getItem(HIGH_KEY)) || 0; } catch (e) { state.high = 0; }

  function spawnFood() {
    do {
      state.food = [Math.floor(Math.random() * G), Math.floor(Math.random() * G)];
    } while (state.snake.some(([x, y]) => x === state.food[0] && y === state.food[1]));
  }

  function start() {
    state.snake = [[11, 11], [10, 11], [9, 11]];
    state.dir = [1, 0]; state.pending = []; state.score = 0; state.phase = 'running';
    spawnFood();
    clearInterval(timer);
    timer = setInterval(tick, 120);
    updateText();
    broadcastSnake(true);
  }

  function broadcastSnake(force) {
    if (!inRoom) return;
    const now = Date.now();
    if (!force && now - lastSent < 100) return;
    lastSent = now;
    bus.send({ kind: 'snake', snake: state.snake, food: state.food, score: state.score, over: state.phase === 'over' });
  }

  function recordHigh() {
    if (state.score > state.high) {
      state.high = state.score;
      try { localStorage.setItem(HIGH_KEY, String(state.high)); } catch (e) { /* 忽略存储失败 */ }
    }
  }

  function tick() {
    if (state.phase !== 'running') return;
    if (state.pending.length) state.dir = state.pending.shift();
    const head = [state.snake[0][0] + state.dir[0], state.snake[0][1] + state.dir[1]];
    const hitWall = head[0] < 0 || head[1] < 0 || head[0] >= G || head[1] >= G;
    const hitSelf = state.snake.some(([x, y]) => x === head[0] && y === head[1]);
    const hitRival = inRoom && [...rivals.values()].some((r) => !r.over && r.snake.some(([x, y]) => x === head[0] && y === head[1]));
    if (hitWall || hitSelf || hitRival) {
      state.phase = 'over';
      clearInterval(timer);
      recordHigh();
      updateText();
      broadcastSnake(true);
      return;
    }
    state.snake.unshift(head);
    if (head[0] === state.food[0] && head[1] === state.food[1]) { state.score += 10; recordHigh(); spawnFood(); }
    else state.snake.pop();
    updateText();
    broadcastSnake(false);
  }

  function updateText() {
    document.getElementById('score').textContent = String(state.score);
    document.getElementById('length').textContent = String(state.snake.length);
    document.getElementById('high').textContent = String(state.high);
    const tip = state.phase === 'over' ? '游戏结束，按空格键重新开始' : state.phase === 'idle' ? '按空格键开始' : '';
    document.getElementById('tip').textContent = tip;
  }

  function mixRGB(a, b, t) {
    return 'rgb(' + a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',') + ')';
  }
  function center(p) { return [(p[0] + 0.5) * S, (p[1] + 0.5) * S]; }

  function drawBackground() {
    ctx.fillStyle = '#121214';
    ctx.fillRect(0, 0, CANVAS, CANVAS);
    ctx.strokeStyle = 'rgba(255,255,255,0.025)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i <= G; i++) {
      ctx.moveTo(i * S + 0.5, 0); ctx.lineTo(i * S + 0.5, CANVAS);
      ctx.moveTo(0, i * S + 0.5); ctx.lineTo(CANVAS, i * S + 0.5);
    }
    ctx.stroke();
    ctx.fillStyle = 'rgba(113,113,122,0.55)';
    for (let x = 0; x < G; x++) for (let y = 0; y < G; y++) {
      ctx.beginPath();
      ctx.arc((x + 0.5) * S, (y + 0.5) * S, 1.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 食物脉冲发光
  function drawFood(ts) {
    if (!state.food) return;
    const [cx, cy] = center(state.food);
    const pulse = 1 + 0.12 * Math.sin(ts / 1000 * 4);
    const r = S * 0.3 * pulse;
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, S * 0.9);
    glow.addColorStop(0, 'rgba(251,191,36,0.45)');
    glow.addColorStop(1, 'rgba(251,191,36,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(cx, cy, S * 0.9, 0, Math.PI * 2); ctx.fill();
    ctx.save();
    ctx.shadowColor = 'rgba(251,191,36,0.9)';
    ctx.shadowBlur = 14;
    const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
    g.addColorStop(0, '#fef3c7');
    g.addColorStop(0.5, '#fbbf24');
    g.addColorStop(1, '#d97706');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  // 对手蛇：暗色、无头部眼睛，便于与自己区分
  function drawRivals() {
    rivals.forEach((r) => {
      if (!r.snake || !r.snake.length) return;
      ctx.save();
      ctx.globalAlpha = r.over ? 0.25 : 0.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#a1a1aa';
      ctx.lineWidth = S * 0.6;
      ctx.beginPath();
      r.snake.forEach((p, i) => {
        const [cx, cy] = center(p);
        if (i === 0) ctx.moveTo(cx, cy); else ctx.lineTo(cx, cy);
      });
      ctx.stroke();
      ctx.restore();
    });
  }

  // 蛇身：从尾到头渐变，相邻段之间连线形成圆润的连续身体
  function drawSnake() {
    const body = state.snake;
    const n = body.length;
    const colorAt = (i) => mixRGB(HEAD, TAIL, n > 1 ? i / (n - 1) : 0);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = n - 1; i >= 1; i--) {
      const [ax, ay] = center(body[i - 1]);
      const [bx, by] = center(body[i]);
      ctx.strokeStyle = colorAt(i);
      ctx.lineWidth = S * 0.74;
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    }
    for (let i = n - 1; i >= 0; i--) {
      const [cx, cy] = center(body[i]);
      const r = i === n - 1 && n > 2 ? S * 0.33 : S * 0.39;
      ctx.fillStyle = colorAt(i);
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  // 蛇头：发光轮廓与朝向的眼睛
  function drawHead() {
    if (!state.snake.length) return;
    const [hx, hy] = state.snake[0];
    const [cx, cy] = center([hx, hy]);
    const [dx, dy] = state.dir;
    const [px, py] = [-dy, dx];
    ctx.save();
    ctx.shadowColor = 'rgba(52,211,153,0.6)';
    ctx.shadowBlur = 12;
    ctx.fillStyle = 'rgb(' + HEAD.join(',') + ')';
    ctx.beginPath(); ctx.arc(cx, cy, S * 0.42, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    [1, -1].forEach((s) => {
      const ex = cx + dx * S * 0.16 + px * S * 0.2 * s;
      const ey = cy + dy * S * 0.16 + py * S * 0.2 * s;
      ctx.fillStyle = '#f0fdf4';
      ctx.beginPath(); ctx.arc(ex, ey, S * 0.11, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#064e3b';
      ctx.beginPath(); ctx.arc(ex + dx * S * 0.04, ey + dy * S * 0.04, S * 0.055, 0, Math.PI * 2); ctx.fill();
    });
  }

  function drawOverlay(text, sub) {
    ctx.fillStyle = 'rgba(18,18,20,0.7)';
    ctx.fillRect(0, 0, CANVAS, CANVAS);
    ctx.fillStyle = '#f4f4f5';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 22px ' + FONT;
    ctx.fillText(text, CANVAS / 2, CANVAS / 2 - 12);
    ctx.font = '14px ' + FONT;
    ctx.fillStyle = '#a1a1aa';
    ctx.fillText(sub, CANVAS / 2, CANVAS / 2 + 18);
  }

  function frame(ts) {
    drawBackground();
    drawFood(ts);
    drawRivals();
    drawSnake();
    drawHead();
    if (state.phase === 'idle') drawOverlay('贪吃蛇', '按空格键开始');
    else if (state.phase === 'over') drawOverlay('游戏结束', '按空格键重新开始');
    requestAnimationFrame(frame);
  }

  const keys = { ArrowUp: [0, -1], w: [0, -1], ArrowDown: [0, 1], s: [0, 1], ArrowLeft: [-1, 0], a: [-1, 0], ArrowRight: [1, 0], d: [1, 0] };
  window.addEventListener('keydown', (e) => {
    if (e.key === ' ') { if (state.phase !== 'running') start(); e.preventDefault(); return; }
    const d = keys[e.key];
    if (!d || state.phase !== 'running') return;
    const last = state.pending.length ? state.pending[state.pending.length - 1] : state.dir;
    if (d[0] === -last[0] && d[1] === -last[1]) return; // 不允许掉头
    if (state.pending.length < 2) state.pending.push(d);
    e.preventDefault();
  });

  bus.on('room_joined', (m) => {
    document.getElementById('room-label').textContent = m.room.name;
    document.getElementById('dot').classList.add('on');
    inRoom = true;
    myId = m.you;
    const present = new Set((m.room.members || []).map((x) => x.id));
    [...rivals.keys()].forEach((id) => { if (!present.has(id)) rivals.delete(id); });
  });
  bus.on('room_updated', (m) => {
    const present = new Set((m.room.members || []).map((x) => x.id));
    [...rivals.keys()].forEach((id) => { if (!present.has(id)) rivals.delete(id); });
  });
  bus.on('player_left', (m) => { rivals.delete(m.id); });
  bus.on('relay', (m) => {
    const d = m.data || {};
    if (d.kind !== 'snake' || !m.from || m.from.id === myId) return;
    rivals.set(m.from.id, { name: m.from.name, snake: d.snake || [], over: !!d.over });
  });
  bus.on('open', () => { document.getElementById('status').textContent = '已连接'; });
  bus.on('close', () => { document.getElementById('status').textContent = '重连中'; });
  bus.connect().catch(() => { document.getElementById('status').textContent = '离线'; });
  updateText();
  requestAnimationFrame(frame);
})();
