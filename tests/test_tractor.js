/* 拖拉机规则单测：node tests/test_tractor.js 直接运行，无依赖。 */
'use strict';
const assert = require('assert');
require('../web/games/tractor/tractor_engine.js');
const E = globalThis.TractorEngine;

let nextId = 0;
const c = (suit, rank) => ({ id: nextId++, suit: suit, rank: rank });
const pair = (suit, rank) => [c(suit, rank), c(suit, rank)];

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('ok - ' + name);
}

// 打 5、红桃主（下同，未注明时）
const T5 = { suit: 'H', level: 5 };

function kinds(cards, T) {
  return E.decompose(cards, T || T5).map((x) => x.kind + ':' + x.pairs + ':' + x.max);
}

// 四家各出一手（手牌即所出牌），返回赢墩座位
function trickWinner(hands, T) {
  const g = E.createGame();
  g.phase = 'play'; g.T = T || T5; g.hands = hands; g.turn = 0;
  hands.forEach((hand, seat) => {
    const r = E.play(g, seat, hand.map((x) => x.id));
    assert.strictEqual(r.ok, true, 'seat ' + seat + ' 出牌应成功: ' + JSON.stringify(r));
  });
  return g.lastTrick.winner;
}

// ---- 1. 连对识别：级牌抽走后上下点数相邻 ----

test('打5时副牌44+66是连对，55是主牌对', () => {
  assert.deepStrictEqual(kinds([...pair('S', 4), ...pair('S', 6)]), ['tractor:2:6']);
  assert.deepStrictEqual(kinds(pair('S', 5)), ['pair:1:180']); // 副级牌对
  assert.strictEqual(E.leadInfo([...pair('S', 4), ...pair('S', 6)], T5).kind, 'tractor');
});

test('副牌连对跨级牌的长连对与间隔', () => {
  // 3-4-6-7（5 被抽走）在打 5 时是 4 连对
  assert.deepStrictEqual(
    kinds([...pair('S', 3), ...pair('S', 4), ...pair('S', 6), ...pair('S', 7)]),
    ['tractor:4:7']);
  // 4 与 7 之间隔着 6，不是连对
  assert.deepStrictEqual(kinds([...pair('S', 4), ...pair('S', 7)]), ['pair:1:7', 'pair:1:4']);
  // 不同花色的对子不能连
  assert.deepStrictEqual(kinds([...pair('S', 6), ...pair('D', 7)]), ['pair:1:7', 'pair:1:6']);
});

test('主牌连对顺序：A<副级<主级<小王<大王', () => {
  assert.deepStrictEqual(kinds([...pair('H', 14), ...pair('S', 5)]), ['tractor:2:180']); // 主A对+副级对
  assert.deepStrictEqual(kinds([...pair('S', 5), ...pair('H', 5)]), ['tractor:2:190']); // 副级对+主级对
  assert.deepStrictEqual(kinds([...pair('H', 5), ...pair('X', 15)]), ['tractor:2:215']); // 主级对+小王对
  assert.deepStrictEqual(kinds([...pair('X', 15), ...pair('X', 16)]), ['tractor:2:216']); // 小王对+大王对
  // 全链 5 连对
  assert.deepStrictEqual(
    kinds([...pair('H', 14), ...pair('D', 5), ...pair('H', 5), ...pair('X', 15), ...pair('X', 16)]),
    ['tractor:5:216']);
  // 主K对与副级对之间隔着主A，不是连对
  assert.deepStrictEqual(kinds([...pair('H', 13), ...pair('S', 5)]), ['pair:1:180', 'pair:1:113']);
  // 主牌同样跨级牌相邻：主44+主66
  assert.deepStrictEqual(kinds([...pair('H', 4), ...pair('H', 6)]), ['tractor:2:106']);
});

test('副级牌不同花色不成对、同级', () => {
  assert.deepStrictEqual(kinds([c('S', 5), c('D', 5)]), ['single:0:180', 'single:0:180']);
  assert.deepStrictEqual(kinds(pair('D', 5)), ['pair:1:180']); // 与黑桃副级对同级，不分花色
});

test('无主与打2/打A的连对边界', () => {
  const noTrump = { suit: null, level: 5 };
  assert.deepStrictEqual(kinds([...pair('S', 5), ...pair('X', 15)], noTrump), ['tractor:2:215']); // 级牌对+小王对
  const T2 = { suit: 'H', level: 2 };
  assert.deepStrictEqual(kinds([...pair('S', 3), ...pair('S', 4)], T2), ['tractor:2:4']);
  assert.deepStrictEqual(kinds([...pair('H', 14), ...pair('S', 2)], T2), ['tractor:2:180']);
  const TA = { suit: 'H', level: 14 };
  assert.deepStrictEqual(kinds([...pair('S', 12), ...pair('S', 13)], TA), ['tractor:2:13']);
  assert.deepStrictEqual(kinds([...pair('H', 13), ...pair('S', 14)], TA), ['tractor:2:180']); // 主K对+副A对
});

// ---- 2. 赢墩须同牌型 ----

test('领对K，主A+杂牌不赢墩', () => {
  const winner = trickWinner([
    pair('S', 13),              // 领出对K
    [c('H', 14), c('H', 3)],    // 主A带小主牌：不是对子
    pair('S', 3),
    pair('D', 2),
  ]);
  assert.strictEqual(winner, 0);
});

