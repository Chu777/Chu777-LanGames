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
check('战绩 applyStats 胜/放铳/流局', () => {
  let st=M.applyStats(null,{winner:0,fan:4,payer:'all'},0,'自摸');
  assert.strictEqual(st.wins,1); assert.strictEqual(st.zimo,1); assert.strictEqual(st.bestFan,4);
  st=M.applyStats(st,{winner:1,fan:2,payer:0},0,'荣和');
  assert.strictEqual(st.dealtIn,1); assert.strictEqual(st.rounds,2);
  st=M.applyStats(st,{winner:null,fan:0,payer:null},0,null);
  assert.strictEqual(st.draws,1);
});

// ---------- MJ-03 开房选项：令数/玩法、房主独改、锁定与同步 ----------
check('MJ-03 配置默认广东1令，非法值归一化', () => {
  assert.strictEqual(JSON.stringify(M.normalizeConfig(null)), JSON.stringify({ ling: 1, variant: 'guangdong' }));
  assert.strictEqual(JSON.stringify(M.normalizeConfig({ ling: 2, variant: 'sichuan' })), JSON.stringify({ ling: 2, variant: 'sichuan' }));
  assert.strictEqual(JSON.stringify(M.normalizeConfig({ ling: 9, variant: 'x' })), JSON.stringify({ ling: 1, variant: 'guangdong' }));
});

check('MJ-04总包 玩法令数创建房间时定死，房间里不能改', () => {
  const S = M.fresh(); M.setState(S);
  M.setMe('a', ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id })));
  assert.strictEqual(M.canChangeConfig(0), false);
  assert.strictEqual(M.canChangeConfig(1), false);
  assert.strictEqual(M.changeConfig({ variant: 'sichuan' }), false);
  // 房间 payload 带创建时定死的选项，四家一致只读
  M.applyRoomOptions({ options: { ling: 2, variant: 'sichuan' } });
  assert.strictEqual(JSON.stringify(S.config), JSON.stringify({ ling: 2, variant: 'sichuan' }));
  assert.strictEqual(S.configLocked, true);
  // 房主在房间里广播改配置不生效
  M.handle({ kind: 'config', fromSeat: 0, config: { ling: 1, variant: 'guangdong' } });
  assert.strictEqual(S.config.variant, 'sichuan');
  // 重连 sync 仍可拿到定死配置
  const S2 = M.fresh(); M.setState(S2);
  M.handleRelay({ from: { id: 'a' }, data: { kind: 'config', fromSeat: 0, sync: true, locked: true, config: { ling: 2, variant: 'sichuan' } } });
  assert.strictEqual(JSON.stringify(S2.config), JSON.stringify({ ling: 2, variant: 'sichuan' }));
});

check('MJ-04总包 弃牌分区：四家桌前互不重叠、顺序排布', () => {
  const zones = [0,1,2,3].map((rel) => M.discardSlot(rel, 0));
  // 下/右/上/左分区起点不同
  assert.ok(zones[0].y > 400 && zones[2].y < 250 && zones[1].x > 700 && zones[3].x < 150);
  // 同家第10张换行（下家9列）
  const s9 = M.discardSlot(0, 9);
  assert.strictEqual(s9.x, zones[0].x); assert.ok(s9.y > zones[0].y);
  // 左右家4列换行且不越界
  const r = M.discardSlot(1, 26);
  assert.ok(r.x + r.w <= 960 && r.y + r.h <= 800);
  const l = M.discardSlot(3, 26);
  assert.ok(l.x >= 0 && l.y + l.h <= 800);
});

check('MJ-03 令数轮庄：1令四庄次打满结束，连庄不计庄次', () => {
  let dealer = 0, turns = 0, over = false;
  for (let i = 0; i < 4; i++) {
    const S = M.fresh(); M.setState(S);
    S.phase = 'discarding'; S.dealer = dealer; S.dealerTurnsDone = turns;
    S.config = { ling: 1, variant: 'guangdong' };
    M.finishRound((dealer + 1) % 4, 1, dealer); // 非庄胡，下家坐庄
    dealer = S.nextDealer; turns = S.dealerTurnsDone; over = S.matchOver;
    assert.strictEqual(turns, i + 1);
  }
  assert.strictEqual(dealer, 0); // 东南西北各坐庄一轮回到东家
  assert.strictEqual(over, true);
  // 连庄不推进庄次
  const S = M.fresh(); M.setState(S);
  S.phase = 'discarding'; S.dealer = 2; S.dealerTurnsDone = 2;
  M.finishRound(2, 1, 'all');
  assert.strictEqual(S.dealerTurnsDone, 2);
  assert.strictEqual(S.matchOver, false);
});

