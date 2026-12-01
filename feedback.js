'use strict';

/* =========================================================
   Обратная связь: окно «Написать разработчику» для главного приложения и приложения сотрудника.
   Сообщение (текст и/или голосовое) уходит в скрипт Google Таблицы разработчика —
   он сохраняет его и пересылает в Telegram. Данные учёта не отправляются: только то,
   что человек написал сам, название компании, экран, версия, устройство и последние ошибки.
   Каждое приложение сообщает о себе через OCFeedback.context = () => ({ app, company, who, screen }).
   ========================================================= */

(function () {
  // адрес веб-приложения скрипта «Обратная связь» разработчика; пока пусто — кнопка спрятана
  const FEEDBACK_URL = 'https://script.google.com/macros/s/AKfycbyXtD4actTeAemMFRR0eBwJUWwPP2f5Mkw-JSMGEWmLnziTOLrIkqzj0Z1Q4djZFfqm/exec';
  const URL_OK = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/;
  const MAX_TEXT = 4000, MAX_SEC = 180, ID_KEY = 'oc_feedback_id';
  const KINDS = [['bug', 'Ошибка'], ['idea', 'Доработка'], ['other', 'Вопрос']];
  // форматы по порядку: какой браузер умеет первым — тот и пишем (Telegram показывает ogg и m4a как голосовое)
  const MIMES = ['audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'];

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const svg = p => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  const ICON = {
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>',
    check: '<path d="M20 6 9 17l-5-5"/>'
  };

  // последние ошибки страницы — помогают понять, что сломалось
  const errors = [];
  const keepErr = msg => { msg = String(msg || '').slice(0, 300); if (msg && errors[errors.length - 1] !== msg) { errors.push(msg); if (errors.length > 8) errors.shift(); } };
  window.addEventListener('error', e => keepErr((e.message || 'ошибка') + (e.filename ? ' (' + e.filename.split('/').pop().split('?')[0] + ':' + e.lineno + ')' : '')));
  window.addEventListener('unhandledrejection', e => keepErr('promise: ' + (e.reason && (e.reason.message || e.reason))));
  const origError = console.error;
  console.error = function () { try { keepErr([].map.call(arguments, a => (a && a.message) || String(a)).join(' ')); } catch (e) {} return origError.apply(console, arguments); };

  const draft = { kind: 'bug', text: '', contact: '', audio: null }; // черновик живёт до отправки, даже если окно закрыли
  let rec = null, root = null, sending = false, sent = false, err = '';

  const api = window.OCFeedback = {
    url: FEEDBACK_URL,
    context: () => ({}),
    ready: () => URL_OK.test(api.url || ''),
    open, close
  };

  function clientId() {
    try {
      let id = localStorage.getItem(ID_KEY);
      if (!/^[a-z0-9]{12,40}$/.test(id || '')) { id = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join(''); localStorage.setItem(ID_KEY, id); }
      return id;
    } catch (e) { return 'noid'; }
  }

  function device() {
    const ua = navigator.userAgent || '';
    const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    const os = ipad ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'другое';
    const br = /YaBrowser/.test(ua) ? 'Яндекс Браузер' : /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'браузер';
    const installed = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
    return `${os} · ${br}${installed ? ' · установлено' : ''} · ${screen.width}×${screen.height}`;
  }

  function version() {
    const s = document.querySelector('script[src*="app.js"], script[src*="worker.js"]');
    const m = s && s.getAttribute('src').match(/\?v=([\w.]+)/);
    return m ? m[1] : '';
  }

  const fmt = sec => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

  function voiceHtml() {
    if (rec) return `<div class="fb-voice rec"><span class="fb-dot" aria-hidden="true"></span><b class="fb-time" id="fbTime">${fmt(rec.sec)}</b><span class="fb-hint">идёт запись, до ${MAX_SEC / 60} минут</span>
      <button type="button" class="fb-btn stop" data-fb="stop">${svg(ICON.stop)}Остановить</button></div>`;
    if (draft.audio) return `<div class="fb-voice done"><audio controls preload="metadata" src="${esc(draft.audio.url)}"></audio>
      <button type="button" class="fb-btn icon" data-fb="del-audio" aria-label="Удалить голосовое">${svg(ICON.trash)}</button></div>`;
    const can = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
    return can ? `<button type="button" class="fb-btn mic" data-fb="rec">${svg(ICON.mic)}Записать голосовое</button>`
      : '<p class="fb-hint">Голосовые в этом браузере не записываются — напишите текстом.</p>';
  }

  function html() {
    if (sent) return `<div class="fb-sent"><span class="fb-ok" aria-hidden="true">${svg(ICON.check)}</span><h2 id="fbTitle">Сообщение отправлено</h2>
      <p>Спасибо! Разработчик получил его и разберётся.</p><button type="button" class="cta" data-fb="close">Готово</button></div>`;
    return `<div class="modal-head"><h2 id="fbTitle">Написать разработчику</h2><button type="button" class="close" data-fb="close" aria-label="Закрыть">${svg(ICON.x)}</button></div>
      <div class="seg fb-kinds" role="radiogroup" aria-label="О чём сообщение">${KINDS.map(([k, l]) => `<button type="button" role="radio" aria-checked="${draft.kind === k}" class="${draft.kind === k ? 'active' : ''}" data-fb="kind" data-v="${k}">${l}</button>`).join('')}</div>
      <div class="field"><label for="fbText">${draft.kind === 'bug' ? 'Что пошло не так' : draft.kind === 'idea' ? 'Что улучшить или добавить' : 'Ваш вопрос'}</label>
        <textarea id="fbText" rows="5" maxlength="${MAX_TEXT}" placeholder="${draft.kind === 'bug' ? 'Что нажимали и что увидели. Можно надиктовать голосом.' : 'Опишите словами или запишите голосовое.'}">${esc(draft.text)}</textarea></div>
      <div id="fbVoice">${voiceHtml()}</div>
      <div class="field"><label for="fbContact">Как с вами связаться — необязательно</label>
        <input id="fbContact" maxlength="100" autocomplete="off" placeholder="Телефон, Telegram или почта" value="${esc(draft.contact)}"></div>
      <p class="fb-note">Вместе с сообщением отправятся название компании, кто пишет, раздел приложения, версия, модель устройства и последние ошибки. Склад, деньги и клиенты не отправляются.</p>
      <p class="fb-err" role="alert" id="fbErr">${esc(err)}</p>
      <button type="button" class="cta fb-send" data-fb="send" ${sending || rec ? 'disabled' : ''}>${sending ? 'Отправляем…' : 'Отправить'}</button>`;
  }

  function paint(focusText) {
    if (!root) return;
    const box = root.querySelector('.fb-modal');
    box.innerHTML = html();
    if (focusText) { const t = root.querySelector('#fbText'); if (t && !matchMedia('(pointer: coarse)').matches) t.focus(); }
  }
  const paintVoice = () => { const v = root && root.querySelector('#fbVoice'); if (v) v.innerHTML = voiceHtml(); const b = root && root.querySelector('.fb-send'); if (b) b.disabled = !!(sending || rec); };

  function open() {
    if (!api.ready()) return;
    if (root) return;
    if (sent) { sent = false; }
    err = '';
    root = document.createElement('div');
    root.className = 'fb-root';
    root.innerHTML = `<div class="modal-back fb-back"><div class="modal fb-modal" role="dialog" aria-modal="true" aria-labelledby="fbTitle"></div></div>`;
    document.body.appendChild(root);
    paint(true);
    root.addEventListener('click', onClick);
    root.addEventListener('input', onInput);
  }

  function close() {
    if (!root) return;
    if (rec) stopRec(true);
    const r = root; root = null;
    if (sent) { sent = false; }
    const back = r.querySelector('.modal-back');
    if (back && !(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) { back.classList.add('closing'); setTimeout(() => r.remove(), 220); }
    else r.remove();
  }

  function onInput(e) {
    if (e.target.id === 'fbText') draft.text = e.target.value;
    else if (e.target.id === 'fbContact') draft.contact = e.target.value;
    if (err) { err = ''; const p = root.querySelector('#fbErr'); if (p) p.textContent = ''; }
  }

  function onClick(e) {
    e.stopPropagation(); // клики окна не должны доходить до обработчиков приложения
    if (e.target.classList.contains('fb-back')) { if (!sending) close(); return; }
    const b = e.target.closest('[data-fb]');
    if (!b) return;
    const a = b.dataset.fb;
    if (a === 'close') { if (!sending) close(); }
    else if (a === 'kind') { draft.kind = b.dataset.v; paint(); }
    else if (a === 'rec') startRec();
    else if (a === 'stop') stopRec();
    else if (a === 'del-audio') { dropAudio(); paintVoice(); }
    else if (a === 'send') send();
  }

  function dropAudio() { if (draft.audio) { URL.revokeObjectURL(draft.audio.url); draft.audio = null; } }

  async function startRec() {
    if (rec) return;
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch (e) { return showErr(e && e.name === 'NotAllowedError' ? 'Нет доступа к микрофону: разрешите его для этого сайта в настройках браузера.' : 'Не удалось включить микрофон.'); }
    if (!root) { stream.getTracks().forEach(t => t.stop()); return; } // окно успели закрыть
    const mime = MIMES.find(t => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
    let mr;
    try { mr = new MediaRecorder(stream, Object.assign({ audioBitsPerSecond: 32000 }, mime ? { mimeType: mime } : {})); }
    catch (e) { stream.getTracks().forEach(t => t.stop()); return showErr('Не удалось начать запись.'); }
    const chunks = [];
    const r = rec = { mr, stream, sec: 0, started: Date.now(), timer: 0, cancel: false };
    mr.ondataavailable = ev => { if (ev.data && ev.data.size) chunks.push(ev.data); };
    mr.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      clearInterval(r.timer);
      if (rec === r) rec = null;
      if (r.cancel || !chunks.length) { paintVoice(); return; }
      const type = (mr.mimeType || mime || chunks[0].type || 'audio/webm').split(';')[0];
      const blob = new Blob(chunks, { type });
      dropAudio();
      draft.audio = { blob, type, sec: Math.max(1, Math.round((Date.now() - r.started) / 1000)), url: URL.createObjectURL(blob) };
      paintVoice();
    };
    r.timer = setInterval(() => {
      r.sec = Math.floor((Date.now() - r.started) / 1000);
      const t = root && root.querySelector('#fbTime'); if (t) t.textContent = fmt(r.sec);
      if (r.sec >= MAX_SEC) stopRec();
    }, 250);
    mr.start(1000);
    if (err) { err = ''; const p = root.querySelector('#fbErr'); if (p) p.textContent = ''; }
    paintVoice();
  }

  function stopRec(cancel) {
    if (!rec) return;
    rec.cancel = !!cancel;
    try { if (rec.mr.state !== 'inactive') rec.mr.stop(); else rec.mr.onstop(); } catch (e) { rec.stream.getTracks().forEach(t => t.stop()); rec = null; paintVoice(); }
  }

  function showErr(msg) {
    err = msg;
    const p = root && root.querySelector('#fbErr');
    if (p) p.textContent = msg;
  }

  const toBase64 = blob => new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result).split(',')[1] || '');
    fr.onerror = () => rej(fr.error);
    fr.readAsDataURL(blob);
  });

  async function send() {
    if (sending || rec) return;
    const text = draft.text.trim();
    if (!text && !draft.audio) return showErr('Напишите сообщение или запишите голосовое.');
    let ctx = {};
    try { ctx = api.context() || {}; } catch (e) {}
    sending = true; err = ''; paint();
    const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 60000);
    try {
      const body = {
        v: 1, id: clientId(), kind: draft.kind, text: text.slice(0, MAX_TEXT), contact: draft.contact.trim().slice(0, 100),
        app: ctx.app === 'worker' ? 'worker' : 'main', company: String(ctx.company || '').slice(0, 80), who: String(ctx.who || '').slice(0, 80),
        screen: String(ctx.screen || '').slice(0, 80), version: version(), device: device(), errors: [...new Set((window.__bootErrors || []).concat(errors))].slice(-6), // boot.js ловит те же ошибки — без повторов,
        time: new Date().toISOString()
      };
      if (draft.audio) body.audio = { mime: draft.audio.type, sec: draft.audio.sec, data: await toBase64(draft.audio.blob) };
      const res = await fetch(api.url, { method: 'POST', body: JSON.stringify(body), redirect: 'follow', cache: 'no-store', signal: ctrl.signal });
      let j = null;
      try { j = await res.json(); } catch (e) {}
      if (!res.ok || !j) throw new Error('сервер не ответил, попробуйте позже');
      if (!j.ok) throw new Error(j.error === 'limit' ? 'слишком много сообщений подряд, попробуйте через несколько минут' : j.error === 'big' ? 'голосовое слишком длинное' : 'сообщение не принято');
      sending = false; sent = true;
      dropAudio(); draft.text = ''; draft.contact = ''; draft.kind = 'bug';
      paint();
    } catch (e) {
      sending = false;
      err = 'Не удалось отправить: ' + (e.name === 'AbortError' ? 'нет ответа, проверьте интернет' : e.message === 'Failed to fetch' ? 'нет связи, проверьте интернет' : e.message) + '. Сообщение сохранено, попробуйте ещё раз.';
      paint();
    } finally { clearTimeout(timer); }
  }

  // кнопка «Написать разработчику» в шапке: в главном приложении — постоянная, в приложении сотрудника рисуется с шапкой
  document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-fb-open]'); if (b) { e.preventDefault(); e.stopPropagation(); open(); } }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && root && !sending) close(); });
})();
