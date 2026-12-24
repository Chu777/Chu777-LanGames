/* Mahjong starter. State machine: waiting -> drawing -> discarding -> claiming -> finished. */
(function () {
  'use strict';
  const PHASES = ['waiting', 'drawing', 'discarding', 'claiming', 'finished'];
  const state = { phase: 'waiting', wall: [], turn: 0, discards: [], hands: [[], [], [], []] };
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const bus = GameBus.fromLocation('mahjong');

  function setPhase(p) {
    if (!PHASES.includes(p)) return false;
    state.phase = p; render(); return true;
  }
  function build() {
    const wall = [];
    ['man', 'pin', 'sou'].forEach((s) => { for (let v = 1; v <= 9; v++) for (let k = 0; k < 4; k++) wall.push({ s, v }); });
    for (let v = 1; v <= 4; v++) for (let k = 0; k < 4; k++) wall.push({ s: 'wind', v });
    for (let v = 1; v <= 3; v++) for (let k = 0; k < 4; k++) wall.push({ s: 'dragon', v });
    for (let i = wall.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [wall[i], wall[j]] = [wall[j], wall[i]]; }
    return wall;
  }
  function deal() {
    state.wall = build();
    state.hands = [0, 1, 2, 3].map(() => state.wall.splice(0, 13));
    state.turn = 0; state.discards = [];
    setPhase('drawing');
  }
  function draw() {
    if (state.phase !== 'drawing') return;
    if (!state.wall.length) return setPhase('finished');
    state.hands[state.turn].push(state.wall.shift());
    setPhase('discarding');
  }
  function discard(idx) {
    if (state.phase !== 'discarding') return;
    const [tile] = state.hands[state.turn].splice(idx, 1);
    state.discards.push(tile);
    state.turn = (state.turn + 1) % 4;
    setPhase('drawing');
  }
  function render() {
    ctx.fillStyle = '#18181b'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    state.hands[0].forEach((t, i) => Tiles.draw(ctx, t, 20 + i * 48, 300, 42, 58));
    state.discards.slice(-24).forEach((t, i) => Tiles.draw(ctx, t, 20 + (i % 12) * 56, 40 + Math.floor(i / 12) * 60, 36, 48));
    document.getElementById('phase').textContent = 'Phase: ' + state.phase + ' · seat ' + state.turn + ' to act · wall ' + state.wall.length;
  }
  document.addEventListener('click', () => {
    if (state.phase === 'waiting') deal();
    else if (state.phase === 'drawing') draw();
    else if (state.phase === 'discarding') discard(state.hands[state.turn].length - 1);
  });
  bus.on('relay', (m) => { if (m.data && m.data.kind === 'phase') setPhase(m.data.to); });
  bus.connect().catch(() => {});
  render();
})();