check('MJ-03 2令两圈：四庄次不结束，八庄次打满结束', () => {
  let dealer = 0, turns = 0, over = false;
  for (let i = 0; i < 8; i++) {
    const S = M.fresh(); M.setState(S);
    S.phase = 'discarding'; S.dealer = dealer; S.dealerTurnsDone = turns;
    S.config = { ling: 2, variant: 'guangdong' };
    M.finishRound((dealer + 1) % 4, 1, dealer);
    dealer = S.nextDealer; turns = S.dealerTurnsDone; over = S.matchOver;
    if (i === 3) assert.strictEqual(over, false);
  }
  assert.strictEqual(turns, 8);
  assert.strictEqual(over, true);
});

// ---------- MJ-03 四川玩法 ----------
check('MJ-03 四川牌墙108张无字牌，广东136张含字牌', () => {
  const sc = M.buildWall('sichuan');
  assert.strictEqual(sc.length, 108);
  assert.ok(sc.every((t) => ['man', 'sou', 'pin'].includes(t.s)));
  ['man', 'sou', 'pin'].forEach((su) => assert.strictEqual(sc.filter((t) => t.s === su).length, 36));
  assert.strictEqual(M.buildWall('guangdong').length, 136);
  assert.strictEqual(M.buildWall().length, 136);
});

function sichuanState() {
  const S = M.fresh();
  S.config = { ling: 1, variant: 'sichuan' };
  S.configLocked = true;
  S.seats = ['a', 'b', 'c', 'd'];
  S.missing = ['pin', 'pin', 'pin', 'pin'];
  M.setState(S);
  M.setMe('a', S.seats.map((id) => ({ id, name: id })));
  return S;
}
const WIN_NO_PIN = [
  T('man', 1), T('man', 2), T('man', 3), T('man', 4), T('man', 5), T('man', 6),
  T('sou', 7), T('sou', 8), T('sou', 9), ...rep('sou', 1, 3), ...rep('man', 2, 2),
];

check('MJ-03 四川开局先换三张再定缺，四家选完才摸牌', () => {
  const S = M.fresh(); M.setState(S);
  M.setMe('a', ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id })));
  M.handle({ kind: 'start', seats: ['a', 'b', 'c', 'd'], left: 56, dealer: 0, streak: 0, scores: [0, 0, 0, 0], config: { ling: 2, variant: 'sichuan' }, dealerTurnsDone: 0, swapDice: 4 });
  const cur = M.getState();
  assert.strictEqual(cur.phase, 'huan3'); // MJ-04 发牌后先换三张
  assert.strictEqual(cur.swap.dir, 2);
  M.handle({ kind: 'swap_done', dir: 2 });
  assert.strictEqual(cur.phase, 'dingque');
  assert.strictEqual(cur.configLocked, true);
  M.setDealerHands([[], [], [], []]);
  assert.ok(M.hostValidate({ kind: 'dingque', seat: 0, suit: 'pin' }));
  assert.strictEqual(M.hostValidate({ kind: 'dingque', seat: 0, suit: 'wind' }), null);
  M.handle({ kind: 'dingque', seat: 0, suit: 'pin' });
  M.handle({ kind: 'dingque', seat: 1, suit: 'man' });
  M.handle({ kind: 'dingque', seat: 2, suit: 'sou' });
  assert.strictEqual(cur.phase, 'dingque');
  M.handle({ kind: 'dingque', seat: 3, suit: 'pin' });
  assert.strictEqual(cur.phase, 'drawing');
  assert.strictEqual(cur.turn, 0);
  assert.strictEqual(M.pickMissingSuit([T('man', 1), T('sou', 2), T('sou', 3)]), 'pin');
});

