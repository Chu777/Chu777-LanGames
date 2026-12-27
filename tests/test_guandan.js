/* 掼蛋规则单测：node tests/test_guandan.js（无依赖，断言失败即非零退出） */
'use strict';
const assert = require('assert');
require('../web/games/guandan/guandan_engine.js');
const E = globalThis.GuandanEngine;

let id = 0;
const C = (suit, rank) => ({ id: id++, suit, rank });
const cards = (suit, ranks) => ranks.map((r) => C(suit, r));
const bomb = (rank, n) => E.analyze(cards('S', Array(n).fill(rank)), 2);
let passed = 0;
function check(name, fn) { fn(); passed++; console.log('ok -', name); }

/* 1. 同花顺相当于 5 张炸弹：>普通 5 炸、<6 炸及以上，王炸最大 */
check('同花顺炸弹层级', () => {
  const sf = E.analyze(cards('S', [3, 4, 5, 6, 7]), 2);
  assert.strictEqual(sf.type, 'straightFlush');
  assert.ok(E.beats(sf, bomb(9, 4)), '同花顺 > 4 张炸弹');
  assert.ok(E.beats(sf, bomb(14, 5)), '同花顺 > 普通 5 张炸弹（哪怕 A 炸）');
  assert.ok(!E.beats(bomb(14, 5), sf), '普通 5 张炸弹压不过同花顺');
  for (const n of [6, 7, 8]) {
    assert.ok(E.beats(bomb(3, n), sf), n + ' 张炸弹 > 同花顺');
    assert.ok(!E.beats(sf, bomb(3, n)), '同花顺压不过 ' + n + ' 张炸弹');
  }
  const king = E.analyze([C('J', 16), C('J', 16), C('J', 17), C('J', 17)], 2);
  assert.strictEqual(king.type, 'kingBomb');
  assert.ok(E.beats(king, sf) && !E.beats(sf, king), '王炸 > 同花顺');
  const sfHigh = E.analyze(cards('H', [10, 11, 12, 13, 14]), 2);
  assert.ok(E.beats(sfHigh, sf) && !E.beats(sf, sfHigh), '同花顺之间比大小');
  const straight = E.analyze([C('S', 8), C('H', 9), C('C', 10), C('D', 11), C('S', 12)], 2);
  assert.ok(E.beats(sf, straight), '同花顺 > 非炸弹牌型');
});

/* 2. A 作最小：A2345 顺子/同花顺、AA2233 连对、AAA222 钢板 */
check('A 低位牌型', () => {
  const st = E.analyze([C('S', 14), C('H', 2), C('C', 3), C('D', 4), C('S', 5)], 7);
  assert.strictEqual(st.type, 'straight');
  assert.strictEqual(st.key, 1, 'A2345 为最小顺子');
  const sfLow = E.analyze(cards('S', [14, 2, 3, 4, 5]), 7);
  assert.strictEqual(sfLow.type, 'straightFlush', 'A2345 同花顺可识别');
  assert.strictEqual(sfLow.key, 1);
  const sf23456 = E.analyze(cards('S', [2, 3, 4, 5, 6]), 7);
  assert.ok(E.beats(sf23456, sfLow) && !E.beats(sfLow, sf23456), 'A2345 同花顺最小');
  const tube = E.analyze([C('S', 14), C('H', 14), C('S', 2), C('H', 2), C('S', 3), C('H', 3)], 7);
  assert.strictEqual(tube.type, 'tube', 'AA2233 连对可识别');
  assert.strictEqual(tube.key, 1);
  const steel = E.analyze([C('S', 14), C('H', 14), C('C', 14), C('S', 2), C('H', 2), C('C', 2)], 7);
  assert.strictEqual(steel.type, 'steel', 'AAA222 钢板可识别');
  assert.strictEqual(steel.key, 1);
  const steel222 = E.analyze(cards('S', [2, 2, 2]).concat(cards('H', [3, 3, 3])), 7);
  assert.ok(E.beats(steel222, steel), '222333 > AAA222');
});

/* 3. 双贡配对：末游->头游、三游->二游 */
check('双贡配对', () => {
  // 名次 0,2,1,3：0/2 队双下，末游 3 贡头游 0，三游 1 贡二游 2
  assert.deepStrictEqual(E.tributePlan([0, 2, 1, 3]), {
    mode: 'double', pairs: [{ from: 3, to: 0 }, { from: 1, to: 2 }]
  });
  assert.deepStrictEqual(E.tributePlan([1, 3, 0, 2]), {
    mode: 'double', pairs: [{ from: 2, to: 1 }, { from: 0, to: 3 }]
  });
  // 单贡：末游（对方）贡头游；末游是头游对家则免贡
  assert.deepStrictEqual(E.tributePlan([0, 1, 2, 3]), {
    mode: 'single', pairs: [{ from: 3, to: 0 }]
  });
  assert.deepStrictEqual(E.tributePlan([0, 1, 3, 2]), { mode: 'none', pairs: [] });
});

