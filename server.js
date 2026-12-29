/* Сервер онлайн-гри «Сека»: кімнати з кодом, гра на сервері, кожен бачить лише свої карти. */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const E = require('./public/engine.js');
const VERSION = require('./public/version.js').version;

const PORT = Number(process.env.PORT) || 3000;
const PUB = path.join(__dirname, 'public');
const SEATS = 10;
const MAX_ROOMS = 500;
const MAX_MEMBERS = 20;
const SPEED = Math.max(1, Number(process.env.SEKA_SPEED) || 1); // лише для тестів: прискорює всі таймери
const AWAY_GRACE = 15000 / SPEED;      // скільки чекати гравця, що від'єднався, на його ході
const AWAY_SITOUT = 60000 / SPEED;     // після стількох мс без зв'язку гравець пропускає роздачі
const ROOM_IDLE = 2 * 3600 * 1000;

/* ---------- Статичні файли ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json'
};
const server = http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch (e) { res.writeHead(400); return res.end(); }
  if (p === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ ok: true, version: VERSION })); }
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(PUB, p));
  if (!file.startsWith(PUB + path.sep)) { res.writeHead(404); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Не знайдено'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer'
    });
    res.end(data);
  });
});

/* ---------- Кімнати ---------- */
const rooms = new Map();
const ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const rnd = () => crypto.randomInt(0, 0x7fffffff) / 0x7fffffff; // чесне тасування
function newCode() {
  for (;;) {
    let c = '';
    for (let i = 0; i < 5; i++) c += ALPH[crypto.randomInt(0, ALPH.length)];
    if (!rooms.has(c)) return c;
  }
}
const cleanName = (s) => String(s || '').replace(/[\u0000-\u001f<>&"'`\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 14);
const int = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : NaN);

// Перевірка налаштувань столу: від господаря або збережені в нього з минулої гри (при створенні столу)
function applySettings(st, msg, inGame) {
  const okT = (v, lo, hi) => v === 0 || (v >= lo && v <= hi);
  const tt = int(msg.turnTime), sv = int(msg.svaraTime), pt = int(msg.pauseTime);
  if (okT(tt, 10, 600)) st.turnTime = tt;
  if (okT(sv, 10, 300)) st.svaraTime = sv;
  if (okT(pt, 3, 120)) st.pauseTime = pt;
  if (inGame) return; // фішки, ставка і правило двох тузів — лише до початку гри
  const chips = int(msg.chips), ante = int(msg.ante);
  if (ante >= 1 && ante <= 100000) st.ante = ante;
  if (chips >= 10 && chips <= 10000000) st.chips = chips;
  if (st.chips < st.ante * 10) st.chips = st.ante * 10;
  if (typeof msg.twoAces === 'boolean') st.twoAces = msg.twoAces;
}

function createRoom() {
  const room = {
    code: newCode(), hostToken: null, members: new Map(), seats: Array(SEATS).fill(null),
    // Таймери в секундах; 0 — без обмеження (тоді господар може пропустити хід вручну)
    settings: { chips: 1000, ante: 20, twoAces: true, turnTime: 60, svaraTime: 30, pauseTime: 10 },
    S: null, log: [], chat: [], chatSeq: 0, seenSeq: 0, vis: null, timer: null, deadline: 0, actor: null,
    ready: new Set(), pendingJoin: new Set(), leaving: new Set(), anteVote: null, lastActive: Date.now()
  };
  rooms.set(room.code, room);
  return room;
}

function addLog(room, t, k, to) {
  room.log.push({ t, k: k || '', to: to || null, d: room.S ? room.S.dealNo : 0 });
  if (room.log.length > 200) room.log.shift();
}

// Переносимо нові записи журналу рушія у журнал кімнати
function pullLog(room) {
  const S = room.S;
  if (!S) return;
  for (const l of S.log) {
    if (l.n > room.seenSeq) { room.seenSeq = l.n; addLog(room, l.t, l.k); }
  }
}

const memberAt = (room, seat) => (room.seats[seat] ? room.members.get(room.seats[seat]) : null);
// Гравця немає за столом: від'єднався, відійшов або встав
function isAway(room, seat) {
  const m = memberAt(room, seat);
  return !m || m.sitOut || room.leaving.has(seat) || !m.connected;
}

/* ---------- Хто що бачить ---------- */
function updateVis(room) {
  const S = room.S;
  if (!S) return;
  if (!room.vis || room.vis.deal !== S.dealNo) {
    room.vis = { deal: S.dealNo, sees: Array.from({ length: SEATS }, () => new Set()), cmp: null, svara: false };
  }
  const V = room.vis;
  S.players.forEach((p) => { if (p.inHand && p.looked) V.sees[p.id].add(p.id); });
  const c = S.compare;
  if (c && c !== V.cmp) {
    V.cmp = c;
    const ev = (id) => E.evaluate(S.players[id].hand, { twoAces: S.twoAces });
    const fmt = (id) => { const e = ev(id); return e.label + ' ' + e.points; };
    if (c.allIn) {
      for (let i = 0; i < SEATS; i++) V.sees[i].add(c.from);
      (c.beat || []).forEach((b) => V.sees[c.from].add(b));
      (c.equal || []).forEach((b) => V.sees[c.from].add(b));
      if ((c.beat || []).length) {
        addLog(room, 'Вас побили: ' + c.beat.map((b) => S.players[b].name + ' (' + fmt(b) + ')').join(', ') + '.', 'open', [c.from]);
      }
    } else if (c.to >= 0) {
      V.sees[c.from].add(c.to); V.sees[c.to].add(c.from);
      const a = S.players[c.from], b = S.players[c.to];
      addLog(room, 'Ваша звірка з гравцем ' + b.name + ': у вас ' + fmt(a.id) + ', у ' + b.name + ' ' + fmt(b.id) + '.', 'open', [a.id]);
      addLog(room, a.name + ' звіряє карти з вами: у вас ' + fmt(b.id) + ', у ' + a.name + ' ' + fmt(a.id) + '.', 'open', [b.id]);
    }
  }
  if (S.phase === 'svara' && S.result && S.result.type === 'svara' && !S.result.proposed && !S.result.samovar && !V.svara) {
    V.svara = true;
    const t = S.result.tied;
    t.forEach((a) => t.forEach((b) => V.sees[a].add(b)));
    addLog(room, 'Свара: у всіх, хто грає безкоштовно, по ' + S.result.points + '.', 'svara', t);
  }
  // роздача скінчилася: карти зі звірок і ва-банку бачать усі за столом і глядачі
  if ((S.phase === 'handover' || S.phase === 'svara') && (S.endShown || []).length && !V.end) {
    V.end = true;
    S.endShown.forEach((id) => { for (let i = 0; i < SEATS; i++) V.sees[i].add(id); });
  }
}

/* ---------- Стан для кожного гравця окремо ---------- */
function viewFor(room, token) {
  const m = room.members.get(token);
  const seat = m && m.seat !== null ? m.seat : null;
  const v = {
    t: 'state', version: VERSION, room: room.code, me: seat, host: token === room.hostToken,
    phase: room.S ? 'game' : 'lobby', settings: room.settings,
    seats: room.seats.map((tk) => {
      if (!tk) return null;
      const x = room.members.get(tk);
      return { name: x.name, connected: x.connected, sitOut: x.sitOut, host: tk === room.hostToken };
    }),
    spectators: [...room.members.values()].filter((x) => x.seat === null && x.connected).length
  };
  const S = room.S;
  if (!S) return v;
  const sees = room.vis ? room.vis.sees : null;
  const canSee = (target) => seat !== null && sees && sees[seat].has(target);
  const allSee = (target) => sees && sees.every((s) => s.has(target));
  const show = (p) => p.inHand && (canSee(p.id) || allSee(p.id));
  const r = S.result;
  v.game = {
    phase: S.phase, dealNo: S.dealNo, handNo: S.handNo, pot: S.pot, level: S.level, ante: S.ante,
    pendingAnte: S.pendingAnte || null,
    anteVote: room.anteVote ? {
      id: room.anteVote.id, v: room.anteVote.v, from: room.anteVote.from,
      yes: [...room.anteVote.yes], no: [...room.anteVote.no], voters: voteVoters(room),
      left: Math.max(0, room.anteVote.deadline - Date.now())
    } : null,
    dealer: S.dealer, turn: S.turn, twoAces: S.twoAces,
    players: S.players.map((p) => ({
      id: p.id, empty: !!p.empty, name: p.name, chips: p.chips, out: p.out, inHand: p.inHand, folded: p.folded,
      looked: p.looked, dark: p.dark, allIn: p.allIn, last: p.last, paid: p.paid, acted: p.acted,
      claim: p.claim !== null, sittingOut: !!p.sittingOut, joining: room.pendingJoin.has(p.id),
      hand: show(p) ? p.hand : null,
      ev: show(p) ? E.evaluate(p.hand, { twoAces: S.twoAces }) : null
    })),
    offer: S.phase === 'offer' && S.offer ? { from: S.offer.from, to: S.offer.to, paid: S.offer.paid || 0, canAccept: E.canAcceptSvara(S) } : null,
    svara: S.phase === 'svara' && S.svara ? {
      tied: S.svara.tied, joined: S.svara.joined, cost: S.svara.cost, samovar: !!S.svara.samovar,
      candidates: E.svaraCandidates(S).map((p) => p.id)
    } : null,
    result: r ? {
      type: r.type, winners: r.winners || null, amount: r.amount || 0, viaCompare: !!r.viaCompare,
      tied: r.tied || null, proposed: !!r.proposed, samovar: !!r.samovar, won: !!r.won,
      points: r.tied && seat !== null && r.tied.includes(seat) ? r.points : null
    } : null,
    compare: S.compare ? { from: S.compare.from, to: S.compare.to, loser: S.compare.loser, tie: S.compare.tie, allIn: !!S.compare.allIn } : null,
    legal: S.phase === 'betting' && seat !== null && S.turn === seat ? E.getLegal(S) : null,
    rightOf: seat !== null && S.players[seat].inHand ? E.rightOf(S, seat) : -1,
    // кому ви програли звірку чи ва-банк у цій роздачі (його карти вам уже відкриті)
    lostTo: seat !== null && S.players[seat].inHand && S.players[seat].lostTo ? S.players[seat].lostTo : null,
    actor: room.actor, left: room.deadline ? Math.max(0, room.deadline - Date.now()) : 0,
    ready: [...room.ready],
    canSamovar: seat !== null && E.canSamovar(S, seat)
  };
  v.log = room.log.filter((l) => !l.to || (seat !== null && l.to.includes(seat))).slice(-60).map((l) => ({ t: l.t, k: l.k }));
  return v;
}

function send(ws, obj) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
}
/* ---------- Голос: сервер лише передає сигнали WebRTC, звук іде напряму між гравцями ---------- */
function voicePeers(room) {
  return [...room.members.values()].filter((x) => x.voice && x.ws).map((x) => ({ id: x.vid, name: x.name }));
}
function voiceUpdate(room, joined) {
  const peers = voicePeers(room);
  for (const x of room.members.values()) {
    if (x.voice && x.ws) send(x.ws, { t: 'vpeers', me: x.vid, joined: joined || null, peers: peers.filter((p) => p.id !== x.vid) });
  }
}
function broadcast(room) {
  for (const [tk, m] of room.members) if (m.ws) send(m.ws, viewFor(room, tk));
}