check('MJ-03 定缺留缺门不能胡，打掉缺门后可胡；四川不能吃', () => {
  const S = sichuanState();
  S.phase = 'claiming'; S.counts = [13, 13, 13, 13];
  // 座位1听万5，但手里留筒子对子（缺筒）不能胡
  const waiter = [T('man', 3), T('man', 4), T('sou', 4), T('sou', 5), T('sou', 6),
    T('sou', 7), T('sou', 8), T('sou', 9), ...rep('sou', 1, 3), ...rep('pin', 2, 2)];
  assert.strictEqual(M.canHuTiles(1, waiter.concat([T('man', 5)])), false);
  assert.ok(!M.optsFor(1, T('man', 5), 0, waiter, 'discard').acts.includes('hu'));
  S.missing[1] = 'pin';
  const waiter2 = waiter.slice(0, 11).concat(rep('man', 2, 2));
  assert.strictEqual(M.canHuTiles(1, waiter2.concat([T('man', 5)])), true);
  // 四川下家也不能吃
  const chiHand = [T('man', 2), T('man', 3), ...rep('sou', 5, 3), ...rep('sou', 6, 3), ...rep('man', 7, 3), ...rep('sou', 2, 2)];
  assert.ok(!M.optsFor(1, T('man', 4), 0, chiHand, 'discard').acts.includes('chi'));
});

check('MJ-03 刮风下雨三档杠分与已胡不付', () => {
  const S = sichuanState();
  assert.strictEqual(JSON.stringify(M.gangDeltas('direct', 1, 0)), JSON.stringify([-2, 2, 0, 0]));
  assert.strictEqual(JSON.stringify(M.gangDeltas('bent', 0, null)), JSON.stringify([3, -1, -1, -1]));
  assert.strictEqual(JSON.stringify(M.gangDeltas('concealed', 0, null)), JSON.stringify([6, -2, -2, -2]));
  S.huSeats = [2]; // 已胡退出者不参与后续杠分支付
  assert.strictEqual(JSON.stringify(M.gangDeltas('bent', 0, null)), JSON.stringify([2, -1, 0, -1]));
  assert.strictEqual(JSON.stringify(M.gangDeltas('concealed', 1, null)), JSON.stringify([-2, 4, 0, -2]));
  M.applyGangScore('bent', 0, null);
  assert.strictEqual(JSON.stringify(S.scores), JSON.stringify([2, -1, 0, -1]));
  assert.strictEqual(JSON.stringify(S.gangScores), JSON.stringify([2, -1, 0, -1]));
  assert.strictEqual(JSON.stringify(S.handDeltas), JSON.stringify([2, -1, 0, -1]));
});

check('MJ-03 流程：四川直杠即时记账（放杠者付2）', () => {
  const S = sichuanState();
  S.phase = 'discarding'; S.turn = 0; S.counts = [14, 13, 13, 13];
  const filler = [T('sou', 1), T('sou', 3), T('sou', 6), T('sou', 8), T('man', 2), T('man', 4),
    T('man', 6), T('man', 8), T('sou', 2), T('sou', 4)];
  M.setDealerHands([
    [T('man', 5), ...filler, T('sou', 9), T('man', 9), T('sou', 7)],
    [...rep('man', 5, 3), ...filler],
    [...filler, T('sou', 3), T('man', 3), T('sou', 5)],
    [...filler, T('sou', 5), T('man', 7), T('sou', 9)],
  ]);
  hostDo({ kind: 'discard', seat: 0, tile: T('man', 5) });
  assert.ok(S.claim.opts[1].acts.includes('gang'));
  hostDo({ kind: 'decide', seat: 1, act: 'gang' });
  assert.strictEqual(S.phase, 'drawing');
  assert.strictEqual(S.turn, 1);
  assert.strictEqual(JSON.stringify(S.scores), JSON.stringify([-2, 2, 0, 0]));
  assert.strictEqual(JSON.stringify(S.gangScores), JSON.stringify([-2, 2, 0, 0]));
});

