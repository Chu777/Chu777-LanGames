'use strict';
/* 象棋重复/长将 + 五子棋座位校验单测：node tests/test_chess_gomoku.js（无依赖） */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load(rel, sandbox) {
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', rel), 'utf8'), sandbox);
  return sandbox;
}

let passed = 0;
function ok(name, fn) {
  fn();
  passed++;
  console.log('ok -', name);
}

// ================= 象棋 =================
const Xiangqi = load('web/games/chess/xiangqi.js', { window: {}, console }).window.Xiangqi;

function boardWith(pieces) {
  const b = Array.from({ length: 10 }, () => Array(9).fill(null));
  pieces.forEach(([t, s, x, y]) => { b[y][x] = { t, s }; });
  return b;
}
function play(state, moves) {
  let s = state;
  let res = null;
  for (const [from, to, side] of moves) {
    res = Xiangqi.makeMove(s, from, to, side);
    assert.ok(res, `走子应合法: ${side} ${from}->${to}`);
    s = Object.assign({}, s, res);
  }
  return { state: s, res };
}

ok('象棋：同一局面重复 3 次判和（第 2 次不判）', () => {
  // 红车 (0,5)<->(1,5)，黑车 (8,4)<->(7,4)，往返一轮回到初始局面
  const init = {
    board: boardWith([['k', 'r', 4, 9], ['k', 'b', 3, 0], ['r', 'r', 0, 5], ['r', 'b', 8, 4]]),
    turn: 'r', winner: null,
  };
  const cycle = [
    [[0, 5], [1, 5], 'r'], [[8, 4], [7, 4], 'b'],
    [[1, 5], [0, 5], 'r'], [[7, 4], [8, 4], 'b'],
  ];
  const once = play(init, cycle);
  assert.strictEqual(once.res.repetition, 2);
  assert.strictEqual(once.res.draw, false);
  assert.strictEqual(once.res.winner, null);
  const twice = play(once.state, cycle);
  assert.strictEqual(twice.res.repetition, 3);
  assert.strictEqual(twice.res.draw, true);
  assert.strictEqual(twice.res.winner, null);
  assert.strictEqual(twice.res.reason, 'repetition');
  // 判和后不能再走
  assert.strictEqual(Xiangqi.makeMove(twice.state, [0, 5], [1, 5], 'r'), null);
});

ok('象棋：长将一方判负', () => {
  // 红车每步将军、黑将左右躲闪，局面往返重复
  const init = {
    board: boardWith([['k', 'r', 5, 9], ['k', 'b', 4, 0], ['r', 'r', 3, 5]]),
    turn: 'r', winner: null,
  };
  const cycle = [
    [[3, 5], [4, 5], 'r'], // 将军
    [[4, 0], [3, 0], 'b'],
    [[4, 5], [3, 5], 'r'], // 将军
    [[3, 0], [4, 0], 'b'],
  ];
  const once = play(init, cycle);
  assert.strictEqual(once.res.repetition, 2);
  assert.strictEqual(once.res.winner, null);
  const twice = play(once.state, cycle);
  assert.strictEqual(twice.res.repetition, 3);
  assert.strictEqual(twice.res.draw, false);
  assert.strictEqual(twice.res.winner, 'b'); // 红方长将判负，黑方胜
  assert.strictEqual(twice.res.reason, 'perpetual check');
});

ok('象棋：positionKey 区分行棋方，普通走子不受影响', () => {
  const b = Xiangqi.initial();
  assert.notStrictEqual(Xiangqi.positionKey(b, 'r'), Xiangqi.positionKey(b, 'b'));
  const res = Xiangqi.makeMove({ board: b, turn: 'r', winner: null }, [0, 6], [0, 5], 'r');
  assert.ok(res && !res.winner && !res.draw && res.repetition === 1);
});

// ================= 五子棋 =================
// gomoku.js 是浏览器 IIFE，用最小 DOM/GameBus 桩加载，只测导出的 relayAllowed
function loadGomoku() {
  const ctx = new Proxy({}, {
    get: (t, p) => (p in t ? t[p] : () => ({ addColorStop() {} })),
    set: (t, p, v) => { t[p] = v; return true; },
  });
  const el = () => ({
    addEventListener() {}, classList: { toggle() {} },
    textContent: '', hidden: false, disabled: false,
    width: 0, height: 0, getContext: () => ctx,
  });
  const sandbox = {
    window: {},
    document: { getElementById: el },
    GameBus: { fromLocation: () => ({ on() {}, send() {}, connect: () => Promise.resolve() }) },
    setInterval: () => 0,
    clearTimeout: () => {},
    console,
  };
  return load('web/games/gomoku/gomoku.js', sandbox).window.GomokuRules;
}
const { relayAllowed } = loadGomoku();

// 基础局面：黑(1)刚落子，白(2)行棋，共 1 步；无未决请求；计时未到期
const base = {
  senderSide: 2, turn: 2, winner: 0, movesLength: 1,
  lastSide: 1, offer: null, timeoutDue: false,
};
const ctx = (over) => Object.assign({}, base, over);