/* ---------- Хід гри, таймери, автоматичні дії ---------- */
const need = (S) => S.pendingAnte || S.ante;
function eligibleSeats(room) {
  const S = room.S;
  return S.players.filter((p) => !p.empty && !p.out && p.chips >= need(S)).map((p) => p.id);
}

/* ---------- Голосування за підвищення базової ставки ---------- */
// Підвищення діє, лише якщо погодилися всі, хто зараз за столом. Тих, кого немає (від'єднався, відійшов, встав),
// не питаємо; хто не відповів за ANTE_VOTE_MS, вважається таким, що відмовив. Зниження ставки голосування не потребує.
const ANTE_VOTE_MS = 30000 / SPEED;
function voteVoters(room) {
  const S = room.S;
  return S.players.filter((p) => !p.empty && !room.leaving.has(p.id) && !room.pendingJoin.has(p.id) && !isAway(room, p.id)).map((p) => p.id);
}
function endAnteVote(room) {
  if (room.anteVote) clearTimeout(room.anteVote.timer);
  room.anteVote = null;
}
function resolveAnteVote(room, timedOut) {
  const A = room.anteVote, S = room.S;
  if (!A) return;
  if (!S) return endAnteVote(room);
  const name = (i) => S.players[i].name;
  const no = [...A.no].filter((i) => !S.players[i].empty);
  if (no.length) {
    endAnteVote(room);
    return addLog(room, 'Базову ставку ' + A.v + ' не прийнято: проти ' + no.map(name).join(', ') + '. Лишається ' + need(S) + '.', 'sys');
  }
  const waiting = voteVoters(room).filter((i) => !A.yes.has(i));
  if (waiting.length && !timedOut) return;
  endAnteVote(room);
  if (waiting.length) {
    return addLog(room, 'Базову ставку ' + A.v + ' не прийнято: не відповіли ' + waiting.map(name).join(', ') + '. Лишається ' + need(S) + '.', 'sys');
  }
  if (E.setAnte(S, A.v)) addLog(room, 'Усі погодилися: нова базова ставка ' + A.v + ' діятиме з наступної роздачі.', 'sys');
}

