(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const nameInput = $('name');
  const savedName = localStorage.getItem('lobby.name') || '';
  nameInput.value = savedName;

  const GAME_HINTS = {
    ludo: 'Aeroplane Chess: 2 to 4 players. Roll a 6 to take off, jump on same-color pads, crash rivals back to the hangar.',
    monopoly: 'Monopoly: 2 to 4 players. Buy, build houses, collect rent, and bankrupt rivals to win.',
  };

  const bus = new GameBus({ name: savedName });
  let games = {};
  let maxByGame = {};
  let rooms = [];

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
      g.textContent = room.game_name;
      const c = document.createElement('span');
      c.textContent = room.count + ' / ' + room.max_players + (full ? ' full' : '');
      meta.append(g, c);

      const bar = document.createElement('div');
      bar.className = 'bar';
      const fill = document.createElement('span');
      fill.style.width = (100 * room.count / room.max_players) + '%';
      bar.append(fill);

      const btn = document.createElement('button');
      btn.className = 'btn';
      btn.textContent = full ? 'Full' : 'Join';
      btn.disabled = full;
      btn.addEventListener('click', () => {
        location.href = '/games/' + encodeURIComponent(room.game) + '/?room=' + encodeURIComponent(room.id);
      });

      card.append(h, meta, bar, btn);
      box.append(card);
    });
    $('room-count').textContent = rooms.length + (rooms.length === 1 ? ' room' : ' rooms');
    const players = rooms.reduce((sum, r) => sum + r.count, 0);
    $('player-count').textContent = players + (players === 1 ? ' player' : ' players');
    $('empty').hidden = rooms.length > 0;
  }

  function updateMax() {
    const sel = $('max-players');
    sel.textContent = '';
    const cap = maxByGame[$('game').value] || 2;
    for (let n = 2; n <= cap; n++) sel.append(new Option(n + ' players', String(n)));
    sel.value = String(cap);
  }

  function updateHint() {
    $('game-hint').textContent = GAME_HINTS[$('game').value] || '';
  }

  function fillCreateForm() {
    const sel = $('game');
    sel.textContent = '';
    Object.entries(games).forEach(([id, label]) => sel.append(new Option(label, id)));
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
    location.href = '/games/' + encodeURIComponent(game) + '/?create=1&max=' + encodeURIComponent(max)
      + '&name=' + encodeURIComponent(name);
  });
  nameInput.addEventListener('change', () => {
    const v = nameInput.value.trim();
    localStorage.setItem('lobby.name', v);
    bus.name = v;
    bus.raw({ type: 'hello', name: v });
  });

  bus.on('open', () => setConn(true, 'Connected'));
  bus.on('close', () => setConn(false, 'Reconnecting'));
  bus.on('welcome', (m) => {
    games = m.games;
    maxByGame = m.max_players;
    fillCreateForm();
  });
  bus.on('rooms', (m) => {
    rooms = m.rooms;
    renderRooms();
  });
  bus.connect().catch(() => setConn(false, 'Offline'));
})();
