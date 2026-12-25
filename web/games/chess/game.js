/* 中国象棋客户端：Canvas 绘制，走子通过 GameBus 同步。认输、悔棋、对局结束后新开局均在这里处理。 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const canvas = $('board');
  const ctx = canvas.getContext('2d');
  const CELL = 60, PAD = 30, RIVER_Y = 4.5;
  const COL_LABELS = '九八七六五四三二一';
  const LABEL = {
    r: { k: '帥', a: '仕', e: '相', h: '傌', r: '俥', c: '炮', p: '兵' },
    b: { k: '將', a: '士', e: '象', h: '馬', r: '車', c: '砲', p: '卒' },
  };
  const SIDE = { r: '红方', b: '黑方' };
  const REASON = {
    checkmate: '将死',
    'stalemate (counts as loss in xiangqi)': '困毙，依象棋规则判负',
    '认输': '认输',
  };
  const PIECE_FONT = 'bold 26px "Noto Serif SC", STSong, SimSun, serif';
  // 木纹配色
  const WOOD_LIGHT = '#c8a165', WOOD_DARK = '#b58848';
  const INK = '#3b2a14';
  const FRAME = '#6b4423';

  const bus = GameBus.fromLocation('chess');
  const fresh = () => ({ board: Xiangqi.initial(), turn: 'r', check: false, winner: null, reason: null });
  const snap = (s) => ({ board: s.board, turn: s.turn, check: s.check, winner: s.winner, reason: s.reason });
  const opp = (s) => (s === 'r' ? 'b' : 'r');

  let state = fresh();
  let hist = [];          // 每一步走子之前的局面快照，用于悔棋
  let mySide = null;
  let selected = null;
  let legal = [];
  let lastMove = null;    // 最近一步的 { from, to }，用于高亮
  let undoAsked = null;   // 我发出的悔棋请求（记录请求时的步数）
  let undoFrom = null;    // 对方发来的悔棋请求（步数）
  let roomName = '';
  let meId = null;

  const over = () => !!state.winner;
  // 视角：黑方执子时整盘旋转 180 度，黑方在下、红方在上。
  // 棋盘逻辑坐标 (x,y) 始终不变，只在绘制与点击换算时映射。
  const flipped = () => mySide === 'b';
  const vx = (x) => (flipped() ? 8 - x : x);
  const vy = (y) => (flipped() ? 9 - y : y);
  const px = (x) => PAD + vx(x) * CELL;
  const py = (y) => PAD + vy(y) * CELL;

  // 整体背景：深色桌面 + 木质边框 + 棋盘木纹
  function drawBackground() {
    ctx.fillStyle = '#1b130b';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const x0 = px(0) - 22, y0 = py(0) - 22;
    const w = px(8) - px(0) + 44, h = py(9) - py(0) + 44;
    const frame = ctx.createLinearGradient(x0, y0, x0 + w, y0 + h);
    frame.addColorStop(0, '#8a5d2e');
    frame.addColorStop(0.5, FRAME);
    frame.addColorStop(1, '#4a2e15');
    ctx.fillStyle = frame;
    ctx.fillRect(x0, y0, w, h);
    ctx.strokeStyle = 'rgba(255,220,160,0.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x0 + 4.5, y0 + 4.5, w - 9, h - 9);
    // 棋盘木面：暖金渐变
    const b = ctx.createLinearGradient(px(0), py(0), px(8), py(9));
    b.addColorStop(0, WOOD_LIGHT);
    b.addColorStop(1, WOOD_DARK);
    ctx.fillStyle = b;
    ctx.fillRect(px(0) - 14, py(0) - 14, px(8) - px(0) + 28, py(9) - py(0) + 28);
    // 细木纹：沿横向的淡色纹路
    ctx.save();
    ctx.globalAlpha = 0.09;
    ctx.strokeStyle = '#5a3a18';
    ctx.lineWidth = 1;
    for (let i = 0; i < 26; i++) {
      const y = py(0) - 14 + i * ((py(9) - py(0) + 28) / 25);
      ctx.beginPath();
      ctx.moveTo(px(0) - 14, y);
      ctx.bezierCurveTo(px(2), y + 3, px(5), y - 3, px(8) + 14, y + 2);
      ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(px(0) - 14.5, py(0) - 14.5, px(8) - px(0) + 29, py(9) - py(0) + 29);
  }

  function drawGrid() {
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.2;
    for (let y = 0; y < 10; y++) { ctx.beginPath(); ctx.moveTo(px(0), py(y)); ctx.lineTo(px(8), py(y)); ctx.stroke(); }
    for (let x = 0; x < 9; x++) {
      ctx.beginPath();
      if (x === 0 || x === 8) { ctx.moveTo(px(x), py(0)); ctx.lineTo(px(x), py(9)); }
      else { ctx.moveTo(px(x), py(0)); ctx.lineTo(px(x), py(4)); ctx.moveTo(px(x), py(5)); ctx.lineTo(px(x), py(9)); }
      ctx.stroke();
    }
    // 九宫斜线
    ctx.beginPath(); ctx.moveTo(px(3), py(0)); ctx.lineTo(px(5), py(2)); ctx.moveTo(px(5), py(0)); ctx.lineTo(px(3), py(2)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(px(3), py(7)); ctx.lineTo(px(5), py(9)); ctx.moveTo(px(5), py(7)); ctx.lineTo(px(3), py(9)); ctx.stroke();
    // 楚河汉界：淡墨书法水印
    ctx.save();
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = INK;
    ctx.font = 'bold 38px "Noto Serif SC", STKaiti, KaiTi, STSong, serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('楚 河', px(2), py(RIVER_Y));
    ctx.fillText('漢 界', px(6), py(RIVER_Y));
    ctx.restore();
  }

  // 棋盘边缘的列坐标（红方视角：左侧为九路）
  function drawCoordinates() {
    ctx.fillStyle = '#f5e6c8';
    ctx.font = '13px Inter, -apple-system, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let x = 0; x < 9; x++) {
      const label = COL_LABELS[x];
      ctx.fillText(label, px(x), py(-0.62));
      ctx.fillText(label, px(x), py(9.62));
    }
  }

  function drawLastMove() {
    if (!lastMove) return;
    [lastMove.from, lastMove.to].forEach(([x, y]) => {
      const s = CELL * 0.86;
      ctx.save();
      ctx.shadowColor = 'rgba(245,158,11,0.55)';
      ctx.shadowBlur = 10;
      ctx.strokeStyle = 'rgba(180,40,20,0.8)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(px(x) - s / 2, py(y) - s / 2, s, s);
      ctx.restore();
    });
  }

  // 立体棋子：象牙（红）与乌木（黑）质感，文字对比度高
  function drawPiece(x, y, p, highlight) {
    const r = CELL * 0.42;
    const cx = px(x), cy = py(y);
    const red = p.s === 'r';
    ctx.save();
    ctx.shadowColor = 'rgba(40,20,5,0.55)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 3;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = red ? '#f7f0dc' : '#1f1d1b';
    ctx.fill();
    ctx.restore();

    // 立体感：径向渐变
    const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.1, cx, cy, r);
    if (red) { g.addColorStop(0, '#fffdf5'); g.addColorStop(1, '#e2d6b8'); }
    else { g.addColorStop(0, '#4a4540'); g.addColorStop(1, '#121010'); }
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = g; ctx.fill();

    // 外圈
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.lineWidth = highlight ? 2.5 : 1.5;
    ctx.strokeStyle = highlight ? '#f59e0b' : (red ? '#8b1a10' : '#d6c7a1');
    if (highlight) { ctx.save(); ctx.shadowColor = 'rgba(245,158,11,0.8)'; ctx.shadowBlur = 12; ctx.stroke(); ctx.restore(); }
    else ctx.stroke();

    // 内圈刻线
    ctx.beginPath(); ctx.arc(cx, cy, r - 4, 0, Math.PI * 2);
    ctx.strokeStyle = red ? '#b91c1c' : '#8c7a52';
    ctx.lineWidth = 1; ctx.stroke();

    ctx.fillStyle = red ? '#9b1c12' : '#f3e7c4';
    ctx.font = PIECE_FONT;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(LABEL[p.s][p.t], cx, cy + 1);
  }

  function drawBoard() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawBackground();
    drawGrid();
    drawCoordinates();
    drawLastMove();
    if (state.check && !over()) {
      for (let y = 0; y < 10; y++) for (let x = 0; x < 9; x++) {
        const p = state.board[y][x];
        if (p && p.t === 'k' && Xiangqi.inCheck(state.board, p.s)) {
          ctx.beginPath(); ctx.arc(px(x), py(y), CELL * 0.48, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(190,30,20,0.8)'; ctx.lineWidth = 3; ctx.stroke();
        }
      }
    }
    for (let y = 0; y < 10; y++) for (let x = 0; x < 9; x++) {
      const p = state.board[y][x];
      if (p) drawPiece(x, y, p, selected && selected[0] === x && selected[1] === y);
    }
    legal.forEach(([x, y]) => {
      ctx.save();
      ctx.shadowColor = 'rgba(16,120,80,0.7)';
      ctx.shadowBlur = 6;
      ctx.beginPath(); ctx.arc(px(x), py(y), 7, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(16,140,90,0.9)'; ctx.fill();
      ctx.restore();
    });
  }

  function canAskUndo() {
    return !!mySide && !over() && undoAsked === null && hist.length > 0 &&
      state.turn !== mySide && hist[hist.length - 1].turn === mySide;
  }

  function render() {
    drawBoard();
    let text;
    if (state.winner) {
      text = SIDE[state.winner] + '获胜（' + (REASON[state.reason] || state.reason || '对局结束') + '）';
    } else {
      text = '轮到' + SIDE[state.turn] + '走子' + (state.check ? '（将军）' : '');
    }
    $('turn').textContent = text;
    $('side').textContent = mySide ? '你执' + SIDE[mySide] + (flipped() ? '（棋盘已翻转，你在下方）' : '（你在下方）') : '旁观中';
    $('room-label').textContent = roomName || '未加入房间';
    $('dot').classList.toggle('on', !!roomName);
    $('resign').disabled = !mySide || over();
    $('undo').disabled = !canAskUndo();
    $('undo').textContent = undoAsked !== null ? '已请求悔棋，等待对方同意' : '悔棋';
    $('undo-box').hidden = undoFrom === null || over();
    // 只有对局结束后才显示“新对局”，对局进行中不提供重置。
    $('reset').hidden = !over();
  }

  function toBoard(ev) {
    const rect = canvas.getBoundingClientRect();
    const sx = canvas.width / rect.width, sy = canvas.height / rect.height;
    const vxp = Math.round((ev.clientX - rect.left) * sx / CELL - PAD / CELL);
    const vyp = Math.round((ev.clientY - rect.top) * sy / CELL - PAD / CELL);
    if (!(vxp >= 0 && vxp < 9 && vyp >= 0 && vyp < 10)) return null;
    return flipped() ? [8 - vxp, 9 - vyp] : [vxp, vyp];
  }

  function applyMove(from, to, side) {
    const res = Xiangqi.makeMove(state, from, to, side);
    if (!res) return false;
    hist.push(snap(state));
    state = Object.assign({}, state, res);
    lastMove = { from: from, to: to };
    selected = null; legal = [];
    undoAsked = null; undoFrom = null;
    return true;
  }

  function undoOnce() {
    if (!hist.length) return false;
    state = hist.pop();
    lastMove = null;
    selected = null; legal = [];
    return true;
  }

  function askUndo() {
    if (!canAskUndo()) return;
    undoAsked = hist.length;
    bus.send({ kind: 'undo_req', n: hist.length });
    render();
  }

  function acceptUndo() {
    if (undoFrom === null) return;
    const n = undoFrom;
    undoFrom = null;
    if (hist.length === n && undoOnce()) bus.send({ kind: 'undo_ok', n: n });
    else bus.send({ kind: 'undo_no', n: n });
    render();
  }

  function rejectUndo() {
    if (undoFrom === null) return;
    const n = undoFrom;
    undoFrom = null;
    bus.send({ kind: 'undo_no', n: n });
    render();
  }

  function resign() {
    if (!mySide || over()) return;
    if (!window.confirm('确定认输吗？认输后本局即结束。')) return;
    state = Object.assign({}, state, { winner: opp(mySide), reason: '认输' });
    bus.send({ kind: 'resign', side: mySide });
    render();
  }

  function newGame() {
    if (!over()) return;
    state = fresh(); hist = []; selected = null; legal = []; lastMove = null;
    undoAsked = null; undoFrom = null;
    bus.send({ kind: 'reset' });
    render();
  }

  canvas.addEventListener('click', (ev) => {
    if (!mySide || over() || state.turn !== mySide) return;
    const pos = toBoard(ev);
    if (!pos) return;
    const x = pos[0], y = pos[1];
    const p = state.board[y][x];
    if (selected && legal.some(([tx, ty]) => tx === x && ty === y)) {
      const from = selected;
      if (applyMove(from, [x, y], mySide)) bus.send({ kind: 'move', from: from, to: [x, y], side: mySide });
    } else if (p && p.s === mySide) {
      selected = [x, y];
      legal = Xiangqi.legalMoves(state.board, x, y);
    } else {
      selected = null; legal = [];
    }
    render();
  });

  $('resign').addEventListener('click', resign);
  $('undo').addEventListener('click', askUndo);
  $('undo-yes').addEventListener('click', acceptUndo);
  $('undo-no').addEventListener('click', rejectUndo);
  $('reset').addEventListener('click', newGame);

  bus.on('room_joined', (m) => {
    roomName = m.room.name;
    meId = m.you;
    if (!mySide) {
      const idx = m.room.members.findIndex((x) => x.id === m.you);
      mySide = idx === 0 ? 'r' : (idx === 1 ? 'b' : null);
    }
    $('status').textContent = '已在房间中';
    render();
  });
  bus.on('room_updated', (m) => {
    roomName = m.room.name;
    if (!mySide && m.room.members.some((x) => x.id === meId)) {
      const idx = m.room.members.findIndex((x) => x.id === meId);
      mySide = idx === 0 ? 'r' : (idx === 1 ? 'b' : null);
    }
    render();
  });
  bus.on('relay', (m) => {
    const d = m.data || {};
    if (d.kind === 'move') {
      applyMove(d.from, d.to, d.side);
    } else if (d.kind === 'resign') {
      if (!over()) state = Object.assign({}, state, { winner: opp(d.side), reason: '认输' });
    } else if (d.kind === 'undo_req') {
      if (mySide && !over() && state.turn === mySide && hist.length === d.n) undoFrom = d.n;
      else bus.send({ kind: 'undo_no', n: d.n });
    } else if (d.kind === 'undo_ok') {
      if (undoAsked !== null && undoAsked === d.n && hist.length === d.n) undoOnce();
      undoAsked = null;
      $('log').textContent = '';
    } else if (d.kind === 'undo_no') {
      undoAsked = null;
      $('log').textContent = '对方拒绝了悔棋请求';
    } else if (d.kind === 'reset') {
      // 对局进行中忽略对方发来的重置请求，只允许在对局结束后开新局。
      if (over()) {
        state = fresh(); hist = []; selected = null; legal = []; lastMove = null;
        undoAsked = null; undoFrom = null;
      }
    }
    render();
  });
  bus.on('error', (m) => { $('log').textContent = m.message; });
  bus.on('open', () => { $('status').textContent = '已连接'; });
  bus.on('close', () => { $('status').textContent = '重连中'; });

  bus.connect().catch(() => { $('status').textContent = '离线'; });
  render();
})();
