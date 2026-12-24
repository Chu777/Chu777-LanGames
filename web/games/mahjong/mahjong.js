/* 四人麻将：Canvas 绘制。点击自己手牌中的牌才会出牌，空白处点击不会出牌。弃牌池公开显示在中央。 */
(function () {
  'use strict';
  const PHASES = ['waiting', 'drawing', 'discarding', 'claiming', 'finished'];
  const PHASE_TEXT = {
    waiting: '等待开局', drawing: '摸牌中', discarding: '出牌中', claiming: '等待吃碰杠', finished: '本局结束',
  };
  const SEAT_TEXT = ['东', '南', '西', '北'];
  const state = { phase: 'waiting', wall: [], turn: 0, discards: [], hands: [[], [], [], []] };
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const bus = GameBus.fromLocation('mahjong');

  // 手牌区（自己，座位 0）与弃牌池（中央）的版面参数，点击检测与绘制共用。
  const HAND = { x: 20, y: 300, step: 48, w: 42, h: 58 };
  const POOL = { x: 140, y: 100, cols: 16, stepX: 28, stepY: 38, w: 26, h: 34 };

  function setPhase(p) {
    if (!PHASES.includes(p)) return false;
    state.phase = p; render(); return true;
  }
  function build() {
    const wall = [];
    ['man', 'pin', 'sou'].forEach((s) => { for (let v = 1; v <= 9; v++) for (let k = 0; k < 4; k++) wall.push({ s, v }); });
    for (let v = 1; v <= 4; v++) for (let k = 0; k < 4; k++) wall.push({ s: 'wind', v });
    for (let v = 1; v <= 3; v++) for (let k = 0; k < 4; k++) wall.push({ s: 'dragon', v });
    for (let i = wall.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [wall[i], wall[j]] = [wall[j], wall[i]]; }
    return wall;
  }
  function deal() {
    state.wall = build();
    state.hands = [0, 1, 2, 3].map(() => state.wall.splice(0, 13));
    state.turn = 0; state.discards = [];
    setPhase('drawing');
  }
  function draw() {
    if (state.phase !== 'drawing') return;
    if (!state.wall.length) return setPhase('finished');
    state.hands[state.turn].push(state.wall.shift());
    setPhase('discarding');
  }
  function discard(idx) {
    if (state.phase !== 'discarding') return;
    const hand = state.hands[state.turn];
    if (idx < 0 || idx >= hand.length) return;
    const [tile] = hand.splice(idx, 1);
    state.discards.push(tile);
    state.turn = (state.turn + 1) % 4;
    setPhase('drawing');
  }

  // 画布坐标（已按显示缩放换算）。
  function toCanvas(ev) {
    const rect = canvas.getBoundingClientRect();
    const sx = canvas.width / rect.width, sy = canvas.height / rect.height;
    return [(ev.clientX - rect.left) * sx, (ev.clientY - rect.top) * sy];
  }
  // 返回点中的手牌下标；没有点中任何自己手牌则返回 null。
  function handIndexAt(x, y) {
    const hand = state.hands[0];
    if (y < HAND.y || y > HAND.y + HAND.h) return null;
    for (let i = hand.length - 1; i >= 0; i--) {
      const left = HAND.x + i * HAND.step;
      if (x >= left && x <= left + HAND.w) return i;
    }
    return null;
  }

  function drawPool() {
    ctx.fillStyle = '#a1a1aa'; ctx.font = '14px sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('弃牌池（' + state.discards.length + ' 张）', canvas.width / 2, POOL.y - 22);
    state.discards.forEach((t, i) => {
      const col = i % POOL.cols, row = Math.floor(i / POOL.cols);
      Tiles.draw(ctx, t, POOL.x + col * POOL.stepX, POOL.y + row * POOL.stepY, POOL.w, POOL.h);
    });
  }

  function render() {
    ctx.fillStyle = '#18181b'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    drawPool();
    state.hands[0].forEach((t, i) => Tiles.draw(ctx, t, HAND.x + i * HAND.step, HAND.y, HAND.w, HAND.h));
    document.getElementById('phase').textContent = '阶段：' + PHASE_TEXT[state.phase]
      + ' · 轮到' + SEAT_TEXT[state.turn] + '家 · 牌墙剩余 ' + state.wall.length + ' 张';
  }

  canvas.addEventListener('click', (ev) => {
    const [x, y] = toCanvas(ev);
    if (state.phase === 'waiting') return deal();
    if (state.phase === 'drawing') return draw();
    if (state.phase === 'discarding') {
      if (state.turn !== 0) return;
      const idx = handIndexAt(x, y);
      if (idx === null) return; // 空白处、弃牌池、对手区域都不出牌
      discard(idx);
    }
  });

  bus.on('relay', (m) => { if (m.data && m.data.kind === 'phase') setPhase(m.data.to); });
  bus.connect().catch(() => {});
  render();
})();
