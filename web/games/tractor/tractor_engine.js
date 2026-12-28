/* 升级/拖拉机纯逻辑引擎：无 DOM、无网络依赖。浏览器挂载为 window.TractorEngine。 */
(function (root) {
  'use strict';
  const SUITS = ['S', 'H', 'C', 'D'];
  const TIMEOUT_MS = 60000;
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

  // 比较大小用：同 power，但副级牌不分花色、同级（power 里的花色偏移仅用于区分对子身份/排序）
  function value(c, T) {
    return c.suit !== 'X' && c.rank === T.level && c.suit !== T.suit ? 180 : power(c, T);
  }

  // 连对序号：在所属有效花色内相邻序号差 1 即相连。副牌抽走级牌后其上下点数相邻
  // （如打 5 时 4 与 6 相邻）；主牌顺序为 …A < 副级牌 < 主级牌 < 小王 < 大王，
  // 无主时级牌直接与小王相邻。主牌非级牌与副牌同用抽走级牌后的点数序号，最高为 13。
  function seq(c, T) {
    if (c.suit === 'X') return (T.suit ? 16 : 15) + (c.rank - 15);
    if (c.rank === T.level) return c.suit === T.suit ? 15 : 14;
    return c.rank - (c.rank > T.level ? 1 : 0);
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
    const comps = [];
    // 按有效花色分别分解：不同花色的对子不能连成拖拉机
    groupByEff(cards, T).forEach((group) => {
      // 对子身份按 power 分组：须为完全相同的牌（如副级牌不同花色不成对）
      const byP = new Map();
      group.forEach((c) => { const p = power(c, T); if (!byP.has(p)) byP.set(p, []); byP.get(p).push(c); });
      const units = []; // 每个元素是一个对子单位
      byP.forEach((cs) => {
        for (let i = 0; i + 1 < cs.length; i += 2) {
          units.push({ cards: cs.slice(i, i + 2), seq: seq(cs[0], T), max: value(cs[0], T), used: false });
        }
      });
      // 反复抽取最长的连对（按 seq 相邻判定，而非 power 数值差），余下对子单位再抽下一组
      for (;;) {
        const seqs = [...new Set(units.filter((u) => !u.used).map((u) => u.seq))].sort((a, b) => b - a);
        let bestRun = []; let cur = [];
        seqs.forEach((s) => {
          if (cur.length && cur[cur.length - 1] - s === 1) cur.push(s);
          else { if (cur.length > bestRun.length) bestRun = cur; cur = [s]; }
        });
        if (cur.length > bestRun.length) bestRun = cur;
        if (bestRun.length < 2) break;
        const cs = []; let max = 0;
        bestRun.forEach((s) => {
          const u = units.find((x) => !x.used && x.seq === s);
          u.used = true; cs.push(...u.cards); if (u.max > max) max = u.max;
        });
        comps.push({ kind: 'tractor', cards: cs, max: max, pairs: bestRun.length });
      }
      units.filter((u) => !u.used).forEach((u) => comps.push({ kind: 'pair', cards: u.cards, max: u.max, pairs: 1 }));
      byP.forEach((cs) => {
        if (cs.length % 2) {
          const c = cs[cs.length - 1];
          comps.push({ kind: 'single', cards: [c], max: value(c, T), pairs: 0 });
        }
      });
    });
    return comps.sort((a, b) => b.max - a.max);
  }

  // 一手出牌的牌型：单一有效花色且分解为单个组件时为 single/pair/tractor，
  // 否则为 throw（甩牌/复合牌型）。max 为该牌型比较大小用的最大值。
  function shapeOf(cards, T) {
    if (groupByEff(cards, T).size > 1) return { kind: 'throw', max: Math.max(...cards.map((c) => value(c, T))), pairs: 0 };
    const comps = decompose(cards, T);
    if (comps.length === 1) return { kind: comps[0].kind, max: comps[0].max, pairs: comps[0].pairs };
    return {
      kind: 'throw',
      max: Math.max(...comps.map((c) => c.max)),
      pairs: comps.reduce((s, c) => s + c.pairs, 0),
    };
  }

  const pairUnits = (cards, T) => decompose(cards, T).reduce((s, c) => s + c.pairs, 0);

  function leadInfo(cards, T) {
    const entries = [...groupByEff(cards, T).entries()].sort((a, b) => b[1].length - a[1].length);
    const shape = shapeOf(cards, T);
    return {
      suit: entries[0][0], n: cards.length, pairs: pairUnits(entries[0][1], T),
      throw: entries.length > 1, kind: shape.kind, max: shape.max,
    };
  }

  // hand 中是否存在能大过 comp 的同牌型（同花色须更大，主牌杀副牌不限大小）
  function canBeat(comp, hand, T) {
    const e = eff(comp.cards[0], T);
    const beats = (pool, needBigger) => {
      if (!pool.length) return false;
      if (comp.kind === 'single') return pool.some((c) => !needBigger || value(c, T) > comp.max);
      if (comp.kind === 'pair') {
        return decompose(pool, T).some((x) => x.pairs >= 1 && (!needBigger || x.max > comp.max));
      }
      return decompose(pool, T).some((x) => x.kind === 'tractor' && x.pairs >= comp.pairs && (!needBigger || x.max > comp.max));
    };
    if (beats(hand.filter((c) => eff(c, T) === e), true)) return true;
    return e !== 'T' && beats(hand.filter((c) => eff(c, T) === 'T'), false);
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
    // 领出拖拉机时，有拖拉机必须跟拖拉机（跟出长度以领出与自有拖拉机中较短者为准）
    const leadKind = lead.kind || (lead.pairs >= 2 && lead.n === lead.pairs * 2 ? 'tractor' : null);
    if (leadKind === 'tractor') {
      const heldTractors = decompose(held, T).filter((c) => c.kind === 'tractor');
      if (heldTractors.length) {
        const need = Math.min(lead.pairs, Math.max(...heldTractors.map((c) => c.pairs)));
        const got = Math.max(0, ...decompose(played, T).filter((c) => c.kind === 'tractor').map((c) => c.pairs));
        if (got < need) return '有拖拉机时需跟出拖拉机';
      }
    }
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
    const leadShape = shapeOf(game.trick[0].cards, T);
    let best = null; let bestKey = null;
    game.trick.forEach((p, idx) => {
      let key = null;
      if (leadShape.kind === 'throw') {
        // 甩牌保持原判定：含主牌者以最大主牌比，其次以领出花色最大牌比
        const tr = p.cards.filter((c) => eff(c, T) === 'T');
        if (tr.length) key = [2, Math.max(...tr.map((c) => value(c, T)))];
        else {
          const same = p.cards.filter((c) => eff(c, T) === leadSuit);
          if (same.length) key = [1, Math.max(...same.map((c) => value(c, T)))];
        }
      } else if (idx === 0) {
        key = [leadSuit === 'T' ? 2 : 1, leadShape.max];
      } else {
        // 跟牌须与领出同牌型（单张/对子/拖拉机）且全为领出花色或全为主牌，才有资格赢墩；
        // 主牌同牌型杀副牌，同类之间比牌型最大值。牌型不符（如主 A 带小牌跟对子）不赢墩。
        const effs = new Set(p.cards.map((c) => eff(c, T)));
        if (effs.size === 1) {
          const e = [...effs][0];
          if (e === leadSuit || e === 'T') {
            const s = shapeOf(p.cards, T);
            if (s.kind === leadShape.kind && s.pairs === leadShape.pairs) key = [e === 'T' ? 2 : 1, s.max];
          }
        }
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
    // 领出拖拉机且自有拖拉机时，自动跟牌也须跟出拖拉机（取最小拖拉机的低端连对）
    if (game.lead.kind === 'tractor') {
      const tractors = decompose(same, T).filter((c) => c.kind === 'tractor');
      if (tractors.length) {
        const need = Math.min(game.lead.pairs, Math.max(...tractors.map((c) => c.pairs)));
        const chosen = tractors.filter((c) => c.pairs >= need).sort((a, b) => a.max - b.max)[0];
        picked.push(...chosen.cards.slice(-2 * need));
      }
    }
    let got = pairUnits(picked, T);
    [...new Set(same.map((c) => power(c, T)))].forEach((p) => {
      if (got >= pairsNeed) return;
      const grp = same.filter((c) => power(c, T) === p && picked.indexOf(c) < 0);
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
