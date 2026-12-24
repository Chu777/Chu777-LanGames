/* Dou Dizhu starter. State machine: lobby -> bidding -> playing -> scoring -> lobby.
 * Card rendering uses the shared procedural Canvas renderer in ../cards.js.
 */
(function () {
  'use strict';
  const PHASES = ['lobby', 'bidding', 'playing', 'scoring'];
  const state = { phase: 'lobby', hands: [[], [], []], landlord: null, bottom: [], last: null };
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const bus = GameBus.fromLocation('doudizhu');

  function transition(to) {
    const from = PHASES.indexOf(state.phase), next = PHASES.indexOf(to);
    if (next !== from + 1 && !(to === 'lobby')) return false;
    state.phase = to;
    render();
    return true;
  }

  function deal() {
    const deck = Cards.fullDeck(['J0', 'J1']);
    Cards.shuffle(deck);
    state.hands = [deck.slice(0, 17), deck.slice(17, 34), deck.slice(34, 51)];
    state.bottom = deck.slice(51);
    transition('bidding');
  }

  function render() {
    ctx.fillStyle = '#18181b'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    state.hands.forEach((hand, i) => {
      hand.slice(0, 17).forEach((card, j) => Cards.draw(ctx, card, 20 + j * 22, 40 + i * 120, 60, 84));
    });
    document.getElementById('phase').textContent = 'Phase: ' + state.phase;
  }

  document.addEventListener('click', () => { if (state.phase === 'lobby') deal(); });
  bus.on('relay', (m) => { if (m.data && m.data.kind === 'phase') transition(m.data.to); });
  bus.connect().catch(() => {});
  render();
})();
