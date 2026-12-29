/* Інтерфейс «Секи»: стіл, ходи людини, цикл ботів, правила й налаштування. */
(function () {
  'use strict';
  const E = window.Seka, B = window.SekaBots;
  const $ = (s) => document.querySelector(s);

  let S = null;
  let H = 0; // місце (id) людини за столом
  const FELTS = [
    { id: 'green', name: 'Зелена', a: '#14403a', b: '#081c19' }, { id: 'blue', name: 'Синя', a: '#1b3d6b', b: '#0a1830' },
    { id: 'wine', name: 'Бордова', a: '#55202f', b: '#260c15' }, { id: 'graphite', name: 'Графіт', a: '#383b40', b: '#17181a' },
    { id: 'violet', name: 'Фіолетова', a: '#43306e', b: '#1c1232' }, { id: 'brown', name: 'Коричнева', a: '#573d26', b: '#271a0f' }
  ];
  const THEMES = [['dark', 'Темна'], ['light', 'Світла']];
  const BACKS = [['plaid', 'Клітка'], ['blue', 'Синя'], ['red', 'Червона'], ['green', 'Зелена'], ['night', 'Нічна'], ['lattice', 'Ромби']];
  const look = { felt: 'green', back: 'plaid', theme: 'dark' };
  try {
    const l = JSON.parse(localStorage.getItem('seka-look') || '{}');
    if (FELTS.some((f) => f.id === l.felt)) look.felt = l.felt;
    if (BACKS.some((b) => b[0] === l.back)) look.back = l.back;
    if (THEMES.some((t) => t[0] === l.theme)) look.theme = l.theme;
  } catch (e) { /* без збереження */ }
  function applyLook() {
    document.documentElement.dataset.felt = look.felt;
    document.documentElement.dataset.theme = look.theme;
    const tc = document.querySelector('meta[name="theme-color"]');
    if (tc) tc.content = look.theme === 'light' ? '#f1eadc' : '#0b2421';
    try { localStorage.setItem('seka-look', JSON.stringify(look)); } catch (e) { /* без збереження */ }
  }
  applyLook();
  const settings = { bots: 3, seat: 0, chips: 1000, ante: 20, twoAces: true, name: '' };
  try { settings.name = cleanName(localStorage.getItem('seka-name')); } catch (e) { /* без збереження */ }
  // налаштування минулої гри: кількість ботів, місце, фішки, ставка, два тузи
  try {
    const l = JSON.parse(localStorage.getItem('seka-setup') || '{}');
    const n = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
    if (n(l.bots, 1, 9)) settings.bots = l.bots;
    if (n(l.seat, 0, 9)) settings.seat = Math.min(l.seat, settings.bots);
    if (n(l.ante, 1, 100000)) settings.ante = l.ante;
    if (n(l.chips, 10, 10000000)) settings.chips = Math.max(l.chips, settings.ante * 10);
    if (typeof l.twoAces === 'boolean') settings.twoAces = l.twoAces;
  } catch (e) { /* без збереження */ }
  const ui = {
    timer: null, darkAmt: 0, raiseAmt: 0, turnKey: '', lastDeal: -1, dealAnim: false,
    flipKey: '', flipAnim: false, flipMe: false, flipIdx: -1, shown: [false, false, false]
  };
  const isYou = (p) => p.human && p.name === 'Ви';
  function cleanName(s) { return String(s || '').replace(/[<>&"'`\\]/g, '').trim().slice(0, 14); }

  /* ---------- Картки ---------- */
  function cardHTML(c, i, flip1) {
    const red = c.s === '♥' || c.s === '♦';
    const j = E.isJoker(c);
    const s = c.s + '\uFE0E';
    return '<div class="card' + (red ? ' red' : '') + (j ? ' joker' : '') + (flip1 ? ' flip1' : '') + '" style="--i:' + i + '">' +
      '<span class="idx"><b>' + E.LABEL[c.r] + '</b><i>' + s + '</i></span>' +
      '<span class="idx br"><b>' + E.LABEL[c.r] + '</b><i>' + s + '</i></span>' +
      '<span class="pip">' + s + '</span>' + (j ? '<span class="jk">ДЖОКЕР</span>' : '') + '</div>';
  }
  const backHTML = (i, kind) => '<div class="card back b-' + (kind || look.back) + '" style="--i:' + i + '"><span>С</span></div>';
  const peekBackHTML = (i) => '<div class="card back b-' + look.back + ' peekable" style="--i:' + i + '" data-act="peekcard" data-i="' + i +
    '" role="button" tabindex="0" aria-label="Відкрити карту ' + (i + 1) + '"><span>С</span></div>';

  /* ---------- Рендер ---------- */
  function render() {
    if (!S) return;
    if (S.dealNo !== ui.lastDeal) { ui.lastDeal = S.dealNo; ui.dealAnim = true; ui.shown = [false, false, false]; }
    // «Темний» дивиться карти сам на наступному ході: тоді відкриваємо всі
    if (S.players[H].looked && !ui.shown.some(Boolean)) ui.shown = [true, true, true];
    const fk = S.dealNo + ':' + S.phase;
    if ((S.phase === 'handover' || S.phase === 'svara') && (S.reveal.length || (S.endShown || []).length) && ui.flipKey !== fk) {
      ui.flipKey = fk; ui.flipAnim = true;
    }
    renderOpps(); renderCenter(); renderMe(); renderLog();
    const ab = $('#anteBtn');
    ab.disabled = false;
    ab.textContent = 'Ставка ' + S.ante + (S.pendingAnte ? ' → ' + S.pendingAnte : '');
    ui.dealAnim = false; ui.flipAnim = false; ui.flipMe = false; ui.flipIdx = -1;
    if (S.phase === 'gameover') showGameOver();
  }

  // місце j із n: j=0 внизу, далі за годинниковою стрілкою (так іде хід)
  // місце j із n: j=0 внизу, далі за годинниковою стрілкою; для 8–10 гравців овал ширший
  function seatPos(j, n) {
    const a = (90 + j * 360 / n) * Math.PI / 180;
    const rx = n >= 8 ? 40 : 36, ry = n >= 8 ? 38 : 36;
    return { x: 50 + rx * Math.cos(a), y: 50 + ry * Math.sin(a) };
  }

  function renderOpps() {
    const n = S.players.length;
    $('#opps').className = 'opps n' + n;
    $('#opps').innerHTML = S.players.map((p) => seatHTML(p, p.id)).join('');
  }

  function seatHTML(p, k) {
    const pos = seatPos(k, S.players.length);
    const rightOfMe = !p.human && S.phase === 'betting' && S.players[H].inHand && !S.players[H].folded && E.rightOf(S, H) === p.id;
    const c = S.compare;
    // звірка: карти видно, якщо звіряли вас або ви; ва-банк показує карти всім, а того, хто його побив, бачить сам ва-банкіст
    const cmp = !!(c && !p.human && (c.allIn
      ? c.from === p.id || (c.from === H && ((c.beat || []).includes(p.id) || (c.equal || []).includes(p.id)))
      : c.hum && (c.from === p.id || c.to === p.id)));
    // хто кого переграв у звірці з вами: ці карти лишаються відкритими до кінця роздачі
    const meP = S.players[H];
    const duel = !p.human && meP.inHand && p.inHand &&
      ((meP.lostTo && meP.lostTo.id === p.id) || (p.lostTo && p.lostTo.id === H && p.lostTo.how !== 'allin'));
    // після роздачі всі бачать карти тих, кого звіряли (або хто йшов ва-банк)
    const endOpen = !p.human && (S.phase === 'handover' || S.phase === 'svara') && (S.endShown || []).includes(p.id);
    const shown = S.reveal.includes(p.id) || cmp || endOpen || duel;
    const winner = S.result && S.result.winners && S.result.winners.includes(p.id);
    let cards = '', res = '';
    if (p.inHand && (!p.folded || cmp || endOpen || duel) && (!p.human || shown)) {
      cards = p.hand.map((c, i) => (shown ? cardHTML(c, i) : backHTML(i))).join('');
      const ev = (S.evals && S.evals[p.id]) || (endOpen ? E.evaluate(p.hand, { twoAces: S.twoAces }) : null);
      if (shown && ev) res = '<div class="res">' + ev.label + ' · ' + ev.points + '</div>';
    }
    let badge = '';
    if (winner && S.result.amount) badge = '<span class="badge win">+' + S.result.amount + '</span>';
    else if (p.out) badge = '<span class="badge">поза грою</span>';
    else if (p.folded && p.claim !== null) badge = '<span class="badge dark" title="Відклав карти при рівній звірці: якщо переможе така сама рука, буде свара">відклав</span>';
    else if (p.folded) badge = '<span class="badge">пас</span>';
    else if (p.allIn) badge = '<span class="badge win">ва-банк</span>';
    else if (p.dark) badge = '<span class="badge dark">втемну</span>';
    else if (S.phase === 'betting' && S.turn === p.id) badge = '<span class="badge think">' + (p.human ? 'ваш хід' : 'думає…') + '</span>';
    const cls = ['seat'];
    if (p.out) cls.push('out'); if (p.folded) cls.push('folded');
    if (S.phase === 'betting' && S.turn === p.id) cls.push('turn');
    if (winner) cls.push('win');
    if (shown) cls.push('shown');
    if (cmp || endOpen || duel) cls.push('cmp');
    if (p.human) cls.push('mine');
    if (ui.dealAnim && p.inHand) cls.push('deal');
    if (ui.flipAnim && shown) cls.push('flip');
    return '<div class="' + cls.join(' ') + '" style="--s:' + (k + 1) + ';--x:' + pos.x.toFixed(1) + ';--y:' + pos.y.toFixed(1) + '">' +
      (rightOfMe ? '<span class="rt" title="Звірити можна лише з цим гравцем">праворуч від вас</span>' : '') +
      '<div class="who"><span class="nm">' + p.name + (S.dealer === p.id ? '<span class="dlr" title="Здає">здає</span>' : '') + '</span><span class="tag">' + (p.persona ? p.persona.tag : 'ваше місце') + '</span></div>' +
      '<div class="cards">' + cards + '</div>' + res +
      '<div class="meta"><span class="chips">' + p.chips + '</span>' + badge + '</div>' +
      '<div class="say">' + (p.inHand ? [p.last, p.paid ? 'у банку ' + p.paid : ''].filter(Boolean).join(' · ') : '') + '</div></div>';
  }

  function nameOf(id) { return S.players[id].name; }

  function resultText() {
    const r = S.result;
    if (!r) return '';
    const names = (ids) => ids.map(nameOf).join(' і ');
    if (r.type === 'fold') {
      const w = S.players[r.winners[0]];
      return (isYou(w) ? 'Ви забираєте' : w.name + ' забирає') + ' банк ' + r.amount + (r.viaCompare ? ': виграно звірку.' : ': усі спасували.');
    }
    if (r.type === 'win') {
      const w = S.players[r.winners[0]], ev = r.evals[w.id];
      return (isYou(w) ? 'Ви перемагаєте' : w.name + ' перемагає') + ': ' + ev.label + ', ' + ev.points + '. Банк ' + r.amount + '.';
    }
    if (r.type === 'svara' && r.proposed) {
      return 'Свара за згодою! Карти не звіряли, банк ' + S.pot + ' лишається на столі. Безкоштовно грають: ' + names(r.tied) + '.';
    }
    if (r.type === 'svara' && r.samovar) {
      return 'Самовар! ' + names(r.tied) + (isYou(S.players[r.tied[0]]) ? ' розігруєте' : ' розігрує') + ' весь виграш. Банк ' + S.pot + ' на столі.';
    }
    if (r.type === 'svara') {
      return 'Свара' + (r.tied.length > 2 ? ' на ' + r.tied.length : '') + '! ' + names(r.tied) + ': порівну, по ' + r.points + '. Банк ' + S.pot + ' лишається на столі.';
    }
    return '';
  }

  function potHTML() {
    const won = S.phase === 'handover' && S.result && S.result.amount ? S.result.amount : 0;
    const val = won || S.pot;
    const n = val > 0 ? Math.max(1, Math.min(10, Math.ceil(val / (S.ante * 2)))) : 0;
    let chips = '';
    for (let i = 0; i < n; i++) chips += '<i class="ch c' + (i % 3) + '"></i>';
    return '<div class="pot"><small>' + (won ? 'Виграш' : 'Банк') + '</small><strong>' + val + '</strong>' +
      '<div class="chipRow" aria-hidden="true">' + chips + '</div></div>';
  }

  function renderCenter() {
    let msg = '', cls = 'msg';
    if (S.phase === 'betting') {
      const p = S.players[S.turn];
      msg = p.human ? 'Ваш хід.' : p.name + ' думає…';
    } else if (S.phase === 'offer') {
      msg = nameOf(S.offer.from) + ' пропонує свару гравцю ' + nameOf(S.offer.to) + '.'; cls += ' svara';
    } else if (S.phase === 'handover') {
      msg = resultText(); cls += S.result.type === 'svara' ? ' svara' : ' win';
    } else if (S.phase === 'svara') {
      msg = resultText(); cls += ' svara';
    } else if (S.phase === 'gameover') {
      msg = 'Гру завершено.';
    }
    $('#center').innerHTML =
      potHTML() +
      '<div class="stakes"><span><i class="lg">Ставка кола</i><i class="sm">Коло</i> <b>' + S.level + '</b></span><span><i class="lg">Базова</i><i class="sm">База</i> <b>' + S.ante + '</b>' + (S.pendingAnte ? ' (далі ' + S.pendingAnte + ')' : '') + '</span></div>';
    $('#msg').className = cls;
    $('#msg').textContent = msg;
    // на телефоні те саме повідомлення показуємо в центрі столу
    const cm = document.createElement('div');
    cm.className = 'cmsg ' + cls.replace('msg', '').trim();
    cm.textContent = msg;
    $('#center').appendChild(cm);
  }

  function renderMe() {
    const me = S.players[H];
    const revealed = S.reveal.includes(H);
    const active = me.inHand; // карти є і після пасу: їх можна подивитись, навіть коли роздача скінчилась
    const vis = (i) => active && (revealed || ui.shown[i]);
    const nVis = active ? me.hand.filter((c, i) => vis(i)).length : 0;
    const allVis = active && nVis === me.hand.length;
    const cls = ['me'];
    if (S.phase === 'betting' && S.turn === H) cls.push('turn');
    if (S.result && S.result.winners && S.result.winners.includes(H)) cls.push('win');
    let cards = '';
    if (me.inHand) {
      const cc = ['cards'];
      if (me.folded) cc.push('mucked');
      if (ui.dealAnim) cc.push('deal');
      if ((ui.flipAnim && revealed) || ui.flipMe) cc.push('flip');
      cards = '<div class="' + cc.join(' ') + '">' + me.hand.map((c, i) => (vis(i) ? cardHTML(c, i, ui.flipIdx === i) : peekBackHTML(i))).join('') + '</div>';
    } else {
      cards = '<div class="cards"></div>';
    }
    let combo = '';
    if (allVis) {
      const ev = E.evaluate(me.hand, { twoAces: S.twoAces });
      combo = '<div class="combo' + (me.folded ? ' dim' : '') + '">' + ev.label + ' · ' + ev.points +
        (me.folded ? (me.claim !== null ? ' (карти відкладено: якщо переможе така сама рука, буде свара)' : ' (ви спасували)') : '') + '</div>';
    } else if (me.folded && me.claim !== null) {
      combo = '<div class="combo dim">Ваші карти відкладено. Якщо переможе така сама рука, буде свара, і ви в ній безкоштовно.</div>';
    } else if (me.folded) {
      combo = '<div class="combo dim">Ви спасували' + (nVis ? '' : '. Свої карти можна подивитися дотиком') + '</div>';
    } else if (me.inHand) {
      combo = nVis
        ? '<div class="combo dim">Відкрито ' + nVis + ' з 3: торкніться наступної</div>'
        : '<div class="combo dim">Торкніться карти, щоб відкрити її</div>';
    } else if (me.out) {
      combo = '<div class="combo dim">Ви поза грою</div>';
    }
    $('#me').className = cls.join(' ');
    $('#me').innerHTML =
      '<div class="head"><span class="nm">' + me.name + (S.dealer === H ? '<span class="dlr" title="Здає">здає</span>' : '') + '</span><span class="chips">' + me.chips + '</span>' +
      (S.result && S.result.winners && S.result.winners.includes(H) && S.result.amount ? '<span class="badge win">+' + S.result.amount + '</span>' : '') +
      (me.allIn ? '<span class="badge win">ва-банк</span>' : me.dark ? '<span class="badge dark">втемну</span>' : '') + '</div>' +
      cards + combo + '<div class="controls" id="controls">' + controlsHTML() + '</div>';
  }

  // Ви програли звірку (або ва-банк): показуємо карти того, хто переграв, і обидві комбінації
  function duelHTML() {
    const me = S.players[H];
    if (!me.inHand || !me.lostTo || S.phase === 'gameover') return '';
    const w = S.players[me.lostTo.id];
    if (!w || !w.inHand) return '';
    const ew = E.evaluate(w.hand, { twoAces: S.twoAces }), em = E.evaluate(me.hand, { twoAces: S.twoAces });
    const head = me.lostTo.how === 'tie' ? 'Порівну з гравцем ' + w.name + ': ваші карти відкладено'
      : me.lostTo.how === 'allin' ? (S.compare && S.compare.allIn && S.compare.from === H || me.allIn ? 'Ва-банк: сильніші карти в гравця ' + w.name : 'Ва-банк гравця ' + w.name + ' сильніший')
      : 'Звірку виграв гравець ' + w.name;
    return '<div class="duel"><div class="duel-cards">' + w.hand.map((c, i) => cardHTML(c, i)).join('') + '</div>' +
      '<div class="duel-t"><b>' + head + '</b><span class="win">' + w.name + ': ' + ew.label + ' · ' + ew.points + '</span>' +
      '<span>У вас: ' + em.label + ' · ' + em.points + '</span></div></div>';
  }

  function controlsHTML() { return duelHTML() + controlsInner(); }

  function controlsInner() {
    const me = S.players[H];
    if (S.phase === 'handover') {
      return (E.canSamovar(S, H) ? '<div class="hint">Можна не забирати ' + S.result.amount + ', а розіграти весь банк: Самовар.</div><button class="btn" data-act="samovar">Самовар · ' + S.result.amount + '</button>' : '') +
        '<button class="btn primary" data-act="next">Наступна роздача</button>';
    }
    if (S.phase === 'offer') return offerControls();
    if (S.phase === 'svara') return svaraControls();
    if (S.phase !== 'betting') return '';
    if (S.turn !== H) {
      return me.folded || !me.inHand ? '<div class="hint">Ви не в роздачі, чекайте на розв’язку.</div>' : '<div class="hint">Чекайте свого ходу.' + (ui.shown.every(Boolean) ? '' : ' Карти відкриваються дотиком.') + '</div>';
    }
    const leg = E.getLegal(S);
    const key = S.dealNo + ':' + S.turn + ':' + me.turns + ':' + S.level + ':' + (me.looked ? 1 : 0);
    if (ui.turnKey !== key) {
      ui.turnKey = key;
      ui.darkAmt = leg.dark ? leg.dark.min : 0;
      ui.raiseAmt = leg.raise ? leg.raise.min : 0;
    }
    let h = '';
    if (leg.look) {
      h += '<button class="btn primary" data-act="look">Відкрити всі карти</button>';
      if (leg.check) h += '<button class="btn" data-act="check">Пропустити втемну</button>';
      if (leg.dark) {
        h += '<div class="group"><button class="btn small" data-act="dm" aria-label="Менше">−</button>' +
          '<button class="btn" data-act="dark">Втемну<b>' + ui.darkAmt + '</b></button>' +
          '<button class="btn small" data-act="dp" aria-label="Більше">+</button></div>';
      }
      h += '<button class="btn danger" data-act="fold">Пас</button>';
      if (leg.svara) h += '<button class="btn" data-act="svara">Свара · ' + S.level + '</button>';
      h += '<div class="hint">' + (leg.dark ? 'Втемну — від ' + leg.dark.min + ', наступний платить удвічі.'
        : me.acted ? 'Втемну можна лише раз, на першому колі: відкрийте карти.'
        : S.dealer === H ? 'Ви здаєте: втемну не можна, відкрийте карти.' : 'Фішок замало для темної ставки: відкрийте карти.') + '</div>';
      return h;
    }
    h += '<button class="btn danger" data-act="fold">Пас</button>';
    if (leg.keep) h += '<button class="btn primary" data-act="keep">Лишити ставку ' + S.level + '</button><div class="hint">Суперник відмовив у сварі. Можна підняти ставку або лишити як є.</div>';
    if (leg.call) h += '<button class="btn primary" data-act="call">Підтримати ' + S.level + '</button>';
    if (leg.raise) {
      h += '<div class="group"><button class="btn small" data-act="rm" aria-label="Менше">−</button>' +
        '<button class="btn" data-act="raise">Підняти<b>' + ui.raiseAmt + '</b></button>' +
        '<button class="btn small" data-act="rp" aria-label="Більше">+</button></div>';
    }
    if (leg.call) {
      h += '<button class="btn" data-act="open"' + (leg.open ? '' : ' disabled') + '>Звірив · ' + S.level + '</button>';
      h += '<div class="hint">' + openHint(leg.open) + '</div>';
    }
    if (leg.allIn) {
      h += '<button class="btn primary" data-act="allin">Ва-банк · ' + me.chips + ': показати карти</button>';
      h += '<div class="hint">Не вистачає на ' + S.level + '. Ва-банк: ставите все й показуєте карти всім, хто в грі.</div>';
    }
    if (leg.svara) {
      h += '<button class="btn" data-act="svara">Свара · ' + S.level + '</button>' +
        '<div class="hint">Свара: ставите ' + S.level + ' і пропонуєте нову роздачу з цим банком. Відмовиться суперник — хід перейде до нього.</div>';
    }
    return h;
  }

  function offerControls() {
    const o = S.offer;
    if (o.to === H) {
      return '<div class="hint">' + nameOf(o.from) + ' поставив ' + (o.paid || 0) + ' і пропонує свару: карти не звіряють, банк ' + S.pot +
        ' лишається, роздача починається заново. Відмовитесь — той, хто пропонував, може підняти ставку, потім ходите ви. ' + (E.canAcceptSvara(S) ? 'Погоджуєтесь?' : 'Погодитися не можна: гравець, що відклав карти, має таку саму руку.') + '</div>' +
        '<button class="btn primary" data-act="saccept"' + (E.canAcceptSvara(S) ? '' : ' disabled') + '>Погодитись</button>' +
        '<button class="btn" data-act="sdecline">Відмовитись</button>';
    }
    return '<div class="hint">Чекаємо відповіді: ' + nameOf(o.to) + '…</div>';
  }

  // Звірка можлива лише з гравцем праворуч (тим, хто ходив перед вами)
  function openHint(ok) {
    const t = S.players[E.rightOf(S, H)];
    if (ok) return 'Звірити можна лише з гравцем праворуч: ' + t.name + '.';
    if (t.dark) return t.name + ' (праворуч) грає втемну: звірити поки не можна.';
    return 'Звірити з гравцем праворуч (' + t.name + ') можна після першого кола.';
  }

  function svaraControls() {
    const sv = S.svara;
    const me = S.players[H];
    const cand = E.svaraCandidates(S).includes(me);
    if (cand) {
      return '<div class="hint">' + (sv.samovar ? 'Можна вступити в Самовар, внісши суму всього банку: ' : 'Можна вступити у свару, внісши половину банку: ') + sv.cost + '.</div>' +
        '<button class="btn primary" data-act="sjoin">Вступити за ' + sv.cost + '</button>' +
        '<button class="btn" data-act="spass">Пропустити</button>';
    }
    return '<button class="btn primary" data-act="sgo">' + (sv.samovar ? 'Розіграти Самовар' : 'Розіграти свару') + '</button>';
  }

  function renderLog() {
    const items = S.log.slice(-40).reverse();
    $('#log').innerHTML = items.map((l) => '<li class="' + l.k + '">' + l.t + '</li>').join('');
  }

  /* ---------- Цикл гри ---------- */
  function schedule() {
    clearTimeout(ui.timer);
    if (!S) return;
    if (S.phase === 'betting' && !S.players[S.turn].human) {
      const me = S.players[H];
      const quick = me.folded || !me.inHand;
      const delay = ui.firstMove ? 1500 : quick ? 350 : 800 + Math.random() * 700;
      ui.firstMove = false;
      ui.timer = setTimeout(botMove, delay);
    } else if (S.phase === 'offer' && !S.players[S.offer.to].human) {
      const to = S.offer.to;
      ui.timer = setTimeout(() => {
        if (!S || S.phase !== 'offer') return;
        E.respondSvara(S, B.respondSvara(S, to));
        S.svaraBotsDone = false;
        afterChange();
      }, 1100);
    }
  }

  function botMove() {
    if (!S || S.phase !== 'betting') return;
    const id = S.turn;
    if (S.players[id].human) return;
    let a = B.decide(S, id);
    if (a.type === 'look') { E.act(S, a); a = B.decide(S, id); }
    if (!E.act(S, a)) E.act(S, { type: 'fold' });
    afterChange();
  }

  function afterChange() {
    if (S.phase === 'svara' && !S.svaraBotsDone) {
      S.svaraBotsDone = true;
      B.svaraRound(S);
    }
    render();
    schedule();
  }

  function startRound() {
    S.svaraBotsDone = false;
    ui.firstMove = true;
    render();
    schedule();
  }

  function humanAct(a) {
    if (!S || S.phase !== 'betting' || S.turn !== H) return;
    if (!E.act(S, a)) return;
    afterChange();
  }

  // Відкрити одну карту кліком, як у покері. Це дозволено і поза своїм ходом.
  function peekCard(i) {
    if (!S || S.phase === 'gameover') return;
    const me = S.players[H];
    if (!me.inHand || ui.shown[i]) return;
    E.peek(S, H); // у грі робить гравця «світлим»; після пасу чи кінця роздачі нічого не міняє
    ui.shown[i] = true;
    ui.flipIdx = i;
    render();
  }

  // Ви відповідаєте на пропозицію свари від бота
  function answerOffer(accept) {
    if (!S || S.phase !== 'offer' || S.offer.to !== H) return;
    E.respondSvara(S, accept);
    S.svaraBotsDone = false;
    afterChange();
  }

  function lookAll() {
    if (!S || S.phase !== 'betting') return;
    const me = S.players[H];
    if (!me.inHand || me.folded) return;
    E.peek(S, H);
    ui.shown = [true, true, true];
    ui.flipMe = true;
    render();
  }

  /* ---------- Події ---------- */
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    const a = b.dataset.act;
    switch (a) {
      case 'look': return lookAll();
      case 'peekcard': return peekCard(Number(b.dataset.i));
      case 'fold': return humanAct({ type: 'fold' });
      case 'check': return humanAct({ type: 'check' });
      case 'call': return humanAct({ type: 'call' });
      case 'keep': return humanAct({ type: 'keep' });
      case 'open': return humanAct({ type: 'open' });
      case 'allin': return humanAct({ type: 'allin' });
      case 'rebuy': return doRebuy();
      case 'dark': return humanAct({ type: 'dark', amount: ui.darkAmt });
      case 'raise': return humanAct({ type: 'raise', amount: ui.raiseAmt });
      case 'dm': case 'dp': case 'rm': case 'rp': return step(a);
      case 'next': E.nextHand(S); return startRound();
      case 'samovar': E.samovar(S, H); return startRound();
      case 'svara': return humanAct({ type: 'svara' });
      case 'saccept': return answerOffer(true);
      case 'sdecline': return answerOffer(false);
      case 'looks': return showLook();
      case 'felt': case 'back': case 'theme': {
        look[a] = b.dataset.val; applyLook(); showLook(); if (S) render(); return;
      }
      case 'ante': return showAnte();
      case 'antepick': { const f = $('#ante-in'); if (f) f.value = b.dataset.val; return; }
      case 'anteapply': {
        const f = $('#ante-in');
        if (f && !E.setAnte(S, f.value)) { f.focus(); return; }
        closeModal(); render(); return;
      }
      case 'sjoin': E.svaraJoin(S, H); return render();
      case 'spass': E.svaraPass(S, H); return render();
      case 'sgo': E.svaraStart(S); return startRound();
      case 'rules': return showRules();
      case 'new': return showSetup();
      case 'logopen': return setLog(!document.body.classList.contains('log-open'));
      case 'logclose': return setLog(false);
      case 'menu': return showMenu();
      case 'changes': return showChanges();
      case 'start': return startGame();
      case 'close': return closeModal();
      case 'opt': return setOpt(b);
      case 'seat': settings.seat = Number(b.dataset.val); $('#seatpick').innerHTML = seatPickHTML(); return;
    }
  });

  function step(a) {
    const leg = E.getLegal(S);
    const dark = a === 'dm' || a === 'dp';
    const range = dark ? leg.dark : leg.raise;
    if (!range) return;
    const st = S.ante;
    let v = dark ? ui.darkAmt : ui.raiseAmt;
    v += (a === 'dp' || a === 'rp') ? st : -st;
    v = Math.max(range.min, Math.min(range.max, v));
    if (dark) ui.darkAmt = v; else ui.raiseAmt = v;
    $('#controls').innerHTML = controlsHTML();
  }

  /* ---------- Версія ---------- */
  const VER = window.SEKA_VERSION || { version: '', date: '', changes: [] };
  const fmtDate = (d) => (d ? d.split('-').reverse().join('.') : '');
  function verLine() {
    return VER.version ? '<p class="ver">Версія ' + VER.version + ' від ' + fmtDate(VER.date) + ' · <button type="button" class="linkbtn" data-act="changes">Що нового</button></p>' : '';
  }
  function showChanges() {
    openModal('<h2>Що нового</h2><ol class="changes">' + VER.changes.map((c) =>
      '<li><h3>Версія ' + c.v + '<small>' + fmtDate(c.date) + '</small></h3><ul>' + c.items.map((t) => '<li>' + t + '</li>').join('') + '</ul></li>').join('') +
      '</ol><div class="actions"><button class="btn primary" data-act="close">Зрозуміло</button></div>');
  }

  /* ---------- Телефон: журнал у шторці і меню ---------- */
  function setLog(open) {
    document.body.classList.toggle('log-open', open);
    const b = $('#logBtn');
    if (b) b.setAttribute('aria-pressed', String(open));
  }
  function showMenu() {
    const anteOk = S && S.phase !== 'gameover';
    openModal('<h2>Меню</h2><div class="menu-list">' +
      (anteOk ? '<button class="btn" data-act="ante">Базова ставка: ' + S.ante + (S.pendingAnte ? ' → ' + S.pendingAnte : '') + '</button>' : '') +
      '<button class="btn" data-act="looks">Вигляд: колір стола і сорочка</button>' +
      '<button class="btn" data-act="rules">Правила</button>' +
      '<button class="btn" data-act="changes">Що нового · версія ' + VER.version + '</button>' +
      '<button class="btn danger" data-act="new">Нова гра</button></div>' +
      '<div class="actions"><button class="btn primary" data-act="close">Назад</button></div>');
  }

  /* ---------- Модальні вікна ---------- */
  function openModal(html) { const m = $('#modal'); m.innerHTML = '<div class="sheet" role="dialog" aria-modal="true">' + html + '</div>'; m.hidden = false; }
  function closeModal() { $('#modal').hidden = true; }

  function seg(name, values, labels) {
    return '<div class="seg" data-name="' + name + '">' + values.map((v, i) =>
      '<button type="button" data-act="opt" data-name="' + name + '" data-val="' + v + '" aria-pressed="' + (String(settings[name]) === String(v)) + '">' + (labels ? labels[i] : v) + '</button>').join('') + '</div>';
  }

  function seatPickHTML() {
    const n = settings.bots + 1;
    if (settings.seat >= n) settings.seat = 0;
    let h = '<div class="mini' + (n >= 8 ? ' many' : '') + '"><div class="mrim"></div>';
    for (let j = 0; j < n; j++) {
      const q = seatPos(j, n), me = j === settings.seat;
      h += '<button type="button" class="mseat" data-act="seat" data-val="' + j + '" aria-pressed="' + me + '" aria-label="Місце ' + (j + 1) + (me ? ' (ваше)' : '') +
        '" style="--x:' + q.x.toFixed(1) + ';--y:' + q.y.toFixed(1) + '">' + (me ? 'Ви' : '<small>бот</small>') + '</button>';
    }
    return h + '</div><p class="note">Натисніть на вільне місце, щоб сісти. Хід іде за годинниковою стрілкою, звіряти можна гравця праворуч від вас.</p>';
  }

  function numIn(name, step, label) {
    return '<input id="in-' + name + '" class="field num" type="number" inputmode="numeric" min="2" step="' + step + '" placeholder="' + label + '" value="' + settings[name] + '" data-name="' + name + '">';
  }

  function setOpt(b) {
    const name = b.dataset.name;
    let v = b.dataset.val;
    settings[name] = v === 'true' ? true : v === 'false' ? false : Number(v);
    b.parentElement.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    const f = $('#in-' + name);
    if (f) f.value = settings[name];
    if (name === 'bots') $('#seatpick').innerHTML = seatPickHTML();
  }

  // своя сума з поля: підсвічуємо кнопку, якщо збіглась із готовою
  document.addEventListener('input', (e) => {
    const f = e.target;
    if (!f.classList || !f.classList.contains('num') || !f.dataset.name) return;
    const name = f.dataset.name, v = Number(f.value);
    if (!(v > 0)) return;
    settings[name] = v;
    const seg = document.querySelector('.seg[data-name="' + name + '"]');
    if (seg) seg.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(Number(x.dataset.val) === v)));
  });

  function showSetup() {
    clearTimeout(ui.timer);
    openModal(
      '<div class="fan" aria-hidden="true">' + backHTML(0) + backHTML(1) + backHTML(2) + '</div>' +
      '<h2>Сісти за стіл</h2>' +
      '<div class="opt-row"><h3>Ваше ім’я</h3><input id="pname" class="field" type="text" maxlength="14" placeholder="Ви" autocomplete="nickname" value="' + settings.name + '"></div>' +
      '<div class="opt-row"><h3>Суперники-боти</h3>' + seg('bots', [1, 2, 3, 4, 5, 6, 7, 8, 9]) + '</div>' +
      '<div class="opt-row"><h3>Ваше місце за столом</h3><div id="seatpick">' + seatPickHTML() + '</div></div>' +
      '<div class="opt-row"><h3>Стартові фішки</h3>' + seg('chips', [500, 1000, 2000, 5000]) + numIn('chips', 100, 'Або своя сума') + '</div>' +
      '<div class="opt-row"><h3>Базова ставка</h3>' + seg('ante', [10, 20, 50, 100]) + numIn('ante', 1, 'Або своя сума') + '</div>' +
      '<div class="opt-row"><h3>Два тузи = 22 очки (за домовленістю)</h3>' + seg('twoAces', [true, false], ['Так', 'Ні']) + '</div>' +
      '<div class="actions">' + (S && S.phase !== 'gameover' ? '<button class="btn" data-act="close">Назад до гри</button>' : '<button class="btn" data-act="rules">Правила</button>') +
      '<button class="btn primary" data-act="start">Грати</button></div>');
  }

  function showLook() {
    openModal(
      '<h2>Вигляд</h2>' +
      '<div class="opt-row"><h3>Тема</h3><div class="seg">' + THEMES.map((t) =>
        '<button type="button" data-act="theme" data-val="' + t[0] + '" aria-pressed="' + (look.theme === t[0]) + '">' + t[1] + '</button>').join('') + '</div></div>' +
      '<div class="opt-row"><h3>Колір кімнати</h3><div class="swatches">' + FELTS.map((f) =>
        '<button type="button" class="sw" data-act="felt" data-val="' + f.id + '" aria-pressed="' + (look.felt === f.id) + '"><i style="background:radial-gradient(circle at 40% 35%,' + f.a + ',' + f.b + ')"></i>' + f.name + '</button>').join('') + '</div></div>' +
      '<div class="opt-row"><h3>Сорочка карт</h3><div class="swatches">' + BACKS.map((b) =>
        '<button type="button" class="sw" data-act="back" data-val="' + b[0] + '" aria-pressed="' + (look.back === b[0]) + '">' + backHTML(0, b[0]) + b[1] + '</button>').join('') + '</div></div>' +
      '<div class="actions"><button class="btn primary" data-act="close">Готово</button></div>');
  }

  function showAnte() {
    if (!S) return;
    const cur = S.pendingAnte || S.ante;
    openModal(
      '<h2>Базова ставка</h2>' +
      '<div class="opt-row"><h3>Швидкий вибір</h3><div class="seg">' +
      [10, 20, 50, 100, 200, 500, 1000].map((v) => '<button type="button" data-act="antepick" data-val="' + v + '">' + v + '</button>').join('') +
      '</div></div>' +
      '<div class="opt-row"><h3>Своя сума</h3><input id="ante-in" class="field" type="number" min="1" step="1" value="' + cur + '"></div>' +
      '<p class="note">Зараз ' + S.ante + '. Нова ставка починає діяти з наступної роздачі, поточну вона не змінює. ' +
      'Хто не матиме фішок на нову ставку, вибуває зі столу.</p>' +
      '<div class="actions"><button class="btn" data-act="close">Скасувати</button>' +
      '<button class="btn primary" data-act="anteapply">Застосувати</button></div>');
  }

  function showRules() {
    openModal(
      '<h2>Правила «Секи»</h2>' +
      '<div><h3>Колода і очки</h3><ul>' +
      '<li>36 карт, кожному по 3. Додаються карти однієї масті; якщо масті різні, рахується лише найстарша карта.</li>' +
      '<li>Туз 11. Король, дама, валет і десятка по 10. Дев’ятка, вісімка, сімка, шістка за номіналом.</li>' +
      '<li>Джокерів два: <b>дама пік</b> і <b>король хрести</b>. Вони замінюють будь-яку карту, приєднуються до будь-якої масті й дають по 11.</li></ul></div>' +
      '<div><h3>Комбінації від сильної до слабшої</h3><table>' +
      '<tr><td>Три шістки. Шістки з джокерами теж 36, але чисті три шістки їх б’ють</td><td>36</td></tr>' +
      '<tr><td>Три тузи. Тузи з джокерами теж 33, але чисті три тузи їх б’ють</td><td>33</td></tr>' +
      '<tr><td>Максимальна масть: туз або джокер + дві картинки чи десятки</td><td>31–32</td></tr>' +
      '<tr><td>Звичайні комбінації однієї масті</td><td>до 30</td></tr>' +
      '<tr><td>Два тузи (за домовленістю), навіть різних мастей</td><td>22</td></tr></table></div>' +
      '<div><h3>Торги</h3><ul>' +
      '<li>Усі вносять базову ставку в банк. Торги йдуть за годинниковою стрілкою від гравця зліва від того, хто роздає.</li>' +
      '<li><b>Пас</b>: вийти з роздачі. <b>Підтримати</b>: внести ставку попереднього гравця. <b>Підняти</b>: збільшити ставку.</li>' +
      '<li><b>Втемну</b>: лише на першому колі, першим своїм ходом, і кожен гравець тільки один раз. Темна ставка не менша за ставку кола, можна й більше. Наступний гравець платить удвічі більше, хоч світло, хоч темно. Приклад: ставка 10, ви йдете втемну на 10, наступний платить 20 (світлою чи темною), а якщо він теж пішов втемну, то далі грають по 40. <b>Перетемнити</b>: якщо перед вами поставили втемну, ви теж можете піти втемну, але вдвічі більше. Пропустити хід безкоштовно можна лише першим ходом і поки в роздачі ніхто не поставив. На наступному ході той, хто грав утемну, відкриває карти. Той, хто здає, втемну не грає.</li>' +
      '<li><b>Звірив</b>: після першого кола або коли лишилось двоє, платите ставку й звіряєте карти лише з гравцем справа від вас (тим, хто ходив перед вами). У кого менше очок, той скидає карти. «Темний» не зобов’язаний показувати карти, поки сам не подивиться.</li>' +
      '<li><b>Порівну при звірці.</b> Якщо в грі лишились тільки ви двоє, одразу свара. Якщо є ще гравці, той, хто звіряв, відкладає карти, а той, кого звіряли, грає далі. Відкладені карти не пропадають: коли роздача скінчиться і переможець матиме таку саму руку, буде свара. Так свара може зібрати трьох, чотирьох і більше гравців, якщо в усіх, наприклад, по 21. Якщо переможе сильніша рука, право на свару згорає.</li></ul></div>' +
      '<div><h3>Свара</h3><ul>' +
      '<li>У сварі банк лишається на столі, карти роздаються заново. Ті, в кого рівні очки, грають безкоштовно. Будь-хто інший, навіть той, хто спасував, може вступити за половину поточного банку.</li>' +
      '<li><b>Свара за згодою</b>: коли лишилось двоє і карти ще не звірено, гравець у свій хід може запропонувати іншому свару, навіть не дивлячись у карти. За пропозицію він ставить поточну ставку кола. Якщо суперник погоджується, карти не відкриваються, банк разом із цією ставкою лишається на столі, роздача починається заново. Якщо відмовляється, ставка лишається в банку, хід переходить до того, хто відмовив, а повторно запропонувати в цій роздачі не можна.</li></ul></div>' +
      '<div><h3>Як це влаштовано тут</h3><ul>' +
      '<li>Перша ставка в роздачі дорівнює базовій. Кожен свій хід вносить поточну ставку, поки в роздачі не лишиться один гравець (решта спасувала або програла звірку).</li>' +
      '<li><b>Ва-банк</b>: якщо фішок не вистачає на ставку, лишається пас або ва-банк. Ставите все й показуєте карти всім, хто ще в грі. Найсильніші карти у вас: забираєте банк, але з кожного не більше, ніж внесли самі; решта — побічний банк для найсильнішого з тих, хто ставив більше і не пасував. В когось більше: ви вибуваєте, доки не поповните фішки. Порівну: як при звірці (двоє — свара, більше — відкладаєте карти).</li>' +
      '<li>Карти відкриваються клацанням по одній, як у покері. Відкрита карта означає, що ви світлий.</li>' +
      '<li>Базову ставку можна змінити будь-коли кнопкою «Ставка» вгорі. Вона діє з наступної роздачі.</li></ul></div>' +
      verLine() +
      '<div class="actions"><button class="btn primary" data-act="close">Зрозуміло</button></div>');
  }

  function showGameOver() {
    const won = S.result && S.result.won;
    const me = S.players[H];
    const bots = S.players.filter((p) => !p.human && !p.out).length;
    const def = Math.max(settings.chips, S.ante * 10);
    openModal(
      '<h2>' + (won ? 'Ви виграли стіл' : 'Фішки скінчилися') + '</h2>' +
      '<p>' + (won ? 'Усі боти вибули. У вас ' + me.chips + ' фішок.'
        : 'Вам не вистачає фішок на базову ставку ' + S.ante + '. Поповніть фішки, щоб повернутися за стіл' + (bots ? ' (там ще ' + bots + ' ' + (bots === 1 ? 'суперник' : bots < 5 ? 'суперники' : 'суперників') + ')' : '') + ', або почніть нову гру.') + '</p>' +
      (won ? '' : '<div class="opt-row"><h3>Скільки фішок додати</h3><input id="rebuy-in" class="field num" type="number" inputmode="numeric" min="1" step="100" value="' + def + '"></div>') +
      '<div class="actions">' + (won ? '' : '<button class="btn primary" data-act="rebuy">Поповнити і грати далі</button>') +
      '<button class="btn' + (won ? ' primary' : '') + '" data-act="new">Нова гра</button></div>');
  }

  function doRebuy() {
    const f = $('#rebuy-in');
    const v = Math.round(Number(f ? f.value : 0));
    if (!(v > 0) || S.players[H].chips + v < S.ante) { if (f) f.focus(); return; }
    E.rebuy(S, H, v);
    if (!E.resume(S)) { render(); return; }
    closeModal();
    ui.lastDeal = -1;
    startRound();
  }

  function startGame() {
    const field = $('#pname');
    settings.name = cleanName(field ? field.value : settings.name);
    try { localStorage.setItem('seka-name', settings.name); } catch (e) { /* без збереження */ }
    // базова ставка ≥1, стартових фішок — щонайменше 10 базових ставок
    settings.ante = Math.max(1, Math.min(100000, Math.round(Number(settings.ante)) || 20));
    settings.chips = Math.max(settings.ante * 10, Math.min(10000000, Math.round(Number(settings.chips)) || 1000));
    try {
      localStorage.setItem('seka-setup', JSON.stringify({ bots: settings.bots, seat: settings.seat, chips: settings.chips, ante: settings.ante, twoAces: settings.twoAces }));
    } catch (e) { /* без збереження */ }
    closeModal();
    const pool = B.PERSONAS.slice();
    E.shuffle(pool);
    const players = pool.slice(0, settings.bots).map((p) => ({ name: p.name, persona: p }));
    H = Math.min(settings.seat, settings.bots);
    players.splice(H, 0, { name: settings.name || 'Ви', human: true });
    S = E.newGame({ players, chips: settings.chips, ante: settings.ante, twoAces: settings.twoAces });
    ui.lastDeal = -1; ui.flipKey = ''; ui.turnKey = '';
    startRound();
  }

  document.addEventListener('keydown', (e) => {
    const pk = e.target.closest && e.target.closest('[data-act="peekcard"]');
    if (pk && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); peekCard(Number(pk.dataset.i)); return; }
    if (e.key === 'Escape' && document.body.classList.contains('log-open') && $('#modal').hidden) setLog(false);
    if (e.key === 'Escape' && !$('#modal').hidden && S && S.phase !== 'gameover') closeModal();
  });

  showSetup();
})();
