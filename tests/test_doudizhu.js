'use strict';
/* 斗地主规则单测：node tests/test_doudizhu.js（无依赖） */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const sandbox = {
  window: {},
  Cards: { RANKS: ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'] },
  console,
};
vm.createContext(sandbox);
vm.runInContext(
  fs.readFileSync(path.join(__dirname, '..', 'web', 'games', 'doudizhu', 'doudizhu_engine.js'), 'utf8'),
  sandbox,
);
const { classify, beats, candidates } = sandbox.window.DoudizhuEngine;

// 按点数列表造牌，同点数依次分配不同花色；'J0'/'J1' 为小王/大王
function cards(ranks) {
  const seen = {};
  const suits = ['S', 'H', 'C', 'D'];
  return ranks.map((rank) => {
    if (rank === 'J0' || rank === 'J1') return { suit: 'X', rank };
    const i = seen[rank] || 0;
    seen[rank] = i + 1;
    return { suit: suits[i], rank };
  });
}
const cls = (ranks) => classify(cards(ranks));
// classify 返回的对象来自 vm realm，deepStrictEqual 会因原型不同失败，逐字段比
function assertCombo(actual, type, key, len, n) {
  assert.ok(actual, '应识别出牌型');
  assert.strictEqual(actual.type, type);
  assert.strictEqual(actual.key, key);
  assert.strictEqual(actual.len, len);
  assert.strictEqual(actual.n, n);
}

let passed = 0;
function ok(name, fn) {
  fn();
  passed++;
  console.log('ok -', name);
}

// ---- 四带二识别 ----
ok('四带二单识别（四张+两单 / 四张+一对）', () => {
  assertCombo(cls(['3', '3', '3', '3', '4', '5']), 'four2', 0, 1, 6);
  assert.strictEqual(cls(['3', '3', '3', '3', '4', '4']).type, 'four2');
  assert.strictEqual(cls(['2', '2', '2', '2', 'J0', 'J1']).type, 'four2');
  assert.strictEqual(cls(['2', '2', '2', '2', '3', '4']).key, 12);
});

ok('四带二对识别（四张+两对）', () => {
  assertCombo(cls(['3', '3', '3', '3', '4', '4', '5', '5']), 'four2pair', 0, 1, 8);
  assert.strictEqual(cls(['K', 'K', 'K', 'K', '3', '3', '2', '2']).key, 10);
});

ok('四带二非法组合返回 null', () => {
  assert.strictEqual(cls(['3', '3', '3', '3', '4']), null); // 只带一张
  assert.strictEqual(cls(['3', '3', '3', '3', '4', '4', '5']), null); // 带三张
  assert.strictEqual(cls(['3', '3', '3', '3', '4', '4', '5', '6']), null); // 8 张但不是两对
  assert.strictEqual(cls(['3', '3', '3', '4', '4', '5', '5']), null); // 三张不是四张
});

// ---- 四带二大小比较 ----
ok('四带二同型比四张点数，异型互不压', () => {
  const low = cls(['3', '3', '3', '3', '4', '5']);
  const high = cls(['4', '4', '4', '4', '3', '5']);
  assert.strictEqual(beats(high, low), true);
  assert.strictEqual(beats(low, high), false);
  assert.strictEqual(beats(low, null), true); // 领出可出
  const pairLow = cls(['3', '3', '3', '3', '4', '4', '5', '5']);
  const pairHigh = cls(['5', '5', '5', '5', '3', '3', '4', '4']);
  assert.strictEqual(beats(pairHigh, pairLow), true);
  assert.strictEqual(beats(pairLow, pairHigh), false);
  // 四带二单 vs 四带二对：张数不同，互不压
  assert.strictEqual(beats(pairHigh, low), false);
  assert.strictEqual(beats(low, pairLow), false);
  // 四带二 vs 三带一：异型互不压
  assert.strictEqual(beats(low, cls(['9', '9', '9', '3'])), false);
});

ok('四带二不是炸弹：被炸弹/王炸压，也压不过炸弹', () => {
  const four2 = cls(['2', '2', '2', '2', '3', '4']);
  const bomb = cls(['3', '3', '3', '3']);
  const rocket = cls(['J0', 'J1']);
  assert.strictEqual(beats(bomb, four2), true);
  assert.strictEqual(beats(four2, bomb), false);
  assert.strictEqual(beats(rocket, four2), true);
  assert.strictEqual(beats(four2, rocket), false);
});

// ---- 提示候选：飞机带翅膀 / 四带二 ----
function candidateTypes(hand) {
  return candidates(cards(hand)).map((c) => classify(c)).filter(Boolean);
}

ok('提示候选含飞机带单、飞机带对、纯飞机（2 组）', () => {
  const types = candidateTypes(['3', '3', '3', '4', '4', '4', '5', '6', '9']);
  assert.ok(types.some((t) => t.type === 'plane1' && t.len === 2 && t.key === 1), 'plane1');
  assert.ok(types.some((t) => t.type === 'plane' && t.len === 2), 'plane');
  const types2 = candidateTypes(['3', '3', '3', '4', '4', '4', '5', '5', '6', '6']);
  assert.ok(types2.some((t) => t.type === 'plane2' && t.len === 2 && t.key === 1), 'plane2');
});

ok('提示候选能压过上家飞机带翅膀', () => {
  const prev = cls(['3', '3', '3', '4', '4', '4', '5', '6']); // 飞机带单 333444+56
  const hand = cards(['4', '4', '4', '5', '5', '5', '6', '7', '9', '9', '9', '9']);
  const hit = candidates(hand)
    .map((c) => classify(c))
    .find((t) => t && t.type === 'plane1' && beats(t, prev));
  assert.ok(hit, '应找到可压过的飞机带单（而非只能出炸弹）');
  const prev2 = cls(['3', '3', '3', '4', '4', '4', '5', '5', '6', '6']); // 飞机带对
  const hit2 = candidateTypes(['5', '5', '5', '6', '6', '6', '7', '7', '8', '8'])
    .find((t) => t.type === 'plane2' && beats(t, prev2));
  assert.ok(hit2, '应找到可压过的飞机带对');
});

ok('提示候选含四带二单/四带二对', () => {
  const types = candidateTypes(['3', '3', '3', '3', '4', '5', '6', '6', '7', '7']);
  assert.ok(types.some((t) => t.type === 'four2' && t.key === 0), 'four2');
  assert.ok(types.some((t) => t.type === 'four2pair' && t.key === 0), 'four2pair');
});

// ---- 回归：原有牌型不变 ----
ok('回归：顺子/炸弹/王炸/三带对/飞机带单识别不变', () => {
  assert.strictEqual(cls(['3', '4', '5', '6', '7']).type, 'straight');
  assert.strictEqual(cls(['3', '3', '3', '3']).type, 'bomb');
  assert.strictEqual(cls(['J0', 'J1']).type, 'rocket');
  assert.strictEqual(cls(['3', '3', '3', '4', '4']).type, 'triple2');
  assert.strictEqual(cls(['3', '3', '3', '4', '4', '4', '5', '6']).type, 'plane1');
  assert.strictEqual(cls(['3', '3', '3', '3', '4', '4', '5', '5']).type, 'four2pair');
});

console.log(`\ntest_doudizhu: ${passed} passed`);
