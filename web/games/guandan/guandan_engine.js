/* 掼蛋核心规则引擎（纯逻辑，与 DOM 解耦）；GuandanEngine.boot() 启动本地演示界面。 */
(function (root) {
  'use strict';
  var SUITS = ['S', 'H', 'C', 'D'];
  var SUIT_SYM = { S: '♠', H: '♥', C: '♣', D: '♦' };
  var SMALL = 16, BIG = 17;
  var TURN_MS = 60000, RET_MS = 60000;
  var RN = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };

  function makeDeck() {
    var deck = [], id = 0;
    for (var d = 0; d < 2; d++) {
      for (var s = 0; s < 4; s++)
        for (var r = 2; r <= 14; r++) deck.push({ id: id++, suit: SUITS[s], rank: r });
      deck.push({ id: id++, suit: 'J', rank: SMALL });
      deck.push({ id: id++, suit: 'J', rank: BIG });
    }
    return deck;
  }
  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function isJoker(c) { return c.rank >= SMALL; }
  function isWild(c, level) { return c.suit === 'H' && c.rank === level; }
  function val(rank, level) { return rank === level ? 15 : rank; }
  function teamOf(seat) { return seat % 2; }
  function rankName(r) { return RN[r] || String(r); }
  function label(c) {
    if (c.rank === BIG) return '大王';
    if (c.rank === SMALL) return '小王';
    return SUIT_SYM[c.suit] + rankName(c.rank);
  }
  function remove(arr, id) {
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr.splice(i, 1)[0];
    return null;
  }
  function find(arr, id) { for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i]; return null; }
  function largest(hand, level) {
    var best = null;
    hand.forEach(function (c) { if (!best || val(c.rank, level) > val(best.rank, level)) best = c; });
    return best;
  }
  function lowest(hand, level) {
    var best = null;
    hand.forEach(function (c) { if (!best || val(c.rank, level) < val(best.rank, level)) best = c; });
    return best;
  }
  function eligibleReturn(c, level) { return !isJoker(c) && c.rank >= 2 && c.rank <= 10 && c.rank !== level; }
  /* 还贡选择：优先最小的合格牌（2-10 非级牌）；手里没有合格牌时还最小的一张，
     避免无牌可还卡死。 */
  function returnChoice(hand, level) {
    var pool = hand.filter(function (c) { return eligibleReturn(c, level); });
    return pool.length ? lowest(pool, level) : lowest(hand, level);
  }
  function canReturn(hand, card, level) {
    if (eligibleReturn(card, level)) return true;
    var hasEligible = hand.some(function (c) { return eligibleReturn(c, level); });
    return !hasEligible && val(card.rank, level) === val(lowest(hand, level).rank, level);
  }
  /* 进贡牌：最大的一张，但逢人配（红桃级牌）不可进贡。 */
  function tributeCard(hand, level) {
    var pool = hand.filter(function (c) { return !isWild(c, level); });
    return largest(pool.length ? pool : hand, level);
  }
  function pm(pairs) { var o = {}; pairs.forEach(function (p) { o[p[0]] = (o[p[0]] || 0) + p[1]; }); return o; }

  /* Wildcards (红桃级牌) stand in for any non-joker rank; the strongest valid
     interpretation is returned. */
  function analyze(cards, level) {
    var n = cards.length;
    if (!n) return null;
    var counts = {}, wild = 0;
    cards.forEach(function (c) {
      if (isWild(c, level)) wild++;
      else counts[c.rank] = (counts[c.rank] || 0) + 1;
    });
    var others = cards.filter(function (c) { return !isWild(c, level); });
    var ranks = Object.keys(counts).map(Number);
    function fits(p) {
      var need = 0, r, i;
      for (i = 0; i < ranks.length; i++) {
        r = ranks[i];
        if (!p[r] || counts[r] > p[r]) return false;
      }
      for (var k in p) need += p[k] - (counts[k] || 0);
      return need === wild;
    }
    function ok(x) { return wild === 0 || x <= 14; }
    if (n === 1) return { type: 'single', key: wild ? 15 : val(others[0].rank, level), size: 1 };
    if (n === 4 && wild === 0 && counts[SMALL] === 2 && counts[BIG] === 2) return { type: 'kingBomb', key: 99, size: 4 };
    var sameSuit = others.length > 0 && others.every(function (c) { return c.suit === others[0].suit; });
    var hasJoker = counts[SMALL] !== undefined || counts[BIG] !== undefined;
    var found = [];
    function add(type, key) { found.push({ type: type, key: key, size: n }); }
    var r, s, k;
    if (n === 2) {
      [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 17].forEach(function (x) {
        if (ok(x) && fits(pm([[x, 2]]))) add('pair', val(x, level));
      });
    } else if (n === 3) {
      for (r = 2; r <= 14; r++) if (fits(pm([[r, 3]]))) add('triple', val(r, level));
    } else if (n === 4) {
      for (r = 2; r <= 14; r++) if (fits(pm([[r, 4]]))) add('bomb', val(r, level));
    } else if (n === 5) {
      for (r = 2; r <= 10; r++) {
        var st = [];
        for (k = 0; k < 5; k++) st.push([r + k, 1]);
        if (fits(pm(st))) {
          add('straight', r);
          if (sameSuit && !hasJoker) add('straightFlush', r);
        }
      }
      if (fits(pm([[14, 1], [2, 1], [3, 1], [4, 1], [5, 1]]))) {
        add('straight', 1);
        if (sameSuit && !hasJoker) add('straightFlush', 1);
      }
      for (r = 2; r <= 14; r++) for (s = 2; s <= 14; s++) {
        if (s !== r && fits(pm([[r, 3], [s, 2]]))) add('full', val(r, level));
      }
      for (r = 2; r <= 14; r++) if (fits(pm([[r, 5]]))) add('bomb', val(r, level));
    } else if (n === 6) {
      for (r = 2; r <= 12; r++) if (fits(pm([[r, 2], [r + 1, 2], [r + 2, 2]]))) add('tube', r);
      if (fits(pm([[14, 2], [2, 2], [3, 2]]))) add('tube', 1); // AA2233，A 作最小
      for (r = 2; r <= 13; r++) if (fits(pm([[r, 3], [r + 1, 3]]))) add('steel', r);
      if (fits(pm([[14, 3], [2, 3]]))) add('steel', 1); // AAA222，A 作最小
      for (r = 2; r <= 14; r++) if (fits(pm([[r, 6]]))) add('bomb', val(r, level));
    } else if (n === 7 || n === 8) {
      for (r = 2; r <= 14; r++) if (fits(pm([[r, n]]))) add('bomb', val(r, level));
    }
    var prio = { kingBomb: 4, straightFlush: 3, bomb: 2 };
    var best = null;
    found.forEach(function (c) {
      if (!best) { best = c; return; }
      var pc = prio[c.type] || 0, pb = prio[best.type] || 0;
      if (pc > pb || (pc === pb && c.key > best.key)) best = c;
    });
    return best;
  }

  /* 炸弹层级：普通炸弹按张数（4<5<6<7<8），同花顺相当于 5 张炸弹——
     大于普通 5 张炸弹、小于 6 张及以上炸弹；同层级再比点数（同花顺比最大顺子）。
     王炸最大。 */
  function bombTier(c) { return c.type === 'straightFlush' ? 5 : (c.type === 'bomb' ? c.size : 0); }
  function beats(a, b) {
    if (!b) return true;
    if (a.type === 'kingBomb') return b.type !== 'kingBomb';
    if (b.type === 'kingBomb') return false;
    var ta = bombTier(a), tb = bombTier(b);
    if (ta || tb) {
      if (!tb) return true;
      if (!ta) return false;
      if (ta !== tb) return ta > tb;
      if (a.type !== b.type) return a.type === 'straightFlush'; // 同花顺 > 普通 5 张炸弹
      return a.key > b.key;
    }
    return a.type === b.type && a.size === b.size && a.key > b.key;
  }

  function newGame() {
    return {
      levels: [2, 2], banker: 0, round: 0, level: 2, phase: 'idle',
      hands: [[], [], [], []], finish: [], lastFinish: null,
      table: null, passes: 0, turn: 0, leader: 0, deadline: 0,
      pending: [], tributeMode: 'none', tributePairs: [],
      settlement: null, matchWinner: null, log: []
    };
  }
  function now(t) { return t == null ? Date.now() : t; }
  function err(msg) { return { ok: false, error: msg }; }
  function setDeadline(g, t) { g.deadline = t + (g.phase === 'return' ? RET_MS : TURN_MS); }

  function tributePlan(f) {
    // 双下：末游向头游进贡、三游向二游进贡
    if (teamOf(f[0]) === teamOf(f[1])) return { mode: 'double', pairs: [{ from: f[3], to: f[0] }, { from: f[2], to: f[1] }] };
    if (teamOf(f[3]) !== teamOf(f[0])) return { mode: 'single', pairs: [{ from: f[3], to: f[0] }] };
    return { mode: 'none', pairs: [] };
  }

  function startRound(g, t) {
    t = now(t);
    if (g.matchWinner !== null) return err('match is over');
    g.round++;
    g.level = g.levels[g.banker];
    var deck = shuffle(makeDeck());
    g.hands = [[], [], [], []];
    deck.forEach(function (c, i) { g.hands[i % 4].push(c); });
    g.finish = []; g.table = null; g.passes = 0; g.settlement = null; g.pending = []; g.tributePairs = [];
    var plan = g.lastFinish ? tributePlan(g.lastFinish) : { mode: 'none', pairs: [] };
    var anti = plan.mode !== 'none' && plan.pairs.some(function (p) {
      return g.hands[p.from].filter(function (c) { return c.rank === BIG; }).length >= 2;
    });
    if (anti) { plan.mode = 'anti'; plan.pairs = []; }
    else if (plan.mode !== 'none') {
      plan.pairs.forEach(function (p) {
        var card = tributeCard(g.hands[p.from], g.level);
        remove(g.hands[p.from], card.id);
        g.hands[p.to].push(card);
        p.card = card;
        g.pending.push({ from: p.to, to: p.from });
      });
    }
    g.tributeMode = plan.mode;
    g.tributePairs = plan.pairs;
    g.leader = g.lastFinish ? g.lastFinish[0] : 0;
    g.turn = g.leader;
    g.phase = g.pending.length ? 'return' : 'play';
    g.log.push('第' + g.round + '局开始，打' + rankName(g.level) + '，进贡: ' + g.tributeMode);
    setDeadline(g, t);
    return { ok: true };
  }

  function returnCard(g, seat, cardId, t) {
    t = now(t);
    if (g.phase !== 'return') return err('not in tribute return phase');
    var idx = -1, i;
    for (i = 0; i < g.pending.length; i++) if (g.pending[i].from === seat) idx = i;
    if (idx < 0) return err('no tribute return required from this seat');
    var card = find(g.hands[seat], cardId);
    if (!card) return err('card not in hand');
    if (!canReturn(g.hands[seat], card, g.level)) return err('还贡须为 2-10 的非级牌；无合格牌时只能还最小牌');
    var p = g.pending[idx];
    remove(g.hands[seat], cardId);
    g.hands[p.to].push(card);
    g.pending.splice(idx, 1);
    g.log.push('还贡：' + label(card));
    if (!g.pending.length) { g.phase = 'play'; g.turn = g.leader; }
    setDeadline(g, t);
    return { ok: true };
  }

  function nextActive(g, seat) {
    for (var k = 1; k <= 4; k++) {
      var s = (seat + k) % 4;
      if (g.finish.indexOf(s) < 0) return s;
    }
    return seat;
  }

  function roundDone(g) {
    return g.finish.length >= 3 || (g.finish.length === 2 && teamOf(g.finish[0]) === teamOf(g.finish[1]));
  }

  function completeRound(g) {
    var f = g.finish.slice();
    [0, 1, 2, 3].forEach(function (s) { if (f.indexOf(s) < 0) f.push(s); });
    g.finish = f;
    g.lastFinish = f.slice();
    var w = teamOf(f[0]);
    var up = teamOf(f[1]) === w ? 3 : (teamOf(f[2]) === w ? 2 : 1);
    g.levels[w] += up;
    g.settlement = { order: f.slice(), winnerTeam: w, upgrade: up, levels: g.levels.slice() };
    g.table = null; g.turn = -1; g.deadline = 0;
    if (g.levels[w] > 14) { g.matchWinner = w; g.phase = 'gameover'; }
    else { g.banker = w; g.phase = 'settled'; }
    g.log.push('本局结束：' + f.join('>') + '，' + (w === 0 ? '南北' : '东西') + '升' + up + '级');
  }

  function play(g, seat, ids, t) {
    t = now(t);
    if (g.phase !== 'play') return err('not in play phase');
    if (seat !== g.turn) return err('not your turn');
    if (!ids || !ids.length) return err('no cards selected');
    var hand = g.hands[seat], cards = [], i;
    for (i = 0; i < ids.length; i++) {
      var c = find(hand, ids[i]);
      if (!c || cards.indexOf(c) >= 0) return err('invalid card selection');
      cards.push(c);
    }
    var combo = analyze(cards, g.level);
    if (!combo) return err('invalid combination');
    if (g.table && !beats(combo, g.table.combo)) return err('does not beat the current play');
    ids.forEach(function (id) { remove(hand, id); });
    g.table = { seat: seat, combo: combo, labels: cards.map(label) };
    g.passes = 0;
    g.log.push('P' + seat + ' 出 ' + combo.type + ' ' + cards.map(label).join(' '));
    if (!hand.length) g.finish.push(seat);
    if (roundDone(g)) { completeRound(g); return { ok: true, round: 'ended' }; }
    g.turn = nextActive(g, seat);
    setDeadline(g, t);
    return { ok: true };
  }

  function pass(g, seat, t) {
    t = now(t);
    if (g.phase !== 'play') return err('not in play phase');
    if (seat !== g.turn) return err('not your turn');
    if (!g.table) return err('you must play when leading');
    g.passes++;
    g.log.push('P' + seat + ' 不出');
    var active = [0, 1, 2, 3].filter(function (s) { return g.finish.indexOf(s) < 0; });
    var others = active.filter(function (s) { return s !== g.table.seat; });
    if (g.passes >= others.length) {
      var w = g.table.seat;
      g.table = null; g.passes = 0;
      // 接风：出完牌者最后一手无人压过时，由其对家领出（对家也已出完则顺延下家）
      var partner = (w + 2) % 4;
      g.turn = g.finish.indexOf(w) < 0 ? w
        : (g.finish.indexOf(partner) < 0 ? partner : nextActive(g, w));
    } else {
      g.turn = nextActive(g, seat);
    }
    setDeadline(g, t);
    return { ok: true };
  }

  function nextRound(g, t) {
    if (g.phase !== 'settled') return err('round is not settled');
    return startRound(g, t);
  }

  function tick(g, t) {
    t = now(t);
    if (g.phase === 'return') {
      if (t < g.deadline) return;
      g.pending.slice().forEach(function (p) {
        var c = returnChoice(g.hands[p.from], g.level);
        if (c) returnCard(g, p.from, c.id, t);
      });
      return;
    }
    if (g.phase !== 'play' || t < g.deadline) return;
    var seat = g.turn;
    if (!g.table) play(g, seat, [lowest(g.hands[seat], g.level).id], t);
    else pass(g, seat, t);
  }

  function botAct(g, seat) {
    if (g.phase === 'return') {
      var p = g.pending.filter(function (x) { return x.from === seat; })[0];
      if (p) { var c = returnChoice(g.hands[seat], g.level); if (c) returnCard(g, seat, c.id); }
      return;
    }
    if (g.phase !== 'play' || g.turn !== seat) return;
    var hand = g.hands[seat];
    if (!g.table) return play(g, seat, [lowest(hand, g.level).id]);
    var tc = g.table.combo, best = null, bestIds = null;
    if (tc.type === 'single') {
      hand.forEach(function (c) {
        var a = analyze([c], g.level);
        if (a && beats(a, tc) && (!best || a.key < best.key)) { best = a; bestIds = [c.id]; }
      });
    }
    if (best) return play(g, seat, bestIds);
    return pass(g, seat);
  }

  function boot() {
    var app = document.getElementById('app');
    var statusEl = document.getElementById('status');
    if (!app) return;
    app.innerHTML = "<div id='gd-info'></div><div id='gd-table'></div><div id='gd-timer'></div>" +
      "<div id='gd-hand'></div><div id='gd-btns'></div><div id='gd-msg'></div>";
    var ME = 0, NAMES = ['你(南)', '下家(东)', '对家(北)', '上家(西)'];
    var g = newGame(), sel = {}, msg = '', lastBot = 0;
    startRound(g);

    function cardHtml(c) {
      var cls = 'gd-card';
      if (c.suit === 'H' || c.suit === 'D') cls += ' red';
      if (isWild(c, g.level)) cls += ' wild';
      if (sel[c.id]) cls += ' selected';
      return "<span class='" + cls + "' data-id='" + c.id + "'>" + label(c) + '</span>';
    }
    function render() {
      var pendingMe = g.phase === 'return' && g.pending.some(function (p) { return p.from === ME; });
      statusEl.textContent = '掼蛋｜' + ({ play: '出牌中', return: '还贡中', settled: '本局结束', gameover: '比赛结束', idle: '' }[g.phase] || '');
      document.getElementById('gd-info').textContent =
        '第' + g.round + '局　打' + rankName(g.level) + '　庄家：' + (g.banker === 0 ? '南北队' : '东西队') +
        '　等级 南北 ' + rankName(Math.min(g.levels[0], 14)) + ' / 东西 ' + rankName(Math.min(g.levels[1], 14)) +
        '　进贡：' + g.tributeMode;
      document.getElementById('gd-table').textContent = g.table
        ? (NAMES[g.table.seat] + ' 出 ' + g.table.combo.type + '：' + g.table.labels.join(' '))
        : (g.phase === 'play' ? '自由出牌' : '');
      var rem = Math.max(0, Math.ceil((g.deadline - Date.now()) / 1000));
      document.getElementById('gd-timer').textContent = (g.phase === 'play' || g.phase === 'return')
        ? '剩余 ' + rem + ' 秒（超时自动' + (g.phase === 'return' ? '还贡' : (g.table ? '不出' : '出最小单张')) + '）' : '';
      var handHtml = '<div>' + NAMES[ME] + '（' + g.hands[ME].length + '张）：</div>' +
        g.hands[ME].slice().sort(function (a, b) { return val(b.rank, g.level) - val(a.rank, g.level); }).map(cardHtml).join('');
      handHtml += '<div>' + [1, 2, 3].map(function (s) { return NAMES[s] + ' ' + g.hands[s].length + '张'; }).join('　') + '</div>';
      if (g.phase === 'return') handHtml += '<div>' + (pendingMe
        ? (g.hands[ME].some(function (c) { return eligibleReturn(c, g.level); })
          ? '请点选一张 2-10 的非级牌还贡' : '无 10 以下非级牌，请点选最小的一张还贡')
        : '等待其他玩家还贡') + '</div>';
      document.getElementById('gd-hand').innerHTML = handHtml;
      var btns = '';
      if (g.phase === 'play' && g.turn === ME) {
        btns += "<button data-act='play'>出牌</button>";
        if (g.table) btns += "<button data-act='pass'>不出</button>";
      }
      if (g.phase === 'settled') {
        var st = g.settlement;
        msg = '排名：' + st.order.map(function (s) { return NAMES[s]; }).join(' > ') + '，' + (st.winnerTeam === 0 ? '南北' : '东西') + '升' + st.upgrade + '级';
        btns += "<button data-act='next'>下一局</button>";
      }
      if (g.phase === 'gameover') {
        msg = (g.matchWinner === 0 ? '南北' : '东西') + '队获胜！';
        btns += "<button data-act='restart'>重新开始</button>";
      }
      document.getElementById('gd-btns').innerHTML = btns;
      document.getElementById('gd-msg').textContent = msg;
    }

    app.addEventListener('click', function (e) {
      var el = e.target.closest ? e.target.closest('[data-id],[data-act]') : null;
      if (!el) return;
      var res = null;
      if (el.getAttribute('data-id') !== null) {
        var id = +el.getAttribute('data-id');
        if (g.phase === 'return' && g.pending.some(function (p) { return p.from === ME; })) res = returnCard(g, ME, id);
        else sel[id] = !sel[id];
      } else {
        var act = el.getAttribute('data-act');
        if (act === 'play') {
          var ids = Object.keys(sel).filter(function (k) { return sel[k]; }).map(Number);
          res = play(g, ME, ids);
          if (res.ok) sel = {};
        } else if (act === 'pass') res = pass(g, ME);
        else if (act === 'next') res = nextRound(g);
        else if (act === 'restart') { g = newGame(); sel = {}; msg = ''; startRound(g); }
      }
      if (res && !res.ok) msg = res.error; else if (res && res.ok) msg = '';
      render();
    });

    setInterval(function () {
      tick(g);
      if (Date.now() - lastBot > 900) {
        var seat = -1;
        if (g.phase === 'play' && g.turn !== ME) seat = g.turn;
        if (g.phase === 'return') {
          var pb = g.pending.filter(function (p) { return p.from !== ME; })[0];
          if (pb) seat = pb.from;
        }
        if (seat >= 0) { botAct(g, seat); lastBot = Date.now(); }
      }
      render();
    }, 300);
  }

  root.GuandanEngine = {
    SUITS: SUITS, makeDeck: makeDeck, analyze: analyze, beats: beats, tributePlan: tributePlan,
    newGame: newGame, startRound: startRound, play: play, pass: pass, returnCard: returnCard,
    nextRound: nextRound, tick: tick, label: label, boot: boot,
    val: val, isWild: isWild, eligibleReturn: eligibleReturn,
    tributeCard: tributeCard, returnChoice: returnChoice, canReturn: canReturn
  };
})(typeof window !== 'undefined' ? window : globalThis);
