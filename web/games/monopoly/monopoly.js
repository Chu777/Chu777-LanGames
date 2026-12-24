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
  const STEP_MS = 150;
  const ROLL_MS = 450;
  const FACES = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
  const TILE_DATA = [
    ['起点', 'S'],
    ['地中海大道', 'P', 60, 2, 0, 50],
    ['社区机遇', 'C', 'chest'],
    ['波罗的海大道', 'P', 60, 4, 0, 50],
    ['所得税', 'T', 200],
    ['火车站', 'R', 200],
    ['东方路', 'P', 100, 6, 1, 50],
    ['机遇', 'C', 'chance'],
    ['佛蒙特大道', 'P', 100, 6, 1, 50],
    ['康涅狄格大道', 'P', 120, 8, 1, 50],
    ['监狱', 'S'],
    ['圣查尔斯路', 'P', 140, 10, 2, 100],
    ['电力公司', 'U', 150],
    ['州大道', 'P', 140, 10, 2, 100],
    ['弗吉尼亚大道', 'P', 160, 12, 2, 100],
    ['港口火车站', 'R', 200],
    ['圣詹姆斯路', 'P', 180, 14, 3, 100],
    ['社区机遇', 'C', 'chest'],
    ['田纳西大道', 'P', 180, 14, 3, 100],
    ['纽约大道', 'P', 200, 16, 3, 100],
    ['免费停车场', 'S'],
    ['肯塔基大道', 'P', 220, 18, 4, 150],
    ['机遇', 'C', 'chance'],
    ['印第安纳大道', 'P', 220, 18, 4, 150],
    ['伊利诺伊大道', 'P', 240, 20, 4, 150],
    ['快速线火车站', 'R', 200],
    ['大西洋大道', 'P', 260, 22, 5, 150],
    ['文图诺大道', 'P', 260, 22, 5, 150],
    ['自来水厂', 'U', 150],
    ['马文花园', 'P', 280, 24, 5, 150],
    ['入狱', 'S'],
    ['太平洋大道', 'P', 300, 26, 6, 200],
    ['北卡罗来纳大道', 'P', 300, 26, 6, 200],
    ['社区机遇', 'C', 'chest'],
    ['宾夕法尼亚大道', 'P', 320, 28, 6, 200],
    ['短线火车站', 'R', 200],
    ['机遇', 'C', 'chance'],
    ['公园路', 'P', 350, 35, 7, 200],
    ['奢侈税', 'T', 100],
    ['木板路', 'P', 400, 50, 7, 200],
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
  let shown = null;      // pawn positions currently drawn, one per player
  let animating = false; // true while dice or pawn animation runs locally
  let animTimer = 0;
  let rollingFaces = null;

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
    log(st, cur(st).name + ' 获得 $' + amt);
  }

  function pay(st, from, to, amt, why) {
    const p = st.players[from];
    p.cash -= amt;
    if (to >= 0) st.players[to].cash += amt;
    log(st, p.name + ' 支付 $' + amt + (to >= 0 ? ' 给 ' + st.players[to].name : ' 给银行') + (why || ''));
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
    log(st, p.name + ' 破产，退出游戏');
    const left = st.players.map((_, j) => j).filter((j) => alive(st, j));
    if (left.length === 1) {
      st.stage = 'over';
      st.winner = left[0];
      log(st, st.players[left[0]].name + ' 赢得了游戏');
    }
  }

  function sendToJail(st) {
    cur(st).pos = 10;
    cur(st).jail = 1;
    st.doubles = 0;
    st.again = false;
    log(st, cur(st).name + ' 入狱');
  }

  function moveTo(st, idx, collect) {
    cur(st).pos = idx;
    if (collect) gain(st, 200);
    landOn(st);
  }

  const CHANCE = [
    ['银行分红：获得 $50', (s) => gain(s, 50)],
    ['超速罚款：支付 $15', (s) => pay(s, s.turn, -1, 15, '（超速罚款）')],
    ['前进到起点，获得 $200', (s) => moveTo(s, 0, true)],
    ['直接入狱', (s) => sendToJail(s)],
    ['前进到木板路', (s) => moveTo(s, 39, false)],
  ];
  const CHEST = [
    ['银行失误对你有利：获得 $100', (s) => gain(s, 100)],
    ['医药费：支付 $50', (s) => pay(s, s.turn, -1, 50, '（医药费）')],
    ['节日基金到期：获得 $80', (s) => gain(s, 80)],
    ['前进到伊利诺伊大道', (s) => moveTo(s, 24, false)],
  ];

  function drawCard(st, deck) {
    const list = deck === 'chance' ? CHANCE : CHEST;
    const card = list[Math.floor(Math.random() * list.length)];
    log(st, '卡牌：' + card[0]);
    card[1](st);
  }

  function landOn(st) {
    const p = cur(st);
    const t = TILES[p.pos];
    st.stage = 'manage';
    if (t.kind === 'S') {
      if (t.name === '入狱') sendToJail(st);
      return;
    }
    if (t.kind === 'T') {
      pay(st, st.turn, -1, t.amount, '（税款）');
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
        log(st, p.name + ' 停在 ' + t.name + '（售价 $' + t.price + '）');
      } else {
        log(st, p.name + ' 买不起 ' + t.name);
      }
      return;
    }
    if (o === st.turn) return;
    const due = rentDue(st, t, st.dice[0] + st.dice[1]);
    pay(st, st.turn, o, due, '，作为 ' + t.name + ' 的租金给 ' + st.players[o].name);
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
        log(st, p.name + ' 掷出 ' + a + '+' + b + '，仍在狱中');
        return;
      }
      p.jail = 0;
      log(st, p.name + ' 掷出双数，出狱');
    }
    st.doubles = dbl ? st.doubles + 1 : 0;
    if (st.doubles === 3) {
      log(st, p.name + ' 连续三次掷出双数');
      sendToJail(st);
      st.doubles = 0;
      return;
    }
    st.again = dbl;
    const old = p.pos;
    p.pos = (p.pos + sum) % 40;
    if (p.pos < old) gain(st, 200);
    log(st, p.name + ' 掷出 ' + a + '+' + b + '，走到 ' + TILES[p.pos].name);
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
      msg: names[0] + ' 请掷骰',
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
    return !!state && !animating && state.stage !== 'over' && ownerId(state.turn) === me;
  }

  function action(fn) {
    if (!mine()) return;
    const st = clone(state);
    fn(st);
    commit(st);
  }

  // Pawn/dice animation helpers. Animation is local only: state is committed
  // after the roll resolves, so other players see the final position at once.
  function runDice(done) {
    animating = true;
    const start = performance.now();
    const tick = () => {
      const t = performance.now() - start;
      if (t >= ROLL_MS) {
        rollingFaces = null;
        animating = false;
        done();
        return;
      }
      rollingFaces = [Math.floor(Math.random() * 6), Math.floor(Math.random() * 6)];
      render();
      animTimer = setTimeout(tick, 60);
    };
    tick();
  }

  // Hops each pawn one tile at a time from its shown position to the target.
  function hopTo(k, targetPos, forward, done) {
    let pos = shown[k];
    const step = () => {
      if (pos === targetPos) {
        done();
        return;
      }
      pos = (pos + 1) % 40;
      shown[k] = pos;
      render();
      animTimer = setTimeout(step, STEP_MS);
    };
    step();
  }

  function animateTo(target, done) {
    if (!shown || !target) { done(); return; }
    const idx = target.turn;
    const from = shown[idx];
    const to = target.players[idx].pos;
    if (from === to) { done(); return; }
    animating = true;
    hopTo(idx, to, true, () => {
      animating = false;
      done();
    });
  }

  // ---------- 绘制：蓝图风格棋盘 ----------

  // 颜色混合：t > 0 向白色提亮，t < 0 向黑色压暗
  function mixHex(hex, t) {
    const n = parseInt(hex.slice(1), 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    const target = t < 0 ? 0 : 255, p = Math.abs(t);
    const m = (v) => Math.round(v + (target - v) * p);
    return 'rgb(' + m(r) + ',' + m(g) + ',' + m(b) + ')';
  }

  function rrect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawBlueprintGrid() {
    ctx.strokeStyle = 'rgba(96,165,250,0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i <= 11; i++) {
      ctx.moveTo(i * CELL + 0.5, 0); ctx.lineTo(i * CELL + 0.5, canvas.height);
      ctx.moveTo(0, i * CELL + 0.5); ctx.lineTo(canvas.width, i * CELL + 0.5);
    }
    ctx.stroke();
  }

  // 角落格：起点（箭头）、监狱（栅栏）、免费停车场（P）、入狱（红色警示徽章）
  function drawCorner(t, x, y) {
    const cx = x + CELL / 2, cy = y + CELL / 2;
    const s = CELL;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (t.name === '起点') {
      const g = ctx.createLinearGradient(x, y, x + s, y + s);
      g.addColorStop(0, '#1e3a5f'); g.addColorStop(1, '#0f2238');
      ctx.fillStyle = g; ctx.fillRect(x + 1, y + 1, s - 2, s - 2);
      ctx.fillStyle = '#f5c451';
      ctx.beginPath();
      ctx.moveTo(cx, y + 12); ctx.lineTo(x + s - 12, cy + 4); ctx.lineTo(cx + 6, cy + 4);
      ctx.lineTo(cx + 6, y + s - 14); ctx.lineTo(cx - 6, y + s - 14); ctx.lineTo(cx - 6, cy + 4);
      ctx.lineTo(x + 12, cy + 4); ctx.closePath(); ctx.fill();
      ctx.font = 'bold 11px Noto Sans SC, sans-serif';
      ctx.fillStyle = '#fde68a';
      ctx.fillText('起点', cx, y + 9);
      ctx.fillText('+$200', cx, y + s - 9);
    } else if (t.name === '监狱') {
      ctx.fillStyle = '#1a2233'; ctx.fillRect(x + 1, y + 1, s - 2, s - 2);
      ctx.fillStyle = 'rgba(148,163,184,0.12)';
      ctx.fillRect(x + 8, y + 8, s - 16, s - 16);
      ctx.strokeStyle = '#cbd5e1'; ctx.lineWidth = 3;
      for (let k = 0; k < 5; k++) {
        const bx = x + 14 + k * 8;
        ctx.beginPath(); ctx.moveTo(bx, y + 16); ctx.lineTo(bx, y + s - 22); ctx.stroke();
      }
      ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.moveTo(x + 10, y + 16); ctx.lineTo(x + s - 10, y + 16); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x + 10, y + s - 22); ctx.lineTo(x + s - 10, y + s - 22); ctx.stroke();
      ctx.font = 'bold 11px Noto Sans SC, sans-serif';
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText('监狱', cx, y + s - 9);
    } else if (t.name === '免费停车场') {
      ctx.fillStyle = '#0f2a22'; ctx.fillRect(x + 1, y + 1, s - 2, s - 2);
      ctx.beginPath(); ctx.arc(cx, cy - 4, 17, 0, Math.PI * 2);
      ctx.fillStyle = '#10b981'; ctx.fill();
      ctx.fillStyle = '#022c22';
      ctx.font = 'bold 22px sans-serif';
      ctx.fillText('P', cx, cy - 3);
      ctx.font = 'bold 11px Noto Sans SC, sans-serif';
      ctx.fillStyle = '#6ee7b7';
      ctx.fillText('免费停车', cx, y + s - 9);
    } else if (t.name === '入狱') {
      ctx.fillStyle = '#2a0f14'; ctx.fillRect(x + 1, y + 1, s - 2, s - 2);
      ctx.save();
      ctx.shadowColor = 'rgba(239,68,68,0.9)'; ctx.shadowBlur = 14;
      ctx.fillStyle = '#ef4444';
      rrect(cx - 22, cy - 16, 44, 26, 8); ctx.fill();
      ctx.restore();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 13px Noto Sans SC, sans-serif';
      ctx.fillText('入狱', cx, cy - 3);
      ctx.fillStyle = '#fca5a5';
      ctx.font = 'bold 11px Noto Sans SC, sans-serif';
      ctx.fillText('去监狱', cx, y + s - 9);
    }
    ctx.restore();
  }

  function drawIconTile(t, x, y) {
    const cx = x + CELL / 2;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (t.kind === 'R') {
      ctx.fillStyle = '#64748b';
      rrect(cx - 12, y + 20, 24, 16, 3); ctx.fill();
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(cx - 8, y + 24, 16, 4);
    } else if (t.kind === 'U') {
      ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(cx, y + 28, 9, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx, y + 19); ctx.lineTo(cx, y + 37); ctx.stroke();
    } else if (t.kind === 'C') {
      const chance = t.deck === 'chance';
      ctx.fillStyle = chance ? '#f59e0b' : '#38bdf8';
      ctx.beginPath(); ctx.arc(cx, y + 28, 11, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#0b1220';
      ctx.font = 'bold 14px Noto Sans SC, sans-serif';
      ctx.fillText(chance ? '?' : '宝', cx, y + 29);
    } else if (t.kind === 'T') {
      ctx.fillStyle = '#fca5a5';
      ctx.font = 'bold 12px Noto Sans SC, sans-serif';
      ctx.fillText('税', cx, y + 28);
    }
    ctx.restore();
  }

  function drawBoard(st) {
    const bg = ctx.createRadialGradient(canvas.width / 2, canvas.height / 2, 60, canvas.width / 2, canvas.height / 2, canvas.width * 0.7);
    bg.addColorStop(0, '#0d1a2e'); bg.addColorStop(1, '#050912');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    drawBlueprintGrid();

    TILES.forEach((t) => {
      const [gx, gy] = tileXY(t.i);
      const x = gx * CELL, y = gy * CELL;
      const corner = t.kind === 'S';
      const g = ctx.createLinearGradient(x, y, x, y + CELL);
      g.addColorStop(0, corner ? '#16243a' : '#132038');
      g.addColorStop(1, '#0b1628');
      ctx.fillStyle = g;
      ctx.fillRect(x + 1, y + 1, CELL - 2, CELL - 2);
      ctx.strokeStyle = 'rgba(96,165,250,0.28)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 1.5, y + 1.5, CELL - 3, CELL - 3);

      if (corner) {
        drawCorner(t, x, y);
        return;
      }
      if (t.kind === 'P') {
        const band = GROUP_HEX[t.group];
        const bg2 = ctx.createLinearGradient(x, y + 1, x, y + 18);
        bg2.addColorStop(0, mixHex(band, 0.2)); bg2.addColorStop(1, band);
        ctx.fillStyle = bg2;
        ctx.fillRect(x + 1, y + 1, CELL - 2, 16);
      }
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '11px Noto Sans SC, PingFang SC, Microsoft YaHei, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      wrap(t.name, x + CELL / 2, y + (t.kind === 'P' ? 21 : 6), CELL - 8, 13);
      if (t.kind === 'P' || t.kind === 'R' || t.kind === 'U') {
        ctx.fillStyle = '#fcd34d';
        ctx.font = 'bold 10px sans-serif';
        ctx.fillText('$' + t.price, x + CELL / 2, y + CELL - 13);
      }
      if (t.kind !== 'P') drawIconTile(t, x, y);

      if (st && st.owner[t.i] >= 0) {
        ctx.fillStyle = PCOL[st.owner[t.i]];
        ctx.shadowColor = PCOL[st.owner[t.i]];
        ctx.shadowBlur = 6;
        rrect(x + CELL - 16, y + CELL - 9, 12, 7, 2); ctx.fill();
        ctx.shadowBlur = 0;
      }
      if (st && st.houses[t.i] > 0) {
        ctx.fillStyle = '#34d399';
        for (let h = 0; h < st.houses[t.i]; h++) rrect(x + 4 + h * 9, y + CELL - 6, 7, 4, 1), ctx.fill();
      }
    });

    // 中央区域：标题与骰子盒
    const cx0 = CELL, cy0 = CELL, cw = CELL * 9, ch = CELL * 9;
    const cg = ctx.createLinearGradient(cx0, cy0, cx0 + cw, cy0 + ch);
    cg.addColorStop(0, '#0f1f36'); cg.addColorStop(1, '#081426');
    ctx.fillStyle = cg;
    ctx.fillRect(cx0, cy0, cw, ch);
    ctx.strokeStyle = 'rgba(245,196,81,0.35)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(cx0 + 0.5, cy0 + 0.5, cw - 1, ch - 1);
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(245,196,81,0.5)'; ctx.shadowBlur = 16;
    ctx.fillStyle = '#fde68a';
    ctx.font = 'bold 34px Noto Sans SC, PingFang SC, sans-serif';
    ctx.fillText('大富翁', CELL * 5.5, CELL * 3.3);
    ctx.restore();
    ctx.font = '13px Noto Sans SC, PingFang SC, sans-serif';
    ctx.fillStyle = '#7dd3fc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('2 至 4 人 · 买地 · 建房 · 破产即出局', CELL * 5.5, CELL * 3.95);

    const d = rollingFaces ? rollingFaces : (st ? st.dice : [0, 0]);
    drawDie(CELL * 4.1, CELL * 4.7, CELL * 1.05, d[0]);
    drawDie(CELL * 5.85, CELL * 4.7, CELL * 1.05, d[1]);
  }

  // 立体骰子：圆角白色骰面与黑色圆点，空值显示短横线
  function drawDie(x, y, s, v) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 4;
    const g = ctx.createLinearGradient(x, y, x, y + s);
    g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#d6dde8');
    ctx.fillStyle = g;
    rrect(x, y, s, s, s * 0.2); ctx.fill();
    ctx.restore();
    if (!v) {
      ctx.fillStyle = '#64748b';
      ctx.fillRect(x + s * 0.3, y + s / 2 - 2, s * 0.4, 4);
      return;
    }
    const pips = {
      1: [[0.5, 0.5]], 2: [[0.28, 0.28], [0.72, 0.72]], 3: [[0.28, 0.28], [0.5, 0.5], [0.72, 0.72]],
      4: [[0.28, 0.28], [0.72, 0.28], [0.28, 0.72], [0.72, 0.72]],
      5: [[0.28, 0.28], [0.72, 0.28], [0.5, 0.5], [0.28, 0.72], [0.72, 0.72]],
      6: [[0.28, 0.25], [0.72, 0.25], [0.28, 0.5], [0.72, 0.5], [0.28, 0.75], [0.72, 0.75]],
    }[v];
    ctx.fillStyle = '#111827';
    pips.forEach(([px, py]) => { ctx.beginPath(); ctx.arc(x + s * px, y + s * py, s * 0.09, 0, Math.PI * 2); ctx.fill(); });
  }

  function wrap(text, cx, y, maxW, lh) {
    const chars = Array.from(text);
    let line = '';
    let row = 0;
    chars.forEach((c) => {
      const test = line + c;
      if (ctx.measureText(test).width > maxW && line) {
        if (row < 2) ctx.fillText(line, cx, y + row * lh);
        row++;
        line = c;
      } else {
        line = test;
      }
    });
    if (row < 2) ctx.fillText(line, cx, y + row * lh);
  }

  // 棋子：立体棋子造型（底座椭圆阴影 + 身体 + 圆形头部 + 白色描边）
  function drawPawn(cx, cy, color, active) {
    const s = CELL * 0.2;
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath(); ctx.ellipse(cx, cy + s * 1.05, s * 1.0, s * 0.35, 0, 0, Math.PI * 2); ctx.fill();
    ctx.shadowColor = color; ctx.shadowBlur = active ? 16 : 8;
    const body = ctx.createLinearGradient(cx - s, cy, cx + s, cy);
    body.addColorStop(0, mixHex(color, -0.35)); body.addColorStop(0.5, color); body.addColorStop(1, mixHex(color, -0.2));
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.95, cy + s * 0.9);
    ctx.quadraticCurveTo(cx, cy - s * 0.1, cx - s * 0.5, cy - s * 0.25);
    ctx.lineTo(cx + s * 0.5, cy - s * 0.25);
    ctx.quadraticCurveTo(cx, cy - s * 0.1, cx + s * 0.95, cy + s * 0.9);
    ctx.closePath(); ctx.fill();
    ctx.shadowBlur = 0;
    const head = ctx.createRadialGradient(cx - s * 0.3, cy - s * 0.85, s * 0.1, cx, cy - s * 0.6, s * 0.7);
    head.addColorStop(0, mixHex(color, 0.6)); head.addColorStop(0.6, color); head.addColorStop(1, mixHex(color, -0.4));
    ctx.fillStyle = head;
    ctx.beginPath(); ctx.arc(cx, cy - s * 0.6, s * 0.62, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = active ? '#fde68a' : 'rgba(255,255,255,0.85)';
    ctx.beginPath(); ctx.arc(cx, cy - s * 0.6, s * 0.62, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(cx - s * 0.22, cy - s * 0.82, s * 0.18, s * 0.1, -0.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.fill();
    ctx.restore();
  }

  function drawTokens() {
    if (!shown || !state) return;
    state.players.forEach((p, k) => {
      if (p.bankrupt) return;
      const [gx, gy] = tileXY(shown[k]);
      const cx = gx * CELL + CELL / 2 + OFF[k][0] * 0.6;
      const cy = gy * CELL + CELL / 2 + OFF[k][1] * 0.6 + 6;
      drawPawn(cx, cy, PCOL[k], state.turn === k && state.stage !== 'over');
    });
  }

  function face(v) {
    return v ? FACES[v - 1] : '-';
  }

  function render() {
    drawBoard(state);
    drawTokens();
    const m = mine();
    const st = state;
    const stage = st ? st.stage : '';
    const stageNames = { roll: '等待掷骰', buy: '是否购买', manage: '管理资产' };
    $('room-label').textContent = room ? room.name : '未加入房间';
    $('dot').className = 'dot' + (room ? ' on' : '');
    if (!room) $('turn').textContent = '请从大厅加入或创建房间';
    else if (members.length < 2) $('turn').textContent = '等待至少 2 名玩家加入';
    else if (!st) $('turn').textContent = '正在开始';
    else if (stage === 'over') $('turn').textContent = st.players[st.winner].name + ' 获胜！';
    else $('turn').textContent = st.players[st.turn].name + (m ? '（轮到你）' : '行动中');
    $('stage').textContent = st && stage !== 'over' ? '阶段：' + (stageNames[stage] || stage) : '';
    $('dice').textContent = rollingFaces
      ? FACES[rollingFaces[0]] + ' ' + FACES[rollingFaces[1]]
      : st ? face(st.dice[0]) + ' ' + face(st.dice[1]) : '-';
    $('dice').classList.toggle('rolling', !!rollingFaces);
    $('roll').disabled = !(m && stage === 'roll');
    $('buy').disabled = !(m && stage === 'buy' && cur(st).cash >= TILES[cur(st).pos].price);
    $('pass').disabled = !(m && stage === 'buy');
    $('end').disabled = !(m && stage === 'manage');
    const sel = $('build-select');
    sel.textContent = '';
    if (st && m && stage === 'manage') {
      TILES.forEach((t) => {
        if (canBuild(st, t.i)) sel.append(new Option(t.name + '（' + st.houses[t.i] + ' 栋，$' + t.hc + '）', String(t.i)));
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
        li.style.borderLeftColor = PCOL[k];
        if (k === st.turn && stage !== 'over') li.className = 'active';
        if (p.bankrupt) li.className = 'out';
        const head = document.createElement('div');
        head.className = 'row';
        const name = document.createElement('span');
        const sw = document.createElement('span');
        sw.className = 'swatch';
        sw.style.background = PCOL[k];
        sw.style.color = PCOL[k];
        name.append(sw, document.createTextNode(p.name + (members[k] && members[k].id === me ? '（你）' : '')));
        const cash = document.createElement('span');
        cash.textContent = '$' + p.cash;
        cash.style.color = '#fcd34d';
        head.append(name, cash);
        const sub = document.createElement('div');
        sub.className = 'muted';
        sub.textContent = '资产 $' + assets(st, k) + (p.bankrupt ? '（已破产）' : '') + (p.jail ? '（狱中）' : '');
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
    shown = st.players.map((p) => p.pos);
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
      shown = null;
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

  // Roll: animate the dice, resolve the move on the server-of-record state,
  // then hop the pawn one tile at a time before the tile action runs.
  function rollWithAnimation() {
    if (!mine() || state.stage !== 'roll') return;
    const before = clone(state);
    runDice(() => {
      const st = clone(before);
      doRoll(st);
      const landed = st.players[st.turn].pos;
      const fromPos = shown[st.turn];
      // Pawn movement is shown first; the resolved state (including the tile action) is committed after.
      const stepsTarget = fromPos === landed ? [] : [landed];
      if (stepsTarget.length === 0) {
        commit(st);
        return;
      }
      animating = true;
      hopTo(st.turn, landed, true, () => {
        animating = false;
        commit(st);
      });
    });
  }

  $('roll').addEventListener('click', rollWithAnimation);
  $('buy').addEventListener('click', () => action((st) => {
    const p = cur(st);
    const t = TILES[p.pos];
    if (st.stage !== 'buy' || p.cash < t.price) return;
    p.cash -= t.price;
    st.owner[t.i] = st.turn;
    st.stage = 'manage';
    log(st, p.name + ' 购买了 ' + t.name);
  }));
  $('pass').addEventListener('click', () => action((st) => {
    if (st.stage !== 'buy') return;
    st.stage = 'manage';
    log(st, cur(st).name + ' 放弃购买 ' + TILES[cur(st).pos].name);
  }));
  $('build').addEventListener('click', () => action((st) => {
    const i = Number($('build-select').value);
    if (st.stage !== 'manage' || !canBuild(st, i)) return;
    cur(st).cash -= TILES[i].hc;
    st.houses[i]++;
    log(st, cur(st).name + ' 在 ' + TILES[i].name + ' 建造了一栋房屋');
  }));
  $('end').addEventListener('click', () => action((st) => {
    if (st.stage !== 'manage') return;
    if (st.again && alive(st, st.turn)) {
      st.stage = 'roll';
      st.again = false;
      log(st, cur(st).name + ' 掷出双数，再掷一次');
      return;
    }
    st.turn = nextAlive(st);
    st.doubles = 0;
    st.again = false;
    st.stage = 'roll';
    log(st, cur(st).name + ' 请掷骰');
  }));
  $('reset').addEventListener('click', () => {
    if (members.length && members[0].id === me) newGame();
  });

  bus.on('open', () => { $('status').textContent = '已连接'; });
  bus.on('close', () => { $('status').textContent = '重连中'; });
  bus.on('room_joined', (m) => {
    room = m.room;
    me = m.you;
    members = room.members;
    $('status').textContent = '已加入房间';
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
    shown = null;
    lastKey = '';
    render();
  });
  bus.on('error', (m) => { $('stage').textContent = m.message; });
  bus.on('relay', (m) => {
    const d = m.data;
    if (!d || d.t !== 'sync' || !d.state) return;
    if (!isAuthorised(m.from.id, d.state)) return;
    const incoming = d.state;
    if (!shown || shown.length !== incoming.players.length) {
      shown = incoming.players.map((p) => p.pos);
    }
    // Remote clients animate the pawn move too, using the server-of-record positions.
    const movedIdx = incoming.turn;
    const beforeSame = state && state.players[movedIdx] && state.players[movedIdx].pos === incoming.players[movedIdx].pos;
    state = incoming;
    if (!animating && !beforeSame && shown) {
      animating = true;
      const k = incoming.players.findIndex((p, j) => p.pos !== shown[j]);
      if (k >= 0) {
        hopTo(k, incoming.players[k].pos, true, () => { animating = false; render(); });
      } else {
        animating = false;
        shown = incoming.players.map((p) => p.pos);
      }
    } else if (!animating) {
      shown = incoming.players.map((p) => p.pos);
    }
    render();
  });

  render();
  bus.connect().catch(() => { $('status').textContent = '离线'; });
})();
