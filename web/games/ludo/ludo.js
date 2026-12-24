(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const canvas = $('board');
  const ctx = canvas.getContext('2d');
  const CELL = canvas.width / 15;
  const NAMES = ['Red', 'Yellow', 'Blue', 'Green'];
  const HEX = ['#ef4444', '#facc15', '#3b82f6', '#22c55e'];
  const SEAT_COLORS = { 2: [0, 2], 3: [0, 1, 2], 4: [0, 1, 2, 3] };
  const RING = [
    [6, 0], [7, 0], [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5],
    [9, 6], [10, 6], [11, 6], [12, 6], [13, 6], [14, 6], [14, 7], [14, 8],
    [13, 8], [12, 8], [11, 8], [10, 8], [9, 8], [8, 9], [8, 10], [8, 11],
    [8, 12], [8, 13], [8, 14], [7, 14], [6, 14], [6, 13], [6, 12], [6, 11],
    [6, 10], [6, 9], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
    [0, 7], [0, 6], [1, 6], [2, 6], [3, 6], [4, 6], [5, 6], [6, 5],
    [6, 4], [6, 3], [6, 2], [6, 1],
  ];
  const START = [27, 40, 1, 14];
  const PADS = { 4: 12, 17: 25, 30: 43 };
  const HOME = 56;
  const QUAD = [[9, 9], [0, 9], [0, 0], [9, 0]];
  const BASE = QUAD.map(([x, y]) => [x + 2.5, y + 2.5]);
  const BASE_OFF = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
  const PLANE = [
    [0, -1], [0.15, -0.6], [0.15, -0.1], [0.9, 0.25], [0.9, 0.45], [0.15, 0.25], [0.15, 0.8],
    [0.45, 1.0], [0.45, 1.1], [0, 1.0], [-0.45, 1.1], [-0.45, 1.0], [-0.15, 0.8], [-0.15, 0.25],
    [-0.9, 0.45], [-0.9, 0.25], [-0.15, -0.1], [-0.15, -0.6],
  ];
  const bus = GameBus.fromLocation('ludo');

  let room = null;
  let me = null;
  let members = [];
  let state = null;
  let busy = false;
  let lastKey = '';

  function face(v) {
    return v ? String.fromCharCode(0x2680 + v - 1) : '-';
  }

  function laneCell(c, k) {
    if (c === 0) return [7, 13 - k];
    if (c === 1) return [1 + k, 7];
    if (c === 2) return [7, 1 + k];
    return [13 - k, 7];
  }

  function cellOf(c, r) {
    if (r <= 50) return RING[(START[c] + r) % 52];
    if (r <= 55) return laneCell(c, r - 51);
    return [7, 7];
  }

  function newState(n) {
    const colors = SEAT_COLORS[n];
    return {
      colors: colors,
      turn: colors[0],
      by: colors[0],
      stage: 'roll',
      dice: 0,
      pieces: [0, 1, 2, 3].map(() => [-1, -1, -1, -1]),
      winner: -1,
      seq: 0,
      msg: NAMES[colors[0]] + ' to roll',
    };
  }

  function clone(st) {
    return JSON.parse(JSON.stringify(st));
  }

  function ownerId(st, c) {
    const seat = st.colors.indexOf(c);
    return seat >= 0 && members[seat] ? members[seat].id : null;
  }

  function done(st, c) {
    return st.pieces[c].every((p) => p === HOME);
  }

  function nextColor(st) {
    const cs = st.colors;
    const i = cs.indexOf(st.turn);
    for (let k = 1; k <= cs.length; k++) {
      const c = cs[(i + k) % cs.length];
      if (!done(st, c)) return c;
    }
    return st.turn;
  }

  function legalMoves(st) {
    const c = st.turn;
    const out = [];
    st.pieces[c].forEach((p, i) => {
      if (p === -1) {
        if (st.dice === 6) out.push(i);
      } else if (p < HOME && p + st.dice <= HOME) {
        out.push(i);
      }
    });
    return out;
  }

  function passTurn(st) {
    st.turn = nextColor(st);
    st.stage = 'roll';
    st.msg = NAMES[st.turn] + ' to roll';
  }

  function applyMove(st, i) {
    const c = st.turn;
    const roll = st.dice;
    const cur = st.pieces[c][i];
    let np = cur === -1 ? 0 : cur + roll;
    let note = '';
    if (np <= 50 && PADS[np] !== undefined) {
      np = PADS[np];
      note += ' used a jump pad';
    }
    st.pieces[c][i] = np;
    if (np <= 50) {
      const g = (START[c] + np) % 52;
      if (!START.includes(g)) {
        st.colors.forEach((d) => {
          if (d === c) return;
          st.pieces[d].forEach((q, j) => {
            if (q >= 0 && q <= 50 && (START[d] + q) % 52 === g) {
              st.pieces[d][j] = -1;
              note += ' crashed a ' + NAMES[d] + ' plane';
            }
          });
        });
      }
    }
    if (done(st, c)) {
      st.stage = 'over';
      st.winner = c;
      st.msg = NAMES[c] + ' wins!';
      return;
    }
    st.stage = 'roll';
    const again = roll === 6 || np === HOME;
    if (again) {
      st.msg = NAMES[c] + ' moved' + note + ' and rolls again';
    } else {
      st.turn = nextColor(st);
      st.msg = NAMES[c] + ' moved' + note + '. ' + NAMES[st.turn] + ' to roll';
    }
  }

  function pieceXY(c, i, p) {
    if (p === -1) {
      const [bx, by] = BASE[c];
      const [dx, dy] = BASE_OFF[i];
      return [(bx + dx * 1.1) * CELL, (by + dy * 1.1) * CELL];
    }
    const [x, y] = cellOf(c, p);
    const dx = [-0.2, 0.2, -0.2, 0.2][i];
    const dy = [-0.2, -0.2, 0.2, 0.2][i];
    return [(x + 0.5 + dx) * CELL, (y + 0.5 + dy) * CELL];
  }

  function drawPlane(x, y, size, hex, glow) {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    PLANE.forEach(([px, py], k) => {
      if (k === 0) ctx.moveTo(px * size, py * size);
      else ctx.lineTo(px * size, py * size);
    });
    ctx.closePath();
    if (glow) {
      ctx.shadowColor = '#f4f4f5';
      ctx.shadowBlur = 10;
    }
    ctx.fillStyle = hex;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = '#0f172a';
    ctx.stroke();
    ctx.restore();
  }

  function tile(x, y, fill, alpha) {
    ctx.globalAlpha = alpha === undefined ? 1 : alpha;
    ctx.fillStyle = fill;
    ctx.fillRect(x * CELL + 1, y * CELL + 1, CELL - 2, CELL - 2);
    ctx.globalAlpha = 1;
  }

  function drawBoard(st) {
    ctx.fillStyle = '#0b1120';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const used = st ? st.colors : [0, 1, 2, 3];
    QUAD.forEach(([x, y], c) => {
      if (!used.includes(c)) return;
      ctx.globalAlpha = 0.14;
      ctx.fillStyle = HEX[c];
      ctx.fillRect(x * CELL, y * CELL, 6 * CELL, 6 * CELL);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = HEX[c];
      ctx.lineWidth = 2;
      ctx.strokeRect(x * CELL + 2, y * CELL + 2, 6 * CELL - 4, 6 * CELL - 4);
    });
    RING.forEach(([x, y]) => tile(x, y, '#334155'));
    START.forEach((g, c) => {
      const [x, y] = RING[g];
      tile(x, y, HEX[c], 0.75);
    });
    Object.keys(PADS).forEach((r) => {
      used.forEach((c) => {
        const g = (START[c] + Number(r)) % 52;
        const [x, y] = RING[g];
        const cx = (x + 0.5) * CELL;
        const cy = (y + 0.5) * CELL;
        const s = CELL * 0.26;
        ctx.fillStyle = HEX[c];
        ctx.beginPath();
        ctx.moveTo(cx, cy - s);
        ctx.lineTo(cx + s, cy);
        ctx.lineTo(cx, cy + s);
        ctx.lineTo(cx - s, cy);
        ctx.closePath();
        ctx.fill();
      });
    });
    used.forEach((c) => {
      for (let k = 0; k < 5; k++) {
        const [x, y] = laneCell(c, k);
        tile(x, y, HEX[c], 0.55);
      }
    });
    const x0 = 6 * CELL;
    const y0 = 6 * CELL;
    const w = 3 * CELL;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x0, y0, w, w);
    const mid = [x0 + w / 2, y0 + w / 2];
    const tris = [
      [0, [[x0, y0 + w], [x0 + w, y0 + w]]],
      [1, [[x0, y0], [x0, y0 + w]]],
      [2, [[x0, y0], [x0 + w, y0]]],
      [3, [[x0 + w, y0], [x0 + w, y0 + w]]],
    ];
    tris.forEach(([c, edge]) => {
      if (!used.includes(c)) return;
      ctx.fillStyle = HEX[c];
      ctx.beginPath();
      ctx.moveTo(edge[0][0], edge[0][1]);
      ctx.lineTo(edge[1][0], edge[1][1]);
      ctx.lineTo(mid[0], mid[1]);
      ctx.closePath();
      ctx.fill();
    });
  }

  function drawTokens(st) {
    if (!st) return;
    const legal = st.stage === 'move' ? legalMoves(st) : [];
    st.colors.forEach((c) => {
      st.pieces[c].forEach((p, i) => {
        const [x, y] = pieceXY(c, i, p);
        drawPlane(x, y, CELL * 0.3, HEX[c], c === st.turn && legal.includes(i));
      });
    });
  }

  function canAct() {
    return !!state && state.stage !== 'over' && !busy && ownerId(state, state.turn) === me;
  }

  function render() {
    drawBoard(state);
    drawTokens(state);
    const mine = canAct();
    const mustMove = state && state.stage === 'move' && mine;
    $('dice').textContent = face(state ? state.dice : 0);
    $('dice').classList.toggle('rolling', busy);
    $('roll').disabled = !(mine && state.stage === 'roll');
    $('reset').hidden = !(state && state.stage === 'over' && members.length && members[0].id === me);
    $('room-label').textContent = room ? room.name : 'No room';
    $('dot').className = 'dot' + (room ? ' on' : '');
    if (!room) {
      $('turn').textContent = 'Join or create a room from the lobby';
    } else if (members.length < 2) {
      $('turn').textContent = 'Waiting for at least 2 players';
    } else if (!state) {
      $('turn').textContent = 'Starting';
    } else if (state.stage === 'over') {
      $('turn').textContent = NAMES[state.winner] + ' wins the game';
    } else {
      $('turn').textContent = NAMES[state.turn] + (mine ? ' (you) to act' : ' to act');
    }
    $('hint').textContent = mustMove ? 'Click a highlighted plane to move it' : (mine && state && state.stage === 'roll' ? 'Roll the dice' : '');
    $('log').textContent = state ? state.msg : '';
    const seats = $('seats');
    seats.textContent = '';
    if (state) {
      state.colors.forEach((c, seat) => {
        const li = document.createElement('li');
        if (state.turn === c && state.stage !== 'over') li.className = 'active';
        const sw = document.createElement('span');
        sw.className = 'swatch';
        sw.style.background = HEX[c];
        const label = document.createElement('span');
        const who = members[seat] ? members[seat].name + (members[seat].id === me ? ' (you)' : '') : 'open';
        const finished = state.pieces[c].filter((p) => p === HOME).length;
        label.textContent = NAMES[c] + ': ' + who + ', ' + finished + '/4 home';
        li.append(sw, label);
        seats.append(li);
      });
    }
  }

  function commit(st) {
    st.by = state ? state.turn : st.turn;
    st.seq = (state ? state.seq : 0) + 1;
    state = st;
    bus.send({ t: 'sync', state: st });
    render();
  }

  function onRoll() {
    if (!canAct() || state.stage !== 'roll') return;
    busy = true;
    render();
    let ticks = 0;
    const timer = setInterval(() => {
      ticks++;
      $('dice').textContent = face(1 + Math.floor(Math.random() * 6));
      if (ticks < 12) return;
      clearInterval(timer);
      busy = false;
      const st = clone(state);
      st.dice = 1 + Math.floor(Math.random() * 6);
      const legal = legalMoves(st);
      if (legal.length === 0) {
        st.msg = NAMES[st.turn] + ' rolled ' + st.dice + ' and cannot move';
        passTurn(st);
      } else if (legal.length === 1) {
        applyMove(st, legal[0]);
      } else {
        st.stage = 'move';
        st.msg = NAMES[st.turn] + ' rolled ' + st.dice + '. Choose a plane';
      }
      commit(st);
    }, 60);
  }

  function onCanvasClick(e) {
    if (!canAct() || state.stage !== 'move') return;
    const r = canvas.getBoundingClientRect();
    const x = (e.clientX - r.left) * canvas.width / r.width;
    const y = (e.clientY - r.top) * canvas.height / r.height;
    const c = state.turn;
    const hit = legalMoves(state).find((i) => {
      const [px, py] = pieceXY(c, i, state.pieces[c][i]);
      return Math.hypot(px - x, py - y) < CELL * 0.5;
    });
    if (hit === undefined) return;
    const st = clone(state);
    applyMove(st, hit);
    commit(st);
  }

  function newGame() {
    const st = newState(members.length);
    st.seq = (state ? state.seq : 0) + 1;
    st.by = st.turn;
    state = st;
    bus.send({ t: 'sync', state: st });
    render();
  }

  function isAuthorised(fromId, st) {
    if (!members.length || !st || !Array.isArray(st.colors)) return false;
    if (state && st.seq < state.seq) return false;
    if (fromId === members[0].id) return true;
    return fromId === ownerId(st, st.by);
  }

  function bootstrap() {
    if (members.length < 2 || members.length > 4) {
      state = null;
      lastKey = '';
      render();
      return;
    }
    const key = members.map((m) => m.id).join(',');
    if (key !== lastKey) {
      lastKey = key;
      if (members[0].id === me) newGame();
    }
    render();
  }

  $('roll').addEventListener('click', onRoll);
  $('reset').addEventListener('click', () => {
    if (members.length && members[0].id === me) newGame();
  });
  canvas.addEventListener('click', onCanvasClick);

  bus.on('open', () => { $('status').textContent = 'Connected'; $('dot').className = 'dot on'; });
  bus.on('close', () => { $('status').textContent = 'Reconnecting'; $('dot').className = 'dot'; });
  bus.on('room_joined', (m) => {
    room = m.room;
    me = m.you;
    members = room.members;
    $('status').textContent = 'In room';
    bootstrap();
  });
  bus.on('room_updated', (m) => {
    room = m.room;
    members = room.members;
    bootstrap();
  });
  bus.on('room_left', () => {
    room = null;
    members = [];
    state = null;
    lastKey = '';
    render();
  });
  bus.on('error', (m) => { $('hint').textContent = m.message; });
  bus.on('relay', (m) => {
    const d = m.data;
    if (!d || d.t !== 'sync' || !d.state) return;
    if (!isAuthorised(m.from.id, d.state)) return;
    state = d.state;
    render();
  });

  render();
  bus.connect().catch(() => { $('status').textContent = 'Offline'; });
  bus.raw({ type: 'list_rooms' });
})();
