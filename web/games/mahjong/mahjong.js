/* 四人麻将：Canvas 绘制。点击自己手牌中的牌才会出牌，空白处点击不会出牌。弃牌池公开显示在中央，最近一张弃牌高亮。座位标签显示东南西北与各家手牌数。 */
(function () {
  'use strict';
  const PHASES = ['waiting', 'drawing', 'discarding', 'claiming', 'finished'];
  const PHASE_TEXT = {
    waiting: '等待开局', drawing: '摸牌中', discarding: '出牌中', claiming: '等待吃碰杠', finished: '本局结束',
  };
  const SEAT_TEXT = ['东', '南', '西', '北'];
  const SEAT_NAME = ['东（你）', '南家', '西家', '北家'];
  const SERIF = '"PingFang SC", "Microsoft YaHei", Inter, sans-serif';
  const state = { phase: 'waiting', wall: [], turn: 0, discards: [], hands: [[], [], [], []] };
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const bus = GameBus.fromLocation('mahjong');

  // 手牌区（自己，座位 0）与弃牌池（中央）的版面参数，点击检测与绘制共用。
  const HAND = { x: 20, y: 300, step: 48, w: 42, h: 58 };
  const POOL = { x: 140, y: 100, cols: 16, stepX: 28, stepY: 38, w: 26, h: 34 };
  const SEAT_BOX = { y: 12, w: 156, h: 30, gap: 172, x0: 20 };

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

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // 翡翠色毡布：渐变底色、中央柔光与细边框
  function drawTable() {
    const g = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    g.addColorStop(0, '#113824');
    g.addColorStop(1, '#0f2d1d');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const glow = ctx.createRadialGradient(canvas.width / 2, canvas.height / 2, 40, canvas.width / 2, canvas.height / 2, canvas.width * 0.6);
    glow.addColorStop(0, 'rgba(255,255,255,0.05)');
    glow.addColorStop(1, 'rgba(0,0,0,0.25)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    roundRect(8.5, 8.5, canvas.width - 17, canvas.height - 17, 16);
    ctx.stroke();
  }

  // 四个座位标签：风位、名称、手牌数；轮到的座位金色高亮
  function drawSeats() {
    for (let i = 0; i < 4; i++) {
      const x = SEAT_BOX.x0 + i * SEAT_BOX.gap, y = SEAT_BOX.y, w = SEAT_BOX.w, h = SEAT_BOX.h;
      const active = state.phase !== 'waiting' && state.phase !== 'finished' && state.turn === i;
      roundRect(x, y, w, h, 8);
      ctx.fillStyle = active ? 'rgba(234,179,8,0.18)' : 'rgba(0,0,0,0.28)';
      ctx.fill();
      ctx.strokeStyle = active ? '#eab308' : 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.font = 'bold 13px ' + SERIF;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillStyle = active ? '#fde68a' : '#d6d3d1';
      ctx.fillText(SEAT_TEXT[i] + ' · ' + SEAT_NAME[i].slice(2), x + 12, y + h / 2);
      ctx.textAlign = 'right';
      ctx.font = '12px ' + SERIF;
      ctx.fillStyle = '#a8a29e';
      ctx.fillText(state.hands[i].length + ' 张', x + w - 12, y + h / 2);
    }
  }

  function drawPool() {
    ctx.fillStyle = '#a8c7b5';
    ctx.font = '14px ' + SERIF;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('弃牌池（' + state.discards.length + ' 张）', canvas.width / 2, POOL.y - 22);
    state.discards.forEach((t, i) => {
      const col = i % POOL.cols, row = Math.floor(i / POOL.cols);
      const x = POOL.x + col * POOL.stepX, y = POOL.y + row * POOL.stepY;
      Tiles.draw(ctx, t, x, y, POOL.w, POOL.h);
    });
    if (state.discards.length) {
      const i = state.discards.length - 1;
      const col = i % POOL.cols, row = Math.floor(i / POOL.cols);
      const x = POOL.x + col * POOL.stepX, y = POOL.y + row * POOL.stepY;
      ctx.save();
      ctx.shadowColor = 'rgba(234,179,8,0.9)';
      ctx.shadowBlur = 10;
      ctx.strokeStyle = '#eab308';
      ctx.lineWidth = 2;
      ctx.strokeRect(x - 2, y - 2, POOL.w + 4, POOL.h + 4);
      ctx.restore();
    }
  }

  function drawHand() {
    if (state.phase === 'discarding' && state.turn === 0) {
      ctx.fillStyle = '#fde68a';
      ctx.font = 'bold 13px ' + SERIF;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('请点击一张手牌打出', HAND.x, HAND.y - 14);
    }
    state.hands[0].forEach((t, i) => Tiles.draw(ctx, t, HAND.x + i * HAND.step, HAND.y, HAND.w, HAND.h));
  }

  function updatePhaseText() {
    document.getElementById('phase').textContent = '阶段：' + PHASE_TEXT[state.phase]
      + ' · 轮到' + SEAT_TEXT[state.turn] + '家 · 牌墙剩余 ' + state.wall.length + ' 张';
  }

  function render() {
    drawTable();
    drawSeats();
    drawPool();
    drawHand();
    updatePhaseText();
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
