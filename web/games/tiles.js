/* Procedural mahjong tile renderer (Canvas vector, no images). */
(function (global) {
  'use strict';
  const GLYPH = { man: '萬', pin: '●', sou: '|', wind: '風', dragon: '中' };
  const WIND = ['東', '南', '西', '北'];

  function draw(ctx, tile, x, y, w, h) {
    ctx.fillStyle = '#f4f4f5';
    ctx.strokeStyle = '#52525b'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, 4) : ctx.rect(x, y, w, h);
    ctx.fill(); ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (tile.s === 'wind') {
      ctx.fillStyle = '#18181b'; ctx.font = Math.round(h * 0.5) + 'px serif';
      ctx.fillText(WIND[tile.v - 1], x + w / 2, y + h / 2);
    } else if (tile.s === 'dragon') {
      ctx.fillStyle = tile.v === 1 ? '#dc2626' : tile.v === 2 ? '#10b981' : '#71717a';
      ctx.font = Math.round(h * 0.5) + 'px serif';
      ctx.fillText(tile.v === 1 ? '中' : tile.v === 2 ? '發' : '白', x + w / 2, y + h / 2);
    } else {
      ctx.fillStyle = tile.s === 'man' ? '#dc2626' : tile.s === 'pin' ? '#2563eb' : '#059669';
      ctx.font = 'bold ' + Math.round(h * 0.42) + 'px serif';
      const label = tile.s === 'man' ? tile.v + GLYPH.man : tile.s === 'pin' ? String(tile.v) : String(tile.v);
      ctx.fillText(label, x + w / 2, y + h / 2);
    }
  }

  global.Tiles = { draw };
})(window);
