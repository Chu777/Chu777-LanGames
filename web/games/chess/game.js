/* 中国象棋客户端：Canvas 绘制，走子通过 GameBus 同步。认输、悔棋、对局结束后新开局均在这里处理。 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const canvas = $('board');
  const ctx = canvas.getContext('2d');
  const CELL = 60, PAD = 30, RIVER_Y = 4.5;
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

  const bus = GameBus.fromLocation('chess');
  const fresh = () => ({ board: Xiangqi.initial(), turn: 'r', check: false, winner: null, reason: null });
  const snap = (s) => ({ board: s.board, turn: s.turn, check: s.check, winner: s.winner, reason: s.reason });
  const opp = (s) => (s === 'r' ? 'b' : 'r');

  let state = fresh();
  let hist = [];          // 每一步走子之前的局面快照，用于悔棋
  let mySide = null;
  let selected = null;
  let legal = [];
  let undoAsked = null;   // 我发出的悔棋请求（记录请求时的步数）
  let undoFrom = null;    // 对方发来的悔棋请求（步数）
  let roomName = '';
  let meId = null;

  const over = () => !!state.winner;
  const px = (x) => PAD + x * CELL;
  const py = (y) => PAD + y * CELL;

  function drawGrid() {
    ctx.strokeStyle = '#52525b'; ctx.lineWidth = 1;
    for (let y = 0; y < 10; y++) { ctx.beginPath(); ctx.moveTo(px(0), py(y)); ctx.lineTo(px(8), py(y)); ctx.stroke(); }
    for (let x = 0; x < 9; x++) {
      ctx.beginPath();
      if (x === 0 || x === 8) { ctx.moveTo(px(x), py(0)); ctx.lineTo(px(x), py(9)); }
      else { ctx.moveTo(px(x), py(0)); ctx.lineTo(px(x), py(4)); ctx.moveTo(px(x), py(5)); ctx.lineTo(px(x), py(9)); }
      ctx.stroke();
    }
    ctx.beginPath(); ctx.moveTo(px(3), py(0)); ctx.lineTo(px(5), py(2)); ctx.moveTo(px(5), py(0)); ctx.lineTo(px(3), py(2)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(px(3), py(7)); ctx.lineTo(px(5), py(9)); ctx.moveTo(px(5), py(7)); ctx.lineTo(px(3), py(9)); ctx.stroke();
    ctx.fillStyle = '#71717a'; ctx.font = '22px serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('楚 河', px(2), py(RIVER_Y));
    ctx.fillText('漢 界', px(6), py(RIVER_Y));
  }

  function drawPiece(x, y, p, highlight) {
    const r = CELL * 0.42;
    ctx.beginPath(); ctx.arc(px(x), py(y), r, 0, Math.PI * 2);
    ctx.fillStyle = '#27272a'; ctx.fill();
    ctx.lineWidth = highlight ? 2.5 : 1.5;
    ctx.strokeStyle = highlight ? '#f59e0b' : (p.s === 'r' ? '#ef4444' : '#e4e4e7');
    ctx.stroke();
    ctx.beginPath(); ctx.arc(px(x), py(y), r - 4, 0, Math.PI * 2);
    ctx.strokeStyle = p.s === 'r' ? '#b91c1c' : '#71717a'; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = p.s === 'r' ? '#f87171' : '#e4e4e7';
    ctx.font = 'bold 26px serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(LABEL[p.s][p.t], px(x), py(y) + 1);
  }

  function drawBoard() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawGrid();
    if (state.check && !over()) {
      for (let y = 0; y < 10; y++) for (let x = 0; x < 9; x++) {
        const p = state.board[y][x];
        if (p && p.t === 'k' && Xiangqi.inCheck(state.board, p.s)) {
          ctx.beginPath(); ctx.arc(px(x), py(y), CELL * 0.48, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(239,68,68,0.6)'; ctx.lineWidth = 3; ctx.stroke();
        }
      }
    }
    for (let y = 0; y < 10; y++) for (let x = 0; x < 9; x++) {
      const p = state.board[y][x];
      if (p) drawPiece(x, y, p, selected && selected[0] === x && selected[1] === y);
    }
    legal.forEach(([x, y]) => {
      ctx.beginPath(); ctx.arc(px(x), py(y), 8, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(16,185,129,0.8)'; ctx.fill();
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
    $('side').textContent = mySide ? '你执' + SIDE[mySide] : '旁观中';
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
    const x = Math.round((ev.clientX - rect.left) * sx / CELL - PAD / CELL);
    const y = Math.round((ev.clientY - rect.top) * sy / CELL - PAD / CELL);
    return Xiangqi.W > x && x >= 0 && y >= 0 && y < 10 ? [x, y] : null;
  }

  function applyMove(from, to, side) {
    const res = Xiangqi.makeMove(state, from, to, side);
    if (!res) return false;
    hist.push(snap(state));
    state = Object.assign({}, state, res);
    selected = null; legal = [];
    undoAsked = null; undoFrom = null;
    return true;
  }

  function undoOnce() {
    if (!hist.length) return false;
    state = hist.pop();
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
    state = fresh(); hist = []; selected = null; legal = [];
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
        state = fresh(); hist = []; selected = null; legal = [];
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
