/* 斗地主引擎（解耦模块）：叫抢地主、炸弹/王炸/春天倍数、60 秒出牌计时、5 局积分赛。
 * 房主为权威：持有完整牌局与手牌，广播公开快照；每位玩家手牌仅通过定向中继发给本人。
 * 依赖：../../sdk.js (GameBus)、../cards.js (Cards)。 */
(function (global) {
  'use strict';

  const SEATS = 3;
  const DEAL = 17;
  const TURN_MS = 60000;
  const MAX_ROUNDS = 5;
  const SUIT_ORDER = { S: 0, H: 1, C: 2, D: 3, X: 4 };
  const TYPE_NAME = {
    single: '单张', pair: '对子', triple: '三张', triple1: '三带一', triple2: '三带对',
    straight: '顺子', pairs: '连对', plane: '飞机', plane1: '飞机带单', plane2: '飞机带对',
    four2: '四带二', four2pair: '四带二对',
    bomb: '炸弹', rocket: '王炸',
  };

  // 点数：3..A 为 0..12，小王 13，大王 14；2 为 12（不能参与顺子/连对/飞机）
  function valOf(c) {
    if (c.suit === 'X') return c.rank === 'J1' ? 14 : 13;
    return Cards.RANKS.indexOf(c.rank);
  }
  const keyOf = (c) => c.suit + c.rank;
  const strip = (c) => ({ suit: c.suit, rank: c.rank });
  const cmpDesc = (a, b) => (valOf(b) - valOf(a)) || (SUIT_ORDER[a.suit] - SUIT_ORDER[b.suit]);

  // 识别牌型，返回 { type, key, len, n }；无法识别返回 null。key 为比较点数，len 为组数。
  function classify(cards) {
    const n = cards.length;
    if (!n) return null;
    const cnt = new Map();
    cards.forEach((c) => { const v = valOf(c); cnt.set(v, (cnt.get(v) || 0) + 1); });
    const vals = [...cnt.keys()].sort((a, b) => a - b);
    const k = vals.length;
    const cs = vals.map((v) => cnt.get(v));
    const mk = (type, key, len) => ({ type: type, key: key, len: len, n: n });
    const consec = (arr) => arr.every((v, i) => i === 0 || v === arr[i - 1] + 1);

    if (n === 2 && k === 2 && vals[0] === 13 && vals[1] === 14) return mk('rocket', 99, 1);
    if (k === 1) {
      if (n === 1) return mk('single', vals[0], 1);
      if (n === 2) return mk('pair', vals[0], 1);
      if (n === 3) return mk('triple', vals[0], 1);
      if (n === 4) return mk('bomb', vals[0], 1);
      return null;
    }
    if (n === 4 && k === 2 && cs.indexOf(3) >= 0) return mk('triple1', vals[cs.indexOf(3)], 1);
    if (n === 5 && k === 2 && cs.indexOf(3) >= 0 && cs.indexOf(2) >= 0) return mk('triple2', vals[cs.indexOf(3)], 1);

    const plain = vals.every((v) => v < 12) && consec(vals);
    if (plain && k >= 5 && cs.every((c) => c === 1)) return mk('straight', vals[k - 1], k);
    if (plain && k >= 3 && cs.every((c) => c === 2)) return mk('pairs', vals[k - 1], k);
    if (plain && k >= 2 && cs.every((c) => c === 3)) return mk('plane', vals[k - 1], k);

    // 飞机带翅膀：n = 4L 为带单张，n = 5L 为带对子
    const trips = vals.filter((v) => cnt.get(v) >= 3 && v < 12);
    const options = [['plane1', n / 4], ['plane2', n / 5]];
    for (let o = 0; o < options.length; o++) {
      const type = options[o][0];
      const L = options[o][1];
      if (!Number.isInteger(L) || L < 2) continue;
      for (let a = 0; a + L <= trips.length; a++) {
        const win = trips.slice(a, a + L);
        if (!consec(win)) continue;
        const rest = new Map(cnt);
        win.forEach((v) => rest.set(v, rest.get(v) - 3));
        if (type === 'plane2' && !Array.from(rest.values()).every((x) => x % 2 === 0)) continue;
        return mk(type, win[L - 1], L);
      }
    }

    // 四带二：四带二单（6 张，四张 + 任意两张）、四带二对（8 张，四张 + 两对）。
    // 与飞机不冲突（四带二只有一个 >=3 张的点数，凑不出两组连续三张）。
    // 四带二不是炸弹，比较走 beats 的同型比 key，炸弹/王炸仍可压它。
    const quad = vals.find((v) => cnt.get(v) === 4);
    if (quad !== undefined && vals.filter((v) => cnt.get(v) === 4).length === 1) {
      if (n === 6) return mk('four2', quad, 1);
      if (n === 8 && vals.every((v) => v === quad || cnt.get(v) === 2)) return mk('four2pair', quad, 1);
    }
    return null;
  }

  // 能否压过上家牌型（prev 为 null 表示领出）
  function beats(c, p) {
    if (!p) return true;
    if (p.type === 'rocket') return false;
    if (c.type === 'rocket') return true;
    const cb = c.type === 'bomb';
    const pb = p.type === 'bomb';
    if (cb || pb) {
      if (!cb) return false;
      if (!pb) return true;
      return c.key > p.key;
    }
    return c.type === p.type && c.n === p.n && c.key > p.key;
  }

  // 从 arr 中取 k 个的全部组合（保持原顺序，靠前组合即较小翅膀）
  function choose(arr, k) {
    if (k === 0) return [[]];
    if (arr.length < k) return [];
    const out = [];
    const cur = [];
    (function rec(i) {
      if (cur.length === k) { out.push(cur.slice()); return; }
      for (let j = i; j <= arr.length - (k - cur.length); j++) {
        cur.push(arr[j]);
        rec(j + 1);
        cur.pop();
      }
    })(0);
    return out;
  }

  // 提示候选：单张、对子、三张、炸弹、顺子、连对、飞机（含带单/带对翅膀）、
  // 三带一/三带对、四带二单/四带二对、王炸
  function candidates(hand) {
    const by = new Map();
    hand.forEach((c) => { const v = valOf(c); if (!by.has(v)) by.set(v, []); by.get(v).push(c); });
    const vs = [...by.keys()].sort((a, b) => a - b);
    const out = [];
    vs.forEach((v) => { const arr = by.get(v); for (let k = 1; k <= arr.length; k++) out.push(arr.slice(0, k)); });
    for (let s = 0; s < 12; s++) {
      for (let len = 3; s + len <= 12; len++) {
        const run = [];
        for (let i = 0; i < len; i++) run.push(s + i);
        if (run.every((v) => by.has(v))) out.push(run.map((v) => by.get(v)[0]));
        if (run.every((v) => by.has(v) && by.get(v).length >= 2)) out.push([].concat(...run.map((v) => by.get(v).slice(0, 2))));
        if (run.every((v) => by.has(v) && by.get(v).length >= 3)) out.push([].concat(...run.map((v) => by.get(v).slice(0, 3))));
      }
    }
    // 飞机（2 组起）及带翅膀：翅膀从扣掉每组三张后的余牌里取，单张取 L 张、对子取 L 对
    for (let s = 0; s < 12; s++) {
      for (let len = 2; s + len <= 12; len++) {
        const run = [];
        for (let i = 0; i < len; i++) run.push(s + i);
        if (!run.every((v) => by.has(v) && by.get(v).length >= 3)) continue;
        const body = [].concat(...run.map((v) => by.get(v).slice(0, 3)));
        out.push(body);
        const used = new Set(body.map(keyOf));
        const rest = hand.filter((c) => !used.has(keyOf(c))).sort((a, b) => valOf(a) - valOf(b));
        choose(rest, len).forEach((wing) => out.push(body.concat(wing)));
        const restBy = new Map();
        rest.forEach((c) => { const v = valOf(c); if (!restBy.has(v)) restBy.set(v, []); restBy.get(v).push(c); });
        const pairVals = [...restBy.keys()].filter((v) => restBy.get(v).length >= 2).sort((a, b) => a - b);
        choose(pairVals, len).forEach((pv) => {
          out.push(body.concat([].concat(...pv.map((v) => restBy.get(v).slice(0, 2)))));
        });
      }
    }
    vs.forEach((v) => {
      const arr = by.get(v);
      if (arr.length < 3) return;
      vs.forEach((w) => {
        if (w === v) return;
        const wa = by.get(w);
        out.push(arr.slice(0, 3).concat(wa.slice(0, 1)));
        if (wa.length >= 2) out.push(arr.slice(0, 3).concat(wa.slice(0, 2)));
      });
    });
    // 四带二：四张 + 任意两张 / 两对
    vs.forEach((v) => {
      const arr = by.get(v);
      if (arr.length !== 4) return;
      const rest = hand.filter((c) => valOf(c) !== v).sort((a, b) => valOf(a) - valOf(b));
      choose(rest, 2).forEach((wing) => out.push(arr.concat(wing)));
      const pairVals = vs.filter((w) => w !== v && by.get(w).length >= 2);
      choose(pairVals, 2).forEach((pv) => {
        out.push(arr.concat([].concat(...pv.map((w) => by.get(w).slice(0, 2)))));
      });
    });
    if (by.has(13) && by.has(14)) out.push([by.get(13)[0], by.get(14)[0]]);
    // 去重（同一组牌可能由多条生成路径产生）
    const seen = new Set();
    return out.filter((cand) => {
      const k = cand.map(keyOf).sort().join(',');
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  function h(tag, cls, text) {
    const d = document.createElement(tag);
    if (cls) d.className = cls;
    if (text != null) d.textContent = text;
    return d;
  }

  function faceEl(c, small) {
    const label = c.suit === 'X' ? (c.rank === 'J1' ? '大王' : '小王') : c.rank;
    const red = c.suit === 'H' || c.suit === 'D' || c.rank === 'J1';
    return Cards.el({ label: label, suit: c.suit, red: red }, small ? 'small' : '');
  }

  function boot() {
    const app = document.getElementById('app');
    const statusEl = document.getElementById('status');
    const bus = GameBus.fromLocation('doudizhu');
    const me = () => bus.playerId;
    const isHost = () => !!me() && me() === S.hostId;

    // 公开状态（所有人同步，由房主广播）
    const S = {
      phase: 'lobby', order: [], names: {}, counts: {}, landlord: -1,
      bidFirst: 0, bidTurn: -1, bidLog: [], bidMax: 0, bidMaxIdx: -1, bidCount: 0,
      bottom: [], bombs: 0, turn: -1, last: null, plays: {}, passes: 0, playCount: [0, 0, 0],
      roundIndex: 0, totals: {}, lastResult: null, info: '', deadline: 0,
      // 本地状态
      hostId: null, members: [], hand: [], selected: new Set(), notice: '请从大厅创建或加入房间',
    };
    let hands = {};        // 仅房主持有：每位玩家的完整手牌
    let bottomCards = [];  // 仅房主持有：底牌，地主确定后公开
    let timer = null;

    function notice(t) { S.notice = t; render(); }

    function snapshot() {
      return {
        phase: S.phase, order: S.order, names: S.names, counts: S.counts, landlord: S.landlord,
        bidFirst: S.bidFirst, bidTurn: S.bidTurn, bidLog: S.bidLog, bidMax: S.bidMax, bidMaxIdx: S.bidMaxIdx,
        bidCount: S.bidCount, bottom: S.bottom, bombs: S.bombs, turn: S.turn, last: S.last, plays: S.plays,
        passes: S.passes, playCount: S.playCount, roundIndex: S.roundIndex, totals: S.totals,
        lastResult: S.lastResult, info: S.info,
        remainMs: S.deadline ? Math.max(0, S.deadline - Date.now()) : 0,
      };
    }

    function applySnapshot(snap) {
      Object.assign(S, snap);
      S.deadline = (snap.phase === 'bidding' || snap.phase === 'playing') ? Date.now() + (snap.remainMs || 0) : 0;
      if (S.phase === 'lobby') S.selected.clear();
      render();
    }

    // 房主：广播公开快照并本地渲染
    function publish() {
      bus.send({ kind: 'state', snap: snapshot() });
      render();
    }

    // 房主：状态变化后重置计时器并广播
    function commit() {
      armTimer();
      publish();
    }

    function armTimer() {
      clearTimeout(timer);
      timer = null;
      if (!isHost()) return;
      if (S.phase === 'bidding' || S.phase === 'playing') {
        S.deadline = Date.now() + TURN_MS;
        timer = setTimeout(onTimeout, TURN_MS);
      } else {
        S.deadline = 0;
      }
    }

    // 超时：叫分记为不叫；出牌时领出则自动出最小单张，否则自动不出
    function onTimeout() {
      timer = null;
      if (!isHost()) return;
      if (S.phase === 'bidding') {
        bidAct(S.bidTurn, 0);
      } else if (S.phase === 'playing') {
        const id = S.order[S.turn];
        if (!S.last) {
          const hand = hands[id] || [];
          const low = hand.slice().sort((a, b) => valOf(a) - valOf(b) || (SUIT_ORDER[a.suit] - SUIT_ORDER[b.suit]))[0];
          const res = low && resolvePlay(id, [low], null);
          if (res) doPlay(S.turn, id, res); else doPass(S.turn);
        } else {
          doPass(S.turn);
        }
      } else {
        return;
      }
      commit();
    }

    function pushHand(id) {
      if (id === me()) { S.hand = (hands[id] || []).slice(); return; }
      bus.raw({ type: 'relay', to: id, data: { kind: 'hand', hand: hands[id] || [] } });
    }

    function dealAll() {
      const deck = Cards.shuffle(Cards.fullDeck(['J0', 'J1'], 1));
      hands = {};
      S.order.forEach((id, i) => { hands[id] = deck.slice(i * DEAL, (i + 1) * DEAL); });
      bottomCards = deck.slice(SEATS * DEAL);
      S.order.forEach(pushHand);
    }

    function startBidding() {
      S.phase = 'bidding'; S.landlord = -1; S.bidTurn = S.bidFirst; S.bidLog = []; S.bidMax = 0;
      S.bidMaxIdx = -1; S.bidCount = 0; S.bottom = []; S.bombs = 0; S.turn = -1; S.last = null;
      S.plays = {}; S.passes = 0; S.playCount = [0, 0, 0];
    }

    // 叫分：依次每人一次，可抢叫；出 3 分或三人都行动后结束
    function bidAct(idx, bid) {
      S.bidLog.push({ idx: idx, bid: bid });
      S.bidCount++;
      if (bid > S.bidMax) { S.bidMax = bid; S.bidMaxIdx = idx; }
      if (S.bidMax === 3 || S.bidCount === SEATS) return endBidding();
      S.bidTurn = (idx + 1) % SEATS;
    }

    function endBidding() {
      if (S.bidMaxIdx < 0) {
        S.info = '无人叫地主，重新发牌';
        S.bidFirst = (S.bidFirst + 1) % SEATS;
        dealAll();
        return startBidding();
      }
      S.landlord = S.bidMaxIdx;
      const L = S.order[S.landlord];
      hands[L] = hands[L].concat(bottomCards);
      S.counts[L] = hands[L].length;
      S.bottom = bottomCards.map(strip);
      S.info = '';
      S.phase = 'playing';
      S.turn = S.landlord;
      S.last = null; S.plays = {}; S.passes = 0;
      pushHand(L);
    }

    // 房主：校验出牌是否在该玩家手中、牌型合法且能压过上家
    function resolvePlay(id, cards, prev) {
      const pool = (hands[id] || []).slice();
      const real = [];
      for (let i = 0; i < cards.length; i++) {
        const c = cards[i];
        if (!c || typeof c.suit !== 'string' || typeof c.rank !== 'string') return null;
        const j = pool.findIndex((x) => keyOf(x) === keyOf(c));
        if (j < 0) return null;
        real.push(pool.splice(j, 1)[0]);
      }
      if (!real.length) return null;
      const combo = classify(real);
      if (!combo || !beats(combo, prev)) return null;
      return { real: real, pool: pool, combo: combo };
    }

    function doPlay(idx, id, res) {
      hands[id] = res.pool;
      S.counts[id] = res.pool.length;
      S.playCount[idx]++;
      if (res.combo.type === 'bomb' || res.combo.type === 'rocket') S.bombs++;
      S.last = { idx: idx, combo: res.combo };
      S.plays = {};
      S.plays[idx] = { cards: res.real.map(strip), combo: res.combo };
      S.passes = 0;
      pushHand(id);
      if (!res.pool.length) return finishRound(idx);
      S.turn = (idx + 1) % SEATS;
    }

    function doPass(idx) {
      S.plays[idx] = { pass: true };
      S.passes++;
      if (S.passes >= SEATS - 1) {
        S.turn = S.last.idx;
        S.last = null;
        S.passes = 0;
        S.plays = {};
      } else {
        S.turn = (idx + 1) % SEATS;
      }
    }

    // 结算：底分 × 2^炸弹数 × (春天或反春天 ? 2 : 1)；地主胜each农民 -unit，地主 +2unit；反之亦然
    function finishRound(winIdx) {
      const L = S.landlord;
      const win = winIdx === L;
      const spring = win && [0, 1, 2].filter((i) => i !== L).every((i) => S.playCount[i] === 0);
      const anti = !win && S.playCount[L] === 1;
      const mult = (spring || anti ? 2 : 1) * Math.pow(2, S.bombs);
      const unit = S.bidMax * mult;
      const deltas = {};
      S.order.forEach((id, i) => {
        if (i === L) deltas[id] = win ? 2 * unit : -2 * unit;
        else deltas[id] = win ? -unit : unit;
      });
      S.order.forEach((id) => { S.totals[id] = (S.totals[id] || 0) + deltas[id]; });
      S.lastResult = {
        roundIndex: S.roundIndex, winnerSide: win ? '地主' : '农民', spring: spring, antiSpring: anti,
        bid: S.bidMax, bombs: S.bombs, multiplier: mult, unit: unit, deltas: deltas,
      };
      S.phase = 'over';
      S.turn = winIdx;
      S.last = null;
    }

    function clearMatch(msg) {
      clearTimeout(timer);
      timer = null;
      S.phase = 'lobby'; S.order = []; S.counts = {}; S.landlord = -1; S.bidTurn = -1; S.bidLog = [];
      S.bidMax = 0; S.bidMaxIdx = -1; S.bidCount = 0; S.bottom = []; S.bombs = 0; S.turn = -1; S.last = null;
      S.plays = {}; S.passes = 0; S.playCount = [0, 0, 0]; S.roundIndex = 0; S.totals = {};
      S.lastResult = null; S.info = msg || ''; S.deadline = 0; S.hand = []; S.selected.clear();
      hands = {}; bottomCards = [];
    }

    function startRound() {
      if (!isHost()) return notice('请房主开始对局');
      if (S.members.length !== SEATS) return notice('需要 ' + SEATS + ' 名玩家才能开局，当前 ' + S.members.length + ' 名');
      if (S.phase === 'bidding' || S.phase === 'playing') return;
      if (S.phase === 'over' && S.roundIndex >= MAX_ROUNDS) { S.roundIndex = 0; S.totals = {}; }
      S.roundIndex++;
      S.order = S.members.map((m) => m.id);
      S.names = {};
      S.members.forEach((m) => { S.names[m.id] = m.name; });
      S.counts = {};
      S.order.forEach((id) => { S.counts[id] = DEAL; if (S.totals[id] === undefined) S.totals[id] = 0; });
      S.lastResult = null; S.info = '';
      S.bidFirst = Math.floor(Math.random() * SEATS);
      dealAll();
      startBidding();
      commit();
    }

    // 房主：处理任一玩家的动作（本人动作直接调用，他人动作经中继到达）
    function hostAct(from, act) {
      if (!isHost() || !act) return;
      const reject = (msg) => {
        if (from === me()) notice(msg);
        else bus.raw({ type: 'relay', to: from, data: { kind: 'reject', msg: msg } });
      };
      const idx = S.order.indexOf(from);
      if (idx < 0) return;
      if (S.phase === 'bidding') {
        if (idx !== S.bidTurn || act.kind !== 'bid') return reject('还没有轮到你叫分');
        const bid = Math.floor(Number(act.value));
        if (!(bid >= 0 && bid <= 3) || (bid > 0 && bid <= S.bidMax)) return reject('叫分无效，需高于当前最高分');
        bidAct(idx, bid);
      } else if (S.phase === 'playing') {
        if (idx !== S.turn) return reject('还没有轮到你');
        if (act.kind === 'pass') {
          if (!S.last) return reject('首家必须出牌');
          doPass(idx);
        } else if (act.kind === 'play') {
          const res = resolvePlay(from, Array.isArray(act.cards) ? act.cards : [], S.last ? S.last.combo : null);
          if (!res) return reject('出牌不合法或压不过上家');
          doPlay(idx, from, res);
        } else {
          return;
        }
      } else {
        return reject('当前不能出牌');
      }
      commit();
    }

    function sendAct(act) {
      if (isHost()) return hostAct(me(), act);
      if (!S.hostId) return notice('未找到房主');
      bus.raw({ type: 'relay', to: S.hostId, data: { kind: 'act', act: act } });
    }

    function playSelected() {
      if (S.phase !== 'playing' || S.order[S.turn] !== me()) return notice('还没有轮到你');
      const cards = S.hand.filter((c) => S.selected.has(keyOf(c))).map(strip);
      if (!cards.length) return notice('请先点击选择要出的牌');
      const combo = classify(cards);
      if (!combo) return notice('不是合法的牌型');
      if (!beats(combo, S.last ? S.last.combo : null)) return notice('压不过上家的牌');
      S.selected.clear();
      sendAct({ kind: 'play', cards: cards });
    }

    function passTurn() {
      if (S.phase !== 'playing' || S.order[S.turn] !== me()) return notice('还没有轮到你');
      if (!S.last) return notice('首家必须出牌');
      sendAct({ kind: 'pass' });
    }

    function hint() {
      if (S.phase !== 'playing' || S.order[S.turn] !== me()) return notice('还没有轮到你');
      const prev = S.last ? S.last.combo : null;
      const cands = candidates(S.hand);
      // 先找普通牌型（含飞机带翅膀、四带二），实在没有才提示炸弹/王炸，避免浪费炸弹
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < cands.length; i++) {
          const combo = classify(cands[i]);
          if (!combo || !beats(combo, prev)) continue;
          const isBomb = combo.type === 'bomb' || combo.type === 'rocket';
          if ((pass === 0) === isBomb) continue;
          S.selected = new Set(cands[i].map(keyOf));
          return notice('提示：已选中可出的' + TYPE_NAME[combo.type] + '（' + cands[i].length + ' 张）');
        }
      }
      notice(prev ? '没有能压过的牌，请选择不出' : '没有可出的牌');
    }

    function setRoom(room) {
      S.members = room.members || [];
      S.hostId = room.host;
      S.members.forEach((m) => { S.names[m.id] = m.name; });
      if (S.phase !== 'lobby' && S.order.some((id) => !S.members.some((m) => m.id === id))) {
        clearMatch('有玩家离开，对局已中止，房主可重新开局');
        if (isHost()) publish(); else render();
        return;
      }
      render();
    }

    function onRelay(m) {
      const d = m.data || {};
      const from = m.from && m.from.id;
      if (d.kind === 'state') {
        if (from !== S.hostId || isHost()) return;
        applySnapshot(d.snap || {});
      } else if (d.kind === 'hand') {
        if (from !== S.hostId) return;
        S.hand = d.hand || [];
        render();
      } else if (d.kind === 'act') {
        if (isHost()) hostAct(from, d.act);
      } else if (d.kind === 'reject') {
        if (from === S.hostId) notice(d.msg || '操作无效');
      }
    }

    function nm(id) {
      if (!id) return '空位';
      return S.names[id] || (S.members.find((x) => x.id === id) || {}).name || '玩家';
    }

    function headline() {
      if (S.phase === 'lobby') return '等待玩家入座 (' + S.members.length + '/' + SEATS + ')';
      if (S.phase === 'bidding') {
        const id = S.order[S.bidTurn];
        return id === me() ? '轮到你叫分' + (S.bidMax ? '（可抢地主）' : '') : nm(id) + ' 叫分中';
      }
      if (S.phase === 'over') {
        const r = S.lastResult;
        if (!r) return '本局结束';
        return r.winnerSide + '胜利' + (r.spring ? '（春天）' : '') + (r.antiSpring ? '（反春天）' : '');
      }
      const turnId = S.order[S.turn];
      if (!S.last) return (turnId === me() ? '你' : nm(turnId)) + ' 领出，可出任意牌型';
      return turnId === me() ? '轮到你，需压过上家' : nm(turnId) + ' 出牌，需压过上家';
    }

    function render() {
      const ids = S.order.length ? S.order : S.members.map((m) => m.id);
      const meIdx = Math.max(0, ids.indexOf(me()));
      const at = (rel) => (meIdx + rel) % SEATS;
      const started = S.phase !== 'lobby';
      const active = S.phase === 'bidding' || S.phase === 'playing';
      const actorIdx = S.phase === 'bidding' ? S.bidTurn : S.turn;
      const secs = active && S.deadline ? Math.max(0, Math.ceil((S.deadline - Date.now()) / 1000)) : 0;
      S.selected = new Set(Array.from(S.selected).filter((k) => S.hand.some((c) => keyOf(c) === k)));

      statusEl.textContent = '斗地主 · ' + ({ lobby: '等待开局', bidding: '叫地主', playing: '对局中', over: '本局结束' })[S.phase] +
        (S.roundIndex ? ' · 第 ' + S.roundIndex + '/' + MAX_ROUNDS + ' 局' : '');
      app.innerHTML = '';

      const seat = (rel) => {
        const idx = at(rel);
        const id = ids[idx];
        const d = h('div', 'seat' + (active && actorIdx === idx ? ' active' : '') + (id ? '' : ' empty'));
        const head = h('div', 'plate-head');
        head.append(h('span', 'name', id ? nm(id) + (id === me() ? '（你）' : '') : '空位'));
        if (id && started && S.landlord >= 0) {
          head.append(h('span', 'role ' + (S.landlord === idx ? 'lord' : 'farmer'), S.landlord === idx ? '地主' : '农民'));
        }
        d.append(head);
        if (id && started) {
          const count = S.counts[id] || 0;
          const fan = h('div', 'fan');
          for (let i = 0; i < Math.min(count, 10); i++) fan.append(Cards.back('small'));
          d.append(fan, h('div', 'tag', '剩余 ' + count + ' 张'));
        } else if (id) {
          d.append(h('div', 'tag', id === S.hostId ? '房主' : '已入座'));
        }
        if (id && active && actorIdx === idx) {
          d.append(h('div', 'tag turn', (S.phase === 'bidding' ? '叫分中 ' : '出牌中 ') + secs + 's'));
        }
        return d;
      };

      const center = h('div', 'ct-center felt');
      if (S.roundIndex) center.append(h('div', 'play-title', '第 ' + S.roundIndex + ' / ' + MAX_ROUNDS + ' 局'));
      center.append(h('div', 'play-title', headline()));
      if (S.phase === 'bidding' && S.bidLog.length) {
        center.append(h('div', 'muted', S.bidLog.map((b) => nm(ids[b.idx]) + (b.bid ? ' 叫 ' + b.bid + ' 分' : ' 不叫')).join('  ·  ')));
      }
      if (S.bottom.length) {
        const bot = h('div', 'fan');
        bot.append(h('span', 'muted', '底牌 '));
        S.bottom.forEach((c) => bot.append(faceEl(c, true)));
        center.append(bot);
      }
      if (started) {
        const mult = S.lastResult && S.phase === 'over' ? S.lastResult.multiplier : (S.bidMax ? Math.pow(2, S.bombs) : 0);
        center.append(h('div', 'muted', '底分 ' + (S.bidMax || '-') + ' ｜ 炸弹/王炸 ' + S.bombs + ' 次 ｜ 当前倍数 ×' + mult));
      }
      for (let rel = 0; rel < SEATS; rel++) {
        const idx = at(rel);
        const row = h('div', 'play-row' + (S.turn === idx && S.phase === 'playing' ? ' current' : ''));
        row.append(h('span', 'play-who', nm(ids[idx])));
        const p = S.plays[idx];
        if (!p) row.append(h('span', 'muted', '—'));
        else if (p.pass) row.append(h('span', 'chip pass', '不出'));
        else {
          const fan = h('div', 'fan');
          p.cards.slice().sort(cmpDesc).forEach((c) => fan.append(faceEl(c, true)));
          row.append(fan, h('span', 'chip', TYPE_NAME[p.combo.type]));
        }
        center.append(row);
      }
      if (S.lastResult && S.phase === 'over') {
        const r = S.lastResult;
        center.append(h('div', 'muted', '第 ' + r.roundIndex + ' 局结算：底分 ' + r.bid + ' × 倍数 ' + r.multiplier + ' = 单位 ' + r.unit +
          '（' + S.order.map((id) => nm(id) + ' ' + fmt(r.deltas[id])).join('，') + '）'));
      }

      const table = h('div', 'ct-table');
      const left = h('div', 'ct-left');
      left.append(seat(2));
      const right = h('div', 'ct-right');
      right.append(seat(1));
      const mid = h('div', 'ct-mid');
      mid.append(left, center, right);
      table.append(mid);
      app.append(table);

      const board = h('div', 'muted rule');
      const boardIds = ids.length ? ids : S.members.map((m) => m.id);
      if (boardIds.length && (S.roundIndex || S.phase !== 'lobby')) {
        board.textContent = '累计积分：' + boardIds.map((id) => nm(id) + ' ' + fmt(S.totals[id] || 0)).join('，');
        app.append(board);
      }
      if (S.phase === 'over' && S.roundIndex >= MAX_ROUNDS) {
        const rank = h('div', 'rules');
        rank.append(h('div', 'play-title', '最终排行榜（5 局）'));
        boardIds.slice().sort((a, b) => (S.totals[b] || 0) - (S.totals[a] || 0)).forEach((id, i) => {
          rank.append(h('div', 'muted', (i + 1) + '. ' + nm(id) + '  ' + fmt(S.totals[id] || 0)));
        });
        app.append(rank);
      }

      const bottom = h('div', 'ct-hand');
      const seatMe = h('div', 'seat me' + (S.phase === 'playing' && S.order[S.turn] === me() ? ' active' : ''));
      const mh = h('div', 'plate-head');
      mh.append(h('span', 'name', '你的手牌 ' + S.hand.length + ' 张'));
      const myPlay = S.phase === 'playing' && S.order[S.turn] === me();
      const myBid = S.phase === 'bidding' && S.order[S.bidTurn] === me();
      mh.append(h('span', 'tag turn', myPlay || myBid ? '轮到你 ' + secs + 's' : (active ? '等待他人' : '')));
      seatMe.append(mh);
      const hand = h('div', 'hand');
      if (!S.hand.length) hand.append(h('div', 'muted', started ? '' : '等待房主开局发牌'));
      S.hand.slice().sort(cmpDesc).forEach((c) => {
        const f = faceEl(c, false);
        const k = keyOf(c);
        if (S.selected.has(k)) f.classList.add('sel');
        f.onclick = () => {
          if (S.selected.has(k)) S.selected.delete(k); else S.selected.add(k);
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
      if (myBid) {
        controls.append(btn('不叫', '', false, () => sendAct({ kind: 'bid', value: 0 })));
        [1, 2, 3].forEach((v) => controls.append(btn((S.bidMax ? '抢 ' : '叫 ') + v + ' 分', 'primary', v <= S.bidMax, () => sendAct({ kind: 'bid', value: v }))));
      }
      if (myPlay) {
        controls.append(
          btn('出牌', 'primary', !S.selected.size, playSelected),
          btn('不出 / 过', '', !S.last, passTurn),
          btn('提示', '', false, hint),
          btn('清空选择', '', !S.selected.size, () => { S.selected.clear(); render(); }),
        );
      }
      if (S.phase === 'lobby' || S.phase === 'over') {
        const canStart = isHost() && S.members.length === SEATS;
        const label = S.phase === 'lobby' ? '开始对局' : (S.roundIndex >= MAX_ROUNDS ? '开始新比赛' : '下一局');
        const txt = !isHost() ? '等待房主开局' : (S.members.length !== SEATS ? '等待玩家 ' + S.members.length + '/' + SEATS : label);
        controls.append(btn(txt, 'primary', !canStart, startRound));
      }
      seatMe.append(controls);
      seatMe.append(h('div', 'msg', S.notice || S.info || ''));
      bottom.append(seatMe);
      app.append(bottom);
      app.append(h('div', 'muted rule', '斗地主规则：三人，叫分 1-3 分（可抢地主），底牌归地主；炸弹与王炸各翻倍，春天与反春天翻倍；每次出牌限时 60 秒，超时自动不出（领出则自动出最小单张）；共 5 局积分赛，第 5 局结束后显示排行榜。'));
    }

    function fmt(n) { return (n > 0 ? '+' : '') + n; }

    bus.on('room_joined', (m) => setRoom(m.room));
    bus.on('room_updated', (m) => setRoom(m.room));
    bus.on('player_left', (m) => {
      if (S.phase !== 'lobby' && S.order.indexOf(m.id) >= 0) {
        clearMatch('玩家离开，对局已中止');
        if (isHost()) publish(); else render();
      } else {
        render();
      }
    });
    bus.on('relay', onRelay);
    bus.on('error', (m) => notice(m.message || '服务器错误'));
    bus.on('close', () => notice('与服务器断开，正在重连…'));
    bus.on('open', () => notice(S.notice));
    bus.connect().catch(() => notice('无法连接服务器'));
    // 倒计时每秒刷新一次（仅对局进行中）
    setInterval(() => { if (S.phase === 'bidding' || S.phase === 'playing') render(); }, 1000);
    render();
  }

  global.DoudizhuEngine = { boot: boot, classify: classify, beats: beats, candidates: candidates, TYPE_NAME: TYPE_NAME };
})(window);
