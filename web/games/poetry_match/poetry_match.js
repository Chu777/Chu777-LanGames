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
    blocked: '该牌被上层牌遮挡', tray_full: '暂存区已满，请撤销、移出或洗牌', gone: '该牌已被收走', not_playing: '本局已结束',
  };
  const MODE_LABEL = { race: '经典竞速（一局一题）', endless: '无尽模式' };
  const BLANK = 32;
  const GAP = 6;
  const SLOT_W = 40;
  const SLOT_H = 46;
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
  const rivals = {};
  const view = { s: 1, ox: 0, oy: 0, W: 0, H: 0, cap: 10, panelH: 0 };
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

  function layout() {
    const r = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    view.W = r.width;
    view.H = r.height;
    view.cap = Math.max(1, Math.floor((view.W - 24) / (BLANK + GAP)));
    let rows = 0;
    if (round) round.sentences.forEach((s) => { rows += Math.ceil(s.length / view.cap); });
    view.panelH = 38 + rows * (BLANK + GAP) + 6;
    const top = view.panelH + 6;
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

  function currentSentenceIndex() {
    let start = 0;
    for (let i = 0; i < round.sentences.length; i++) {
      const len = round.sentences[i].length;
      if (game.matched < start + len) return i;
      start += len;
    }
    return -1;
  }

  // Two-state Mahjong tile.
  // Clickable (unblocked): bright ivory face, deep ink text, 3-4px bevel on bottom/right, drop shadow, optional sky-blue hover ring.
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
    // Base layer: bevel color plus the drop shadow. Visible as a 3-4px strip on the bottom and right edges.
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetX = 2;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = '#d6d3d1';
    rr(x, y, w, h, r);
    ctx.fill();
    ctx.restore();
    // Face: bright ivory, sits above the bevel base.
    ctx.fillStyle = '#fbfaf6';
    rr(x, y, w - bevel, h - bevel, r);
    ctx.fill();
    // Crisp deep ink text.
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

  function drawPanel() {
    const cur = currentSentenceIndex();
    ctx.fillStyle = '#8aa597';
    setFont(14);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('拼句：按顺序填入空格', 12, 10);
    let y = 38;
    let g = 0;
    round.sentences.forEach((sent, si) => {
      for (let k = 0; k < sent.length; k++) {
        const x = 12 + (k % view.cap) * (BLANK + GAP);
        const yy = y + Math.floor(k / view.cap) * (BLANK + GAP);
        const idx = g + k;
        const done = game.filled[idx];
        rr(x, yy, BLANK, BLANK, 6);
        if (done) {
          ctx.fillStyle = 'rgba(232,200,121,0.14)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(232,200,121,0.7)';
          ctx.stroke();
          ctx.fillStyle = '#e8c879';
          setFont(BLANK * 0.62);
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(game.chars[idx], x + BLANK / 2, yy + BLANK / 2 + 1);
        } else {
          ctx.strokeStyle = si === cur ? '#6fbf9a' : '#2c4a3c';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }
      g += sent.length;
      y += Math.ceil(sent.length / view.cap) * (BLANK + GAP);
    });
    ctx.lineWidth = 1;
  }

  function drawBoard() {
    let maxLayer = 0;
    game.tiles.forEach((t) => { if (!t.removed && t.layer > maxLayer) maxLayer = t.layer; });
    const sorted = game.tiles.filter((t) => !t.removed).sort((a, b) => a.layer - b.layer);
    for (const t of sorted) {
      const blocked = E.isBlocked(t, game.tiles);
      const depth = maxLayer > 0 ? t.layer / maxLayer : 1;
      rectTile(
        view.ox + t.px * view.s, view.oy + t.py * view.s,
        E.TILE_W * view.s, E.TILE_H * view.s, t.char, blocked, depth, false
      );
    }
  }

  function slotX(i) {
    const total = E.TRAY_CAP * (SLOT_W + 6);
    return view.W / 2 - total / 2 + i * (SLOT_W + 6);
  }

  function drawTray() {
    const y = view.H - TRAY_H + 26;
    ctx.fillStyle = '#8aa597';
    setFont(13);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('暂存区 ' + game.tray.length + ' / ' + E.TRAY_CAP, view.W / 2, view.H - TRAY_H + 6);
    for (let i = 0; i < E.TRAY_CAP; i++) {
      const x = slotX(i);
      rr(x, y, SLOT_W, SLOT_H, 6);
      ctx.strokeStyle = '#2c4a3c';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      if (i < game.tray.length) {
        rectTile(x + 2, y + 2, SLOT_W - 4, SLOT_H - 4, game.tiles[game.tray[i]].char, false, 1, false);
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
      ctx.fillText('点击“新局”开始拼诗（诗句由房间种子自动抽取，房间内所有人同局）', view.W / 2, view.H / 2);
      return;
    }
    drawPanel();
    drawBoard();
    drawTray();
    drawOverlay();
  }

  function hitTile(x, y) {
    const bx = (x - view.ox) / view.s;
    const by = (y - view.oy) / view.s;
    const sorted = game.tiles.filter((t) => !t.removed).sort((a, b) => b.layer - a.layer);
    for (const t of sorted) {
      if (bx >= t.px && bx <= t.px + E.TILE_W && by >= t.py && by <= t.py + E.TILE_H) return t.id;
    }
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

  canvas.addEventListener('pointerdown', (e) => {
    if (!game) return;
    const rect = canvas.getBoundingClientRect();
    const id = hitTile(e.clientX - rect.left, e.clientY - rect.top);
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
    if (game.moveOut(now())) { toast('已移出一张牌回盘面'); afterAction(); } else toast('暂存区没有可移出的牌');
  });
  $('btn-shuffle').addEventListener('click', () => {
    if (!game) return;
    if (game.shuffle(now())) { toast('已洗牌，剩余牌位已重排'); afterAction(); } else toast('当前无法洗牌');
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
