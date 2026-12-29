/* Онлайн-клієнт «Секи»: вхід за кодом, лобі, стіл. Уся логіка гри — на сервері. */
(function () {
  'use strict';
  const E = window.Seka;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const SEATS = 10;

  /* ---------- Вигляд (як у грі з ботами) ---------- */
  const FELTS = [
    { id: 'green', name: 'Зелена', a: '#14403a', b: '#081c19' }, { id: 'blue', name: 'Синя', a: '#1b3d6b', b: '#0a1830' },
    { id: 'wine', name: 'Бордова', a: '#55202f', b: '#260c15' }, { id: 'graphite', name: 'Графіт', a: '#383b40', b: '#17181a' },
    { id: 'violet', name: 'Фіолетова', a: '#43306e', b: '#1c1232' }, { id: 'brown', name: 'Коричнева', a: '#573d26', b: '#271a0f' }
  ];
  const THEMES = [['dark', 'Темна'], ['light', 'Світла']];
  const BACKS = [['plaid', 'Клітка'], ['blue', 'Синя'], ['red', 'Червона'], ['green', 'Зелена'], ['night', 'Нічна'], ['lattice', 'Ромби']];
  const look = { felt: 'green', back: 'plaid' };
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* без збереження */ } }
  };
  Object.assign(look, store.get('seka-look', {}));
  if (!FELTS.some((f) => f.id === look.felt)) look.felt = 'green';
  if (!BACKS.some((b) => b[0] === look.back)) look.back = 'plaid';
  if (!THEMES.some((t) => t[0] === look.theme)) look.theme = 'dark';
  function applyLook() {
    document.documentElement.dataset.felt = look.felt;
    document.documentElement.dataset.theme = look.theme;
    const tc = document.querySelector('meta[name="theme-color"]');
    if (tc) tc.content = look.theme === 'light' ? '#f1eadc' : '#0b2421';
    store.set('seka-look', look);
  }
  applyLook();

  /* ---------- Стан ---------- */
  let ws = null, V = null, retry = 0, stopped = false;
  let session = store.get('seka-online', null); // { room, token }
  let myName = String(store.get('seka-name', '') || '').slice(0, 14);
  const ui = { shown: [false, false, false], deal: -1, handDeal: -1, pendingPeek: -1, darkAmt: 0, raiseAmt: 0, turnKey: '', recvAt: 0, mode: '' };
  const urlRoom = (new URLSearchParams(location.search).get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);

  /* ---------- З'єднання ---------- */
  function connect() {
    if (stopped) return;
    ws = new WebSocket(window.SEKA_SERVER || ((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws'));
    setConn('Під’єднуюсь…');
    ws.onopen = () => {
      retry = 0; setConn('');
      if (session && session.room && session.token) send({ t: 'join', room: session.room, token: session.token, name: myName });
      else render();
    };
    ws.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch (x) { return; }
      if (m.t === 'vpeers' || m.t === 'vsig') { if (window.SekaVoice) window.SekaVoice.onMsg(m); return; }
      if (m.t === 'joined') {
        session = { room: m.room, token: m.token }; store.set('seka-online', session);
        history.replaceState(null, '', '?room=' + m.room);
        if (window.SekaVoice) window.SekaVoice.onOpen();
      } else if (m.t === 'chathist') {
        chat.list = m.msgs || []; chat.seen = chat.list.length ? chat.list[chat.list.length - 1].id : 0; chat.unread = 0; renderChat(); renderTop();
      } else if (m.t === 'chat') {
        onChat(m.m);
      } else if (m.t === 'state') {
        V = m; ui.recvAt = Date.now(); render(); checkVersion(); anteVoteUI();
        // господар: запам'ятовуємо налаштування столу, щоб наступний стіл створився з ними
        if (m.host && m.settings) store.set('seka-settings', m.settings);
      } else if (m.t === 'error') {
        if (m.code === 'noroom') { session = null; chat.list = []; chat.unread = 0; setChat(false); store.set('seka-online', null); V = null; render(); }
        if (m.code === 'replaced') { stopped = true; setConn('Цей стіл відкрито в іншій вкладці. Оновіть сторінку, щоб грати тут.'); }
        toast(m.msg);
      }
    };
    ws.onclose = (ev) => {
      if (stopped) return;
      setConn(retry >= 3 && !V ? 'Сервер гри недоступний. Онлайн-гра запрацює, коли сервер увімкнеться (на безкоштовному хостингу це до хвилини). Поки що можна потренуватися з ботами.' : 'Немає зв’язку з сервером. Перепідключаюсь…');
      retry = Math.min(retry + 1, 6);
      setTimeout(connect, ev && ev.code === 1012 ? 0 : 400 * retry); // 1012: сервер перезапускається
    };
  }
  function send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); else toast('Немає зв’язку з сервером.'); }
  function setConn(t) { const c = $('#conn'); c.hidden = !t; c.textContent = t; }
  let toastT = null;
  function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { el.hidden = true; }, 3500); }
  setInterval(() => send({ t: 'ping' }), 25000);
  if (window.SekaVoice) window.SekaVoice.init({ send, toast });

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

  /* ---------- Екрани ---------- */
  function render() {
    if (window.SekaVoice) window.SekaVoice.setRoom(!!V);
    renderTop();
    if (!V) return renderHome();
    if (V.phase === 'lobby') return renderLobby();
    return renderGame();
  }

  function renderTop() {
    let h = '';
    if (V) h += '<button class="btn ghost code-chip" data-act="copy" title="Скопіювати посилання на стіл">Стіл <b>' + esc(V.room) + '</b></button>';
    if (V && V.game && V.host) {
      h += '<button class="btn ghost hide-m" data-act="ante">Ставка ' + V.game.ante + (V.game.pendingAnte ? ' → ' + V.game.pendingAnte : '') + '</button>';
      h += '<button class="btn ghost hide-m" data-act="timers">Таймер ' + (V.settings.turnTime ? V.settings.turnTime + ' с' : '∞') + '</button>';
    }
    h += '<button class="btn ghost hide-m" data-act="looks">Вигляд</button><button class="btn ghost hide-m" data-act="rules">Правила</button>';
    if (V) h += '<button class="btn ghost hide-m" data-act="menu">Меню</button>';
    if (V) h += '<button class="icon-btn chat-btn" data-act="chatopen" aria-label="Чат' + (chat.unread ? ', нових: ' + chat.unread : '') + '" aria-pressed="' + !$('#chat').hidden + '"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a7 7 0 0 1-10.2 6.2L4 19.5l1.4-4.3A7 7 0 1 1 20 12z"></path></svg>' + (chat.unread ? '<i class="badge">' + (chat.unread > 9 ? '9+' : chat.unread) + '</i>' : '') + '</button>';
    // телефон: замість кнопок — журнал і меню іконками
    if (V && V.game) h += '<button class="icon-btn only-m" id="logBtn" data-act="logopen" aria-label="Журнал ходів" aria-pressed="' + document.body.classList.contains('log-open') + '"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h12"></path><circle cx="4" cy="6" r="1"></circle><circle cx="4" cy="12" r="1"></circle><circle cx="4" cy="18" r="1"></circle></svg></button>';
    h += '<button class="icon-btn only-m" data-act="menu" aria-label="Меню"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"></path></svg></button>';
    $('#topActions').innerHTML = h;
    document.body.classList.toggle('in-game', !!(V && V.game));
    if (!(V && V.game)) document.body.classList.remove('log-open');
    if (!V && !$('#chat').hidden) setChat(false);
  }

  /* ---------- Чат ---------- */
  const QUICK = ['👍', '😂', '🔥', '😮', '😡', '🤝', '👏', '🍀'];
  const EMOJI = ['😀', '😂', '🤣', '😉', '😎', '🤔', '😮', '😱', '😡', '😭', '🥳', '😴', '🙈', '🤡', '😈', '🤑',
    '👍', '👎', '👏', '🙌', '🤝', '💪', '🙏', '👀', '🔥', '💥', '💰', '💸', '🍀', '🎉', '❤️', '💔',
    '♠️', '♥️', '♣️', '♦️', '🃏', '🎲', '🎰', '🏆', '😏', '🤞', '🫡', '🥶', '🤯', '🫠', '😬', '🥱'];
  const chat = { list: [], unread: 0, seen: 0 };
  const myKey = () => (session && session.token ? session.token.slice(0, 8) : '');
  const isEmojiOnly = (t) => t.length <= 16 && /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\uFE0F|\u200D|\s)+$/u.test(t);
  const hhmm = (ts) => { const d = new Date(ts); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  function chatLi(c) {
    const li = document.createElement('li');
    const mine = c.from === myKey();
    li.className = 'cm' + (mine ? ' mine' : '') + (isEmojiOnly(c.text) ? ' big' : '');
    const h = document.createElement('div'); h.className = 'cm-h';
    h.textContent = (mine ? 'Ви' : c.name) + ' · ' + hhmm(c.ts);
    const t = document.createElement('div'); t.className = 'cm-t'; t.textContent = c.text;
    li.appendChild(h); li.appendChild(t);
    return li;
  }
  function renderChat() {
    const ol = $('#chatlist');
    ol.innerHTML = '';
    if (!chat.list.length) { const li = document.createElement('li'); li.className = 'cm-empty'; li.textContent = 'Поки тихо. Напишіть щось або надішліть емоджі.'; ol.appendChild(li); }
    chat.list.forEach((c) => ol.appendChild(chatLi(c)));
    ol.scrollTop = ol.scrollHeight;
  }
  function onChat(c) {
    if (chat.list.some((x) => x.id === c.id)) return;
    const open = !$('#chat').hidden;
    chat.list.push(c); if (chat.list.length > 100) chat.list.shift();
    if (open) {
      const ol = $('#chatlist'), atEnd = ol.scrollHeight - ol.scrollTop - ol.clientHeight < 60;
      const empty = ol.querySelector('.cm-empty'); if (empty) empty.remove();
      ol.appendChild(chatLi(c));
      if (atEnd || c.from === myKey()) ol.scrollTop = ol.scrollHeight;
    } else if (c.from !== myKey()) { chat.unread++; renderTop(); }
    // емоджі від інших спливає над столом, поки чат закрито
    if (!open && c.from !== myKey() && isEmojiOnly(c.text)) flyEmoji(c);
  }
  function flyEmoji(c) {
    const el = document.createElement('div');
    el.className = 'fly-e'; el.style.left = (15 + Math.random() * 70) + '%';
    const e = document.createElement('span'); e.textContent = c.text;
    const n = document.createElement('small'); n.textContent = c.name;
    el.appendChild(e); el.appendChild(n);
    $('#fly').appendChild(el);
    setTimeout(() => el.remove(), 2600);
  }
  // Згорнути чат чи журнал до одного заголовка, щоб не затуляли стіл; вибір пам'ятається
  function setChatMin(on) {
    document.body.classList.toggle('chat-min', on);
    store.set('seka-chatmin', on);
    const b = document.querySelector(".cmin-btn"); if (b) { b.setAttribute('aria-expanded', String(!on)); b.setAttribute('aria-label', on ? 'Розгорнути чат' : 'Згорнути чат'); }
    if (!on) { chat.unread = 0; const ol = $('#chatlist'); ol.scrollTop = ol.scrollHeight; renderTop(); }
  }
  function setLogMin(on) {
    document.body.classList.toggle('log-min', on);
    store.set('seka-logmin', on);
    const b = document.querySelector(".lmin-btn"); if (b) { b.setAttribute('aria-expanded', String(!on)); b.setAttribute('aria-label', on ? 'Розгорнути журнал' : 'Згорнути журнал'); }
  }
  // Телефон: екранна клавіатура не повинна ховати поле вводу; підганяємо шторку під видиму частину екрана
  if (window.visualViewport) {
    const fit = () => {
      const vv = window.visualViewport, r = document.documentElement.style;
      r.setProperty('--kb', Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) + 'px');
      r.setProperty('--vvh', Math.round(vv.height) + 'px');
    };
    window.visualViewport.addEventListener('resize', fit); window.visualViewport.addEventListener('scroll', fit); fit();
  }
  function setChat(open) {
    const el = $('#chat');
    el.hidden = !open;
    document.body.classList.toggle('chat-open', open);
    if (open) {
      setChatMin(!!store.get('seka-chatmin', false));
      chat.unread = 0; renderChat();
      if (!$('#chatquick').firstChild) $('#chatquick').innerHTML = QUICK.map((e) => '<button type="button" class="qe" data-act="chatquick" data-e="' + e + '" aria-label="Надіслати ' + e + '">' + e + '</button>').join('');
      if (!$('#chatpick').firstChild) $('#chatpick').innerHTML = EMOJI.map((e) => '<button type="button" class="qe" data-act="chatadd" data-e="' + e + '">' + e + '</button>').join('');
      if (window.matchMedia('(min-width: 761px)').matches) $('#chatin').focus();
    } else $('#chatpick').hidden = true;
    renderTop();
  }
  function sendChat(text) {
    text = String(text || '').trim();
    if (!text) return false;
    send({ t: 'chat', text });
    return true;
  }
  $('#chatform').addEventListener('submit', (e) => {
    e.preventDefault();
    const i = $('#chatin');
    if (sendChat(i.value)) { i.value = ''; $('#chatpick').hidden = true; }
  });

  function renderHome() {
    ui.mode = 'home';
    $('#screen').innerHTML =
      '<section class="home sheet-like">' +
      '<div class="fan" aria-hidden="true">' + backHTML(0) + backHTML(1) + backHTML(2) + '</div>' +
      '<h2>Гра з друзями</h2>' +
      '<p class="note">Створіть стіл і надішліть друзям код або посилання. Кожен грає зі свого телефона чи комп’ютера, карти бачить лише власник.</p>' +
      '<div class="opt-row"><h3>Ваше ім’я</h3><input id="hname" class="field" type="text" maxlength="14" autocomplete="nickname" placeholder="Наприклад, Андрій" value="' + esc(myName) + '"></div>' +
      '<div class="home-actions">' +
      '<div class="opt-row"><h3>Увійти за кодом</h3><div class="row"><input id="hcode" class="field code" type="text" maxlength="5" autocapitalize="characters" autocomplete="off" placeholder="Код столу" value="' + esc(urlRoom) + '">' +
      '<button class="btn primary" data-act="joinroom">Увійти</button></div></div>' +
      '<div class="or">або</div>' +
      '<button class="btn' + (urlRoom ? '' : ' primary') + ' wide" data-act="create">Створити новий стіл</button>' +
      '</div>' +
      '<p class="note small"><a href="solo.html">Потренуватися з ботами</a></p>' + verLine() +
      '</section>';
    const f = urlRoom ? $('#hname') : null;
    if (f && !f.value) f.focus();
  }

  function readName() {
    const f = $('#hname');
    const n = String(f ? f.value : myName).replace(/[<>&"'`\\]/g, '').trim().slice(0, 14);
    if (!n) { toast('Вкажіть ім’я.'); if (f) f.focus(); return null; }
    myName = n; store.set('seka-name', n);
    return n;
  }

  /* ---------- Лобі ---------- */
  // місце j із n (j=0 внизу, далі за годинниковою стрілкою); для 8–10 місць овал ширший
  function seatPos(j, n) {
    n = n || SEATS;
    const a = (90 + j * 360 / n) * Math.PI / 180;
    const rx = n >= 8 ? 40 : 36, ry = n >= 8 ? 38 : 36;
    return { x: 50 + rx * Math.cos(a), y: 50 + ry * Math.sin(a) };
  }
  const rot = (i) => (i - (V.me === null ? 0 : V.me) + SEATS) % SEATS;

  function renderLobby() {
    if (ui.mode !== 'lobby') {
      ui.mode = 'lobby';
      $('#screen').innerHTML = '<section class="lobby sheet-like">' +
        '<div class="lcode"><span>Код столу</span><b id="lcode"></b><button class="btn small" data-act="copy">Скопіювати посилання</button></div>' +
        '<p class="note">Надішліть друзям код або посилання. Хто зайде, одразу сяде на вільне місце; пересісти можна, натиснувши на інше вільне місце.</p>' +
        '<div id="lseats"></div><div id="lsettings"></div><div id="lactions" class="actions"></div></section>';
    }
    $('#lcode').textContent = V.room;
    // місця
    let h = '<div class="mini big"><div class="mrim"></div>';
    for (let i = 0; i < SEATS; i++) {
      const q = seatPos(rot(i)), s = V.seats[i];
      const style = ' style="--x:' + q.x.toFixed(1) + ';--y:' + q.y.toFixed(1) + '"';
      if (s) {
        h += '<div class="mseat taken' + (i === V.me ? ' mine' : '') + (s.connected ? '' : ' off') + '"' + style + '>' +
          '<b>' + esc(s.name) + '</b>' + (s.host ? '<small>господар</small>' : i === V.me ? '<small>ви</small>' : '') + '</div>';
      } else {
        h += '<button type="button" class="mseat" data-act="sit" data-seat="' + i + '"' + style + ' aria-label="Сісти на місце ' + (i + 1) + '"><small>вільно</small></button>';
      }
    }
    h += '</div>';
    const n = V.seats.filter(Boolean).length;
    h += '<p class="note center">За столом ' + n + ' з ' + SEATS + (V.spectators ? ', ще ' + V.spectators + ' дивиться' : '') + '. Хід іде за годинниковою стрілкою.</p>';
    $('#lseats').innerHTML = h;
    // налаштування (не перемальовуємо, поки господар щось вводить)
    const ls = $('#lsettings');
    if (!ls.contains(document.activeElement)) {
      const st = V.settings;
      if (V.host) {
        ls.innerHTML =
          '<div class="opt-row"><h3>Стартові фішки</h3>' + seg('chips', [500, 1000, 2000, 5000], st.chips) + numIn('chips', st.chips, 100) + '</div>' +
          '<div class="opt-row"><h3>Базова ставка</h3>' + seg('ante', [10, 20, 50, 100], st.ante) + numIn('ante', st.ante, 1) + '</div>' +
          '<div class="opt-row"><h3>Два тузи = 22 очки</h3>' + seg('twoAces', [true, false], st.twoAces, ['Так', 'Ні']) + '</div>' +
          timersHTML(st);
      } else {
        ls.innerHTML = '<div class="opt-row"><h3>Налаштування господаря</h3><p class="note">Стартові фішки <b>' + st.chips + '</b> · базова ставка <b>' + st.ante +
          '</b> · два тузи = 22: <b>' + (st.twoAces ? 'так' : 'ні') + '</b><br>' + timersText(st) + '</p></div>';
      }
    }
    let a = '';
    if (V.me !== null) a += '<button class="btn" data-act="stand">Встати з-за столу</button>';
    if (V.host) a += '<button class="btn primary" data-act="start"' + (n < 2 ? ' disabled' : '') + '>' + (n < 2 ? 'Чекаємо гравців…' : 'Почати гру (' + n + ')') + '</button>';
    else a += '<span class="note">Гру починає господар.</span>';
    $('#lactions').innerHTML = a;
  }

  function seg(name, values, cur, labels) {
    return '<div class="seg" data-name="' + name + '">' + values.map((v, i) =>
      '<button type="button" data-act="set" data-name="' + name + '" data-val="' + v + '" aria-pressed="' + (String(cur) === String(v)) + '">' + (labels ? labels[i] : v) + '</button>').join('') + '</div>';
  }
  function numIn(name, cur, step) {
    return '<input class="field num" type="number" inputmode="numeric" min="1" step="' + step + '" data-name="' + name + '" value="' + cur + '" aria-label="Своя сума">';
  }
  function sendSettings(patch) {
    const st = Object.assign({}, V.settings, patch);
    send({ t: 'settings', chips: st.chips, ante: st.ante, twoAces: st.twoAces, turnTime: st.turnTime, svaraTime: st.svaraTime, pauseTime: st.pauseTime });
  }

  // Таймери налаштовує господар: у лобі й посеред гри
  const NOLIM = 'Без ліміту';
  function timersHTML(st) {
    return '<div class="opt-row"><h3>Час на хід</h3>' + seg('turnTime', [0, 30, 45, 60, 90, 120], st.turnTime, [NOLIM, '30 с', '45 с', '60 с', '90 с', '2 хв']) +
      '<input class="field num" type="number" inputmode="numeric" min="10" max="600" step="5" data-name="turnTime" value="' + (st.turnTime || '') + '" placeholder="Свій час, секунд" aria-label="Свій час на хід, секунд"></div>' +
      '<div class="opt-row"><h3>Час вирішити, чи вступати у свару</h3>' + seg('svaraTime', [0, 15, 30, 60], st.svaraTime, [NOLIM, '15 с', '30 с', '60 с']) + '</div>' +
      '<div class="opt-row"><h3>Пауза між роздачами</h3>' + seg('pauseTime', [0, 5, 10, 20], st.pauseTime, ['Поки всі не натиснуть «Далі»', '5 с', '10 с', '20 с']) + '</div>' +
      '<p class="note">«Без ліміту»: гра чекає, скільки треба, а господар може пропустити хід через «Меню». Хто втратив зв’язок, за того гра все одно сходить через 15 с.</p>';
  }
  function timersText(st) {
    const f = (v) => (v ? v + ' с' : 'без ліміту');
    return 'Час на хід <b>' + f(st.turnTime) + '</b> · на свару <b>' + f(st.svaraTime) + '</b> · пауза <b>' + (st.pauseTime ? st.pauseTime + ' с' : 'до «Далі»') + '</b>';
  }
  function showTimers() {
    openModal('<h2>Таймери</h2><div id="timersBox">' + timersHTML(V.settings) + '</div>' +
      '<p class="note">Зміни діють одразу: той, хто зараз ходить, отримує новий час повністю.</p>' +
      '<div class="actions"><button class="btn primary" data-act="close">Готово</button></div>');
  }

  /* ---------- Гра ---------- */
  function renderGame() {
    if (ui.mode !== 'game') {
      ui.mode = 'game';
      document.body.classList.toggle('log-min', !!store.get('seka-logmin', false));
      $('#screen').innerHTML = '<div class="layout"><section class="table" aria-label="Стіл">' +
        '<div class="stage"><div class="rim" aria-hidden="true"></div><div id="opps" class="opps"></div><div id="center" class="center"></div></div>' +
        '<div id="msg" class="msg" aria-live="polite"></div><div id="me" class="me"></div></section>' +
        '<aside class="log" aria-label="Хід гри"><div class="log-head"><h2 data-act="logmin">Хід гри</h2><button class="icon-btn lmin-btn hide-m" data-act="logmin" aria-label="Згорнути журнал" aria-expanded="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"></path></svg></button><button class="icon-btn only-m" data-act="logclose" aria-label="Закрити журнал"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg></button></div><ol id="log"></ol></aside></div>';
    }
    const g = V.game;
    if (g.dealNo !== ui.deal) { ui.deal = g.dealNo; ui.shown = [false, false, false]; ui.dealAnim = true; }
    // свої карти прийшли: відкриваємо ту, на яку натиснули, або всі, якщо їх показали інакше
    const me = V.me !== null ? g.players[V.me] : null;
    if (me && me.hand && ui.handDeal !== g.dealNo) {
      ui.handDeal = g.dealNo;
      if (ui.pendingPeek >= 0) ui.shown[ui.pendingPeek] = true; else ui.shown = [true, true, true];
    }
    ui.pendingPeek = -1;
    // гравцям — лише зайняті місця, рівномірно по колу від вас; глядачам — усі 10 місць, щоб було куди сісти
    let slots;
    if (V.me === null) slots = g.players.map((p) => ({ p, j: p.id, n: SEATS }));
    else {
      const occ = g.players.filter((p) => !p.empty).sort((a, b) => rot(a.id) - rot(b.id));
      slots = occ.map((p, k) => ({ p, j: k, n: occ.length }));
    }
    $('#opps').className = 'opps n' + (V.me === null ? SEATS : slots.length);
    $('#opps').innerHTML = slots.map((s) => seatHTML(s.p, s.j, s.n)).join('');
    renderCenter();
    renderMe();
    $('#log').innerHTML = '';
    V.log.slice().reverse().forEach((l) => { const li = document.createElement('li'); li.className = l.k; li.textContent = l.t; $('#log').appendChild(li); });
    ui.dealAnim = false;
    tick();
  }

  const endAt = () => (V && V.game && V.game.left ? ui.recvAt + V.game.left : 0);
  const secs = () => Math.max(0, Math.ceil((endAt() - Date.now()) / 1000));
  const cdHTML = () => (endAt() ? ' <span class="cd">' + secs() + ' с</span>' : '');
  const leftTxt = () => (endAt() ? ' Залишилось' + cdHTML() + '.' : ' Без обмеження часу.');

  function seatHTML(p, j, n) {
    const g = V.game, pos = seatPos(j, n);
    const style = 'style="--s:' + (j + 1) + ';--x:' + pos.x.toFixed(1) + ';--y:' + pos.y.toFixed(1) + '"';
    if (p.empty) {
      return V.me === null
        ? '<button class="seat empty" data-act="sit" data-seat="' + p.id + '" ' + style + '>Сісти сюди</button>'
        : '<div class="seat empty" ' + style + '>вільне місце</div>';
    }
    const isMe = p.id === V.me, info = V.seats[p.id];
    const turn = g.phase === 'betting' && g.turn === p.id;
    const rightOfMe = !isMe && g.phase === 'betting' && g.rightOf === p.id && me().inHand && !me().folded;
    const winner = g.result && g.result.winners && g.result.winners.includes(p.id);
    let cards = '', res = '';
    if (p.inHand && !isMe && (!p.folded || p.hand)) {
      cards = [0, 1, 2].map((i) => (p.hand ? cardHTML(p.hand[i], i) : backHTML(i))).join('');
      if (p.ev) res = '<div class="res">' + esc(p.ev.label) + ' · ' + p.ev.points + '</div>';
    }
    let badge = '';
    if (winner && g.result.amount) badge = '<span class="badge win">+' + g.result.amount + '</span>';
    else if (p.joining) badge = '<span class="badge">з наступної</span>';
    else if (p.sittingOut) badge = '<span class="badge">відійшов</span>';
    else if (p.out) badge = '<span class="badge">без фішок</span>';
    else if (p.folded && p.claim) badge = '<span class="badge dark">відклав</span>';
    else if (p.folded) badge = '<span class="badge">пас</span>';
    else if (p.allIn) badge = '<span class="badge win">ва-банк</span>';
    else if (p.dark) badge = '<span class="badge dark">втемну</span>';
    else if (turn) badge = '<span class="badge think">' + (isMe ? 'ваш хід' : 'ходить') + '</span>';
    const offline = info && !info.connected ? '<span class="badge off">без зв’язку</span>' : '';
    const cls = ['seat'];
    if (p.out || p.sittingOut) cls.push('out');
    if (p.folded) cls.push('folded');
    if (turn) cls.push('turn');
    if (winner) cls.push('win');
    if (p.hand && !isMe) cls.push('shown', 'cmp');
    if (isMe) cls.push('mine');
    if (ui.dealAnim && p.inHand) cls.push('deal');
    const say = turn ? 'ходить' + cdHTML() : (p.inHand ? [esc(p.last), p.paid ? 'у банку ' + p.paid : ''].filter(Boolean).join(' · ') : '');
    return '<div class="' + cls.join(' ') + '" ' + style + '>' +
      (rightOfMe ? '<span class="rt" title="Звірити можна лише з цим гравцем">праворуч від вас</span>' : '') +
      '<div class="who"><span class="nm">' + esc(p.name) + (g.dealer === p.id ? '<span class="dlr" title="Здає">здає</span>' : '') + '</span><span class="tag">' +
      (isMe ? 'ви' : info && info.host ? 'господар' : '') + '</span></div>' +
      '<div class="cards">' + cards + '</div>' + res +
      '<div class="meta"><span class="chips">' + p.chips + '</span>' + badge + offline + '</div>' +
      '<div class="say">' + say + '</div></div>';
  }

  const me = () => V.game.players[V.me] || {};
  const nameOf = (id) => (V.game.players[id] ? V.game.players[id].name : '');

  function resultText() {
    const r = V.game.result;
    if (!r) return '';
    const names = (ids) => ids.map(nameOf).join(' і ');
    if (r.type === 'fold') return nameOf(r.winners[0]) + ' забирає банк ' + r.amount + (r.viaCompare ? ': виграно звірку.' : ': решта спасувала.');
    if (r.type === 'svara' && r.samovar) return 'Самовар: ' + names(r.tied) + ' розігрує весь виграш. Банк ' + V.game.pot + ' на столі.';
    if (r.type === 'svara' && r.proposed) return 'Свара за згодою: ' + names(r.tied) + '. Банк ' + V.game.pot + ' лишається на столі.';
    if (r.type === 'svara') return 'Свара' + (r.tied.length > 2 ? ' на ' + r.tied.length : '') + ': ' + names(r.tied) + (r.points ? ', по ' + r.points : '') + '. Банк ' + V.game.pot + ' лишається на столі.';
    if (r.type === 'gameover') return 'Гру зупинено: за столом менше двох гравців із фішками. Поповніть фішки або зачекайте на інших.';
    return '';
  }

  function renderCenter() {
    const g = V.game;
    const won = g.phase === 'handover' && g.result && g.result.amount ? g.result.amount : 0;
    const val = won || g.pot;
    const n = val > 0 ? Math.max(1, Math.min(10, Math.ceil(val / (g.ante * 2)))) : 0;
    let chips = '';
    for (let i = 0; i < n; i++) chips += '<i class="ch c' + (i % 3) + '"></i>';
    $('#center').innerHTML = '<div class="pot"><small>' + (won ? 'Виграш' : 'Банк') + '</small><strong>' + val + '</strong>' +
      '<div class="chipRow" aria-hidden="true">' + chips + '</div></div>' +
      '<div class="stakes"><span><i class="lg">Ставка кола</i><i class="sm">Коло</i> <b>' + g.level + '</b></span><span><i class="lg">Базова</i><i class="sm">База</i> <b>' + g.ante + '</b>' + (g.pendingAnte ? ' (далі ' + g.pendingAnte + ')' : '') + '</span></div>';
    let msg = '', cls = 'msg';
    if (g.phase === 'betting') msg = g.turn === V.me ? 'Ваш хід.' : nameOf(g.turn) + ' ходить.';
    else if (g.phase === 'offer') { msg = nameOf(g.offer.from) + ' пропонує свару гравцю ' + nameOf(g.offer.to) + '.'; cls += ' svara'; }
    else if (g.phase === 'handover') { msg = resultText(); cls += ' win'; }
    else if (g.phase === 'svara') { msg = resultText(); cls += ' svara'; }
    else if (g.phase === 'gameover') msg = resultText();
    const av = g.anteVote;
    if (av) msg += ' · Голосування за ставку ' + av.v + ': ' + av.yes.length + ' з ' + av.voters.length + ' за';
    $('#msg').className = cls;
    $('#msg').innerHTML = esc(msg) + (g.phase === 'betting' || g.phase === 'offer' ? cdHTML() : '');
    // на телефоні — у центрі стола
    $('#center').insertAdjacentHTML('beforeend', '<div class="' + cls.replace('msg', 'cmsg') + '">' + esc(msg) + (g.phase === 'betting' && g.turn !== V.me ? cdHTML() : '') + '</div>');
  }

  function renderMe() {
    const g = V.game;
    if (V.me === null) {
      $('#me').className = 'me';
      const free = g.players.filter((p) => p.empty).length;
      $('#me').innerHTML = '<div class="combo dim">Ви дивитеся гру.' + (free ? ' Щоб грати, натисніть «Сісти сюди» на вільному місці: ви почнете з наступної роздачі.' : ' Вільних місць немає.') + '</div>';
      return;
    }
    const m = me(), info = V.seats[V.me] || {};
    const cls = ['me'];
    if (g.phase === 'betting' && g.turn === V.me) cls.push('turn');
    if (g.result && g.result.winners && g.result.winners.includes(V.me)) cls.push('win');
    let cards = '<div class="cards"></div>';
    const vis = (i) => m.hand && ui.shown[i];
    const nVis = m.inHand ? [0, 1, 2].filter(vis).length : 0;
    if (m.inHand) {
      const cc = ['cards'];
      if (m.folded) cc.push('mucked');
      if (ui.dealAnim) cc.push('deal');
      cards = '<div class="' + cc.join(' ') + '">' + [0, 1, 2].map((i) => (vis(i) ? cardHTML(m.hand[i], i, ui.flipIdx === i) : peekBackHTML(i))).join('') + '</div>';
    }
    ui.flipIdx = -1;
    let combo = '';
    if (m.inHand && nVis === 3 && m.ev) combo = '<div class="combo' + (m.folded ? ' dim' : '') + '">' + esc(m.ev.label) + ' · ' + m.ev.points + (m.folded ? (m.claim ? ' (карти відкладено: переможе така сама рука — буде свара)' : ' (ви спасували)') : '') + '</div>';
    else if (m.inHand && m.folded) combo = '<div class="combo dim">' + (m.claim ? 'Ваші карти відкладено: якщо переможе така сама рука, буде свара.' : 'Ви спасували. Свої карти можна подивитися дотиком.') + '</div>';
    else if (m.inHand) combo = '<div class="combo dim">' + (nVis ? 'Відкрито ' + nVis + ' з 3: торкніться наступної' : 'Торкніться карти, щоб відкрити її') + '</div>';
    else if (m.joining) combo = '<div class="combo dim">Ви сіли за стіл і почнете з наступної роздачі.</div>';
    else if (m.sittingOut || info.sitOut) combo = '<div class="combo dim">Ви відійшли: роздачі вас пропускають.</div>';
    else if (m.out) combo = '<div class="combo dim">У вас не лишилось фішок на базову ставку.</div>';
    $('#me').className = cls.join(' ');
    $('#me').innerHTML =
      '<div class="head"><span class="nm">' + esc(m.name) + (g.dealer === V.me ? '<span class="dlr" title="Здає">здає</span>' : '') + '</span><span class="chips">' + m.chips + '</span>' +
      (g.result && g.result.winners && g.result.winners.includes(V.me) && g.result.amount ? '<span class="badge win">+' + g.result.amount + '</span>' : '') +
      (m.allIn ? '<span class="badge win">ва-банк</span>' : m.dark ? '<span class="badge dark">втемну</span>' : '') + '</div>' +
      cards + combo + '<div class="controls" id="controls">' + controlsHTML() + '</div>' + extrasHTML();
  }

  function extrasHTML() {
    const g = V.game, m = me(), info = V.seats[V.me] || {};
    let h = '<div class="extras">';
    if (m.out && !m.sittingOut && !info.sitOut) h += '<button class="btn primary" data-act="rebuyopen">Поповнити фішки</button>';
    else if (m.chips < g.ante && !(m.inHand && !m.folded)) h += '<button class="btn" data-act="rebuyopen">Поповнити фішки</button>';
    h += info.sitOut ? '<button class="btn primary" data-act="sitback">Повернутися за стіл</button>' : '<button class="btn ghost" data-act="sitout">Відійти</button>';
    return h + '</div>';
  }

  // Ви програли звірку (або ва-банк): карти того, хто переграв, і обидві комбінації
  function duelHTML() {
    const g = V.game, m = me(), lt = g.lostTo;
    if (!lt || !m || !m.inHand) return '';
    const w = g.players[lt.id];
    if (!w || !w.hand || !w.ev) return '';
    const head = lt.how === 'tie' ? 'Порівну з гравцем ' + esc(w.name) + ': ваші карти відкладено'
      : lt.how === 'allin' ? (m.allIn ? 'Ва-банк: сильніші карти в гравця ' + esc(w.name) : 'Ва-банк гравця ' + esc(w.name) + ' сильніший')
      : 'Звірку виграв гравець ' + esc(w.name);
    return '<div class="duel"><div class="duel-cards">' + w.hand.map((c, i) => cardHTML(c, i)).join('') + '</div>' +
      '<div class="duel-t"><b>' + head + '</b><span class="win">' + esc(w.name) + ': ' + esc(w.ev.label) + ' · ' + w.ev.points + '</span>' +
      (m.ev ? '<span>У вас: ' + esc(m.ev.label) + ' · ' + m.ev.points + '</span>' : '') + '</div></div>';
  }

  function controlsHTML() { return duelHTML() + controlsInner(); }

  function controlsInner() {
    const g = V.game, m = me();
    if (g.phase === 'handover') {
      const ready = g.ready.includes(V.me);
      return (g.canSamovar ? '<div class="hint">Можна не забирати ' + g.result.amount + ', а розіграти весь банк: Самовар.</div><button class="btn" data-act="samovar">Самовар · ' + g.result.amount + '</button>' : '') +
        '<button class="btn primary" data-act="next"' + (ready ? ' disabled' : '') + '>' + (ready ? 'Чекаємо інших…' : 'Далі') + '</button>' +
        '<div class="hint">Наступна роздача почнеться, коли всі натиснуть «Далі»' + (endAt() ? ', або сама за' + cdHTML() : '') + '.</div>';
    }
    if (g.phase === 'offer') {
      if (g.offer.to === V.me) {
        return '<div class="hint">' + esc(nameOf(g.offer.from)) + ' поставив ' + (g.offer.paid || 0) + ' і пропонує свару: карти не звіряють, банк ' + g.pot + ' лишається, роздача починається заново. Відмовитесь — той, хто пропонував, може підняти ставку, потім ходите ви.' + (g.offer.canAccept ? '' : ' Погодитися не можна: гравець, що відклав карти, має таку саму руку, свара була б проти нього.') + cdHTML() + '</div>' +
          '<button class="btn primary" data-act="saccept"' + (g.offer.canAccept ? '' : ' disabled') + '>Погодитись</button><button class="btn" data-act="sdecline">Відмовитись</button>';
      }
      return '<div class="hint">Чекаємо відповіді: ' + esc(nameOf(g.offer.to)) + '…</div>';
    }
    if (g.phase === 'svara') {
      const sv = g.svara;
      if (sv && sv.candidates.includes(V.me)) {
        return '<div class="hint">' + (sv.samovar ? 'Можна вступити в Самовар, внісши суму всього банку: ' : 'Можна вступити у свару, внісши половину банку: ') + sv.cost + '.' + cdHTML() + '</div>' +
          '<button class="btn primary" data-act="sjoin">Вступити за ' + sv.cost + '</button><button class="btn" data-act="spass">Пропустити</button>';
      }
      return '<div class="hint">Свара: чекаємо, хто ще вступить…' + cdHTML() + '</div>';
    }
    if (g.phase === 'gameover') return '<div class="hint">' + esc(resultText()) + '</div>';
    if (g.phase !== 'betting') return '';
    if (g.turn !== V.me) {
      return !m.inHand || m.folded ? '<div class="hint">Ви не в цій роздачі, чекайте на розв’язку.</div>' : '<div class="hint">Чекайте свого ходу.</div>';
    }
    const leg = g.legal;
    if (!leg) return '';
    const key = g.dealNo + ':' + g.turn + ':' + g.level + ':' + (m.looked ? 1 : 0);
    if (ui.turnKey !== key) {
      ui.turnKey = key;
      ui.darkAmt = leg.dark ? leg.dark.min : 0;
      ui.raiseAmt = leg.raise ? leg.raise.min : 0;
    }
    let h = '<div class="trow">' + (endAt() ? '<div class="tbar" aria-hidden="true"><i></i></div><span class="tl">Ваш хід ·' + cdHTML() + '</span>' : '<span class="tl">Ваш хід · без обмеження часу</span>') + '</div>';
    if (leg.look) {
      h += '<button class="btn primary" data-act="look">Відкрити всі карти</button>';
      if (leg.check) h += '<button class="btn" data-act="check">Пропустити втемну</button>';
      if (leg.dark) h += '<div class="group"><button class="btn small" data-act="dm" aria-label="Менше">−</button><button class="btn" data-act="dark">Втемну<b>' + ui.darkAmt +
        '</b></button><button class="btn small" data-act="dp" aria-label="Більше">+</button></div>';
      h += '<button class="btn danger" data-act="fold">Пас</button>';
      if (leg.svara) h += '<button class="btn" data-act="svara">Свара · ' + g.level + '</button>';
      h += '<div class="hint">' + (leg.dark ? 'Втемну — від ' + leg.dark.min + ', наступний платить удвічі.'
        : m.acted ? 'Втемну можна лише раз, на першому колі: відкрийте карти.'
        : g.dealer === V.me ? 'Ви здаєте: втемну не можна, відкрийте карти.' : 'Фішок замало для темної ставки: відкрийте карти.') + '</div>';
      return h;
    }
    h += '<button class="btn danger" data-act="fold">Пас</button>';
    if (leg.keep) h += '<button class="btn primary" data-act="keep">Лишити ставку ' + g.level + '</button><div class="hint">Суперник відмовив у сварі. Можна підняти ставку або лишити як є.</div>';
    if (leg.call) h += '<button class="btn primary" data-act="call">Підтримати ' + g.level + '</button>';
    if (leg.raise) h += '<div class="group"><button class="btn small" data-act="rm" aria-label="Менше">−</button><button class="btn" data-act="raise">Підняти<b>' + ui.raiseAmt +
      '</b></button><button class="btn small" data-act="rp" aria-label="Більше">+</button></div>';
    if (leg.call) {
      h += '<button class="btn" data-act="open"' + (leg.open ? '' : ' disabled') + '>Звірив · ' + g.level + '</button>';
      const t = g.players[g.rightOf];
      h += '<div class="hint">' + (t ? (leg.open ? 'Звірити можна лише з гравцем праворуч: ' + esc(t.name) + '.' : t.dark ? esc(t.name) + ' (праворуч) грає втемну: звірити поки не можна.' : 'Звірити з гравцем праворуч (' + esc(t.name) + ') можна після першого кола.') : '') + '</div>';
    }
    if (leg.allIn) {
      h += '<button class="btn primary" data-act="allin">Ва-банк · ' + m.chips + ': показати карти</button>' +
        '<div class="hint">Не вистачає на ' + g.level + '. Ва-банк: ставите все й показуєте карти всім, хто в грі.</div>';
    }
    if (leg.svara) h += '<button class="btn" data-act="svara">Свара · ' + g.level + '</button>';
    return h;
  }

  // Відлік часу на екрані
  function tick() {
    const s = secs();
    document.querySelectorAll('.cd').forEach((el) => { el.textContent = s + ' с'; });
    const bar = document.querySelector('.tbar i');
    if (bar && V && V.game) {
      const total = Math.max(1, V.settings.turnTime) * 1000;
      bar.style.width = Math.max(0, Math.min(100, (endAt() - Date.now()) / total * 100)) + '%';
    }
  }
  setInterval(tick, 250);

  /* ---------- Дії ---------- */
  function act(type, amount) { send({ t: 'act', a: { type, amount } }); }

  function peekCard(i) {
    const g = V && V.game, m = g && V.me !== null ? me() : null;
    if (!m || !m.inHand || ui.shown[i]) return;
    if (m.hand) { ui.shown[i] = true; ui.flipIdx = i; return renderMe(); }
    ui.pendingPeek = i;
    send({ t: 'peek' });
  }

  function step(a) {
    const leg = V.game.legal;
    if (!leg) return;
    const dark = a === 'dm' || a === 'dp';
    const range = dark ? leg.dark : leg.raise;
    if (!range) return;
    let v = dark ? ui.darkAmt : ui.raiseAmt;
    v += (a === 'dp' || a === 'rp') ? V.game.ante : -V.game.ante;
    v = Math.max(range.min, Math.min(range.max, v));
    if (dark) ui.darkAmt = v; else ui.raiseAmt = v;
    $('#controls').innerHTML = controlsHTML();
    tick();
  }

  async function copyLink() {
    const url = location.origin + location.pathname + '?room=' + V.room;
    try { await navigator.clipboard.writeText(url); toast('Посилання скопійовано: ' + url); }
    catch (e) { openModal('<h2>Посилання на стіл</h2><p class="note">Скопіюйте й надішліть друзям:</p><input class="field" readonly value="' + esc(url) + '" onfocus="this.select()"><div class="actions"><button class="btn primary" data-act="close">Готово</button></div>'); }
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    const a = b.dataset.act;
    switch (a) {
      case 'create': { const n = readName(); if (n) send({ t: 'create', name: n, settings: store.get('seka-settings', null) }); return; }
      case 'joinroom': {
        const n = readName(); if (!n) return;
        const code = String($('#hcode').value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (code.length !== 5) { toast('Код столу — 5 символів.'); $('#hcode').focus(); return; }
        session = null; send({ t: 'join', room: code, name: n }); return;
      }
      case 'copy': return copyLink();
      case 'sit': return send({ t: 'sit', seat: Number(b.dataset.seat) });
      case 'stand': return send({ t: 'stand' });
      case 'set': {
        const name = b.dataset.name, raw = b.dataset.val;
        const val = raw === 'true' ? true : raw === 'false' ? false : Number(raw);
        b.parentElement.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        const f = b.closest('.opt-row').querySelector('input.num');
        if (f) f.value = val || '';
        return sendSettings({ [name]: val });
      }
      case 'start': return send({ t: 'start' });
      case 'peekcard': return peekCard(Number(b.dataset.i));
      case 'look': ui.pendingPeek = -1; ui.shown = [true, true, true]; ui.handDeal = -1; return act('look');
      case 'fold': case 'check': case 'keep': case 'call': case 'open': case 'allin': case 'svara': return act(a);
      case 'dark': return act('dark', ui.darkAmt);
      case 'raise': return act('raise', ui.raiseAmt);
      case 'dm': case 'dp': case 'rm': case 'rp': return step(a);
      case 'saccept': return send({ t: 'respond', accept: true });
      case 'sdecline': return send({ t: 'respond', accept: false });
      case 'sjoin': return send({ t: 'sjoin' });
      case 'spass': return send({ t: 'spass' });
      case 'next': return send({ t: 'next' });
      case 'samovar': return send({ t: 'samovar' });
      case 'sitout': closeModal(); return send({ t: 'sitout', on: true });
      case 'sitback': closeModal(); return send({ t: 'sitout', on: false });
      case 'rebuyopen': return showRebuy();
      case 'rebuy': {
        const v = Math.round(Number($('#rebuy-in').value));
        if (!(v > 0)) return $('#rebuy-in').focus();
        send({ t: 'rebuy', amount: v }); return closeModal();
      }
      case 'ante': return showAnte();
      case 'antevote': { ui.voteModal = false; send({ t: 'antevote', yes: b.dataset.val === '1' }); return closeModal(); }
      case 'antepick': { $('#ante-in').value = b.dataset.val; return; }
      case 'anteapply': { send({ t: 'ante', v: Number($('#ante-in').value) }); return closeModal(); }
      case 'menu': return showMenu();
      case 'chatopen': return setChat($('#chat').hidden);
      case 'chatclose': return setChat(false);
      case 'chatmin': if (window.matchMedia('(max-width: 760px)').matches) return; return setChatMin(!document.body.classList.contains('chat-min'));
      case 'logmin': return setLogMin(!document.body.classList.contains('log-min'));
      case 'chatemoji': { const p = $('#chatpick'); p.hidden = !p.hidden; return; }
      case 'chatquick': return void sendChat(b.dataset.e);
      case 'chatadd': { const i = $('#chatin'); i.value += b.dataset.e; i.focus(); return; }
      case 'logopen': return setLog(!document.body.classList.contains('log-open'));
      case 'logclose': return setLog(false);
      case 'endgame': send({ t: 'end' }); return closeModal();
      case 'skip': send({ t: 'skip' }); return closeModal();
      case 'timers': return showTimers();
      case 'leave': {
        if (V && V.me !== null) send({ t: 'stand' });
        session = null; store.set('seka-online', null); V = null; ui.mode = ''; chat.list = []; chat.unread = 0; setChat(false);
        history.replaceState(null, '', location.pathname);
        stopped = false; closeModal();
        try { ws.close(); } catch (x) { /* вже закрито */ }
        return render();
      }
      case 'looks': return showLook();
      case 'felt': case 'back': case 'theme': look[a] = b.dataset.val; applyLook(); showLook(); if (V) render(); else renderHome(); return;
      case 'rules': return showRules();
      case 'changes': return showChanges();
      case 'close': return closeModal();
    }
  });

  // Своя сума в налаштуваннях господаря
  document.addEventListener('change', (e) => {
    const f = e.target;
    if (f.classList && f.classList.contains('num') && f.dataset.name && V && V.host && (V.phase === 'lobby' || f.dataset.name === 'turnTime')) {
      let v = Math.round(Number(f.value));
      if (f.dataset.name === 'turnTime' && v > 0) v = Math.max(10, Math.min(600, v));
      if (v >= 0) { f.value = v; sendSettings({ [f.dataset.name]: v }); }
      const sg = f.closest('.opt-row').querySelector('.seg');
      if (sg) sg.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(Number(x.dataset.val) === v)));
      f.blur();
    }
  });
  document.addEventListener('keydown', (e) => {
    const pk = e.target.closest && e.target.closest('[data-act="peekcard"]');
    if (pk && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); peekCard(Number(pk.dataset.i)); return; }
    if (e.key === 'Enter' && e.target.id === 'hcode') { e.preventDefault(); document.querySelector('[data-act="joinroom"]').click(); }
    if (e.key === 'Escape' && !$('#modal').hidden) closeModal();
    else if (e.key === 'Escape' && !$('#chat').hidden) setChat(false);
    else if (e.key === 'Escape' && document.body.classList.contains('log-open')) setLog(false);
  });

  function setLog(open) {
    document.body.classList.toggle('log-open', open);
    const b = $('#logBtn');
    if (b) b.setAttribute('aria-pressed', String(open));
  }

  /* ---------- Версія ---------- */
  const VER = window.SEKA_VERSION || { version: '', date: '', changes: [] };
  const fmtDate = (d) => (d ? d.split('-').reverse().join('.') : '');
  let verWarned = false;
  function verLine() {
    return VER.version ? '<p class="ver">Версія ' + VER.version + ' від ' + fmtDate(VER.date) + ' · <button type="button" class="linkbtn" data-act="changes">Що нового</button></p>' : '';
  }
  function showChanges() {
    openModal('<h2>Що нового</h2><ol class="changes">' + VER.changes.map((c) =>
      '<li><h3>Версія ' + c.v + '<small>' + fmtDate(c.date) + '</small></h3><ul>' + c.items.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul></li>').join('') +
      '</ol><div class="actions"><button class="btn primary" data-act="close">Зрозуміло</button></div>');
  }
  // Сервер новіший (або старіший) за сторінку: просимо оновити, щоб правила збігалися
  function checkVersion() {
    if (verWarned || !V || !V.version || !VER.version || V.version === VER.version) return;
    verWarned = true;
    toast('Сервер уже на версії ' + V.version + ', а сторінка — ' + VER.version + '. Оновіть сторінку, щоб правила збігалися.');
  }

  /* ---------- Вікна ---------- */
  function openModal(html) { const m = $('#modal'); m.innerHTML = '<div class="sheet" role="dialog" aria-modal="true">' + html + '</div>'; m.hidden = false; }
  function closeModal() { $('#modal').hidden = true; }

  function showRebuy() {
    const def = V.settings.chips;
    openModal('<h2>Поповнити фішки</h2><p class="note">Фішки додаються одразу, грати почнете з наступної роздачі. Усі за столом побачать поповнення в журналі.</p>' +
      '<div class="opt-row"><h3>Скільки додати</h3><input id="rebuy-in" class="field num" type="number" inputmode="numeric" min="1" step="100" value="' + def + '"></div>' +
      '<div class="actions"><button class="btn" data-act="close">Скасувати</button><button class="btn primary" data-act="rebuy">Поповнити</button></div>');
  }

  // Питання «Підняти базову ставку?»: з'являється в усіх, хто за столом і ще не відповів
  function anteVoteUI() {
    const a = V && V.game && V.game.anteVote;
    const mine = a && V.me !== null && a.voters.includes(V.me) && !a.yes.includes(V.me) && !a.no.includes(V.me);
    if (mine && ui.voteShown !== a.id) {
      ui.voteShown = a.id;
      openModal('<h2>Підняти базову ставку?</h2><p class="note">' + esc(nameOf(a.from)) + ' пропонує підняти базову ставку з <b>' + V.game.ante + '</b> до <b>' + a.v + '</b>. Вона діятиме з наступної роздачі, якщо погодяться всі за столом. Якщо хоч хтось відмовить чи не відповість, лишиться стара.</p>' +
        '<div class="actions"><button class="btn danger" data-act="antevote" data-val="0">Ні</button><button class="btn primary" data-act="antevote" data-val="1">Так</button></div>');
      ui.voteModal = true;
    } else if (!mine && ui.voteModal) {
      // голосування скінчилося або ви вже відповіли
      ui.voteModal = false;
      closeModal();
    }
  }

  function showAnte() {
    const g = V.game;
    openModal('<h2>Базова ставка</h2><div class="opt-row"><h3>Швидкий вибір</h3><div class="seg">' +
      [10, 20, 50, 100, 200, 500].map((v) => '<button type="button" data-act="antepick" data-val="' + v + '">' + v + '</button>').join('') + '</div></div>' +
      '<div class="opt-row"><h3>Своя сума</h3><input id="ante-in" class="field" type="number" min="1" step="1" value="' + (g.pendingAnte || g.ante) + '"></div>' +
      '<p class="note">Зараз ' + g.ante + '. Нова ставка діє з наступної роздачі. Щоб підняти ставку, мають погодитися всі за столом: їх спитають «так чи ні». Зниження згоди не потребує.</p>' +
      '<div class="actions"><button class="btn" data-act="close">Скасувати</button><button class="btn primary" data-act="anteapply">Застосувати</button></div>');
  }

  function showMenu() {
    let h = '<h2>Стіл ' + esc(V.room) + '</h2><div class="menu">';
    h += '<button class="btn" data-act="copy">Скопіювати посилання для друзів</button>';
    if (V.game && V.me !== null) {
      const m = V.game.players[V.me], info = V.seats[V.me] || {};
      if (m.chips < V.game.ante || (m.out && !m.sittingOut)) h += '<button class="btn primary" data-act="rebuyopen">Поповнити фішки</button>';
      h += info.sitOut ? '<button class="btn" data-act="sitback">Повернутися за стіл</button>' : '<button class="btn" data-act="sitout">Відійти (пропускати роздачі)</button>';
    }
    h += '<button class="btn only-m" data-act="looks">Вигляд: колір стола і сорочка</button><button class="btn only-m" data-act="rules">Правила</button>';
    if (V.game && V.host) h += '<button class="btn only-m" data-act="ante">Базова ставка: ' + V.game.ante + (V.game.pendingAnte ? ' → ' + V.game.pendingAnte : '') + '</button>';
    if (V.game && V.me !== null) h += '<button class="btn" data-act="stand">Встати з-за столу (стати глядачем)</button>';
    if (V.game && V.host) {
      const g = V.game;
      const lab = g.phase === 'betting' ? 'Пропустити хід: ' + esc(nameOf(g.turn)) + ' (пас або пропуск утемну)'
        : g.phase === 'offer' ? 'Відхилити свару за ' + esc(nameOf(g.offer.to))
        : g.phase === 'svara' ? 'Не чекати, хто ще вступить у свару'
        : g.phase === 'handover' ? 'Почати наступну роздачу зараз' : '';
      if (lab) h += '<button class="btn" data-act="skip">' + lab + '</button>';
      h += '<button class="btn" data-act="timers">Таймери</button>';
      h += '<button class="btn" data-act="endgame">Завершити гру і повернутися в лобі</button>';
    }
    h += '<button class="btn" data-act="changes">Що нового · версія ' + VER.version + '</button>';
    h += '<button class="btn danger" data-act="leave">Вийти зі столу</button></div>';
    h += '<p class="note">Якщо встати посеред роздачі, ваші карти автоматично скинуться. Фішки, з якими ви встали, не зберігаються.</p>';
    openModal(h + '<div class="actions"><button class="btn primary" data-act="close">Назад</button></div>');
  }

  function showLook() {
    openModal('<h2>Вигляд</h2>' +
      '<div class="opt-row"><h3>Тема</h3><div class="seg">' + THEMES.map((t) =>
        '<button type="button" data-act="theme" data-val="' + t[0] + '" aria-pressed="' + (look.theme === t[0]) + '">' + t[1] + '</button>').join('') + '</div></div>' +
      '<div class="opt-row"><h3>Колір кімнати</h3><div class="swatches">' + FELTS.map((f) =>
        '<button type="button" class="sw" data-act="felt" data-val="' + f.id + '" aria-pressed="' + (look.felt === f.id) + '"><i style="background:radial-gradient(circle at 40% 35%,' + f.a + ',' + f.b + ')"></i>' + f.name + '</button>').join('') + '</div></div>' +
      '<div class="opt-row"><h3>Сорочка карт</h3><div class="swatches">' + BACKS.map((b) =>
        '<button type="button" class="sw" data-act="back" data-val="' + b[0] + '" aria-pressed="' + (look.back === b[0]) + '">' + backHTML(0, b[0]) + b[1] + '</button>').join('') + '</div></div>' +
      '<div class="actions"><button class="btn primary" data-act="close">Готово</button></div>');
  }

  function showRules() {
    openModal('<h2>Правила «Секи»</h2>' +
      '<div><h3>Колода і очки</h3><ul>' +
      '<li>36 карт, кожному по 3. Додаються карти однієї масті; якщо масті різні, рахується найстарша карта.</li>' +
      '<li>Туз 11. Король, дама, валет і десятка по 10. Решта за номіналом.</li>' +
      '<li>Джокери: <b>дама пік</b> і <b>король хрести</b>, по 11, приєднуються до будь-якої масті.</li></ul></div>' +
      '<div><h3>Комбінації</h3><table>' +
      '<tr><td>Три шістки (чисті б’ють шістки з джокерами)</td><td>36</td></tr>' +
      '<tr><td>Три тузи (чисті б’ють тузи з джокерами)</td><td>33</td></tr>' +
      '<tr><td>Максимальна масть</td><td>31–32</td></tr>' +
      '<tr><td>Звичайні комбінації однієї масті</td><td>до 30</td></tr>' +
      '<tr><td>Два тузи (якщо господар увімкнув)</td><td>22</td></tr></table></div>' +
      '<div><h3>Торги</h3><ul>' +
      '<li>Усі вносять базову ставку. Хід іде за годинниковою стрілкою від гравця зліва від того, хто здає.</li>' +
      '<li><b>Втемну</b>: лише на першому колі, першим своїм ходом, і кожен тільки один раз. Ставка не менша за ставку кола, наступний платить удвічі (перетемнити — вдвічі більше). Пропустити хід безкоштовно можна лише першим ходом, поки ніхто не поставив. На наступному ході той, хто грав утемну, відкриває карти. Той, хто здає, втемну не грає.</li>' +
      '<li><b>Звірив</b>: після першого кола або коли лишилось двоє, звіряєте карти з гравцем справа. Карти бачите лише ви двоє. Менше — скидає. Порівну: двоє в грі — свара; більше — той, хто звіряв, відкладає карти з правом на свару.</li>' +
      '<li><b>Ва-банк</b>: не вистачає фішок — ставите все й показуєте карти всім. Найсильніші — забираєте свою частку банку; слабші — вибуваєте, доки не поповните фішки.</li>' +
      '<li><b>Свара</b>: банк лишається, карти роздаються заново; хто має рівні очки, грає безкоштовно, інші можуть вступити за половину банку. Свару можна запропонувати, коли лишилось двоє: за пропозицію ставите поточну ставку кола; відмовився суперник — хід переходить до нього.</li></ul></div>' +
      '<div><h3>Онлайн</h3><ul>' +
      '<li>Таймери налаштовує господар (кнопка «Таймер» угорі): час на хід, на рішення про свару і паузу між роздачами, зокрема «без ліміту». Не встигли — гра сама пропускає хід утемну (якщо можна) або пасує. Без ліміту господар може пропустити хід через «Меню».</li>' +
      '<li>Якщо зв’язок пропав, гра чекає вас кілька секунд, а потім пасує за вас. Повернутися можна за тим самим посиланням.</li>' +
      '<li>Хто сів посеред гри або поповнив фішки, грає з наступної роздачі.</li></ul></div>' +
      verLine() +
      '<div class="actions"><button class="btn primary" data-act="close">Зрозуміло</button></div>');
  }

  render();
  connect();
})();
