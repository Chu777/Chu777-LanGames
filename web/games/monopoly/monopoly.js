(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const canvas = $('board');
  const ctx = canvas.getContext('2d');
  const CELL = canvas.width / 11;
  const PCOL = ['#ef4444', '#3b82f6', '#22c55e', '#facc15'];
  const GROUP_HEX = ['#92400e', '#7dd3fc', '#f472b6', '#fb923c', '#ef4444', '#facc15', '#22c55e', '#2563eb'];
  const MULT = [1, 5, 15, 45, 80];
  const OFF = [[-14, -14], [14, -14], [-14, 14], [14, 14]];
  const TILE_DATA = [
    ['GO', 'S'],
    ['Mediterranean', 'P', 60, 2, 0, 50],
    ['Community Chest', 'C', 'chest'],
    ['Baltic', 'P', 60, 4, 0, 50],
    ['Income Tax', 'T', 200],
    ['Reading Railroad', 'R', 200],
    ['Oriental', 'P', 100, 6, 1, 50],
    ['Chance', 'C', 'chance'],
    ['Vermont', 'P', 100, 6, 1, 50],
    ['Connecticut', 'P', 120, 8, 1, 50],
    ['Jail', 'S'],
    ['St. Charles', 'P', 140, 10, 2, 100],
    ['Electric Co.', 'U', 150],
    ['States', 'P', 140, 10, 2, 100],
    ['Virginia', 'P', 160, 12, 2, 100],
    ['Pennsylvania RR', 'R', 200],
    ['St. James', 'P', 180, 14, 3, 100],
    ['Community Chest', 'C', 'chest'],
    ['Tennessee', 'P', 180, 14, 3, 100],
    ['New York', 'P', 200, 16, 3, 100],
    ['Free Parking', 'S'],
    ['Kentucky', 'P', 220, 18, 4, 150],
    ['Chance', 'C', 'chance'],
    ['Indiana', 'P', 220, 18, 4, 150],
    ['Illinois', 'P', 240, 20, 4, 150],
    ['B&O Railroad', 'R', 200],
    ['Atlantic', 'P', 260, 22, 5, 150],
    ['Ventnor', 'P', 260, 22, 5, 150],
    ['Water Works', 'U', 150],
    ['Marvin Gardens', 'P', 280, 24, 5, 150],
    ['Go To Jail', 'S'],
    ['Pacific', 'P', 300, 26, 6, 200],
    ['North Carolina', 'P', 300, 26, 6, 200],
    ['Community Chest', 'C', 'chest'],
    ['Pennsylvania Ave', 'P', 320, 28, 6, 200],
    ['Short Line', 'R', 200],
    ['Chance', 'C', 'chance'],
    ['Park Place', 'P', 350, 35, 7, 200],
    ['Luxury Tax', 'T', 100],
    ['Boardwalk', 'P', 400, 50, 7, 200],
  ];
  const TILES = TILE_DATA.map((d, i) => {
    const t = { i: i, name: d[0], kind: d[1] };
    if (d[1] === 'P') { t.price = d[2]; t.rent = d[3]; t.group = d[4]; t.hc = d[5]; }
    else if (d[1] === 'R' || d[1] === 'U') t.price = d[2];
    else if (d[1] === 'T') t.amount = d[2];
    else if (d[1] === 'C') t.deck = d[2];
    return t;
  });
  const bus = GameBus.fromLocation('monopoly');

  let room = null;
  let me = null;
  let members = [];
  let state = null;
  let lastKey = '';

  function tileXY(i) {
    if (i <= 10) return [10 - i, 10];
    if (i <= 20) return [0, 20 - i];
    if (i <= 30) return [i - 20, 0];
    return [10, i - 30];
  }

  function cur(st) {
    return st.players[st.turn];
  }

  function alive(st, k) {
    return !st.players[k].bankrupt;
  }

  function nextAlive(st) {
    const n = st.players.length;
    for (let k = 1; k <= n; k++) {
      const j = (st.turn + k) % n;
      if (alive(st, j)) return j;
    }
    return st.turn;
  }

  function groupTiles(g) {
    return TILES.filter((t) => t.kind === 'P' && t.group === g);
  }

  function ownsGroup(st, k, g) {
    return groupTiles(g).every((t) => st.owner[t.i] === k);
  }

  function countOwned(st, k, kind) {
    return TILES.filter((t) => t.kind === kind && st.owner[t.i] === k).length;
  }

  function rentDue(st, t, sum) {
    const o = st.owner[t.i];
    if (t.kind === 'R') return 25 * Math.pow(2, countOwned(st, o, 'R') - 1);
    if (t.kind === 'U') return (countOwned(st, o, 'U') === 2 ? 10 : 4) * sum;
    const h = st.houses[t.i];
    if (h === 0 && ownsGroup(st, o, t.group)) return t.rent * 2;
    return t.rent * MULT[h];
  }

  function log(st, text) {
    st.log.push(text);
    if (st.log.length > 30) st.log.shift();
    st.msg = text;
  }

  function gain(st, amt) {
    st.players[st.turn].cash += amt;
    log(st, cur(st).name + ' collects ' + amt);
  }

  function pay(st, from, to, amt, why) {
    const p = st.players[from];
    p.cash -= amt;
    if (to >= 0) st.players[to].cash += amt;
    log(st, p.name + ' pays ' + amt + (to >= 0 ? ' to ' + st.players[to].name : ' to the bank') + (why || ''));
    if (p.cash < 0) {
      raise(st, from);
      if (p.cash < 0) bankrupt(st, from, to);
    }
  }

  function raise(st, k) {
    TILES.forEach((t) => {
      if (t.kind !== 'P' || st.owner[t.i] !== k) return;
      while (st.houses[t.i] > 0 && st.players[k].cash < 0) {
        st.houses[t.i]--;
        st.players[k].cash += Math.floor(t.hc / 2);
      }
    });
  }

  function bankrupt(st, k, to) {
    const p = st.players[k];
    p.bankrupt = true;
    p.cash = 0;
    p.jail = 0;
    TILES.forEach((t) => {
      if (st.owner[t.i] === k) st.owner[t.i] = to >= 0 ? to : -1;
    });
    st.again = false;
    st.stage = 'manage';
    log(st, p.name + ' is bankrupt and out of the game');
    const left = st.players.map((_, j) => j).filter((j) => alive(st, j));
    if (left.length === 1) {
      st.stage = 'over';
      st.winner = left[0];
      log(st, st.players[left[0]].name + ' wins the game');
    }
  }

  function sendToJail(st) {
    cur(st).pos = 10;
    cur(st).jail = 1;
    st.doubles = 0;
    st.again = false;
    log(st, cur(st).name + ' goes to jail');
  }

  function moveTo(st, idx, collect) {
    cur(st).pos = idx;
    if (collect) gain(st, 200);
    landOn(st);
  }

  const CHANCE = [
    ['Bank dividend: collect 50', (s) => gain(s, 50)],
    ['Speeding fine: pay 15', (s) => pay(s, s.turn, -1, 15, ' (speeding fine)')],
    ['Advance to GO and collect 200', (s) => moveTo(s, 0, true)],
    ['Go directly to jail', (s) => sendToJail(s)],
    ['Advance to Boardwalk', (s) => moveTo(s, 39, false)],
  ];
  const CHEST = [
    ['Bank error in your favor: collect 100', (s) => gain(s, 100)],
    ['Doctor fee: pay 50', (s) => pay(s, s.turn, -1, 50, ' (doctor fee)')],
    ['Holiday fund matures: collect 80', (s) => gain(s, 80)],
    ['Advance to Illinois Avenue', (s) => moveTo(s, 24, false)],
  ];

  function drawCard(st, deck) {
    const list = deck === 'chance' ? CHANCE : CHEST;
    const card = list[Math.floor(Math.random() * list.length)];
    log(st, 'Card: ' + card[0]);
    card[1](st);
  }

  function landOn(st) {
    const p = cur(st);
    const t = TILES[p.pos];
    st.stage = 'manage';
    if (t.kind === 'S') {
      if (t.name === 'Go To Jail') sendToJail(st);
      return;
    }
    if (t.kind === 'T') {
      pay(st, st.turn, -1, t.amount, ' (tax)');
      return;
    }
    if (t.kind === 'C') {
      drawCard(st, t.deck);
      return;
    }
    const o = st.owner[t.i];
    if (o === -1) {
      if (p.cash >= t.price) {
        st.stage = 'buy';
        log(st, p.name + ' landed on ' + t.name + ' (' + t.price + ')');
      } else {
        log(st, p.name + ' cannot afford ' + t.name);
      }
      return;
    }
    if (o === st.turn) return;
    const due = rentDue(st, t, st.dice[0] + st.dice[1]);
    pay(st, st.turn, o, due, ' rent to ' + st.players[o].name + ' for ' + t.name);
  }

  function doRoll(st) {
    const a = 1 + Math.floor(Math.random() * 6);
    const b = 1 + Math.floor(Math.random() * 6);
    const dbl = a === b;
    const sum = a + b;
    const p = cur(st);
    st.dice = [a, b];
    st.stage = 'manage';
    st.again = false;
    if (p.jail > 0) {
      if (!dbl) {
        p.jail--;
        log(st, p.name + ' rolled ' + a + '+' + b + ' and stays in jail');
        return;
      }
      p.jail = 0;
      log(st, p.name + ' rolled doubles and leaves jail');
    }
    st.doubles = dbl ? st.doubles + 1 : 0;
    if (st.doubles === 3) {
      log(st, p.name + ' rolled three doubles');
      sendToJail(st);
      st.doubles = 0;
      return;
    }
    st.again = dbl;
    const old = p.pos;
    p.pos = (p.pos + sum) % 40;
    if (p.pos < old) gain(st, 200);
    log(st, p.name + ' rolled ' + a + '+' + b + ' and landed on ' + TILES[p.pos].name);
    landOn(st);
  }

  function canBuild(st, i) {
    const t = TILES[i];
    if (t.kind !== 'P' || st.owner[i] !== st.turn || st.houses[i] >= 4) return false;
    if (!ownsGroup(st, st.turn, t.group)) return false;
    const minH = Math.min.apply(null, groupTiles(t.group).map((x) => st.houses[x.i]));
    return st.houses[i] === minH && cur(st).cash >= t.hc;
  }

  function assets(st, k) {
    let total = st.players[k].cash;
    TILES.forEach((t) => {
      if (st.owner[t.i] !== k) return;
      total += t.price || 0;
      total += (st.houses[t.i] || 0) * (t.hc || 0);
    });
    return total;
  }

  function ownerId(k) {
    return members[k] ? members[k].id : null;
  }

  function clone(st) {
    return JSON.parse(JSON.stringify(st));
  }

  function newState(names) {
    return {
      players: names.map((name) => ({ name: name, cash: 1500, pos: 0, jail: 0, bankrupt: false })),
      owner: new Array(40).fill(-1),
      houses: new Array(40).fill(0),
      turn: 0,
      by: 0,
      stage: 'roll',
      dice: [0, 0],
      again: false,
      doubles: 0,
      winner: -1,
      seq: 0,
      msg: names[0] + ' to roll',
      log: [],
    };
  }

  function commit(st) {
    st.by = state ? state.turn : st.turn;
    st.seq = (state ? state.seq : 0) + 1;
    state = st;
    bus.send({ t: 'sync', state: st });
    render();
  }

  function mine() {
    return !!state && state.stage !== 'over' && ownerId(state.turn) === me;
  }

  function action(fn) {
    if (!mine()) return;
    const st = clone(state);
    fn(st);
    commit(st);
  }

  function drawBoard(st) {
    ctx.fillStyle = '#0b1120';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    TILES.forEach((t) => {
      const [gx, gy] = tileXY(t.i);
      const x = gx * CELL;
      const y = gy * CELL;
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(x + 1, y + 1, CELL - 2, CELL - 2);
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 1.5, y + 1.5, CELL - 3, CELL - 3);
      if (t.kind === 'P') {
        ctx.fillStyle = GROUP_HEX[t.group];
        ctx.fillRect(x + 1, y + 1, CELL - 2, 12);
      }
      ctx.fillStyle = '#e4e4e7';
      ctx.font = '9px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      wrap(t.name, x + CELL / 2, y + (t.kind === 'P' ? 16 : 6), CELL - 6, 10);
      if (t.price) {
        ctx.fillStyle = '#a1a1aa';
        ctx.fillText('$' + t.price, x + CELL / 2, y + CELL - 13);
      }
      if (st && st.owner[t.i] >= 0) {
        ctx.fillStyle = PCOL[st.owner[t.i]];
        ctx.fillRect(x + CELL - 14, y + 3, 10, 6);
      }
      if (st && st.houses[t.i] > 0) {
        ctx.fillStyle = '#10b981';
        for (let h = 0; h < st.houses[t.i]; h++) ctx.fillRect(x + 4 + h * 9, y + CELL - 6, 7, 4);
      }
    });
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(CELL, CELL, CELL * 9, CELL * 9);
    ctx.fillStyle = '#e4e4e7';
    ctx.font = '600 26px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('MONOPOLY', CELL * 5.5, CELL * 3.2);
    ctx.font = '13px Inter, system-ui, sans-serif';
    ctx.fillStyle = '#71717a';
    ctx.fillText('2 to 4 players', CELL * 5.5, CELL * 3.8);
  }

  function wrap(text, cx, y, maxW, lh) {
    const words = text.split(' ');
    let line = '';
    let row = 0;
    words.forEach((w) => {
      const test = line ? line + ' ' + w : w;
      if (ctx.measureText(test).width > maxW && line) {
        if (row < 2) ctx.fillText(line, cx, y + row * lh);
        row++;
        line = w;
      } else {
        line = test;
      }
    });
    if (row < 2) ctx.fillText(line, cx, y + row * lh);
  }

  function drawTokens(st) {
    if (!st) return;
    st.players.forEach((p, k) => {
      if (p.bankrupt) return;
      const [gx, gy] = tileXY(p.pos);
      const cx = gx * CELL + CELL / 2 + OFF[k][0] * 0.6;
      const cy = gy * CELL + CELL / 2 + OFF[k][1] * 0.6 + 4;
      ctx.beginPath();
      ctx.arc(cx, cy, 8, 0, Math.PI * 2);
      ctx.fillStyle = PCOL[k];
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#0b1120';
      ctx.stroke();
    });
  }

  function face(v) {
    return v ? String.fromCharCode(0x2680 + v - 1) : '-';
  }

  function render() {
    drawBoard(state);
    drawTokens(state);
    const m = mine();
    const st = state;
    const stage = st ? st.stage : '';
    $('room-label').textContent = room ? room.name : 'No room';
    $('dot').className = 'dot' + (room ? ' on' : '');
    if (!room) $('turn').textContent = 'Join or create a room from the lobby';
    else if (members.length < 2) $('turn').textContent = 'Waiting for at least 2 players';
    else if (!st) $('turn').textContent = 'Starting';
    else if (stage === 'over') $('turn').textContent = st.players[st.winner].name + ' wins the game';
    else $('turn').textContent = st.players[st.turn].name + (m ? ' (you) to act' : ' to act');
    $('stage').textContent = st && stage !== 'over' ? ('Stage: ' + stage) : '';
    $('dice').textContent = st ? face(st.dice[0]) + ' ' + face(st.dice[1]) : '-';
    $('roll').disabled = !(m && stage === 'roll');
    $('buy').disabled = !(m && stage === 'buy' && cur(st).cash >= TILES[cur(st).pos].price);
    $('pass').disabled = !(m && stage === 'buy');
    $('end').disabled = !(m && stage === 'manage');
    const sel = $('build-select');
    sel.textContent = '';
    if (st && m && stage === 'manage') {
      TILES.forEach((t) => {
        if (canBuild(st, t.i)) sel.append(new Option(t.name + ' (' + st.houses[t.i] + ' houses, $' + t.hc + ')', String(t.i)));
      });
    }
    sel.disabled = !sel.options.length;
    $('build').disabled = !sel.options.length;
    $('reset').hidden = !(st && stage === 'over' && members.length && members[0].id === me);
    const list = $('players');
    list.textContent = '';
    if (st) {
      st.players.forEach((p, k) => {
        const li = document.createElement('li');
        if (k === st.turn && stage !== 'over') li.className = 'active';
        if (p.bankrupt) li.className = 'out';
        const head = document.createElement('div');
        head.className = 'row';
        const name = document.createElement('span');
        const sw = document.createElement('span');
        sw.className = 'swatch';
        sw.style.background = PCOL[k];
        name.append(sw, document.createTextNode(p.name + (members[k] && members[k].id === me ? ' (you)' : '')));
        const cash = document.createElement('span');
        cash.textContent = '$' + p.cash;
        head.append(name, cash);
        const sub = document.createElement('div');
        sub.className = 'muted';
        sub.textContent = 'Assets $' + assets(st, k) + (p.bankrupt ? ' (bankrupt)' : '') + (p.jail ? ' (jailed)' : '');
        li.append(head, sub);
        list.append(li);
      });
    }
    $('log').textContent = st ? st.log.slice(-12).join('\n') : '';
  }

  function newGame() {
    const st = newState(members.map((x) => x.name));
    st.seq = (state ? state.seq : 0) + 1;
    st.by = 0;
    state = st;
    bus.send({ t: 'sync', state: st });
    render();
  }

  function isAuthorised(fromId, st) {
    if (!members.length || !st || !Array.isArray(st.players)) return false;
    if (state && st.seq < state.seq) return false;
    if (fromId === members[0].id) return true;
    return fromId === ownerId(st.by);
  }

  function bootstrap() {
    if (members.length < 2 || members.length > 4) {
      state = null;
      lastKey = '';
      render();
      return;
    }
    const key = members.map((x) => x.id).join(',');
    if (key !== lastKey) {
      lastKey = key;
      if (members[0].id === me) newGame();
    }
    render();
  }

  $('roll').addEventListener('click', () => action((st) => {
    if (st.stage === 'roll') doRoll(st);
  }));
  $('buy').addEventListener('click', () => action((st) => {
    const p = cur(st);
    const t = TILES[p.pos];
    if (st.stage !== 'buy' || p.cash < t.price) return;
    p.cash -= t.price;
    st.owner[t.i] = st.turn;
    st.stage = 'manage';
    log(st, p.name + ' bought ' + t.name);
  }));
  $('pass').addEventListener('click', () => action((st) => {
    if (st.stage !== 'buy') return;
    st.stage = 'manage';
    log(st, cur(st).name + ' declined to buy ' + TILES[cur(st).pos].name);
  }));
  $('build').addEventListener('click', () => action((st) => {
    const i = Number($('build-select').value);
    if (st.stage !== 'manage' || !canBuild(st, i)) return;
    cur(st).cash -= TILES[i].hc;
    st.houses[i]++;
    log(st, cur(st).name + ' built a house on ' + TILES[i].name);
  }));
  $('end').addEventListener('click', () => action((st) => {
    if (st.stage !== 'manage') return;
    if (st.again && alive(st, st.turn)) {
      st.stage = 'roll';
      st.again = false;
      log(st, cur(st).name + ' rolled doubles and goes again');
      return;
    }
    st.turn = nextAlive(st);
    st.doubles = 0;
    st.again = false;
    st.stage = 'roll';
    log(st, cur(st).name + ' to roll');
  }));
  $('reset').addEventListener('click', () => {
    if (members.length && members[0].id === me) newGame();
  });

  bus.on('open', () => { $('status').textContent = 'Connected'; });
  bus.on('close', () => { $('status').textContent = 'Reconnecting'; });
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
  bus.on('error', (m) => { $('stage').textContent = m.message; });
  bus.on('relay', (m) => {
    const d = m.data;
    if (!d || d.t !== 'sync' || !d.state) return;
    if (!isAuthorised(m.from.id, d.state)) return;
    state = d.state;
    render();
  });

  render();
  bus.connect().catch(() => { $('status').textContent = 'Offline'; });
})();
