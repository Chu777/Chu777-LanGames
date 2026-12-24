/* Guandan starter. State machine: lobby -> dealing -> tribute -> playing -> finished. */
(function () {
  'use strict';
  const PHASES = ['lobby', 'dealing', 'tribute', 'playing', 'finished'];
  const state = { phase: 'lobby', level: '2', hands: [[], [], [], []], finishOrder: [] };
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const bus = GameBus.fromLocation('guandan');

  function transition(to) {
    const from = PHASES.indexOf(state.phase), next = PHASES.indexOf(to);
    if (next !== from + 1 && to !== 'lobby') return false;
    state.phase = to; render(); return true;
  }
  function deal() {
    const deck = Cards.fullDeck(['J0', 'J1'], 2); // two decks, 108 cards
    Cards.shuffle(deck);
    state.hands = [0, 1, 2, 3].map((i) => deck.slice(i * 27, (i + 1) * 27));
    transition('dealing'); transition('tribute');
  }
  function render() {
    ctx.fillStyle = '#18181b'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    state.hands.forEach((hand, seat) => {
      hand.slice(0, 12).forEach((card, j) => Cards.draw(ctx, card, 20 + j * 28, 20 + seat * 95, 44, 62));
    });
    document.getElementById('phase').textContent = 'Phase: ' + state.phase + ' · level ' + state.level;
  }
  document.addEventListener('click', () => { if (state.phase === 'lobby') deal(); });
  bus.on('relay', (m) => { if (m.data && m.data.kind === 'phase') transition(m.data.to); });
  bus.connect().catch(() => {});
  render();
})();