check('MJ-03 流程：四川弯杠/暗杠即时记账', () => {
  // 弯杠：加杠无人抢，未胡三家各付1
  let S = sichuanState();
  S.phase = 'discarding'; S.turn = 0; S.dealer = 0; S.counts = [11, 13, 13, 13];
  S.melds[0] = [{ type: 'peng', tiles: rep('man', 5, 3) }];
  const waiter = [T('man', 3), T('man', 4), T('sou', 4), T('sou', 5), T('sou', 6),
    T('sou', 7), T('sou', 8), T('sou', 9), ...rep('sou', 1, 3), ...rep('man', 2, 2)];
  M.setDealerHands([[T('man', 5), T('sou', 9)], waiter, [], []]);
  hostDo({ kind: 'jgang', seat: 0, tile: T('man', 5) });
  hostDo({ kind: 'decide', seat: 1, act: 'pass' });
  assert.strictEqual(S.melds[0][0].type, 'gang');
  assert.strictEqual(JSON.stringify(S.scores), JSON.stringify([3, -1, -1, -1]));
  // 暗杠：未胡三家各付2
  S = sichuanState();
  S.phase = 'discarding'; S.turn = 0; S.counts = [14, 13, 13, 13];
  M.setDealerHands([[...rep('sou', 9, 4), ...rep('man', 1, 3), ...rep('man', 4, 3), ...rep('sou', 2, 3), T('man', 9)], [], [], []]);
  hostDo({ kind: 'agang', seat: 0, tile: T('sou', 9) });
  assert.strictEqual(S.phase, 'drawing');
  assert.strictEqual(JSON.stringify(S.scores), JSON.stringify([6, -2, -2, -2]));
  assert.strictEqual(JSON.stringify(S.gangScores), JSON.stringify([6, -2, -2, -2]));
});

check('MJ-03 血战到底：一家胡后继续，三家胡统一结算，已胡不付自摸', () => {
  const S = sichuanState();
  S.phase = 'discarding'; S.turn = 0; S.dealer = 0; S.counts = [14, 13, 13, 13];
  const waiter = [T('man', 3), T('man', 4), T('sou', 4), T('sou', 5), T('sou', 6),
    T('sou', 7), T('sou', 8), T('sou', 9), ...rep('sou', 1, 3), ...rep('man', 2, 2)];
  const filler = [T('sou', 1), T('sou', 3), T('sou', 6), T('sou', 8), T('man', 2), T('man', 4),
    T('man', 6), T('man', 8), T('sou', 2), T('sou', 4), T('sou', 7), T('man', 9), T('sou', 9)];
  M.setDealerHands([[T('man', 5), ...filler], waiter, WIN_NO_PIN.slice(), WIN_NO_PIN.slice()]);
  // 座位1荣和万5（鸡胡1番，放铳者付），本局不结束
  hostDo({ kind: 'discard', seat: 0, tile: T('man', 5) });
  hostDo({ kind: 'decide', seat: 1, act: 'hu' });
  assert.strictEqual(S.phase, 'drawing');
  assert.strictEqual(S.turn, 2);
  assert.strictEqual(JSON.stringify(S.huSeats), JSON.stringify([1]));
  assert.strictEqual(JSON.stringify(S.scores), JSON.stringify([-1, 1, 0, 0]));
  // 已胡者动作被房主拒绝
  assert.strictEqual(M.hostValidate({ kind: 'discard', seat: 1, tile: T('man', 3) }), null);
  // 座位2自摸（清一色? 无：万+条两门鸡胡1番），未胡的0/3各付1，已胡的1不付
  S.phase = 'discarding'; S.turn = 2; S.counts[2] = 14;
  hostDo({ kind: 'zimo', seat: 2 });
  assert.strictEqual(S.phase, 'drawing');
  assert.strictEqual(S.turn, 3);
  assert.strictEqual(JSON.stringify(S.scores), JSON.stringify([-2, 1, 2, -1]));
  // 座位3自摸第三家胡，统一结算结束
  S.phase = 'discarding'; S.turn = 3; S.counts[3] = 14;
  hostDo({ kind: 'zimo', seat: 3 });
  assert.strictEqual(S.phase, 'finished');
  assert.strictEqual(JSON.stringify(S.settlement.winners), JSON.stringify([1, 2, 3]));
  assert.strictEqual(JSON.stringify(S.scores), JSON.stringify([-3, 1, 2, 0]));
  assert.strictEqual(S.settlement.deltas.reduce((a, b) => a + b, 0), 0);
  assert.strictEqual(S.nextDealer, 1); // 庄家未胡，下家坐庄
});

