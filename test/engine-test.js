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

// Свара: гравець, якому не вистачає фішок на половину банку, не отримує пропозицію, але бачить причину
{
  const S = newGame(3, 7);
  S.players.forEach((p) => { p.hand = []; });
  S.pot = 400; S.phase = 'betting';
  S.players[2].chips = 150; S.players[1].chips = 1000;
  S.offer = { from: 0, to: 1, paid: 5 }; S.phase = 'offer';
  assert(E.respondSvara(S, true));
  assert.strictEqual(S.svara.cost, 200);
  assert.deepStrictEqual(E.svaraCandidates(S).map((p) => p.id), []);
  assert.deepStrictEqual(E.svaraBlock(S, 2), { reason: 'short', need: 200, have: 150 });
  assert.strictEqual(E.svaraBlock(S, 0), null, 'учасники свари не «блоковані»');
  assert(S.log.some((l) => /брак фішок/.test(l.t) && l.t.includes('Г2')), 'у журналі видно, кому не вистачає фішок');
  S.players[2].chips = 300;
  assert.deepStrictEqual(E.svaraCandidates(S).map((p) => p.id), [2]);
  assert.strictEqual(E.svaraBlock(S, 2), null);
}