// Між роздачами: хто сів, хто встав, хто відійшов, хто повернувся
function applySeatChanges(room) {
  const S = room.S;
  for (const seat of room.leaving) {
    const p = S.players[seat];
    S.total -= p.chips;
    p.chips = 0; p.empty = true; p.out = true; p.name = ''; p.sittingOut = false;
  }
  room.leaving.clear();
  for (let i = 0; i < SEATS; i++) {
    const p = S.players[i];
    if (p.empty) continue;
    const m = memberAt(room, i);
    const away = !m || m.sitOut || (!m.connected && Date.now() - m.discAt > AWAY_SITOUT);
    if (room.pendingJoin.has(i)) { room.pendingJoin.delete(i); p.sittingOut = true; }
    if (away && !p.sittingOut) { p.sittingOut = true; p.out = true; }
    else if (!away && p.sittingOut) { p.sittingOut = false; p.out = p.chips < need(S); }
  }
}

function clearTimer(room) { clearTimeout(room.timer); room.timer = null; room.deadline = 0; room.actor = null; }
// ms <= 0: чекаємо без обмеження часу
function setTimer(room, ms, actor, fn) {
  clearTimeout(room.timer);
  if (!(ms > 0)) { room.timer = null; room.deadline = 0; room.actor = actor; return; }
  room.deadline = Date.now() + ms;
  room.actor = actor;
  room.timer = setTimeout(() => { room.timer = null; room.deadline = 0; fn(); step(room); }, ms);
}