ok('五子棋：伪造他人认输被拒，本人认输放行', () => {
  // 白方发送者冒充黑方认输（p=1）
  assert.strictEqual(relayAllowed('resign', { p: 1 }, ctx({ senderSide: 2 })), false);
  // 黑方本人认输
  assert.strictEqual(relayAllowed('resign', { p: 1 }, ctx({ senderSide: 1 })), true);
  // 旁观者（无座位）任何消息都拒绝
  assert.strictEqual(relayAllowed('resign', { p: 1 }, ctx({ senderSide: null })), false);
  assert.strictEqual(relayAllowed('move', { x: 0, y: 0, p: 2 }, ctx({ senderSide: null })), false);
  // 对局已结束后再认输无效
  assert.strictEqual(relayAllowed('resign', { p: 1 }, ctx({ senderSide: 1, winner: 2 })), false);
});

ok('五子棋：落子只能替自己且须轮到自己', () => {
  assert.strictEqual(relayAllowed('move', { x: 7, y: 7, p: 2 }, ctx({ senderSide: 2 })), true);
  assert.strictEqual(relayAllowed('move', { x: 7, y: 7, p: 1 }, ctx({ senderSide: 2 })), false);
  assert.strictEqual(relayAllowed('move', { x: 7, y: 7, p: 1 }, ctx({ senderSide: 1 })), false); // 未轮到黑
});

ok('五子棋：超时只判当前行棋方且须计时到期', () => {
  // 判非行棋方（黑）超时：拒
  assert.strictEqual(relayAllowed('timeout', { p: 1, n: 1 }, ctx({ senderSide: 2, timeoutDue: true })), false);
  // 步数不一致（过期广播）：拒
  assert.strictEqual(relayAllowed('timeout', { p: 2, n: 0 }, ctx({ senderSide: 1, timeoutDue: true })), false);
  // 计时未到期就广播超时（提前伪造）：拒
  assert.strictEqual(relayAllowed('timeout', { p: 2, n: 1 }, ctx({ senderSide: 1, timeoutDue: false })), false);
  // 行棋方超时且到期：放行（任一入座玩家都可广播）
  assert.strictEqual(relayAllowed('timeout', { p: 2, n: 1 }, ctx({ senderSide: 1, timeoutDue: true })), true);
  assert.strictEqual(relayAllowed('timeout', { p: 2, n: 1 }, ctx({ senderSide: 2, timeoutDue: true })), true);
  // 旁观者广播超时：拒
  assert.strictEqual(relayAllowed('timeout', { p: 2, n: 1 }, ctx({ senderSide: null, timeoutDue: true })), false);
});

ok('五子棋：悔棋请求只能撤自己上一步，同意只能由对方发出', () => {
  // 黑刚落子，黑请求悔棋：放行；白冒充黑请求：拒；白请求撤黑的子：拒
  assert.strictEqual(relayAllowed('undo_request', { p: 1 }, ctx({ senderSide: 1 })), true);
  assert.strictEqual(relayAllowed('undo_request', { p: 1 }, ctx({ senderSide: 2 })), false);
  assert.strictEqual(relayAllowed('undo_request', { p: 2 }, ctx({ senderSide: 2 })), false);
  const offer = { kind: 'undo', from: 1 };
  // 请求者自己伪造对方同意：拒；对方同意：放行；无未决请求时同意：拒
  assert.strictEqual(relayAllowed('undo_ok', {}, ctx({ senderSide: 1, offer })), false);
  assert.strictEqual(relayAllowed('undo_ok', {}, ctx({ senderSide: 2, offer })), true);
  assert.strictEqual(relayAllowed('undo_ok', {}, ctx({ senderSide: 2, offer: null })), false);
  assert.strictEqual(relayAllowed('undo_decline', {}, ctx({ senderSide: 1, offer })), false);
  // 请求未决期间对方已落子（lastSide 变了）：过期的同意不能撤掉新落的子
  assert.strictEqual(relayAllowed('undo_ok', {}, ctx({ senderSide: 2, offer, lastSide: 2 })), false);
});

ok('五子棋：求和同理，且已有未决请求时不能再发请求', () => {
  assert.strictEqual(relayAllowed('draw_offer', { p: 2 }, ctx({ senderSide: 2 })), true);
  assert.strictEqual(relayAllowed('draw_offer', { p: 1 }, ctx({ senderSide: 2 })), false);
  const offer = { kind: 'draw', from: 2 };
  assert.strictEqual(relayAllowed('draw_accept', {}, ctx({ senderSide: 2, offer })), false); // 自己同意自己
  assert.strictEqual(relayAllowed('draw_accept', {}, ctx({ senderSide: 1, offer })), true);
  assert.strictEqual(relayAllowed('draw_accept', {}, ctx({ senderSide: 1, offer: null })), false);
  // 已有未决求和时再发悔棋/求和请求：拒
  assert.strictEqual(relayAllowed('undo_request', { p: 1 }, ctx({ senderSide: 1, offer })), false);
  assert.strictEqual(relayAllowed('draw_offer', { p: 1 }, ctx({ senderSide: 1, offer })), false);
});

ok('五子棋：新对局只能在对局结束后由入座玩家发起', () => {
  assert.strictEqual(relayAllowed('new_game', {}, ctx({ senderSide: 1, winner: 0 })), false);
  assert.strictEqual(relayAllowed('new_game', {}, ctx({ senderSide: 1, winner: 2 })), true);
  assert.strictEqual(relayAllowed('new_game', {}, ctx({ senderSide: null, winner: 2 })), false);
  assert.strictEqual(relayAllowed('bogus', {}, ctx({ senderSide: 1 })), false);
});

console.log(`\ntest_chess_gomoku: ${passed} passed`);
