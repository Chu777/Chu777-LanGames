/* 麻将牌面：开源 SVG 白色款（FluffyStuff/riichi-mahjong-tiles Regular，CC0 公有领域，见 mahjong/tiles/LICENSE.md），DOM 渲染（el/back）与 Canvas 绘制（draw，SVG 未加载完时回退代码绘制）。tile 结构为 {s, v}，s 取 man/pin/sou/wind/dragon。 */
(function (global) {
  'use strict';
  const NUM = '一二三四五六七八九';
  const WIND = ['東', '南', '西', '北'];
  const DRAGON = ['中', '發', '白'];
  const DRAGON_COLOR = ['#b91c1c', '#15803d', '#1d4ed8'];
  const SUFFIX = { man: '萬', pin: '筒', sou: '索' };
  const SUIT_COLOR = { man: '#b91c1c', pin: '#1d4ed8', sou: '#15803d', wind: '#1c1917' };
  const SERIF = '"Noto Serif SC", STSong, SimSun, serif';

  function label(t) {
    if (t.s === 'wind') return WIND[t.v - 1];
    if (t.s === 'dragon') return DRAGON[t.v - 1];
    return NUM[t.v - 1] + SUFFIX[t.s];
  }

  // 主字与副字：数牌为“一”加“萬”，字牌只有主字
  function parts(t) {
    if (t.s === 'wind') return { main: WIND[t.v - 1], sub: '' };
    if (t.s === 'dragon') return { main: DRAGON[t.v - 1], sub: '' };
    return { main: NUM[t.v - 1], sub: SUFFIX[t.s] };
  }

  function color(t) {
    if (t.s === 'dragon') return DRAGON_COLOR[t.v - 1];
    return SUIT_COLOR[t.s];
  }

  const SVG_NAME = { man: 'Man', pin: 'Pin', sou: 'Sou' };
  const HONOR_NAME = { wind: ['Ton', 'Nan', 'Shaa', 'Pei'], dragon: ['Chun', 'Hatsu', 'Haku'] };
  function svgFile(t) {
    if (!t) return 'Back.svg';
    return (HONOR_NAME[t.s] ? HONOR_NAME[t.s][t.v - 1] : SVG_NAME[t.s] + t.v) + '.svg';
  }
  const imgCache = {};
  let onLoadCb = null;
  function tileImg(t) {
    const f = svgFile(t);
    if (!imgCache[f]) {
      const im = new Image();
      im.onload = () => { if (onLoadCb) onLoadCb(); };
      im.src = 'tiles/' + f;
      imgCache[f] = im;
    }
    return imgCache[f];
  }
  // 预载全部牌面，加载完成后回调重绘。
  if (typeof Image !== 'undefined') {
    ['man', 'pin', 'sou'].forEach((su) => { for (let v = 1; v <= 9; v++) tileImg({ s: su, v }); });
    for (let v = 1; v <= 4; v++) tileImg({ s: 'wind', v });
    for (let v = 1; v <= 3; v++) tileImg({ s: 'dragon', v });
    tileImg(null);
  }

  function el(t, extra) {
    const d = document.createElement('img');
    d.className = 'tile t-' + t.s + (t.s === 'dragon' ? ' d' + t.v : '') + (extra ? ' ' + extra : '');
    d.src = 'tiles/' + svgFile(t);
    d.alt = label(t);
    d.title = label(t);
    // SVG 牌面透明无底色：DOM 牌先垫象牙白圆角底，再贴图
    d.style.background = '#fbf8ef';
    d.style.borderRadius = '4px';
    return d;
  }

  function back(extra) {
    const d = document.createElement('img');
    d.className = 'tile back' + (extra ? ' ' + extra : '');
    d.src = 'tiles/Back.svg';
    d.alt = '牌背';
    d.style.background = '#fbf8ef';
    d.style.borderRadius = '4px';
    return d;
  }

  function rrect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  // Canvas 立体麻将牌：厚底边、投影、象牙色渐变面、高光与清晰的主副字。
  function draw(ctx, t, x, y, w, h) {
    const im = typeof Image !== 'undefined' ? tileImg(t) : null;
    if (im && im.complete && im.naturalWidth > 0) {
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 4;
      ctx.shadowOffsetY = 2;
      // SVG 牌面透明无底色：先画象牙白圆角矩形底，再贴图。
      // 所有 Canvas 画牌（手牌/副露/弃牌河/结算/飞牌/牌背）都经此处，逐处覆盖。
      rrect(ctx, x, y, w, h, Math.max(2, w * 0.14));
      ctx.fillStyle = '#fbf8ef';
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.drawImage(im, x, y, w, h);
      ctx.restore();
      return;
    }
    if (!t) return;
    const r = Math.max(3, w * 0.16);
    const face = h * 0.86;
    ctx.save();
    rrect(ctx, x, y + 2, w, h - 2, r);
    ctx.fillStyle = '#8f887a';
    ctx.fill();
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 2;
    rrect(ctx, x, y, w, face, r);
    ctx.fillStyle = '#fbf8ef';
    ctx.fill();
    ctx.restore();

    const g = ctx.createLinearGradient(x, y, x, y + face);
    g.addColorStop(0, '#fffdf6');
    g.addColorStop(1, '#e7e1cf');
    rrect(ctx, x, y, w, face, r);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = 'rgba(120,113,108,0.7)';
    ctx.lineWidth = 1;
    rrect(ctx, x + 0.5, y + 0.5, w - 1, face - 1, r);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillRect(x + 2, y + 1, w - 4, 1);

    const c = color(t);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (t.s === 'dragon' && t.v === 3) {
      // 白板：空白面加一圈蓝色内框
      rrect(ctx, x + w * 0.2, y + face * 0.18, w * 0.6, face * 0.64, r * 0.5);
      ctx.strokeStyle = c;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      return;
    }
    const p = parts(t);
    ctx.fillStyle = c;
    if (p.sub) {
      ctx.font = 'bold ' + Math.round(h * 0.36) + 'px ' + SERIF;
      ctx.fillText(p.main, x + w / 2, y + face * 0.42);
      ctx.font = Math.round(h * 0.22) + 'px ' + SERIF;
      ctx.fillText(p.sub, x + w / 2, y + face * 0.78);
    } else {
      ctx.font = 'bold ' + Math.round(h * 0.5) + 'px ' + SERIF;
      ctx.fillText(p.main, x + w / 2, y + face * 0.52);
    }
  }

  global.Tiles = { label, el, back, draw, svgFile, setOnLoad: (fn) => { onLoadCb = fn; } };
})(window);
