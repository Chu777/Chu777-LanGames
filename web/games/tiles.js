/* 麻将牌面 DOM 渲染。tile 结构为 {id, s, v}，s 取 man/pin/sou/wind/dragon。 */
(function (global) {
  'use strict';
  const NUM = '一二三四五六七八九';
  const WIND = ['東', '南', '西', '北'];
  const DRAGON = ['中', '發', '白'];
  const SUFFIX = { man: '萬', pin: '筒', sou: '索' };

  function label(t) {
    if (t.s === 'wind') return WIND[t.v - 1];
    if (t.s === 'dragon') return DRAGON[t.v - 1];
    return NUM[t.v - 1] + SUFFIX[t.s];
  }

  function el(t, extra) {
    const d = document.createElement('div');
    d.className = 'tile t-' + t.s + (t.s === 'dragon' ? ' d' + t.v : '') + (extra ? ' ' + extra : '');
    d.textContent = label(t);
    return d;
  }

  function back(extra) {
    const d = document.createElement('div');
    d.className = 'tile back' + (extra ? ' ' + extra : '');
    return d;
  }

  global.Tiles = { label, el, back };
})(window);
