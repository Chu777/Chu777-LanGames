/* Xiangqi rules engine. Board is 9 columns x 10 rows. Row 0 is Black's back rank (top).
 * Pieces: {t: 'k'|'a'|'e'|'h'|'r'|'c'|'p', s: 'r'|'b'} ; red moves up (toward row 0).
 * Coordinates [x, y] with x in 0..8, y in 0..9.
 */
(function (global) {
  'use strict';
  const W = 9, H = 10;

  function initial() {
    const b = Array.from({ length: H }, () => Array(W).fill(null));
    const back = ['r', 'h', 'e', 'a', 'k', 'a', 'e', 'h', 'r'];
    back.forEach((t, x) => {
      b[0][x] = { t, s: 'b' };
      b[9][x] = { t, s: 'r' };
    });
    [1, 7].forEach((y) => [1, 7].forEach((x) => { b[y][x] = null; }));
    b[2][1] = { t: 'c', s: 'b' }; b[2][7] = { t: 'c', s: 'b' };
    b[7][1] = { t: 'c', s: 'r' }; b[7][7] = { t: 'c', s: 'r' };
    [0, 2, 4, 6, 8].forEach((x) => { b[3][x] = { t: 'p', s: 'b' }; b[6][x] = { t: 'p', s: 'r' }; });
    return b;
  }

  const inBoard = (x, y) => x >= 0 && x < W && y >= 0 && y < H;
  const inPalace = (x, y, s) => x >= 3 && x <= 5 && (s === 'b' ? y <= 2 : y >= 7);
  const onOwnSide = (y, s) => (s === 'b' ? y <= 4 : y >= 5);
  const clone = (b) => b.map((row) => row.slice());

  // Pseudo-legal destinations for the piece at (x, y), ignoring self-check.
  function pseudo(b, x, y) {
    const p = b[y][x];
    if (!p) return [];
    const out = [];
    const add = (nx, ny) => {
      if (!inBoard(nx, ny)) return;
      const q = b[ny][nx];
      if (!q || q.s !== p.s) out.push([nx, ny]);
    };
    const dir = p.s === 'r' ? -1 : 1; // red moves toward row 0
    switch (p.t) {
      case 'k':
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
          if (inPalace(x + dx, y + dy, p.s)) add(x + dx, y + dy);
        });
        break;
      case 'a':
        [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(([dx, dy]) => {
          if (inPalace(x + dx, y + dy, p.s)) add(x + dx, y + dy);
        });
        break;
      case 'e': // elephant: two diagonal steps, eye blocked, cannot cross river
        [[2, 2], [2, -2], [-2, 2], [-2, -2]].forEach(([dx, dy]) => {
          const nx = x + dx, ny = y + dy;
          if (!inBoard(nx, ny) || !onOwnSide(ny, p.s)) return;
          if (b[y + dy / 2][x + dx / 2]) return; // elephant eye
          add(nx, ny);
        });
        break;
      case 'h': // horse: one orthogonal then diagonal, leg blocking
        [[1, 0, 2, 1], [1, 0, 2, -1], [-1, 0, -2, 1], [-1, 0, -2, -1],
         [0, 1, 1, 2], [0, 1, -1, 2], [0, -1, 1, -2], [0, -1, -1, -2]].forEach(([lx, ly, dx, dy]) => {
          if (b[y + ly] && b[y + ly][x + lx]) return; // horse leg
          add(x + dx, y + dy);
        });
        break;
      case 'r':
      case 'c': {
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
          let nx = x + dx, ny = y + dy, screen = false;
          while (inBoard(nx, ny)) {
            const q = b[ny][nx];
            if (p.t === 'r') {
              if (!q) out.push([nx, ny]);
              else { if (q.s !== p.s) out.push([nx, ny]); break; }
            } else { // cannon
              if (!screen) {
                if (!q) out.push([nx, ny]);
                else screen = true;
              } else if (q) {
                if (q.s !== p.s) out.push([nx, ny]);
                break;
              }
            }
            nx += dx; ny += dy;
          }
        });
        break;
      }
      case 'p': // soldier
        add(x, y + dir);
        if (!onOwnSide(y, p.s)) { add(x + 1, y); add(x - 1, y); }
        break;
    }
    return out;
  }

  function findKing(b, s) {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = b[y][x];
      if (p && p.t === 'k' && p.s === s) return [x, y];
    }
    return null;
  }

  // Is square (x, y) attacked by side 'by'? Includes flying-general rule.
  function attacked(b, x, y, by) {
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const p = b[j][i];
      if (!p || p.s !== by) continue;
      if (p.t === 'k') continue; // handled by flying-general check below
      if (pseudo(b, i, j).some(([nx, ny]) => nx === x && ny === y)) return true;
    }
    return false;
  }

  function kingsFace(b) {
    const r = findKing(b, 'r'), k = findKing(b, 'b');
    if (!r || !k || r[0] !== k[0]) return false;
    const [x] = r;
    const lo = Math.min(r[1], k[1]), hi = Math.max(r[1], k[1]);
    for (let y = lo + 1; y < hi; y++) if (b[y][x]) return false;
    return true;
  }

  function inCheck(b, s) {
    const k = findKing(b, s);
    if (!k) return true;
    const enemy = s === 'r' ? 'b' : 'r';
    if (attacked(b, k[0], k[1], enemy)) return true;
    return kingsFace(b);
  }

  function applyMove(b, from, to) {
    const nb = clone(b);
    nb[to[1]][to[0]] = nb[from[1]][from[0]];
    nb[from[1]][from[0]] = null;
    return nb;
  }

  function legalMoves(b, x, y) {
    const p = b[y][x];
    if (!p) return [];
    return pseudo(b, x, y).filter(([nx, ny]) => !inCheck(applyMove(b, [x, y], [nx, ny]), p.s));
  }

  function allLegal(b, s) {
    const moves = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (b[y][x] && b[y][x].s === s) legalMoves(b, x, y).forEach((to) => moves.push({ from: [x, y], to }));
    }
    return moves;
  }

  // Returns null if illegal, else {board, captured, check, mate, winner}.
  function makeMove(state, from, to, side) {
    if (state.turn !== side || state.winner) return null;
    const p = state.board[from[1]][from[0]];
    if (!p || p.s !== side) return null;
    if (!legalMoves(state.board, from[0], from[1]).some(([x, y]) => x === to[0] && y === to[1])) return null;
    const captured = state.board[to[1]][to[0]];
    const board = applyMove(state.board, from, to);
    const next = side === 'r' ? 'b' : 'r';
    const check = inCheck(board, next);
    const moves = allLegal(board, next);
    const mate = check && moves.length === 0;
    const stalemate = !check && moves.length === 0;
    return {
      board, captured, check, mate,
      turn: next,
      winner: mate ? side : (stalemate ? side : null),
      reason: mate ? 'checkmate' : (stalemate ? 'stalemate (counts as loss in xiangqi)' : null),
    };
  }

  global.Xiangqi = { W, H, initial, legalMoves, makeMove, inCheck, allLegal, pseudo, kingsFace };
})(window);
