/* Chinese Chess client: vector Canvas rendering, local rules via Xiangqi, relay sync via GameBus. */
(function () {
  'use strict';
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const CELL = 60, PAD = 30, RIVER_Y = 4.5;
  const LABEL = { r: { k: '帅', a: '仕', e: '相', h: '傌', r: '俥', c: '炮', p: '兵' },
                  b: { k: '將', a: '士', e: '象', h: '馬', r: '車', c: '砲', p: '卒' } };

  const bus = GameBus.fromLocation('chess');
  let state = { board: Xiangqi.initial(), turn: 'r', winner: null };
  let mySide = null;      // 'r' or 'b' once assigned
  let selected = null;
  let legalTargets = [];
  let members = 0;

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
    // palaces
    [[0, 2], [7, 9]].forEach(([y0, y1]) => {
      ctx.beginPath(); ctx.moveTo(px(3), py(y0)); ctx.lineTo(px(5), py(y1 === 2 ? 2 : 9)); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(px(5), py(y0)); ctx.lineTo(px(3), py(y1 === 2 ? 2 : 9)); ctx.stroke();
    });
    ctx.beginPath(); ctx.moveTo(px(3), py(0)); ctx.lineTo(px(5), py(2)); ctx.moveTo(px(5), py(0)); ctx.lineTo(px(3), py(2)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(px(3), py(7)); ctx.lineTo(px(5), py(9)); ctx.moveTo(px(5), py(7)); ctx.lineTo(px(3), py(9)); ctx.stroke();
    // river text
    ctx.fillStyle = '#71717a'; ctx.font = '22px serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('楚 河', px(2), py(RIVER_Y)); ctx.fillText('漢 界', px(6), py(RIVER_Y));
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

  function render() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawGrid();
    if (state.check) {
      // highlight the checked general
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
    legalTargets.forEach(([x, y]) => {
      ctx.beginPath(); ctx.arc(px(x), py(y), 8, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(16,185,129,0.8)'; ctx.fill();
    });
    document.getElementById('turn').textContent = state.winner
      ? 'Game over: ' + (state.winner === 'r' ? 'Red' : 'Black') + ' wins' + (state.reason ? ' (' + state.reason + ')' : '')
      : (state.turn === 'r' ? 'Red' : 'Black') + ' to move' + (state.check ? ' (check)' : '') +
        (mySide ? ' · you are ' + (mySide === 'r' ? 'Red' : 'Black') : ' · spectating');
  }

  function toBoard(ev) {
    const rect = canvas.getBoundingClientRect();
    const sx = canvas.width / rect.width, sy = canvas.height / rect.height;
    const x = Math.round((ev.clientX - rect.left) * sx / CELL - PAD / CELL);
    const y = Math.round((ev.clientY - rect.top) * sy / CELL - PAD / CELL);
    return Xiangqi.W > x && x >= 0 && y >= 0 && y < 10 ? [x, y] : null;
  }

  function applyRemote(move) {
    const res = Xiangqi.makeMove(state, move.from, move.to, move.side);
    if (res) state = Object.assign({}, state, res);
    render();
  }

  canvas.addEventListener('click', (ev) => {
    if (!mySide || state.winner || state.turn !== mySide) return;
    const pos = toBoard(ev);
    if (!pos) return;
    const [x, y] = pos;
    const p = state.board[y][x];
    if (selected && legalTargets.some(([tx, ty]) => tx === x && ty === y)) {
      const move = { from: selected, to: [x, y], side: mySide };
      const res = Xiangqi.makeMove(state, move.from, move.to, mySide);
      if (res) {
        state = Object.assign({}, state, res);
        bus.send({ kind: 'move', from: move.from, to: move.to, side: mySide });
      }
      selected = null; legalTargets = [];
    } else if (p && p.s === mySide) {
      selected = [x, y];
      legalTargets = Xiangqi.legalMoves(state.board, x, y);
    } else {
      selected = null; legalTargets = [];
    }
    render();
  });

  document.getElementById('reset').addEventListener('click', () => {
    state = { board: Xiangqi.initial(), turn: 'r', winner: null };
    selected = null; legalTargets = [];
    bus.send({ kind: 'reset' });
    render();
  });

  bus.on('room_joined', (m) => {
    document.getElementById('room-label').textContent = m.room.name;
    members = m.room.members.length;
    if (!mySide) {
      const first = m.room.members[0] && m.room.members[0].id === m.you;
      mySide = first ? 'r' : (m.room.members[1] && m.room.members[1].id === m.you ? 'b' : null);
    }
    document.getElementById('dot').classList.add('on');
    document.getElementById('status').textContent = 'In room';
    render();
  });
  bus.on('room_updated', (m) => { members = m.room.members.length; });
  bus.on('relay', (m) => {
    const d = m.data || {};
    if (d.kind === 'move') applyRemote({ from: d.from, to: d.to, side: d.side });
    if (d.kind === 'reset') { state = { board: Xiangqi.initial(), turn: 'r', winner: null }; render(); }
  });
  bus.on('error', (m) => { document.getElementById('log').textContent = m.message; });
  bus.on('open', () => { document.getElementById('status').textContent = 'Connected'; });
  bus.on('close', () => { document.getElementById('status').textContent = 'Reconnecting'; });

  bus.connect().catch(() => { document.getElementById('status').textContent = 'Offline'; });
  render();
})();
