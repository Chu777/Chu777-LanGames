/* Snake: single-player loop with a state machine (idle, running, over). Multiplayer is reserved for relay. */
(function () {
  'use strict';
  const G = 22, S = 560 / G;
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const bus = GameBus.fromLocation('snake');
  const state = { phase: 'idle', snake: [], dir: [1, 0], pending: [], food: null, score: 0 };
  let timer = null;

  function spawnFood() {
    do {
      state.food = [Math.floor(Math.random() * G), Math.floor(Math.random() * G)];
    } while (state.snake.some(([x, y]) => x === state.food[0] && y === state.food[1]));
  }

  function start() {
    state.snake = [[11, 11], [10, 11], [9, 11]];
    state.dir = [1, 0]; state.pending = []; state.score = 0; state.phase = 'running';
    spawnFood();
    clearInterval(timer);
    timer = setInterval(tick, 120);
    update();
  }

  function tick() {
    if (state.phase !== 'running') return;
    if (state.pending.length) state.dir = state.pending.shift();
    const head = [state.snake[0][0] + state.dir[0], state.snake[0][1] + state.dir[1]];
    const hitWall = head[0] < 0 || head[1] < 0 || head[0] >= G || head[1] >= G;
    const hitSelf = state.snake.some(([x, y]) => x === head[0] && y === head[1]);
    if (hitWall || hitSelf) { state.phase = 'over'; clearInterval(timer); update(); return; }
    state.snake.unshift(head);
    if (head[0] === state.food[0] && head[1] === state.food[1]) { state.score += 10; spawnFood(); }
    else state.snake.pop();
    update();
  }

  function update() {
    ctx.fillStyle = '#18181b'; ctx.fillRect(0, 0, 560, 560);
    ctx.strokeStyle = '#27272a';
    for (let i = 0; i <= G; i++) {
      ctx.beginPath(); ctx.moveTo(i * S, 0); ctx.lineTo(i * S, 560); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i * S); ctx.lineTo(560, i * S); ctx.stroke();
    }
    if (state.food) {
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath(); ctx.arc((state.food[0] + 0.5) * S, (state.food[1] + 0.5) * S, S * 0.36, 0, Math.PI * 2); ctx.fill();
    }
    state.snake.forEach(([x, y], i) => {
      ctx.fillStyle = i === 0 ? '#34d399' : '#10b981';
      ctx.fillRect(x * S + 2, y * S + 2, S - 4, S - 4);
    });
    document.getElementById('score').textContent = 'Score ' + state.score +
      (state.phase === 'over' ? ' · game over, press Space' : state.phase === 'idle' ? ' · press Space to start' : '');
  }

  const keys = { ArrowUp: [0, -1], w: [0, -1], ArrowDown: [0, 1], s: [0, 1], ArrowLeft: [-1, 0], a: [-1, 0], ArrowRight: [1, 0], d: [1, 0] };
  window.addEventListener('keydown', (e) => {
    if (e.key === ' ') { if (state.phase !== 'running') start(); e.preventDefault(); return; }
    const d = keys[e.key];
    if (!d || state.phase !== 'running') return;
    const last = state.pending.length ? state.pending[state.pending.length - 1] : state.dir;
    if (d[0] === -last[0] && d[1] === -last[1]) return; // no reversing
    if (state.pending.length < 2) state.pending.push(d);
    e.preventDefault();
  });

  bus.on('room_joined', (m) => {
    document.getElementById('room-label').textContent = m.room.name;
    document.getElementById('dot').classList.add('on');
  });
  bus.on('open', () => { document.getElementById('status').textContent = 'Connected'; });
  bus.on('close', () => { document.getElementById('status').textContent = 'Reconnecting'; });
  bus.connect().catch(() => { document.getElementById('status').textContent = 'Offline'; });
  update();
})();
