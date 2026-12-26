/* 升级/拖拉机 UI：房主持有权威状态（TractorEngine），其他玩家接收快照与私有手牌。 */
(function () {
  'use strict';
  const E = window.TractorEngine;
  const bus = GameBus.fromLocation('tractor');
  const app = document.getElementById('app');
  const statusEl = document.getElementById('status');
  const RANK = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A', 15: '小王', 16: '大王' };
  const SYM = { S: '♠', H: '♥', C: '♣', D: '♦' };
  const SEAT_TEAM = (s) => (s % 2 === 0 ? '甲队' : '乙队');
  const label = (c) => (c.suit === 'X' ? (c.rank === 16 ? '大王' : '小王') : (RANK[c.rank] || String(c.rank)));
  const h = (tag, cls, text) => { const d = document.createElement(tag); if (cls) d.className = cls; if (text != null) d.textContent = text; return d; };
  const faceEl = (c, small) => Cards.el({ label: label(c), suit: c.suit, red: c.suit === 'H' || c.suit === 'D' || c.rank === 16 }, small ? 'small' : '');

  let G = null;
  let order = [];
  let names = {};
  let hostId = null;
  let members = [];
  let declPasses = 0;
  let timer = null;
  let P = { phase: 'lobby' };
  let myHand = [];
  let selected = new Set();
  let notice = '请从大厅创建或加入房间（4 人）';

  const me = () => bus.playerId;
  const isHost = () => !!me() && me() === hostId;
  const meSeat = () => order.indexOf(me());

  function setNotice(t) { notice = t; render(); }

  function pubState() {
    return {
      phase: G.phase, order: order, names: names, levels: G.levels.slice(), dealer: G.dealer, turn: G.turn,
      T: G.T, decl: G.decl, lead: G.lead, trick: G.trick.map((p) => ({ seat: p.seat, cards: p.cards })),
      counts: G.hands.map((x) => x.length), capt: G.capt.slice(),
      lastTrick: G.lastTrick ? { winner: G.lastTrick.winner, points: G.lastTrick.points } : null,
      result: G.result,
    };
  }

  function schedule() {
    clearTimeout(timer); timer = null;
    if (!isHost() || !G) return;
    if (G.phase === 'declare' || G.phase === 'bottom' || G.phase === 'play') timer = setTimeout(onTimeout, E.TIMEOUT_MS);
  }

  // 房主：广播公开快照，并向每位玩家私发其手牌，然后重设 15 秒计时
  function broadcast() {
    P = G ? pubState() : { phase: 'lobby' };
    bus.send({ kind: 'snap', pub: P });
    if (G) {
      order.forEach((id, i) => {
        if (id === me()) myHand = G.hands[i];
        else bus.raw({ type: 'relay', to: id, data: { kind: 'deal', hand: G.hands[i] } });
      });
    }
    schedule();
    render();
  }

  // 15 秒超时：亮主视为不亮；扣底与出牌按自动策略执行
  function onTimeout() {
    if (!G) return;
    const id = order[G.turn];
    if (G.phase === 'declare') return act(id, { type: 'pass' });
    const a = E.autoAction(G, G.turn);
    if (a) act(id, a);
  }

  function notifyErr(id, msg) {
    if (id === me()) setNotice(msg);
    else bus.raw({ type: 'relay', to: id, data: { kind: 'err', msg: msg } });
  }

  // 房主：处理某玩家的动作（本机或经中继）
  function act(id, a) {
    if (!G) return;
    const seat = order.indexOf(id);
    if (seat < 0) return;
    let r;
    if (G.phase === 'declare') {
      if (seat !== G.turn) return notifyErr(id, '还没有轮到你');
      if (a.type === 'declare') {
        r = E.declare(G, seat, a.suit);
        if (!r.ok) return notifyErr(id, r.error);
      }
      declPasses += a.type === 'declare' ? 0 : 1;
      G.turn = (G.turn + 1) % 4;
      if (declPasses >= 4 || (G.decl && G.turn === G.decl.seat)) { E.finishDeclare(G); }
    } else if (G.phase === 'bottom') {
      r = E.exchangeBottom(G, seat, a.ids || []);
      if (!r.ok) return notifyErr(id, r.error);
    } else if (G.phase === 'play') {
      r = E.play(G, seat, a.ids || []);
      if (!r.ok) return notifyErr(id, r.error);
    } else return;
    if (id === me()) selected.clear();
    broadcast();
  }

  function sendAct(a) {
    if (isHost()) act(me(), a);
    else bus.send({ kind: 'act', a: a });
  }

  function hostStart() {
    if (!isHost()) return setNotice('请房主开局');
    if (members.length !== 4) return setNotice('需要 4 名玩家才能开局，当前 ' + members.length + ' 名');
    order = members.map((m) => m.id);
    names = {};
    members.forEach((m) => { names[m.id] = m.name; });
    if (!G) G = E.createGame();
    G.dealer = G.dealer || 0;
    E.startRound(G);
    declPasses = 0;
    selected.clear();
    broadcast();
  }

  function setRoom(room) {
    members = room.members || [];
    hostId = room.host;
    members.forEach((m) => { names[m.id] = m.name; });
    if (G && order.some((id) => !members.some((m) => m.id === id))) {
      G = null; order = []; P = { phase: 'lobby' }; myHand = []; selected.clear();
      clearTimeout(timer);
      if (isHost()) bus.send({ kind: 'snap', pub: P });
      return setNotice('有玩家离开，对局已中止，房主可重新开局');
    }
    render();
  }

  function onRelay(m) {
    const d = m.data || {};
    const from = m.from && m.from.id;
    if (d.kind === 'snap' && from === hostId) {
      P = d.pub;
      if (P.order) order = P.order;
      if (P.names) names = P.names;
      render();
    } else if (d.kind === 'deal' && from === hostId) {
      myHand = d.hand; selected.clear(); render();
    } else if (d.kind === 'err' && from === hostId) {
      setNotice(d.msg);
    } else if (d.kind === 'act' && isHost()) {
      act(from, d.a || {});
    }
  }

  function render() {
    const started = P.phase && P.phase !== 'lobby';
    const ids = started ? P.order : members.map((m) => m.id);
    const sIdx = meSeat();
    const base = sIdx < 0 ? 0 : sIdx;
    const T = P.T || { suit: null, level: P.levels ? P.levels[0] : 2 };
    const levels = P.levels || [2, 2];
    const phaseTxt = { lobby: '等待开局', declare: '亮主阶段', bottom: '庄家扣底', play: '对局中', over: '本局结束' }[P.phase || 'lobby'];
    statusEl.textContent = '升级/拖拉机 · ' + phaseTxt;
    app.innerHTML = '';

    const seatBox = (rel) => {
      const s = (base + rel) % 4;
      const id = ids[s];
      const box = h('div', 'seat' + (started && P.turn === s && P.phase !== 'over' ? ' active' : '') + (id ? '' : ' empty'));
      const head = h('div', 'plate-head');
      head.append(h('span', 'name', id ? (names[id] || '玩家') + (id === me() ? '（你）' : '') : '空位'));
      if (id) head.append(h('span', 'tag', SEAT_TEAM(s) + ' · ' + (s + 1) + '号座'));
      box.append(head);
      if (started && id) {
        const fan = h('div', 'fan');
        for (let i = 0; i < Math.min(P.counts[s] || 0, 10); i++) fan.append(Cards.back('small'));
        box.append(fan, h('div', 'tag', '剩余 ' + (P.counts[s] || 0) + ' 张'));
        if (P.dealer === s) box.append(h('div', 'tag', '庄家'));
      }
      return box;
    };

    const table = h('div', 'ct-table');
    const top = h('div', 'ct-top'); top.append(seatBox(2));
    const mid = h('div', 'ct-mid');
    const center = h('div', 'ct-center felt');
    if (!started) center.append(h('div', 'play-title', '等待玩家入座 (' + members.length + '/4)'));
    else {
      center.append(h('div', 'play-title', '主牌：' + (T.suit ? SYM[T.suit] : '无主') + '  级牌：' + (RANK[T.level] || T.level)));
      center.append(h('div', 'muted', '甲队级数 ' + (RANK[levels[0]] || levels[0]) + '　乙队级数 ' + (RANK[levels[1]] || levels[1])));
      if (P.trick && P.trick.length) {
        P.trick.forEach((p) => {
          const row = h('div', 'play-row');
          row.append(h('span', 'play-who', (names[order[p.seat]] || '') + ' (' + (p.seat + 1) + '号)'));
          const fan = h('div', 'fan');
          p.cards.forEach((c) => fan.append(faceEl(c, true)));
          row.append(fan);
          center.append(row);
        });
      }
      if (P.phase === 'declare') center.append(h('div', 'muted', '亮主：' + (P.decl ? SYM[P.decl.suit] + ' × ' + P.decl.count : '暂无人亮主')));
      if (P.result) {
        const r = P.result;
        center.append(h('div', 'play-title', r.label + '：' + (r.winTeam % 2 === 0 ? '甲队' : '乙队') + ' 升 ' + r.levels + ' 级'));
        center.append(h('div', 'muted', '闲家得分 ' + r.defPts + '（抠底加倍 ' + r.bonus + '）'));
      }
    }
    mid.append(seatBox(3), center, seatBox(1));
    table.append(top, mid);
    app.append(table);

    const bottom = h('div', 'ct-hand');
    const mine = h('div', 'seat me' + (started && P.turn === sIdx && P.phase !== 'over' ? ' active' : ''));
    const mh = h('div', 'plate-head');
    mh.append(h('span', 'name', '你的手牌 ' + myHand.length + ' 张'));
    const myTurn = started && sIdx >= 0 && P.turn === sIdx;
    mh.append(h('span', 'tag turn', myTurn ? '轮到你（15 秒内未操作将自动处理）' : ''));
    mine.append(mh);
    const hand = h('div', 'hand');
    const sortKey = (c) => (E.eff(c, T) === 'T' ? -1 : ['S', 'H', 'C', 'D'].indexOf(c.suit));
    myHand.slice().sort((a, b) => (sortKey(a) - sortKey(b)) || (E.power(b, T) - E.power(a, T))).forEach((c) => {
      const f = faceEl(c, false);
      if (selected.has(c.id)) f.classList.add('sel');
      f.onclick = () => { if (selected.has(c.id)) selected.delete(c.id); else selected.add(c.id); render(); };
      hand.append(f);
    });
    mine.append(hand);

    const controls = h('div', 'controls');
    const btn = (text, cls, disabled, fn) => { const b = h('button', 'btn ' + (cls || ''), text); b.disabled = !!disabled; b.onclick = fn; return b; };
    if (P.phase === 'declare') {
      const lvl = levels[sIdx % 2];
      ['S', 'H', 'C', 'D'].forEach((s) => {
        const n = myHand.filter((c) => c.suit === s && c.rank === lvl).length;
        controls.append(btn('亮主 ' + SYM[s] + (n ? ' ×' + n : ''), 'primary', !myTurn || !n, () => sendAct({ type: 'declare', suit: s })));
      });
      controls.append(btn('不亮', '', !myTurn, () => sendAct({ type: 'pass' })));
    } else if (P.phase === 'bottom') {
      controls.append(btn('扣底（选 8 张）', 'primary', sIdx !== P.dealer || selected.size !== 8, () => sendAct({ type: 'bottom', ids: [...selected] })));
    } else if (P.phase === 'play') {
      controls.append(btn('出牌', 'primary', !myTurn || !selected.size, () => sendAct({ type: 'play', ids: [...selected] })));
    }
    controls.append(btn('清空选择', '', !selected.size, () => { selected.clear(); render(); }));
    if (!started || P.phase === 'over') {
      const canStart = isHost() && members.length === 4;
      const txt = !isHost() ? '等待房主开局' : (members.length !== 4 ? '等待玩家 ' + members.length + '/4' : (started ? '下一局' : '开始对局'));
      controls.append(btn(txt, 'primary', !canStart, hostStart));
    }
    mine.append(controls, h('div', 'msg', notice || ''));
    bottom.append(mine);
    app.append(bottom);
    app.append(h('div', 'muted rule', '升级/拖拉机规则：4 人两副牌，1、3 号座为甲队，2、4 号座为乙队。从 2 开始打，亮主定主，庄家扣 8 张底牌。闲家得分（5 计 5 分，10 与 K 计 10 分）满 80 分为过庄，庄家方升级；末墩为闲家时底牌分翻倍计入。'));
  }

  bus.on('room_joined', (m) => setRoom(m.room));
  bus.on('room_updated', (m) => setRoom(m.room));
  bus.on('player_left', (m) => {
    if (G && order.indexOf(m.id) >= 0) setRoom({ members: members.filter((x) => x.id !== m.id), host: hostId });
    else render();
  });
  bus.on('relay', onRelay);
  bus.on('error', (m) => setNotice(m.message || '服务器错误'));
  bus.on('close', () => setNotice('与服务器断开，正在重连…'));
  bus.on('open', () => setNotice(notice));
  bus.connect().catch(() => setNotice('无法连接服务器'));
  render();
})();
