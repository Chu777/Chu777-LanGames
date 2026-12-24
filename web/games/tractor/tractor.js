/* Tractor (Shengji) starter. State machine: lobby -> dealing -> bidding -> playing -> scoring. */
(function () {
  'use strict';
  const PHASES = ['lobby', 'dealing', 'bidding', 'playing', 'scoring'];
  const state = { phase: 'lobby', hands: [[], [], [], []], trump: null, trick: [] };
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const bus = GameBus.fromLocation('tractor');

  function transition(to) {
    const from = PHASES.indexOf(state.phase), next = PHASES.indexOf(to);
    if (next !== from + 1 && to !== 'lobby') return false;
    state.phase = to; render(); return true;
  }
  function deal() {
    const deck = Cards.fullDeck(['J0', 'J1'], 2);
    Cards.shuffle(deck);
    state.hands = [0, 1, 2, 3].map((i) => deck.slice(i * 25, (i + 1) * 25));
    transition('dealing'); transition('bidding');
  }
  function render() {
    ctx.fillStyle = '#18181b'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    state.hands.forEach((hand, seat) => {
      hand.slice(0, 13).forEach((card, j) => Cards.draw(ctx, card, 20 + j * 40, 20 + seat * 95, 48, 66));
    });
    document.getElementById('phase').textContent = 'Phase: ' + state.phase + ' · trump ' + (state.trump || 'unset');
  }
  document.addEventListener('click', () => { if (state.phase === 'lobby') deal(); });
  bus.on('relay', (m) => { if (m.data && m.data.kind === 'phase') transition(m.data.to); });
  bus.connect().catch(() => {});
  render();
})();
