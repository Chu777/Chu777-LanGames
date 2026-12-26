/* 飞行棋：四色棋盘，掷骰子、选择飞机、跳板与撞机规则，状态通过房间同步。每回合限时 30 秒，超时自动移动或跳过，防止对局卡死。 */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const canvas = $('board');
  const ctx = canvas.getContext('2d');
  const CELL = canvas.width / 15;
  const NAMES = ['红方', '黄方', '蓝方', '绿方'];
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
  const TURN_MS = 30000;
  const FONT = '"PingFang SC", "Microsoft YaHei", Inter, sans-serif';
  const ERRORS = {
    'room is full': '房间已满',
    'room not found': '房间不存在',
    'not in a room': '尚未加入房间',
    'target not in room': '目标玩家不在房间内',
    'unknown game': '未知游戏',
    'unknown message type': '未知消息类型',
    'invalid JSON': '消息格式错误',
    'expected a JSON object': '消息格式错误',
  };
  const bus = GameBus.fromLocation('ludo');

  let room = null;
  let me = null;
  let members = [];
  let state = null;
  let busy = false;
  let lastKey = '';
  // 回合计时：clockKey 标识当前回合（序号 + 行动色 + 阶段），clockStart 为本地首次观察到该回合的时间
  let clockKey = '';
  let clockStart = 0;
  let firedKey = '';

  // 颜色混合：t > 0 向白色提亮，t < 0 向黑色压暗
  function mix(hex, t) {
    const n = parseInt(hex.slice(1), 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    const target = t < 0 ? 0 : 255, p = Math.abs(t);
    const m = (v) => Math.round(v + (target - v) * p);
    return 'rgb(' + m(r) + ',' + m(g) + ',' + m(b) + ')';
  }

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
      auto: false,
      msg: NAMES[colors[0]] + '待掷骰子',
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
    st.msg = NAMES[st.turn] + '待掷骰子';
  }

  function applyMove(st, i) {
    const c = st.turn;
    const roll = st.dice;
    const cur = st.pieces[c][i];
    let np = cur === -1 ? 0 : cur + roll;
    let note = '';
    if (np <= 50 && PADS[np] !== undefined) {
      np = PADS[np];
      note += '，踩中跳板';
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
              note += '，撞落了' + NAMES[d] + '的飞机';
            }
          });
        });
      }
    }
    if (done(st, c)) {
      st.stage = 'over';
      st.winner = c;
      st.msg = NAMES[c] + '获胜！';
      return;
    }
    st.stage = 'roll';
    const again = roll === 6 || np === HOME;
    if (again) {
      st.msg = NAMES[c] + '移动了飞机' + note + '，再掷一次';
    } else {
      st.turn = nextColor(st);
      st.msg = NAMES[c] + '移动了飞机' + note + '。轮到' + NAMES[st.turn] + '掷骰子';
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

  // 圆形棋子：投影、径向斜面、高光与白色描边；可走时外发光
  function drawToken(x, y, c, glow) {
    const r = CELL * 0.3;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 3;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = HEX[c];
    ctx.fill();
    ctx.restore();

    const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
    g.addColorStop(0, mix(HEX[c], 0.55));
    g.addColorStop(0.55, HEX[c]);
    g.addColorStop(1, mix(HEX[c], -0.4));
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = g; ctx.fill();

    ctx.beginPath(); ctx.arc(x, y, r - 1, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.7)';
    ctx.lineWidth = 1.5; ctx.stroke();

    ctx.beginPath();
    ctx.ellipse(x - r * 0.35, y - r * 0.42, r * 0.32, r * 0.18, -0.6, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fill();

    if (glow) {
      ctx.save();
      ctx.beginPath(); ctx.arc(x, y, r + 3, 0, Math.PI * 2);
      ctx.strokeStyle = '#e0f2fe';
      ctx.lineWidth = 2;
      ctx.shadowColor = 'rgba(56,189,248,0.9)';
      ctx.shadowBlur = 12;
      ctx.stroke();
      ctx.restore();
    }
  }

  function tile(x, y, fill, alpha) {
    ctx.globalAlpha = alpha === undefined ? 1 : alpha;
    ctx.fillStyle = fill;
    ctx.fillRect(x * CELL + 1, y * CELL + 1, CELL - 2, CELL - 2);
    ctx.globalAlpha = 1;
  }

  // 蓝图风格的棋盘：细网格、跑道式轨道、四色停机区
  function drawBoard(st) {
    ctx.fillStyle = '#070d1a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = 'rgba(56,189,248,0.05)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i <= 15; i++) {
      ctx.moveTo(i * CELL + 0.5, 0); ctx.lineTo(i * CELL + 0.5, canvas.height);
      ctx.moveTo(0, i * CELL + 0.5); ctx.lineTo(canvas.width, i * CELL + 0.5);
    }
    ctx.stroke();

    const used = st ? st.colors : [0, 1, 2, 3];
    QUAD.forEach(([x, y], c) => {
      if (!used.includes(c)) return;
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = HEX[c];
      ctx.fillRect(x * CELL, y * CELL, 6 * CELL, 6 * CELL);
      ctx.globalAlpha = 1;
      const isTurn = st && st.turn === c && st.stage !== 'over';
      ctx.strokeStyle = HEX[c];
      ctx.lineWidth = isTurn ? 3 : 1.5;
      ctx.strokeRect(x * CELL + 2, y * CELL + 2, 6 * CELL - 4, 6 * CELL - 4);
    });

    RING.forEach(([x, y]) => {
      tile(x, y, '#0f1b2d');
      ctx.strokeStyle = 'rgba(148,163,184,0.22)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x * CELL + 1.5, y * CELL + 1.5, CELL - 3, CELL - 3);
    });
    START.forEach((g, c) => {
      const [x, y] = RING[g];
      tile(x, y, HEX[c], 0.8);
    });
    Object.keys(PADS).forEach((r) => {
      used.forEach((c) => {
        const g = (START[c] + Number(r)) % 52;
        const [x, y] = RING[g];
        const cx = (x + 0.5) * CELL;
        const cy = (y + 0.5) * CELL;
        const s = CELL * 0.26;
        ctx.save();
        ctx.shadowColor = HEX[c];
        ctx.shadowBlur = 8;
        ctx.fillStyle = HEX[c];
        ctx.beginPath();
        ctx.moveTo(cx, cy - s);
        ctx.lineTo(cx + s, cy);
        ctx.lineTo(cx, cy + s);
        ctx.lineTo(cx - s, cy);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      });
    });
    used.forEach((c) => {
      for (let k = 0; k < 5; k++) {
        const [x, y] = laneCell(c, k);
        tile(x, y, HEX[c], 0.5);
      }
    });

    const x0 = 6 * CELL;
    const y0 = 6 * CELL;
    const w = 3 * CELL;
    const cg = ctx.createLinearGradient(x0, y0, x0 + w, y0 + w);
    cg.addColorStop(0, '#111c2e');
    cg.addColorStop(1, '#0b1322');
    ctx.fillStyle = cg;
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
    ctx.strokeStyle = 'rgba(224,242,254,0.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x0 + 0.5, y0 + 0.5, w - 1, w - 1);
  }

  function drawTokens(st) {
    if (!st) return;
    const legal = st.stage === 'move' ? legalMoves(st) : [];
    st.colors.forEach((c) => {
      st.pieces[c].forEach((p, i) => {
        const [x, y] = pieceXY(c, i, p);
        drawToken(x, y, c, c === st.turn && legal.includes(i));
      });
    });
  }

  function canAct() {
    return !!state && state.stage !== 'over' && !busy && ownerId(state, state.turn) === me;
  }

  function remainingSecs() {
    if (!state || state.stage === 'over' || members.length < 2 || !clockKey) return null;
    return Math.max(0, Math.ceil((clockStart + TURN_MS - Date.now()) / 1000));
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
    $('room-label').textContent = room ? room.name : '未加入房间';
    $('dot').className = 'dot' + (room ? ' on' : '');
    const secs = remainingSecs();
    const timerText = secs === null ? '' : '（剩余 ' + secs + ' 秒）';
    if (!room) {
      $('turn').textContent = '请先在大厅加入或创建房间';
    } else if (!state && members.length < 2) {
      $('turn').textContent = '等待至少 2 名玩家';
    } else if (!state) {
      $('turn').textContent = '正在开始';
    } else if (state.stage === 'over') {
      $('turn').textContent = NAMES[state.winner] + '赢得本局';
    } else if (members.length < 2) {
      $('turn').textContent = '等待至少 2 名玩家（对局保留，暂停中）';
    } else {
      $('turn').textContent = NAMES[state.turn] + (mine ? '（你）行动中' : '行动中') + timerText;
    }
    $('hint').textContent = mustMove ? '点击高亮的飞机进行移动' : (mine && state && state.stage === 'roll' ? '请掷骰子' : '');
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
        sw.style.color = HEX[c];
        const label = document.createElement('span');
        const who = members[seat] ? members[seat].name + (members[seat].id === me ? '（你）' : '') : '空位';
        const finished = state.pieces[c].filter((p) => p === HOME).length;
        label.textContent = NAMES[c] + '：' + who + '，已到达 ' + finished + '/4';
        li.append(sw, label);
        seats.append(li);
      });
    }
  }

  function commit(st) {
    st.by = state ? state.turn : st.turn;
    st.seq = (state ? state.seq : 0) + 1;
    st.auto = false;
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
        st.msg = NAMES[st.turn] + '掷出 ' + st.dice + ' 点，无法移动';
        passTurn(st);
      } else if (legal.length === 1) {
        applyMove(st, legal[0]);
      } else {
        st.stage = 'move';
        st.msg = NAMES[st.turn] + '掷出 ' + st.dice + ' 点，请选择一架飞机';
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

  // 超时自动操作：掷骰阶段直接跳过回合；移动阶段自动移动第一架可走的飞机。
  // 任一在线成员都可广播该操作，其他端按 auto 规则校验后应用，断线的行动方不会卡住对局。
  function autoAct() {
    const key = clockKey;
    if (!state || state.stage === 'over' || firedKey === key) return;
    firedKey = key;
    const st = clone(state);
    const legal = st.stage === 'move' ? legalMoves(st) : [];
    if (legal.length) {
      st.msg = NAMES[st.turn] + '超时，自动移动飞机';
      applyMove(st, legal[0]);
    } else {
      st.msg = NAMES[st.turn] + '超时，自动跳过';
      passTurn(st);
    }
    st.by = state.turn;
    st.seq = state.seq + 1;
    st.auto = true;
    state = st;
    bus.send({ t: 'sync', state: st });
    render();
  }

  // 回合计时器：每 500ms 检查一次，回合超过 30 秒即触发自动操作。
  function tickClock() {
    if (!state || state.stage === 'over' || members.length < 2) {
      clockKey = '';
      return;
    }
    const key = state.seq + ':' + state.turn + ':' + state.stage;
    if (key !== clockKey) {
      clockKey = key;
      clockStart = Date.now();
      return;
    }
    if (Date.now() - clockStart >= TURN_MS) autoAct();
  }

  function isAuthorised(fromId, st) {
    if (!members.length || !st || !Array.isArray(st.colors)) return false;
    if (!members.some((p) => p.id === fromId)) return false;
    if (st.auto) {
      // 超时操作：必须紧接当前状态，且由当前行动方超时产生
      return !!state && st.seq === state.seq + 1 && st.by === state.turn;
    }
    if (state && st.seq < state.seq) return false;
    if (fromId === members[0].id) return true;
    return fromId === ownerId(st, st.by);
  }

  // 对局进行中成员变化（加入、离开）不重置对局；只有没有对局或对局已结束时才开新局。
  function bootstrap() {
    if (members.length < 2) {
      if (!state || state.stage === 'over') {
        state = null;
        lastKey = '';
      }
      render();
      return;
    }
    if (!state || state.stage === 'over') {
      const key = members.map((m) => m.id).join(',');
      if (key !== lastKey) {
        lastKey = key;
        if (members[0].id === me) newGame();
      }
    }
    render();
  }

  $('roll').addEventListener('click', onRoll);
  $('reset').addEventListener('click', () => {
    if (members.length && members[0].id === me) newGame();
  });
  canvas.addEventListener('click', onCanvasClick);

  bus.on('open', () => { $('status').textContent = '已连接'; $('dot').className = 'dot on'; });
  bus.on('close', () => { $('status').textContent = '重连中'; $('dot').className = 'dot'; });
  bus.on('room_joined', (m) => {
    room = m.room;
    me = m.you;
    members = room.members;
    $('status').textContent = '已在房间中';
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
    clockKey = '';
    render();
  });
  bus.on('error', (m) => { $('hint').textContent = ERRORS[m.message] || '操作失败，请稍后重试'; });
  bus.on('relay', (m) => {
    const d = m.data;
    if (!d || d.t !== 'sync' || !d.state) return;
    if (!isAuthorised(m.from.id, d.state)) return;
    state = d.state;
    render();
  });

  render();
  setInterval(() => { tickClock(); render(); }, 500);
  bus.connect().catch(() => { $('status').textContent = '离线'; });
  bus.raw({ type: 'list_rooms' });
})();