// Дія за того, на кого чекаємо: коли вийшов час або господар пропустив хід
function autoAct(room, why) {
  const S = room.S;
  if (!S) return;
  if (S.phase === 'betting') {
    const seat = S.turn, leg = E.getLegal(S);
    E.act(S, leg.keep ? { type: 'keep' } : leg.check ? { type: 'check' } : { type: 'fold' });
    if (why) addLog(room, S.players[seat].name + ': ' + why + '.', 'sys');
  } else if (S.phase === 'offer') {
    E.respondSvara(S, false);
  } else if (S.phase === 'svara') {
    E.svaraCandidates(S).forEach((p) => E.svaraPass(S, p.id));
    E.svaraStart(S);
  } else if (S.phase === 'handover') {
    nextHand(room);
  }
  room.actorKey = null;
}

// Головний цикл: після кожної зміни вирішує, чого чекаємо і хто має діяти
function step(room) {
  // Господар давно без зв'язку: керування переходить до когось, хто на місці
  const host = room.members.get(room.hostToken);
  if (!host || (!host.connected && Date.now() - host.discAt > AWAY_SITOUT)) {
    const next = [...room.members.values()].find((m) => m.connected && m.seat !== null) || [...room.members.values()].find((m) => m.connected);
    if (next) room.hostToken = next.token;
  }
  const S = room.S;
  if (!S) { clearTimer(room); endAnteVote(room); broadcast(room); return; }
  if (room.anteVote) resolveAnteVote(room, false);
  pullLog(room);
  updateVis(room);
  const turnMs = room.settings.turnTime * 1000 / SPEED;
  const awayMs = (seat) => { const m = memberAt(room, seat); return m && !m.connected && !m.sitOut && !room.leaving.has(seat) ? AWAY_GRACE : 1200 / SPEED; };
  if (S.phase === 'betting') {
    const seat = S.turn, key = 'turn:' + S.dealNo + ':' + seat + ':' + S.players[seat].turns + ':' + S.level;
    if (room.actorKey !== key) {
      room.actorKey = key;
      setTimer(room, isAway(room, seat) ? awayMs(seat) : turnMs, { kind: 'turn', seat }, () => {
        if (room.S !== S || S.phase !== 'betting' || S.turn !== seat) return;
        autoAct(room, isAway(room, seat) ? 'немає за столом, хід пропущено' : 'час на хід вичерпано');
      });
    }
  } else if (S.phase === 'offer') {
    const seat = S.offer.to, key = 'offer:' + S.dealNo + ':' + seat;
    if (room.actorKey !== key) {
      room.actorKey = key;
      setTimer(room, isAway(room, seat) ? awayMs(seat) : turnMs, { kind: 'offer', seat }, () => {
        if (room.S === S && S.phase === 'offer') E.respondSvara(S, false);
      });
    }
  } else if (S.phase === 'svara') {
    // Ті, кого немає за столом, у свару не вступають
    E.svaraCandidates(S).forEach((p) => { if (isAway(room, p.id) || room.pendingJoin.has(p.id)) E.svaraPass(S, p.id); });
    const left = E.svaraCandidates(S);
    const key = 'svara:' + S.dealNo + ':' + left.length;
    if (room.actorKey !== key) {
      room.actorKey = key;
      if (!left.length) {
        setTimer(room, 3000 / SPEED, { kind: 'svara-start' }, () => { if (room.S === S && S.phase === 'svara') E.svaraStart(S); });
      } else {
        setTimer(room, room.settings.svaraTime * 1000 / SPEED, { kind: 'svara', seats: left.map((p) => p.id) }, () => {
          if (room.S === S && S.phase === 'svara') autoAct(room);
        });
      }
    }
  } else if (S.phase === 'handover') {
    const key = 'hand:' + S.dealNo + ':' + S.handNo;
    const present = eligibleSeats(room).filter((i) => !isAway(room, i));
    const allReady = present.length > 0 && present.every((i) => room.ready.has(i));
    if (allReady) {
      clearTimer(room); room.actorKey = null; nextHand(room); return step(room);
    }
    if (room.actorKey !== key) {
      room.actorKey = key;
      setTimer(room, room.settings.pauseTime * 1000 / SPEED, { kind: 'next' }, () => { if (room.S === S && S.phase === 'handover') nextHand(room); });
    }
  } else if (S.phase === 'gameover') {
    applySeatChanges(room);
    if (eligibleSeats(room).length >= 2 && E.resume(S)) { room.actorKey = null; return step(room); }
    if (room.actorKey !== 'over') { room.actorKey = 'over'; clearTimer(room); }
  }
  pullLog(room);
  broadcast(room);
}