check('MJ-03 血战摸完流局统一结算，庄家已胡连庄', () => {
  const S = sichuanState();
  S.phase = 'drawing'; S.dealer = 0;
  M.recordBloodHu(0, 4, 'all', '自摸', 0);
  assert.strictEqual(S.phase, 'drawing');
  assert.strictEqual(S.turn, 1);
  M.handle({ kind: 'draw_game' });
  assert.strictEqual(S.phase, 'finished');
  assert.strictEqual(JSON.stringify(S.scores), JSON.stringify([12, -4, -4, -4]));
  assert.strictEqual(S.nextDealer, 0);
  assert.strictEqual(JSON.stringify(S.settlement.winners), JSON.stringify([0]));
});

// ---------- MJ-04 换三张 ----------
check('MJ-04 掷骰方向映射：1-2下家 3-4对家 5-6上家', () => {
  assert.strictEqual([1,2,3,4,5,6].map((d) => M.swapDirForDice(d)).join(','), '1,1,2,2,3,3');
  // 四家收到同一 start 事件方向一致
  const S = M.fresh(); M.setState(S);
  M.setMe('a', ['a','b','c','d'].map((id) => ({ id, name: id })));
  M.handle({ kind: 'start', seats: ['a','b','c','d'], left: 56, dealer: 0, config: { ling: 1, variant: 'sichuan' }, swapDice: 6, swapDeadline: 123 });
  assert.strictEqual(M.getState().phase, 'huan3');
  assert.strictEqual(M.getState().swap.dir, 3);
  assert.strictEqual(M.getState().swap.deadline, 123);
  // 广东开局不进换三张（回归）
  M.handle({ kind: 'start', seats: ['a','b','c','d'], left: 84, dealer: 0, config: { ling: 1, variant: 'guangdong' } });
  // start 只在 waiting/finished 生效，先重置
  M.setState(M.fresh());
  M.handle({ kind: 'start', seats: ['a','b','c','d'], left: 84, dealer: 0, config: { ling: 1, variant: 'guangdong' } });
  assert.strictEqual(M.getState().phase, 'drawing');
  assert.strictEqual(M.getState().swap, null);
});

function swapState(dir) {
  const S = M.fresh();
  S.config = { ling: 1, variant: 'sichuan' }; S.configLocked = true;
  S.seats = ['a','b','c','d']; S.phase = 'huan3'; S.counts = [13,13,13,13];
  S.swap = { dice: dir === 1 ? 1 : dir === 2 ? 3 : 5, dir, deadline: Date.now() + M.SWAP_MS, done: [false,false,false,false] };
  M.setState(S);
  M.setMe('a', S.seats.map((id) => ({ id, name: id })));
  M.setDealerSwap(null);
  return S;
}
const SWAP_HANDS = () => [
  [T('man',1),T('man',2),T('man',3), ...rep('sou',5,3), ...rep('pin',6,3), ...rep('sou',7,2), ...rep('pin',8,2)],
  [T('sou',1),T('sou',2),T('sou',3), ...rep('man',5,3), ...rep('pin',6,3), ...rep('man',7,2), ...rep('pin',8,2)],
  [T('pin',1),T('pin',2),T('pin',3), ...rep('man',5,3), ...rep('sou',6,3), ...rep('man',7,2), ...rep('sou',8,2)],
  [T('man',9),T('man',8),T('man',7), ...rep('sou',5,3), ...rep('pin',6,3), ...rep('sou',7,2), ...rep('pin',8,2)],
];

