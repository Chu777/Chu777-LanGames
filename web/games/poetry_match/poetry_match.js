/* Poetry Match UI: canvas rendering, input, Race and Endless modes, LAN sync over GameBus. Logic lives in poetry_engine.js. */
(function () {
  'use strict';
  const E = window.PoetryEngine;
  const $ = (id) => document.getElementById(id);
  const canvas = $('board');
  const ctx = canvas.getContext('2d');
  const bus = GameBus.fromLocation('poetry_match');

  const STATUS_TEXT = {
    READY: '点击任意可见牌开始', PLAYING: '进行中', WON: '已完成', LOCKED: '卡住了：可撤销、移出或洗牌', FAILED: '对手已先完成',
  };
  const REASON_TEXT = {
    blocked: '该牌被上层牌遮挡', buried: '牌库中需先取出上层的牌', tray_full: '暂存区已满，请撤销、移出或洗牌', gone: '该牌已被收走', not_playing: '本局已结束',
  };
  const MODE_LABEL = { race: '经典竞速（一局一题）', endless: '无尽模式' };
  const TRAY_H = 84;
  const WAVE_PAUSE_MS = 1400;

  let game = null;
  let round = null;
  let mode = 'endless'; // mode of the game currently on the board
  let manualOverride = false; // true when the user picked a fixed mode instead of auto
  let currentStart = null; // { type: 'start', seed, mode }
  let inRoom = false;
  let hostId = null;
  let members = [];
  let finishedBy = null;
  let advanceTimer = 0;
  let hoverId = -1;
  const rivals = {};
  const view = {
    s: 1, ox: 0, oy: 0, W: 0, H: 0, slotW: 40, slotH: 46, pad: 14,
    trayX0: 0, trayY: 0, trayTotal: 0, pileLeftX: 0, pileRightX: 0,
  };
  let lastPushPct = -1;
  let lastPushAt = 0;
  let toastTimer = 0;
  let audio = null;

  const now = () => performance.now();
  const myName = () => bus.name || '我';
  const isHost = () => !inRoom || bus.playerId === hostId;

  // Auto mode from room size: one player (or solo practice) is endless, two or more is one-round race.
  function autoMode() {
    return members.length > 1 ? 'race' : 'endless';
  }

  // Safe element setter: silently skips when the element is absent from the page.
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

  function rr(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function setFont(px) {
    ctx.font = Math.round(px) + 'px "Kaiti","STKaiti","KaiTi","Noto Serif SC","Songti SC",serif';
  }

  // Board scales to the space above the tray. The tray row and both side piles are sized from the canvas width.
  function layout() {
    const r = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    view.W = r.width;
    view.H = r.height;
    const pad = 14;
    const unit = Math.floor((view.W - 16 - 2 * pad) / (E.TRAY_CAP + 2));
    view.slotW = Math.max(22, Math.min(40, unit - 6));
    view.slotH = Math.round(view.slotW * 46 / 40);
    view.pad = pad;
    view.trayTotal = E.TRAY_CAP * (view.slotW + 6) - 6;
    view.trayX0 = view.W / 2 - view.trayTotal / 2;
    view.trayY = view.H - TRAY_H + 26;
    view.pileLeftX = view.trayX0 - pad - view.slotW;
    view.pileRightX = view.trayX0 + view.trayTotal + pad;
    const top = 6;
    const bottom = view.H - TRAY_H;
    const avail = Math.max(60, bottom - top);
    view.s = Math.max(0.3, Math.min((view.W - 16) / E.BOARD_W, (avail - 8) / E.BOARD_H, 1.5));
    view.ox = (view.W - E.BOARD_W * view.s) / 2;
    view.oy = top + (avail - E.BOARD_H * view.s) / 2;
  }

  // Installs a freshly created game (race or endless wave) and refreshes the page for it.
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
    layout();
    renderRivals();
  }

  // Keeps the dropdown showing either auto or the manual choice.
  function refreshSelect() {
    const sel = $('mode');
    if (sel) sel.value = manualOverride ? mode : 'auto';
  }

  // Every client derives the game from the shared seed, so race boards and endless wave sequences match everywhere.
  function applyStart(seed, m) {
    const want = m === 'endless' ? 'endless' : 'race';
    setupGame(E.createGame({ mode: want, seed: seed, baseSeed: seed, wave: 1 }));
    refreshSelect();
  }

  // Resolves the dropdown value to a concrete mode. 'auto' follows room size.
  function resolveSelectedMode() {
    const sel = $('mode');
    const v = sel ? sel.value : 'auto';
    manualOverride = v !== 'auto';
    return v === 'auto' ? autoMode() : v;
  }

  // Hands-free: the host only presses start (or picks a mode). No poem or topic is chosen by a person.
  function startNew() {
    if (inRoom && !isHost()) { toast('只有房主可以开始新局'); return; }
    const seed = ((Math.floor(Math.random() * 0x7fffffff) ^ Date.now()) >>> 0);
    const m = resolveSelectedMode();
    currentStart = { type: 'start', seed: seed, mode: m };
    applyStart(seed, m);
    if (inRoom) bus.send(currentStart);
    toast(m === 'endless' ? '无尽模式开始，第 1 波' : '经典竞速开始，诗句已随机抽取');
  }

  // Re-evaluates the mode after the room size changes. Returns true when a new round was started.
  // A round in progress is never interrupted; the new mode then applies on the next new round.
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

  // Endless: carry score, combo and run time into the next wave, then build a fresh poem and board.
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

  // Two-state Mahjong tile.
  // Clickable (available): bright ivory face, deep ink text, 3-4px bevel on bottom/right, drop shadow, sky-blue hover ring.
  // Blocked (covered): sunken dark slate face, dim muted text, no shadow, no bevel, plus a 0.45 dark wash over the face.
  // depth is kept for call-site compatibility and is not used by the two-state styling.
  function rectTile(x, y, w, h, ch, blocked, depth, hover) {
    const r = Math.min(w, h) * 0.16;
    const face = h * 0.86;
    const textY = y + face / 2 + 1;
    setFont(face * 0.62);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (blocked) {
      ctx.save();
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
      ctx.fillStyle = '#27272a';
      rr(x, y, w, h, r);
      ctx.fill();
      ctx.fillStyle = 'rgba(82,82,91,0.45)';
      ctx.fillText(ch, x + w / 2, textY);
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      rr(x, y, w, h, r);
      ctx.fill();
      ctx.restore();
      return;
    }

    const bevel = Math.max(3, Math.min(4, w * 0.08));
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetX = 2;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = '#d6d3d1';
    rr(x, y, w, h, r);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#fbfaf6';
    rr(x, y, w - bevel, h - bevel, r);
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.fillText(ch, x + (w - bevel) / 2, y + (h - bevel) * 0.43 + 1);
    if (hover) {
      ctx.save();
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      rr(x - 1, y - 1, w + 2, h + 2, r + 1);
      ctx.stroke();
      ctx.restore();
    }
  }

  // Board tiles, layer by layer. Upper layers are drawn last so they cover the lower ones.
  function drawBoard() {
    const list = game.tiles.filter((t) => t.loc === 'board').sort((a, b) => a.layer - b.layer);
    let maxLayer = 0;
    list.forEach((t) => { if (t.layer > maxLayer) maxLayer = t.layer; });
    for (const t of list) {
      const blocked = E.isBlocked(t, game.tiles);
      const depth = maxLayer > 0 ? t.layer / maxLayer : 1;
      rectTile(
        view.ox + t.px * view.s, view.oy + t.py * view.s,
        E.TILE_W * view.s, E.TILE_H * view.s, t.char, blocked, depth, !blocked && hoverId === t.id
      );
    }
  }

  function slotX(i) {
    return view.trayX0 + i * (view.slotW + 6);
  }

  function topTile(side) {
    return E.topOfSide(game.tiles, side);
  }

  // Side draw pile: only the top tile is revealed and clickable. The tiles under it show as dark stacked edges.
  function drawPile(side) {
    const x = side === 'left' ? view.pileLeftX : view.pileRightX;
    const y = view.trayY;
    const list = game.tiles.filter((t) => t.loc === side).sort((a, b) => a.stack - b.stack);
    const n = list.length;
    ctx.strokeStyle = '#2c4a3c';
    ctx.lineWidth = 1.5;
    rr(x, y, view.slotW, view.slotH, 6);
    ctx.stroke();
    for (let k = Math.max(0, n - 4); k < n - 1; k++) {
      const depth = n - 1 - k;
      rectTile(x + 1, y - depth * 2 + 1, view.slotW - 2, view.slotH - 2, list[k].char, true, 0, false);
    }
    if (n > 0) {
      const top = list[n - 1];
      rectTile(x, y, view.slotW, view.slotH, top.char, false, 1, hoverId === top.id);
    }
    ctx.lineWidth = 1;
  }

  function drawTray() {
    ctx.fillStyle = '#8aa597';
    setFont(13);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('暂存区 ' + game.tray.length + ' / ' + E.TRAY_CAP, view.W / 2, view.H - TRAY_H + 6);
    for (let i = 0; i < E.TRAY_CAP; i++) {
      const x = slotX(i);
      rr(x, view.trayY, view.slotW, view.slotH, 6);
      ctx.strokeStyle = '#2c4a3c';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      if (i < game.tray.length) {
        rectTile(x + 2, view.trayY + 2, view.slotW - 4, view.slotH - 4, game.tiles[game.tray[i]].char, false, 1, false);
      }
    }
    ctx.lineWidth = 1;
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
    ctx.fillStyle = 'rgba(8,12,10,0.7)';
    ctx.fillRect(0, view.H / 2 - 30, view.W, 60);
    ctx.fillStyle = '#e8c879';
    setFont(20);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, view.W / 2, view.H / 2);
  }

  function draw() {
    ctx.clearRect(0, 0, view.W, view.H);
    if (!game) {
      ctx.fillStyle = '#8aa597';
      setFont(18);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('点击“新局”开始（诗句由房间种子自动抽取，房间内所有人同局）', view.W / 2, view.H / 2);
      return;
    }
    drawBoard();
    drawPile('left');
    drawPile('right');
    drawTray();
    drawOverlay();
  }

  // Topmost board tile under the point (blocked or not). Side piles are checked separately.
  function hitTile(x, y) {
    const bx = (x - view.ox) / view.s;
    const by = (y - view.oy) / view.s;
    const sorted = game.tiles.filter((t) => t.loc === 'board').sort((a, b) => b.layer - a.layer);
    for (const t of sorted) {
      if (bx >= t.px && bx <= t.px + E.TILE_W && by >= t.py && by <= t.py + E.TILE_H) return t.id;
    }
    return -1;
  }

  // Top tile of a side pile under the point, or -1.
  function hitPile(x, y) {
    if (y < view.trayY || y > view.trayY + view.slotH) return -1;
    for (const side of ['left', 'right']) {
      const top = topTile(side);
      if (!top) continue;
      const px = side === 'left' ? view.pileLeftX : view.pileRightX;
      if (x >= px && x <= px + view.slotW) return top.id;
    }
    return -1;
  }

  function pickId(x, y) {
    const p = hitPile(x, y);
    return p >= 0 ? p : hitTile(x, y);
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

  function pointAt(e) {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  canvas.addEventListener('pointermove', (e) => {
    if (!game) return;
    const p = pointAt(e);
    const id = pickId(p.x, p.y);
    hoverId = id >= 0 && E.isAvailable(game.tiles[id], game.tiles) ? id : -1;
  });
  canvas.addEventListener('pointerleave', () => { hoverId = -1; });

  canvas.addEventListener('pointerdown', (e) => {
    if (!game) return;
    const p = pointAt(e);
    const id = pickId(p.x, p.y);
    if (id < 0) return;
    if (game.state === 'FAILED' || game.state === 'WON') { toast(REASON_TEXT.not_playing); return; }
    const res = game.clickTile(id, now());
    if (!res.ok) { toast(REASON_TEXT[res.reason] || '无法选择'); return; }
    beep(res.fused > 0 ? 880 : 520, 0.08);
    if (res.gained > 0) setTimeout(() => beep(1320, 0.12), 60);
    if (res.fused > 0) toast('合成 ' + res.fused + ' 字');
    afterAction();
  });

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
