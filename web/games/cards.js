/* Procedural playing-card renderer (Canvas vector, no images). Shared by doudizhu, guandan, tractor. */
(function (global) {
  'use strict';
  const SUITS = { S: '♠', H: '♥', D: '♦', C: '♣' };
  const RANKS = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];

  function fullDeck(jokers, copies) {
    const deck = [];
    for (let c = 0; c < (copies || 1); c++) {
      Object.keys(SUITS).forEach((s) => RANKS.forEach((r) => deck.push({ suit: s, rank: r })));
    }
    (jokers || []).forEach((j) => deck.push({ suit: 'X', rank: j }));
    return deck;
  }

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  function draw(ctx, card, x, y, w, h) {
    const red = card.suit === 'H' || card.suit === 'D' || card.rank === 'J1';
    ctx.fillStyle = '#e4e4e7';
    ctx.strokeStyle = '#3f3f46'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, 6) : ctx.rect(x, y, w, h);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = red ? '#dc2626' : '#18181b';
    ctx.font = Math.round(h * 0.22) + 'px Inter, sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    const label = card.suit === 'X' ? (card.rank === 'J1' ? 'JOKER' : 'joker') : card.rank;
    ctx.fillText(label, x + 4, y + 4);
    if (card.suit !== 'X') {
      ctx.font = Math.round(h * 0.38) + 'px serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(SUITS[card.suit], x + w / 2, y + h / 2);
    }
  }

  global.Cards = { SUITS, RANKS, fullDeck, shuffle, draw };
})(window);
