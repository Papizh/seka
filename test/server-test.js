/* Перевірка сервера: кілька гравців грають випадковими ходами, перевіряємо таємність карт і збереження фішок. */
'use strict';
process.env.SEKA_SPEED = process.env.SEKA_SPEED || '40';
const assert = require('assert');
const WebSocket = require('ws');
const { server, rooms } = require('../server.js');

const errors = [];
const origErr = console.error;
console.error = (...a) => { errors.push(a.join(' ')); origErr(...a); };

function client(name) {
  const c = { name, state: null, token: null, room: null, errors: [], ws: null, msgs: 0 };
  c.connect = () => new Promise((res) => {
    c.ws = new WebSocket('ws://127.0.0.1:' + server.address().port + '/ws');
    c.ws.on('open', res);
    c.ws.on('message', (d) => {
      const m = JSON.parse(d);
      c.msgs++;
      if (m.t === 'chat') (c.chat = c.chat || []).push(m.m);
      if (m.t === 'chathist') c.hist = m.msgs;
      if (m.t === 'state') { c.state = m; check(c); }
      else if (m.t === 'joined') { c.token = m.token; c.room = m.room; }
      else if (m.t === 'error') c.errors.push(m.msg);
    });
  });
  c.send = (o) => c.ws.send(JSON.stringify(o));
  return c;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 8000, what = '') {
  const t0 = Date.now();
  while (!fn()) { if (Date.now() - t0 > ms) throw new Error('Не дочекались: ' + what); await sleep(5); }
}

// Після роздачі карти зі звірок бачать усі: має бути рядок «Карти зі звірок» саме цієї роздачі з цим гравцем
function endShown(v, g, p) {
  if (g.phase !== 'handover' && g.phase !== 'svara') return false;
  const log = v.log || [];
  let start = -1;
  log.forEach((l, i) => { if (/^(Роздача №|Розіграш свари)/.test(l.t)) start = i; });
  const ok = log.slice(start + 1).some((l) => l.t.startsWith('Карти зі звірок') && l.t.includes(p.name + ' —'));
  if (ok) stats.endShown++;
  return ok;
}

// Таємність: чужі карти видно лише після звірки з вами, ва-банку чи свари на рівних
const stats = { views: 0, ownHidden: 0, otherShown: 0, endShown: 0 };
function check(c) {
  const v = c.state, g = v.game;
  if (!g) return;
  stats.views++;
  for (const p of g.players) {
    if (!p.hand) continue;
    if (p.id === v.me) continue;
    stats.otherShown++;
    const cmp = g.compare;
    const ok = (cmp && (cmp.allIn ? cmp.from === p.id || cmp.from === v.me : (cmp.from === v.me || cmp.to === v.me) && (cmp.from === p.id || cmp.to === p.id))) ||
      (g.result && g.result.tied && g.result.tied.includes(v.me) && g.result.tied.includes(p.id)) ||
      (cmp && cmp.allIn && cmp.from === v.me) || endShown(v, g, p);
    // чужа рука в цій роздачі має бути пояснена звіркою; після нової звірки старі видимі руки лишаються видимими
    if (!ok && !c.seenOk) c.seenOk = new Set();
    if (!ok && !(c.seenOk.has(g.dealNo + ':' + p.id))) {
      throw new Error(c.name + ' бачить карти ' + p.name + ' без причини (роздача ' + g.dealNo + ')');
    }
    if (!c.seenOk) c.seenOk = new Set();
    c.seenOk.add(g.dealNo + ':' + p.id);
  }
  const me = v.me !== null ? g.players[v.me] : null;
  if (me && me.inHand && !me.looked && !me.hand) stats.ownHidden++;
}

function conserved(code) {
  const S = rooms.get(code).S;
  if (!S) return;
  const sum = S.players.reduce((a, p) => a + p.chips, 0) + S.pot;
  assert.strictEqual(sum, S.total, 'фішки не зберігаються: ' + sum + ' ≠ ' + S.total);
}

