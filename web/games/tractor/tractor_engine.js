/* 升级/拖拉机纯逻辑引擎：无 DOM、无网络依赖。浏览器挂载为 window.TractorEngine。 */
(function (root) {
  'use strict';
  const SUITS = ['S', 'H', 'C', 'D'];
  const TIMEOUT_MS = 15000;
  const fail = (error) => ({ ok: false, error: error });
  const ok = () => ({ ok: true });

  function makeDeck() {
    const deck = []; let id = 0;
    for (let d = 0; d < 2; d++) {
      SUITS.forEach((s) => { for (let r = 2; r <= 14; r++) deck.push({ id: id++, suit: s, rank: r }); });
      deck.push({ id: id++, suit: 'X', rank: 15 });
      deck.push({ id: id++, suit: 'X', rank: 16 });
    }
    return deck;
  }

  function shuffle(arr, rng) {
    const r = rng || Math.random;
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  const isTrump = (c, T) => c.suit === 'X' || c.rank === T.level || (!!T.suit && c.suit === T.suit);
  const eff = (c, T) => (isTrump(c, T) ? 'T' : c.suit);

  function power(c, T) {
    if (c.suit === 'X') return 200 + c.rank;
    if (c.rank === T.level) return c.suit === T.suit ? 190 : 180 + SUITS.indexOf(c.suit);
    if (T.suit && c.suit === T.suit) return 100 + c.rank;
    return c.rank;
  }

  function pointsOf(cards) {
    return cards.reduce((s, c) => s + (c.suit === 'X' ? 0 : c.rank === 5 ? 5 : (c.rank === 10 || c.rank === 13) ? 10 : 0), 0);
  }

  function groupByEff(cards, T) {
    const g = new Map();
    cards.forEach((c) => { const e = eff(c, T); if (!g.has(e)) g.set(e, []); g.get(e).push(c); });
    return g;
  }

  function decompose(cards, T) {
    const byP = new Map();
    cards.forEach((c) => { const p = power(c, T); if (!byP.has(p)) byP.set(p, []); byP.get(p).push(c); });
    const ps = [...byP.keys()].sort((a, b) => b - a);
    const comps = []; const used = new Map();
    const runs = []; let cur = [];
    ps.filter((p) => byP.get(p).length >= 2).forEach((p) => {
      if (cur.length && cur[cur.length - 1] - p === 1) cur.push(p);
      else { if (cur.length) runs.push(cur); cur = [p]; }
    });
    if (cur.length) runs.push(cur);
    runs.forEach((run) => {
      if (run.length < 2) return;
      const cs = [];
      run.forEach((p) => { cs.push(...byP.get(p).slice(0, 2)); used.set(p, 2); });
      comps.push({ kind: 'tractor', cards: cs, max: run[0], pairs: run.length });
    });
    ps.forEach((p) => {
      let rem = byP.get(p).slice(used.get(p) || 0);
      while (rem.length >= 2) { comps.push({ kind: 'pair', cards: rem.slice(0, 2), max: p, pairs: 1 }); rem = rem.slice(2); }
      rem.forEach((c) => comps.push({ kind: 'single', cards: [c], max: p, pairs: 0 }));
    });
    return comps.sort((a, b) => b.max - a.max);
  }

  const pairUnits = (cards, T) => decompose(cards, T).reduce((s, c) => s + c.pairs, 0);

  function leadInfo(cards, T) {
    const entries = [...groupByEff(cards, T).entries()].sort((a, b) => b[1].length - a[1].length);
    return { suit: entries[0][0], n: cards.length, pairs: pairUnits(entries[0][1], T), throw: entries.length > 1 };
  }

  function canBeat(comp, hand, T) {
    const e = eff(comp.cards[0], T);
    const pool = hand.filter((c) => {
      const x = eff(c, T);
      return x === 'T' ? (e !== 'T' || power(c, T) > comp.max) : (x === e && power(c, T) > comp.max);
    });
    if (!pool.length) return false;
    return comp.kind === 'single' || pairUnits(pool, T) >= comp.pairs;
  }

  function throwOutcome(game, leader, cards) {
    const T = game.T;
    const comps = [];
    groupByEff(cards, T).forEach((g) => comps.push(...decompose(g, T)));
    const blocked = comps.some((comp) => game.hands.some((h, s) => s !== leader && canBeat(comp, h, T)));
    if (!blocked) return cards;
    return comps.slice().sort((a, b) => a.max - b.max)[0].cards;
  }

  function checkFollow(game, seat, cards) {
    const T = game.T; const lead = game.lead; const hand = game.hands[seat];
    if (cards.length !== lead.n) return '需要出 ' + lead.n + ' 张';
    const played = cards.filter((c) => eff(c, T) === lead.suit);
    const held = hand.filter((c) => eff(c, T) === lead.suit);
    if (played.length < Math.min(held.length, lead.n)) return '必须先出同花色牌';
    if (lead.pairs > 0 && pairUnits(played, T) < Math.min(lead.pairs, pairUnits(held, T))) return '有对子时需跟出对子';
    return null;
  }

  function createGame() {
    return {
      levels: [2, 2], dealer: 0, phase: 'idle', hands: [[], [], [], []], bottom: [], trick: [],
      lead: null, turn: 0, T: null, decl: null, capt: [0, 0], lastTrick: null, result: null,
    };
  }

  function startRound(game, rng) {
    const deck = shuffle(makeDeck(), rng);
    game.hands = [[], [], [], []];
    for (let i = 0; i < 100; i++) game.hands[i % 4].push(deck[i]);
    game.bottom = deck.slice(100);
    game.phase = 'declare'; game.decl = null; game.T = null;
    game.trick = []; game.lead = null; game.capt = [0, 0]; game.lastTrick = null; game.result = null;
    game.turn = game.dealer;
    return ok();
  }

  function declare(game, seat, suit) {
    if (game.phase !== 'declare') return fail('当前不是亮主阶段');
    if (SUITS.indexOf(suit) < 0) return fail('花色不合法');
    const level = game.levels[seat % 2];
    const cnt = game.hands[seat].filter((c) => c.suit === suit && c.rank === level).length;
    const cur = game.decl ? game.decl.count : 0;
    if (cnt < 1 || cnt <= cur) return fail('级牌张数不足以亮主');
    game.decl = { seat: seat, suit: suit, count: cnt, level: level };
    return ok();
  }

  function finishDeclare(game) {
    if (game.phase !== 'declare') return fail('当前不是亮主阶段');
    if (game.decl) {
      game.dealer = game.decl.seat;
      game.T = { suit: game.decl.suit, level: game.decl.level };
    } else {
      game.T = { suit: null, level: game.levels[game.dealer % 2] };
    }
    game.hands[game.dealer] = game.hands[game.dealer].concat(game.bottom);
    game.bottom = [];
    game.phase = 'bottom'; game.turn = game.dealer;
    return ok();
  }

  function exchangeBottom(game, seat, ids) {
    if (game.phase !== 'bottom') return fail('当前不是扣底阶段');
    if (seat !== game.dealer) return fail('只有庄家可以扣底');
    const set = new Set(ids);
    if (ids.length !== 8 || set.size !== 8) return fail('请选择 8 张底牌');
    const hand = game.hands[seat];
    const cards = hand.filter((c) => set.has(c.id));
    if (cards.length !== 8) return fail('选择的牌不在手中');
    game.hands[seat] = hand.filter((c) => !set.has(c.id));
    game.bottom = cards;
    game.phase = 'play'; game.turn = seat; game.lead = null; game.trick = [];
    return ok();
  }

  function settle(defPts) {
    if (defPts >= 80) {
      const lv = defPts >= 140 ? 4 : defPts >= 120 ? 3 : defPts >= 100 ? 2 : 1;
      return { defWins: true, levels: lv, label: '过庄' };
    }
    if (defPts === 0) return { defWins: false, levels: 3, label: '大光' };
    if (defPts < 40) return { defWins: false, levels: 2, label: '小光' };
    return { defWins: false, levels: 1, label: '普通胜' };
  }

  function finishRound(game) {
    const dealerTeam = game.dealer % 2; const defTeam = 1 - dealerTeam;
    let defPts = game.capt[defTeam]; let bonus = 0;
    if (game.lastTrick.winner % 2 === defTeam) { bonus = pointsOf(game.bottom) * 2; defPts += bonus; }
    const r = settle(defPts);
    const winTeam = r.defWins ? defTeam : dealerTeam;
    game.levels[winTeam] = Math.min(14, game.levels[winTeam] + r.levels);
    if (r.defWins) game.dealer = (game.dealer + 1) % 4;
    game.result = {
      defPts: defPts, bonus: bonus, label: r.label, levels: r.levels, winTeam: winTeam,
      capt: game.capt.slice(), levelsAfter: game.levels.slice(), newDealer: game.dealer,
    };
    game.phase = 'over'; game.turn = game.dealer;
  }

  function resolveTrick(game) {
    const T = game.T; const leadSuit = game.lead.suit;
    let best = null; let bestKey = null;
    game.trick.forEach((p) => {
      const tr = p.cards.filter((c) => eff(c, T) === 'T');
      let key = null;
      if (tr.length) key = [2, Math.max(...tr.map((c) => power(c, T)))];
      else {
        const same = p.cards.filter((c) => eff(c, T) === leadSuit);
        if (same.length) key = [1, Math.max(...same.map((c) => power(c, T)))];
      }
      if (key && (!bestKey || key[0] > bestKey[0] || (key[0] === bestKey[0] && key[1] > bestKey[1]))) { best = p; bestKey = key; }
    });
    const pts = game.trick.reduce((s, p) => s + pointsOf(p.cards), 0);
    game.capt[best.seat % 2] += pts;
    game.lastTrick = { winner: best.seat, points: pts, plays: game.trick };
    game.trick = []; game.lead = null; game.turn = best.seat;
    if (game.hands.every((h) => h.length === 0)) finishRound(game);
  }

  function play(game, seat, ids) {
    if (game.phase !== 'play') return fail('当前不是出牌阶段');
    if (seat !== game.turn) return fail('还没有轮到你');
    if (!ids.length || new Set(ids).size !== ids.length) return fail('请选择牌');
    const hand = game.hands[seat];
    const set = new Set(ids);
    let cards = hand.filter((c) => set.has(c.id));
    if (cards.length !== ids.length) return fail('选择的牌不在手中');
    if (!game.trick.length) {
      if (leadInfo(cards, game.T).throw) cards = throwOutcome(game, seat, cards);
      game.lead = leadInfo(cards, game.T);
    } else {
      const err = checkFollow(game, seat, cards);
      if (err) return fail(err);
    }
    const picked = new Set(cards.map((c) => c.id));
    game.hands[seat] = hand.filter((c) => !picked.has(c.id));
    game.trick.push({ seat: seat, cards: cards });
    if (game.trick.length === 4) resolveTrick(game);
    else game.turn = (seat + 1) % 4;
    return ok();
  }

  function autoAction(game, seat) {
    const T = game.T;
    if (game.phase === 'bottom') {
      const sorted = game.hands[seat].slice().sort((a, b) => ((pointsOf([a]) > 0) - (pointsOf([b]) > 0)) || (power(a, T) - power(b, T)));
      return { type: 'bottom', ids: sorted.slice(0, 8).map((c) => c.id) };
    }
    if (game.phase !== 'play') return null;
    const asc = game.hands[seat].slice().sort((a, b) => power(a, T) - power(b, T));
    if (!game.trick.length) return { type: 'play', ids: [asc[0].id] };
    const n = game.lead.n; const suit = game.lead.suit;
    const same = asc.filter((c) => eff(c, T) === suit);
    const want = Math.min(same.length, n);
    const picked = [];
    const pairsNeed = Math.min(game.lead.pairs, pairUnits(same, T));
    let got = 0;
    [...new Set(same.map((c) => power(c, T)))].forEach((p) => {
      if (got >= pairsNeed) return;
      const grp = same.filter((c) => power(c, T) === p);
      if (grp.length >= 2 && picked.length + 2 <= n) { picked.push(grp[0], grp[1]); got++; }
    });
    same.forEach((c) => { if (picked.length < want && picked.indexOf(c) < 0) picked.push(c); });
    asc.forEach((c) => { if (picked.length < n && picked.indexOf(c) < 0) picked.push(c); });
    return { type: 'play', ids: picked.map((c) => c.id) };
  }

  const api = {
    SUITS: SUITS, TIMEOUT_MS: TIMEOUT_MS, makeDeck: makeDeck, createGame: createGame, startRound: startRound,
    declare: declare, finishDeclare: finishDeclare, exchangeBottom: exchangeBottom, play: play,
    autoAction: autoAction, power: power, eff: eff, pointsOf: pointsOf, decompose: decompose,
    leadInfo: leadInfo, checkFollow: checkFollow, settle: settle,
  };
  root.TractorEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
