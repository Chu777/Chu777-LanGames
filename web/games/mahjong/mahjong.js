/* 四人麻将（联机）：满 4 人入座才可开局，座位按房间成员顺序。手牌私发（relay to），摸牌、弃牌、副露、暗杠、加杠、自摸全员广播。吃碰杠胡由各家声明后按 胡 > 碰/杠 > 吃 裁定，胡牌按标准 3n+2 验证并亮牌核对。手牌自动理牌：万、条、筒、字，按点数升序，新摸的牌放最右侧。 */
(function () {
  'use strict';
  const W = 960, H = 640;
  const SUIT_ORDER = { man: 0, sou: 1, pin: 2, wind: 3, dragon: 4 };
  const SUIT_BASE = { man: 0, sou: 9, pin: 18, wind: 27, dragon: 31 };
  const SEAT_NAME = ['东', '南', '西', '北'];
  const PHASE_TEXT = { waiting: '等待开局', drawing: '摸牌中', discarding: '出牌中', claiming: '等待吃碰杠胡', finished: '本局结束' };
  const SERIF = '"PingFang SC", "Microsoft YaHei", Inter, sans-serif';
  const HAND = { x: 30, y: 538, step: 46, w: 40, h: 58, gap: 14 };
  const POOL = { x: 250, y: 196, cols: 16, stepX: 26, stepY: 36, w: 22, h: 30 };
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const bus = GameBus.fromLocation('mahjong');
  const $ = (id) => document.getElementById(id);

  let roomMembers = [];   // 房间成员，顺序即座位顺序（东南西北）
  let meId = null;
  let dealerWall = null;  // 只有发牌者（东家房主）客户端持有牌墙
  let inDraw = false;
  let drawReqPending = false;
  let msg = '';
  let S = fresh();
  let claimTimer = null, claimTimerFor = null;  // 吃碰杠胡 6 秒超时
  let drawTimer = null, drawRetries = 0;        // 摸牌请求 1 秒重试
  const CLAIM_MS = 6000, DRAW_MS = 1000, DRAW_RETRY_MAX = 3;

  function fresh() {
    return {
      phase: 'waiting', seats: [], turn: 0, counts: [0, 0, 0, 0], melds: [[], [], [], []],
      discards: [], wall: 0, hand: [], hasFresh: false, claim: null, winner: null, reveal: null,
      skipped: [[], [], [], []],
    };
  }
  function resetRound(text) {
    S = fresh();
    dealerWall = null;
    drawReqPending = false;
    stopClaimTimer();
    stopDrawTimer();
    drawRetries = 0;
    msg = text;
  }

  // ---------- 牌的基础工具 ----------
  const sameTile = (a, b) => a.s === b.s && a.v === b.v;
  const cmpTile = (a, b) => (SUIT_ORDER[a.s] - SUIT_ORDER[b.s]) || (a.v - b.v);
  const tidx = (t) => SUIT_BASE[t.s] + t.v - 1;
  const numeric = (t) => t.s === 'man' || t.s === 'sou' || t.s === 'pin';
  const validTile = (t) => t && SUIT_BASE[t.s] !== undefined && Number.isInteger(t.v) && t.v >= 1 && t.v <= (t.s === 'wind' ? 4 : t.s === 'dragon' ? 3 : 9);
  function countsOf(tiles) {
    const c = Array(34).fill(0);
    tiles.forEach((t) => { c[tidx(t)]++; });
    return c;
  }
  const countOf = (tiles, t) => tiles.filter((x) => sameTile(x, t)).length;
  function removeN(arr, t, n) {
    for (let k = 0; k < n; k++) {
      const i = arr.findIndex((x) => sameTile(x, t));
      if (i < 0) return false;
      arr.splice(i, 1);
    }
    return true;
  }
  // 理牌：若最后一张是新摸的牌，则只排前面的，新牌保持在最右侧。
  function sortHand() {
    const n = S.hasFresh ? S.hand.length - 1 : S.hand.length;
    if (n < 0) return;
    const head = S.hand.slice(0, n).sort(cmpTile);
    S.hand = S.hasFresh ? head.concat([S.hand[n]]) : head;
  }

  // ---------- 胡牌判定：标准 3n+2（n 组面子 + 1 对将） ----------
  function canGroup(c) {
    const i = c.findIndex((x) => x > 0);
    if (i < 0) return true;
    if (c[i] >= 3) {
      c[i] -= 3;
      const ok = canGroup(c);
      c[i] += 3;
      if (ok) return true;
    }
    if (i < 27 && i % 9 <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
      c[i]--; c[i + 1]--; c[i + 2]--;
      const ok = canGroup(c);
      c[i]++; c[i + 1]++; c[i + 2]++;
      if (ok) return true;
    }
    return false;
  }
  // tiles 为完整的胡牌手牌（含胡的那张）；meldCount 为已副露组数，需要 3*(4-meldCount)+2 张。
  function isWinTiles(tiles, meldCount) {
    if (!tiles.every(validTile)) return false;
    if (tiles.length !== 3 * (4 - meldCount) + 2) return false;
    const c = countsOf(tiles);
    for (let i = 0; i < 34; i++) {
      if (c[i] < 2) continue;
      c[i] -= 2;
      const ok = canGroup(c);
      c[i] += 2;
      if (ok) return true;
    }
    return false;
  }

  // ---------- 番种计分（基础版）：十三幺 8、七对 4、清一色 4、混一色 3、碰碰胡 3；无番种为鸡胡 1 番 ----------
  const YAO = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];
  function fanResult(items) {
    return { items: items.map(([name, fan]) => ({ name, fan })), total: items.reduce((a, x) => a + x[1], 0) };
  }
  function fanText(f) {
    return f.items.map((x) => x.name + ' ' + x.fan + '番').join('、') + '，合计 ' + f.total + ' 番';
  }
  function allTriplets(c) {
    let pairs = 0;
    for (const x of c) {
      if (x === 0 || x === 3) continue;
      if (x === 2) { pairs++; continue; }
      return false;
    }
    return pairs === 1;
  }
  // tiles 为闭合手牌（含胡牌），melds 为副露；含暗杠时牌面未知，不计清一色/混一色。
  function scoreWin(tiles, melds) {
    const c = countsOf(tiles);
    if (melds.length === 0 && tiles.length === 14) {
      if (YAO.every((i) => c[i] >= 1) && YAO.reduce((a, i) => a + c[i], 0) === 14) return fanResult([['十三幺', 8]]);
      if (c.every((x) => x % 2 === 0)) return fanResult([['七对', 4]]);
    }
    const known = melds.every((m) => m.type !== 'an');
    const meldTiles = melds.reduce((a, m) => a.concat(m.tiles || []), []);
    const all = tiles.concat(meldTiles);
    const suits = new Set(all.map((t) => t.s));
    const numSuits = [...suits].filter((s) => s === 'man' || s === 'sou' || s === 'pin');
    const honors = suits.has('wind') || suits.has('dragon');
    const items = [];
    if (known && numSuits.length === 1 && !honors) items.push(['清一色', 4]);
    else if (known && numSuits.length === 1 && honors) items.push(['混一色', 3]);
    if (melds.every((m) => m.type !== 'chi') && allTriplets(c)) items.push(['碰碰胡', 3]);
    if (!items.length) items.push(['鸡胡', 1]);
    return fanResult(items);
  }

  // ---------- 吃的合法性 ----------
  function chiUses(tile, hand) {
    if (!numeric(tile)) return [];
    const v = tile.v, out = [];
    [[v - 2, v - 1], [v - 1, v + 1], [v + 1, v + 2]].forEach(([a, b]) => {
      if (a < 1 || b > 9) return;
      const ta = { s: tile.s, v: a }, tb = { s: tile.s, v: b };
      if (countOf(hand, ta) > 0 && countOf(hand, tb) > 0) out.push([ta, tb]);
    });
    return out;
  }
  function validChiShape(tile, use) {
    if (!validTile(tile) || !numeric(tile) || !Array.isArray(use) || use.length !== 2) return false;
    if (!use.every((u) => validTile(u) && u.s === tile.s)) return false;
    const vs = [tile.v, use[0].v, use[1].v].sort((a, b) => a - b);
    return vs[1] === vs[0] + 1 && vs[2] === vs[1] + 1;
  }
  // 自己对别人弃牌可声明的动作（只有自己知道自己的手牌）。
  function myOpts(tile, from) {
    const m = mine();
    const hand = S.hand;
    const acts = [];
    let chis = [];
    const n = countOf(hand, tile);
    const passed = (S.skipped[m] || []).some((t) => sameTile(t, tile));  // 过水不胡 / 过水不碰
    if (!passed && isWinTiles(hand.concat([tile]), S.melds[m].length)) acts.push('hu');
    if (!passed && n >= 3) acts.push('gang');
    if (!passed && n >= 2) acts.push('peng');
    if ((from + 3) % 4 === m) {
      chis = chiUses(tile, hand);
      if (chis.length) acts.push('chi');
    }
    return { acts, chis };
  }

  // ---------- 座位与状态判断 ----------
  function seatIdsNow() { return S.seats.length ? S.seats : roomMembers.map((x) => x.id); }
  function mine() { return seatIdsNow().indexOf(meId); }
  function seatOf(id) { return seatIdsNow().indexOf(id); }
  function inGame() { return S.phase !== 'waiting' && S.phase !== 'finished'; }
  function locked() { return roomMembers.length !== 4 || mine() < 0; }
  function canStart() {
    return roomMembers.length === 4 && roomMembers[0].id === meId && (S.phase === 'waiting' || S.phase === 'finished');
  }
  function seatLabel(s) { return SEAT_NAME[s] + '家' + (s === mine() ? '（你）' : ''); }
  function setMsg(t) { msg = t; }

  function send(ev) { bus.send(ev); }

  function buildWall() {
    const w = [];
    ['man', 'pin', 'sou'].forEach((s) => { for (let v = 1; v <= 9; v++) for (let k = 0; k < 4; k++) w.push({ s, v }); });
    for (let v = 1; v <= 4; v++) for (let k = 0; k < 4; k++) w.push({ s: 'wind', v });
    for (let v = 1; v <= 3; v++) for (let k = 0; k < 4; k++) w.push({ s: 'dragon', v });
    for (let i = w.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [w[i], w[j]] = [w[j], w[i]]; }
    return w;
  }

  // ---------- 计时器：吃碰杠胡 6 秒超时自动过；摸牌请求 1 秒无牌则重发（最多 3 次） ----------
  function stopClaimTimer() {
    clearTimeout(claimTimer);
    claimTimer = null;
    claimTimerFor = null;
  }
  function syncTimers() {
    const c = S.claim;
    if (!c || c.resolved) { stopClaimTimer(); return; }
    if (claimTimerFor !== c) {
      stopClaimTimer();
      claimTimerFor = c;
      claimTimer = setTimeout(onClaimTimeout, CLAIM_MS);
    }
  }
  function onClaimTimeout() {
    claimTimer = null;
    const c = S.claim;
    if (!c || c.resolved || c !== claimTimerFor) return;
    const pending = c.pending || [0, 1, 2, 3].filter((s) => s !== c.discarder && c.opts[s] && c.opts[s].acts.length > 0);
    pending.filter((s) => !c.decisions[s]).forEach((s) => apply({ kind: 'decide', seat: s, act: 'pass' }));
    if (S.claim === c && !c.resolved) {
      resolveClaim();
      render();
      afterApply();
    }
  }
  function stopDrawTimer() {
    clearTimeout(drawTimer);
    drawTimer = null;
  }
  function sendDrawReq() {
    bus.raw({ type: 'relay', to: S.seats[0], data: { kind: 'draw_req' } });
    stopDrawTimer();
    drawTimer = setTimeout(onDrawTimeout, DRAW_MS);
  }
  function onDrawTimeout() {
    drawTimer = null;
    if (!drawReqPending || S.phase !== 'drawing' || S.turn !== mine()) return;
    if (drawRetries >= DRAW_RETRY_MAX) { setMsg('摸牌请求超时，请稍后刷新重试'); render(); return; }
    drawRetries++;
    sendDrawReq();
  }

  // ---------- 状态机：所有客户端用同一套 apply，本地动作先 send 再 apply ----------
  function apply(e) {
    handle(e);
    syncTimers();
    render();
    afterApply();
  }

  function handle(e) {
    switch (e.kind) {
      case 'start': {
        if (S.phase !== 'waiting' && S.phase !== 'finished') break;
        const hand = S.hand;
        S = fresh();
        S.hand = hand;
        S.seats = e.seats.slice();
        S.phase = 'drawing';
        S.counts = [13, 13, 13, 13];
        S.wall = e.left;
        drawReqPending = false;
        setMsg('开局：东家先摸牌');
        break;
      }
      case 'hand': {
        S.hand = e.tiles.map((t) => ({ s: t.s, v: t.v }));
        S.hasFresh = false;
        sortHand();
        break;
      }
      case 'tile': {
        stopDrawTimer();
        S.hand.push({ s: e.tile.s, v: e.tile.v });
        S.hasFresh = true;
        break;
      }
      case 'drew': {
        S.counts[e.seat]++;
        S.skipped[e.seat] = [];
        S.wall = e.left;
        S.turn = e.seat;
        S.phase = 'discarding';
        setMsg(seatLabel(e.seat) + '摸牌');
        break;
      }
      case 'draw_game': {
        S.phase = 'finished';
        S.winner = null;
        setMsg('流局：牌墙已摸完');
        break;
      }
      case 'discard': {
        const tile = { s: e.tile.s, v: e.tile.v };
        S.counts[e.seat]--;
        S.discards.push(tile);
        if (e.seat === mine()) { removeN(S.hand, tile, 1); S.hasFresh = false; sortHand(); }
        S.phase = 'claiming';
        S.claim = { discarder: e.seat, tile, opts: {}, decisions: {}, pending: null, resolved: false };
        S.claim.opts[e.seat] = { acts: [], chis: [] };
        setMsg(seatLabel(e.seat) + '打出 ' + Tiles.label(tile));
        const m = mine();
        if (m >= 0 && m !== e.seat) {
          const o = myOpts(tile, e.seat);
          S.claim.opts[m] = o;
          send({ kind: 'opts', seat: m, acts: o.acts, chis: o.chis });
        }
        checkClaim();
        break;
      }
      case 'opts': {
        if (!S.claim || S.claim.resolved || S.claim.discarder === e.seat) break;
        S.claim.opts[e.seat] = { acts: e.acts || [], chis: e.chis || [] };
        checkClaim();
        break;
      }
      case 'decide': {
        if (!S.claim || S.claim.resolved) break;
        S.claim.decisions[e.seat] = { act: e.act, use: e.use, hand: e.hand };
        if (e.act === 'pass') S.skipped[e.seat].push({ s: S.claim.tile.s, v: S.claim.tile.v });
        checkClaim();
        break;
      }
      case 'zimo': {
        const tiles = (e.hand || []).map((t) => ({ s: t.s, v: t.v }));
        if (!isWinTiles(tiles, S.melds[e.seat].length)) break;
        S.phase = 'finished';
        S.winner = e.seat;
        S.reveal = { seat: e.seat, tiles, fan: scoreWin(tiles, S.melds[e.seat]) };
        S.claim = null;
        setMsg(seatLabel(e.seat) + '自摸胡牌 · ' + fanText(S.reveal.fan));
        break;
      }
      case 'agang': {
        const own = e.seat === mine();
        const t = own && e.tile ? { s: e.tile.s, v: e.tile.v } : null;
        S.counts[e.seat] -= 4;
        S.melds[e.seat].push({ type: 'an', tiles: own && t ? [t, t, t, t] : null });
        if (own && t) { removeN(S.hand, t, 4); S.hasFresh = false; sortHand(); }
        S.phase = 'drawing';
        S.turn = e.seat;
        setMsg(seatLabel(e.seat) + '暗杠，补牌');
        break;
      }
      case 'jgang': {
        const t = { s: e.tile.s, v: e.tile.v };
        const m = S.melds[e.seat].find((x) => x.type === 'peng' && x.tiles && sameTile(x.tiles[0], t));
        if (!m) break;
        m.type = 'gang';
        m.tiles.push({ s: t.s, v: t.v });
        S.counts[e.seat] -= 1;
        if (e.seat === mine()) { removeN(S.hand, t, 1); S.hasFresh = false; sortHand(); }
        S.phase = 'drawing';
        S.turn = e.seat;
        setMsg(seatLabel(e.seat) + '加杠，补牌');
        break;
      }
      default:
        break;
    }
  }

  // 所有人都已声明后自动计算是否需要裁定；只有有可用动作的座位需要决定。
  function checkClaim() {
    const c = S.claim;
    if (!c || c.resolved) return;
    if (![0, 1, 2, 3].every((s) => c.opts[s])) return;
    if (!c.pending) c.pending = [0, 1, 2, 3].filter((s) => s !== c.discarder && c.opts[s].acts.length > 0);
    if (c.pending.every((s) => c.decisions[s])) resolveClaim();
  }

  // 裁定：胡 > 碰/杠 > 吃；胡按座位顺序（离弃牌者近者优先）；每位玩家结果一致。
  function resolveClaim() {
    const c = S.claim;
    c.resolved = true;
    const d = c.discarder, tile = c.tile;
    const order = [1, 2, 3].map((k) => (d + k) % 4);
    const valid = (s) => {
      const x = c.decisions[s], o = c.opts[s];
      if (!x || !o || x.act === 'pass' || !o.acts.includes(x.act)) return null;
      if ((x.act === 'hu' || x.act === 'peng' || x.act === 'gang') && (S.skipped[s] || []).some((t) => sameTile(t, tile))) return null;
      if (x.act === 'hu') {
        return Array.isArray(x.hand) && isWinTiles(x.hand.concat([tile]), S.melds[s].length) ? 'hu' : null;
      }
      if (x.act === 'chi') return s === (d + 3) % 4 && validChiShape(tile, x.use) ? 'chi' : null;
      if (x.act === 'peng' || x.act === 'gang') return x.act;
      return null;
    };
    let winner = null, act = 'pass', use = null;
    for (const s of order) { if (valid(s) === 'hu') { winner = s; act = 'hu'; break; } }
    if (!winner) {
      for (const s of order) {
        const a = valid(s);
        if (a === 'peng' || a === 'gang') { winner = s; act = a; break; }
      }
    }
    if (!winner) {
      const s = (d + 3) % 4;
      if (valid(s) === 'chi') { winner = s; act = 'chi'; use = c.decisions[s].use; }
    }
    S.claim = null;
    if (act === 'pass') {
      S.turn = (d + 1) % 4;
      S.phase = 'drawing';
      setMsg('无人吃碰杠胡，轮到' + SEAT_NAME[S.turn] + '家摸牌');
      return;
    }
    S.discards.pop();
    if (act === 'hu') {
      const hand = c.decisions[winner].hand.map((t) => ({ s: t.s, v: t.v }));
      S.phase = 'finished';
      S.winner = winner;
      const tiles = hand.concat([{ s: tile.s, v: tile.v }]);
      S.reveal = { seat: winner, tiles, fan: scoreWin(tiles, S.melds[winner]) };
      setMsg(seatLabel(winner) + '荣和 ' + Tiles.label(tile) + ' · ' + fanText(S.reveal.fan));
      return;
    }
    if (act === 'peng' || act === 'gang') {
      const n = act === 'peng' ? 2 : 3;
      const tiles = Array.from({ length: n + 1 }, () => ({ s: tile.s, v: tile.v }));
      S.melds[winner].push({ type: act, tiles });
      S.counts[winner] -= n;
      if (winner === mine()) { removeN(S.hand, tile, n); S.hasFresh = false; sortHand(); }
      S.turn = winner;
      S.phase = act === 'peng' ? 'discarding' : 'drawing';
      setMsg(seatLabel(winner) + (act === 'peng' ? '碰 ' : '杠 ') + Tiles.label(tile));
      return;
    }
    // 吃
    const tiles = [{ s: tile.s, v: tile.v }, { s: use[0].s, v: use[0].v }, { s: use[1].s, v: use[1].v }].sort(cmpTile);
    S.melds[winner].push({ type: 'chi', tiles });
    S.counts[winner] -= 2;
    if (winner === mine()) {
      removeN(S.hand, { s: use[0].s, v: use[0].v }, 1);
      removeN(S.hand, { s: use[1].s, v: use[1].v }, 1);
      S.hasFresh = false;
      sortHand();
    }
    S.turn = winner;
    S.phase = 'discarding';
    setMsg(seatLabel(winner) + '吃 ' + Tiles.label(tile));
  }

  // 轮到自己摸牌：东家（发牌者）直接从牌墙发给自己，其他人发 draw_req 给东家。
  function afterApply() {
    if (inDraw) return;
    if (S.phase !== 'drawing') { drawReqPending = false; stopDrawTimer(); return; }
    const m = mine();
    if (m < 0 || S.turn !== m) return;
    if (dealerWall) { dealerDraw(m); return; }
    if (!drawReqPending) {
      drawReqPending = true;
      drawRetries = 0;
      sendDrawReq();
    }
  }

  // 发牌者（东家房主）从牌墙发一张牌：给自己直接入手，给其他人私发 tile，并全员广播摸牌次数。
  function dealerDraw(seat) {
    inDraw = true;
    try {
      if (!dealerWall.length) {
        const ev = { kind: 'draw_game' };
        send(ev);
        apply(ev);
        return;
      }
      const tile = dealerWall.shift();
      if (seat === mine()) apply({ kind: 'tile', tile });
      else bus.raw({ type: 'relay', to: S.seats[seat], data: { kind: 'tile', tile } });
      const ev = { kind: 'drew', seat, left: dealerWall.length };
      send(ev);
      apply(ev);
    } finally {
      inDraw = false;
    }
  }

  // 开局：必须满 4 人，且只能由房间第一位（东家）发起。
  function startGame() {
    const ids = roomMembers.map((x) => x.id);
    if (ids.length !== 4 || ids[0] !== meId) return;
    if (S.phase !== 'waiting' && S.phase !== 'finished') return;
    const wall = buildWall();
    const hands = [0, 1, 2, 3].map(() => wall.splice(0, 13));
    dealerWall = wall;
    ids.forEach((id, i) => {
      const tiles = hands[i].map((t) => ({ s: t.s, v: t.v }));
      if (id === meId) apply({ kind: 'hand', tiles });
      else bus.raw({ type: 'relay', to: id, data: { kind: 'hand', tiles } });
    });
    const ev = { kind: 'start', seats: ids, left: wall.length };
    send(ev);
    apply(ev);
  }

  function decide(act, use) {
    const c = S.claim;
    if (!c || c.resolved || c.decisions[mine()]) return;
    const ev = { kind: 'decide', seat: mine(), act };
    if (act === 'hu') ev.hand = S.hand.map((t) => ({ s: t.s, v: t.v }));
    if (act === 'chi') ev.use = use.map((t) => ({ s: t.s, v: t.v }));
    send(ev);
    apply(ev);
  }

  function selfAction(kind, t) {
    // 加杠是公开升级，可以带牌面；暗杠只广播座位，牌面仅本地保留。
    const pub = kind === 'agang' ? { kind, seat: mine() } : { kind, seat: mine(), tile: { s: t.s, v: t.v } };
    send(pub);
    apply(Object.assign({}, pub, { tile: { s: t.s, v: t.v } }));
  }
  function zimo() {
    const ev = { kind: 'zimo', seat: mine(), hand: S.hand.map((t) => ({ s: t.s, v: t.v })) };
    send(ev);
    apply(ev);
  }
  function discardAt(idx) {
    const t = S.hand[idx];
    const ev = { kind: 'discard', seat: mine(), tile: { s: t.s, v: t.v } };
    send(ev);
    apply(ev);
  }

  // ---------- 绘制 ----------
  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function drawBack(x, y, w, h) {
    roundRect(x, y, w, h, Math.max(2, w * 0.16));
    ctx.fillStyle = '#1e5b3f';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 1;
    ctx.stroke();
    roundRect(x + 3, y + 3, w - 6, h - 6, 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.stroke();
  }
  function drawTable() {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#113824');
    g.addColorStop(1, '#0f2d1d');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(W / 2, H / 2, 60, W / 2, H / 2, W * 0.6);
    glow.addColorStop(0, 'rgba(255,255,255,0.05)');
    glow.addColorStop(1, 'rgba(0,0,0,0.25)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    roundRect(8.5, 8.5, W - 17, H - 17, 16);
    ctx.stroke();
  }
  // 副露：吃碰杠为明牌，暗杠对他人显示为背面。
  function drawMeldBlock(list, x0, y0, maxX, w, h, step, rowH) {
    let x = x0, y = y0;
    list.forEach((m) => {
      const tiles = m.tiles || [null, null, null, null];
      tiles.forEach((t) => {
        if (x + w > maxX) { x = x0; y += rowH; }
        if (t) Tiles.draw(ctx, t, x, y, w, h);
        else drawBack(x, y, w, h);
        x += step;
      });
      x += 6;
    });
  }
  function drawSeat(s, rel) {
    const Z = {
      0: { lx: 30, ly: 512, lw: 330, mx: 30, my: 478, mmax: 690, mw: 22, mh: 28, mstep: 25, mrow: 32, back: false },
      2: { lx: 250, ly: 14, lw: 330, mx: 250, my: 44, mmax: 710, mw: 20, mh: 26, mstep: 23, mrow: 30, back: true },
      1: { lx: 740, ly: 178, lw: 200, mx: 740, my: 212, mmax: 940, mw: 20, mh: 26, mstep: 23, mrow: 30, back: false },
      3: { lx: 20, ly: 178, lw: 200, mx: 20, my: 212, mmax: 220, mw: 20, mh: 26, mstep: 23, mrow: 30, back: false },
    }[rel];
    const ids = seatIdsNow();
    const mem = roomMembers.find((x) => x.id === ids[s]);
    const nm = mem ? mem.name : '';
    const active = inGame() && S.turn === s;
    roundRect(Z.lx, Z.ly, Z.lw, 22, 6);
    ctx.fillStyle = active ? 'rgba(234,179,8,0.2)' : 'rgba(0,0,0,0.3)';
    ctx.fill();
    ctx.strokeStyle = active ? '#eab308' : 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.font = 'bold 13px ' + SERIF;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = active ? '#fde68a' : '#d6d3d1';
    ctx.fillText(SEAT_NAME[s] + '家' + (rel === 0 ? '（你）' : '') + ' ' + nm, Z.lx + 8, Z.ly + 11);
    ctx.textAlign = 'right';
    ctx.font = '12px ' + SERIF;
    ctx.fillStyle = '#a8a29e';
    ctx.fillText(S.counts[s] + ' 张', Z.lx + Z.lw - 8, Z.ly + 11);
    drawMeldBlock(S.melds[s], Z.mx, Z.my, Z.mmax, Z.mw, Z.mh, Z.mstep, Z.mrow);
    if (Z.back) {
      const n = Math.min(S.counts[s], 14);
      for (let i = 0; i < n; i++) drawBack(250 + i * 18, 80, 16, 22);
    }
  }
  function drawPool() {
    ctx.fillStyle = '#a8c7b5';
    ctx.font = '14px ' + SERIF;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('弃牌池（' + S.discards.length + ' 张）', POOL.x, POOL.y - 14);
    S.discards.forEach((t, i) => {
      const col = i % POOL.cols, row = Math.floor(i / POOL.cols);
      Tiles.draw(ctx, t, POOL.x + col * POOL.stepX, POOL.y + row * POOL.stepY, POOL.w, POOL.h);
    });
    if (S.discards.length) {
      const i = S.discards.length - 1;
      const col = i % POOL.cols, row = Math.floor(i / POOL.cols);
      const x = POOL.x + col * POOL.stepX, y = POOL.y + row * POOL.stepY;
      ctx.save();
      ctx.shadowColor = 'rgba(234,179,8,0.9)';
      ctx.shadowBlur = 10;
      ctx.strokeStyle = '#eab308';
      ctx.lineWidth = 2;
      ctx.strokeRect(x - 2, y - 2, POOL.w + 4, POOL.h + 4);
      ctx.restore();
    }
  }
  function drawReveal() {
    if (!S.reveal) return;
    ctx.fillStyle = '#fde68a';
    ctx.font = 'bold 13px ' + SERIF;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('亮牌：' + SEAT_NAME[S.reveal.seat] + '家' + (S.reveal.fan ? ' · ' + fanText(S.reveal.fan) : ''), POOL.x, 438);
    S.reveal.tiles.forEach((t, i) => Tiles.draw(ctx, t, POOL.x + i * 23, 446, 20, 26));
  }
  function handXAt(i, n) {
    return HAND.x + i * HAND.step + (S.hasFresh && i === n - 1 ? HAND.gap : 0);
  }
  function drawHand() {
    const n = S.hand.length;
    S.hand.forEach((t, i) => Tiles.draw(ctx, t, handXAt(i, n), HAND.y, HAND.w, HAND.h));
    if (S.phase === 'discarding' && S.turn === mine()) {
      ctx.fillStyle = '#fde68a';
      ctx.font = 'bold 13px ' + SERIF;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('请点击一张手牌打出（或使用下方操作）', 380, 519);
    }
  }
  function drawLock() {
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#fef3c7';
    ctx.font = 'bold 22px ' + SERIF;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const text = roomMembers.length !== 4
      ? '未满 4 人，暂不能开局（当前 ' + roomMembers.length + '/4）'
      : '请从大厅进入房间，满 4 人后才能开局';
    ctx.fillText(text, W / 2, H / 2);
  }

  // ---------- 操作按钮 ----------
  function mkBtn(container, text, fn) {
    const b = document.createElement('button');
    b.className = 'mj-btn';
    b.textContent = text;
    b.addEventListener('click', fn);
    container.append(b);
  }
  function renderButtons() {
    const claimBox = $('claim-actions'), selfBox = $('self-actions');
    claimBox.innerHTML = '';
    selfBox.innerHTML = '';
    const c = S.claim;
    if (!locked() && c && !c.resolved && c.pending && c.pending.includes(mine()) && !c.decisions[mine()]) {
      const o = c.opts[mine()];
      if (o.acts.includes('hu')) mkBtn(claimBox, '胡', () => decide('hu'));
      if (o.acts.includes('gang')) mkBtn(claimBox, '杠', () => decide('gang'));
      if (o.acts.includes('peng')) mkBtn(claimBox, '碰', () => decide('peng'));
      if (o.acts.includes('chi')) o.chis.forEach((u) => mkBtn(claimBox, '吃 ' + Tiles.label(u[0]) + Tiles.label(u[1]), () => decide('chi', u)));
      mkBtn(claimBox, '过', () => decide('pass'));
    }
    if (!locked() && S.phase === 'discarding' && S.turn === mine() && !S.claim) {
      const m = mine();
      if (isWinTiles(S.hand, S.melds[m].length)) mkBtn(selfBox, '自摸', zimo);
      const seen = new Set();
      S.hand.forEach((t) => {
        const k = t.s + t.v;
        if (!seen.has(k) && countOf(S.hand, t) >= 4) {
          seen.add(k);
          mkBtn(selfBox, '暗杠 ' + Tiles.label(t), () => selfAction('agang', t));
        }
      });
      S.melds[m].forEach((x) => {
        if (x.type === 'peng' && x.tiles && countOf(S.hand, x.tiles[0]) >= 1) {
          mkBtn(selfBox, '加杠 ' + Tiles.label(x.tiles[0]), () => selfAction('jgang', x.tiles[0]));
        }
      });
    }
    $('start').hidden = !canStart();
  }

  function render() {
    drawTable();
    const m = Math.max(0, mine());
    for (let rel = 0; rel < 4; rel++) drawSeat((m + rel) % 4, rel);
    drawPool();
    drawReveal();
    drawHand();
    if (locked()) drawLock();
    $('phase').textContent = '阶段：' + PHASE_TEXT[S.phase]
      + (inGame() ? ' · 轮到' + SEAT_NAME[S.turn] + '家' : '')
      + ' · 牌墙剩余 ' + S.wall + ' 张';
    $('msg').textContent = msg;
    $('seatinfo').textContent = '入座 ' + roomMembers.length + '/4：' + roomMembers.map((x, i) => SEAT_NAME[i] + ' ' + x.name).join('  ');
    renderButtons();
  }

  // ---------- 房间成员变化：牌局中有人离开则中断 ----------
  function onMembersChanged() {
    const ids = roomMembers.map((x) => x.id);
    if (S.seats.length && (ids.length !== 4 || S.seats.some((id, i) => ids[i] !== id))) {
      resetRound('有玩家离开，牌局中断；待 4 人满员后由东家房主重新开局');
    }
    render();
  }

  // ---------- 网络消息 ----------
  const SEAT_KINDS = ['discard', 'opts', 'decide', 'zimo', 'agang', 'jgang'];
  function handleRelay(m) {
    const d = m.data || {};
    const from = m.from && m.from.id;
    if (!d.kind || !from) return;
    const dealerId = roomMembers[0] && roomMembers[0].id;
    if (d.kind === 'draw_req') {
      if (dealerWall && inGame() && S.phase === 'drawing' && seatOf(from) === S.turn) dealerDraw(S.turn);
      return;
    }
    if (d.kind === 'hand') { if (from === dealerId) apply(d); return; }
    if (d.kind === 'tile') { if (S.seats.length && from === S.seats[0]) apply(d); return; }
    if (d.kind === 'start') { if (from === dealerId) apply(d); return; }
    if (d.kind === 'drew' || d.kind === 'draw_game') { if (S.seats.length && from === S.seats[0]) apply(d); return; }
    if (SEAT_KINDS.includes(d.kind) && seatOf(from) === d.seat) apply(d);
  }

  canvas.addEventListener('click', (ev) => {
    if (locked()) return;
    const rect = canvas.getBoundingClientRect();
    const x = (ev.clientX - rect.left) * (canvas.width / rect.width);
    const y = (ev.clientY - rect.top) * (canvas.height / rect.height);
    if (S.phase !== 'discarding' || S.turn !== mine() || S.claim) return;
    if (y < HAND.y || y > HAND.y + HAND.h) return;
    const n = S.hand.length;
    for (let i = n - 1; i >= 0; i--) {
      const left = handXAt(i, n);
      if (x >= left && x <= left + HAND.w) { discardAt(i); return; }
    }
  });

  $('start').addEventListener('click', startGame);

  bus.on('room_joined', (m) => {
    meId = m.you;
    roomMembers = (m.room && m.room.members) || [];
    onMembersChanged();
  });
  bus.on('room_updated', (m) => {
    roomMembers = (m.room && m.room.members) || [];
    onMembersChanged();
  });
  bus.on('relay', handleRelay);
  bus.on('error', (m) => { setMsg(m.message); render(); });
  bus.on('open', () => { $('status').textContent = '已连接'; });
  bus.on('close', () => { $('status').textContent = '重连中'; });
  bus.connect().catch(() => { $('status').textContent = '离线'; });
  render();
})();
