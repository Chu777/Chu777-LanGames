'use strict';
/* 麻将规则单测：node tests/test_mahjong.js
 * mahjong.js 非模块化（浏览器 IIFE），此处用 vm + DOM/GameBus/Tiles 桩加载，
 * 取其 Node 导出（module.exports）做断言；浏览器运行不受导出代码影响。 */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadMahjong() {
  const gradient = { addColorStop() {} };
  const ctx = new Proxy({}, {
    get: (t, k) => (k in t ? t[k] : () => gradient),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  const element = () => ({
    getContext: () => ctx,
    addEventListener() {},
    append() {},
    style: {},
    textContent: '',
    innerHTML: '',
    hidden: false,
    className: '',
    width: 960,
    height: 640,
  });
  const elements = {};
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    module: { exports: {} },
    document: {
      getElementById: (id) => elements[id] || (elements[id] = element()),
      createElement: () => element(),
    },
    GameBus: {
      fromLocation: () => ({
        on() {},
        connect: () => Promise.resolve(),
        send() {},
        raw() {},
      }),
    },
    Tiles: { label: (t) => t.s + t.v, draw() {} },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const src = fs.readFileSync(path.join(__dirname, '..', 'web', 'games', 'mahjong', 'mahjong.js'), 'utf8');
  vm.runInContext(src, sandbox, { filename: 'mahjong.js' });
  return sandbox.module.exports;
}

const M = loadMahjong();
const T = (s, v) => ({ s, v });
const rep = (s, v, n) => Array.from({ length: n }, () => T(s, v));
let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log('ok -', name);
}

// ---------- 普通胡 ----------
check('普通胡 3n+2 成立', () => {
  const hand = [
    T('man', 1), T('man', 2), T('man', 3),
    T('man', 4), T('man', 5), T('man', 6),
    T('pin', 7), T('pin', 8), T('pin', 9),
    ...rep('sou', 1, 3), ...rep('dragon', 1, 2),
  ];
  assert.strictEqual(hand.length, 14);
  assert.strictEqual(M.isWinTiles(hand, 0), true);
  // 副露 1 组时闭合手牌 11 张同样成立
  assert.strictEqual(M.isWinTiles(hand.slice(3), 1), true);
});

check('非胡牌型不成立', () => {
  const hand = [
    T('man', 1), T('man', 2), T('man', 4),
    T('man', 5), T('man', 6), T('man', 8),
    T('pin', 7), T('pin', 8), T('pin', 9),
    ...rep('sou', 1, 3), ...rep('dragon', 1, 2),
  ];
  assert.strictEqual(M.isWinTiles(hand, 0), false);
  assert.strictEqual(M.isWinTiles(hand.slice(0, 13), 0), false); // 张数不对
});

// ---------- 七对 ----------
check('七对成立且计 4 番', () => {
  const hand = [
    ...rep('man', 1, 2), ...rep('man', 3, 2), ...rep('pin', 5, 2), ...rep('sou', 7, 2),
    ...rep('wind', 1, 2), ...rep('dragon', 2, 2), ...rep('sou', 9, 2),
  ];
  assert.strictEqual(hand.length, 14);
  assert.strictEqual(M.isWinTiles(hand, 0), true);
  const fan = M.scoreWin(hand, []);
  assert.strictEqual(fan.total, 4);
  assert.strictEqual(fan.items[0].name, '七对');
});

check('七对 4 张同牌算两对（现有约定）；有副露不算七对', () => {
  const hand = [
    ...rep('man', 1, 4), ...rep('pin', 5, 2), ...rep('sou', 7, 2),
    ...rep('wind', 1, 2), ...rep('dragon', 2, 2), ...rep('sou', 9, 2),
  ];
  assert.strictEqual(M.isWinTiles(hand, 0), true);
  // 杠后（有副露）闭合牌即使成对也不按七对胡：11 张里 5 对 + 单张不是 3n+2
  const afterMeld = [
    ...rep('man', 1, 2), ...rep('pin', 5, 2), ...rep('sou', 7, 2),
    ...rep('wind', 1, 2), ...rep('dragon', 2, 2), T('sou', 9),
  ];
  assert.strictEqual(M.isWinTiles(afterMeld, 1), false);
});

// ---------- 十三幺 ----------
check('十三幺成立且计 8 番', () => {
  const yao = [
    T('man', 1), T('man', 9), T('sou', 1), T('sou', 9), T('pin', 1), T('pin', 9),
    T('wind', 1), T('wind', 2), T('wind', 3), T('wind', 4),
    T('dragon', 1), T('dragon', 2), T('dragon', 3),
  ];
  const hand = yao.concat([T('wind', 1)]); // 东成对作将
  assert.strictEqual(hand.length, 14);
  assert.strictEqual(M.isWinTiles(hand, 0), true);
  const fan = M.scoreWin(hand, []);
  assert.strictEqual(fan.total, 8);
  assert.strictEqual(fan.items[0].name, '十三幺');
  // 缺一种幺九（白板换成中成对）不成立
  const missing = yao.slice(0, 12).concat([T('dragon', 1), T('wind', 1)]);
  assert.strictEqual(M.isWinTiles(missing, 0), false);
});

// ---------- 作弊碰牌被拒（房主影子手牌校验 + 证明校验） ----------
function claimState() {
  const S = M.fresh();
  S.phase = 'claiming';
  S.seats = ['a', 'b', 'c', 'd'];
  S.turn = 0;
  S.counts = [13, 13, 13, 13];
  S.discards = [T('man', 5)];
  S.claim = {
    kind: 'discard', discarder: 0, tile: T('man', 5),
    opts: { 0: { acts: [], chis: [] }, 1: { acts: ['peng'], chis: [] }, 2: { acts: [], chis: [] }, 3: { acts: [], chis: [] } },
    decisions: {}, pending: [1], resolved: false,
  };
  M.setState(S);
  M.setMe('a', S.seats.map((id) => ({ id, name: id })));
  return S;
}

check('作弊碰牌（手里没有该牌）被房主拒绝', () => {
  claimState();
  // 座位 1 影子手牌里没有万5，却声明碰
  M.setDealerHands([[], [T('pin', 1), T('pin', 2), T('sou', 3)], [], []]);
  assert.strictEqual(M.hostValidate({ kind: 'decide', seat: 1, act: 'peng' }), null);
  assert.strictEqual(M.hostValidate({ kind: 'decide', seat: 1, act: 'gang' }), null);
  // 只持 1 张也不够碰
  M.setDealerHands([[], [T('man', 5), T('pin', 2)], [], []]);
  assert.strictEqual(M.hostValidate({ kind: 'decide', seat: 1, act: 'peng' }), null);
});

check('真持有两张时碰牌通过并补齐证明牌', () => {
  claimState();
  M.setDealerHands([[], [T('man', 5), T('man', 5), T('pin', 2)], [], []]);
  const ev = M.hostValidate({ kind: 'decide', seat: 1, act: 'peng' });
  assert.ok(ev);
  assert.strictEqual(ev.use.length, 2);
  assert.ok(ev.use.every((t) => t.s === 'man' && t.v === 5));
});

check('无证明牌的碰决定在裁定校验处被拒', () => {
  const S = claimState();
  assert.strictEqual(M.claimDecisionOk(S.claim, 1, { act: 'peng' }), false);
  assert.strictEqual(M.claimDecisionOk(S.claim, 1, { act: 'peng', use: [T('man', 5)] }), false);
  assert.strictEqual(M.claimDecisionOk(S.claim, 1, { act: 'peng', use: [T('man', 5), T('man', 5)] }), true);
  // 弃牌者本人不能声明
  assert.strictEqual(M.claimDecisionOk(S.claim, 0, { act: 'peng', use: [T('man', 5), T('man', 5)] }), false);
});

check('作弊胡/吃/弃牌/自摸被房主拒绝（轮次与持有）', () => {
  const S = claimState();
  M.setDealerHands([[], [T('pin', 1), T('pin', 2)], [], []]);
  assert.strictEqual(M.hostValidate({ kind: 'decide', seat: 1, act: 'hu' }), null); // 手牌加万5不成胡
  assert.strictEqual(M.hostValidate({ kind: 'decide', seat: 2, act: 'peng' }), null); // 不在 pending
  // 非自己轮次弃牌 / 弃没有的牌
  S.phase = 'discarding'; S.claim = null; S.turn = 1;
  assert.strictEqual(M.hostValidate({ kind: 'discard', seat: 2, tile: T('pin', 1) }), null);
  assert.strictEqual(M.hostValidate({ kind: 'discard', seat: 1, tile: T('dragon', 3) }), null);
  assert.strictEqual(M.hostValidate({ kind: 'zimo', seat: 1 }), null);
  assert.strictEqual(M.hostValidate({ kind: 'agang', seat: 1, tile: T('pin', 1) }), null);
});

// ---------- 抢杠胡窗口 ----------
check('加杠开抢杠胡窗口，他家可抢胡', () => {
  const S = M.fresh();
  S.phase = 'discarding';
  S.seats = ['a', 'b', 'c', 'd'];
  S.turn = 0;
  S.counts = [11, 13, 13, 13];
  S.melds[0] = [{ type: 'peng', tiles: rep('man', 5, 3) }];
  M.setState(S);
  M.setMe('a', S.seats.map((id) => ({ id, name: id })));
  // 座位 1 听万5（34万两面听；碰3+加杠1已占满4张万5，抢胡者手里不可能再有万5）
  const waiter = [
    T('man', 3), T('man', 4),
    T('pin', 4), T('pin', 5), T('pin', 6),
    T('pin', 7), T('pin', 8), T('pin', 9),
    ...rep('sou', 1, 3), ...rep('sou', 2, 2),
  ];
  M.setDealerHands([[T('man', 5), T('pin', 9)], waiter, [], []]);
  const ev = M.hostValidate({ kind: 'jgang', seat: 0, tile: T('man', 5) });
  assert.ok(ev);
  assert.strictEqual(ev.kind, 'jgang_claim');
  assert.ok(ev.opts[1].acts.includes('hu'));
  assert.strictEqual(ev.opts[2].acts.length, 0);
  // 应用窗口后座位 1 抢胡通过校验
  M.handle(ev);
  assert.strictEqual(M.getState().phase, 'claiming');
  assert.strictEqual(M.getState().claim.kind, 'qianggang');
  const hu = M.hostValidate({ kind: 'decide', seat: 1, act: 'hu' });
  assert.ok(hu && hu.hand.length === 13);
  // 窗口内不许碰
  assert.strictEqual(M.hostValidate({ kind: 'decide', seat: 1, act: 'peng' }), null);
});

// ---------- 流程：弃牌→碰→继续出牌不卡死；抢杠胡成立/被抢 ----------
function hostDo(req) {
  const ev = M.hostValidate(req);
  assert.ok(ev, 'host should accept ' + JSON.stringify(req));
  M.handle(ev);
  return ev;
}

check('流程：弃牌被碰后轮到碰家出牌，影子手牌同步', () => {
  const S = M.fresh();
  S.phase = 'discarding'; S.seats = ['a', 'b', 'c', 'd']; S.turn = 0;
  S.counts = [14, 13, 13, 13];
  M.setState(S);
  M.setMe('a', S.seats.map((id) => ({ id, name: id })));
  const filler = [T('pin', 1), T('pin', 3), T('pin', 6), T('pin', 8), T('sou', 2), T('sou', 4),
    T('sou', 6), T('sou', 8), T('wind', 1), T('wind', 3), T('dragon', 2)];
  M.setDealerHands([
    [T('man', 5), ...filler, T('pin', 9), T('sou', 9)],
    [T('man', 5), T('man', 5), ...filler],
    [...filler, T('pin', 2), T('sou', 3)],
    [...filler, T('pin', 4), T('sou', 5)],
  ]);
  hostDo({ kind: 'discard', seat: 0, tile: T('man', 5) });
  assert.strictEqual(S.phase, 'claiming');
  assert.strictEqual(JSON.stringify(S.claim.pending), JSON.stringify([1]));
  hostDo({ kind: 'decide', seat: 1, act: 'peng' });
  assert.strictEqual(S.phase, 'discarding');
  assert.strictEqual(S.turn, 1);
  assert.strictEqual(S.counts[1], 11);
  assert.strictEqual(S.melds[1][0].type, 'peng');
  assert.strictEqual(S.discards.length, 0);
  assert.strictEqual(M.getDealerHands()[1].filter((t) => t.s === 'man' && t.v === 5).length, 0);
  // 碰家继续弃牌，无人声明则自动过到下家摸牌
  hostDo({ kind: 'discard', seat: 1, tile: T('dragon', 2) });
  assert.strictEqual(S.phase, 'drawing');
  assert.strictEqual(S.turn, 2);
});

check('流程：抢杠胡成立结算放铳者；无人抢则加杠补牌', () => {
  const setup = () => {
    const S = M.fresh();
    S.phase = 'discarding'; S.seats = ['a', 'b', 'c', 'd']; S.turn = 0; S.dealer = 0;
    S.counts = [11, 13, 13, 13];
    S.melds[0] = [{ type: 'peng', tiles: rep('man', 5, 3) }];
    M.setState(S);
    M.setMe('a', S.seats.map((id) => ({ id, name: id })));
    const waiter = [T('man', 3), T('man', 4), T('pin', 4), T('pin', 5), T('pin', 6),
      T('pin', 7), T('pin', 8), T('pin', 9), ...rep('sou', 1, 3), ...rep('sou', 2, 2)];
    M.setDealerHands([[T('man', 5), T('pin', 9)], waiter, [], []]);
    return S;
  };
  let S = setup();
  hostDo({ kind: 'jgang', seat: 0, tile: T('man', 5) });
  hostDo({ kind: 'decide', seat: 1, act: 'hu' });
  assert.strictEqual(S.phase, 'finished');
  assert.strictEqual(S.winner, 1);
  assert.strictEqual(JSON.stringify(S.scores), JSON.stringify([-1, 1, 0, 0])); // 鸡胡1番，加杠者付
  assert.strictEqual(S.nextDealer, 1);

  S = setup();
  hostDo({ kind: 'jgang', seat: 0, tile: T('man', 5) });
  hostDo({ kind: 'decide', seat: 1, act: 'pass' });
  assert.strictEqual(S.phase, 'drawing');
  assert.strictEqual(S.turn, 0);
  assert.strictEqual(S.melds[0][0].type, 'gang');
  assert.strictEqual(S.melds[0][0].tiles.length, 4);
});

// ---------- 结算与庄家轮换 ----------
check('荣和结算：放铳者付番，非庄胡下家坐庄', () => {
  const S = M.fresh();
  S.phase = 'claiming'; S.dealer = 0; S.scores = [0, 0, 0, 0];
  M.setState(S);
  M.finishRound(1, 4, 0);
  assert.strictEqual(JSON.stringify(S.scores), JSON.stringify([-4, 4, 0, 0]));
  assert.strictEqual(S.nextDealer, 1);
  assert.strictEqual(S.nextStreak, 0);
  assert.strictEqual(S.phase, 'finished');
});

check('自摸结算三家各付；庄家胡牌连庄；流局连庄不计分', () => {
  let S = M.fresh();
  S.phase = 'discarding'; S.dealer = 2; S.streak = 1;
  M.setState(S);
  M.finishRound(2, 8, 'all');
  assert.strictEqual(JSON.stringify(S.scores), JSON.stringify([-8, -8, 24, -8]));
  assert.strictEqual(S.nextDealer, 2);
  assert.strictEqual(S.nextStreak, 2);

  S = M.fresh();
  S.phase = 'drawing'; S.dealer = 3; S.scores = [1, 2, 3, 4];
  M.setState(S);
  M.finishRound(null, 0, null);
  assert.strictEqual(JSON.stringify(S.scores), JSON.stringify([1, 2, 3, 4]));
  assert.strictEqual(S.nextDealer, 3);
  assert.strictEqual(S.nextStreak, 1);
});

check('吃牌只能下家：弃牌者+1可吃，+3不可吃', () => {
  const S = M.fresh(); M.setState(S);
  const hand = [T('man', 2), T('man', 3), ...rep('pin', 5, 3), ...rep('sou', 6, 3), ...rep('wind', 1, 3), ...rep('dragon', 2, 2)];
  assert.ok(M.optsFor(1, T('man', 4), 0, hand, 'discard').acts.includes('chi'));
  assert.ok(!M.optsFor(3, T('man', 4), 0, hand, 'discard').acts.includes('chi'));
});
check('听牌提示 waitsFor', () => {
  const hand = [T('man', 1), T('man', 2), T('man', 3), T('man', 4), T('man', 5), T('man', 6),
    T('pin', 7), T('pin', 8), T('pin', 9), ...rep('sou', 1, 3), T('dragon', 1)];
  assert.strictEqual(JSON.stringify(M.waitsFor(hand, 0)), JSON.stringify([T('dragon', 1)]));
});
check('UI辅助：相对座位（下右上左）与结算行', () => {
  assert.strictEqual(M.seatRelative(0, 0), 0);
  assert.strictEqual(M.seatRelative(1, 0), 1);
  assert.strictEqual(M.seatRelative(0, 1), 3);
  assert.strictEqual(M.seatRelative(3, 1), 2);
  const rows = M.settlementRows({ deltas: [-4, 4, 0, 0] }, [6, 14, 0, 0]);
  assert.strictEqual(JSON.stringify(rows[1]), JSON.stringify({ seat: 1, delta: 4, score: 14 }));
  assert.strictEqual(M.settlementRows(null, [0,0,0,0]).length, 0);
});

check('动画缓动 animPos 起止与单调', () => {
  assert.strictEqual(JSON.stringify(M.animPos(0,0,100,50,0)), JSON.stringify({x:0,y:0}));
  assert.strictEqual(JSON.stringify(M.animPos(0,0,100,50,1)), JSON.stringify({x:100,y:50}));
  assert.ok(M.animPos(0,0,100,0,0.5).x > 50);
});
check('危险牌 dangerLevel：现物安全/中张生牌高/字牌边张低', () => {
  assert.strictEqual(M.dangerLevel(T('man',5),3),0);
  assert.strictEqual(M.dangerLevel(T('man',5),0),3);
  assert.strictEqual(M.dangerLevel(T('man',1),0),1);
  assert.strictEqual(M.dangerLevel(T('wind',1),1),1);
  assert.strictEqual(M.dangerLevel(T('man',5),2),1);
});
check('打哪张听牌 tenpaiDiscards', () => {
  const hand=[T('man',1),T('man',2),T('man',3),T('man',4),T('man',5),T('man',6),T('pin',7),T('pin',8),T('pin',9),...rep('sou',1,3),T('dragon',1),T('wind',4)];
  const td=M.tenpaiDiscards(hand,0);
  assert.ok(td.some(x=>x.tile.s==='wind'&&x.waits.some(t=>t.s==='dragon')));
});
check('托管选牌 pickAutoDiscard 打安全牌', () => {
  const hand=[T('man',5),T('man',1),T('wind',2)];
  const idx=M.pickAutoDiscard(hand,0,(t)=>t.s==='man'&&t.v===1?3:0);
  assert.strictEqual(idx,1);
});
check('战绩 applyStats 胜/放铳/流局', () => {
  let st=M.applyStats(null,{winner:0,fan:4,payer:'all'},0,'自摸');
  assert.strictEqual(st.wins,1); assert.strictEqual(st.zimo,1); assert.strictEqual(st.bestFan,4);
  st=M.applyStats(st,{winner:1,fan:2,payer:0},0,'荣和');
  assert.strictEqual(st.dealtIn,1); assert.strictEqual(st.rounds,2);
  st=M.applyStats(st,{winner:null,fan:0,payer:null},0,null);
  assert.strictEqual(st.draws,1);
});

console.log('\n' + passed + ' tests passed');