// Випадковий, але розумний хід
function play(c) {
  const v = c.state;
  if (!v || !v.game) return;
  if (c.actedOn === c.msgs) return; // один хід на кожен новий стан, як у справжнього гравця
  c.actedOn = c.msgs;
  const g = v.game, me = v.me;
  if (me === null) return;
  if (g.phase === 'betting' && g.legal && g.turn === me) {
    const L = g.legal, r = Math.random();
    if (L.look && r < 0.25 && L.dark) return c.send({ t: 'act', a: { type: 'dark', amount: L.dark.min } });
    if (L.look && L.check && r < 0.35) return c.send({ t: 'act', a: { type: 'check' } });
    if (L.look) return c.send({ t: 'act', a: { type: 'look' } });
    if (L.svara && r < 0.08) return c.send({ t: 'act', a: { type: 'svara' } });
    if (L.allIn) return c.send({ t: 'act', a: { type: r < 0.7 ? 'allin' : 'fold' } });
    if (L.open && r < 0.45) return c.send({ t: 'act', a: { type: 'open' } });
    if (L.raise && r < 0.6) return c.send({ t: 'act', a: { type: 'raise', amount: Math.min(L.raise.max, L.raise.min + g.ante * Math.floor(Math.random() * 3)) } });
    if (r < 0.9) return c.send({ t: 'act', a: { type: 'call' } });
    return c.send({ t: 'act', a: { type: 'fold' } });
  }
  if (g.phase === 'offer' && g.offer && g.offer.to === me) return c.send({ t: 'respond', accept: Math.random() < 0.5 });
  if (g.phase === 'svara' && g.svara && g.svara.candidates.includes(me)) return c.send({ t: Math.random() < 0.4 ? 'sjoin' : 'spass' });
  if (g.phase === 'handover' && g.canSamovar && Math.random() < 0.5) { c.samovars = (c.samovars || 0) + 1; return c.send({ t: 'samovar' }); }
  if (g.phase === 'handover' && !g.ready.includes(me)) return c.send({ t: 'next' });
  if (g.players[me].out && !g.players[me].sittingOut && g.players[me].chips < g.ante) return c.send({ t: 'rebuy', amount: 500 });
}

