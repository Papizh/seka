/* Голосовий зв'язок за столом: WebRTC напряму між гравцями (кожен з кожним).
   Сервер гри лише передає службові повідомлення (vpeers, vsig), звук через нього не йде.
   Адреси STUN/TURN-серверів задаються в config.js (window.SEKA_ICE). */
(function () {
  'use strict';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ICE = window.SEKA_ICE || [{ urls: 'stun:stun.l.google.com:19302' }];
  let api = null;                 // { send, toast }
  let on = false, muted = false, stream = null, myId = null, inRoom = false, joining = false;
  let ctx = null;
  const peers = new Map();        // id -> { name, pc, audio, ana, speaking, muted, pending: [] }
  let root = null, open = false;

  function supported() { return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.RTCPeerConnection); }

  function mount() {
    if (root) return;
    root = document.createElement('div');
    root.className = 'voice'; root.hidden = true;
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]'); if (!b) return;
      const a = b.dataset.v;
      if (a === 'toggle') { open = !open; if (!on && open === false) return draw(); return draw(); }
      if (a === 'join') return join();
      if (a === 'leave') return leave();
      if (a === 'mute') return setMuted(!muted);
      if (a === 'peer') { const p = peers.get(b.dataset.id); if (p) { p.muted = !p.muted; if (p.audio) p.audio.muted = p.muted; draw(); } }
    });
    document.body.appendChild(root);
  }

  function draw() {
    mount();
    root.hidden = !inRoom;
    if (!inRoom) return;
    let h = '';
    if (!on) {
      h = '<button class="btn voice-main" data-v="join"' + (joining ? ' disabled' : '') + '>' + (joining ? 'Підключаю…' : '🎤 Голос') + '</button>';
      if (!supported()) h = '<span class="voice-off">Голос не працює в цьому браузері</span>';
    } else {
      h = '<div class="voice-bar">' +
        '<button class="btn voice-mic' + (muted ? ' off' : '') + '" data-v="mute" aria-pressed="' + muted + '">' + (muted ? '🔇 Мікрофон вимкнено' : '🎤 Мікрофон увімкнено') + '</button>' +
        '<button class="btn ghost" data-v="toggle" aria-label="Хто в голосовому чаті">' + (peers.size + 1) + ' 👥</button>' +
        '<button class="btn ghost" data-v="leave">Вийти</button></div>';
      if (open) {
        h += '<ul class="voice-list"><li class="' + (!muted && speakingMe ? 'sp' : '') + '"><i></i><span>Ви' + (muted ? ' (без звуку)' : '') + '</span></li>' +
          [...peers.entries()].map(([id, p]) => '<li class="' + (p.speaking && !p.muted ? 'sp' : '') + '"><i></i><span>' + esc(p.name) + '</span>' +
            '<button class="btn ghost" data-v="peer" data-id="' + id + '">' + (p.muted ? 'Увімкнути звук' : 'Заглушити') + '</button></li>').join('') + '</ul>';
      }
    }
    root.innerHTML = h;
  }

  /* ---------- Рівень звуку (хто говорить) ---------- */
  let speakingMe = false;
  function meter(s, cb) {
    try {
      ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
      const src = ctx.createMediaStreamSource(s), an = ctx.createAnalyser();
      an.fftSize = 512; src.connect(an);
      const buf = new Uint8Array(an.fftSize);
      const t = setInterval(() => {
        an.getByteTimeDomainData(buf);
        let m = 0; for (let i = 0; i < buf.length; i++) m = Math.max(m, Math.abs(buf[i] - 128));
        cb(m > 10);
      }, 150);
      return () => { clearInterval(t); try { src.disconnect(); } catch (e) { /* вже відключено */ } };
    } catch (e) { return () => {}; }
  }

  /* ---------- Мікрофон ---------- */
  function setMuted(v) {
    muted = v;
    if (stream) stream.getAudioTracks().forEach((t) => { t.enabled = !muted; });
    draw();
  }
  let stopMyMeter = null;
  async function join() {
    if (on || joining) return;
    if (!supported()) return api.toast('Цей браузер не підтримує голос.');
    joining = true; draw();
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
    } catch (e) {
      joining = false; draw();
      return api.toast(e && e.name === 'NotAllowedError' ? 'Немає доступу до мікрофона. Дозвольте його в налаштуваннях браузера.' : 'Не вдалося увімкнути мікрофон.');
    }
    joining = false; on = true; muted = false;
    if (ctx && ctx.state === 'suspended') ctx.resume();
    stopMyMeter = meter(stream, (v) => { const x = v && !muted; if (x !== speakingMe) { speakingMe = x; if (open) draw(); } });
    api.send({ t: 'voice', on: true });
    draw();
  }
  function closePeer(id) {
    const p = peers.get(id); if (!p) return;
    try { p.pc.close(); } catch (e) { /* вже закрито */ }
    if (p.audio) { p.audio.srcObject = null; p.audio.remove(); }
    if (p.stopMeter) p.stopMeter();
    peers.delete(id);
  }
  function leave(silent) {
    if (!on && !stream) return;
    on = false; speakingMe = false;
    if (stopMyMeter) { stopMyMeter(); stopMyMeter = null; }
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    [...peers.keys()].forEach(closePeer);
    if (!silent) api.send({ t: 'voice', on: false });
    draw();
  }

  /* ---------- З'єднання з одним співрозмовником ---------- */
  function makePeer(id, name) {
    closePeer(id);
    const pc = new RTCPeerConnection({ iceServers: ICE });
    const p = { name, pc, audio: null, speaking: false, muted: false, stopMeter: null, pending: [] };
    peers.set(id, p);
    if (stream) stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    pc.onicecandidate = (e) => { if (e.candidate) api.send({ t: 'vsig', to: id, d: { ice: e.candidate } }); };
    pc.ontrack = (e) => {
      if (p.audio) return;
      const a = document.createElement('audio');
      a.autoplay = true; a.playsInline = true; a.srcObject = e.streams[0]; a.muted = p.muted;
      document.body.appendChild(a); a.play().catch(() => {});
      p.audio = a;
      p.stopMeter = meter(e.streams[0], (v) => { if (v !== p.speaking) { p.speaking = v; if (open) draw(); } });
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') api.toast('Не вдалося з’єднатися голосом з гравцем ' + name + '. Можливо, потрібен TURN-сервер.');
    };
    return p;
  }
  async function offerTo(id, name) {
    const p = makePeer(id, name);
    const o = await p.pc.createOffer();
    await p.pc.setLocalDescription(o);
    api.send({ t: 'vsig', to: id, d: { sdp: p.pc.localDescription } });
  }

  /* ---------- Повідомлення сервера ---------- */
  async function onMsg(m) {
    if (m.t === 'vpeers') {
      if (!on) return;
      myId = m.me;
      const ids = new Set(m.peers.map((x) => x.id));
      [...peers.keys()].forEach((id) => { if (!ids.has(id)) closePeer(id); });
      for (const x of m.peers) {
        const p = peers.get(x.id);
        if (p) p.name = x.name;
        else if (m.joined === myId) { try { await offerTo(x.id, x.name); } catch (e) { /* пробуємо при наступному оновленні */ } }
        else peers.set(x.id, { name: x.name, pc: null, audio: null, speaking: false, muted: false, pending: [] }); // чекаємо його пропозицію
      }
      draw();
    } else if (m.t === 'vsig' && on) {
      const d = m.d || {};
      let p = peers.get(m.from);
      if (d.sdp && d.sdp.type === 'offer') {
        const name = p ? p.name : 'Гравець';
        const muted0 = p ? p.muted : false;
        p = makePeer(m.from, name); p.muted = muted0;
        await p.pc.setRemoteDescription(d.sdp);
        const a = await p.pc.createAnswer();
        await p.pc.setLocalDescription(a);
        api.send({ t: 'vsig', to: m.from, d: { sdp: p.pc.localDescription } });
        p.pending.splice(0).forEach((c) => p.pc.addIceCandidate(c).catch(() => {}));
      } else if (d.sdp && d.sdp.type === 'answer' && p && p.pc) {
        await p.pc.setRemoteDescription(d.sdp);
        p.pending.splice(0).forEach((c) => p.pc.addIceCandidate(c).catch(() => {}));
      } else if (d.ice && p) {
        if (p.pc && p.pc.remoteDescription) p.pc.addIceCandidate(d.ice).catch(() => {});
        else p.pending.push(d.ice);
      }
      draw();
    }
  }

  window.SekaVoice = {
    init(a) { api = a; mount(); },
    onMsg(m) { return onMsg(m).catch((e) => console.warn('voice', e)); },
    // з'єднання з сервером відновилося: голос треба увімкнути на сервері знову
    onOpen() { if (on) { [...peers.keys()].forEach(closePeer); api.send({ t: 'voice', on: true }); } },
    // true, коли гравець за столом
    setRoom(v) { inRoom = !!v; if (!inRoom && on) leave(true); draw(); }
  };
})();
