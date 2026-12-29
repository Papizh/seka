/* Перевірка рушія: після першого кола гравця, який подивився карти, завжди можна звірити, і торги не зациклюються. */
'use strict';
const assert = require('assert');
const E = require('../public/engine.js');
const B = require('../public/bots.js');

function makeRng(seed) {
  let s = seed;
  return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
}
const newGame = (n, seed) => E.newGame({
  rng: makeRng(seed), ante: 5, chips: 5000,
  players: Array.from({ length: n }, (_, i) => ({ name: 'Г' + i, persona: B.PERSONAS[i % B.PERSONAS.length] }))
});

// Хто зіграв утемну, а потім подивився карти, більше не «темний»: наступний гравець може його звірити
{
  const S = newGame(3, 1);
  const first = S.turn;
  assert(E.act(S, { type: 'dark', amount: 5 }));
  while (S.turn !== first) { E.act(S, { type: 'look' }); assert(E.act(S, { type: 'call' })); }
  assert.strictEqual(S.players[first].dark, true, 'до свого наступного ходу гравець лишається «темним»');
  E.act(S, { type: 'look' });
  assert.strictEqual(S.players[first].dark, false, 'подивився карти — вже не «темний»');
  assert(E.act(S, { type: 'call' }));
  assert.strictEqual(E.getLegal(S).open, true, 'наступний гравець може звірити');
  assert(E.act(S, { type: 'open' }));
}

// Ті самі правила на випадкових роздачах ботів
let hands = 0, checked = 0;
for (let g = 0; g < 60; g++) {
  const S = newGame(2 + (g % 5), 100 + g);
  for (let h = 0; h < 10 && S.phase !== 'gameover'; h++) {
    let steps = 0;
    while (S.phase !== 'handover' && S.phase !== 'gameover') {
      assert(++steps < 1000, 'роздача зациклилась');
      if (S.phase === 'offer') { E.respondSvara(S, B.respondSvara(S, S.offer.to)); continue; }
      if (S.phase === 'svara') { B.svaraRound(S); E.svaraStart(S); continue; }
      const p = S.players[S.turn], leg = E.getLegal(S);
      if (p.acted && p.looked && !leg.allIn && S.players[leg.target].looked) {
        checked++;
        assert.strictEqual(leg.open, true, 'після першого кола звірка доступна у будь-який свій хід');
      }
      assert(E.act(S, B.decide(S, p.id)));
    }
    hands++;
    if (S.phase === 'handover') E.nextHand(S);
  }
}
assert(checked > 100);
console.log('РУШІЙ: УСЕ ГАРАЗД. Роздач:', hands, '| ходів, де звірка доступна:', checked);

// Самовар: переможець лишає виграш на столі; вступ за повну суму банку; без охочих банк повертається переможцю
{
  const S = newGame(3, 7);
  const total = () => S.players.reduce((a, p) => a + p.chips, 0) + S.pot;
  const t0 = total();
  let g = 0;
  while (S.phase === 'betting' && g++ < 5) assert(E.act(S, { type: 'fold' }));
  assert.strictEqual(S.phase, 'handover');
  const win = S.result.winners[0];
  assert(E.canSamovar(S, win));
  assert(!E.canSamovar(S, (win + 1) % 3));
  const amount = S.result.amount, before = S.players[win].chips;
  assert(E.samovar(S, win));
  assert.strictEqual(S.phase, 'svara');
  assert.strictEqual(S.pot, amount);
  assert.strictEqual(S.svara.cost, amount);
  assert.strictEqual(S.players[win].chips, before - amount);
  E.svaraCandidates(S).forEach((p) => E.svaraPass(S, p.id));
  assert(E.svaraStart(S));
  assert.strictEqual(S.phase, 'handover');
  assert.strictEqual(S.players[win].chips, before);
  assert.strictEqual(total(), t0);
}
