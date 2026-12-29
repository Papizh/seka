/* Боти для «Секи»: оцінюють шанс виграшу методом Монте-Карло і діють відповідно до характеру. */
(function (root) {
  'use strict';
  const E = root.Seka || (typeof require !== 'undefined' ? require('./engine.js') : null);

  // tight — вимогливість до руки, aggr — схильність піднімати, bluff — блеф,
  // dark — шанс піти втемну, open — схильність розкриватись, join — вступ у свару
  const PERSONAS = [
    { name: 'Остап',   tag: 'Обережний',  tight: 1.25, aggr: 0.7, bluff: 0.02, dark: 0.03, open: 1.2, join: 0.10 },
    { name: 'Марічка', tag: 'Розважлива', tight: 1.0,  aggr: 1.0, bluff: 0.05, dark: 0.08, open: 1.0, join: 0.25 },
    { name: 'Грицько', tag: 'Азартний',   tight: 0.8,  aggr: 1.4, bluff: 0.12, dark: 0.22, open: 0.9, join: 0.45 },
    { name: 'Соломія', tag: 'Блеферка',   tight: 0.95, aggr: 1.2, bluff: 0.22, dark: 0.12, open: 0.8, join: 0.35 },
    { name: 'Данило',  tag: 'Хитрий',     tight: 1.1,  aggr: 0.9, bluff: 0.08, dark: 0.15, open: 1.1, join: 0.20 },
    { name: 'Оксана',  tag: 'Напориста',  tight: 0.9,  aggr: 1.3, bluff: 0.10, dark: 0.10, open: 1.0, join: 0.30 },
    { name: 'Тарас',   tag: 'Спокійний',  tight: 1.15, aggr: 0.85, bluff: 0.04, dark: 0.05, open: 1.15, join: 0.15 },
    { name: 'Ярина',   tag: 'Смілива',    tight: 0.85, aggr: 1.25, bluff: 0.15, dark: 0.18, open: 0.9, join: 0.40 },
    { name: 'Богдан',  tag: 'Точний',     tight: 1.05, aggr: 1.05, bluff: 0.06, dark: 0.07, open: 1.05, join: 0.22 }
  ];

  function winProb(S, hand, nOpp, samples, tieShare) {
    const known = new Set(hand.map((c) => c.s + c.r));
    const unseen = E.makeDeck().filter((c) => !known.has(c.s + c.r));
    const mine = E.evaluate(hand, { twoAces: S.twoAces }).strength;
    const n = unseen.length, need = 3 * nOpp;
    let score = 0;
    for (let k = 0; k < samples; k++) {
      for (let i = 0; i < need; i++) {
        const j = i + Math.floor(S.rng() * (n - i));
        const t = unseen[i]; unseen[i] = unseen[j]; unseen[j] = t;
      }
      let best = -1, ties = 0;
      for (let o = 0; o < nOpp; o++) {
        const st = E.evaluate(unseen.slice(o * 3, o * 3 + 3), { twoAces: S.twoAces }).strength;
        if (st > best) { best = st; ties = 1; } else if (st === best) ties++;
      }
      if (mine > best) score += 1;
      else if (mine === best) score += tieShare === undefined ? 1 / (ties + 1) : tieShare;
    }
    return score / samples;
  }

  function decide(S, id) {
    const p = S.players[id], per = p.persona, rng = S.rng;
    const leg = E.getLegal(S);
    const L = S.level, A = S.ante;
    const rem = E.remaining(S);
    const nOpp = rem.length - 1;
    if (leg.keep) return { type: 'keep' };

    // Ще не дивився карти: піти (перетемнити) втемну чи подивитись. Повторно темнить рідше й лише поки це дешево
    if (leg.look) {
      // втемну можна лише першим ходом (getLegal дає dark тільки тоді)
      if (leg.dark && rng() < per.dark) {
        if (leg.check && rng() < 0.6) return { type: 'check' };
        if (leg.dark) {
          const extra = rng() < 0.5 ? A * Math.floor(rng() * 3) : 0;
          return { type: 'dark', amount: Math.min(leg.dark.max, leg.dark.min + extra) };
        }
      }
      return { type: 'look' };
    }

    const eq = winProb(S, p.hand, nOpp, 140);
    const fair = 1 / (nOpp + 1);
    const rel = (eq / fair) * (0.92 + rng() * 0.16) / per.tight;
    const t = p.turns;
    const cheap = L <= A;

    // Ва-банк: показати карти всім, хто лишився. Фішок у банку вже багато, тож бот іде ва-банк, якщо шанс не безнадійний
    if (leg.allIn) return winProb(S, p.hand, nOpp, 140, 0.5) >= Math.min(0.3, 0.6 / (nOpp + 1)) ? { type: 'allin' } : { type: 'fold' };

    // Захист від нескінченних торгів
    if (t >= 6 && leg.open) return { type: 'open' };

    // Блеф: піднімає ставку на слабкій руці
    if (leg.raise && !S.raised && rng() < per.bluff && rel < 1.0) {
      const amt = Math.min(leg.raise.max, leg.raise.min + A * Math.floor(rng() * 2));
      return { type: 'raise', amount: amt };
    }

    // Слабка рука і великий банк: бот може запропонувати свару, не звіряючи карт
    if (leg.svara && eq < 0.45 && S.pot >= 6 * A && rng() < 0.2 * (0.5 + per.join)) return { type: 'svara' };

    const exposure = L / Math.max(1, p.chips);
    if (rel < 0.7 && !(cheap && rel > 0.5 && t === 0)) return { type: 'fold' };
    if (exposure > 0.3 && rel < 1.1) return { type: 'fold' };
    if (!cheap && rel < 0.95 && rng() < 0.35) return { type: 'fold' };

    // Звірка лише з гравцем праворуч: при рівних очках свара або право на свару, тому рівність рахуємо як половину
    if (leg.open) {
      const eq1 = winProb(S, p.hand, 1, 140, 0.5);
      let po = 0;
      if (eq1 >= 0.62) po = 0.3 + 0.1 * t;
      if (rem.length === 2 && eq1 >= 0.5) po = Math.max(po, 0.35 + 0.1 * t);
      if (t >= 3 && eq1 >= 0.5) po = Math.max(po, 0.45);
      if (eq1 >= 0.85) po = Math.min(po, 0.3);
      if (rng() < po * per.open) return { type: 'open' };
    }

    if (leg.raise && rel > 1.4 && rng() < 0.45 * per.aggr) {
      let amt = L + A * (1 + Math.floor(rng() * 3));
      amt = Math.min(amt, leg.raise.max, Math.max(leg.raise.min, Math.floor(p.chips * 0.4)));
      if (amt >= leg.raise.min) return { type: 'raise', amount: amt };
    }
    return { type: 'call' };
  }

  // Боти вирішують, чи вступати у свару (людину пропускаємо, це робить інтерфейс)
  function svaraRound(S) {
    for (const p of E.svaraCandidates(S)) {
      if (p.human) continue;
      if (S.rng() < p.persona.join) E.svaraJoin(S, p.id);
      else E.svaraPass(S, p.id);
    }
  }

  // Чи погоджується бот на запропоновану свару: слабка рука радше погодиться, сильна відмовить
  function respondSvara(S, id) {
    const p = S.players[id];
    if (!E.canAcceptSvara(S)) return false;
    const eq = p.looked ? winProb(S, p.hand, 1, 140) : 0.5;
    const base = eq < 0.4 ? 0.75 : eq < 0.6 ? 0.35 : 0.08;
    return S.rng() < base * (0.7 + p.persona.join);
  }

  const api = { PERSONAS, winProb, decide, svaraRound, respondSvara };
  root.SekaBots = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
