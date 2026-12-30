/* 四人麻将（联机）：满 4 人入座才可开局，座位按房间成员顺序。房主（座位 0）权威：持有牌墙与四家影子手牌，所有动作（弃牌/吃碰杠胡/自摸/暗杠/加杠）先私发房主，房主核对轮次与真实手牌后才广播确认事件，各端只应用确认事件。吃碰杠胡按 胡 > 碰/杠 > 吃 裁定；加杠先开抢杠胡窗口，无人抢才补牌。胡牌含标准 3n+2、七对、十三幺（后两者须门清）。局末按番结算分数，庄家轮换/连庄。手牌自动理牌：万、条、筒、字，按点数升序，新摸的牌放最右侧。
 * MJ-03 开房选项：房主可选令数（1 令=四家各坐庄一轮共 4 个庄次，2 令=两圈；连庄不计庄次，庄次打满整场结束）与玩法（广东默认/四川），开局后锁定，配置经 relay 同步四家、重连可向房主索取。四川：108 张无字牌、定缺（留缺门不能胡）、不能吃、刮风下雨杠分即时记账单独累计（直杠放杠者付 2、弯杠未胡者各付 1、暗杠未胡者各付 2，已胡者不参与）、血战到底（胡家退出继续打，三家胡或摸完流局统一结算）。MJ-04 换三张：四川发牌后、定缺前，房主掷骰定方向（1-2 下家/3-4 对家/5-6 上家）广播，每家选 3 张同门锁定，超时房主按最少花色自动补选，四家齐了原子交换、理牌后进定缺。 */
