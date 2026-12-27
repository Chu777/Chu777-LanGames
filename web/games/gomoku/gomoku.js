/* 五子棋：15x15 棋盘。支持认输、求和、悔棋与对局结束后的新对局，所有操作通过房间中继同步。每步限时 30 秒，超时判负；对方断线判己方获胜。新对局时黑白座位互换，黑方仍先手。 */
(function () {
  'use strict';
  const N = 15;
  const PAD = 40;
  const CELL = 44;
  const SIZE = PAD * 2 + CELL * (N - 1);
  const COLS = 'ABCDEFGHJKLMNOP';
  const STARS = [[3, 3], [11, 3], [3, 11], [11, 11], [7, 7]];
  const TURN_MS = 30000;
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
  const $ = (id) => document.getElementById(id);
  const canvas = $('board');
  const ctx = canvas.getContext('2d');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const bus = GameBus.fromLocation('gomoku');

  let board, turn, winner, winLine, moves;
  let mySide = null;
  let myId = null;
  let seatById = {}; // 玩家 ID -> 座位（1 黑 / 2 白），校验中继消息发送者身份用
  let inRoom = false;
  let roomName = '';
  let pending = null; // 'draw' | 'undo' | null: my outstanding request
  let offer = null; // {kind, from}: outstanding draw/undo request from either seat
  let dialogOk = null;
  let dialogCancel = null;
  let toastTimer = 0;
  let playerCount = 0;
  let oppId = null;
  // 计时器：clockSeq 在每次落子、悔棋、重置时递增，deadline 随之重新计算
  let clockSeq = 0;
  let clockTag = -1;
  let deadline = 0;

  const other = (p) => (p === 1 ? 2 : 1);
  const sideName = (p) => (p === 1 ? '黑方' : '白方');

  // 中继消息的座位校验：发送者座位由服务器盖章的 m.from.id 查座位表得出，
  // 不信任消息自带的 p。ctx: {senderSide, turn, winner, movesLength,
  // lastSide, offer, timeoutDue}，offer 为未决请求 {kind:'draw'|'undo', from:座位}。规则：
  // - 落子/认输/求和/悔棋请求只能替自己发（p 必须等于发送者座位），旁观者一律拒绝；
  // - 同意/拒绝只能由被请求方（请求发出者的对方）发出，且必须确有对应的未决请求
  //   （旁观者同样记录未决请求，故能同步结果又不会被伪造的同意骗到）；
  // - 超时只能判当前行棋方、步数一致、且本地计时确已到期（防提前伪造超时）。
  function relayAllowed(kind, d, ctx) {
    if (!ctx.senderSide || !d) return false;
    const offer = ctx.offer || null;
    switch (kind) {
      case 'move':
        return d.p === ctx.senderSide && !ctx.winner && ctx.turn === ctx.senderSide;
      case 'resign':
        return d.p === ctx.senderSide && !ctx.winner;
      case 'timeout':
        return !ctx.winner && d.p === ctx.turn && d.n === ctx.movesLength && !!ctx.timeoutDue;
      case 'draw_offer':
        return d.p === ctx.senderSide && !ctx.winner && !offer;
      case 'draw_accept':
      case 'draw_decline':
        return !ctx.winner && !!offer && offer.kind === 'draw' && ctx.senderSide === other(offer.from);
      case 'undo_request':
        return d.p === ctx.senderSide && !ctx.winner && !offer && ctx.lastSide === ctx.senderSide;
      case 'undo_ok':
      case 'undo_decline':
        return !ctx.winner && !!offer && offer.kind === 'undo' &&
          ctx.senderSide === other(offer.from) && ctx.lastSide === offer.from;
      case 'new_game':
        return !!ctx.winner;
      default:
        return false;
    }
  }
  (typeof window !== 'undefined' ? window : globalThis).GomokuRules = { relayAllowed: relayAllowed };
  const xy = (x, y) => [PAD + x * CELL, PAD + y * CELL];

  function reset() {
    board = Array.from({ length: N }, () => Array(N).fill(0));
    turn = 1; // 黑方先手，无论座位如何互换
    winner = 0;
    winLine = null;
    moves = [];
    pending = null;
    offer = null;
    clockSeq++;
  }

  // Returns the run of 5+ stones through (x, y) for player p, sorted along the line, or null.
  function checkWin(b, x, y, p) {
    const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
    for (const [dx, dy] of dirs) {
      const line = [[x, y]];
      for (const s of [1, -1]) {
        let nx = x + dx * s, ny = y + dy * s;
        while (nx >= 0 && nx < N && ny >= 0 && ny < N && b[ny][nx] === p) {
          line.push([nx, ny]);
          nx += dx * s;
          ny += dy * s;
        }
      }
      if (line.length >= 5) return line.sort((a, c) => a[0] - c[0] || a[1] - c[1]);
    }
    return null;
  }

  function place(x, y, p) {
    if (winner || board[y][x] !== 0 || p !== turn) return false;
    board[y][x] = p;
    moves.push([x, y, p]);
    const line = checkWin(board, x, y, p);
    if (line) {
      winner = p;
      winLine = line;
    } else if (moves.length === N * N) {
      winner = -1;
    }
    turn = other(p);
    clockSeq++;
    return true;
  }

  // Takes back the most recent move and hands the turn back to its owner.
  function undoLast() {
    const m = moves.pop();
    if (!m) return;
    board[m[1]][m[0]] = 0;
    turn = m[2];
    winner = 0;
    winLine = null;
    clockSeq++;
  }

  function lastMove() {
    return moves.length ? moves[moves.length - 1] : null;
  }

  function send(kind, extra) {
    bus.send(Object.assign({ kind: kind }, extra || {}));
  }

  function toast(text) {
    const t = $('toast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2400);
  }

  function closeDialog() {
    $('dialog').hidden = true;
    dialogOk = null;
    dialogCancel = null;
  }

  function ask(title, text, okText, cancelText, onOk, onCancel) {
    $('dialog-title').textContent = title;
    $('dialog-text').textContent = text;
    $('dialog-ok').textContent = okText;
    $('dialog-cancel').textContent = cancelText;
    dialogOk = () => { closeDialog(); if (onOk) onOk(); };
    dialogCancel = () => { closeDialog(); if (onCancel) onCancel(); };
    $('dialog').hidden = false;
  }

  // 座位在对局中保持不变：已入座的玩家即使房间成员顺序变化也不会换边。
  // seatById 记录前两名成员的座位（离房者移除、新入座者补空位），
  // 供中继校验把发送者 ID 映射回座位；旁观者不在表中。
  function applySeat(room) {
    const ids = room.members.map((p) => p.id);
    Object.keys(seatById).forEach((id) => { if (ids.indexOf(id) < 0) delete seatById[id]; });
    room.members.slice(0, 2).forEach((p) => {
      if (seatById[p.id]) return;
      const taken = Object.keys(seatById).map((id) => seatById[id]);
      seatById[p.id] = taken.indexOf(1) < 0 ? 1 : 2;
    });
    mySide = seatById[myId] || null;
  }

  // 新对局黑白互换：座位表与本地座位同步翻转（旁观者只翻座位表）。
  function swapSeats() {
    Object.keys(seatById).forEach((id) => { seatById[id] = other(seatById[id]); });
    if (mySide) mySide = other(mySide);
  }

  // 只要对局进行中（有落子且未结束），对手离开即判己方获胜。
  function trackOpponent(room) {
    playerCount = room.members.length;
    if (!mySide) return;
    const others = room.members.filter((p) => p.id !== myId);
    if (oppId && !others.some((p) => p.id === oppId)) {
      oppId = null;
      if (!winner && moves.length > 0) {
        winner = mySide;
        winLine = null;
        pending = null;
        clockSeq++;
        toast('对方已断线，你获胜');
      }
      return;
    }
    if (!oppId && others.length) oppId = others[0].id;
  }

  // 每步计时：对局进行中且双方都在房间时，为当前行动方开始 30 秒倒计时。
  function touchClock() {
    if (winner || playerCount < 2) {
      deadline = 0;
      clockTag = -1;
      return;
    }
    if (clockTag !== clockSeq) {
      clockTag = clockSeq;
      deadline = Date.now() + TURN_MS;
    }
  }

  function applyTimeout(p, n) {
    if (winner || p !== turn || n !== moves.length) return;
    winner = other(p);
    winLine = null;
    pending = null;
    clockSeq++;
    toast(sideName(p) + '超时，判负');
    render();
  }

  // 任一客户端检测到超时即广播；各端按同一步数校验后判负，避免断线方卡住对局。
  function checkClock() {
    if (!inRoom || winner || !deadline || Date.now() < deadline) return;
    const p = turn;
    const n = moves.length;
    send('timeout', { p: p, n: n });
    applyTimeout(p, n);
  }

  // 棋盘：暖木纹底色 + 暗角，突出中心区域；网格线细而清晰。
  function drawBoard() {
    const g = ctx.createLinearGradient(0, 0, SIZE, SIZE);
    g.addColorStop(0, '#e6b97a');
    g.addColorStop(0.5, '#d4a061');
    g.addColorStop(1, '#b97f42');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, SIZE, SIZE);

    const vignette = ctx.createRadialGradient(SIZE / 2, SIZE / 2, SIZE * 0.25, SIZE / 2, SIZE / 2, SIZE * 0.75);
    vignette.addColorStop(0, 'rgba(0,0,0,0)');
    vignette.addColorStop(1, 'rgba(40,20,5,0.28)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, SIZE, SIZE);

    ctx.strokeStyle = 'rgba(74,47,20,0.85)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < N; i++) {
      const [x0] = xy(i, 0);
      const [, y1] = xy(0, i);
      ctx.moveTo(x0, PAD);
      ctx.lineTo(x0, PAD + (N - 1) * CELL);
      ctx.moveTo(PAD, y1);
      ctx.lineTo(PAD + (N - 1) * CELL, y1);
    }
    ctx.stroke();

    ctx.fillStyle = 'rgba(74,47,20,0.8)';
    ctx.font = '13px Inter, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < N; i++) {
      const [cx] = xy(i, 0);
      const [, cy] = xy(0, i);
      ctx.fillText(COLS[i], cx, PAD / 2);
      ctx.fillText(COLS[i], cx, SIZE - PAD / 2);
      ctx.fillText(String(N - i), PAD / 2, cy);
      ctx.fillText(String(N - i), SIZE - PAD / 2, cy);
    }

    STARS.forEach(([x, y]) => {
      const [cx, cy] = xy(x, y);
      ctx.beginPath();
      ctx.arc(cx, cy, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#4a2f14';
      ctx.fill();
    });
  }

  // 立体棋子：投影 + 径向渐变 + 高光
  function drawStone(x, y, p) {
    const [cx, cy] = xy(x, y);
    const r = CELL * 0.44;
    ctx.save();
    ctx.shadowColor = 'rgba(40,20,0,0.5)';
    ctx.shadowBlur = 7;
    ctx.shadowOffsetX = 2;
    ctx.shadowOffsetY = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = p === 1 ? '#111' : '#f5f5f5';
    ctx.fill();
    ctx.restore();

    const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.35, r * 0.1, cx, cy, r);
    if (p === 1) {
      g.addColorStop(0, '#5b5b5b');
      g.addColorStop(0.6, '#1c1c1c');
      g.addColorStop(1, '#000');
    } else {
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.7, '#e4e4e4');
      g.addColorStop(1, '#b8b8b8');
    }
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();

    ctx.beginPath();
    ctx.ellipse(cx - r * 0.35, cy - r * 0.4, r * 0.32, r * 0.2, -0.5, 0, Math.PI * 2);
    ctx.fillStyle = p === 1 ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.9)';
    ctx.fill();
  }

  function updatePanel() {
    $('room-label').textContent = roomName || '未加入房间';
    $('dot').classList.toggle('on', inRoom);
    $('side').textContent = !inRoom ? '' : mySide === 1 ? '你执黑（先手）' : mySide === 2 ? '你执白（后手）' : '观战中';
    let turnText;
    if (winner === -1) turnText = '对局结束：和棋';
    else if (winner) turnText = '对局结束：' + sideName(winner) + '获胜';
    else turnText = sideName(turn) + '落子' + (mySide ? (mySide === turn ? '（轮到你）' : '（等待对方）') : '');
    if (!winner && deadline) {
      const secs = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      turnText += '，剩余 ' + secs + ' 秒';
    }
    $('turn').textContent = turnText;
    $('wait').textContent = pending === 'draw' ? '已发出求和，等待对方回应' : pending === 'undo' ? '已请求悔棋，等待对方同意' : '';
    const playing = mySide !== null && !winner;
    const last = lastMove();
    $('resign').disabled = !playing;
    $('draw').disabled = !playing || !!pending;
    $('undo').disabled = !playing || !!pending || !last || last[2] !== mySide;
    $('new-game').disabled = mySide === null || !winner;
  }

  function render() {
    touchClock();
    drawBoard();
    moves.forEach(([x, y, p]) => drawStone(x, y, p));
    const last = lastMove();
    if (last && !winner) {
      // 最近一步：红色目标环，便于一眼看出刚落的子
      const [cx, cy] = xy(last[0], last[1]);
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, CELL * 0.22, 0, Math.PI * 2);
      ctx.strokeStyle = '#f43f5e';
      ctx.lineWidth = 2.5;
      ctx.shadowColor = 'rgba(244,63,94,0.7)';
      ctx.shadowBlur = 6;
      ctx.stroke();
      ctx.restore();
    }
    if (winLine) {
      const a = xy(winLine[0][0], winLine[0][1]);
      const b = xy(winLine[winLine.length - 1][0], winLine[winLine.length - 1][1]);
      ctx.save();
      ctx.strokeStyle = 'rgba(245,158,11,0.9)';
      ctx.shadowColor = 'rgba(245,158,11,0.7)';
      ctx.shadowBlur = 10;
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
      ctx.restore();
    }
    updatePanel();
  }

  canvas.addEventListener('click', (ev) => {
    if (!mySide || winner) return;
    if (turn !== mySide) {
      toast('还没轮到你落子');
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const x = Math.round(((ev.clientX - rect.left) * (SIZE / rect.width) - PAD) / CELL);
    const y = Math.round(((ev.clientY - rect.top) * (SIZE / rect.height) - PAD) / CELL);
    if (x < 0 || y < 0 || x >= N || y >= N) return;
    if (place(x, y, mySide)) {
      if (offer && offer.from !== mySide) send(offer.kind === 'draw' ? 'draw_decline' : 'undo_decline');
      offer = null;
      pending = null;
      send('move', { x: x, y: y, p: mySide });
      render();
    }
  });

  $('resign').addEventListener('click', () => {
    if (!mySide || winner) return;
    ask('认输', '确定认输吗？认输后对方获胜。', '确定认输', '继续对局', () => {
      winner = other(mySide);
      pending = null;
      clockSeq++;
      send('resign', { p: mySide });
      render();
    });
  });

  $('draw').addEventListener('click', () => {
    if (!mySide || winner || pending || offer) return;
    pending = 'draw';
    offer = { kind: 'draw', from: mySide };
    send('draw_offer', { p: mySide });
    toast('已向对方发出求和');
    render();
  });

  $('undo').addEventListener('click', () => {
    const last = lastMove();
    if (!mySide || winner || pending || offer || !last || last[2] !== mySide) return;
    pending = 'undo';
    offer = { kind: 'undo', from: mySide };
    send('undo_request', { p: mySide });
    toast('已请求悔棋');
    render();
  });

  // 新对局：黑白座位互换（原黑方变白方，原白方变黑方），黑方仍先手。
  // 本地翻转座位后发送 new_game，对方收到后同步翻转，保证两端座位互补。
  $('new-game').addEventListener('click', () => {
    if (!mySide || !winner) return;
    swapSeats();
    reset();
    send('new_game');
    render();
  });

  $('dialog-ok').addEventListener('click', () => { if (dialogOk) dialogOk(); });
  $('dialog-cancel').addEventListener('click', () => { if (dialogCancel) dialogCancel(); });

  bus.on('open', () => { $('status').textContent = '已连接'; });
  bus.on('close', () => { $('status').textContent = '重连中'; });
  bus.on('room_joined', (m) => {
    myId = m.you;
    roomName = m.room.name;
    inRoom = true;
    applySeat(m.room);
    trackOpponent(m.room);
    $('status').textContent = '已加入房间';
    render();
  });
  bus.on('room_updated', (m) => {
    roomName = m.room.name;
    applySeat(m.room);
    trackOpponent(m.room);
    render();
  });
  bus.on('player_left', () => {
    toast('对方已离开房间');
  });
  bus.on('room_left', () => {
    inRoom = false;
    mySide = null;
    seatById = {};
    oppId = null;
    playerCount = 0;
    roomName = '';
    closeDialog();
    reset();
    render();
  });
  bus.on('error', (m) => { toast(ERRORS[m.message] || '操作失败，请稍后重试'); });
  bus.on('relay', (m) => {
    const d = m.data || {};
    // 先按服务器盖章的发送者 ID 查座位并校验，伪造他人座位的消息直接丢弃。
    const senderSide = seatById[m.from && m.from.id] || null;
    const last = lastMove();
    if (!relayAllowed(d.kind, d, {
      senderSide: senderSide,
      mySide: mySide,
      turn: turn,
      winner: winner,
      movesLength: moves.length,
      lastSide: last ? last[2] : null,
      offer: offer,
      // 本地计时到期（容忍 2 秒两端时钟差）才接受对方的超时广播
      timeoutDue: !!deadline && Date.now() >= deadline - 2000,
    })) return;
    switch (d.kind) {
      case 'move':
        offer = null;
        pending = null;
        closeDialog();
        place(d.x, d.y, d.p);
        break;
      case 'resign':
        if (!winner) winner = other(d.p);
        pending = null;
        offer = null;
        clockSeq++;
        break;
      case 'timeout':
        applyTimeout(d.p, d.n);
        break;
      case 'draw_offer':
        offer = { kind: 'draw', from: senderSide };
        if (mySide && senderSide === other(mySide)) {
          ask('求和', '对方提出求和，是否同意和棋？', '同意和棋', '拒绝', () => {
            winner = -1;
            offer = null;
            send('draw_accept');
            render();
          }, () => {
            offer = null;
            send('draw_decline');
            render();
          });
        }
        break;
      case 'draw_accept':
        winner = -1;
        pending = null;
        offer = null;
        toast('对方同意和棋');
        break;
      case 'draw_decline':
        pending = null;
        offer = null;
        toast('对方拒绝求和');
        break;
      case 'undo_request':
        offer = { kind: 'undo', from: senderSide };
        if (mySide && senderSide === other(mySide)) {
          ask('悔棋', '对方请求悔棋，撤回其上一步落子，是否同意？', '同意悔棋', '拒绝', () => {
            undoLast();
            offer = null;
            send('undo_ok');
            render();
          }, () => {
            offer = null;
            send('undo_decline');
            render();
          });
        }
        break;
      case 'undo_ok':
        pending = null;
        offer = null;
        undoLast();
        toast('对方同意悔棋');
        break;
      case 'undo_decline':
        pending = null;
        offer = null;
        toast('对方拒绝悔棋');
        break;
      case 'new_game':
        // 只有本地对局已结束时才接受对方的新开局请求，避免对局进行中被误重置。
        // 对方已在本地翻转过座位，这里同步翻转本端座位，保持两端互补。
        if (!winner) break;
        swapSeats();
        closeDialog();
        reset();
        break;
      default:
        return;
    }
    render();
  });

  reset();
  render();
  setInterval(() => { checkClock(); render(); }, 500);
  bus.connect().catch(() => { $('status').textContent = '离线'; });
})();