function nextHand(room) {
  room.ready.clear();
  applySeatChanges(room);
  E.nextHand(room.S);
  room.actorKey = null;
}

function startGame(room) {
  const st = room.settings;
  const players = room.seats.map((tk) => (tk ? { name: room.members.get(tk).name } : { empty: true }));
  room.S = E.newGame({ players, chips: st.chips, ante: st.ante, twoAces: st.twoAces, rng: rnd, multi: true });
  room.log = []; room.seenSeq = 0; room.vis = null; room.actorKey = null; endAnteVote(room);
  room.ready.clear(); room.pendingJoin.clear(); room.leaving.clear();
  addLog(room, 'Гру почато. Стартові фішки ' + st.chips + ', базова ставка ' + st.ante + '.', 'sys');
}

/* ---------- Чат ---------- */
const CHAT_KEEP = 100, CHAT_MAX = 200;
function cleanChat(v) {
  if (typeof v !== 'string') return '';
  // без керувальних символів; пробіли стискаємо; обрізаємо за символами, а не за байтами
  const t = v.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(t).slice(0, CHAT_MAX).join('');
}

/* ---------- Повідомлення від гравців ---------- */
function handle(ws, msg) {
  const t = msg.t;
  if (t === 'create' || t === 'join') {
    const name = cleanName(msg.name);
    let room;
    if (t === 'create') {
      if (!name) return send(ws, { t: 'error', msg: 'Вкажіть ім’я.' });
      if (rooms.size >= MAX_ROOMS) return send(ws, { t: 'error', msg: 'Сервер переповнений, спробуйте пізніше.' });
      room = createRoom();
      if (msg.settings && typeof msg.settings === 'object') applySettings(room.settings, msg.settings, false);
    } else {
      room = rooms.get(String(msg.room || '').toUpperCase().trim());
      if (!room) return send(ws, { t: 'error', msg: 'Стіл з таким кодом не знайдено.', code: 'noroom' });
    }
    let tok = typeof msg.token === 'string' && room.members.has(msg.token) ? msg.token : null;
    if (!tok) {
      if (!name) return send(ws, { t: 'error', msg: 'Вкажіть ім’я.' });
      if (room.members.size >= MAX_MEMBERS) return send(ws, { t: 'error', msg: 'За цим столом забагато людей.' });
      tok = crypto.randomBytes(16).toString('hex');
      room.members.set(tok, { token: tok, vid: crypto.randomBytes(4).toString('hex'), voice: false, name, seat: null, ws: null, connected: false, sitOut: false, discAt: 0 });
      if (!room.hostToken) room.hostToken = tok;
    }
    // це з'єднання вже було за іншим столом: відходимо звідти
    if (ws.room && (ws.room !== room || ws.token !== tok)) {
      const old = ws.room, om = old.members.get(ws.token);
      if (om && om.ws === ws) { om.ws = null; om.connected = false; om.discAt = Date.now(); if (om.voice) { om.voice = false; voiceUpdate(old, null); } old.actorKey = null; step(old); }
    }
    const m = room.members.get(tok);
    if (m.ws && m.ws !== ws) { send(m.ws, { t: 'error', msg: 'Ви відкрили цей стіл в іншій вкладці.', code: 'replaced' }); m.ws.room = null; m.ws.close(); }
    m.ws = ws; m.connected = true;
    ws.room = room; ws.token = tok;
    room.actorKey = null; // хто повернувся на своєму ході, отримує повний час
    room.lastActive = Date.now();
    // У лобі новий гравець одразу сідає на перше вільне місце
    if (!room.S && m.seat === null) {
      const free = room.seats.indexOf(null);
      if (free >= 0) { room.seats[free] = tok; m.seat = free; }
    }
    send(ws, { t: 'joined', room: room.code, token: tok, name: m.name });
    send(ws, { t: 'chathist', msgs: room.chat });
    return step(room);
  }

  const room = ws.room;
  if (!room) return send(ws, { t: 'error', msg: 'Спершу увійдіть за стіл.' });
  const m = room.members.get(ws.token);
  if (!m) return;
  room.lastActive = Date.now();
  const S = room.S;
  const seat = m.seat;
  const isHost = ws.token === room.hostToken;
  const err = (text) => send(ws, { t: 'error', msg: text });

  switch (t) {
    case 'ping': return send(ws, { t: 'pong' });

    case 'chat': {
      // Чат столу: текст і емоджі, до 200 символів; не частіше ніж раз на 0,4 с від одного гравця
      const text = cleanChat(msg.text);
      if (!text) return;
      const now = Date.now();
      if (m.chatAt && now - m.chatAt < 400) return err('Не так швидко.');
      m.chatAt = now;
      const c = { id: ++room.chatSeq, name: m.name, from: ws.token.slice(0, 8), text, ts: now };
      room.chat.push(c);
      if (room.chat.length > CHAT_KEEP) room.chat.shift();
      for (const [, mm] of room.members) if (mm.ws) send(mm.ws, { t: 'chat', m: c });
      return;
    }

    case 'voice': {
      const on = !!msg.on;
      if (m.voice === on) { if (on) voiceUpdate(room, null); return; }
      m.voice = on;
      return voiceUpdate(room, on ? m.vid : null);
    }
    case 'vsig': {
      if (!m.voice || typeof msg.to !== 'string' || !msg.d || typeof msg.d !== 'object') return;
      const to = [...room.members.values()].find((x) => x.vid === msg.to && x.voice && x.ws);
      if (to) send(to.ws, { t: 'vsig', from: m.vid, d: msg.d });
      return;
    }

    case 'sit': {
      const i = int(msg.seat);
      if (!(i >= 0 && i < SEATS) || room.seats[i]) return err('Це місце зайняте.');
      if (!S) {
        if (seat !== null) room.seats[seat] = null;
        room.seats[i] = ws.token; m.seat = i;
        return step(room);
      }
      if (seat !== null) return err('Ви вже за столом.');
      const p = S.players[i];
      if (!p.empty || room.leaving.has(i)) return err('Це місце ще звільняється.');
      room.seats[i] = ws.token; m.seat = i; m.sitOut = false;
      p.empty = false; p.name = m.name; p.chips = room.settings.chips; p.out = true; p.sittingOut = true;
      S.total += p.chips;
      room.pendingJoin.add(i);
      addLog(room, m.name + ' сідає за стіл і гратиме з наступної роздачі.', 'sys');
      return step(room);
    }

    case 'stand': {
      if (seat === null) return;
      if (!S) { room.seats[seat] = null; m.seat = null; return step(room); }
      // У грі місце звільняється після роздачі; до того гравець автоматично пасує
      room.seats[seat] = null; m.seat = null;
      if (room.pendingJoin.has(seat)) {
        room.pendingJoin.delete(seat);
        const p = S.players[seat];
        S.total -= p.chips; p.chips = 0; p.empty = true; p.out = true; p.name = ''; p.sittingOut = false;
      } else {
        room.leaving.add(seat);
      }
      addLog(room, m.name + ' встає з-за столу.', 'sys');
      room.actorKey = null;
      return step(room);
    }

    case 'settings': {
      if (!isHost) return;
      const st = room.settings;
      const before = [st.turnTime, st.svaraTime, st.pauseTime].join();
      applySettings(st, msg, !!S);
      if (S && before !== [st.turnTime, st.svaraTime, st.pauseTime].join()) {
        const f = (v) => (v ? v + ' с' : 'без обмеження');
        addLog(room, 'Господар змінив таймери: хід ' + f(st.turnTime) + ', свара ' + f(st.svaraTime) + ', пауза між роздачами ' + f(st.pauseTime) + '.', 'sys');
        room.actorKey = null; // новий час діє одразу
      }
      return step(room);
    }

    case 'skip': {
      // господар пропускає хід того, на кого чекає стіл
      if (!isHost || !S || !['betting', 'offer', 'svara', 'handover'].includes(S.phase)) return;
      if (S.phase === 'betting') autoAct(room, 'господар пропустив хід');
      else {
        addLog(room, S.phase === 'handover' ? 'Господар почав наступну роздачу.' : S.phase === 'offer' ? 'Господар пропустив відповідь на свару: її відхилено.' : 'Господар завершив набір у свару.', 'sys');
        autoAct(room);
      }
      return step(room);
    }

    case 'start': {
      if (!isHost || S) return;
      if (room.seats.filter(Boolean).length < 2) return err('Потрібно щонайменше двоє гравців за столом.');
      startGame(room);
      return step(room);
    }

    case 'end': {
      if (!isHost || !S) return;
      room.S = null; clearTimer(room); room.actorKey = null;
      room.leaving.clear(); room.pendingJoin.clear(); room.ready.clear();
      return step(room);
    }

    case 'ante': {
      if (!isHost || !S) return;
      const v = int(msg.v);
      if (!(v >= 1 && v <= 100000)) return err('Невірна ставка.');
      endAnteVote(room);
      if (v <= need(S)) {
        // зниження (чи повернення до чинної) ставки згоди не потребує
        E.setAnte(S, v);
        addLog(room, 'Нова базова ставка ' + (S.pendingAnte || S.ante) + ' діятиме з наступної роздачі.', 'sys');
        return step(room);
      }
      room.anteVote = { id: Date.now(), v, from: seat, yes: new Set(seat !== null ? [seat] : []), no: new Set(), deadline: Date.now() + ANTE_VOTE_MS, timer: null };
      room.anteVote.timer = setTimeout(() => { if (room.anteVote) { resolveAnteVote(room, true); step(room); } }, ANTE_VOTE_MS);
      addLog(room, m.name + ' пропонує підняти базову ставку до ' + v + '. Потрібна згода всіх за столом.', 'sys');
      return step(room);
    }

    case 'antevote': {
      const A = room.anteVote;
      if (!S || !A || seat === null || !voteVoters(room).includes(seat)) return;
      if (msg.yes) { A.yes.add(seat); A.no.delete(seat); } else { A.no.add(seat); A.yes.delete(seat); }
      return step(room);
    }

    case 'act': {
      if (!S || seat === null || S.phase !== 'betting' || S.turn !== seat) return;
      const a = msg.a || {};
      const allowed = ['look', 'fold', 'check', 'dark', 'call', 'raise', 'svara', 'allin', 'open', 'keep'];
      if (!allowed.includes(a.type)) return;
      const ok = E.act(S, { type: a.type, amount: int(a.amount) });
      if (!ok) return err('Цей хід зараз неможливий.');
      if (a.type !== 'look') room.actorKey = null;
      return step(room);
    }

    case 'peek': {
      if (!S || seat === null) return;
      const p = S.players[seat];
      if (!p.inHand) return;
      E.peek(S, seat);
      if (!room.vis || room.vis.deal !== S.dealNo) updateVis(room);
      room.vis.sees[seat].add(seat);
      return step(room);
    }

    case 'respond': {
      if (!S || S.phase !== 'offer' || !S.offer || S.offer.to !== seat) return;
      if (msg.accept && !E.canAcceptSvara(S)) return err('Погодитися не можна: гравець, який відклав карти, має таку саму руку.');
      E.respondSvara(S, !!msg.accept);
      room.actorKey = null;
      return step(room);
    }

    case 'sjoin': case 'spass': {
      if (!S || S.phase !== 'svara' || seat === null) return;
      if (t === 'sjoin') { if (room.pendingJoin.has(seat) || !E.svaraJoin(S, seat)) return err('Вступити у свару не вийшло.'); }
      else E.svaraPass(S, seat);
      return step(room);
    }

    case 'samovar': {
      if (!S || S.phase !== 'handover' || seat === null) return;
      if (!E.canSamovar(S, seat)) return err('Самовар недоступний.');
      room.ready.clear();
      E.samovar(S, seat);
      room.actorKey = null;
      clearTimer(room);
      return step(room);
    }

    case 'next': {
      if (!S || S.phase !== 'handover' || seat === null) return;
      room.ready.add(seat);
      return step(room);
    }

    case 'rebuy': {
      if (!S || seat === null) return;
      const p = S.players[seat];
      const v = int(msg.amount);
      if (!(v >= 1 && v <= 10000000)) return err('Невірна сума.');
      if (p.inHand && !p.folded && S.phase !== 'handover') return err('Поповнити можна, коли ви не в роздачі.');
      if (!(p.out && !p.sittingOut) && p.chips >= S.ante) return err('Фішок ще вистачає.');
      E.rebuy(S, seat, v);
      if (p.sittingOut) p.out = true;
      return step(room);
    }

    case 'sitout': {
      if (seat === null) return;
      m.sitOut = !!msg.on;
      room.actorKey = null;
      addLog(room, m.name + (m.sitOut ? ' відходить від столу.' : ' повертається за стіл.'), 'sys');
      return step(room);
    }
  }
}