(async () => {
  await new Promise((r) => server.listen(0, r));
  const A = client('Анна'), B = client('Богдан'), C = client('Віра'), D = client('Гліб');
  await A.connect(); await B.connect(); await C.connect(); await D.connect();

  // створення і вхід
  A.send({ t: 'create', name: 'Анна<script>' });
  await until(() => A.state && A.room, 3000, 'створення');
  assert.strictEqual(A.state.seats[0].name, 'Аннаscript', 'ім’я очищено від <>');
  assert(A.state.host);
  const code = A.room;
  B.send({ t: 'join', room: code.toLowerCase(), name: 'Богдан' });
  C.send({ t: 'join', room: code, name: 'Віра' });
  await until(() => B.state && C.state && A.state.seats.filter(Boolean).length === 3, 3000, 'вхід');
  D.send({ t: 'join', room: 'ZZZZZ', name: 'Гліб' });
  await until(() => D.errors.length, 2000, 'помилка коду');
  assert(/не знайдено/.test(D.errors[0]));

  // чат: бачать усі за столом, текст обрізається, порожнє ігнорується, часті повідомлення відсікаються
  A.send({ t: 'chat', text: '  Привіт 👋  ' });
  await until(() => [A, B, C].every((c) => c.chat && c.chat.length === 1), 2000, 'чат');
  assert.strictEqual(B.chat[0].text, 'Привіт 👋');
  assert.strictEqual(B.chat[0].name, 'Аннаscript');
  A.send({ t: 'chat', text: 'надто швидко' });
  await until(() => A.errors.length, 1000, 'ліміт частоти чату');
  A.errors.length = 0;
  await sleep(750);
  A.send({ t: 'chat', text: '   ' }); A.send({ t: 'chat', text: 5 });
  await sleep(750);
  B.send({ t: 'chat', text: '😀'.repeat(300) });
  await until(() => A.chat.length === 2, 2000, 'довге повідомлення');
  assert.strictEqual(Array.from(A.chat[1].text).length, 200, 'довжина обмежена');
  assert.strictEqual(A.chat.length, 2, 'порожні не доходять');
  const E = client('Едік'); await E.connect();
  E.send({ t: 'join', room: code, name: 'Едік' });
  await until(() => E.hist, 2000, 'історія чату');
  assert.strictEqual(E.hist.length, 2, 'новий гравець бачить історію');
  E.ws.close();

  // лише господар міняє налаштування і починає
  B.send({ t: 'settings', chips: 50 });
  B.send({ t: 'start' });
  await sleep(50);
  assert.strictEqual(A.state.phase, 'lobby', 'не господар не може почати');
  A.send({ t: 'settings', chips: 600, ante: 10, twoAces: true, turnTime: 60 });
  await until(() => A.state.settings.chips === 600, 2000, 'налаштування');
  A.send({ t: 'start' });
  await until(() => A.state.game && B.state.game && C.state.game, 3000, 'старт');

  // на початку ніхто не бачить жодних карт, навіть своїх
  for (const c of [A, B, C]) assert(c.state.game.players.every((p) => p.hand === null), c.name + ' бачить карти до перегляду');
  // підгляд своєї карти: свої видно, чужі ні
  B.send({ t: 'peek' });
  await until(() => B.state.game.players[B.state.me].hand, 2000, 'підгляд');
  assert(A.state.game.players[B.state.me].hand === null && C.state.game.players[B.state.me].hand === null, 'інші не бачать чужий підгляд');
  assert(B.state.game.players[B.state.me].looked, 'після підгляду гравець світлий');

  // гра випадковими ходами
  const players = [A, B, C];
  let leftAt = -1, hands = 0, lastDeal = 0, t0 = Date.now(), joinedD = false, leftC = false, dropped = false;
  while (hands < 120 && Date.now() - t0 < 60000) {
    for (const c of players) if (c.ws.readyState === 1) play(c);
    await sleep(3);
    conserved(code);
    const g = A.state.game;
    if (g && g.handNo !== lastDeal) { lastDeal = g.handNo; hands++; }
    // посеред гри сідає новий гравець
    if (!joinedD && hands === 5) {
      joinedD = true;
      D.send({ t: 'join', room: code, name: 'Гліб' });
      await until(() => D.state && D.state.game, 2000, 'глядач');
      assert.strictEqual(D.state.me, null, 'посеред гри новий — глядач');
      D.send({ t: 'sit', seat: 4 });
      await until(() => D.state.me === 4, 2000, 'сів');
      players.push(D);
    }
    // гравець від'єднується і повертається з тим самим токеном
    if (!dropped && hands === 12) {
      dropped = true;
      const tok = B.token;
      B.ws.close();
      await sleep(300);
      await B.connect();
      B.send({ t: 'join', room: code, token: tok });
      await until(() => B.state && B.state.me === 1, 3000, 'повернення на місце');
    }
    // гравець встає з-за столу
    if (!leftC && hands === 20) {
      leftC = true;
      C.send({ t: 'stand' });
      players.splice(players.indexOf(C), 1);
      leftAt = hands;
    }
    if (leftC && hands === leftAt + 3 && !A.state.game.players[2].empty) {
      const R = rooms.get(code);
      console.log('DEBUG', R.S.phase, JSON.stringify([...R.leaving]), JSON.stringify(R.seats.map(x=>x&&x.slice(0,4))), R.log.filter(l=>/встає|сідає/.test(l.t)).map(l=>l.t), R.S.players.map(p => [p.id, p.name, p.empty, p.out, p.inHand, p.chips]), A.state.game.handNo);
      throw new Error('місце не звільнилось');
    }
  }
  conserved(code);
  console.log('Роздач зіграно:', hands, '| переглядів стану:', stats.views, '| чужих рук показано законно:', stats.otherShown);
  assert(hands >= 40, 'зіграно замало роздач: ' + hands);

  // таймери: господар міняє їх посеред гри; «без ліміту» + ручний пропуск ходу
  A.send({ t: 'settings', turnTime: 0, svaraTime: 0, pauseTime: 0, chips: 99999 });
  await until(() => A.state.settings.turnTime === 0, 2000, 'таймер без ліміту');
  assert.notStrictEqual(A.state.settings.chips, 99999, 'фішки посеред гри не міняються');
  assert(A.state.log.some((l) => /змінив таймери/.test(l.t)), 'зміну таймерів видно в журналі');
  B.send({ t: 'settings', turnTime: 30 });
  await sleep(100);
  assert.strictEqual(A.state.settings.turnTime, 0, 'не господар таймер не міняє');
  // доводимо до чийогось ходу і нічого не робимо: без ліміту хід не минає
  await until(() => A.state.game.phase !== 'handover' || (A.send({ t: 'skip' }), false), 3000, 'роздача');
  await until(() => A.state.game.phase === 'betting', 3000, 'торги');
  const g0 = A.state.game, who0 = g0.turn, key0 = g0.dealNo + ':' + g0.turn + ':' + g0.level;
  await sleep(2500); // при старому таймері (60 с / 40) хід уже минув би
  const g1 = A.state.game;
  assert.strictEqual(g1.dealNo + ':' + g1.turn + ':' + g1.level, key0, 'без ліміту гра чекає');
  assert.strictEqual(g1.left, 0, 'відліку немає');
  B.send({ t: 'skip' }); await sleep(100);
  assert.strictEqual(A.state.game.turn, who0, 'пропустити може лише господар');
  A.send({ t: 'skip' });
  await until(() => A.state.game.turn !== who0 || A.state.game.phase !== 'betting', 2000, 'пропуск ходу');
  assert(A.state.log.some((l) => /господар пропустив хід/.test(l.t)));
  A.send({ t: 'settings', turnTime: 45, svaraTime: 15, pauseTime: 5 });
  await until(() => A.state.settings.turnTime === 45 && A.state.game.left > 0, 2000, 'новий таймер');
  console.log('Таймери господаря: ок');

  // підвищення базової ставки: потрібна згода всіх за столом, зниження — ні
  {
    const seated = players.filter((c) => c.state && c.state.me !== null && !c.state.game.players[c.state.me].sittingOut);
    const others = seated.filter((c) => c !== A);
    const ante0 = A.state.game.ante, up = ante0 + 10;
    A.send({ t: 'ante', v: up });
    await until(() => A.state.game.anteVote, 2000, 'голосування почалось');
    assert.strictEqual(A.state.game.anteVote.v, up);
    others.slice(1).forEach((c) => c.send({ t: 'antevote', yes: true }));
    await sleep(100);
    assert(!A.state.game.pendingAnte || A.state.game.pendingAnte === ante0, 'без згоди всіх ставка не міняється');
    others[0].send({ t: 'antevote', yes: false });
    await until(() => !A.state.game.anteVote, 2000, 'голосування закрито');
    assert(A.state.log.some((l) => /не прийнято: проти/.test(l.t)), 'відмову видно в журналі');
    assert.notStrictEqual(A.state.game.pendingAnte, up, 'відмова: ставка не підвищена');
    A.send({ t: 'ante', v: up });
    await until(() => A.state.game.anteVote, 2000, 'друге голосування');
    others.forEach((c) => c.send({ t: 'antevote', yes: true }));
    await until(() => !A.state.game.anteVote, 2000, 'усі погодились');
    assert(A.state.game.pendingAnte === up || A.state.game.ante === up, 'усі погодились: ставка підвищена');
    A.send({ t: 'ante', v: ante0 });
    await until(() => (A.state.game.ante === ante0 || A.state.game.pendingAnte === ante0) && !A.state.game.anteVote, 2000, 'зниження без голосування'); // ставка набуває чинності з наступної роздачі, тож «pendingAnte» теж означає, що зниження прийнято
    assert(!A.state.game.anteVote);
    A.send({ t: 'ante', v: up });
    await until(() => A.state.game.anteVote, 2000, 'третє голосування');
    await until(() => !A.state.game.anteVote, 3000, 'таймаут голосування');
    assert(A.state.log.some((l) => /не відповіли/.test(l.t)), 'без відповіді = відмова');
    console.log('Голосування за ставку: ок');
  }

  // голос: сервер лише передає сигнали між тими, хто увімкнув голос
  const vmsgs = { A: [], B: [], C: [] };
  for (const [k, c] of [['A', A], ['B', B], ['C', C]]) c.ws.on('message', (d) => { const m = JSON.parse(d); if (m.t === 'vpeers' || m.t === 'vsig') vmsgs[k].push(m); });
  A.send({ t: 'voice', on: true });
  await until(() => vmsgs.A.length === 1, 2000, 'голос A');
  B.send({ t: 'voice', on: true });
  await until(() => vmsgs.B.length === 1 && vmsgs.A.length === 2, 2000, 'голос B');
  assert.strictEqual(vmsgs.B[0].joined, vmsgs.B[0].me, 'новачок отримує joined=me');
  assert.strictEqual(vmsgs.B[0].peers.length, 1);
  assert.strictEqual(vmsgs.A[1].peers[0].id, vmsgs.B[0].me);
  C.send({ t: 'vsig', to: vmsgs.A[0].me, d: { sdp: { type: 'offer', sdp: 'x' } } }); // C без голосу: ігнорується
  B.send({ t: 'vsig', to: vmsgs.A[0].me, d: { sdp: { type: 'offer', sdp: 'x' } } });
  await until(() => vmsgs.A.some((m) => m.t === 'vsig'), 2000, 'сигнал B→A');
  assert.strictEqual(vmsgs.A.filter((m) => m.t === 'vsig').length, 1);
  assert.strictEqual(vmsgs.A.find((m) => m.t === 'vsig').from, vmsgs.B[0].me);
  B.ws.close();
  await until(() => vmsgs.A.length >= 4 && vmsgs.A[vmsgs.A.length - 1].peers.length === 0, 2000, 'B вийшов з голосу');
  console.log('Голос: ок');

  // господар завершує гру → лобі
  A.send({ t: 'end' });
  await until(() => A.state.phase === 'lobby', 2000, 'кінець гри');
  assert.strictEqual(errors.length, 0, 'помилки сервера: ' + errors.join('; '));
  assert([A, B, C].some((c) => c.samovars > 0), 'Самовар оголошували');
  assert.strictEqual(([A, B, C].flatMap((c) => c.errors)).filter((e) => /Самовар/.test(e)).length, 0, 'без помилок Самовара');
  console.log('СЕРВЕР: УСЕ ГАРАЗД');
  process.exit(0);
})().catch((e) => { console.error('ПРОВАЛ:', e.message); process.exit(1); });