test('领对子：主牌对子杀、同花色大对赢、小对不赢', () => {
  assert.strictEqual(trickWinner([pair('S', 13), pair('H', 3), pair('S', 3), pair('D', 2)]), 1); // 小主对杀对K
  assert.strictEqual(trickWinner([pair('S', 13), pair('S', 14), pair('S', 3), pair('D', 2)]), 1); // 对A赢对K
  assert.strictEqual(trickWinner([pair('S', 13), pair('S', 12), pair('S', 3), pair('D', 2)]), 0); // 对Q不赢
});

test('领主牌对子：副级对大过主K对、主级对大过副级对、副级对之间同级不赢', () => {
  assert.strictEqual(trickWinner([pair('H', 13), pair('S', 5), pair('H', 3), pair('D', 2)]), 1);
  assert.strictEqual(trickWinner([pair('S', 5), pair('H', 5), pair('H', 3), pair('D', 2)]), 1);
  assert.strictEqual(trickWinner([pair('S', 5), pair('D', 5), pair('H', 3), pair('C', 2)]), 0);
});

test('领拖拉机：非拖拉机的主牌对子不赢，主牌拖拉机杀，同花色大拖拉机赢', () => {
  const lead = () => [...pair('S', 3), ...pair('S', 4)];
  const filler = () => [...pair('S', 9), ...pair('S', 12)]; // 同花色两对非连对
  const discard = () => [...pair('D', 2), ...pair('D', 3)];
  assert.strictEqual(trickWinner([lead(), [...pair('H', 6), ...pair('H', 9)], filler(), discard()]), 0);
  assert.strictEqual(trickWinner([lead(), [...pair('H', 6), ...pair('H', 7)], filler(), discard()]), 1);
  assert.strictEqual(trickWinner([lead(), [...pair('S', 6), ...pair('S', 7)], filler(), discard()]), 1);
  assert.strictEqual(
    trickWinner([[...pair('S', 6), ...pair('S', 7)], lead(), filler(), discard()]), 0); // 小拖拉机不赢
});

test('领单张：主牌单张赢、异花色大牌不赢（原有行为不回归）', () => {
  assert.strictEqual(trickWinner([[c('S', 13)], [c('H', 3)], [c('S', 3)], [c('D', 14)]]), 1);
  assert.strictEqual(trickWinner([[c('S', 13)], [c('D', 14)], [c('S', 3)], [c('D', 3)]]), 0);
});

// ---- 3. 跟牌强制跟拖拉机 ----

function gameWithLead(leadCards, followerHand) {
  const g = E.createGame();
  g.phase = 'play'; g.T = T5; g.turn = 0;
  g.hands = [leadCards, followerHand, [], []];
  const r = E.play(g, 0, leadCards.map((x) => x.id));
  assert.strictEqual(r.ok, true, '领出应成功: ' + JSON.stringify(r));
  return g;
}

test('领拖拉机时有拖拉机必须跟拖拉机', () => {
  const tractor = [...pair('S', 6), ...pair('S', 7)];
  const nonTractorPairs = [...pair('S', 9), ...pair('S', 12)];
  const g = gameWithLead([...pair('S', 3), ...pair('S', 4)], [...tractor, ...nonTractorPairs]);
  const bad = E.play(g, 1, nonTractorPairs.map((x) => x.id));
  assert.strictEqual(bad.ok, false);
  assert.ok(bad.error.indexOf('拖拉机') >= 0, '错误信息应提及拖拉机: ' + bad.error);
  const good = E.play(g, 1, tractor.map((x) => x.id));
  assert.strictEqual(good.ok, true, JSON.stringify(good));
});

test('领拖拉机时无拖拉机可跟对子', () => {
  const hand = [...pair('S', 9), ...pair('S', 12)];
  const g = gameWithLead([...pair('S', 3), ...pair('S', 4)], hand);
  assert.strictEqual(E.play(g, 1, hand.map((x) => x.id)).ok, true);
});

test('领长拖拉机时自有较短拖拉机也必须跟出', () => {
  // 领出 334466（打5时 3-4-6 连对）；跟牌方有 7788 拖拉机 + 两对散对
  const shortTractor = [...pair('S', 7), ...pair('S', 8)];
  const pair10 = pair('S', 10);
  const pairQ = pair('S', 12);
  const g = gameWithLead(
    [...pair('S', 3), ...pair('S', 4), ...pair('S', 6)],
    [...shortTractor, ...pair10, ...pairQ]);
  const bad = E.play(g, 1, [...pair10, ...pairQ, ...shortTractor.slice(0, 2)].map((x) => x.id));
  assert.strictEqual(bad.ok, false);
  assert.ok(bad.error.indexOf('拖拉机') >= 0, '错误信息应提及拖拉机: ' + bad.error);
  const good = E.play(g, 1, [...shortTractor, ...pair10].map((x) => x.id));
  assert.strictEqual(good.ok, true, JSON.stringify(good));
});

test('超时自动跟牌也跟出拖拉机', () => {
  // 手牌最小两对（33+66）不是拖拉机，但有 6677 拖拉机，自动出牌须选拖拉机且能通过校验
  const hand = [...pair('S', 3), ...pair('S', 6), ...pair('S', 7), ...pair('S', 9)];
  const g = gameWithLead([...pair('S', 10), ...pair('S', 11)], hand);
  const a = E.autoAction(g, 1);
  const picked = hand.filter((x) => a.ids.indexOf(x.id) >= 0);
  assert.deepStrictEqual(kinds(picked), ['tractor:2:7']);
  assert.strictEqual(E.play(g, 1, a.ids).ok, true);
});

console.log('\n' + passed + ' tests passed');