(function () {
  'use strict';
  const W = 960, H = 800;
  const SUIT_ORDER = { man: 0, sou: 1, pin: 2, wind: 3, dragon: 4 };
  const SUIT_BASE = { man: 0, sou: 9, pin: 18, wind: 27, dragon: 31 };
  const SEAT_NAME = ['东', '南', '西', '北'];
  const PHASE_TEXT = { waiting: '等待开局', huan3: '换三张', dingque: '定缺中', drawing: '摸牌中', discarding: '出牌中', claiming: '等待吃碰杠胡', finished: '本局结束' };
  const SUIT_NAME = { man: '万', sou: '条', pin: '筒' };
  const SERIF = '"PingFang SC", "Microsoft YaHei", Inter, sans-serif';
  // MJ-02: 固定逻辑尺寸 960x800 等比缩放（CSS 保持宽高比）；移动端手牌放大（64x92，桌面 40x58）。
  function handLayout(mobile) {
    return mobile
      ? { x: 15, y: 680, step: 66, w: 64, h: 92, gap: 8, lift: 12, seatY: 636, meldY: 604 }
      : { x: 30, y: 716, step: 46, w: 40, h: 58, gap: 14, lift: 20, seatY: 668, meldY: 632 };
  }
  function isMobileLayout() {
    try { return typeof matchMedia !== 'undefined' && matchMedia('(max-width: 760px)').matches; } catch (e) { return false; }
  }
  let HAND = handLayout(isMobileLayout());
  // MJ-04总包: 弃牌放各自桌前（按相对座位分区，不再放中间牌堆）
  const DISCARD_ZONE = {
    0: { x: 330, y: 486, cols: 9, stepX: 34, stepY: 46, w: 31, h: 43 },
    1: { x: 752, y: 268, cols: 4, stepX: 34, stepY: 46, w: 31, h: 43 },
    2: { x: 330, y: 128, cols: 9, stepX: 34, stepY: 46, w: 31, h: 43 },
    3: { x: 72, y: 268, cols: 4, stepX: 34, stepY: 46, w: 31, h: 43 },
  };
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const bus = GameBus.fromLocation('mahjong');
  const $ = (id) => document.getElementById(id);

  let roomMembers = [];   // 房间成员，顺序即座位顺序（东南西北）
  let meId = null;
  let dealerWall = null;  // 只有房主（座位 0）客户端持有牌墙
  let dealerHands = null; // 只有房主持有四家影子手牌，用于权威校验（庄家可轮换，房主不变）
  let pendingAgangTile = null;
  let dealerSwap = null; // 只有房主持有四家已锁定的换三张牌面，四家齐了才原子交换（确认事件不带牌面）
  let swapSel = [];      // 本端换三张已点选的手牌下标（最多 3 张同门） // 自己暗杠请求发出后、确认事件回来前暂存牌面（确认事件不带牌面）
  let inDraw = false;
  let drawReqPending = false;
  let msg = '';
  let hoverIdx = -1;
  let selectedIdx = -1;       // 已选中（上抬）的手牌，再点一次/双击/上拖打出
  let dragStart = null;       // {idx,x,y} 拖拽出牌起点
  let claimSeenAt = 0, claimSeenKey = ''; // 本端看到声明窗口的时刻，用于倒计时条
  let turnSeenAt = Date.now(), turnSeenKey = '';
  let actionBanner = null;    // {text,color,at} 吃/碰/杠/胡大字反馈
  let flyTiles = [];          // 飞牌动画 {tile,fx,fy,tx,ty,w,h,at,dur} 纯本端
  let meldAnim = {};          // seat -> 副露滑入时刻
  let statsCountedKey = '';
  const store = {
    get(k, d) { try { const v = typeof localStorage !== 'undefined' && localStorage.getItem('mj-' + k); return v === null || v === false ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { if (typeof localStorage !== 'undefined') localStorage.setItem('mj-' + k, JSON.stringify(v)); } catch (e) {} },
  };
  let stats = store.get('stats', { rounds: 0, wins: 0, zimo: 0, ron: 0, dealtIn: 0, draws: 0, fanTotal: 0, bestFan: 0 });
  let S = fresh();
  let claimTimer = null, claimTimerFor = null;  // 吃碰杠胡响应窗口超时（房主端计时）
  let swapTimer = null; // MJ-04 换三张超时（房主端计时，超时自动补选）
  let drawTimer = null, drawRetries = 0;        // 摸牌请求 1 秒重试
  const CLAIM_MS = 15000, DRAW_MS = 1000, DRAW_RETRY_MAX = 3, SWAP_MS = 30000; // MJ-04: 换三张 30 秒，超时房主自动补选 // MJ-02 追加项：响应窗口 15 秒
  // MJ-02: 单输入路径守卫——同一动作（出牌/声明/自摸杠）在短窗口内只处理一次，
  // 防双击、拖拽后 click、键盘连按、按钮连点重复触发同一动作。
  function makeInputGuard(windowMs) {
    let key = '', at = 0;
    return {
      claim(k) {
        const now = Date.now();
        if (k === key && now - at < (windowMs || 1500)) return false;
        key = k; at = now; return true;
      },
      clear(k) { if (!k || k === key) { key = ''; at = 0; } },
    };
  }
  const inputGuard = makeInputGuard(1500);

  // 开房配置：ling 令数（1/2），variant 玩法（guangdong 广东默认 / sichuan 四川）。
  function normalizeConfig(c) {
    return {
      ling: c && c.ling === 2 ? 2 : 1,
      variant: c && c.variant === 'sichuan' ? 'sichuan' : 'guangdong',
    };
  }
  // MJ-04 换三张方向：骰子 1-2 顺时针下家（偏移 1）、3-4 对家（偏移 2）、5-6 逆时针上家（偏移 3）。
  function swapDirForDice(dice) { return dice <= 2 ? 1 : dice <= 4 ? 2 : 3; }
  const SWAP_DIR_TEXT = { 1: '顺时针换给下家', 2: '换给对家', 3: '逆时针换给上家' };
  // MJ-04 超时自动选：够 3 张的花色里选张数最少的一门（同数按万条筒），取该门最小 3 张。
  function pickSwapTiles(hand) {
    let best = null, bestN = Infinity;
    ['man', 'sou', 'pin'].forEach((su) => {
      const n = (hand || []).filter((t) => t.s === su).length;
      if (n >= 3 && n < bestN) { bestN = n; best = su; }
    });
    if (!best) return [];
    return (hand || []).filter((t) => t.s === best).sort(cmpTile).slice(0, 3).map((t) => ({ s: t.s, v: t.v }));
  }
  function fresh() {
    return {
      phase: 'waiting', seats: [], turn: 0, counts: [0, 0, 0, 0], melds: [[], [], [], []],
      discards: [], discardOwners: [], wall: 0, hand: [], hasFresh: false, claim: null, winner: null, reveal: null,
      skipped: [[], [], [], []], dealer: 0, streak: 0, scores: [0, 0, 0, 0],
      settlement: null, nextDealer: 0, nextStreak: 0,
      config: normalizeConfig(null), configLocked: false,
      dealerTurnsDone: 0, matchOver: false,
      missing: [null, null, null, null], huSeats: [], wins: [],
      swap: null, // MJ-04 换三张：{dice, dir, deadline, done:[bool×4]}，dir 为交换偏移（1 下家/2 对家/3 上家）
      gangScores: [0, 0, 0, 0], handDeltas: [0, 0, 0, 0],
    };
  }
  const isSichuan = () => S.config && S.config.variant === 'sichuan';
  // MJ-04总包: 玩法/令数在创建房间时定死，房间里不能改（canChangeConfig 恒 false）。
  function canChangeConfig(seat) { return false; }
  function applyRoomOptions(room) {
    if (room && room.options) { S.config = normalizeConfig(room.options); S.configLocked = true; }
  }
  function resetRound(text) {
    const keepConfig = S.config;
    S = fresh();
    S.config = normalizeConfig(keepConfig);
    dealerWall = null;
    dealerHands = null;
    dealerSwap = null;
    swapSel = [];
    stopSwapTimer();
    pendingAgangTile = null;
    drawReqPending = false;
    stopClaimTimer();
    stopDrawTimer();
    drawRetries = 0;
    msg = text;
    selectedIdx = -1; dragStart = null; actionBanner = null; claimSeenKey = ''; flyTiles = []; meldAnim = {}; statsCountedKey='';
  }
  // ---------- 视听反馈（纯本端，不进牌局状态） ----------
  function showAction(text, color, freq) {
    actionBanner = { text, color: color || '#fde68a', at: Date.now() };
  }
  function seatRelative(seat, mySeat) { return (seat - mySeat + 4) % 4; } // 0下 1右 2上 3左
  function settlementRows(st, scores) {
    if (!st) return [];
    return [0, 1, 2, 3].map((seat) => ({ seat, delta: st.deltas[seat], score: scores[seat] }));
  }
  // 动画缓动：k 0..1 -> 位置（easeOutCubic）
  function animPos(fx, fy, tx, ty, k) {
    const e = 1 - Math.pow(1 - Math.min(1, Math.max(0, k)), 3);
    return { x: fx + (tx - fx) * e, y: fy + (ty - fy) * e };
  }
  function fly(tile, fx, fy, tx, ty, w, h) {
    flyTiles.push({ tile, fx, fy, tx, ty, w: w || 40, h: h || 56, at: Date.now(), dur: 420 });
    if (flyTiles.length > 8) flyTiles.shift();
  }
  function seatAnchor(seat) {
    const rel = seatRelative(seat, Math.max(0, mine()));
    return [{ x: 460, y: HAND.y - 16 }, { x: 850, y: 380 }, { x: 460, y: 60 }, { x: 60, y: 380 }][rel];
  }
  // 某座位第 idx 张弃牌在其桌前分区的位置（rel 为相对本端座位）
  function discardSlot(rel, idx) {
    const z = DISCARD_ZONE[rel] || DISCARD_ZONE[0];
    return { x: z.x + (idx % z.cols) * z.stepX, y: z.y + Math.floor(idx / z.cols) * z.stepY, w: z.w, h: z.h };
  }
  // 危险牌启发式（本端提示，非裁定）：0 安全 1 低 2 中 3 高。现物/已见3张安全，字牌边张低，中张生牌高。
  function dangerLevel(tile, visible) {
    const seen = visible === undefined ? visibleCount(tile, false) : visible;
    if (seen >= 3) return 0;
    if (seen >= 2) return 1;
    if (!numeric(tile)) return seen >= 1 ? 1 : 2;
    if (tile.v === 1 || tile.v === 9) return 1;
    if (tile.v === 2 || tile.v === 8) return 2;
    return 3;
  }
  // 打哪张能听牌：返回 [{tile, waits}]；missingSuit 为四川定缺门（留缺门不能胡，提示一并排除）
  function tenpaiDiscards(hand, meldCount, missingSuit) {
    const out = [], seen = new Set();
    if (!Array.isArray(hand) || hand.length !== 3 * (4 - meldCount) + 2) return out;
    hand.forEach((t, i) => {
      const k = t.s + t.v;
      if (seen.has(k)) return;
      seen.add(k);
      const rest = hand.slice(0, i).concat(hand.slice(i + 1));
      const w = waitsFor(rest, meldCount, missingSuit);
      if (w.length) out.push({ tile: t, waits: w });
    });
    return out;
  }
  function applyStats(st0, settlement, mySeat, how) {
    const st = Object.assign({ rounds: 0, wins: 0, zimo: 0, ron: 0, dealtIn: 0, draws: 0, fanTotal: 0, bestFan: 0 }, st0);
    if (!settlement || mySeat < 0) return st;
    st.rounds++;
    if (settlement.winner === null) st.draws++;
    else if (settlement.winner === mySeat) {
      st.wins++; st.fanTotal += settlement.fan || 0;
      st.bestFan = Math.max(st.bestFan, settlement.fan || 0);
      if (how === '自摸') st.zimo++; else st.ron++;
    } else if (settlement.payer === mySeat) st.dealtIn++;
    return st;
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

  // ---------- 胡牌判定：标准 3n+2（n 组面子 + 1 对将）、七对、十三幺 ----------
  const YAO = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33]; // 幺九牌下标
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
  // 七对/十三幺须门清（meldCount=0，含杠在内的任何副露都不算，与 scoreWin 现有约定一致）；
  // 七对中 4 张同牌算两对（与 scoreWin 的偶数判定一致）；十三幺为 13 种幺九各一张 + 其中一种成对。
  function isWinTiles(tiles, meldCount) {
    if (!Array.isArray(tiles) || !tiles.every(validTile)) return false;
    if (tiles.length !== 3 * (4 - meldCount) + 2) return false;
    const c = countsOf(tiles);
    if (meldCount === 0 && tiles.length === 14) {
      if (YAO.every((i) => c[i] >= 1) && YAO.reduce((a, i) => a + c[i], 0) === 14) return true;
      if (c.every((x) => x % 2 === 0)) return true;
    }
    for (let i = 0; i < 34; i++) {
      if (c[i] < 2) continue;
      c[i] -= 2;
      const ok = canGroup(c);
      c[i] += 2;
      if (ok) return true;
    }
    return false;
  }

  // 四川定缺：闭合手牌或副露里留着缺门牌不能胡。
  function hasMissingSuit(tiles, melds, missingSuit) {
    if (!missingSuit) return false;
    if ((tiles || []).some((t) => t.s === missingSuit)) return true;
    return (melds || []).some((m) => (m.tiles || []).some((t) => t.s === missingSuit));
  }
  // 某座位这手牌（含胡的那张）能否胡：牌型成立 + 四川定缺约束。
  function canHuTiles(seat, tiles) {
    if (!isWinTiles(tiles, S.melds[seat].length)) return false;
    if (isSichuan() && hasMissingSuit(tiles, S.melds[seat], S.missing[seat])) return false;
    return true;
  }
  // 听牌提示：当前手牌（3n+1 张）加上哪张能胡。
  function waitsFor(tiles, meldCount, missingSuit) {
    const out = [];
    if (!Array.isArray(tiles) || tiles.length !== 3 * (4 - meldCount) + 1) return out;
    if (missingSuit && tiles.some((t) => t.s === missingSuit)) return out;
    const c = countsOf(tiles);
    const suits = [['man', 9], ['sou', 9], ['pin', 9], ['wind', 4], ['dragon', 3]];
    suits.forEach(([su, max]) => {
      if (su === missingSuit) return;
      for (let v = 1; v <= max; v++) {
        const t = { s: su, v };
        if (c[tidx(t)] >= 4) continue;
        if (isWinTiles(tiles.concat([t]), meldCount)) out.push(t);
      }
    });
    return out;
  }

  // ---------- 番种计分（基础版）：十三幺 8、七对 4、清一色 4、混一色 3、碰碰胡 3；无番种为鸡胡 1 番 ----------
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
    if (known && numSuits.length === 0 && honors) items.push(['字一色', 8]);
    else if (known && numSuits.length === 1 && !honors) items.push(['清一色', 4]);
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
  // 某座位对一张牌可声明的动作。kind='discard' 为弃牌声明，'qianggang' 为抢杠胡（只能胡，且不受过水限制）。
  // 房主用影子手牌为四家计算并随确认事件广播，各端不再自声明 opts。
  function optsFor(seat, tile, from, hand, kind) {
    const acts = [];
    let chis = [];
    if (seat === from || !Array.isArray(hand)) return { acts, chis };
    if (S.huSeats.includes(seat)) return { acts, chis }; // 血战已胡退出，不再声明
    const n = countOf(hand, tile);
    const passed = (S.skipped[seat] || []).some((t) => sameTile(t, tile));  // 过水不胡 / 过水不碰
    if ((kind === 'qianggang' || !passed) && canHuTiles(seat, hand.concat([tile]))) acts.push('hu');
    if (kind === 'qianggang') return { acts, chis };
    if (!passed && n >= 3) acts.push('gang');
    if (!passed && n >= 2) acts.push('peng');
    if (!isSichuan() && (from + 1) % 4 === seat) { // 四川不能吃
      chis = chiUses(tile, hand);
      if (chis.length) acts.push('chi');
    }
    return { acts, chis };
  }
  function allOpts(tile, from, kind) {
    const opts = {};
    for (let s = 0; s < 4; s++) opts[s] = optsFor(s, tile, from, dealerHands ? dealerHands[s] : [], kind);
    return opts;
  }
  // 公开可见的同牌张数（弃牌池 + 明副露；暗杠牌面各端所知不同，不计入以保证裁定一致）。
  // excludeClaim 为 true 时不计弃牌池中正被声明的那张（池中最后一张）。
  function visibleCount(tile, excludeClaim) {
    let n = 0;
    const pool = excludeClaim ? S.discards.slice(0, -1) : S.discards;
    pool.forEach((t) => { if (sameTile(t, tile)) n++; });
    S.melds.forEach((list) => list.forEach((m) => {
      if (m.type !== 'an' && m.tiles) m.tiles.forEach((t) => { if (sameTile(t, tile)) n++; });
    }));
    return n;
  }
  // 声明决定本身的证明校验（各端裁定时执行；房主另按影子手牌核对真实持有）：
  // 胡须亮全手牌且成胡，碰/杠须亮 2/3 张同牌，吃须亮合法顺子的另两张，且与公开牌合计不超 4 张。
  function claimDecisionOk(c, seat, x) {
    if (!c || !x || seat === c.discarder) return false;
    if (x.act === 'pass') return true;
    if (S.huSeats.includes(seat)) return false; // 血战已胡退出
    const tile = c.tile;
    const passed = (S.skipped[seat] || []).some((t) => sameTile(t, tile));
    if (c.kind === 'discard' && passed && (x.act === 'hu' || x.act === 'peng' || x.act === 'gang')) return false;
    const copiesOk = (proof) => {
      const seen = new Set();
      return proof.every((t) => {
        const k = t.s + t.v;
        if (seen.has(k)) return true;
        seen.add(k);
        return countOf(proof, t) + visibleCount(t, c.kind === 'discard') <= 4;
      });
    };
    if (x.act === 'hu') {
      return Array.isArray(x.hand) && x.hand.length === S.counts[seat]
        && canHuTiles(seat, x.hand.concat([tile]))
        && copiesOk(x.hand.concat([tile]));
    }
    if (c.kind !== 'discard') return false; // 抢杠胡窗口只许胡/过
    if (x.act === 'peng' || x.act === 'gang') {
      const need = x.act === 'peng' ? 2 : 3;
      return Array.isArray(x.use) && x.use.length === need && x.use.every((t) => sameTile(t, tile))
        && S.counts[seat] >= need && copiesOk(x.use.concat([tile]));
    }
    if (x.act === 'chi') {
      return !isSichuan() && seat === (c.discarder + 1) % 4 && validChiShape(tile, x.use)
        && S.counts[seat] >= 2 && copiesOk(x.use);
    }
    return false;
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
  // 房主固定为座位 0（房间首位成员），庄家轮换不改变房主权威。
  function isHost() { return S.seats.length ? S.seats[0] === meId : !!(roomMembers[0] && roomMembers[0].id === meId); }

  // ---------- 局末结算与庄家轮换 ----------
  // 下一个未胡座位（血战跳过已胡退出者）；from 本身未胡时也可返回 from（allowSelf）。
  function nextActiveSeat(from, allowSelf) {
    for (let k = allowSelf ? 0 : 1; k <= 4; k++) {
      const s = (from + k) % 4;
      if (!S.huSeats.includes(s)) return s;
    }
    return from;
  }
  // 胡牌番分增量：荣和/抢杠胡放铳者付番数；自摸当时未胡的其他玩家各付番数（广东即三家）。
  function huDeltas(winner, fanTotal, payer) {
    const deltas = [0, 0, 0, 0];
    if (winner === null || !(fanTotal > 0)) return deltas;
    if (payer === 'all') {
      for (let s = 0; s < 4; s++) {
        if (s !== winner && !S.huSeats.includes(s)) { deltas[s] -= fanTotal; deltas[winner] += fanTotal; }
      }
    } else if (Number.isInteger(payer) && payer !== winner) {
      deltas[payer] -= fanTotal;
      deltas[winner] += fanTotal;
    }
    return deltas;
  }
  // 四川刮风下雨杠分增量（定稿口径）：直杠放杠者付 2；弯杠未胡者各付 1；暗杠未胡者各付 2。
  // kind: 'direct' 直杠 / 'bent' 弯杠（加杠）/ 'concealed' 暗杠；payer 仅直杠用（放杠者）。
  function gangDeltas(kind, seat, payer) {
    const deltas = [0, 0, 0, 0];
    if (kind === 'direct') {
      if (Number.isInteger(payer) && payer !== seat) { deltas[payer] -= 2; deltas[seat] += 2; }
      return deltas;
    }
    const each = kind === 'concealed' ? 2 : 1;
    for (let s = 0; s < 4; s++) {
      if (s !== seat && !S.huSeats.includes(s)) { deltas[s] -= each; deltas[seat] += each; }
    }
    return deltas;
  }
  // 杠成立即时记账：总分与杠分单独累计同步更新，本局增量计入 handDeltas 供局末统一结算展示。
  function applyGangScore(kind, seat, payer) {
    if (!isSichuan()) return [0, 0, 0, 0];
    const deltas = gangDeltas(kind, seat, payer);
    for (let s = 0; s < 4; s++) {
      S.scores[s] += deltas[s];
      S.gangScores[s] += deltas[s];
      S.handDeltas[s] += deltas[s];
    }
    return deltas;
  }
  // 庄次推进：庄家轮换（非连庄）才计一个庄次；庄次达到 令数×4 整场打满结束。
  function advanceMatch() {
    if (S.nextDealer !== S.dealer) {
      S.dealerTurnsDone++;
      if (S.dealerTurnsDone >= S.config.ling * 4) S.matchOver = true;
    }
  }
  function finishText() {
    const scoreText = '分数 ' + S.scores.map((v, s) => SEAT_NAME[s] + (v > 0 ? '+' : '') + v).join(' ');
    if (S.matchOver) return ' · ' + scoreText + ' · ' + S.config.ling + '令打满，整场结束';
    const dealerText = S.nextDealer === S.dealer
      ? SEAT_NAME[S.dealer] + '家连庄（连庄 ' + S.nextStreak + '）'
      : '下局' + SEAT_NAME[S.nextDealer] + '家坐庄';
    return ' · ' + scoreText + ' · ' + dealerText;
  }
  // 荣和/抢杠胡：放铳者付番数；自摸：三家各付番数；流局不计分。庄家胡牌或流局连庄，否则下家坐庄。
  function finishRound(winner, fanTotal, payer) {
    if (S.phase === 'finished') return '';
    const deltas = huDeltas(winner, fanTotal, payer);
    for (let s = 0; s < 4; s++) { S.scores[s] += deltas[s]; S.handDeltas[s] += deltas[s]; }
    S.settlement = {
      winner, winners: winner === null ? [] : [winner], fan: fanTotal, payer,
      deltas: S.handDeltas.slice(), gangScores: S.gangScores.slice(),
    };
    if (winner === null || winner === S.dealer) { S.nextDealer = S.dealer; S.nextStreak = S.streak + 1; }
    else { S.nextDealer = (S.dealer + 1) % 4; S.nextStreak = 0; }
    advanceMatch();
    S.settlement.matchOver = S.matchOver;
    S.phase = 'finished';
    S.claim = null;
    return finishText();
  }
  // 四川血战胡牌记账：番分即时入账并记录，胡家退出；未满三家胡则续打（turnFrom 为续打起点座位），
  // 三家胡则统一结算结束。返回是否本局结束。
  function recordBloodHu(winner, fanTotal, payer, how, turnFrom) {
    const deltas = huDeltas(winner, fanTotal, payer);
    for (let s = 0; s < 4; s++) { S.scores[s] += deltas[s]; S.handDeltas[s] += deltas[s]; }
    S.wins.push({ seat: winner, fan: fanTotal, payer, how, deltas });
    if (!S.huSeats.includes(winner)) S.huSeats.push(winner);
    S.winner = winner;
    if (S.huSeats.length >= 3) { finishBloodRound(); return true; }
    S.claim = null;
    S.turn = nextActiveSeat(turnFrom, false);
    S.phase = 'drawing';
    return false;
  }
  // 血战统一结算：三家胡或摸完流局。庄家已胡或无人胡流局则连庄，否则下家坐庄。
  function finishBloodRound() {
    if (S.phase === 'finished') return '';
    const last = S.wins[S.wins.length - 1] || null;
    S.settlement = {
      winner: last ? last.seat : null, winners: S.huSeats.slice(),
      fan: last ? last.fan : 0, payer: last ? last.payer : null,
      deltas: S.handDeltas.slice(), gangScores: S.gangScores.slice(), wins: S.wins.slice(),
    };
    if (S.huSeats.length === 0 || S.huSeats.includes(S.dealer)) {
      S.nextDealer = S.dealer; S.nextStreak = S.streak + 1;
    } else { S.nextDealer = (S.dealer + 1) % 4; S.nextStreak = 0; }
    advanceMatch();
    S.settlement.matchOver = S.matchOver;
    S.phase = 'finished';
    S.claim = null;
    return finishText();
  }
  function setMsg(t) { msg = t; }

  function send(ev) { bus.send(ev); }

  function buildWall(variant) {
    const w = [];
    ['man', 'pin', 'sou'].forEach((s) => { for (let v = 1; v <= 9; v++) for (let k = 0; k < 4; k++) w.push({ s, v }); });
    if (variant !== 'sichuan') { // 四川无字牌：只用筒条万共 108 张；广东 136 张含字牌
      for (let v = 1; v <= 4; v++) for (let k = 0; k < 4; k++) w.push({ s: 'wind', v });
      for (let v = 1; v <= 3; v++) for (let k = 0; k < 4; k++) w.push({ s: 'dragon', v });
    }
    for (let i = w.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [w[i], w[j]] = [w[j], w[i]]; }
    return w;
  }

  // ---------- 计时器：MJ-02 追加项，吃碰杠胡 15 秒响应窗口，房主端计时、超时自动过；摸牌请求 1 秒无牌则重发（最多 3 次） ----------
  function stopClaimTimer() {
    clearTimeout(claimTimer);
    claimTimer = null;
    claimTimerFor = null;
  }
  function stopSwapTimer() { clearTimeout(swapTimer); swapTimer = null; }
  function syncTimers() {
    // MJ-04 换三张超时只由房主裁定：截止时刻随 start 事件下发，超时为未锁定者自动补选。
    if (S.phase === 'huan3' && S.swap && dealerHands) {
      if (!swapTimer) {
        const delay = S.swap.deadline ? Math.max(0, S.swap.deadline - Date.now()) : SWAP_MS;
        swapTimer = setTimeout(onSwapTimeout, delay);
        if (swapTimer && swapTimer.unref) swapTimer.unref(); // Node 单测不被定时器挂住
      }
    } else stopSwapTimer();
    const c = S.claim;
    // 声明超时只由房主裁定（注入过牌并广播），避免各端各自超时导致状态分叉。
    if (!c || c.resolved || !dealerHands) { stopClaimTimer(); return; }
    if (claimTimerFor !== c) {
      stopClaimTimer();
      claimTimerFor = c;
      // MJ-02 追加项：截止时刻由房主在确认事件中下发（claimDeadline），房主按此计时；
      // 客户端只按同一截止时刻显示倒计时，不各自起表裁定超时。
      const delay = c.deadline ? Math.max(0, c.deadline - Date.now()) : CLAIM_MS;
      claimTimer = setTimeout(onClaimTimeout, delay);
    }
  }
  function onClaimTimeout() {
    claimTimer = null;
    const c = S.claim;
    if (!c || c.resolved || c !== claimTimerFor || !dealerHands) return;
    const pending = c.pending || [0, 1, 2, 3].filter((s) => s !== c.discarder && c.opts[s] && c.opts[s].acts.length > 0);
    // 房主为未决定者注入过牌并广播确认事件，各端据此一致裁定，不卡死。
    pending.filter((s) => !c.decisions[s]).forEach((s) => hostProcess({ kind: 'decide', seat: s, act: 'pass' }, s));
  }
  function onSwapTimeout() {
    swapTimer = null;
    if (S.phase !== 'huan3' || !S.swap || !dealerHands) return;
    [0, 1, 2, 3].filter((seat) => !S.swap.done[seat]).forEach((seat) => {
      hostProcess({ kind: 'swap3', seat, tiles: pickSwapTiles(dealerHands[seat]), auto: true }, seat);
    });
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
      case 'config': {
        // 房主广播的开房配置：改配置只在未开局/整场打满后生效；sync 为重连索取的当前配置（含锁定状态）。
        if (e.fromSeat !== 0) break;
        if (!e.sync && !canChangeConfig(0)) break;
        S.config = normalizeConfig(e.config);
        if (e.sync) S.configLocked = !!e.locked;
        setMsg('开房选项：' + S.config.ling + '令 · ' + (isSichuan() ? '四川麻将' : '广东麻将'));
        break;
      }
      case 'swap3': {
        // MJ-04 换三张确认事件只带座位不带牌面；四家齐了房主另发 swap_done。
        if (!isSichuan() || S.phase !== 'huan3' || !S.swap) break;
        if (!Number.isInteger(e.seat) || e.seat < 0 || e.seat > 3 || S.swap.done[e.seat]) break;
        S.swap.done[e.seat] = true;
        if (e.seat === mine()) swapSel = [];
        setMsg(SEAT_NAME[e.seat] + '家已锁定换三张（' + S.swap.done.filter(Boolean).length + '/4）'
          + (e.auto ? '（超时自动选）' : ''));
        break;
      }
      case 'swap_done': {
        if (!isSichuan() || S.phase !== 'huan3') break;
        S.swap = null;
        swapSel = [];
        S.phase = 'dingque';
        setMsg('换三张完成（' + (SWAP_DIR_TEXT[e.dir] || '') + '），请定缺');
        break;
      }
      case 'dingque': {
        if (!isSichuan() || S.phase !== 'dingque') break;
        if (!Number.isInteger(e.seat) || e.seat < 0 || e.seat > 3) break;
        if (!SUIT_NAME[e.suit] || S.missing[e.seat]) break;
        S.missing[e.seat] = e.suit;
        if (S.missing.every(Boolean)) {
          S.phase = 'drawing';
          S.turn = S.dealer;
          setMsg('定缺完成：' + S.missing.map((su, s) => SEAT_NAME[s] + '缺' + SUIT_NAME[su]).join(' ') + '，' + SEAT_NAME[S.dealer] + '家先摸牌');
        } else {
          setMsg(SEAT_NAME[e.seat] + '家已定缺，等待其他家定缺'); // 四家选完才公开缺门
        }
        break;
      }
      case 'start': {
        if (S.phase !== 'waiting' && S.phase !== 'finished') break;
        if (!Array.isArray(e.seats) || e.seats.length !== 4) break;
        const hand = S.hand;
        const keepConfig = S.config;
        S = fresh();
        S.hand = hand;
        S.config = normalizeConfig(e.config || keepConfig);
        S.configLocked = true;
        S.seats = e.seats.slice();
        S.dealer = Number.isInteger(e.dealer) ? e.dealer : 0;
        S.streak = Number.isInteger(e.streak) ? e.streak : 0;
        S.dealerTurnsDone = Number.isInteger(e.dealerTurnsDone) ? e.dealerTurnsDone : 0;
        if (Array.isArray(e.scores) && e.scores.length === 4) S.scores = e.scores.slice();
        S.turn = S.dealer;
        if (isSichuan()) {
          const dice = Number.isInteger(e.swapDice) && e.swapDice >= 1 && e.swapDice <= 6 ? e.swapDice : 1;
          S.swap = { dice, dir: swapDirForDice(dice), deadline: e.swapDeadline || null, done: [false, false, false, false] };
          swapSel = [];
          S.phase = 'huan3';
        } else S.phase = 'drawing';
        S.counts = [13, 13, 13, 13];
        S.wall = e.left;
        drawReqPending = false;
        pendingAgangTile = null;
        setMsg('开局：' + S.config.ling + '令 · ' + (isSichuan() ? '四川' : '广东') + '，'
          + SEAT_NAME[S.dealer] + '家坐庄' + (S.streak ? '（连庄 ' + S.streak + '）' : '')
          + (isSichuan() ? '，掷骰 ' + S.swap.dice + ' 点，' + SWAP_DIR_TEXT[S.swap.dir] + '，先换三张' : '，先摸牌'));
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
        fly({ s: e.tile.s, v: e.tile.v }, W / 2 - 20, 270, handXAt(S.hand.length, S.hand.length + 1), HAND.y, HAND.w, HAND.h);
        S.hand.push({ s: e.tile.s, v: e.tile.v });
        S.hasFresh = true;
        break;
      }
      case 'drew': {
        if (S.phase !== 'drawing' || S.turn !== e.seat) break;
        S.counts[e.seat]++;
        S.skipped[e.seat] = [];
        S.wall = e.left;
        S.turn = e.seat;
        S.phase = 'discarding';
        setMsg(seatLabel(e.seat) + '摸牌');
        break;
      }
      case 'draw_game': {
        if (!inGame()) break;
        showAction('流局', '#a8c7b5', 330);
        if (isSichuan()) {
          // 血战摸完流局：已胡番分与杠分已即时记账，此处统一结算收尾。
          setMsg('流局：牌墙已摸完，血战统一结算' + finishBloodRound());
        } else {
          S.winner = null;
          setMsg('流局：牌墙已摸完' + finishRound(null, 0, null));
        }
        break;
      }
      case 'discard': {
        // 房主确认事件：opts 由房主按影子手牌算好随事件下发。
        if (S.phase !== 'discarding' || S.turn !== e.seat || !validTile(e.tile) || S.counts[e.seat] <= 0) break;
        const tile = { s: e.tile.s, v: e.tile.v };
        S.counts[e.seat]--;
        const slot = discardSlot(seatRelative(e.seat, Math.max(0, mine())), S.discardOwners.filter((o) => o === e.seat).length);
        const anch = seatAnchor(e.seat);
        fly(tile, anch.x, anch.y, slot.x, slot.y, slot.w, slot.h);
        S.discards.push(tile);
        S.discardOwners.push(e.seat);
        selectedIdx = -1;
        if (e.seat === mine()) { removeN(S.hand, tile, 1); S.hasFresh = false; sortHand(); }
        S.phase = 'claiming';
        S.claim = { kind: 'discard', discarder: e.seat, tile, opts: e.opts || {}, decisions: {}, pending: null, resolved: false, deadline: e.claimDeadline || null, claimMs: e.claimMs || CLAIM_MS };
        if (!S.claim.opts[e.seat]) S.claim.opts[e.seat] = { acts: [], chis: [] };
        setMsg(seatLabel(e.seat) + '打出 ' + Tiles.label(tile));
        checkClaim();
        break;
      }
      case 'decide': {
        if (!S.claim || S.claim.resolved || S.phase !== 'claiming') break;
        if (e.seat === S.claim.discarder || S.claim.decisions[e.seat]) break;
        if (!['pass', 'hu', 'peng', 'gang', 'chi'].includes(e.act)) break;
        if (!claimDecisionOk(S.claim, e.seat, e)) break;
        S.claim.decisions[e.seat] = { act: e.act, use: e.use, hand: e.hand };
        if (e.act === 'pass' && S.claim.kind === 'discard') S.skipped[e.seat].push({ s: S.claim.tile.s, v: S.claim.tile.v });
        checkClaim();
        break;
      }
      case 'zimo': {
        if (S.phase !== 'discarding' || S.turn !== e.seat || S.claim) break;
        if (S.huSeats.includes(e.seat)) break;
        const tiles = (e.hand || []).map((t) => ({ s: t.s, v: t.v }));
        if (tiles.length !== S.counts[e.seat] || !canHuTiles(e.seat, tiles)) break;
        S.winner = e.seat;
        S.reveal = { seat: e.seat, tiles, melds: S.melds[e.seat].slice(), how: '自摸', fan: scoreWin(tiles, S.melds[e.seat]) };
        showAction('自摸', '#fbbf24', 880);
        if (isSichuan()) {
          const ended = recordBloodHu(e.seat, S.reveal.fan.total, 'all', '自摸', e.seat);
          setMsg(seatLabel(e.seat) + '自摸胡牌 · ' + fanText(S.reveal.fan)
            + (ended ? finishText() : '，血战继续，轮到' + SEAT_NAME[S.turn] + '家摸牌'));
        } else {
          setMsg(seatLabel(e.seat) + '自摸胡牌 · ' + fanText(S.reveal.fan) + finishRound(e.seat, S.reveal.fan.total, 'all'));
        }
        break;
      }
      case 'agang': {
        if (S.phase !== 'discarding' || S.turn !== e.seat || S.claim || S.counts[e.seat] < 4) break;
        const own = e.seat === mine();
        const src = e.tile || (own ? pendingAgangTile : null);
        const t = own && src ? { s: src.s, v: src.v } : null;
        S.counts[e.seat] -= 4;
        S.melds[e.seat].push({ type: 'an', tiles: own && t ? [t, t, t, t] : null }); meldAnim[e.seat] = Date.now();
        if (own && t) { removeN(S.hand, t, 4); S.hasFresh = false; sortHand(); }
        if (own) pendingAgangTile = null;
        S.phase = 'drawing';
        S.turn = e.seat;
        const gangGain = applyGangScore('concealed', e.seat, null)[e.seat];
        showAction('暗杠', '#c084fc', 740);
        setMsg(seatLabel(e.seat) + '暗杠' + (gangGain ? '，杠分+' + gangGain : '') + '，补牌');
        break;
      }
      case 'jgang_claim': {
        // 加杠先开抢杠胡窗口：牌先离手，副露待窗口裁定后才升级；无人抢则补牌，被抢则加杠者放铳。
        if (S.phase !== 'discarding' || S.turn !== e.seat || S.claim || !validTile(e.tile) || S.counts[e.seat] <= 0) break;
        const t = { s: e.tile.s, v: e.tile.v };
        const m = S.melds[e.seat].find((x) => x.type === 'peng' && x.tiles && sameTile(x.tiles[0], t));
        if (!m) break;
        S.counts[e.seat] -= 1;
        if (e.seat === mine()) { removeN(S.hand, t, 1); S.hasFresh = false; sortHand(); }
        S.phase = 'claiming';
        S.claim = { kind: 'qianggang', discarder: e.seat, tile: t, opts: e.opts || {}, decisions: {}, pending: null, resolved: false, deadline: e.claimDeadline || null, claimMs: e.claimMs || CLAIM_MS };
        if (!S.claim.opts[e.seat]) S.claim.opts[e.seat] = { acts: [], chis: [] };
        setMsg(seatLabel(e.seat) + '加杠 ' + Tiles.label(t) + '，等待抢杠胡');
        checkClaim();
        break;
      }
      case 'reject': {
        pendingAgangTile = null;
        inputGuard.clear();
        setMsg('操作不合法，已被房主拒绝');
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
    // 不信任 opts 声明：决定须自带证明牌并通过 claimDecisionOk（房主已另按影子手牌核对真实持有）。
    const valid = (s) => {
      const x = c.decisions[s];
      if (!x || x.act === 'pass') return null;
      return claimDecisionOk(c, s, x) ? x.act : null;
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
      const s = (d + 1) % 4;
      if (valid(s) === 'chi') { winner = s; act = 'chi'; use = c.decisions[s].use; }
    }
    S.claim = null;
    if (act === 'pass') {
      if (c.kind === 'qianggang') {
        // 无人抢杠：加杠（弯杠）成立，升级副露、记杠分并补牌。
        const m = S.melds[d].find((x) => x.type === 'peng' && x.tiles && sameTile(x.tiles[0], tile));
        if (m) { m.type = 'gang'; m.tiles.push({ s: tile.s, v: tile.v }); }
        const gangGain = applyGangScore('bent', d, null)[d];
        S.turn = d;
        S.phase = 'drawing';
        showAction('杠', '#c084fc', 740);
        setMsg(seatLabel(d) + '加杠成立' + (gangGain ? '，杠分+' + gangGain : '') + '，补牌');
        return;
      }
      S.turn = nextActiveSeat(d, false);
      S.phase = 'drawing';
      setMsg('无人吃碰杠胡，轮到' + SEAT_NAME[S.turn] + '家摸牌');
      return;
    }
    if (c.kind === 'discard') { S.discards.pop(); S.discardOwners.pop(); }
    if (act === 'hu') {
      const hand = c.decisions[winner].hand.map((t) => ({ s: t.s, v: t.v }));
      S.winner = winner;
      const tiles = hand.concat([{ s: tile.s, v: tile.v }]);
      S.reveal = { seat: winner, tiles, melds: S.melds[winner].slice(), how: c.kind === 'qianggang' ? '抢杠胡' : '荣和', fan: scoreWin(tiles, S.melds[winner]) };
      showAction('胡', '#f87171', 880);
      const how = c.kind === 'qianggang' ? '抢杠胡 ' : '荣和 ';
      if (isSichuan()) {
        // 血战：胡家退出续打，续打从放铳/加杠者下家起跳过已胡者。
        const ended = recordBloodHu(winner, S.reveal.fan.total, d, S.reveal.how, d);
        setMsg(seatLabel(winner) + how + Tiles.label(tile) + ' · ' + fanText(S.reveal.fan)
          + (ended ? finishText() : '，血战继续，轮到' + SEAT_NAME[S.turn] + '家摸牌'));
      } else {
        setMsg(seatLabel(winner) + how + Tiles.label(tile) + ' · ' + fanText(S.reveal.fan)
          + finishRound(winner, S.reveal.fan.total, d));
      }
      return;
    }
    if (act === 'peng' || act === 'gang') {
      const n = act === 'peng' ? 2 : 3;
      const tiles = Array.from({ length: n + 1 }, () => ({ s: tile.s, v: tile.v }));
      S.melds[winner].push({ type: act, tiles }); meldAnim[winner] = Date.now();
      S.counts[winner] -= n;
      if (dealerHands) removeN(dealerHands[winner], tile, n);
      if (winner === mine()) { removeN(S.hand, tile, n); S.hasFresh = false; sortHand(); }
      S.turn = winner;
      S.phase = act === 'peng' ? 'discarding' : 'drawing';
      const gangGain = act === 'gang' ? applyGangScore('direct', winner, d)[winner] : 0;
      showAction(act === 'peng' ? '碰' : '杠', act === 'peng' ? '#60a5fa' : '#c084fc', act === 'peng' ? 620 : 740);
      setMsg(seatLabel(winner) + (act === 'peng' ? '碰 ' : '杠 ') + Tiles.label(tile)
        + (gangGain ? '，杠分+' + gangGain : ''));
      return;
    }
    // 吃
    const tiles = [{ s: tile.s, v: tile.v }, { s: use[0].s, v: use[0].v }, { s: use[1].s, v: use[1].v }].sort(cmpTile);
    S.melds[winner].push({ type: 'chi', tiles }); meldAnim[winner] = Date.now();
    S.counts[winner] -= 2;
    if (dealerHands) { removeN(dealerHands[winner], use[0], 1); removeN(dealerHands[winner], use[1], 1); }
    if (winner === mine()) {
      removeN(S.hand, { s: use[0].s, v: use[0].v }, 1);
      removeN(S.hand, { s: use[1].s, v: use[1].v }, 1);
      S.hasFresh = false;
      sortHand();
    }
    S.turn = winner;
    S.phase = 'discarding';
    showAction('吃', '#4ade80', 560);
    setMsg(seatLabel(winner) + '吃 ' + Tiles.label(tile));
  }

  // ---------- 房主权威校验 ----------
  // 房主按影子手牌核对轮次与真实持有，合法才生成确认事件（补齐证明牌/opts），不合法返回 null。
  // 影子手牌在此同步：弃牌/暗杠/加杠立即离手，碰/杠/吃在裁定成立时离手（见 resolveClaim）。
  function hostValidate(e) {
    if (!dealerHands || !e || !Number.isInteger(e.seat) || e.seat < 0 || e.seat > 3) return null;
    const seat = e.seat, shadow = dealerHands[seat];
    if (e.kind === 'swap3') {
      if (!isSichuan() || S.phase !== 'huan3' || !S.swap || S.swap.done[seat]) return null;
      const tiles = e.tiles;
      if (!Array.isArray(tiles) || tiles.length !== 3 || !tiles.every(validTile)) return null;
      if (!SUIT_NAME[tiles[0].s] || !tiles.every((t) => t.s === tiles[0].s)) return null; // 必须 3 张同门（万条筒）
      const need = {};
      tiles.forEach((t) => { const k = t.s + t.v; need[k] = (need[k] || 0) + 1; });
      if (!tiles.every((t) => countOf(shadow, t) >= need[t.s + t.v])) return null;
      if (!dealerSwap) dealerSwap = [null, null, null, null];
      dealerSwap[seat] = tiles.map((t) => ({ s: t.s, v: t.v }));
      return { kind: 'swap3', seat, auto: !!e.auto };
    }
    if (e.kind === 'dingque') {
      if (!isSichuan() || S.phase !== 'dingque' || !SUIT_NAME[e.suit] || S.missing[seat]) return null;
      return { kind: 'dingque', seat, suit: e.suit };
    }
    if (S.huSeats.includes(seat)) return null; // 血战已胡退出，不再接受其动作
    if (e.kind === 'discard') {
      if (S.phase !== 'discarding' || S.turn !== seat || S.claim || !validTile(e.tile)) return null;
      if (countOf(shadow, e.tile) < 1) return null;
      removeN(shadow, e.tile, 1);
      const tile = { s: e.tile.s, v: e.tile.v };
      return { kind: 'discard', seat, tile, opts: allOpts(tile, seat, 'discard'), claimMs: CLAIM_MS, claimDeadline: Date.now() + CLAIM_MS }; // MJ-02 追加项：房主定 15 秒截止
    }
    if (e.kind === 'decide') {
      const c = S.claim;
      if (S.phase !== 'claiming' || !c || c.resolved || seat === c.discarder || c.decisions[seat]) return null;
      if (c.pending && !c.pending.includes(seat)) return null;
      if (e.act === 'pass') return { kind: 'decide', seat, act: 'pass' };
      const tile = c.tile;
      const passed = (S.skipped[seat] || []).some((t) => sameTile(t, tile));
      if (e.act === 'hu') {
        if (c.kind === 'discard' && passed) return null;
        if (!canHuTiles(seat, shadow.concat([tile]))) return null;
        return { kind: 'decide', seat, act: 'hu', hand: shadow.map((t) => ({ s: t.s, v: t.v })) };
      }
      if (c.kind !== 'discard' || passed) return null;
      if (e.act === 'peng' || e.act === 'gang') {
        const need = e.act === 'peng' ? 2 : 3;
        if (countOf(shadow, tile) < need) return null;
        return { kind: 'decide', seat, act: e.act, use: Array.from({ length: need }, () => ({ s: tile.s, v: tile.v })) };
      }
      if (e.act === 'chi') {
        if (isSichuan() || seat !== (c.discarder + 1) % 4 || !validChiShape(tile, e.use)) return null;
        if (countOf(shadow, e.use[0]) < 1 || countOf(shadow, e.use[1]) < 1) return null;
        if (sameTile(e.use[0], e.use[1]) && countOf(shadow, e.use[0]) < 2) return null;
        return { kind: 'decide', seat, act: 'chi', use: e.use.map((t) => ({ s: t.s, v: t.v })) };
      }
      return null;
    }
    if (e.kind === 'zimo') {
      if (S.phase !== 'discarding' || S.turn !== seat || S.claim) return null;
      if (!canHuTiles(seat, shadow)) return null;
      return { kind: 'zimo', seat, hand: shadow.map((t) => ({ s: t.s, v: t.v })) };
    }
    if (e.kind === 'agang') {
      if (S.phase !== 'discarding' || S.turn !== seat || S.claim || !validTile(e.tile)) return null;
      if (countOf(shadow, e.tile) < 4) return null;
      removeN(shadow, e.tile, 4);
      return { kind: 'agang', seat }; // 确认事件不带牌面，暗杠保持暗
    }
    if (e.kind === 'jgang') {
      if (S.phase !== 'discarding' || S.turn !== seat || S.claim || !validTile(e.tile)) return null;
      const m = S.melds[seat].find((x) => x.type === 'peng' && x.tiles && sameTile(x.tiles[0], e.tile));
      if (!m || countOf(shadow, e.tile) < 1) return null;
      removeN(shadow, e.tile, 1);
      const tile = { s: e.tile.s, v: e.tile.v };
      return { kind: 'jgang_claim', seat, tile, opts: allOpts(tile, seat, 'qianggang'), claimMs: CLAIM_MS, claimDeadline: Date.now() + CLAIM_MS }; // MJ-02 追加项：抢杠胡窗口同为房主 15 秒
    }
    return null;
  }
  // 房主处理一个动作请求：校验通过则广播确认事件并本地应用；不通过则私发拒绝（不广播、不改状态）。
  function hostProcess(e, fromSeat) {
    const confirmed = hostValidate(e);
    if (!confirmed) {
      if (Number.isInteger(fromSeat) && fromSeat !== mine() && S.seats[fromSeat]) {
        bus.raw({ type: 'relay', to: S.seats[fromSeat], data: { kind: 'reject' } });
      } else if (fromSeat === mine()) {
        pendingAgangTile = null;
        setMsg('操作不合法，已被房主拒绝');
        render();
      }
      return false;
    }
    send(confirmed);
    const local = confirmed.kind === 'agang' && confirmed.seat === mine()
      ? Object.assign({}, confirmed, { tile: { s: e.tile.s, v: e.tile.v } }) : confirmed;
    apply(local);
    if (confirmed.kind === 'swap3' && S.phase === 'huan3' && S.swap && S.swap.done.every(Boolean)) doSwapExchange();
    return true;
  }
  // MJ-04 原子交换：四家锁定齐了房主一次性按方向轮换影子手牌，私发各家新牌后广播 swap_done 进定缺。
  function doSwapExchange() {
    if (!dealerHands || !dealerSwap || dealerSwap.some((x) => !x) || !S.swap) return;
    const dir = S.swap.dir;
    const outgoing = dealerSwap.map((tiles) => tiles.map((t) => ({ s: t.s, v: t.v })));
    for (let seat = 0; seat < 4; seat++) outgoing[seat].forEach((t) => removeN(dealerHands[seat], t, 1));
    for (let seat = 0; seat < 4; seat++) {
      const to = (seat + dir) % 4;
      outgoing[seat].forEach((t) => dealerHands[to].push({ s: t.s, v: t.v }));
    }
    dealerSwap = null;
    stopSwapTimer();
    S.seats.forEach((id, i) => {
      const tiles = dealerHands[i].map((t) => ({ s: t.s, v: t.v }));
      if (id === meId) apply({ kind: 'hand', tiles });
      else bus.raw({ type: 'relay', to: id, data: { kind: 'hand', tiles } });
    });
    const ev = { kind: 'swap_done', dir };
    send(ev);
    apply(ev);
  }
  // 动作发送：房主本地校验，其余私发房主等待确认事件（不再本地乐观应用）。
  function sendAction(ev) {
    if (isHost()) { hostProcess(ev, mine()); return; }
    if (ev.kind === 'agang') pendingAgangTile = { s: ev.tile.s, v: ev.tile.v };
    bus.raw({ type: 'relay', to: S.seats[0], data: ev });
  }

  // 轮到自己摸牌：房主直接从牌墙发给自己，其他人发 draw_req 给房主。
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

  // 房主从牌墙发一张牌：记入影子手牌，给自己直接入手，给其他人私发 tile，并全员广播摸牌次数。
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
      if (dealerHands) dealerHands[seat].push({ s: tile.s, v: tile.v });
      if (seat === mine()) apply({ kind: 'tile', tile });
      else bus.raw({ type: 'relay', to: S.seats[seat], data: { kind: 'tile', tile } });
      const ev = { kind: 'drew', seat, left: dealerWall.length };
      send(ev);
      apply(ev);
    } finally {
      inDraw = false;
    }
  }

  // 房主改开房选项：仅未开局/整场打满后，改完广播四家同步；非房主或锁定后忽略。
  function changeConfig(patch) {
    return false; // 创建房间时定死，房间里不能改
    if (!isHost() || !canChangeConfig(0)) return false;
    const ev = { kind: 'config', fromSeat: 0, config: normalizeConfig(Object.assign({}, S.config, patch)) };
    send(ev);
    apply(ev);
    return true;
  }
  // 开局：必须满 4 人，且只能由房主（房间第一位）发起；庄家/连庄/分数/庄次承接上一局结算，
  // 整场打满（matchOver）后再开为新一场：分数与庄次清零、东家起庄，配置可先改再开。
  function startGame() {
    const ids = roomMembers.map((x) => x.id);
    if (ids.length !== 4 || ids[0] !== meId) return;
    if (S.phase !== 'waiting' && S.phase !== 'finished') return;
    const prev = S.phase === 'finished' && !S.matchOver
      ? { dealer: S.nextDealer, streak: S.nextStreak, scores: S.scores.slice(), dealerTurnsDone: S.dealerTurnsDone }
      : { dealer: 0, streak: 0, scores: [0, 0, 0, 0], dealerTurnsDone: 0 };
    const swapDice = S.config.variant === 'sichuan' ? 1 + Math.floor(Math.random() * 6) : null; // MJ-04 房主掷骰定换三张方向
    dealerSwap = null;
    const wall = buildWall(S.config.variant);
    const hands = [0, 1, 2, 3].map(() => wall.splice(0, 13));
    dealerWall = wall;
    dealerHands = hands.map((h) => h.map((t) => ({ s: t.s, v: t.v })));
    ids.forEach((id, i) => {
      const tiles = hands[i].map((t) => ({ s: t.s, v: t.v }));
      if (id === meId) apply({ kind: 'hand', tiles });
      else bus.raw({ type: 'relay', to: id, data: { kind: 'hand', tiles } });
    });
    const ev = {
      kind: 'start', seats: ids, left: wall.length, dealer: prev.dealer, streak: prev.streak,
      scores: prev.scores, config: normalizeConfig(S.config), dealerTurnsDone: prev.dealerTurnsDone,
      swapDice, swapDeadline: swapDice ? Date.now() + SWAP_MS : null,
    };
    send(ev);
    apply(ev);
  }

  function decide(act, use) {
    const c = S.claim;
    if (!c || c.resolved || c.decisions[mine()]) return;
    // MJ-02: 同一声明窗口只接受本端一次决定，连点/改点不重复发送；点了即发送，裁定不等超时。
    if (!inputGuard.claim(['decide', mine(), c.kind, c.discarder, c.tile.s + c.tile.v, S.discards.length].join(':'))) return;
    const ev = { kind: 'decide', seat: mine(), act };
    if (act === 'chi') ev.use = use.map((t) => ({ s: t.s, v: t.v }));
    sendAction(ev);
  }

  function selfAction(kind, t) {
    // 暗杠/加杠牌面只随请求私发房主校验；暗杠确认事件不带牌面。
    if (!inputGuard.claim(['self', kind, mine(), S.turn, S.wall, S.hand.length, t.s + t.v].join(':'))) return;
    sendAction({ kind, seat: mine(), tile: { s: t.s, v: t.v } });
  }
  function zimo() {
    if (!inputGuard.claim(['self', 'zimo', mine(), S.turn, S.wall, S.hand.length].join(':'))) return;
    sendAction({ kind: 'zimo', seat: mine() });
  }
  function confirmSwap3() {
    if (S.phase !== 'huan3' || !S.swap || S.swap.done[mine()] || swapSel.length !== 3) return;
    const tiles = swapSel.map((i) => S.hand[i]).filter(Boolean);
    if (tiles.length !== 3 || !tiles.every((t) => t.s === tiles[0].s)) return;
    if (!inputGuard.claim(['swap3', mine()].join(':'))) return;
    sendAction({ kind: 'swap3', seat: mine(), tiles: tiles.map((t) => ({ s: t.s, v: t.v })) });
  }
  function dingque(suit) {
    sendAction({ kind: 'dingque', seat: mine(), suit });
  }
  // 定缺自动选（超时/一键）：选手里张数最少的一门（同数按万条筒顺序）。
  function pickMissingSuit(hand) {
    let best = 'man', bestN = Infinity;
    ['man', 'sou', 'pin'].forEach((su) => {
      const n = (hand || []).filter((t) => t.s === su).length;
      if (n < bestN) { bestN = n; best = su; }
    });
    return best;
  }
  function discardAt(idx) {
    const t = S.hand[idx];
    if (!t || S.phase !== 'discarding' || S.turn !== mine() || S.claim) return;
    // MJ-02: 所有出牌入口（点选再点/上拖/键盘）汇到此处，同一回合同一张牌只打出一次。
    if (!inputGuard.claim(['discard', mine(), S.turn, S.wall, S.discards.length, S.hand.length, t.s + t.v].join(':'))) return;
    sendAction({ kind: 'discard', seat: mine(), tile: { s: t.s, v: t.v } });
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
    Tiles.draw(ctx, null, x, y, w, h);
    if (Tiles.svgFile) return;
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
  function drawMeldBlock(list, x0, y0, maxX, w, h, step, rowH, seat) {
    let x = x0, y = y0;
    const age = seat !== undefined && meldAnim[seat] ? Date.now() - meldAnim[seat] : 9999;
    if (age < 450) y += (1 - age / 450) * 26; // 副露滑入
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
  function drawCenter() {
    // MJ-08: 罗盘半径约62、cy=400 真居中（牌桌800高正中）——方位、剩余牌数、庄家、回合高亮
    const cx = W / 2, cy = 400, R = 62;
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.42)'; ctx.fill();
    ctx.strokeStyle = 'rgba(253,230,138,0.45)'; ctx.lineWidth = 3; ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, R - 14, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.lineWidth = 1.5; ctx.stroke();
    const m = Math.max(0, mine());
    const pos = [[0, 40], [40, 0], [0, -40], [-40, 0]]; // 下右上左
    for (let rel = 0; rel < 4; rel++) {
      const seat = (m + rel) % 4;
      const active = inGame() && S.turn === seat && S.phase !== 'huan3' && S.phase !== 'dingque';
      ctx.beginPath(); ctx.arc(cx + pos[rel][0], cy + pos[rel][1], active ? 15 : 12, 0, Math.PI * 2);
      ctx.fillStyle = active ? '#eab308' : 'rgba(255,255,255,0.10)'; ctx.fill();
      if (active) { ctx.strokeStyle = '#fde68a'; ctx.lineWidth = 3; ctx.stroke(); }
      ctx.fillStyle = active ? '#422006' : '#d6e5dc';
      ctx.font = 'bold 14px ' + SERIF; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(SEAT_NAME[seat], cx + pos[rel][0], cy + pos[rel][1] + 1);
      if (S.seats.length && seat === S.dealer) {
        ctx.beginPath(); ctx.arc(cx + pos[rel][0] + 14, cy + pos[rel][1] - 12, 9, 0, Math.PI * 2);
        ctx.fillStyle = '#dc2626'; ctx.fill();
        ctx.fillStyle = '#fff'; ctx.font = 'bold 10px ' + SERIF;
        ctx.fillText('庄', cx + pos[rel][0] + 14, cy + pos[rel][1] - 11);
      }
    }
    ctx.fillStyle = '#fde68a'; ctx.font = 'bold 20px ' + SERIF; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(S.wall), cx, cy - 8);
    ctx.fillStyle = '#a8c7b5'; ctx.font = '11px ' + SERIF;
    ctx.fillText('剩余牌', cx, cy + 10);
    if (inGame() && S.phase !== 'huan3' && S.phase !== 'dingque') {
      const key = S.phase + ':' + S.turn + ':' + S.discards.length + ':' + S.wall;
      if (key !== turnSeenKey) { turnSeenKey = key; turnSeenAt = Date.now(); }
      const sec = Math.floor((Date.now() - turnSeenAt) / 1000);
      ctx.fillStyle = sec >= 15 ? '#fca5a5' : '#d6e5dc'; ctx.font = '11px ' + SERIF;
      ctx.fillText(SEAT_NAME[S.turn] + '家思考 ' + sec + 's', cx, cy + 26);
    }
    ctx.restore();
  }
  function drawSeat(s, rel) {
    const Z = {
      0: { lx: 30, ly: HAND.seatY, lw: 340, mx: 30, my: HAND.meldY, mmax: 690, mw: 22, mh: 28, mstep: 25, mrow: 32 },
      2: { lx: 310, ly: 12, lw: 340, mx: 310, my: 86, mmax: 650, mw: 20, mh: 26, mstep: 23, mrow: 30 },
      1: { lx: 742, ly: 150, lw: 200, mx: 742, my: 196, mmax: 942, mw: 20, mh: 26, mstep: 23, mrow: 30 },
      3: { lx: 18, ly: 150, lw: 200, mx: 18, my: 196, mmax: 218, mw: 20, mh: 26, mstep: 23, mrow: 30 },
    }[rel];
    const ids = seatIdsNow();
    const mem = roomMembers.find((x) => x.id === ids[s]);
    const nm = mem ? mem.name : '等待入座';
    const active = inGame() && S.turn === s;
    const pulse = active ? 0.65 + 0.35 * Math.sin(Date.now() / 220) : 0;
    ctx.save();
    if (active) { ctx.shadowColor = 'rgba(234,179,8,' + pulse + ')'; ctx.shadowBlur = 16; }
    roundRect(Z.lx, Z.ly, Z.lw, 38, 10);
    ctx.fillStyle = active ? 'rgba(234,179,8,0.22)' : 'rgba(0,0,0,0.34)';
    ctx.fill();
    ctx.strokeStyle = active ? '#eab308' : 'rgba(255,255,255,0.13)';
    ctx.lineWidth = active ? 2 : 1;
    ctx.stroke();
    ctx.restore();
    // 头像：昵称首字圆牌；庄家红徽、方位徽
    ctx.beginPath(); ctx.arc(Z.lx + 20, Z.ly + 19, 14, 0, Math.PI * 2);
    ctx.fillStyle = ['#b45309', '#15803d', '#1d4ed8', '#7e22ce'][s]; ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = 'bold 14px ' + SERIF;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText((nm || '?').slice(0, 1), Z.lx + 20, Z.ly + 20);
    ctx.textAlign = 'left';
    ctx.font = 'bold 13px ' + SERIF;
    ctx.fillStyle = active ? '#fde68a' : '#e7e5e4';
    const title = SEAT_NAME[s] + '家' + (rel === 0 ? '（你）' : '') + ' ' + nm;
    ctx.fillText(title.slice(0, 16), Z.lx + 40, Z.ly + 13);
    ctx.font = '11px ' + SERIF; ctx.fillStyle = '#a8c7b5';
    ctx.fillText(S.counts[s] + ' 张手牌' + (active ? ' · 行动中' : ''), Z.lx + 40, Z.ly + 28);
    ctx.textAlign = 'right';
    ctx.font = 'bold 14px ' + SERIF;
    ctx.fillStyle = S.scores[s] > 0 ? '#4ade80' : S.scores[s] < 0 ? '#f87171' : '#d6d3d1';
    ctx.fillText((S.scores[s] > 0 ? '+' : '') + S.scores[s] + ' 分', Z.lx + Z.lw - 8, Z.ly + 19);
    if (S.seats.length && s === S.dealer) {
      ctx.beginPath(); ctx.arc(Z.lx + Z.lw - 52, Z.ly + 10, 9, 0, Math.PI * 2);
      ctx.fillStyle = '#dc2626'; ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = 'bold 10px ' + SERIF; ctx.textAlign = 'center';
      ctx.fillText('庄', Z.lx + Z.lw - 52, Z.ly + 11);
    }
    drawMeldBlock(S.melds[s], Z.mx, Z.my, Z.mmax, Z.mw, Z.mh, Z.mstep, Z.mrow, s);
    // 他家手牌背面：上家横排、左右竖排，像真实牌桌
    const n = Math.min(S.counts[s], 14);
    if (rel === 2) for (let i = 0; i < n; i++) drawBack(330 + i * 22, 54, 19, 26);
    if (rel === 1) for (let i = 0; i < n; i++) drawBack(916, 300 + i * 20, 26, 18);
    if (rel === 3) for (let i = 0; i < n; i++) drawBack(18, 300 + i * 20, 26, 18);
  }
  function drawPool() {
    // MJ-04总包: 每家弃牌放各自桌前分区，按打出顺序排列；最后一张高亮。
    const perSeat = [0, 0, 0, 0];
    let lastSlot = null;
    S.discards.forEach((t, i) => {
      const owner = Number.isInteger(S.discardOwners[i]) ? S.discardOwners[i] : 0;
      const slot = discardSlot(seatRelative(owner, Math.max(0, mine())), perSeat[owner]++);
      Tiles.draw(ctx, t, slot.x, slot.y, slot.w, slot.h);
      if (i === S.discards.length - 1) lastSlot = slot;
    });
    if (lastSlot) {
      const bounce = Math.abs(Math.sin(Date.now() / 260)) * 6;
      ctx.save();
      ctx.shadowColor = 'rgba(234,179,8,0.95)';
      ctx.shadowBlur = 12;
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 3;
      ctx.strokeRect(lastSlot.x - 3, lastSlot.y - 3, lastSlot.w + 6, lastSlot.h + 6);
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.moveTo(lastSlot.x + lastSlot.w / 2 - 8, lastSlot.y - 18 - bounce);
      ctx.lineTo(lastSlot.x + lastSlot.w / 2 + 8, lastSlot.y - 18 - bounce);
      ctx.lineTo(lastSlot.x + lastSlot.w / 2, lastSlot.y - 7 - bounce);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    // 吃碰杠胡倒计时条（MJ-02 追加项：15 秒，房主下发截止时刻，客户端只显示）
    if (S.claim && !S.claim.resolved) {
      const key = S.claim.discarder + ':' + S.claim.tile.s + S.claim.tile.v + ':' + S.discards.length;
      if (key !== claimSeenKey) { claimSeenKey = key; claimSeenAt = Date.now(); }
      const total = S.claim.claimMs || CLAIM_MS;
      const left = S.claim.deadline
        ? Math.max(0, Math.min(total, S.claim.deadline - Date.now()))
        : Math.max(0, total - (Date.now() - claimSeenAt));
      const ratio = left / total;
      roundRect(370, 466, 220, 8, 4);
      ctx.fillStyle = 'rgba(255,255,255,0.15)'; ctx.fill();
      roundRect(370, 466, 220 * ratio, 8, 4);
      ctx.fillStyle = ratio < 0.3 ? '#f87171' : '#facc15'; ctx.fill();
      ctx.fillStyle = '#fde68a'; ctx.font = 'bold 12px ' + SERIF;
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText('声明倒计时 ' + (left / 1000).toFixed(1) + 's', 598, 470);
    }
  }
  function drawReveal() {
    if (S.phase !== 'finished' || !S.settlement) return;
    const st = S.settlement;
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(0, 0, W, H);
    roundRect(150, 118, 660, 470, 18);
    ctx.fillStyle = 'rgba(12,38,26,0.97)'; ctx.fill();
    ctx.strokeStyle = '#eab308'; ctx.lineWidth = 2; ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fde68a'; ctx.font = 'bold 34px ' + SERIF;
    const title = st.winners && st.winners.length > 1
      ? '血战到底 ' + st.winners.map((s) => SEAT_NAME[s]).join('、') + '家胡牌'
      : st.winner === null ? '流局' : SEAT_NAME[st.winner] + '家 ' + ((S.reveal && S.reveal.how) || '胡牌');
    ctx.fillText(title, W / 2, 158);
    ctx.font = '14px ' + SERIF; ctx.fillStyle = '#a8c7b5';
    ctx.fillText(st.winner === null && !(st.winners && st.winners.length)
      ? '牌墙摸完，本局不计分'
      : (S.reveal ? fanText(S.reveal.fan) : '') + (isSichuan() ? ' · 杠分 ' + S.gangScores.map((v, s) => SEAT_NAME[s] + (v > 0 ? '+' : '') + v).join(' ') : ''), W / 2, 190);
    if (S.reveal) {
      const tiles = S.reveal.tiles.slice().sort(cmpTile);
      const tw = 38, step = 42, x0 = W / 2 - (tiles.length * step - 4) / 2;
      tiles.forEach((t, i) => Tiles.draw(ctx, t, x0 + i * step, 214, tw, 54));
      let mx = W / 2 - 150;
      (S.reveal.melds || []).forEach((md) => {
        (md.tiles || [null, null, null, null]).forEach((t) => {
          if (t) Tiles.draw(ctx, t, mx, 282, 30, 42); else drawBack(mx, 282, 30, 42);
          mx += 34;
        });
        mx += 10;
      });
      if ((S.reveal.melds || []).length) {
        ctx.fillStyle = '#a8c7b5'; ctx.font = '12px ' + SERIF;
        ctx.fillText('副露', W / 2, 338);
      }
      // 番型明细
      ctx.font = '14px ' + SERIF;
      S.reveal.fan.items.forEach((it, i) => {
        ctx.fillStyle = '#d6e5dc';
        ctx.fillText(it.name + '  +' + it.fan + ' 番', W / 2, 362 + i * 22);
      });
    }
    // 四家结算行
    const rows = settlementRows(st, S.scores);
    const y0 = 452;
    rows.forEach((r, i) => {
      const x = 205 + i * 140;
      roundRect(x, y0, 128, 72, 10);
      ctx.fillStyle = r.seat === st.winner ? 'rgba(234,179,8,0.25)' : 'rgba(255,255,255,0.06)'; ctx.fill();
      ctx.strokeStyle = r.seat === st.winner ? '#eab308' : 'rgba(255,255,255,0.15)'; ctx.stroke();
      ctx.fillStyle = '#e7e5e4'; ctx.font = 'bold 14px ' + SERIF;
      ctx.fillText(SEAT_NAME[r.seat] + '家' + (r.seat === mine() ? '（你）' : ''), x + 64, y0 + 16);
      ctx.font = 'bold 18px ' + SERIF;
      ctx.fillStyle = r.delta > 0 ? '#4ade80' : r.delta < 0 ? '#f87171' : '#a8a29e';
      ctx.fillText((r.delta > 0 ? '+' : '') + r.delta, x + 64, y0 + 40);
      ctx.font = '12px ' + SERIF; ctx.fillStyle = '#a8c7b5';
      ctx.fillText('总分 ' + (r.score > 0 ? '+' : '') + r.score, x + 64, y0 + 60);
    });
    ctx.fillStyle = '#fde68a'; ctx.font = '13px ' + SERIF;
    ctx.fillText(S.matchOver ? S.config.ling + '令打满，整场结束'
      : S.nextDealer === S.dealer ? SEAT_NAME[S.dealer] + '家连庄（连庄 ' + S.nextStreak + '）' : '下局' + SEAT_NAME[S.nextDealer] + '家坐庄', W / 2, 556);
    ctx.restore();
  }
  function drawBanner() {
    if (!actionBanner) return;
    const age = Date.now() - actionBanner.at;
    if (age > 1300) { actionBanner = null; return; }
    const k = age / 1300;
    ctx.save();
    ctx.globalAlpha = k < 0.15 ? k / 0.15 : 1 - Math.max(0, (k - 0.65) / 0.35);
    const scale = 0.7 + Math.min(1, k / 0.25) * 0.45;
    ctx.translate(W / 2, 300); ctx.scale(scale, scale);
    ctx.font = 'bold 76px ' + SERIF; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.shadowColor = actionBanner.color; ctx.shadowBlur = 28;
    ctx.lineWidth = 8; ctx.strokeStyle = 'rgba(0,0,0,0.65)';
    ctx.strokeText(actionBanner.text, 0, 0);
    ctx.fillStyle = actionBanner.color;
    ctx.fillText(actionBanner.text, 0, 0);
    ctx.restore();
  }
  function handXAt(i, n) {
    return HAND.x + i * HAND.step + (S.hasFresh && i === n - 1 ? HAND.gap : 0);
  }
  function drawHand() {
    const n = S.hand.length;
    const myTurn = S.phase === 'discarding' && S.turn === mine() && !S.claim;
    S.hand.forEach((t, i) => {
      const lift = (i === selectedIdx && myTurn) || (S.phase === 'huan3' && swapSel.includes(i)) ? HAND.lift : i === hoverIdx && myTurn ? HAND.lift / 2 : 0;
      const x = handXAt(i, n), y = HAND.y - lift;
      Tiles.draw(ctx, t, x, y, HAND.w, HAND.h);
      if (i === selectedIdx && myTurn) {
        ctx.save(); ctx.strokeStyle = '#facc15'; ctx.lineWidth = 3;
        ctx.shadowColor = 'rgba(250,204,21,0.9)'; ctx.shadowBlur = 12;
        ctx.strokeRect(x - 2, y - 2, HAND.w + 4, HAND.h + 4); ctx.restore();
      }
      if (S.hasFresh && i === n - 1) {
        ctx.fillStyle = '#facc15'; ctx.font = 'bold 10px ' + SERIF;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('摸', x + HAND.w / 2, y - 8);
      }
      if (myTurn) {
        const dl = dangerLevel(t);
        if (dl >= 3) { ctx.beginPath(); ctx.arc(x + HAND.w - 5, y + 5, 5, 0, Math.PI * 2); ctx.fillStyle = '#ef4444'; ctx.fill(); ctx.fillStyle = '#fff'; ctx.font = 'bold 8px ' + SERIF; ctx.textAlign = 'center'; ctx.fillText('危', x + HAND.w - 5, y + 6); }
        else if (dl === 0) { ctx.beginPath(); ctx.arc(x + HAND.w - 5, y + 5, 5, 0, Math.PI * 2); ctx.fillStyle = '#22c55e'; ctx.fill(); ctx.fillStyle = '#fff'; ctx.font = 'bold 8px ' + SERIF; ctx.textAlign = 'center'; ctx.fillText('安', x + HAND.w - 5, y + 6); }
      }
    });
    if (myTurn) {
      ctx.fillStyle = '#fde68a';
      ctx.font = 'bold 13px ' + SERIF;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(selectedIdx >= 0 ? '再点一次 / 上拖打出' : '点选一张手牌', 560, HAND.y - 27);
    }
  }
  function drawFly() {
    const now = Date.now();
    flyTiles = flyTiles.filter((f) => now - f.at < f.dur);
    flyTiles.forEach((f) => {
      const k = (now - f.at) / f.dur;
      const pos = animPos(f.fx, f.fy, f.tx, f.ty, k);
      const lift = Math.sin(Math.min(1, k) * Math.PI) * 34;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 8;
      Tiles.draw(ctx, f.tile, pos.x, pos.y - lift, f.w, f.h);
      ctx.restore();
    });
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
  function mkBtn(container, text, fn, cls) {
    const b = document.createElement('button');
    b.className = 'mj-btn' + (cls ? ' ' + cls : '');
    b.textContent = text;
    b.addEventListener('click', () => { if (b.disabled) return; b.disabled = true; fn(); });
    container.append(b);
  }
  function mkChiBtn(container, tile, use, fn) {
    const b = document.createElement('button');
    b.className = 'mj-btn mj-chi mj-act-chi';
    b.title = '吃 ' + Tiles.label(tile);
    const lab = document.createElement('span');
    lab.textContent = '【吃】';
    b.append(lab);
    [use[0], use[1], tile].sort(cmpTile).forEach((t) => b.append(Tiles.el(t, 'mj-chi-tile')));
    b.addEventListener('click', () => { if (b.disabled) return; b.disabled = true; fn(); });
    container.append(b);
  }
  let buttonsSig = null;
  // 按钮状态签名：只由决定按钮集合的状态组成。签名不变时不重建 DOM，
  // 避免动画循环每帧重建按钮（入场动画重播、点击目标被换掉）。
  function buttonsSignature() {
    const m = mine(), c = S.claim;
    const parts = [locked() ? 1 : 0, m, S.phase, S.turn, canStart() ? 1 : 0];
    if (c && !c.resolved && c.pending && c.pending.includes(m) && !c.decisions[m]) {
      const o = c.opts[m];
      parts.push('claim', c.discarder, c.tile.s + c.tile.v, S.discards.length,
        o.acts.join(','), (o.chis || []).map((u) => u.map((t) => t.s + t.v).join('+')).join(';'));
    }
    if (S.phase === 'huan3' && m >= 0) parts.push('swap', S.swap ? S.swap.done.join('') : '', swapSel.join(','));
    if (S.phase === 'discarding' && S.turn === m && !c && m >= 0) {
      parts.push('self', S.hand.map((t) => t.s + t.v).join(','),
        S.melds[m].map((x) => x.type + ':' + (x.tiles || []).map((t) => t.s + t.v).join('+')).join(';'));
    }
    return parts.join('|');
  }
  function renderButtons() {
    const sig = buttonsSignature();
    if (sig === buttonsSig) return;
    buttonsSig = sig;
    const claimBox = $('claim-actions'), selfBox = $('self-actions');
    claimBox.innerHTML = '';
    selfBox.innerHTML = '';
    const c = S.claim;
    if (!locked() && c && !c.resolved && c.pending && c.pending.includes(mine()) && !c.decisions[mine()]) {
      const o = c.opts[mine()];
      if (o.acts.includes('hu')) mkBtn(claimBox, '【胡】', () => decide('hu'), 'mj-act-hu');
      if (o.acts.includes('gang')) mkBtn(claimBox, '【杠】', () => decide('gang'), 'mj-act-gang');
      if (o.acts.includes('peng')) mkBtn(claimBox, '【碰】', () => decide('peng'), 'mj-act-peng');
      if (o.acts.includes('chi')) o.chis.forEach((u) => mkChiBtn(claimBox, c.tile, u, () => decide('chi', u)));
      mkBtn(claimBox, '【过】', () => decide('pass'), 'mj-act-pass');
    }
    if (!locked() && S.phase === 'huan3' && S.swap && mine() >= 0 && !S.swap.done[mine()]) {
      mkBtn(selfBox, '确认换三张（' + swapSel.length + '/3）', confirmSwap3);
      mkBtn(selfBox, '一键选最少花色', () => {
        const used = new Set();
        swapSel = pickSwapTiles(S.hand).map((t) => { const i = S.hand.findIndex((h, j) => h.s === t.s && h.v === t.v && !used.has(j)); used.add(i); return i; });
        render();
      });
    }
    if (!locked() && S.phase === 'dingque' && mine() >= 0 && !S.missing[mine()]) {
      ['man', 'sou', 'pin'].forEach((su) => {
        const n = S.hand.filter((t) => t.s === su).length;
        mkBtn(selfBox, '定缺' + SUIT_NAME[su] + '（' + n + '张）', () => dingque(su));
      });
    }
    if (!locked() && S.phase === 'discarding' && S.turn === mine() && !S.claim) {
      const m = mine();
      if (canHuTiles(m, S.hand)) mkBtn(selfBox, '【自摸】', zimo, 'mj-act-hu');
      const seen = new Set();
      S.hand.forEach((t) => {
        const k = t.s + t.v;
        if (!seen.has(k) && countOf(S.hand, t) >= 4) {
          seen.add(k);
          mkBtn(selfBox, '【暗杠】' + Tiles.label(t), () => selfAction('agang', t));
        }
      });
      S.melds[m].forEach((x) => {
        if (x.type === 'peng' && x.tiles && countOf(S.hand, x.tiles[0]) >= 1) {
          mkBtn(selfBox, '【加杠】' + Tiles.label(x.tiles[0]), () => selfAction('jgang', x.tiles[0]));
        }
      });
    }
    $('start').hidden = !canStart();
    $('start').textContent = S.phase === 'finished' ? (S.matchOver ? '新一场' : '下一局') : '开局发牌';
    const optEl = $('room-options');
    if (optEl) optEl.textContent = '本房：' + S.config.ling + '令 · ' + (isSichuan() ? '四川麻将' : '广东麻将') + '（创建房间时定死）';
  }

  function render() {
    drawTable();
    const m = Math.max(0, mine());
    for (let rel = 0; rel < 4; rel++) drawSeat((m + rel) % 4, rel);
    drawCenter();
    drawPool();
    drawFly();
    drawReveal();
    drawBanner();
    drawHand();
    if (locked()) drawLock();
    $('phase').textContent = '阶段：' + PHASE_TEXT[S.phase]
      + ' · ' + S.config.ling + '令' + (isSichuan() ? '四川' : '广东')
      + (S.seats.length ? ' · 庄次 ' + Math.min(S.dealerTurnsDone + (S.matchOver ? 0 : 1), S.config.ling * 4) + '/' + (S.config.ling * 4) : '')
      + (inGame() && S.phase !== 'dingque' && S.phase !== 'huan3' ? ' · 轮到' + SEAT_NAME[S.turn] + '家' : '')
      + (S.seats.length ? ' · 庄家' + SEAT_NAME[S.dealer] + '家' + (S.streak ? '（连庄 ' + S.streak + '）' : '') : '')
      + ' · 牌墙剩余 ' + S.wall + ' 张'
      + (S.matchOver ? ' · 整场结束' : '');
    $('msg').textContent = msg;
    const myMissing = mine() >= 0 && isSichuan() ? S.missing[mine()] : null;
    const waits = inGame() && mine() >= 0 ? waitsFor(S.hand, S.melds[mine()].length, myMissing) : [];
    const td = inGame() && mine() >= 0 && S.phase === 'discarding' && S.turn === mine() ? tenpaiDiscards(S.hand, S.melds[mine()].length, myMissing) : [];
    $('waits').textContent = waits.length
      ? '听牌：' + waits.map((t) => Tiles.label(t) + '×' + Math.max(0, 4 - visibleCount(t, false) - countOf(S.hand, t))).join(' ')
      : td.length ? '打 ' + td.map((x) => Tiles.label(x.tile) + ' 听 ' + x.waits.map((t) => Tiles.label(t)).join('/')).join('；') : '';
    if (S.phase === 'finished' && S.settlement && mine() >= 0) {
      const key = S.scores.join(',') + ':' + S.settlement.winner + ':' + S.discards.length + ':' + S.wall;
      if (key !== statsCountedKey) {
        statsCountedKey = key;
        stats = applyStats(stats, S.settlement, mine(), S.reveal && S.reveal.how);
        store.set('stats', stats);
      }
    }
    const stEl = $('stats');
    if (stEl) stEl.textContent = '战绩 ' + stats.rounds + '局 胜' + stats.wins + '（自摸' + stats.zimo + '/荣和' + stats.ron + '） 放铳' + stats.dealtIn + ' 流局' + stats.draws + ' 最高' + stats.bestFan + '番';
    $('seatinfo').textContent = '入座 ' + roomMembers.length + '/4：' + roomMembers.map((x, i) => SEAT_NAME[i] + ' ' + x.name
      + (isSichuan() && S.missing[i] && S.phase !== 'dingque' ? '（缺' + SUIT_NAME[S.missing[i]] + '）' : '')
      + (S.huSeats.includes(i) ? '（已胡）' : '')).join('  ');
    renderButtons();
  }

  // ---------- 房间成员变化：牌局中有人离开则中断 ----------
  function onMembersChanged() {
    const ids = roomMembers.map((x) => x.id);
    if (S.seats.length && (ids.length !== 4 || S.seats.some((id, i) => ids[i] !== id))) {
      resetRound('有玩家离开，牌局中断；待 4 人满员后由房主重新开局（分数清零）');
    }
    render();
  }

  // ---------- 网络消息 ----------
  // 动作请求只进房主校验；确认事件只认房主（座位 0）广播。非房主直接广播的动作一律忽略。
  const ACTION_KINDS = ['discard', 'decide', 'zimo', 'agang', 'jgang', 'dingque', 'swap3'];
  const CONFIRMED_KINDS = ['discard', 'decide', 'zimo', 'agang', 'jgang_claim', 'dingque', 'swap3', 'swap_done'];
  function handleRelay(m) {
    const d = m.data || {};
    const from = m.from && m.from.id;
    if (!d.kind || !from) return;
    const hostId = roomMembers[0] && roomMembers[0].id;
    if (d.kind === 'config') { if (from === hostId) apply(d); return; }
    if (d.kind === 'config_req') {
      // 断线重连/新入座向房主索取当前配置，房主私发回复（含锁定状态）。
      if (isHost() && from !== meId) {
        bus.raw({ type: 'relay', to: from, data: { kind: 'config', fromSeat: 0, sync: true, locked: S.configLocked, config: normalizeConfig(S.config) } });
      }
      return;
    }
    if (d.kind === 'draw_req') {
      if (dealerWall && inGame() && S.phase === 'drawing' && seatOf(from) === S.turn) dealerDraw(S.turn);
      return;
    }
    if (d.kind === 'hand') { if (from === hostId) apply(d); return; }
    if (d.kind === 'tile') { if (S.seats.length && from === S.seats[0]) apply(d); return; }
    if (d.kind === 'start') { if (from === hostId) apply(d); return; }
    if (d.kind === 'drew' || d.kind === 'draw_game') { if (S.seats.length && from === S.seats[0]) apply(d); return; }
    if (d.kind === 'reject') { if (S.seats.length && from === S.seats[0]) apply(d); return; }
    if (ACTION_KINDS.includes(d.kind) && dealerHands && seatOf(from) === d.seat) { hostProcess(d, d.seat); return; }
    if (CONFIRMED_KINDS.includes(d.kind) && S.seats.length && from === S.seats[0]) apply(d);
  }

  canvas.addEventListener('mousemove', (ev) => {
    const rect = canvas.getBoundingClientRect();
    const x = (ev.clientX - rect.left) * (canvas.width / rect.width);
    const y = (ev.clientY - rect.top) * (canvas.height / rect.height);
    let idx = -1;
    if (y >= HAND.y - 12 && y <= HAND.y + HAND.h) {
      for (let i = S.hand.length - 1; i >= 0; i--) {
        const left = handXAt(i, S.hand.length);
        if (x >= left && x <= left + HAND.w) { idx = i; break; }
      }
    }
    if (idx !== hoverIdx) { hoverIdx = idx; render(); }
  });
  function handIdxAt(ev) {
    const rect = canvas.getBoundingClientRect();
    const x = (ev.clientX - rect.left) * (canvas.width / rect.width);
    const y = (ev.clientY - rect.top) * (canvas.height / rect.height);
    if (y < HAND.y - 24 || y > HAND.y + HAND.h) return -1;
    const n = S.hand.length;
    for (let i = n - 1; i >= 0; i--) {
      const left = handXAt(i, n);
      if (x >= left && x <= left + HAND.w) return i;
    }
    return -1;
  }
  function canDiscardNow() {
    return !locked() && S.phase === 'discarding' && S.turn === mine() && !S.claim;
  }
  // MJ-02: 画布只走 pointer 一条输入路径（不再叠加 click/dblclick，避免同一次点按被处理两次）；
  // 点选上抬、再点同一张打出、上拖打出都在 pointerup 里判定，最终汇入 discardAt 守卫。
  canvas.addEventListener('pointerdown', (ev) => {
    if (S.phase === 'huan3' && S.swap && mine() >= 0 && !S.swap.done[mine()] && !locked()) {
      const idx = handIdxAt(ev);
      if (idx >= 0) {
        if (swapSel.includes(idx)) swapSel = swapSel.filter((i) => i !== idx);
        else if (swapSel.length < 3 && (swapSel.length === 0 || S.hand[idx].s === S.hand[swapSel[0]].s)) swapSel.push(idx);
        else if (swapSel.length > 0 && S.hand[idx].s !== S.hand[swapSel[0]].s) swapSel = [idx]; // 换门重选
        render();
      }
      return;
    }
    if (!canDiscardNow()) return;
    const idx = handIdxAt(ev);
    dragStart = { idx, y: ev.clientY };
  });
  canvas.addEventListener('pointerup', (ev) => {
    if (!dragStart) return;
    const d = dragStart; dragStart = null;
    if (!canDiscardNow()) return;
    if (d.idx >= 0 && d.y - ev.clientY > 42) { selectedIdx = -1; discardAt(d.idx); return; }
    const idx = handIdxAt(ev);
    if (idx < 0) { selectedIdx = -1; render(); return; }
    if (idx === selectedIdx) { selectedIdx = -1; discardAt(idx); return; }
    selectedIdx = idx;
    render();
  });
  canvas.addEventListener('pointercancel', () => { dragStart = null; });
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('keydown', (ev) => {
      if (!canDiscardNow()) return;
      if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
        const n = S.hand.length;
        selectedIdx = selectedIdx < 0 ? 0 : (selectedIdx + (ev.key === 'ArrowRight' ? 1 : n - 1)) % n;
        render();
      } else if ((ev.key === 'Enter' || ev.key === ' ') && selectedIdx >= 0) {
        const idx = selectedIdx; selectedIdx = -1; discardAt(idx);
      }
    });
  }
  // 动画/倒计时刷新：requestAnimationFrame 60fps，仅牌局进行中重绘
  //（横幅、脉冲、倒计时、思考秒数）；无 rAF 的环境（单测桩）不启动循环。
  if (typeof requestAnimationFrame !== 'undefined') {
    const frameLoop = () => {
      if (inGame() || actionBanner || flyTiles.length) render();
      requestAnimationFrame(frameLoop);
    };
    requestAnimationFrame(frameLoop);
  }

  if (typeof addEventListener !== 'undefined') {
    addEventListener('resize', () => { HAND = handLayout(isMobileLayout()); render(); });
  }
  $('start').addEventListener('click', startGame);

  function requestConfig() {
    const hostId = roomMembers[0] && roomMembers[0].id;
    if (hostId && hostId !== meId) bus.raw({ type: 'relay', to: hostId, data: { kind: 'config_req' } });
  }
  bus.on('room_joined', (m) => {
    meId = m.you;
    applyRoomOptions(m.room);
    roomMembers = (m.room && m.room.members) || [];
    onMembersChanged();
    requestConfig();
  });
  bus.on('room_updated', (m) => {
    applyRoomOptions(m.room);
    roomMembers = (m.room && m.room.members) || [];
    onMembersChanged();
  });
  bus.on('relay', handleRelay);
  bus.on('error', (m) => { setMsg(m.message); render(); });
  let wasConnected = false;
  function connBanner(show, text) {
    const el = $('conn-banner');
    if (!el) return;
    el.hidden = !show;
    if (text) el.textContent = text;
  }
  bus.on('open', () => {
    $('status').textContent = '已连接';
    if (wasConnected) { requestConfig(); connBanner(true, '已重连，正在同步开房选项。若牌局状态对不上，请房主重新开局（当前协议无状态快照恢复）。'); setTimeout(() => connBanner(false), 5000); }
    wasConnected = true;
  });
  bus.on('close', () => { $('status').textContent = '重连中'; connBanner(true, '连接断开，正在重连…牌局可能中断，请勿刷新。'); });
  bus.connect().catch(() => { $('status').textContent = '离线'; });
  if (Tiles.setOnLoad) Tiles.setOnLoad(render);
  render();

  // Node 单测导出（浏览器无 module，不受影响）：tests/test_mahjong.js 以 vm + DOM 桩加载。
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      isWinTiles, waitsFor, scoreWin, claimDecisionOk, optsFor, hostValidate, hostProcess, handle, finishRound, fresh,
      seatRelative, settlementRows, animPos, dangerLevel, tenpaiDiscards, applyStats, CLAIM_MS, handLayout, makeInputGuard,
      normalizeConfig, canChangeConfig, changeConfig, buildWall, hasMissingSuit, canHuTiles,
      gangDeltas, applyGangScore, recordBloodHu, finishBloodRound, nextActiveSeat, pickMissingSuit, handleRelay,
      swapDirForDice, pickSwapTiles, SWAP_MS, doSwapExchange, onSwapTimeout, discardSlot, applyRoomOptions,
      getState: () => S, setState: (s) => { S = s; },
      getDealerHands: () => dealerHands, setDealerHands: (h) => { dealerHands = h; },
      getDealerSwap: () => dealerSwap, setDealerSwap: (x) => { dealerSwap = x; },
      setMe: (id, members) => { meId = id; roomMembers = members || []; },
    };
  }
})();
