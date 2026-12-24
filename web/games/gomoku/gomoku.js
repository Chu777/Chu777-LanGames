/* Gomoku (five in a row) on a 15x15 board with win detection and relay sync. */
(function () {
  'use strict';
  const N = 15, PAD = 30, CELL = 36;
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const bus = GameBus.fromLocation('gomoku');
  let board, turn, winner, winLine, mySide = null;

  function reset() {
    board = Array.from({ length: N }, () => Array(N).fill(0));
    turn = 1; winner = 0; winLine = null;
  }

  // Returns the 5+ run line through (x, y) for player p, or null.
  function checkWin(b, x, y, p) {
    const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
    for (const [dx, dy] of dirs) {
      const line = [[x, y]];
      for (const s of [1, -1]) {
        let nx = x + dx * s, ny = y + dy * s;
        while (nx >= 0 && nx < N && ny >= 0 && ny < N && b[ny][nx] === p) {
          line.push([nx, ny]); nx += dx * s; ny += dy * s;
        }
      }
      if (line.length >= 5) return line;
    }
    return null;
  }

  function place(x, y, p) {
    if (winner || board[y][x] !== 0 || p !== turn) return false;
    board[y][x] = p;
    const line = checkWin(board, x, y, p);
    if (line) { winner = p; winLine = line; }
    else if (board.every((row) => row.every((c) => c !== 0))) winner = -1;
    turn = p === 1 ? 2 : 1;
    return true;
  }

  function render() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#18181b';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#3f3f46'; ctx.lineWidth = 1;
    for (let i = 0; i < N; i++) {
      ctx.beginPath(); ctx.moveTo(PAD + i * CELL, PAD); ctx.lineTo(PAD + i * CELL, PAD + (N - 1) * CELL); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(PAD, PAD + i * CELL); ctx.lineTo(PAD + (N - 1) * CELL, PAD + i * CELL); ctx.stroke();
    }
    [[3, 3], [11, 3], [3, 11], [11, 11], [7, 7]].forEach(([x, y]) => {
      ctx.beginPath(); ctx.arc(PAD + x * CELL, PAD + y * CELL, 3, 0, Math.PI * 2);
      ctx.fillStyle = '#71717a'; ctx.fill();
    });
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const p = board[y][x];
      if (!p) continue;
      ctx.beginPath(); ctx.arc(PAD + x * CELL, PAD + y * CELL, CELL * 0.42, 0, Math.PI * 2);
      ctx.fillStyle = p === 1 ? '#e4e4e7' : '#10b981';
      ctx.fill();
    }
    if (winLine) {
      ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 3;
      ctx.beginPath();
      winLine.forEach(([x, y], i) => {
        const cx = PAD + x * CELL, cy = PAD + y * CELL;
        if (i === 0) ctx.moveTo(cx, cy); else ctx.lineTo(cx, cy);
      });
      ctx.stroke();
    }
    const label = winner === -1 ? 'Draw' : winner ? (winner === 1 ? 'Black' : 'Green') + ' wins' :
      (turn === 1 ? 'Black' : 'Green') + ' to move';
    document.getElementById('turn').textContent = label + (mySide ? ' · you are ' + (mySide === 1 ? 'Black' : 'Green') : '');
  }

  canvas.addEventListener('click', (ev) => {
    if (!mySide || winner) return;
    const rect = canvas.getBoundingClientRect();
    const sx = canvas.width / rect.width;
    const x = Math.round(((ev.clientX - rect.left) * sx - PAD) / CELL);
    const y = Math.round(((ev.clientY - rect.top) * (canvas.height / rect.height) - PAD) / CELL);
    if (x < 0 || y < 0 || x >= N || y >= N) return;
    if (place(x, y, mySide)) {
      bus.send({ kind: 'move', x, y, p: mySide });
      render();
    }
  });

  document.getElementById('reset').addEventListener('click', () => {
    reset(); bus.send({ kind: 'reset' }); render();
  });

  bus.on('room_joined', (m) => {
    document.getElementById('room-label').textContent = m.room.name;
    const idx = m.room.members.findIndex((p) => p.id === m.you);
    mySide = idx === 0 ? 1 : idx === 1 ? 2 : null;
    document.getElementById('dot').classList.add('on');
    document.getElementById('status').textContent = 'In room';
    render();
  });
  bus.on('relay', (m) => {
    const d = m.data || {};
    if (d.kind === 'move') place(d.x, d.y, d.p);
    if (d.kind === 'reset') reset();
    render();
  });
  bus.on('open', () => { document.getElementById('status').textContent = 'Connected'; });
  bus.on('close', () => { document.getElementById('status').textContent = 'Reconnecting'; });
  reset();
  bus.connect().catch(() => { document.getElementById('status').textContent = 'Offline'; });
  render();
})();