/* ---------- WebSocket ---------- */
// WebSocket на окремому шляху /ws: так його не перехоплюють статичні файли на хостингу (Netlify)
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16384 });
wss.on('connection', (ws) => {
  ws.room = null; ws.token = null; ws.bucket = 40; ws.at = Date.now();
  ws.on('message', (data) => {
    // простий захист від засмічення: до 40 повідомлень, відновлюється 8 за секунду
    const now = Date.now();
    ws.bucket = Math.min(40, ws.bucket + ((now - ws.at) / 1000) * 8); ws.at = now;
    if (ws.bucket < 1) return;
    let msg;
    try { msg = JSON.parse(data); } catch (e) { ws.bucket -= 1; return; }
    ws.bucket -= msg && msg.t === 'vsig' ? 0.25 : 1; // сигнали голосу (ICE) йдуть пачками
    if (!msg || typeof msg !== 'object') return;
    try { handle(ws, msg); } catch (e) { console.error('Помилка обробки', e); send(ws, { t: 'error', msg: 'Помилка сервера.' }); }
  });
  ws.on('close', () => {
    const room = ws.room;
    if (!room) return;
    const m = room.members.get(ws.token);
    if (m && m.ws === ws) {
      m.ws = null; m.connected = false; m.discAt = Date.now();
      if (m.voice) { m.voice = false; voiceUpdate(room, null); }
      room.actorKey = null;
      step(room);
    }
  });
});

// Прибирання покинутих столів
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    const anyone = [...room.members.values()].some((m) => m.connected);
    if (!anyone && now - room.lastActive > ROOM_IDLE) { clearTimer(room); rooms.delete(code); }
  }
}, 60000).unref();

// Перезапуск чи нове розгортання: просимо клієнтів одразу перепідключитися
function shutdown() {
  for (const ws of wss.clients) { try { ws.close(1012, 'Server restarting'); } catch (e) { /* уже закрито */ } }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}

function start(port) {
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  server.listen(port || PORT, () => console.log('Сека онлайн ' + VERSION + ' працює на порту ' + (port || PORT)));
}

if (require.main === module) start();
module.exports = { server, rooms, wss, start };
