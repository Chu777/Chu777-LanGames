/* 扑克牌工具：牌组、洗牌、DOM 牌面与牌背（斗地主、掼蛋、升级共用）。 */
(function (global) {
  'use strict';
  const SUITS = { S: '♠', H: '♥', D: '♦', C: '♣', X: '' };
  const RANKS = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];

  function fullDeck(jokers, copies) {
    const deck = [];
    for (let c = 0; c < (copies || 1); c++) {
      Object.keys(SUITS).filter((s) => s !== 'X').forEach((s) => RANKS.forEach((r) => deck.push({ suit: s, rank: r })));
    }
    (jokers || []).forEach((j) => deck.push({ suit: 'X', rank: j }));
    return deck;
  }

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  // DOM 牌面。card 需要 label（牌面文字）、suit（花色键）、red（是否红色）字段。
  function el(card, extra) {
    const d = document.createElement('div');
    d.className = 'card' + (card.red ? ' red' : '') + (extra ? ' ' + extra : '');
    const corner = document.createElement('span');
    corner.className = 'corner';
    corner.textContent = card.label || String(card.rank);
    const mark = document.createElement('span');
    mark.className = 'mark';
    mark.textContent = SUITS[card.suit] || '';
    d.append(corner, mark);
    return d;
  }

  // 牌背：只显示花纹，不泄露牌面。
  function back(extra) {
    const d = document.createElement('div');
    d.className = 'card back' + (extra ? ' ' + extra : '');
    return d;
  }

  // Canvas 绘制（掼蛋、升级的旧版起始页面使用）。
  function draw(ctx, card, x, y, w, h) {
    const red = card.suit === 'H' || card.suit === 'D' || card.rank === 'J1';
    ctx.fillStyle = '#f5f5f4';
    ctx.strokeStyle = '#3f3f46'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, 6) : ctx.rect(x, y, w, h);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = red ? '#dc2626' : '#18181b';
    ctx.font = Math.round(h * 0.22) + 'px Inter, sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    const label = card.suit === 'X' ? (card.rank === 'J1' ? '大王' : '小王') : card.rank;
    ctx.fillText(label, x + 4, y + 4);
    if (card.suit !== 'X') {
      ctx.font = Math.round(h * 0.38) + 'px serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(SUITS[card.suit], x + w / 2, y + h / 2);
    }
  }

  global.Cards = { SUITS, RANKS, fullDeck, shuffle, el, back, draw };
})(window);