/* 4. 接风：出完者最后一手无人压过，对家领出 */
check('对家接风', () => {
  const g = E.newGame();
  g.phase = 'play'; g.level = 2;
  g.hands = [[], [C('S', 3)], [C('S', 4)], [C('S', 5)]];
  g.finish = [0]; // 头游 0 已出完，其最后一手在桌面
  g.table = { seat: 0, combo: E.analyze([C('S', 14)], 2), labels: ['♠A'] };
  g.turn = 1; g.passes = 0;
  assert.ok(E.pass(g, 1).ok);
  assert.ok(E.pass(g, 2).ok);
  assert.ok(E.pass(g, 3).ok);
  assert.strictEqual(g.table, null);
  assert.strictEqual(g.turn, 2, '对家（2 号座）接风，而非下家 1 号座');
  // 未出完者赢下桌面则自己继续领出
  const g2 = E.newGame();
  g2.phase = 'play'; g2.level = 2;
  g2.hands = [[C('S', 3)], [C('S', 4)], [C('S', 5)], [C('S', 6)]];
  g2.table = { seat: 1, combo: E.analyze([C('S', 14)], 2), labels: ['♠A'] };
  g2.turn = 2; g2.passes = 0;
  E.pass(g2, 2); E.pass(g2, 3); E.pass(g2, 0);
  assert.strictEqual(g2.turn, 1);
});

/* 5. 进贡不可贡逢人配（红桃级牌） */
check('进贡避开逢人配', () => {
  const wild = C('H', 5);
  const hand = [wild, C('S', 14), C('S', 13), C('C', 3)];
  const t = E.tributeCard(hand, 5);
  assert.strictEqual(t.rank, 14, '贡最大非逢人配（A），不贡红桃 5');
  const levelCard = C('S', 5);
  assert.strictEqual(E.tributeCard([C('H', 5), levelCard, C('S', 14)], 5), levelCard,
    '非红桃级牌可进贡且大于 A');
  const joker = C('J', 17);
  assert.strictEqual(E.tributeCard([C('H', 5), joker], 5), joker, '有大王贡大王');
});

/* 6. 还贡无合格牌不卡死：允许/自动还最小牌；有合格牌时仍须还合格牌 */
check('还贡无合格牌', () => {
  function returnGame(hand) {
    const g = E.newGame();
    g.phase = 'return'; g.level = 5; g.leader = 0; g.deadline = 1000;
    g.hands = [hand, [], [], []];
    g.pending = [{ from: 0, to: 3 }];
    return g;
  }
  // 全是 J 以上（含逢人配/王）：只能还最小的 J
  const j1 = C('S', 11), j2 = C('H', 11), q = C('S', 12);
  const g = returnGame([q, C('H', 5), C('J', 17), j1, C('S', 14)]);
  assert.ok(!E.returnCard(g, 0, q.id).ok, '有更小牌时不能还 Q');
  assert.ok(E.returnCard(g, 0, j1.id).ok, '无合格牌时可还最小牌 J');
  assert.strictEqual(g.phase, 'play');
  assert.strictEqual(g.hands[3].length, 1);
  // 两张同为最小都可还
  const g2 = returnGame([j2, C('S', 13)]);
  assert.ok(E.returnCard(g2, 0, j2.id).ok);
  // 超时自动还贡不卡死
  const g3 = returnGame([C('S', 12), C('S', 11), C('J', 16)]);
  E.tick(g3, 2000);
  assert.strictEqual(g3.phase, 'play', 'tick 自动还最小牌后进入出牌');
  assert.strictEqual(g3.hands[3][0].rank, 11);
  // 有合格牌时仍须还 2-10 非级牌
  const nine = C('S', 9), jack = C('S', 11);
  const g4 = returnGame([nine, jack, C('S', 5)]);
  assert.ok(!E.returnCard(g4, 0, jack.id).ok, '有合格牌时不能还 J');
  assert.ok(!E.returnCard(g4, 0, g4.hands[0][2].id).ok, '不能还级牌');
  assert.ok(E.returnCard(g4, 0, nine.id).ok);
  assert.strictEqual(E.returnChoice([C('S', 12), C('S', 11)], 5).rank, 11);
});

console.log('\n' + passed + ' 组测试全部通过');