check('MJ-04 四家锁定后原子交换进定缺，张数不变、花色按方向轮换', () => {
  const S = swapState(1); // 下家
  M.setDealerHands(SWAP_HANDS());
  M.hostProcess({ kind: 'swap3', seat: 0, tiles: [T('man',1),T('man',2),T('man',3)] }, 0);
  assert.strictEqual(S.phase, 'huan3');
  assert.strictEqual(JSON.stringify(S.swap.done), JSON.stringify([true,false,false,false]));
  // 重复锁定/混门/没牌被拒
  assert.strictEqual(M.hostValidate({ kind: 'swap3', seat: 0, tiles: [T('sou',5),T('sou',5),T('sou',5)] }), null);
  assert.strictEqual(M.hostValidate({ kind: 'swap3', seat: 1, tiles: [T('sou',1),T('man',5),T('sou',3)] }), null);
  assert.strictEqual(M.hostValidate({ kind: 'swap3', seat: 1, tiles: [T('pin',1),T('pin',2),T('pin',3)] }), null);
  M.hostProcess({ kind: 'swap3', seat: 1, tiles: [T('sou',1),T('sou',2),T('sou',3)] }, 1);
  M.hostProcess({ kind: 'swap3', seat: 2, tiles: [T('pin',1),T('pin',2),T('pin',3)] }, 2);
  M.hostProcess({ kind: 'swap3', seat: 3, tiles: [T('man',9),T('man',8),T('man',7)] }, 3);
  assert.strictEqual(S.phase, 'dingque');
  const hands = M.getDealerHands();
  hands.forEach((h) => assert.strictEqual(h.length, 13));
  const has = (h, s, v) => h.some((t) => t.s === s && t.v === v);
  assert.ok(has(hands[1], 'man', 1) && !has(hands[0], 'man', 1)); // 0 的万123 给了下家1
  assert.ok(has(hands[2], 'sou', 1) && has(hands[3], 'pin', 1) && has(hands[0], 'man', 9)); // 轮换一圈
});

check('MJ-04 超时自动选：够3张的最少花色补足，未锁定者房主注入', () => {
  // 最少花色只有2张时跳过，选够3张里最少的
  const hand = [T('pin',1),T('pin',2), ...rep('sou',5,4), ...rep('man',6,7)];
  const picked = M.pickSwapTiles(hand);
  assert.strictEqual(picked.length, 3);
  assert.ok(picked.every((t) => t.s === 'sou'));
  const S = swapState(2); // 对家
  M.setDealerHands(SWAP_HANDS());
  M.hostProcess({ kind: 'swap3', seat: 0, tiles: [T('man',1),T('man',2),T('man',3)] }, 0);
  M.onSwapTimeout(); // 其余三家超时自动选
  assert.strictEqual(S.phase, 'dingque');
  const hands = M.getDealerHands();
  hands.forEach((h) => assert.strictEqual(h.length, 13));
  // 对家交换：0 的万123 到 2 手里
  assert.ok(hands[2].some((t) => t.s === 'man' && t.v === 1));
  assert.ok(!hands[0].some((t) => t.s === 'man' && t.v === 1));
});

check('MJ-07 布局：无侧边栏、听牌在手牌上方、罗盘居中做大', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'web', 'games', 'mahjong', 'index.html'), 'utf8');
  assert.ok(!html.includes('<aside>'), '侧边栏已去掉');
  assert.ok(html.includes("id='mj-info'") && html.includes("id='waits'"));
  assert.ok(/#waits \{ position: absolute;[^}]*bottom: 17%/.test(html), '听牌提示锚定手牌上方');
  assert.ok(html.includes('calc((100vh - 72px) * 960 / 800)'), '牌桌按视口高度放大占满');
  const js = fs.readFileSync(path.join(__dirname, '..', 'web', 'games', 'mahjong', 'mahjong.js'), 'utf8');
  assert.ok(js.includes('const cx = W / 2, cy = 300, R = 92'), '罗盘居中半径92');
  // 弃牌分区不压罗盘（罗盘 x 388-572, y 208-392）
  const top = M.discardSlot(2, 17); // 对家第18张（第2行末）
  assert.ok(top.y + top.h <= 208 + 12, '对家弃牌在罗盘上方');
  const bottom = M.discardSlot(0, 0);
  assert.ok(bottom.y >= 392, '自己弃牌在罗盘下方');
});

console.log('\n' + passed + ' tests passed');
