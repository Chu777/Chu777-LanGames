/* Poetry Match UI: target excerpt bar (DOM), board / side piles / tray canvases, input, Race and Endless modes, LAN sync over GameBus. Logic lives in poetry_engine.js. */
(function () {
  'use strict';
  const E = window.PoetryEngine;
  const $ = (id) => document.getElementById(id);
  const boardCanvas = $('board');
  const pileCanvas = $('piles');
  const trayCanvas = $('tray');
  const bcx = boardCanvas.getContext('2d');
  const pcx = pileCanvas.getContext('2d');
  const tcx = trayCanvas.getContext('2d');
  const bus = GameBus.fromLocation('poetry_match');

  const STATUS_TEXT = {
    READY: '点击任意可见牌开始', PLAYING: '进行中', WON: '已完成', LOCKED: '卡住了：可撤销、移出或洗牌', FAILED: '对手已先完成',
  };
  const REASON_TEXT = {
    blocked: '该牌被上层牌遮挡', buried: '牌库中需先取出上层的牌', tray_full: '暂存区已满，请撤销、移出或洗牌', gone: '该牌已被收走', not_playing: '本局已结束',
  };
  const MODE_LABEL = { race: '经典竞速（一局一题）', endless: '无尽模式' };
  const WAVE_PAUSE_MS = 1400;
  const CASCADE_LAYERS = 3;
  const CASCADE_DX = 3;
  const CASCADE_DY = 3;
  const COLOR_DIM = '#27272a';
  const COLOR_LIT = '#f59e0b';

  let game = null;
  let round = null;
  let mode = 'endless';
  let manualOverride = false;
  let currentStart = null;
  let inRoom = false;
  let hostId = null;
  let members = [];
  let finishedBy = null;
  let advanceTimer = 0;
  let hoverId = -1;
  const rivals = {};
  const view = {
    s: 1, ox: 0, oy: 0,
    boardW: 0, boardH: 0, pileW: 0, pileH: 0, trayW: 0, trayH: 0,
    slotW: 40, slotH: 46, trayX0: 0, trayY: 0, trayTotal: 0, pileY: 0,
    pileLeftX: 0, pileRightX: 0,
  };
  let lastPushPct = -1;
  let lastPushAt = 0;
  let toastTimer = 0;
  let audio = null;
  let barKey = '';

  const now = () => performance.now();
  const myName = () => bus.name || '我';
  const isHost = () => !inRoom || bus.playerId === hostId;

  function autoMode() {
    return members.length > 1 ? 'race' : 'endless';
  }

  function setText(id, text) {
    const el = $(id);
    if (el) el.textContent = text;
  }

  function toast(msg) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 1500);
  }

  function beep(freq, dur) {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.type = 'triangle';
      o.frequency.value = freq;
      g.gain.value = 0.04;
      o.connect(g);
      g.connect(audio.destination);
      o.start();
      g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + dur);
      o.stop(audio.currentTime + dur);
    } catch (e) { /* audio optional */ }
  }

  function fmt(ms) {
    const t = Math.max(0, Math.floor(ms / 1000));
    return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
  }

  function rr(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  function setFont(c, px) {
    c.font = Math.round(px) + 'px "Kaiti","STKaiti","KaiTi","Noto Serif SC","Songti SC",serif';
  }

  function sizeCanvas(canvas, c) {
    const r = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(r.width * dpr));
    canvas.height = Math.max(1, Math.round(r.height * dpr));
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { w: r.width, h: r.height };
  }

  function layout() {
    const b = sizeCanvas(boardCanvas, bcx);
    const p = sizeCanvas(pileCanvas, pcx);
    const t = sizeCanvas(trayCanvas, tcx);
    view.boardW = b.w;
    view.boardH = b.h;
    view.pileW = p.w;
    view.pileH = p.h;
    view.trayW = t.w;
    view.trayH = t.h;

    view.s = Math.max(0.3, Math.min((b.w - 12) / E.BOARD_W, (b.h - 8) / E.BOARD_H, 1.5));
    view.ox = (b.w - E.BOARD_W * view.s) / 2;
    view.oy = (b.h - E.BOARD_H * view.s) / 2;

    const cap = E.TRAY_CAP;
    const slotH = Math.min(t.h - 12, 54);
    view.slotH = Math.max(24, slotH);
    view.slotW = Math.max(20, Math.min(40, Math.floor((t.w - 24) / (cap + 1.4))));
    view.trayTotal = cap * (view.slotW + 6) - 6;
    view.trayX0 = t.w / 2 - view.trayTotal / 2;
    view.trayY = (t.h - view.slotH) / 2;

    view.pileY = Math.max(6, (p.h - view.slotH) / 2 + 2);
    view.pileLeftX = view.trayX0 - view.slotW - 14;
    view.pileRightX = view.trayX0 + view.trayTotal + 14;
    renderTargetBar(true);
  }

  function renderTargetBar(force) {
    const bar = $('target-bar');
    if (!bar) return;
    if (!game) {
      if (force || barKey !== '') { bar.textContent = ''; barKey = ''; }
      return;
    }
    const key = game.mode + ':' + game.seed + ':' + game.filled.map((f) => (f ? 1 : 0)).join('');
    if (!force && key === barKey) return;
    barKey = key;
    bar.textContent = '';
    let idx = 0;
    round.sentences.forEach((sent, si) => {
      for (const ch of sent) {
        const span = document.createElement('span');
        span.className = 'ch' + (game.filled[idx] ? ' on' : '');
        span.textContent = ch;
        bar.append(span);
        idx++;
      }
      if (si < round.sentences.length - 1) {
        const sep = document.createElement('span');
        sep.className = 'sep';
        bar.append(sep);
      }
    });
  }

  function setupGame(g) {
    clearTimeout(advanceTimer);
    advanceTimer = 0;
    game = g;
    round = g.round;
    mode = g.mode;
    finishedBy = null;
    hoverId = -1;
    lastPushPct = -1;
    Object.keys(rivals).forEach((k) => { delete rivals[k]; });
    const p = round.poem;
    const wave = g.mode === E.MODES.ENDLESS ? '  ·  第 ' + g.wave + ' 波' : '';
    setText('poem-title', '《' + p.title + '》 ' + p.author + ' · ' + p.dynasty
      + (round.excerpt ? '（节选）' : '（全文）') + wave);
    barKey = '';
    renderTargetBar(true);
    renderRivals();
  }

  function refreshSelect() {
    const sel = $('mode');
    if (sel) sel.value = manualOverride ? mode : 'auto';
  }

  function applyStart(seed, m) {
    const want = m === 'endless' ? 'endless' : 'race';
    setupGame(E.createGame({ mode: want, seed: seed, baseSeed: seed, wave: 1 }));
    refreshSelect();
  }

  function resolveSelectedMode() {
    const sel = $('mode');
    const v = sel ? sel.value : 'auto';
    manualOverride = v !== 'auto';
    return v === 'auto' ? autoMode() : v;
  }

  function startNew() {
    if (inRoom && !isHost()) { toast('只有房主可以开始新局'); return; }
    const seed = ((Math.floor(Math.random() * 0x7fffffff) ^ Date.now()) >>> 0);
    const m = resolveSelectedMode();
    currentStart = { type: 'start', seed: seed, mode: m };
    applyStart(seed, m);
    if (inRoom) bus.send(currentStart);
    toast(m === 'endless' ? '无尽模式开始，第 1 波' : '经典竞速开始，诗句已随机抽取');
  }

  function autoSwitch() {
    refreshSelect();
    const want = autoMode();
    if (manualOverride || want === mode) return false;
    if (game && game.state === 'PLAYING') {
      toast('人数已变化，' + MODE_LABEL[want] + '将从下一局开始');
      return false;
    }
    if (inRoom && !isHost()) {
      toast('人数已变化，等待房主开始' + MODE_LABEL[want]);
      return false;
    }
    toast('人数已变化，自动切换为' + MODE_LABEL[want]);
    startNew();
    return true;
  }

  function advanceWave() {
    advanceTimer = 0;
    if (!game || game.mode !== E.MODES.ENDLESS || game.state !== 'WON') return;
    const carry = game.elapsed(now());
    setupGame(E.createGame({
      mode: E.MODES.ENDLESS,
      baseSeed: game.baseSeed,
      wave: game.wave + 1,
      score: game.score,
      combo: game.combo,
      bestCombo: game.bestCombo,
      carry: carry,
    }));
    toast('第 ' + game.wave + ' 波开始');
  }

  function pushProgress(force) {
    if (!inRoom || !game) return;
    const pct = game.percent();
    const t = now();
    if (!force && pct === lastPushPct && t - lastPushAt < 1000) return;
    lastPushPct = pct;
    lastPushAt = t;
    bus.send({
      type: 'progress_update',
      mode: game.mode,
      matched: game.matched,
      total: game.total,
      percent: pct,
      elapsed_ms: Math.round(game.elapsed(t)),
      status: game.state,
      wave: game.wave,
      score: game.score,
    });
  }

  function afterAction() {
    renderTargetBar(false);
    if (game.mode === E.MODES.ENDLESS) {
      if (game.state === 'WON' && !advanceTimer) {
        beep(988, 0.3);
        setTimeout(() => beep(1318, 0.4), 120);
        toast('第 ' + game.wave + ' 波完成！+' + game.waveBonus);
        advanceTimer = setTimeout(advanceWave, WAVE_PAUSE_MS);
      }
      pushProgress(true);
      return;
    }
    if (game.state === 'WON' && !finishedBy) {
      finishedBy = myName();
      if (inRoom) bus.send({ type: 'match_victory', winner: myName() });
      beep(988, 0.3);
      setTimeout(() => beep(1318, 0.4), 120);
    }
    pushProgress(true);
  }

  function drawTile(c, x, y, w, h, ch, blocked, hover) {
    const r = Math.min(w, h) * 0.16;
    const face = h * 0.86;
    setFont(c, face * 0.62);
    c.textAlign = 'center';
    c.textBaseline = 'middle';

    if (blocked) {
      c.save();
      c.shadowColor = 'transparent';
      c.shadowBlur = 0;
      c.shadowOffsetX = 0;
      c.shadowOffsetY = 0;
      c.fillStyle = COLOR_DIM;
      rr(c, x, y, w, h, r);
      c.fill();
      c.fillStyle = 'rgba(82,82,91,0.45)';
      c.fillText(ch, x + w / 2, y + face / 2 + 1);
      c.fillStyle = 'rgba(0,0,0,0.45)';
      rr(c, x, y, w, h, r);
      c.fill();
      c.restore();
      return;
    }

    const bevel = Math.max(3, Math.min(4, w * 0.08));
    c.save();
    c.shadowColor = 'rgba(0,0,0,0.55)';
    c.shadowBlur = 8;
    c.shadowOffsetX = 2;
    c.shadowOffsetY = 4;
    c.fillStyle = '#d6d3d1';
    rr(c, x, y, w, h, r);
    c.fill();
    c.restore();
    c.fillStyle = '#fbfaf6';
    rr(c, x, y, w - bevel, h - bevel, r);
    c.fill();
    c.fillStyle = '#0f172a';
    c.fillText(ch, x + (w - bevel) / 2, y + (h - bevel) * 0.43 + 1);
    if (hover) {
      c.save();
      c.shadowColor = 'transparent';
      c.strokeStyle = '#38bdf8';
      c.lineWidth = 2;
      rr(c, x - 1, y - 1, w + 2, h + 2, r + 1);
      c.stroke();
      c.restore();
    }
  }

  function drawBoard() {
    const c = bcx;
    c.clearRect(0, 0, view.boardW, view.boardH);
    if (!game) return;
    const list = game.tiles.filter((t) => t.loc === 'board').sort((a, b) => a.layer - b.layer);
    for (const t of list) {
      const blocked = E.isBlocked(t, game.tiles);
      drawTile(
        c,
        view.ox + t.px * view.s, view.oy + t.py * view.s,
        E.TILE_W * view.s, E.TILE_H * view.s,
        t.char, blocked, !blocked && hoverId === t.id
      );
    }
  }

  function drawPile(side) {
    const c = pcx;
    const x = side === 'left' ? view.pileLeftX : view.pileRightX;
    const y = view.pileY;
    const list = game.tiles.filter((t) => t.loc === side).sort((a, b) => a.stack - b.stack);
    const n = list.length;
    const w = view.slotW;
    const h = view.slotH;

    c.strokeStyle = '#2c4a3c';
    c.lineWidth = 1.5;
    rr(c, x, y, w, h, 6);
    c.stroke();

    const layers = Math.min(CASCADE_LAYERS, Math.max(0, n - 1));
    for (let k = layers; k >= 1; k--) {
      const ox = x + k * CASCADE_DX;
      const oy = y + k * CASCADE_DY;
      c.save();
      c.fillStyle = 'rgba(12,18,15,' + (0.35 + 0.1 * (CASCADE_LAYERS - k)) + ')';
      rr(c, ox, oy, w, h, 6);
      c.fill();
      c.restore();
    }

    if (n > 0) {
      const top = list[n - 1];
      drawTile(c, x, y, w, h, top.char, false, hoverId === top.id);

      setFont(c, 11);
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      const label = 'x' + n;
      const bw = Math.max(26, c.measureText(label).width + 10);
      const bx = x + w - bw / 2 + 4;
      const by = y - 2;
      c.fillStyle = '#0f172a';
      rr(c, bx - bw / 2, by - 8, bw, 16, 8);
      c.fill();
      c.strokeStyle = COLOR_LIT;
      c.lineWidth = 1;
      rr(c, bx - bw / 2, by - 8, bw, 16, 8);
      c.stroke();
      c.fillStyle = COLOR_LIT;
      c.fillText(label, bx, by);
    }
    c.lineWidth = 1;
  }

  function drawPiles() {
    pcx.clearRect(0, 0, view.pileW, view.pileH);
    if (!game) return;
    drawPile('left');
    drawPile('right');
  }

  function drawTray() {
    const c = tcx;
    c.clearRect(0, 0, view.trayW, view.trayH);
    if (!game) return;
    setFont(c, 12);
    c.fillStyle = '#8aa597';
    c.textAlign = 'center';
    c.textBaseline = 'top';
    c.fillText('暂存区 ' + game.tray.length + ' / ' + E.TRAY_CAP, view.trayW / 2, 2);
    for (let i = 0; i < E.TRAY_CAP; i++) {
      const x = view.trayX0 + i * (view.slotW + 6);
      const y = view.trayY;
      c.strokeStyle = '#2c4a3c';
      c.lineWidth = 1.5;
      rr(c, x, y, view.slotW, view.slotH, 6);
      c.stroke();
      if (i < game.tray.length) {
        drawTile(c, x + 2, y + 2, view.slotW - 4, view.slotH - 4, game.tiles[game.tray[i]].char, false, false);
      }
    }
    c.lineWidth = 1;
  }

  function drawOverlay() {
    let text = '';
    if (game.state === 'WON') {
      text = game.mode === E.MODES.ENDLESS
        ? '第 ' + game.wave + ' 波完成 +' + game.waveBonus
        : '完成！用时 ' + fmt(game.final);
    } else if (game.state === 'LOCKED') {
      text = game.mode === E.MODES.ENDLESS
        ? '游戏结束 · 得分 ' + game.score + '（可撤销、移出或洗牌继续）'
        : '卡住了：撤销、移出或洗牌继续';
    } else if (game.state === 'FAILED') {
      text = '对手已先完成诗句';
    }
    if (!text) return;
    bcx.fillStyle = 'rgba(8,12,10,0.7)';
    bcx.fillRect(0, view.boardH / 2 - 26, view.boardW, 52);
    bcx.fillStyle = '#e8c879';
    setFont(bcx, 20);
    bcx.textAlign = 'center';
    bcx.textBaseline = 'middle';
    bcx.fillText(text, view.boardW / 2, view.boardH / 2);
  }

  function draw() {
    if (!game) {
      bcx.clearRect(0, 0, view.boardW, view.boardH);
      bcx.fillStyle = '#8aa597';
      setFont(bcx, 16);
      bcx.textAlign = 'center';
      bcx.textBaseline = 'middle';
      bcx.fillText('点击“新局”开始（诗句由房间种子自动抽取，房间内所有人同局）', view.boardW / 2, view.boardH / 2);
      pcx.clearRect(0, 0, view.pileW, view.pileH);
      tcx.clearRect(0, 0, view.trayW, view.trayH);
      return;
    }
    drawBoard();
    drawPiles();
    drawTray();
    drawOverlay();
  }

  function hitBoard(x, y) {
    const bx = (x - view.ox) / view.s;
    const by = (y - view.oy) / view.s;
    const sorted = game.tiles.filter((t) => t.loc === 'board').sort((a, b) => b.layer - a.layer);
    for (const t of sorted) {
      if (bx >= t.px && bx <= t.px + E.TILE_W && by >= t.py && by <= t.py + E.TILE_H) return t.id;
    }
    return -1;
  }

  function hitPile(x, y) {
    if (y < view.pileY - 10 || y > view.pileY + view.slotH + 12) return -1;
    for (const side of ['left', 'right']) {
      const top = E.topOfSide(game.tiles, side);
      if (!top) continue;
      const px = side === 'left' ? view.pileLeftX : view.pileRightX;
      if (x >= px && x <= px + view.slotW + CASCADE_LAYERS * CASCADE_DX) return top.id;
    }
    return -1;
  }

  function localPoint(canvas, e) {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function pickAt(canvas, e) {
    if (!game) return -1;
    const p = localPoint(canvas, e);
    if (canvas === boardCanvas) return hitBoard(p.x, p.y);
    if (canvas === pileCanvas) return hitPile(p.x, p.y);
    return -1;
  }

  function renderRivals() {
    const box = $('rivals');
    if (!box) return;
    box.textContent = '';
    Object.keys(rivals).forEach((id) => {
      const r = rivals[id];
      const row = document.createElement('div');
      row.className = 'rival';
      const name = document.createElement('span');
      name.className = 'rname';
      name.textContent = r.name;
      const bar = document.createElement('div');
      bar.className = 'rbar';
      const fill = document.createElement('i');
      fill.style.width = Math.min(100, r.percent) + '%';
      bar.append(fill);
      const pct = document.createElement('span');
      pct.className = 'rpct';
      const prefix = r.mode === E.MODES.ENDLESS ? '第' + r.wave + '波 · ' + r.score + '分 · ' : '';
      pct.textContent = prefix + r.percent + '% · ' + fmt(r.elapsed_ms);
      row.append(name, bar, pct);
      box.append(row);
    });
  }

  function updateHud() {
    if (!game) return;
    setText('stat-time', fmt(game.elapsed(now())));
    setText('stat-moves', String(game.moves));
    setText('stat-pct', game.percent() + '%');
    setText('stat-wave', game.mode === E.MODES.ENDLESS ? String(game.wave) : '-');
    setText('stat-score', game.mode === E.MODES.ENDLESS ? String(game.score) : '-');
    setText('stat-combo', String(game.combo));
    let status = STATUS_TEXT[game.state] || game.state;
    if (game.mode === E.MODES.ENDLESS) {
      if (game.state === 'LOCKED') status = '游戏结束';
      else if (game.state === 'WON') status = '本波完成';
    } else if (finishedBy && game.state !== 'WON') {
      status = finishedBy + ' 先完成';
    }
    setText('stat-status', status);
    const fill = $('progress-fill');
    if (fill) fill.style.width = game.percent() + '%';
    const undo = $('btn-undo');
    if (undo) undo.disabled = !game.history.length || game.state === 'WON';
    const moveout = $('btn-moveout');
    if (moveout) moveout.disabled = !game.tray.length || game.state === 'WON';
    const shuffle = $('btn-shuffle');
    if (shuffle) shuffle.disabled = game.state === 'WON';
    const newBtn = $('btn-new');
    if (newBtn) newBtn.disabled = inRoom && !isHost();
    const modeSel = $('mode');
    if (modeSel) modeSel.disabled = inRoom && !isHost();
    const how = manualOverride ? '手动' : '自动';
    const roomText = inRoom ? members.length + ' 人' : '单人练习';
    setText('room-info', roomText + ' · ' + how + '：' + MODE_LABEL[game.mode]
      + (inRoom && !isHost() ? ' · 等待房主开局' : ''));
  }

  function handleRelay(from, d) {
    if (!d || typeof d !== 'object') return;
    if (d.type === 'start') {
      const seed = Number(d.seed) >>> 0;
      const m = d.mode === 'endless' ? 'endless' : 'race';
      if (game && seed === game.baseSeed && m === mode) return;
      currentStart = { type: 'start', seed: seed, mode: m };
      applyStart(seed, m);
      toast('房主已开局，' + MODE_LABEL[m]);
    } else if (d.type === 'progress_update') {
      rivals[from.id] = {
        name: from.name, percent: d.percent, elapsed_ms: d.elapsed_ms,
        mode: d.mode, wave: d.wave, score: d.score,
      };
      renderRivals();
    } else if (d.type === 'match_victory') {
      if (game && game.mode === E.MODES.RACE) {
        if (!finishedBy) finishedBy = d.winner || from.name;
        if (game.state === 'READY' || game.state === 'PLAYING' || game.state === 'LOCKED') {
          game.state = 'FAILED';
        }
        toast((d.winner || from.name) + ' 率先完成');
      }
    }
  }

  function bindRoomEvents() {
    bus.on('room_joined', (m) => {
      inRoom = true;
      hostId = m.room.host;
      members = m.room.members;
      autoSwitch();
    });
    bus.on('room_updated', (m) => {
      const before = members.length;
      hostId = m.room.host;
      members = m.room.members;
      const switched = autoSwitch();
      if (!switched && isHost() && currentStart && members.length > before) bus.send(currentStart);
    });
    bus.on('room_left', () => {
      inRoom = false;
      members = [];
      autoSwitch();
    });
    bus.on('player_left', (m) => { delete rivals[m.id]; renderRivals(); });
    bus.on('relay', (m) => handleRelay(m.from || {}, m.data));
    bus.on('error', (m) => toast(m.message || '错误'));
  }

  function onMove(e) {
    if (!game) return;
    const canvas = e.currentTarget;
    const id = pickAt(canvas, e);
    hoverId = id >= 0 && E.isAvailable(game.tiles[id], game.tiles) ? id : -1;
  }

  function onDown(e) {
    if (!game) return;
    const id = pickAt(e.currentTarget, e);
    if (id < 0) return;
    if (game.state === 'FAILED' || game.state === 'WON') { toast(REASON_TEXT.not_playing); return; }
    const res = game.clickTile(id, now());
    if (!res.ok) { toast(REASON_TEXT[res.reason] || '无法选择'); return; }
    beep(res.fused > 0 ? 880 : 520, 0.08);
    if (res.gained > 0) setTimeout(() => beep(1320, 0.12), 60);
    if (res.fused > 0) toast('合成 ' + res.fused + ' 字');
    afterAction();
  }

  boardCanvas.addEventListener('pointermove', onMove);
  pileCanvas.addEventListener('pointermove', onMove);
  boardCanvas.addEventListener('pointerleave', () => { hoverId = -1; });
  pileCanvas.addEventListener('pointerleave', () => { hoverId = -1; });
  boardCanvas.addEventListener('pointerdown', onDown);
  pileCanvas.addEventListener('pointerdown', onDown);

  $('btn-new').addEventListener('click', startNew);
  const modeSel = $('mode');
  if (modeSel) {
    modeSel.addEventListener('change', () => {
      if (inRoom && !isHost()) { refreshSelect(); toast('只有房主可以切换模式'); return; }
      startNew();
    });
  }
  $('btn-undo').addEventListener('click', () => {
    if (!game) return;
    if (game.undo(now())) { toast('已撤销一步'); afterAction(); } else toast('没有可撤销的操作');
  });
  $('btn-moveout').addEventListener('click', () => {
    if (!game) return;
    if (game.moveOut(now())) { toast('已移出一张牌回原位'); afterAction(); } else toast('暂存区没有可移出的牌');
  });
  $('btn-shuffle').addEventListener('click', () => {
    if (!game) return;
    if (game.shuffle(now())) { toast('已洗牌，盘面牌已重排'); afterAction(); } else toast('当前无法洗牌');
  });
  $('btn-rules').addEventListener('click', () => { $('rules').hidden = !$('rules').hidden; });
  $('rules').addEventListener('click', () => { $('rules').hidden = true; });
  window.addEventListener('resize', () => { layout(); draw(); });

  bus.on('open', () => setText('conn', '已连接'));
  bus.on('close', () => setText('conn', '重连中'));
  bindRoomEvents();
  refreshSelect();
  setInterval(() => { if (game && game.state === 'PLAYING') pushProgress(true); }, 1000);
  setInterval(updateHud, 200);
  (function frame() { draw(); requestAnimationFrame(frame); })();
  layout();
  bus.connect().catch(() => setText('conn', '离线（仅单人练习）'));
  updateHud();
})();
