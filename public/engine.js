/* Рушій гри «Сека» (Тринька). Чиста логіка без DOM. */
(function (root) {
  'use strict';

  const SUITS = ['♠', '♥', '♦', '♣'];
  const LABEL = { 6: '6', 7: '7', 8: '8', 9: '9', 10: '10', 11: 'В', 12: 'Д', 13: 'К', 14: 'Т' };

  function makeDeck() {
    const d = [];
    for (const s of SUITS) for (let r = 6; r <= 14; r++) d.push({ s, r });
    return d;
  }

  function shuffle(a, rng) {
    rng = rng || Math.random;
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  // Джокери (лише 2): дама пік і король хрести
  const isJoker = (c) => (c.s === '♠' && c.r === 12) || (c.s === '♣' && c.r === 13);
  // Очки карти: туз 11, король/дама/валет/десятка 10, решта за номіналом
  const pts = (c) => (c.r === 14 ? 11 : c.r >= 10 ? 10 : c.r);

  /**
   * Оцінка руки з трьох карт.
   * strength — число для порівняння: 36 три шістки, 33 три тузи,
   * 32/31 максимальна масть, далі звичайні очки.
   */
  function evaluate(hand, opt) {
    const twoAces = !opt || opt.twoAces !== false;
    const jokers = hand.filter(isJoker);
    const norm = hand.filter((c) => !isJoker(c));

    // Шістки: усі не-джокери шістки. Чисті три шістки (без джокерів) сильніші за шістки з джокерами,
    // хоча очок у обох по 36. Те саме для тузів (по 33).
    if (norm.every((c) => c.r === 6)) {
      return jokers.length === 0
        ? { strength: 36.2, points: 36, kind: 'sixes', label: 'Три шістки' }
        : { strength: 36.1, points: 36, kind: 'sixes', label: 'Шістки з джокерами' };
    }
    if (norm.every((c) => c.r === 14)) {
      return jokers.length === 0
        ? { strength: 33.2, points: 33, kind: 'aces', label: 'Три тузи' }
        : { strength: 33.1, points: 33, kind: 'aces', label: 'Тузи з джокерами' };
    }

    let best = 0, bestCnt = 1;
    for (const s of SUITS) {
      let sum = 11 * jokers.length, cnt = jokers.length;
      for (const c of norm) if (c.s === s) { sum += pts(c); cnt++; }
      if (sum > best) { best = sum; bestCnt = cnt; }
    }

    if (twoAces && jokers.length === 0 && norm.filter((c) => c.r === 14).length === 2 && best < 22) {
      return { strength: 22, points: 22, kind: 'twoaces', label: 'Два тузи' };
    }

    const label = best >= 31 ? 'Максимальна масть' : bestCnt >= 2 ? 'Масть' : 'Старша карта';
    return { strength: best, points: best, kind: 'points', label };
  }

  /* ---------- Стан гри ---------- */

  function log(S, text, kind) {
    S.logSeq = (S.logSeq || 0) + 1;
    S.log.push({ t: text, k: kind || '', d: S.dealNo, n: S.logSeq });
    if (S.log.length > 120) S.log.shift();
  }

  function remaining(S) {
    return S.players.filter((p) => p.inHand && !p.folded);
  }

  function nextIn(S, from) {
    const n = S.players.length;
    for (let k = 1; k <= n; k++) {
      const p = S.players[(from + k) % n];
      if (p.inHand && !p.folded) return p.id;
    }
    return -1;
  }

  function nextAlive(S, from) {
    const n = S.players.length;
    for (let k = 1; k <= n; k++) {
      const p = S.players[(from + k) % n];
      if (!p.out) return p.id;
    }
    return from;
  }

  function newGame(cfg) {
    const rng = cfg.rng || Math.random;
    const S = {
      ante: cfg.ante,
      twoAces: cfg.twoAces !== false,
      rng,
      // empty: порожнє місце за столом (онлайн-гра): не грає, доки хтось не сяде
      players: cfg.players.map((p, i) => ({
        id: i, name: p.empty ? '' : p.name, human: !!p.human, persona: p.persona || null, empty: !!p.empty,
        chips: p.empty ? 0 : cfg.chips, out: !!p.empty, hand: [], inHand: false, folded: false,
        acted: false, looked: false, dark: false, paid: 0, turns: 0, last: '', svaraAsked: false, allIn: false, claim: null, outBy: '', lostTo: null
      })),
      pot: 0, level: cfg.ante, raised: false,
      dealer: 0,
      turn: 0, phase: 'betting', handNo: 0, dealNo: 0,
      log: [], result: null, svara: null, reveal: [], opened: [], endShown: []
    };
    const seated = S.players.filter((p) => !p.empty);
    S.dealer = seated[Math.floor(rng() * seated.length)].id;
    S.total = seated.length * cfg.chips;
    S.multi = !!cfg.multi; // онлайн: журнал спільний, тому без чужих очок
    startHand(S);
    return S;
  }

  function startHand(S, part) {
    const ps = S.players;
    S.dealNo++;
    ps.forEach((p) => {
      p.hand = []; p.inHand = false; p.folded = false; p.acted = false;
      p.looked = false; p.dark = false; p.paid = 0; p.turns = 0; p.last = ''; p.svaraAsked = false; p.allIn = false;
      p.claim = null; p.outBy = ''; p.lostTo = null; // lostTo: кому програв звірку (його карти гравець бачить до кінця роздачі)
      // claim: сила руки того, хто відклав карти при рівній звірці
    });
    S.carry = S.pot; // гроші, що вже лежали на столі до цієї роздачі (свара)
    if (!part) {
      if (S.pendingAnte) {
        S.ante = S.pendingAnte;
        S.pendingAnte = null;
        log(S, 'Базова ставка тепер ' + S.ante + '.', 'sys');
      }
      S.handNo++;
      ps.forEach((p) => {
        if (!p.out && p.chips < S.ante) {
          p.out = true;
          log(S, (p.human && p.name === 'Ви' ? 'У вас не лишилось' : p.name + ': не лишилось') + ' фішок на базову ставку.', 'sys');
        }
      });
      part = ps.filter((p) => !p.out).map((p) => p.id);
      const humanOut = ps.some((p) => p.human && p.out);
      if (humanOut || part.length < 2) {
        S.phase = 'gameover';
        S.result = { type: 'gameover', won: !humanOut && part.length === 1 };
        S.reveal = [];
        return;
      }
      for (const id of part) {
        ps[id].chips -= S.ante;
        ps[id].paid += S.ante;
        S.pot += S.ante;
      }
      log(S, 'Роздача №' + S.handNo + '. Усі вносять по ' + S.ante + ', у банку ' + S.pot + '.', 'sys');
    } else {
      log(S, 'Розіграш свари. У банку ' + S.pot + '.', 'sys');
    }

    const deck = shuffle(makeDeck(), S.rng);
    for (const id of part) {
      ps[id].inHand = true;
      ps[id].hand = [deck.pop(), deck.pop(), deck.pop()];
    }
    S.level = S.ante;
    S.raised = false;
    S.bet = false; // чи хтось уже ставив у цій роздачі (після базової)
    S.phase = 'betting';
    S.compare = null;
    S.evals = {};
    S.result = null;
    S.svara = null;
    S.afterDecline = null;
    S.reveal = [];
    S.endShown = [];
    S.opened = []; // чиї карти відкривали у звірці чи ва-банку: після роздачі їх бачать усі
    S.turn = nextIn(S, S.dealer);
    beginTurn(S);
  }

  function beginTurn(S) {
    const p = S.players[S.turn];
    // «Темний» лишається темним до свого наступного ходу: тоді він відкриває карти або пасує
    void p;
  }

  // Гравець праворуч: той, хто ходив перед вами (ходи йдуть за годинниковою стрілкою)
  function prevIn(S, from) {
    const n = S.players.length;
    for (let k = 1; k <= n; k++) {
      const p = S.players[(from - k + n * 2) % n];
      if (p.inHand && !p.folded) return p.id;
    }
    return -1;
  }

  // Звірити можна лише гравця праворуч: після першого кола або коли лишилось двоє.
  // «Темний» не зобов'язаний показувати карти, поки сам не подивиться.
  function canOpen(S, p) {
    const rem = remaining(S);
    const tid = prevIn(S, p.id);
    if (tid < 0 || tid === p.id) return false;
    if (S.players[tid].dark) return false;
    if (rem.length === 2) return true;
    return rem.every((q) => q.acted);
  }

  function getLegal(S) {
    const p = S.players[S.turn];
    const L = S.level, A = S.ante;
    const out = { fold: true };
    if (S.afterDecline === p.id) {
      // Суперник відмовив у сварі: той, хто пропонував, ще може підняти ставку або лишити як є
      out.keep = true;
      if (p.chips >= L + A) out.raise = { min: L + A, max: p.chips };
      out.target = prevIn(S, p.id);
      return out;
    }
    if (!p.looked) {
      out.look = true;
      // Втемну — лише першим ходом (на першому колі) і один раз: ставка не менша за ставку кола,
      // наступний платить удвічі більше. Той, хто здає, втемну не грає.
      // Хто вже зіграв утемну, на наступному ході має відкрити карти (або спасувати).
      const canDark = p.id !== S.dealer && !p.acted;
      out.dark = canDark && p.chips >= L ? { min: L, max: p.chips } : null;
      // Пропустити хід безкоштовно можна лише першим ходом і поки ніхто не поставив
      out.check = canDark && !p.acted && !S.bet;
    } else if (p.chips < L) {
      out.allIn = true;
    } else {
      out.call = true;
      if (p.chips >= L + A) out.raise = { min: L + A, max: p.chips };
      out.open = canOpen(S, p);
    }
    // Коли лишилось двоє, до звіряння карт можна запропонувати свару (раз за роздачу)
    // Свару пропонують, коли лишилось двоє, раз за роздачу; пропозиція коштує ставку кола
    out.svara = remaining(S).length === 2 && !p.svaraAsked && p.chips >= L;
    out.target = prevIn(S, p.id);
    return out;
  }

  function pay(S, p, x) {
    x = Math.max(0, Math.min(Math.round(x), p.chips));
    p.chips -= x; p.paid += x; S.pot += x;
    if (x > 0) S.bet = true;
    if (p.chips === 0) p.allIn = true;
    return x;
  }

  // «Ви підтримуєте» лише коли ім'я не задане; з власним іменем журнал пише «Андрій підтримує»
  const you = (p) => p.human && p.name === 'Ви';
  const verb = (p, a, b) => (you(p) ? b : a);

  // Гравець відкрив хоча б одну свою карту: відтепер він «світлий»
  function peek(S, id) {
    const p = S.players[id];
    if ((S.phase !== 'betting' && S.phase !== 'offer') || !p.inHand || p.folded) return false;
    p.looked = true;
    p.dark = false;
    return true;
  }

  function act(S, a) {
    if (S.phase !== 'betting') return false;
    const p = S.players[S.turn];
    const leg = getLegal(S);
    const L = S.level;
    const wasDecline = S.afterDecline === p.id;
    if (wasDecline) {
      if (a.type !== 'keep' && a.type !== 'raise' && a.type !== 'fold') return false;
      if (a.type === 'raise') { const r = Math.round(a.amount); if (!leg.raise || !(r >= leg.raise.min && r <= leg.raise.max)) return false; }
      S.afterDecline = null;
      if (a.type === 'keep') {
        p.last = 'лишає ставку';
        log(S, p.name + ' ' + verb(p, 'лишає', 'лишаєте') + ' ставку ' + L + ' після відмови у сварі.', 'sys');
        return after(S);
      }
    }

    switch (a.type) {
      case 'look':
        if (!leg.look) return false;
        // подивився карти — більше не «темний»: наступний гравець може його звірити
        p.looked = true; p.dark = false;
        return true;

      case 'fold':
        p.folded = true; p.last = 'пас'; p.outBy = 'fold';
        log(S, p.name + ' ' + verb(p, 'пасує', 'пасуєте') + '.', 'fold');
        return after(S);

      case 'check':
        if (!leg.check) return false;
        p.acted = true; p.dark = true; p.turns++; p.last = 'втемну · пропуск';
        log(S, p.name + ' ' + verb(p, 'іде', 'йдете') + ' втемну і ' + verb(p, 'пропускає', 'пропускаєте') + ' хід.', 'dark');
        return after(S);

      case 'dark': {
        const x = Math.round(a.amount);
        if (!leg.dark || !(x >= leg.dark.min && x <= leg.dark.max)) return false;
        pay(S, p, x);
        // Наступний гравець (світлий чи темний) має поставити вдвічі більше за темну ставку
        S.level = 2 * x;
        S.raised = true;
        let txt = p.name + ' ' + verb(p, 'ставить', 'ставите') + ' втемну ' + x + '. Далі ставка ' + S.level;
        p.acted = true; p.dark = true; p.turns++; p.last = 'втемну ' + x;
        log(S, txt + '.', 'dark');
        return after(S);
      }

      case 'call':
        if (!leg.call) return false;
        pay(S, p, L);
        p.acted = true; p.turns++; p.last = 'підтримує ' + L;
        log(S, p.name + ' ' + verb(p, 'підтримує', 'підтримуєте') + ' ' + L + '.', 'call');
        return after(S);

      case 'raise': {
        const r = Math.round(a.amount);
        if (!leg.raise || !(r >= leg.raise.min && r <= leg.raise.max)) return false;
        pay(S, p, r);
        S.level = r; S.raised = true;
        p.acted = true; p.turns++; p.last = 'піднімає до ' + r;
        log(S, p.name + ' ' + verb(p, 'піднімає', 'піднімаєте') + ' до ' + r + '.', 'raise');
        return after(S);
      }

      case 'svara': {
        if (!leg.svara) return false;
        const opp = remaining(S).find((q) => q !== p);
        // за пропозицію гравець ставить поточну ставку кола; це його хід
        const paid = pay(S, p, L);
        p.svaraAsked = true; p.acted = true; p.turns++; p.last = 'свара · ' + paid;
        S.offer = { from: p.id, to: opp.id, paid };
        S.phase = 'offer';
        log(S, p.name + ' ' + verb(p, 'ставить', 'ставите') + ' ' + paid + ' і ' + verb(p, 'пропонує', 'пропонуєте') + ' свару гравцю ' + opp.name +
          ': нова роздача з банком ' + S.pot + ', карти не відкриваються.', 'svara');
        return true; // далі відповідає суперник
      }

      case 'allin': {
        // Ва-банк: гравець ставить усі фішки й показує карти всім, хто ще в грі.
        // Найсильніший — забирає банк (свою частку); слабший — вибуває; порівну — як при звірці.
        if (!leg.allIn) return false;
        const paid = pay(S, p, L);
        p.acted = true; p.turns++; p.looked = true; p.dark = false;
        const others = remaining(S).filter((q) => q !== p);
        const ep = evaluate(p.hand, { twoAces: S.twoAces });
        S.evals = {}; S.evals[p.id] = ep;
        others.forEach((q) => { S.evals[q.id] = evaluate(q.hand, { twoAces: S.twoAces }); });
        const best = Math.max(...others.map((q) => S.evals[q.id].strength));
        const hum = p.human || others.some((q) => q.human);
        S.compare = { from: p.id, to: -1, loser: -1, tie: false, hum, allIn: true };
        let txt = p.name + ' ' + verb(p, 'іде', 'йдете') + ' ва-банк' + (paid ? ' (' + paid + ')' : ', фішок більше немає,') + ' і ' + verb(p, 'показує', 'показуєте') +
          ' карти всім: ' + ep.label + ' ' + ep.points + '.';
        markOpened(S, [p.id]);
        if (ep.strength > best) {
          markOpened(S, others.map((q) => q.id));
          others.forEach((q) => { q.folded = true; q.outBy = 'compare'; q.last = 'скинув'; q.lostTo = { id: p.id, how: 'allin' }; });
          txt += ' Ні в кого немає більше.';
          log(S, txt, 'open');
          winByFold(S, p, true);
          if (S.phase === 'handover') S.reveal = [p.id];
          return true;
        }
        if (ep.strength === best) {
          const equal = others.filter((q) => S.evals[q.id].strength === best);
          markOpened(S, equal.map((q) => q.id));
          S.compare.equal = equal.map((q) => q.id); // їхні карти бачить той, хто йшов ва-банк
          if (others.length === 1) {
            txt += ' Порівну!';
            log(S, txt, 'svara');
            startSvara(S, [p.id, others[0].id], ep);
            return true;
          }
          p.folded = true; p.claim = ep.strength; p.outBy = 'tie'; p.last = 'відклав карти';
          p.lostTo = { id: equal[0].id, how: 'tie' };
          txt += ' Є така сама рука: ' + p.name + ' ' + verb(p, 'відкладає', 'відкладаєте') + ' карти. Якщо в кінці переможе така сама рука, буде свара.';
          log(S, txt, 'open');
          return after(S, true);
        }
        p.folded = true; p.outBy = 'compare'; p.last = 'вибув';
        const beat = others.filter((q) => S.evals[q.id].strength > ep.strength);
        S.compare.beat = beat.map((q) => q.id);
        markOpened(S, S.compare.beat);
        const top = beat.reduce((a, q) => (S.evals[q.id].strength > S.evals[a.id].strength ? q : a), beat[0]);
        p.lostTo = { id: top.id, how: 'allin' };
        txt += ' Сильніші карти: ' + beat.map((q) => q.name + (p.human ? ' (' + S.evals[q.id].label + ' ' + S.evals[q.id].points + ')' : '')).join(', ') +
          '. ' + p.name + ' ' + verb(p, 'вибуває', 'вибуваєте') + ', гра триває без ' + (you(p) ? 'вас' : 'нього') + '.';
        log(S, txt, 'fold');
        return after(S, true);
      }

      case 'open': {
        if (!leg.open) return false;
        const t = S.players[prevIn(S, p.id)];
        const paid = pay(S, p, L);
        p.acted = true; p.turns++; p.last = 'звіряє';
        t.looked = true; t.dark = false; // кого звіряють, той показує карти
        const ea = evaluate(p.hand, { twoAces: S.twoAces });
        const eb = evaluate(t.hand, { twoAces: S.twoAces });
        S.evals = {}; S.evals[p.id] = ea; S.evals[t.id] = eb;
        markOpened(S, [p.id, t.id]);
        const hum = p.human || t.human;
        let txt = p.name + ' ' + verb(p, 'звіряє', 'звіряєте') + ' карти з гравцем ' + t.name + ' (' + paid + ').';
        if (hum) txt += ' ' + p.name + ': ' + ea.label + ' ' + ea.points + '. ' + t.name + ': ' + eb.label + ' ' + eb.points + '.';
        const tie = ea.strength === eb.strength;
        if (tie && remaining(S).length === 2) {
          // порівну, а більше нікого в грі: свара між ними і всіма, хто раніше відклав карти з такою самою рукою
          txt += ' Порівну!';
          log(S, txt, 'svara');
          startSvara(S, [p.id, t.id], ea);
          S.compare = { from: p.id, to: t.id, loser: -1, tie: true, hum };
          return true;
        }
        if (tie) {
          // порівну, але в грі є ще гравці: той, хто звіряв, відкладає карти і чекає.
          // Якщо в кінці переможе така сама рука, буде свара і він у ній безкоштовно.
          p.folded = true; p.claim = ea.strength; p.outBy = 'tie'; p.last = 'відклав карти';
          p.lostTo = { id: t.id, how: 'tie' };
          S.compare = { from: p.id, to: t.id, loser: p.id, tie: true, hum };
          txt += ' Порівну: ' + p.name + ' ' + verb(p, 'відкладає', 'відкладаєте') + ' карти, гру продовжує ' + t.name +
            '. Якщо в кінці переможе така сама рука, буде свара.';
          log(S, txt, 'open');
          return after(S, true);
        }
        const loser = ea.strength > eb.strength ? t : p;
        loser.folded = true; loser.last = 'скинув'; loser.outBy = 'compare';
        loser.lostTo = { id: loser === t ? p.id : t.id, how: 'compare' };
        S.compare = { from: p.id, to: t.id, loser: loser.id, tie: false, hum };
        txt += ' ' + loser.name + ' ' + verb(loser, 'скидає', 'скидаєте') + ' карти.';
        log(S, txt, 'open');
        return after(S, true);
      }
    }
    return false;
  }

  function after(S, viaCompare) {
    const rem = remaining(S);
    if (rem.length === 1) { winByFold(S, rem[0], viaCompare); return true; }
    S.turn = nextIn(S, S.turn);
    beginTurn(S);
    return true;
  }

  // Виплата банку. Якщо переможець пішов ва-банк (вніс менше за інших), він забирає з кожного
  // не більше, ніж вніс сам. Решта — побічний банк: його забирає найсильніша рука серед тих,
  // хто ставив більше й не пасував сам (програв звірку або відклав карти). Якщо таких немає,
  // зайве повертається тим, хто його вніс.
  function award(S, w) {
    let amount = S.pot;
    if (w.allIn) {
      const ps = S.players.filter((q) => q.paid > 0 || q === w);
      const contender = (q) => q === w || (q.inHand && q.outBy !== 'fold' && q.hand.length === 3);
      const rank = (q) => (q === w ? Infinity : evaluate(q.hand, { twoAces: S.twoAces }).strength);
      const caps = [...new Set(ps.filter((q) => contender(q) && (q.allIn || q === w)).map((q) => q.paid))].sort((x, y) => x - y);
      caps.push(Infinity);
      let prev = 0, mine = S.carry || 0;
      for (const cap of caps) {
        let layer = 0;
        for (const q of ps) layer += Math.max(0, Math.min(q.paid, cap) - prev);
        if (layer <= 0) { prev = cap; continue; }
        const cont = ps.filter((q) => contender(q) && q.paid > prev);
        if (cont.includes(w)) { mine += layer; prev = cap; continue; }
        if (cont.length) {
          const best = Math.max(...cont.map(rank));
          const ws = cont.filter((q) => rank(q) === best);
          const share = Math.floor(layer / ws.length);
          ws.forEach((q, i) => { q.chips += share + (i === 0 ? layer - share * ws.length : 0); });
          log(S, (ws.length > 1 ? ws.map((q) => q.name).join(' і ') + ' ділять' : ws[0].name + ' ' + verb(ws[0], 'забирає', 'забираєте')) +
            ' побічний банк ' + layer + ' (ставки понад фішки гравця ' + w.name + '): найсильніші карти серед тих, хто ставив більше і не пасував.', 'sys');
        } else {
          for (const q of ps) {
            const x = Math.max(0, Math.min(q.paid, cap) - prev);
            if (x) { q.chips += x; log(S, q.name + ' ' + verb(q, 'отримує', 'отримуєте') + ' назад ' + x + ': ставка перевищувала фішки гравця ' + w.name + '.', 'sys'); }
          }
        }
        prev = cap;
      }
      amount = mine;
    }
    w.chips += amount;
    S.pot = 0;
    return amount;
  }

  function markOpened(S, ids) {
    S.opened = S.opened || [];
    ids.forEach((id) => { if (!S.opened.includes(id)) S.opened.push(id); });
  }

  const cardText = (c) => LABEL[c.r] + c.s;

  // Роздача скінчилася: карти, які відкривали у звірках і ва-банку, тепер бачать усі.
  // except: хто в сварі за згодою (вони домовилися карти не показувати).
  function openAtEnd(S, except) {
    const ids = (S.opened || []).filter((id) => !(except || []).includes(id) && S.players[id].hand.length === 3);
    S.endShown = ids;
    if (!ids.length) return;
    log(S, 'Карти зі звірок: ' + ids.map((id) => {
      const q = S.players[id], e = evaluate(q.hand, { twoAces: S.twoAces });
      return q.name + ' — ' + q.hand.map(cardText).join(' ') + ' (' + e.label.toLowerCase() + ', ' + e.points + ')';
    }).join('; ') + '.', 'open');
  }

  function winByFold(S, w, viaCompare) {
    // Хтось раніше відклав карти з такою самою рукою, як у переможця: свара
    const ew = evaluate(w.hand, { twoAces: S.twoAces });
    if (S.players.some((q) => q.claim === ew.strength)) {
      log(S, w.name + ' ' + verb(w, 'лишається', 'лишаєтесь') + ' в грі сам, але раніше хтось відклав карти з такою самою рукою.', 'svara');
      startSvara(S, [w.id], ew);
      return;
    }
    const amount = award(S, w);
    S.result = { type: 'fold', winners: [w.id], amount, viaCompare: !!viaCompare };
    S.reveal = [];
    if (!viaCompare) S.evals = {};
    S.phase = 'handover';
    log(S, w.name + ' ' + verb(w, 'забирає', 'забираєте') + ' банк ' + amount + (viaCompare ? ': виграно звірку.' : ': решта спасували.'), 'win');
    openAtEnd(S);
  }

  /* ---------- Свара ---------- */

  // Свара після рівної звірки: грають безкоштовно ці гравці і всі, хто раніше відклав карти з такою самою силою руки
  function startSvara(S, ids, ev) {
    const set = new Set(ids);
    S.players.forEach((q) => { if (q.claim === ev.strength) set.add(q.id); });
    const tied = [...set].sort((x, y) => x - y);
    tied.forEach((id) => { S.evals[id] = evaluate(S.players[id].hand, { twoAces: S.twoAces }); });
    S.reveal = tied.some((id) => S.players[id].human) ? tied : [];
    S.result = { type: 'svara', tied, evals: S.evals, points: ev.points };
    S.svara = { tied, joined: [], passed: [], cost: Math.floor(S.pot / 2) };
    S.phase = 'svara';
    log(S, 'Свара' + (tied.length > 2 ? ' на ' + tied.length : '') + ': ' + tied.map((id) => S.players[id].name).join(', ') +
      (S.multi ? '' : ' (по ' + ev.points + ')') + '. Банк ' + S.pot + ' лишається на столі, решта може вступити за ' + S.svara.cost + '.', 'svara');
    openAtEnd(S);
  }

  function svaraCandidates(S) {
    const sv = S.svara;
    if (!sv || sv.cost <= 0) return [];
    return S.players.filter((p) =>
      !p.out && !sv.tied.includes(p.id) && !sv.joined.includes(p.id) &&
      !sv.passed.includes(p.id) && p.chips >= sv.cost);
  }

  function svaraJoin(S, id) {
    const sv = S.svara, p = S.players[id];
    if (!sv || !svaraCandidates(S).includes(p)) return false;
    p.chips -= sv.cost; S.pot += sv.cost; sv.joined.push(id);
    log(S, p.name + ' ' + verb(p, 'вступає', 'вступаєте') + ' у свару, вносить ' + sv.cost + '.', 'svara');
    return true;
  }

  function svaraPass(S, id) {
    const sv = S.svara;
    if (!sv || sv.passed.includes(id)) return false;
    sv.passed.push(id);
    return true;
  }

  function svaraStart(S) {
    if (S.phase !== 'svara') return false;
    const part = S.svara.tied.concat(S.svara.joined).sort((a, b) => a - b);
    if (part.length < 2) {
      // Ніхто не вступив у свару, яку оголосили після перемоги: банк іде переможцю
      const w = S.players[part[0]], sam = !!S.svara.samovar;
      const amount = award(S, w);
      S.result = { type: 'fold', winners: [w.id], amount };
      S.reveal = [];
      S.evals = {};
      S.svara = null;
      S.phase = 'handover';
      log(S, (sam ? 'Ніхто не вступив у Самовар. ' : 'Ніхто не вступив у свару. ') + w.name + ' ' + verb(w, 'забирає', 'забираєте') + ' банк ' + amount + '.', 'win');
      return true;
    }
    startHand(S, part);
    return true;
  }

  // Відповідь на пропозицію свари. Згода: карти не відкриваються, банк лишається на столі,
  // двоє грають нову роздачу безкоштовно, решта може вступити за половину банку.
  // Відмова: торги тривають, хід лишається в того, хто пропонував.
  // Той, чия рука дорівнює руці гравця, що вже відклав карти (рівна звірка), не може сам погодитися на свару:
  // відкладені карти вже «в грі» проти нього, тож свару на двох йому не віддадуть
  function canAcceptSvara(S) {
    if (S.phase !== 'offer' || !S.offer) return false;
    const t = S.players[S.offer.to];
    const st = evaluate(t.hand, { twoAces: S.twoAces }).strength;
    return !S.players.some((q) => q.id !== t.id && q.folded && q.claim !== null && q.claim === st);
  }

  function respondSvara(S, accept) {
    if (S.phase !== 'offer' || !S.offer) return false;
    if (accept && !canAcceptSvara(S)) return false;
    const f = S.players[S.offer.from], t = S.players[S.offer.to];
    S.offer = null;
    if (!accept) {
      // відмова: ставка того, хто пропонував, лишається в банку, хід переходить до того, хто відмовив
      S.phase = 'betting';
      log(S, t.name + ' ' + verb(t, 'відхиляє', 'відхиляєте') + ' свару. ' + (you(f) ? 'Ви можете' : f.name + ' може') + ' підняти ставку, а потім ходить ' + (you(t) ? 'ви' : t.name) + '.', 'sys');
      // той, хто пропонував, ще може підняти ставку (або лишити як є), потім ходить той, хто відмовив
      S.turn = f.id;
      S.afterDecline = f.id;
      return true;
    }
    const tied = [f.id, t.id].sort((x, y) => x - y);
    S.reveal = [];
    S.evals = {};
    S.result = { type: 'svara', proposed: true, tied, evals: {}, points: 0 };
    S.svara = { tied, joined: [], passed: [], cost: Math.floor(S.pot / 2) };
    S.phase = 'svara';
    log(S, t.name + ' ' + verb(t, 'погоджується', 'погоджуєтесь') + ' на свару. Карти не звіряють, банк ' + S.pot + ' лишається на столі.', 'svara');
    openAtEnd(S, tied);
    return true;
  }

  // Змінити базову ставку в будь-який момент: набирає чинності з наступної роздачі
  function setAnte(S, v) {
    v = Math.round(Number(v));
    if (!(v >= 1) || v > 100000) return false;
    S.pendingAnte = v === S.ante ? null : v;
    return true;
  }

  // Самовар: переможець роздачі замість того, щоб забрати виграш, лишає весь банк на столі й розігрує його.
  // Вступ інших: повна сума банку на момент оголошення (рішення користувача) задає S.svara.cost.
  function canSamovar(S, id) {
    const r = S.result, p = S.players[id];
    return S.phase === 'handover' && !!r && r.type === 'fold' && r.winners[0] === id && r.amount > 0 && !!p && p.chips >= r.amount;
  }

  function samovar(S, id) {
    if (!canSamovar(S, id)) return false;
    const w = S.players[id], amount = S.result.amount;
    w.chips -= amount; S.pot += amount;
    S.players.forEach((p) => { p.paid = 0; p.allIn = false; p.claim = null; });
    S.carry = S.pot;
    S.reveal = []; S.evals = {};
    S.result = { type: 'svara', samovar: true, tied: [id], evals: {}, points: 0 };
    S.svara = { tied: [id], joined: [], passed: [], cost: S.pot, samovar: true };
    S.phase = 'svara';
    log(S, w.name + ' ' + verb(w, 'оголошує', 'оголошуєте') + ' Самовар: виграш ' + amount + ' лишається на столі, банк ' + S.pot + '. Решта може вступити за ' + S.svara.cost + '.', 'svara');
    return true;
  }

  function nextHand(S) {
    if (S.phase !== 'handover') return false;
    S.dealer = nextAlive(S, S.dealer);
    startHand(S);
    return true;
  }

  // Поповнити фішки гравцю, який вибув (або має замало на базову ставку)
  function rebuy(S, id, amount) {
    const p = S.players[id];
    amount = Math.round(Number(amount));
    if (!(amount > 0) || amount > 10000000) return false;
    p.chips += amount; p.out = false;
    S.total = (S.total || 0) + amount;
    log(S, p.name + ' ' + verb(p, 'поповнює', 'поповнюєте') + ' фішки на ' + amount + '.', 'sys');
    return true;
  }

  // Продовжити гру після «кінця» (наприклад, після поповнення фішок)
  function resume(S) {
    if (S.phase !== 'gameover') return false;
    S.dealer = nextAlive(S, S.dealer);
    startHand(S);
    return S.phase !== 'gameover';
  }

  const api = {
    SUITS, LABEL, makeDeck, shuffle, isJoker, pts, evaluate,
    newGame, startHand, act, peek, getLegal, canOpen, remaining, rightOf: prevIn,
    canAcceptSvara, svaraCandidates, svaraJoin, svaraPass, svaraStart, canSamovar, samovar, nextHand, respondSvara, setAnte, rebuy, resume
  };
  root.Seka = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
