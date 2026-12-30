(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const nameInput = $('name');
  const savedName = localStorage.getItem('lobby.name') || '';
  nameInput.value = savedName;

  const GAME_NAMES = {
    chess: '中国象棋', gomoku: '五子棋', doudizhu: '斗地主', guandan: '掼蛋', mahjong: '四人麻将',
    tractor: '升级/拖拉机', snake: '贪吃蛇', tetris: '俄罗斯方块', ludo: '飞行棋', monopoly: '大富翁',
    poetry_match: '诗词拼句竞速',
  };
  const GAME_HINTS = {
    chess: '中国象棋：2 人对弈。支持认输与悔棋（需对方同意），对局结束后可开新局。',
    doudizhu: '斗地主：3 人。叫分决定地主，手牌只有自己可见。',
    mahjong: '四人麻将：4 人。创建时选玩法和令数并定死，弃牌放各自桌前。',
    ludo: '飞行棋：2 至 4 人。房间坐满后才能开始。掷出 6 才能起飞，踩到对手会把对方送回机库。',
    monopoly: '大富翁：2 至 4 人。买地、建房、收租，把对手逼到破产即可获胜。',
    poetry_match: '诗词拼句竞速：1 至 4 人。诗句由房间种子随机抽取，所有人同局竞速，先拼完全部诗句者获胜。',
  };

  const bus = new GameBus({ name: savedName });
  let games = {};
  let minByGame = {};
  let maxByGame = {};
  let rooms = [];

  function gameName(id, fallback) {
    return GAME_NAMES[id] || fallback || id;
  }

  function setConn(ok, text) {
    $('conn-dot').className = 'dot ' + (ok ? 'dot-emerald' : 'dot-amber');
    $('conn-text').textContent = text;
  }

  function renderRooms() {
    const box = $('rooms');
    box.textContent = '';
    rooms.forEach((room) => {
      const full = room.count >= room.max_players;
      const card = document.createElement('article');
      card.className = 'room' + (full ? ' full' : '');

      const h = document.createElement('h3');
      h.textContent = room.name;

      const meta = document.createElement('div');
      meta.className = 'meta';
      const g = document.createElement('span');
      g.textContent = gameName(room.game, room.game_name);
      const c = document.createElement('span');
      c.textContent = room.count + ' / ' + room.max_players + ' 人' + (full ? '（已满）' : '')
        + (room.options ? ' · ' + room.options.ling + '令' + (room.options.variant === 'sichuan' ? '四川' : '广东') : '');
      meta.append(g, c);

      const bar = document.createElement('div');
      bar.className = 'bar';
      const fill = document.createElement('span');
      fill.style.width = (100 * room.count / room.max_players) + '%';
      bar.append(fill);

      const btn = document.createElement('button');
      btn.className = 'btn';
      btn.textContent = full ? '已满' : '加入';
      btn.disabled = full;
      btn.addEventListener('click', () => {
        location.href = '/games/' + encodeURIComponent(room.game) + '/?room=' + encodeURIComponent(room.id);
      });

      card.append(h, meta, bar, btn);
      box.append(card);
    });
    $('room-count').textContent = rooms.length + ' 个房间';
    const players = rooms.reduce((sum, r) => sum + r.count, 0);
    $('player-count').textContent = players + ' 人在线';
    $('empty').hidden = rooms.length > 0;
  }

  // Rebuild the capacity dropdown from the selected game's legal [min, max] range.
  // A game with min == max gets a single, locked option.
  function updateMax() {
    const sel = $('max-players');
    const id = $('game').value;
    const min = minByGame[id] || 2;
    const cap = maxByGame[id] || min;
    sel.textContent = '';
    for (let n = min; n <= cap; n++) sel.append(new Option(n + ' 人', String(n)));
    sel.value = String(cap);
    sel.disabled = min === cap;
  }

  function updateHint() {
    $('game-hint').textContent = GAME_HINTS[$('game').value] || '';
    $('mahjong-options').hidden = $('game').value !== 'mahjong';
  }

  function fillCreateForm() {
    const sel = $('game');
    sel.textContent = '';
    Object.entries(games).forEach(([id, label]) => sel.append(new Option(gameName(id, label), id)));
    updateMax();
    updateHint();
  }

  $('game').addEventListener('change', () => { updateMax(); updateHint(); });
  $('open-create').addEventListener('click', () => {
    $('modal').hidden = false;
    $('room-name').focus();
  });
  $('cancel').addEventListener('click', () => { $('modal').hidden = true; });
  $('modal').addEventListener('click', (e) => {
    if (e.target === $('modal')) $('modal').hidden = true;
  });
  $('create-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const who = nameInput.value.trim();
    if (who) localStorage.setItem('lobby.name', who);
    const game = $('game').value;
    const max = $('max-players').value;
    const name = $('room-name').value.trim();
    let url = '/games/' + encodeURIComponent(game) + '/?create=1&max=' + encodeURIComponent(max)
      + '&name=' + encodeURIComponent(name);
    if (game === 'mahjong') url += '&variant=' + encodeURIComponent($('mj-variant').value) + '&ling=' + encodeURIComponent($('mj-ling').value);
    location.href = url;
  });
  nameInput.addEventListener('change', () => {
    const v = nameInput.value.trim();
    localStorage.setItem('lobby.name', v);
    bus.name = v;
    bus.raw({ type: 'hello', name: v });
  });

  bus.on('open', () => setConn(true, '已连接'));
  bus.on('close', () => setConn(false, '重连中'));
  bus.on('welcome', (m) => {
    games = m.games;
    minByGame = m.min_players || {};
    maxByGame = m.max_players;
    fillCreateForm();
  });
  bus.on('rooms', (m) => {
    rooms = m.rooms;
    renderRooms();
  });
  bus.connect().catch(() => setConn(false, '离线'));
})();
