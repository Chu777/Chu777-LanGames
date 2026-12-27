/* 掼蛋入口：带房间参数（?room= / ?create）时走 GameBus 联机——房主持有权威
 * 状态（GuandanEngine），广播公开快照并向每位玩家私发手牌，其他玩家只发动作；
 * 无房间参数时启动单机机器人对局（GuandanEngine.boot）。 */
(function () {
  'use strict';
  var q = new URLSearchParams(location.search);
  if (!q.has('room') && !q.has('create')) { GuandanEngine.boot(); return; }

  var E = window.GuandanEngine;
  var bus = GameBus.fromLocation('guandan');
  var app = document.getElementById('app');
  var statusEl = document.getElementById('status');
  var RN = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
  var COMBO = {
    single: '单张', pair: '对子', triple: '三张', full: '三带对', straight: '顺子',
    tube: '连对', steel: '钢板', bomb: '炸弹', straightFlush: '同花顺', kingBomb: '王炸'
  };
  var rankName = function (r) { return RN[r] || String(r); };
  var h = function (tag, cls, text) {
    var d = document.createElement(tag);
    if (cls) d.className = cls;
    if (text != null) d.textContent = text;
    return d;
  };

  var G = null;               // 房主权威状态（仅房主持有完整牌局）
  var order = [];             // 座位顺序的 playerId（0/2 一队，1/3 一队）
  var names = {};
  var hostId = null;
  var members = [];
  var P = { phase: 'lobby' }; // 公开快照
  var myHand = [];
  var selected = new Set();
  var notice = '请从大厅创建或加入房间（4 人）';
  var deadlineLocal = 0;
  var lastSnap = '';

  function me() { return bus.playerId; }
  function isHost() { return !!me() && me() === hostId; }
  function meSeat() { return order.indexOf(me()); }
  function setNotice(t) { notice = t; render(); }

  function pubState() {
    return {
      phase: G.phase, order: order, names: names,
      levels: G.levels.slice(), banker: G.banker, round: G.round, level: G.level,
      turn: G.turn, leader: G.leader, finish: G.finish.slice(),
      table: G.table ? { seat: G.table.seat, combo: G.table.combo, labels: G.table.labels } : null,
      counts: G.hands.map(function (x) { return x.length; }),
      pending: G.pending.map(function (p) { return { from: p.from, to: p.to }; }),
      tributeMode: G.tributeMode,
      tributePairs: G.tributePairs.map(function (p) {
        return { from: p.from, to: p.to, label: p.card ? E.label(p.card) : null };
      }),
      settlement: G.settlement, matchWinner: G.matchWinner,
      log: G.log.slice(-6),
      deadlineIn: G.deadline ? Math.max(0, G.deadline - Date.now()) : 0
    };
  }

  // 房主：广播公开快照，并向每位玩家私发其手牌（不经广播泄露）
  function broadcast() {
    P = G ? pubState() : { phase: 'lobby', order: order, names: names };
    deadlineLocal = P.deadlineIn ? Date.now() + P.deadlineIn : 0;
    bus.send({ kind: 'snap', pub: P });
    if (G) {
      order.forEach(function (id, i) {
        if (id === me()) myHand = G.hands[i];
        else bus.raw({ type: 'relay', to: id, data: { kind: 'hand', hand: G.hands[i] } });
      });
      selected.forEach(function (id) {
        if (!myHand.some(function (c) { return c.id === id; })) selected.delete(id);
      });
    }
    var snap = JSON.stringify(P, function (k, v) { return k === 'deadlineIn' ? 0 : v; });
    lastSnap = snap;
    render();
  }

  function notifyErr(id, msg) {
    if (id === me()) setNotice(msg);
    else bus.raw({ type: 'relay', to: id, data: { kind: 'err', msg: msg } });
  }

  // 房主：处理某玩家的动作（本机或经中继）；座位由发送者 id 决定，不可伪造
  function act(id, a) {
    if (!G || !a) return;
    var seat = order.indexOf(id);
    if (seat < 0) return;
    var r;
    if (a.type === 'play') r = E.play(G, seat, Array.isArray(a.ids) ? a.ids.map(Number) : []);
    else if (a.type === 'pass') r = E.pass(G, seat);
    else if (a.type === 'return') r = E.returnCard(G, seat, Number(a.id));
    else return;
    if (!r.ok) return notifyErr(id, r.error);
    if (id === me()) notice = '';
    broadcast();
  }

  function sendAct(a) {
    if (isHost()) act(me(), a);
    else bus.send({ kind: 'act', a: a });
  }

  function hostStart(restart) {
    if (!isHost()) return setNotice('请房主开局');
    if (members.length !== 4) return setNotice('需要 4 名玩家才能开局，当前 ' + members.length + ' 名');
    order = members.map(function (m) { return m.id; });
    names = {};
    members.forEach(function (m) { names[m.id] = m.name; });
    if (!G || restart) G = E.newGame();
    var r = (G.phase === 'settled' && !restart) ? E.nextRound(G) : E.startRound(G);
    if (!r.ok) return setNotice(r.error);
    selected.clear(); notice = '';
    broadcast();
  }

  function setRoom(room) {
    members = room.members || [];
    hostId = room.host;
    members.forEach(function (m) { names[m.id] = m.name; });
    if (G && order.some(function (id) {
      return !members.some(function (m) { return m.id === id; });
    })) {
      G = null; order = []; P = { phase: 'lobby' }; myHand = []; selected.clear();
      if (isHost()) bus.send({ kind: 'snap', pub: P });
      return setNotice('有玩家离开，对局已中止，房主可重新开局');
    }
    render();
  }

  function onRelay(m) {
    var d = m.data || {};
    var from = m.from && m.from.id;
    if (d.kind === 'snap' && from === hostId) {
      P = d.pub || { phase: 'lobby' };
      if (P.order) order = P.order;
      if (P.names) names = P.names;
      deadlineLocal = P.deadlineIn ? Date.now() + P.deadlineIn : 0;
      render();
    } else if (d.kind === 'hand' && from === hostId) {
      myHand = d.hand || [];
      selected.forEach(function (id) {
        if (!myHand.some(function (c) { return c.id === id; })) selected.delete(id);
      });
      render();
    } else if (d.kind === 'err' && from === hostId) {
      setNotice(d.msg);
    } else if (d.kind === 'act' && isHost()) {
      act(from, d.a || {});
    }
  }

  function faceEl(c, small) {
    var label = c.rank >= 16 ? (c.rank === 17 ? '大王' : '小王') : rankName(c.rank);
    var f = Cards.el({
      label: label, suit: c.suit,
      red: c.suit === 'H' || c.suit === 'D' || c.rank === 17
    }, small ? 'small' : '');
    if (P.level && E.isWild(c, P.level)) f.title = '逢人配（红桃级牌）';
    return f;
  }

  function render() {
    var started = P.phase && P.phase !== 'lobby';
    var ids = started ? order : members.map(function (m) { return m.id; });
    var sIdx = meSeat();
    var base = sIdx < 0 ? 0 : sIdx;
    var phaseTxt = {
      lobby: '等待开局', return: '还贡中', play: '出牌中',
      settled: '本局结束', gameover: '比赛结束'
    }[P.phase || 'lobby'] || '';
    statusEl.textContent = '掼蛋（联机）· ' + phaseTxt;
    app.innerHTML = '';

    var seatName = function (s) {
      var id = ids[s];
      return id ? (names[id] || '玩家') + (id === me() ? '（你）' : '') : '空位';
    };
    var seatBox = function (rel) {
      var s = (base + rel) % 4;
      var box = h('div', 'seat' + (started && P.turn === s && P.phase === 'play' ? ' active' : ''));
      var head = h('div', 'plate-head');
      head.append(h('span', 'name', seatName(s)));
      head.append(h('span', 'tag', (s % 2 === 0 ? '南北队' : '东西队') + ' · ' + (s + 1) + '号座'));
      box.append(head);
      if (started) {
        var fan = h('div', 'fan');
        for (var i = 0; i < Math.min(P.counts[s] || 0, 10); i++) fan.append(Cards.back('small'));
        box.append(fan, h('div', 'tag', '剩余 ' + (P.counts[s] || 0) + ' 张' +
          (P.finish && P.finish.indexOf(s) >= 0 ? ' · 第' + (P.finish.indexOf(s) + 1) + '名出完' : '')));
      }
      return box;
    };

    var table = h('div', 'ct-table');
    var top = h('div', 'ct-top'); top.append(seatBox(2));
    var mid = h('div', 'ct-mid');
    var center = h('div', 'ct-center felt');
    if (!started) {
      center.append(h('div', 'play-title', '等待玩家入座 (' + members.length + '/4)'));
    } else {
      center.append(h('div', 'play-title',
        '第' + P.round + '局 · 打' + rankName(P.level) +
        ' · 等级 南北 ' + rankName(Math.min(P.levels[0], 14)) +
        ' / 东西 ' + rankName(Math.min(P.levels[1], 14))));
      if (P.tributeMode && P.tributeMode !== 'none') {
        var ttxt = { single: '单贡', double: '双贡', anti: '抗贡（免贡）' }[P.tributeMode] || P.tributeMode;
        (P.tributePairs || []).forEach(function (p) {
          ttxt += '；' + seatName(p.from) + ' 贡 ' + (p.label || '') + ' 给 ' + seatName(p.to);
        });
        center.append(h('div', 'muted', ttxt));
      }
      if (P.table) {
        center.append(h('div', 'play-row',
          seatName(P.table.seat) + ' 出 ' + (COMBO[P.table.combo.type] || P.table.combo.type) +
          '：' + P.table.labels.join(' ')));
      } else if (P.phase === 'play') {
        center.append(h('div', 'muted', '自由出牌，轮到 ' + seatName(P.turn)));
      }
      if (P.phase === 'return') {
        center.append(h('div', 'muted', '等待还贡：' +
          P.pending.map(function (p) { return seatName(p.from); }).join('、')));
      }
      if ((P.phase === 'play' || P.phase === 'return') && deadlineLocal) {
        var rem = Math.max(0, Math.ceil((deadlineLocal - Date.now()) / 1000));
        center.append(h('div', 'muted', '剩余 ' + rem + ' 秒（超时自动处理）'));
      }
      if (P.settlement && (P.phase === 'settled' || P.phase === 'gameover')) {
        var st = P.settlement;
        center.append(h('div', 'play-title',
          '排名：' + st.order.map(seatName).join(' > ') + '，' +
          (st.winnerTeam === 0 ? '南北' : '东西') + '队升 ' + st.upgrade + ' 级'));
      }
      if (P.phase === 'gameover') {
        center.append(h('div', 'play-title', (P.matchWinner === 0 ? '南北' : '东西') + '队获胜！'));
      }
      (P.log || []).slice(-3).forEach(function (line) {
        center.append(h('div', 'muted', line));
      });
    }
    mid.append(seatBox(3), center, seatBox(1));
    table.append(top, mid);
    app.append(table);

    var bottom = h('div', 'ct-hand');
    var mine = h('div', 'seat me' + (started && P.turn === sIdx && P.phase === 'play' ? ' active' : ''));
    var mh = h('div', 'plate-head');
    mh.append(h('span', 'name', '你的手牌 ' + myHand.length + ' 张'));
    var myTurn = started && sIdx >= 0 && P.turn === sIdx && P.phase === 'play';
    var pendingMe = started && P.phase === 'return' &&
      (P.pending || []).some(function (p) { return p.from === sIdx; });
    mh.append(h('span', 'tag turn', myTurn ? '轮到你出牌'
      : pendingMe ? (myHand.some(function (c) { return E.eligibleReturn(c, P.level); })
        ? '请点选一张 2-10 的非级牌还贡' : '无 10 以下非级牌，请点选最小的一张还贡') : ''));
    mine.append(mh);

    var hand = h('div', 'hand');
    myHand.slice().sort(function (a, b) {
      return E.val(b.rank, P.level || 2) - E.val(a.rank, P.level || 2);
    }).forEach(function (c) {
      var f = faceEl(c, false);
      if (selected.has(c.id)) f.classList.add('sel');
      f.onclick = function () {
        if (pendingMe) { sendAct({ type: 'return', id: c.id }); return; }
        if (selected.has(c.id)) selected.delete(c.id); else selected.add(c.id);
        render();
      };
      hand.append(f);
    });
    mine.append(hand);

    var controls = h('div', 'controls');
    var btn = function (text, cls, disabled, fn) {
      var b = h('button', 'btn ' + (cls || ''), text);
      b.disabled = !!disabled; b.onclick = fn; return b;
    };
    if (P.phase === 'play') {
      controls.append(btn('出牌', 'primary', !myTurn || !selected.size, function () {
        sendAct({ type: 'play', ids: Array.from(selected) });
      }));
      controls.append(btn('不出', '', !myTurn || !P.table, function () {
        sendAct({ type: 'pass' });
      }));
      controls.append(btn('清空选择', '', !selected.size, function () {
        selected.clear(); render();
      }));
    }
    if (!started || P.phase === 'settled' || P.phase === 'gameover') {
      var canStart = isHost() && members.length === 4;
      var txt = !isHost() ? '等待房主开局'
        : members.length !== 4 ? '等待玩家 ' + members.length + '/4'
        : P.phase === 'settled' ? '下一局'
        : P.phase === 'gameover' ? '重新开始' : '开始对局';
      controls.append(btn(txt, 'primary', !canStart, function () {
        hostStart(P.phase === 'gameover');
      }));
    }
    mine.append(controls, h('div', 'msg', notice || ''));
    bottom.append(mine);
    app.append(bottom);
    app.append(h('div', 'muted rule',
      '掼蛋规则：4 人两副牌 108 张，每人 27 张，对家为队友。红桃级牌为逢人配（不可进贡）；' +
      '同花顺相当于 5 张炸弹（大于普通 5 张炸弹、小于 6 张及以上炸弹），王炸最大；' +
      '双下时末游贡头游、三游贡二游；出完者最后一手无人压过时对家接风。'));
  }

  // 房主计时：超时自动还贡/不出/出最小单张（引擎 tick），状态变化才广播
  setInterval(function () {
    if (isHost() && G && (G.phase === 'play' || G.phase === 'return')) {
      E.tick(G);
      var snap = JSON.stringify(pubState(), function (k, v) {
        return k === 'deadlineIn' ? 0 : v;
      });
      if (snap !== lastSnap) broadcast();
    }
    if (P.phase === 'play' || P.phase === 'return') render();
  }, 500);

  bus.on('room_joined', function (m) { setRoom(m.room); });
  bus.on('room_updated', function (m) { setRoom(m.room); });
  bus.on('player_left', function (m) {
    if (G && order.indexOf(m.id) >= 0) {
      setRoom({ members: members.filter(function (x) { return x.id !== m.id; }), host: hostId });
    } else render();
  });
  bus.on('relay', onRelay);
  bus.on('error', function (m) { setNotice(m.message || '服务器错误'); });
  bus.on('close', function () { setNotice('与服务器断开，正在重连…'); });
  bus.connect().catch(function () { setNotice('无法连接服务器'); });
  render();
})();
