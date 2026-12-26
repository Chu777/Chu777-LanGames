/* 贪吃蛇：单人循环与多人大逃杀。最高分保存在本地浏览器中。多人模式：蛇头撞到任何蛇身（包括自己）即死亡，死亡后蛇身转化为食物；最后存活的一条蛇获胜。碰撞判定由房主（房间首位成员）作为权威：房主根据各端上报的蛇身统一判定死亡并广播食物位置，其余玩家以房主结果为准。 */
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
  // 多人：corpses 为房主广播的额外食物（死亡蛇身转化而来）
  let corpseFood = [];
  let timer = null;

  // 多人对战：每位玩家广播自己的蛇与食物，对手蛇以暗色绘制在同一棋盘上。
  const rivals = new Map(); // 玩家 id -> { name, snake, over, dead }
  let inRoom = false;
  let myId = null;
  let hostId = null;
  let memberCount = 0;
  let lastSent = 0;
  let eliminated = false;
  let matchOver = false;
  let matchResult = '';

  try { state.high = Number(localStorage.getItem(HIGH_KEY)) || 0; } catch (e) { state.high = 0; }

  const isHost = () => inRoom && hostId === myId;
  const multi = () => inRoom && memberCount > 1;

  function occupied(p) {
    if (state.snake.some(([x, y]) => x === p[0] && y === p[1])) return true;
    if (corpseFood.some(([x, y]) => x === p[0] && y === p[1])) return true;
    return [...rivals.values()].some((r) => !r.dead && r.snake && r.snake.some(([x, y]) => x === p[0] && y === p[1]));
  }

  function spawnFood() {
    let p;
    do {
      p = [Math.floor(Math.random() * G), Math.floor(Math.random() * G)];
    } while (occupied(p));
    state.food = p;
  }

  function start() {
    state.snake = [[11, 11], [10, 11], [9, 11]];
    state.dir = [1, 0]; state.pending = []; state.score = 0; state.phase = 'running';
    eliminated = false; matchOver = false; matchResult = '';
    corpseFood = [];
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
    bus.send({
      kind: 'snake', snake: state.snake, food: state.food, score: state.score,
      over: state.phase === 'over', dead: eliminated,
    });
  }

  function recordHigh() {
    if (state.score > state.high) {
      state.high = state.score;
      try { localStorage.setItem(HIGH_KEY, String(state.high)); } catch (e) { /* 忽略存储失败 */ }
    }
  }

  // 本地死亡：蛇身转化为食物（广播给房间，由房主统一登记）。
  function die() {
    eliminated = true;
    state.phase = 'over';
    clearInterval(timer);
    recordHigh();
    const pellets = state.snake.filter((_, i) => i % 2 === 0);
    if (multi()) bus.send({ kind: 'corpse', cells: state.snake.map((c) => c.slice()) });
    corpseFood = corpseFood.concat(pellets);
    updateText();
    broadcastSnake(true);
    checkMatchEnd();
  }

  // 房主权威判定：仅在房主端判断“存活玩家只剩一人”，并广播结果。
  function checkMatchEnd() {
    if (!multi() || matchOver) return;
    const alive = [];
    if (state.phase !== 'over' || !eliminated) alive.push(myId);
    rivals.forEach((r, id) => { if (!r.dead && !r.over) alive.push(id); });
    if (alive.length === 1 && rivals.size > 0 && isHost()) {
      const winner = alive[0];
      bus.send({ kind: 'match_over', winner: winner });
      matchOver = true;
      matchResult = winner === myId ? '你是最后存活的蛇，获胜！' : (rivals.get(winner) ? rivals.get(winner).name + ' 获胜' : '对局结束');
    }
  }

  function tick() {
    if (state.phase !== 'running') return;
    if (state.pending.length) state.dir = state.pending.shift();
    const head = [state.snake[0][0] + state.dir[0], state.snake[0][1] + state.dir[1]];
    const hitWall = head[0] < 0 || head[1] < 0 || head[0] >= G || head[1] >= G;
    // 撞到自己的身体或任何其他存活蛇的身体均死亡；身体头部的最后一格在本步会移开，因此排除。
    const hitSelf = state.snake.slice(0, -1).some(([x, y]) => x === head[0] && y === head[1]);
    const hitRival = inRoom && [...rivals.values()].some((r) => !r.dead && !r.over && r.snake.some(([x, y]) => x === head[0] && y === head[1]));
    if (hitWall || hitSelf || hitRival) {
      die();
      return;
    }
    state.snake.unshift(head);
    if (head[0] === state.food[0] && head[1] === state.food[1]) { state.score += 10; recordHigh(); spawnFood(); }
    else state.snake.pop();
    // 吃到死亡蛇留下的食物：得分并移除该食物
    const ci = corpseFood.findIndex(([x, y]) => x === head[0] && y === head[1]);
    if (ci >= 0) { corpseFood.splice(ci, 1); state.score += 10; recordHigh(); }
    updateText();
    broadcastSnake(false);
  }

  function updateText() {
    document.getElementById('score').textContent = String(state.score);
    document.getElementById('length').textContent = String(state.snake.length);
    document.getElementById('high').textContent = String(state.high);
    let tip = '';
    if (matchOver) tip = matchResult + '，按空格键重新开始';
    else if (state.phase === 'over') tip = eliminated && multi() ? '你已被淘汰，等待对局结束' : '游戏结束，按空格键重新开始';
    else if (state.phase === 'idle') tip = '按空格键开始';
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

  // 食物脉冲发光；死亡蛇身转化的食物用紫灰色区分
  function drawFoodAt(p, ts, color) {
    const [cx, cy] = center(p);
    const pulse = 1 + 0.12 * Math.sin(ts / 1000 * 4);
    const r = S * 0.3 * pulse;
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, S * 0.9);
    glow.addColorStop(0, color.glow);
    glow.addColorStop(1, color.clear);
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(cx, cy, S * 0.9, 0, Math.PI * 2); ctx.fill();
    ctx.save();
    ctx.shadowColor = color.shadow;
    ctx.shadowBlur = 14;
    const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
    g.addColorStop(0, color.light);
    g.addColorStop(0.5, color.mid);
    g.addColorStop(1, color.dark);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  const FOOD_COLOR = { glow: 'rgba(251,191,36,0.45)', clear: 'rgba(251,191,36,0)', shadow: 'rgba(251,191,36,0.9)', light: '#fef3c7', mid: '#fbbf24', dark: '#d97706' };
  const CORPSE_COLOR = { glow: 'rgba(167,139,250,0.4)', clear: 'rgba(167,139,250,0)', shadow: 'rgba(167,139,250,0.9)', light: '#ede9fe', mid: '#a78bfa', dark: '#6d28d9' };
  function drawFood(ts) {
    if (state.food) drawFoodAt(state.food, ts, FOOD_COLOR);
    corpseFood.forEach((p) => drawFoodAt(p, ts, CORPSE_COLOR));
  }

  // 对手蛇：暗色、无头部眼睛，便于与自己区分；已死亡的对手淡出
  function drawRivals() {
    rivals.forEach((r) => {
      if (!r.snake || !r.snake.length) return;
      ctx.save();
      ctx.globalAlpha = r.dead || r.over ? 0.2 : 0.5;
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
    else if (state.phase === 'over' && !matchOver) drawOverlay('游戏结束', eliminated && multi() ? '你已被淘汰' : '按空格键重新开始');
    else if (matchOver) drawOverlay('对局结束', matchResult);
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
    hostId = m.room.host;
    memberCount = m.room.members.length;
    const present = new Set((m.room.members || []).map((x) => x.id));
    [...rivals.keys()].forEach((id) => { if (!present.has(id)) rivals.delete(id); });
  });
  bus.on('room_updated', (m) => {
    hostId = m.room.host;
    memberCount = m.room.members.length;
    const present = new Set((m.room.members || []).map((x) => x.id));
    [...rivals.keys()].forEach((id) => { if (!present.has(id)) rivals.delete(id); });
    checkMatchEnd();
  });
  bus.on('player_left', (m) => { rivals.delete(m.id); checkMatchEnd(); });
  bus.on('relay', (m) => {
    const d = m.data || {};
    if (!m.from || m.from.id === myId) return;
    const id = m.from.id;
    if (d.kind === 'snake') {
      const prev = rivals.get(id) || {};
      rivals.set(id, { name: m.from.name, snake: d.snake || [], over: !!d.over, dead: prev.dead || !!d.dead });
      if (d.dead) rivals.get(id).dead = true;
      return;
    }
    if (d.kind === 'corpse') {
      // 对手死亡：其蛇身转化为食物，所有人一致登记。
      const cells = Array.isArray(d.cells) ? d.cells : [];
      cells.forEach((c, i) => { if (i % 2 === 0) corpseFood.push(c); });
      const prev = rivals.get(id) || { name: m.from.name, snake: [] };
      rivals.set(id, Object.assign(prev, { dead: true, snake: [] }));
      checkMatchEnd();
      return;
    }
    if (d.kind === 'match_over') {
      matchOver = true;
      matchResult = d.winner === myId ? '你是最后存活的蛇，获胜！' : '对局已结束';
      clearInterval(timer);
      if (state.phase === 'running') state.phase = 'over';
      updateText();
    }
  });
  bus.on('open', () => { document.getElementById('status').textContent = '已连接'; });
  bus.on('close', () => { document.getElementById('status').textContent = '重连中'; });
  bus.connect().catch(() => { document.getElementById('status').textContent = '离线'; });
  updateText();
  requestAnimationFrame(frame);
})();
