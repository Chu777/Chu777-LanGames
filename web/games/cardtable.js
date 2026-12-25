/* 扑克牌桌引擎：斗地主、掼蛋、升级(拖拉机)共用。
 * 出牌、不出、开局通过 GameBus 中继同步；手牌由房主定向发送给每位玩家本人，
 * 其他玩家只能看到剩余张数（牌背）。 */
(function (global) {
  'use strict';

  const GAMES = {
    doudizhu: {
      name: '斗地主', seats: 3, copies: 1, deal: 17, extra: 3, landlord: true,
      types: ['single', 'pair', 'triple', 'triple1', 'triple2', 'straight', 'pairs', 'plane', 'plane1', 'plane2', 'bomb', 'rocket'],
      minStraight: 5, minPairRun: 3,
    },
    guandan: {
      name: '掼蛋', seats: 4, copies: 2, deal: 27, extra: 0, landlord: false,
      types: ['single', 'pair', 'triple', 'triple2', 'straight', 'pairs', 'bomb'],
      minStraight: 5, minPairRun: 3,
    },
    tractor: {
      name: '升级/拖拉机', seats: 4, copies: 2, deal: 25, extra: 0, landlord: false,
      types: ['single', 'pair', 'pairs'],
      minStraight: 99, minPairRun: 2,
    },
  };

  const SUIT_ORDER = { S: 0, H: 1, C: 2, D: 3, X: 4 };
  const TYPE_NAME = {
    single: '单张', pair: '对子', triple: '三张', triple1: '三带一', triple2: '三带对',
    straight: '顺子', pairs: '连对', plane: '飞机', plane1: '飞机带单', plane2: '飞机带对',
    bomb: '炸弹', rocket: '王炸',
  };

  // 点数：3..A 为 0..12，小王 13，大王 14
  function valOf(c) {
    if (c.suit === 'X') return c.rank === 'J1' ? 14 : 13;
    return Cards.RANKS.indexOf(c.rank);
  }

  // 识别牌型；无法识别返回 null。cfg 决定顺子/连对的最短长度。
  function classify(cards, cfg) {
    const n = cards.length;
    if (!n) return null;
    const cnt = new Map();
    cards.forEach((c) => { const v = valOf(c); cnt.set(v, (cnt.get(v) || 0) + 1); });
    const vals = [...cnt.keys()].sort((a, b) => a - b);
    const cs = vals.map((v) => cnt.get(v));
    const mk = (type, key, size) => ({ type: type, key: key, size: size, n: n });
    const isRun = (arr) => arr.every((v) => v < 12) && arr.every((v, i) => i === 0 || v === arr[i - 1] + 1);
    const top = vals[vals.length - 1];
    const k = vals.length;

    if (k === 1) {
      if (n === 1) return mk('single', vals[0], 1);
      if (n === 2) return mk('pair', vals[0], 1);
      if (n === 3) return mk('triple', vals[0], 1);
      return mk('bomb', vals[0], 1);
    }
    if (n === 2 && vals[0] === 13 && vals[1] === 14) return mk('rocket', 99, 1);
    if (n === 4 && cs.indexOf(3) >= 0 && cs.indexOf(1) >= 0) return mk('triple1', vals[cs.indexOf(3)], 1);
    if (n === 5 && cs.indexOf(3) >= 0 && cs.indexOf(2) >= 0) return mk('triple2', vals[cs.indexOf(3)], 1);
    if (k >= cfg.minStraight && cs.every((c) => c === 1) && isRun(vals)) return mk('straight', top, k);
    if (k >= cfg.minPairRun && cs.every((c) => c === 2) && isRun(vals)) return mk('pairs', top, k);
    if (k >= 2 && cs.every((c) => c === 3) && isRun(vals)) return mk('plane', top, k);

    // 飞机带翅膀：取连续的三张组合，剩余牌为 k 张单牌或 k 个对子
    const trip = vals.filter((v) => cnt.get(v) >= 3 && v < 12);
    for (let a = 0; a < trip.length; a++) {
      for (let len = 2; a + len <= trip.length; len++) {
        const win = trip.slice(a, a + len);
        if (!isRun(win)) break;
        const rem = new Map(cnt);
        win.forEach((v) => rem.set(v, rem.get(v) - 3));
        const restVals = [...rem.keys()].filter((v) => rem.get(v) > 0);
        const rest = restVals.reduce((s, v) => s + rem.get(v), 0);
        if (rest === len) return mk('plane1', win[len - 1], len);
        if (rest === 2 * len && restVals.every((v) => rem.get(v) % 2 === 0)) return mk('plane2', win[len - 1], len);
      }
    }
    return null;
  }

  // 是否能压过上家牌型（prev 为 null 表示领出）
  function beats(combo, prev) {
    if (!prev) return true;
    if (prev.type === 'rocket') return false;
    if (combo.type === 'rocket') return true;
    if (combo.type === 'bomb' || prev.type === 'bomb') {
      if (combo.type !== 'bomb') return false;
      if (prev.type !== 'bomb') return true;
      if (combo.n !== prev.n) return combo.n > prev.n;
      return combo.key > prev.key;
    }
    return combo.type === prev.type && combo.n === prev.n && combo.key > prev.key;
  }

  // 提示：枚举常见候选牌组（单张、对子、三张、顺子、连对、三带、炸弹、王炸）
  function candidates(hand, cfg) {
    const by = new Map();
    hand.forEach((c) => { const v = valOf(c); if (!by.has(v)) by.set(v, []); by.get(v).push(c); });
    const vs = [...by.keys()].sort((a, b) => a - b);
    const out = [];
    vs.forEach((v) => { const arr = by.get(v); for (let k = 1; k <= arr.length; k++) out.push(arr.slice(0, k)); });
    for (let s = 0; s < 12; s++) {
      for (let len = 2; s + len <= 12; len++) {
        const run = [];
        for (let i = 0; i < len; i++) run.push(s + i);
        if (len >= cfg.minStraight && run.every((v) => by.has(v))) out.push(run.map((v) => by.get(v)[0]));
        if (len >= cfg.minPairRun && run.every((v) => by.has(v) && by.get(v).length >= 2)) {
          out.push([].concat(...run.map((v) => by.get(v).slice(0, 2))));
        }
      }
    }
    vs.forEach((v) => {
      const arr = by.get(v);
      if (arr.length < 3) return;
      const base = arr.slice(0, 3);
      vs.forEach((w) => {
        if (w === v) return;
        const wa = by.get(w);
        out.push(base.concat(wa.slice(0, 1)));
        if (wa.length >= 2) out.push(base.concat(wa.slice(0, 2)));
      });
    });
    if (by.has(13) && by.has(14)) out.push([by.get(13)[0], by.get(14)[0]]);
    return out;
  }

  function sortHand(hand) {
    return hand.slice().sort((a, b) => (valOf(b) - valOf(a)) || (SUIT_ORDER[a.suit] - SUIT_ORDER[b.suit]));
  }

  // 出牌区排序：按点数权重降序（大王、小王、2、A、K...3），同点数按花色排序。
  function sortPlayed(cards) {
    return cards.slice().sort((a, b) => (valOf(b) - valOf(a)) || (SUIT_ORDER[a.suit] - SUIT_ORDER[b.suit]));
  }

  function strip(c) { return { suit: c.suit, rank: c.rank }; }

  function faceEl(c, small) {
    const label = c.suit === 'X' ? (c.rank === 'J1' ? '大王' : '小王') : c.rank;
    const red = c.suit === 'H' || c.suit === 'D' || c.rank === 'J1';
    return Cards.el({ label: label, suit: c.suit, red: red }, small ? 'small' : '');
  }

  function h(tag, cls, text) {
    const d = document.createElement(tag);
    if (cls) d.className = cls;
    if (text != null) d.textContent = text;
    return d;
  }

  function makeDeck(cfg) {
    const deck = [];
    for (let i = 0; i < cfg.copies; i++) deck.push.apply(deck, Cards.fullDeck(['J0', 'J1'], 1));
    Cards.shuffle(deck);
    deck.forEach((c, i) => { c.uid = i; });
    return deck;
  }

  function boot(gameId) {
    const cfg = GAMES[gameId];
    const app = document.getElementById('app');
    const statusEl = document.getElementById('status');
    const bus = GameBus.fromLocation(gameId);

    const S = {
      phase: 'lobby', order: [], names: {}, counts: {}, hand: [], turn: 0,
      last: null, passes: 0, plays: {}, landlord: -1, winner: -1, round: 0,
      hostId: null, members: [], selected: new Set(), notice: '请从大厅创建或加入房间',
    };
    const me = () => bus.playerId;
    const isHost = () => !!me() && me() === S.hostId;
    const myTurn = () => S.phase === 'playing' && S.order[S.turn] === me();

    function notice(t) { S.notice = t; render(); }

    function resetToLobby(msg) {
      S.phase = 'lobby'; S.order = []; S.hand = []; S.counts = {}; S.plays = {};
      S.last = null; S.passes = 0; S.selected.clear(); S.winner = -1; S.landlord = -1;
      S.notice = msg; render();
    }

    function setRoom(room) {
      S.members = room.members || [];
      S.hostId = room.host;
      S.members.forEach((m) => { S.names[m.id] = m.name; });
      if (S.phase !== 'lobby' && S.order.some((id) => !S.members.some((m) => m.id === id))) {
        return resetToLobby('有玩家离开，对局已中止，房主可重新开局');
      }
      render();
    }

    function applyStart(d) {
      S.order = d.order; S.names = d.names; S.counts = d.counts;
      S.landlord = d.landlord; S.turn = d.lead; S.last = null; S.passes = 0;
      S.plays = {}; S.winner = -1; S.phase = 'playing'; S.round = d.round;
      S.selected.clear();
      S.notice = cfg.landlord ? '地主先出牌' : '请出牌';
      render();
    }

    function finishIfEmpty(idx) {
      if (S.counts[S.order[idx]] === 0) {
        S.phase = 'over'; S.winner = idx; S.turn = idx;
        S.notice = '';
      }
    }

    function applyPlay(id, cards) {
      const idx = S.order.indexOf(id);
      if (S.phase !== 'playing' || idx < 0 || idx !== S.turn) return false;
      const combo = classify(cards, cfg);
      if (!combo || cfg.types.indexOf(combo.type) < 0) return false;
      if (!beats(combo, S.last && S.last.combo)) return false;
      S.counts[id] -= cards.length;
      S.last = { idx: idx, combo: combo };
      S.passes = 0;
      S.plays = {};
      S.plays[idx] = { cards: cards, combo: combo };
      S.turn = (idx + 1) % cfg.seats;
      finishIfEmpty(idx);
      render();
      return true;
    }

    function applyPass(id) {
      const idx = S.order.indexOf(id);
      if (S.phase !== 'playing' || idx < 0 || idx !== S.turn || !S.last) return false;
      S.plays[idx] = { pass: true };
      S.passes++;
      if (S.passes >= cfg.seats - 1) {
        // 其余人都不出，最后出牌的人重新领出
        S.turn = S.last.idx; S.last = null; S.passes = 0; S.plays = {};
      } else {
        S.turn = (idx + 1) % cfg.seats;
      }
      render();
      return true;
    }

    function startRound() {
      if (!isHost()) return notice('请房主开始对局');
      if (S.members.length !== cfg.seats) return notice('需要 ' + cfg.seats + ' 名玩家才能开局，当前 ' + S.members.length + ' 名');
      const deck = makeDeck(cfg);
      const order = S.members.map((m) => m.id);
      const landlord = cfg.landlord ? Math.floor(Math.random() * cfg.seats) : 0;
      const hands = order.map((_, i) => deck.slice(i * cfg.deal, (i + 1) * cfg.deal));
      if (cfg.landlord) {
        const bottom = deck.slice(cfg.seats * cfg.deal, cfg.seats * cfg.deal + cfg.extra);
        hands[landlord] = hands[landlord].concat(bottom);
      }
      const counts = {};
      order.forEach((id, i) => {
        counts[id] = hands[i].length;
        if (id === me()) S.hand = hands[i];
        else bus.raw({ type: 'relay', to: id, data: { kind: 'deal', hand: hands[i] } });
      });
      const names = {};
      S.members.forEach((m) => { names[m.id] = m.name; });
      const start = { kind: 'start', order: order, names: names, counts: counts, landlord: landlord, lead: landlord, round: S.round + 1 };
      bus.send(start);
      applyStart(start);
    }

    function playSelected() {
      if (!myTurn()) return notice('还没有轮到你');
      const cards = S.hand.filter((c) => S.selected.has(c.uid));
      if (!cards.length) return notice('请先点击选择要出的牌');
      const combo = classify(cards, cfg);
      if (!combo || cfg.types.indexOf(combo.type) < 0) return notice('不是合法的牌型');
      if (!beats(combo, S.last && S.last.combo)) return notice('压不过上家的牌');
      const sent = cards.map(strip);
      S.hand = S.hand.filter((c) => !S.selected.has(c.uid));
      S.selected.clear();
      bus.send({ kind: 'play', cards: sent });
      applyPlay(me(), sent);
    }

    function passTurn() {
      if (!myTurn()) return notice('还没有轮到你');
      if (!S.last) return notice('首家必须出牌');
      bus.send({ kind: 'pass' });
      applyPass(me());
    }

    function hint() {
      if (!myTurn()) return notice('还没有轮到你');
      const prev = S.last && S.last.combo;
      const cands = candidates(S.hand, cfg);
      for (let i = 0; i < cands.length; i++) {
        const combo = classify(cands[i], cfg);
        if (combo && cfg.types.indexOf(combo.type) >= 0 && beats(combo, prev)) {
          S.selected = new Set(cands[i].map((c) => c.uid));
          return notice('提示：已选中可出的 ' + TYPE_NAME[combo.type] + '（' + cands[i].length + ' 张）');
        }
      }
      notice(prev ? '没有能压过的牌，请选择不出' : '没有可出的牌');
    }

    function onRelay(m) {
      const d = m.data || {};
      const from = m.from && m.from.id;
      if (d.kind === 'deal') {
        if (from !== S.hostId) return;
        S.hand = d.hand;
        S.selected.clear();
        render();
      } else if (d.kind === 'start') {
        if (from !== S.hostId) return;
        applyStart(d);
      } else if (d.kind === 'play') {
        applyPlay(from, d.cards || []);
      } else if (d.kind === 'pass') {
        applyPass(from);
      }
    }

    function headline() {
      if (S.phase === 'lobby') return '等待玩家入座 (' + S.members.length + '/' + cfg.seats + ')';
      if (S.phase === 'over') {
        const winId = S.order[S.winner];
        const who = S.names[winId] || '未知';
        if (cfg.landlord) return (S.winner === S.landlord ? '地主胜利' : '农民胜利') + '：' + who + ' 先出完手牌';
        return '本局结束：' + who + ' 头游';
      }
      const turnId = S.order[S.turn];
      if (!S.last) return (turnId === me() ? '你' : (S.names[turnId] || '')) + ' 领出，可出任意牌型';
      return (turnId === me() ? '轮到你，需压过上家' : (S.names[turnId] || '') + ' 出牌，需压过上家');
    }

    function render() {
      const ids = S.order.length ? S.order : S.members.map((m) => m.id);
      const n = cfg.seats;
      const meIdx = Math.max(0, ids.indexOf(me()));
      const seatIdx = (rel) => (meIdx + rel) % n;
      const seatId = (rel) => ids[seatIdx(rel)];
      const nm = (id) => (id ? (S.names[id] || (S.members.find((m) => m.id === id) || {}).name || '玩家') : '空位');
      const started = S.phase !== 'lobby';

      statusEl.textContent = cfg.name + ' · ' + ({ lobby: '等待开局', playing: '对局中', over: '本局结束' })[S.phase];
      app.innerHTML = '';

      const seat = (rel) => {
        const id = seatId(rel);
        const idx = seatIdx(rel);
        const d = h('div', 'seat' + (S.phase === 'playing' && S.turn === idx ? ' active' : '') + (id ? '' : ' empty'));
        const head = h('div', 'plate-head');
        head.append(h('span', 'name', id ? nm(id) + (id === me() ? '（你）' : '') : '空位'));
        if (id && started && cfg.landlord) {
          head.append(h('span', 'role ' + (S.landlord === idx ? 'lord' : 'farmer'), S.landlord === idx ? '地主' : '农民'));
        }
        d.append(head);
        if (id && started) {
          const count = S.counts[id] || 0;
          const stack = h('div', 'fan');
          for (let i = 0; i < Math.min(count, 10); i++) stack.append(Cards.back('small'));
          d.append(stack, h('div', 'tag', '剩余 ' + count + ' 张'));
        } else if (id) {
          d.append(h('div', 'tag', id === S.hostId ? '房主' : '已入座'));
        }
        if (id && S.phase === 'playing' && S.turn === idx) d.append(h('div', 'tag turn', '出牌中'));
        return d;
      };

      const center = h('div', 'ct-center felt');
      center.append(h('div', 'play-title', headline()));
      for (let rel = 0; rel < n; rel++) {
        const idx = seatIdx(rel);
        const row = h('div', 'play-row' + (S.turn === idx && S.phase === 'playing' ? ' current' : ''));
        row.append(h('span', 'play-who', nm(seatId(rel))));
        const p = S.plays[idx];
        if (!p) row.append(h('span', 'muted', '—'));
        else if (p.pass) row.append(h('span', 'chip pass', '不出'));
        else {
          const fan = h('div', 'fan');
          sortPlayed(p.cards).forEach((c) => fan.append(faceEl(c, true)));
          row.append(fan, h('span', 'chip', TYPE_NAME[p.combo.type]));
        }
        center.append(row);
      }

      const table = h('div', 'ct-table');
      // 布局：底部为自己；n=4 时顶部为对家；左右为上下家。n=3 时左右各一名对手。
      const top = h('div', 'ct-top');
      if (n === 4) top.append(seat(2));
      const left = h('div', 'ct-left');
      left.append(seat(n === 4 ? 3 : 2));
      const right = h('div', 'ct-right');
      right.append(seat(1));
      if (n === 4) table.append(top);
      const mid = h('div', 'ct-mid');
      mid.append(left, center, right);
      table.append(mid);
      app.append(table);

      const bottom = h('div', 'ct-hand');
      const seatMe = h('div', 'seat me' + (myTurn() ? ' active' : ''));
      const mh = h('div', 'plate-head');
      mh.append(h('span', 'name', '你的手牌 ' + S.hand.length + ' 张'));
      mh.append(h('span', 'tag turn', myTurn() ? '轮到你' : (started && S.phase === 'playing' ? '等待他人出牌' : '')));
      seatMe.append(mh);
      const hand = h('div', 'hand');
      if (!S.hand.length) hand.append(h('div', 'muted', started ? '' : '等待房主开局发牌'));
      sortHand(S.hand).forEach((c) => {
        const f = faceEl(c, false);
        if (S.selected.has(c.uid)) f.classList.add('sel');
        f.onclick = () => {
          if (S.selected.has(c.uid)) S.selected.delete(c.uid); else S.selected.add(c.uid);
          render();
        };
        hand.append(f);
      });
      seatMe.append(hand);

      const controls = h('div', 'controls');
      const btn = (text, cls, disabled, fn) => {
        const b = h('button', 'btn ' + (cls || ''), text);
        b.disabled = !!disabled;
        b.onclick = fn;
        return b;
      };
      controls.append(
        btn('出牌', 'primary', !myTurn() || !S.selected.size, playSelected),
        btn('不出 / 过', '', !myTurn() || !S.last, passTurn),
        btn('提示', '', !myTurn(), hint),
        btn('清空选择', '', !S.selected.size, () => { S.selected.clear(); render(); }),
      );
      if (S.phase === 'lobby' || S.phase === 'over') {
        const canStart = isHost() && S.members.length === cfg.seats;
        const label = S.phase === 'over' ? '新对局' : '开始对局';
        const txt = !isHost() ? '等待房主开局' : (S.members.length !== cfg.seats ? '等待玩家 ' + S.members.length + '/' + cfg.seats : label);
        controls.append(btn(txt, 'primary', !canStart, startRound));
      }
      seatMe.append(controls);
      seatMe.append(h('div', 'msg', S.notice || ''));
      bottom.append(seatMe);
      app.append(bottom);
      if (cfg.landlord) {
        app.append(h('div', 'muted rule', cfg.name + '规则：' + '随机地主，地主先出，底牌三张归地主。'));
      }
    }

    bus.on('room_joined', (m) => setRoom(m.room));
    bus.on('room_updated', (m) => setRoom(m.room));
    bus.on('player_left', (m) => {
      if (S.phase === 'playing' && S.order.indexOf(m.id) >= 0) resetToLobby('玩家离开，对局已中止');
      else render();
    });
    bus.on('relay', onRelay);
    bus.on('error', (m) => notice(m.message || '服务器错误'));
    bus.on('close', () => notice('与服务器断开，正在重连…'));
    bus.on('open', () => notice(S.notice));
    bus.connect().catch(() => notice('无法连接服务器'));
    render();
  }

  global.CardTable = { GAMES: GAMES, classify: classify, beats: beats, candidates: candidates, boot: boot, valOf: valOf };
})(window);
