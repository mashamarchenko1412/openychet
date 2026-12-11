/* OPEN Computers — доступ по ключу (подписка).
   Отдельный файл, чтобы не трогать app.js. Подключается в index.html и mobile.html перед app.js.
   Как работает:
   - сервер ключей — скрипт Google в Таблице владельца (папка «Сервер ключей OPEN»); он отдаёт
     «пропуск» (token), подписанный закрытым ключом; здесь пропуск проверяется открытым ключом PUBLIC_KEY,
     подделать его без закрытого ключа нельзя;
   - проверка на сервере раз в сутки; без интернета приложение работает по сохранённому пропуску ещё OFFLINE_DAYS дней;
   - данные учёта при этом не трогаются: закончилась подписка — экран закрыт, но всё на месте.
   Защита в браузере не абсолютная (умелый человек обойдёт), для подписки этого достаточно.
   Для проверки на тестовых адресах: ?license=test (включить), ?license=off (выключить). */
(function () {
  'use strict';

  const LICENSE_REQUIRED = false;   // главный переключатель: пока false, приложение открыто всем, как раньше
  const LICENSE_URL = '';           // адрес сервера ключей: https://script.google.com/macros/s/…/exec
  const BUY_URL = '';               // страница с оплатой (витрина)
  const PRICE = '990 ₽ в месяц';
  const TRIAL_DAYS = 7;
  const OFFLINE_DAYS = 7;
  const RECHECK_MS = 24 * 3600 * 1000;
  const PUBLIC_KEY = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEApmKmr+nKIE7jzr1sjIZJQj7BRyIzumA4BSGTRwKydCWg3B2fcTAMqFUpIBNVYpfBJvnYcZoqeT3o7ZYyUDXpulNL9rs7a5u5e4iIGzeqT9c0vUzSG2riXE2Mc1M4BWu5EJKbD2He1HqScQUt19l56qXAcQhYRcdX84SWNU7JW2ZLip/x6Nu7EZC0k3mgbE+3QweLiS3b7Dk5GQb0FA5ug0aT8YWYW1xFiWOl0hQPJ0IIZ4B0xF51LCUz0J2dZmZUseXH9doSdLn7CvE0W7V07mxAn+J+oFnGvy0qgKeQnysvxPZBEpY3BonnAY2GADsldOo6eC3RAwJuPnoB0MJhBwIDAQAB';
  const FREE_HOSTS = ['localhost', '127.0.0.1', '127.0.0.2'];   // здесь идут тесты: ключ не спрашиваем
  const LS = 'oc_license', LS_DEV = 'oc_device', LS_NOTE = 'oc_license_note', SS_TEST = 'oc_license_test';
  const DAY = 24 * 3600 * 1000;
  const KEY_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  /* ---------- нужен ли ключ ---------- */
  try {
    const q = new URLSearchParams(location.search).get('license');
    if (q === 'test') sessionStorage.setItem(SS_TEST, '1');
    if (q === 'off') sessionStorage.removeItem(SS_TEST);
  } catch (e) {}
  const testMode = (() => { try { return sessionStorage.getItem(SS_TEST) === '1'; } catch (e) { return false; } })();
  const required = testMode || (LICENSE_REQUIRED && FREE_HOSTS.indexOf(location.hostname) < 0);

  const api = { state: 'off', info: () => ({ state: api.state, tariff: cur && cur.t, until: cur && cur.u, email: cur && cur.e }) };
  window.OCLicense = api;
  if (!required) return;

  /* ---------- хранилище ---------- */
  const load = () => { try { return JSON.parse(localStorage.getItem(LS) || 'null') || {}; } catch (e) { return {}; } };
  const save = v => { try { localStorage.setItem(LS, JSON.stringify(v)); } catch (e) {} };
  function device() {
    let d = '';
    try { d = localStorage.getItem(LS_DEV) || ''; } catch (e) {}
    if (!/^[a-zA-Z0-9-]{8,64}$/.test(d)) {
      d = (crypto.randomUUID && crypto.randomUUID()) || Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
      try { localStorage.setItem(LS_DEV, d); } catch (e) {}
    }
    return d;
  }
  const DEV = device();
  let cur = null;   // проверенное содержимое пропуска: {k, d, e, u, t, i}

  function normKey(v) {
    let s = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (s.length === 18 && s.indexOf('OC') === 0) s = s.slice(2);
    if (s.length !== 16 || [...s].some(c => KEY_ABC.indexOf(c) < 0)) return '';
    return 'OC-' + s.match(/.{4}/g).join('-');
  }
  const normEmail = v => { const s = String(v || '').trim().toLowerCase(); return /^[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}$/.test(s) ? s : ''; };

  /* ---------- проверка подписи ---------- */
  const b64u = s => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), c => c.charCodeAt(0)); };
  let pubKey = null;
  async function verify(token) {
    if (!token || typeof token !== 'string' || token.indexOf('.') < 0) return null;
    if (!(window.crypto && crypto.subtle)) throw new Error('nosubtle');
    if (!pubKey) pubKey = await crypto.subtle.importKey('spki', b64u(PUBLIC_KEY), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const [body, sig] = token.split('.');
    let good = false;
    try { good = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', pubKey, b64u(sig), new TextEncoder().encode(body)); } catch (e) { good = false; }
    if (!good) return null;
    try { return JSON.parse(new TextDecoder().decode(b64u(body))); } catch (e) { return null; }
  }

  /* ---------- запрос к серверу ключей ---------- */
  // в режиме проверки (?license=test) адрес сервера можно подставить из sessionStorage
  const SERVER = LICENSE_URL || (testMode && (() => { try { return sessionStorage.getItem('oc_license_url') || ''; } catch (e) { return ''; } })()) || '';
  async function call(body) {
    if (!SERVER) return { ok: false, code: 'nourl' };
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20000);
    try {
      const res = await fetch(SERVER, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), signal: ctl.signal, redirect: 'follow', credentials: 'omit' });
      return await res.json();
    } catch (e) {
      return { ok: false, code: 'net' };
    } finally { clearTimeout(timer); }
  }

  /* проверка ключа на сервере; при успехе сохраняет новый пропуск */
  async function refresh(key) {
    const r = await call({ action: 'check', key: key, device: DEV });
    if (r && r.ok && r.token) {
      const p = await verify(r.token);
      if (p && p.k === key && p.d === DEV) {
        save({ key: key, token: r.token, at: Date.now() });
        cur = p;
        return { ok: true };
      }
      return { ok: false, code: 'server' };
    }
    return r || { ok: false, code: 'server' };
  }

  /* ---------- решение при запуске ---------- */
  async function start() {
    const st = load();
    if (!st.key || !st.token) return lock('enter');
    let p = null;
    try { p = await verify(st.token); } catch (e) { return lock('enter', { msg: 'Этот браузер не может проверить ключ. Откройте приложение по защищённому адресу (https://…).', err: true }); }
    if (!p || p.k !== st.key || p.d !== DEV) return lock('enter');
    cur = p;
    const now = Date.now();
    const offline = p.t !== 'owner' && now - (p.i || 0) > OFFLINE_DAYS * DAY;
    if (now > p.u || offline) {
      const r = await refresh(st.key);
      if (r.ok) return open();
      if (r.code === 'net' || r.code === 'busy' || r.code === 'server' || r.code === 'nourl') {
        if (now > p.u) return lock('expired');
        return lock('offline');
      }
      return lock(codeView(r.code), r);
    }
    open();
    if (now - (st.at || 0) > RECHECK_MS) background();
  }

  /* тихая проверка раз в сутки, пока приложение открыто; отказ сервера закрывает экран */
  let bgBusy = false;
  async function background() {
    const st = load();
    if (bgBusy || !st.key) return;
    bgBusy = true;
    try {
      const r = await refresh(st.key);
      if (r.ok) { note(); return; }
      if (r.code === 'expired' || r.code === 'not_found' || r.code === 'blocked') lock(codeView(r.code), r);
    } finally { bgBusy = false; }
  }
  function tick() {
    if (api.state !== 'open' || !cur) return;
    const now = Date.now();
    if (now > cur.u || (cur.t !== 'owner' && now - (cur.i || 0) > OFFLINE_DAYS * DAY)) return start();
    if (now - (load().at || 0) > RECHECK_MS) background();
  }
  setInterval(tick, 3600 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });

  const codeView = c => c === 'expired' ? 'expired' : c === 'blocked' ? 'blocked' : 'enter';

  /* ---------- экран ---------- */
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  function fmt(ms) {
    const d = new Date(ms);
    const o = { day: 'numeric', month: 'long' };
    if (d.getFullYear() !== new Date().getFullYear()) o.year = 'numeric';
    return d.toLocaleDateString('ru-RU', o);
  }
  const reduce = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  const CSS = `
.ocl{position:fixed;inset:0;z-index:2147483000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:24px 16px calc(24px + env(safe-area-inset-bottom));overflow-y:auto;
  background:#eef0f3;color:#16171a;font:15px/1.5 Onest,system-ui,-apple-system,'Segoe UI',sans-serif;-webkit-font-smoothing:antialiased;
  --ocl-card:#fff;--ocl-line:#e4e6ea;--ocl-field:#8e929a;--ocl-muted:#62656d;--ocl-ink:#16171a;--ocl-btn:#16171a;--ocl-btn-ink:#fff;--ocl-btn-h:#2c2e34;--ocl-soft:#f4f5f7;--ocl-err:#c93434}
:root[data-theme="dark"] .ocl{background:#161618;color:#ececef;--ocl-card:#212124;--ocl-line:#2b2b30;--ocl-field:#6a6a72;--ocl-muted:#9a9aa2;--ocl-ink:#ececef;--ocl-btn:#ececef;--ocl-btn-ink:#16171a;--ocl-btn-h:#fff;--ocl-soft:#29292d;--ocl-err:#ff8080}
.ocl ::selection{background:var(--ocl-ink);color:var(--ocl-card)}
.ocl-card{width:100%;max-width:420px;background:var(--ocl-card);border:1px solid var(--ocl-line);border-radius:14px;padding:28px 28px 24px;flex:none}
.ocl-in{animation:oclIn .22s cubic-bezier(.16,1,.3,1) both}
.ocl-brand{display:flex;align-items:center;gap:10px;margin-bottom:22px;font-weight:600;font-size:14px}
.ocl-mark{width:30px;height:30px;border-radius:8px;background:var(--ocl-ink);color:var(--ocl-card);display:grid;place-items:center;font:700 14px/1 Unbounded,Onest,system-ui,sans-serif}
.ocl h1{margin:0 0 8px;font:600 21px/1.3 Unbounded,Onest,system-ui,sans-serif;letter-spacing:-.01em;text-wrap:balance;color:var(--ocl-ink)}
.ocl p{margin:0;color:var(--ocl-muted);text-wrap:pretty}
.ocl-form{display:grid;gap:12px;margin-top:22px}
.ocl label{display:grid;gap:6px;font-size:13px;font-weight:500;color:var(--ocl-ink)}
.ocl input{width:100%;box-sizing:border-box;height:46px;padding:0 14px;border:1px solid var(--ocl-field);border-radius:9px;background:var(--ocl-card);color:var(--ocl-ink);font:500 16px/1 Onest,system-ui,sans-serif;font-variant-numeric:tabular-nums}
.ocl input.key{letter-spacing:.06em;text-transform:uppercase}
.ocl input.key::placeholder{letter-spacing:.06em}
.ocl input::placeholder{color:var(--ocl-muted);opacity:.7}
.ocl input:focus-visible,.ocl button:focus-visible,.ocl a:focus-visible{outline:2px solid var(--ocl-ink);outline-offset:2px}
.ocl input:focus{border-color:var(--ocl-ink)}
.ocl input[aria-invalid="true"]{border-color:var(--ocl-err)}
.ocl-btn{display:flex;align-items:center;justify-content:center;width:100%;height:46px;border-radius:9px;border:1px solid transparent;font:600 15px/1 Onest,system-ui,sans-serif;cursor:pointer;text-decoration:none;box-sizing:border-box;
  transition:background-color .15s,border-color .15s,transform .1s,opacity .15s}
.ocl-btn:active{transform:translateY(1px)}
.ocl-btn[disabled]{opacity:.6;cursor:default;transform:none}
.ocl-main{background:var(--ocl-btn);color:var(--ocl-btn-ink)}
.ocl-main:hover:not([disabled]){background:var(--ocl-btn-h)}
.ocl-sec{background:transparent;color:var(--ocl-ink);border-color:var(--ocl-line)}
.ocl-sec:hover:not([disabled]){background:var(--ocl-soft)}
.ocl-msg{min-height:0;font-size:14px;color:var(--ocl-muted)}
.ocl-msg:empty{display:none}
.ocl-msg.err{color:var(--ocl-err)}
.ocl-more{display:grid;gap:10px;margin-top:22px;padding-top:20px;border-top:1px solid var(--ocl-line)}
.ocl-more > span{font-size:13px;color:var(--ocl-muted)}
.ocl-link{background:none;border:0;padding:4px 0;font:500 14px/1.4 Onest,system-ui,sans-serif;color:var(--ocl-ink);text-decoration:underline;text-underline-offset:3px;text-decoration-color:var(--ocl-field);cursor:pointer;justify-self:start}
.ocl-link:hover{text-decoration-color:currentColor}
.ocl-foot{max-width:420px;font-size:13px;color:var(--ocl-muted);text-align:center;text-wrap:balance;flex:none}
.ocl-out{animation:oclOut .18s ease both}
@keyframes oclIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@keyframes oclOut{to{opacity:0}}
.ocl-note{position:fixed;right:20px;bottom:calc(20px + env(safe-area-inset-bottom));z-index:2147482000;display:flex;align-items:center;gap:12px;max-width:calc(100vw - 32px);box-sizing:border-box;
  padding:10px 10px 10px 16px;border-radius:12px;background:#16171a;color:#fff;font:500 14px/1.35 Onest,system-ui,sans-serif;animation:oclIn .22s cubic-bezier(.16,1,.3,1) both}
:root[data-theme="dark"] .ocl-note{background:#ececef;color:#16171a}
body.m-app .ocl-note{left:16px;right:16px;bottom:calc(80px + env(safe-area-inset-bottom))}
.ocl-note a{color:inherit;font-weight:600;white-space:nowrap;padding:6px 10px;border-radius:8px;background:rgba(255,255,255,.14);text-decoration:none}
:root[data-theme="dark"] .ocl-note a{background:rgba(0,0,0,.08)}
.ocl-note button{background:none;border:0;color:inherit;opacity:.7;width:32px;height:32px;border-radius:8px;cursor:pointer;font-size:18px;line-height:1;flex:none}
.ocl-note button:hover{opacity:1}
.ocl-note span{flex:1;min-width:0}
@media (max-width:480px){.ocl{justify-content:flex-start;padding-top:max(32px,env(safe-area-inset-top))}.ocl-card{padding:24px 20px 20px}.ocl h1{font-size:19px}}
@media (prefers-reduced-motion:reduce){.ocl-in,.ocl-note{animation-name:oclFade}.ocl-btn:active{transform:none}@keyframes oclFade{from{opacity:0}}}
`;

  let root = null, view = 'enter', inerted = [], mo = null, last = { msg: '', err: false };

  function ensureRoot() {
    if (root) return root;
    if (!document.getElementById('oclCss')) {
      const st = document.createElement('style');
      st.id = 'oclCss';
      st.textContent = CSS;
      document.head.appendChild(st);
    }
    root = document.createElement('div');
    root.className = 'ocl';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-labelledby', 'oclTitle');
    // клавиши не уходят в приложение под экраном (у него свои горячие клавиши)
    root.addEventListener('keydown', e => e.stopPropagation());
    root.addEventListener('click', onClick);
    root.addEventListener('submit', onSubmit);
    document.body.appendChild(root);
    // всё остальное на странице недоступно, пока экран открыт
    const block = el => { if (el !== root && el.nodeType === 1 && !el.inert && el.tagName !== 'SCRIPT' && el.tagName !== 'STYLE') { el.inert = true; inerted.push(el); } };
    Array.from(document.body.children).forEach(block);
    mo = new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(block)));
    mo.observe(document.body, { childList: true });
    return root;
  }

  function lock(v, opt) {
    opt = opt || {};
    api.state = 'locked';
    view = v;
    last = { msg: opt.msg || msgFor(opt.code, opt), err: opt.err != null ? opt.err : !!opt.code };
    const n = document.getElementById('oclNote');
    if (n) n.remove();
    const fresh = !root;
    ensureRoot();
    paint(fresh);
  }

  function msgFor(code, r) {
    switch (code) {
      case 'not_found': return 'Такого ключа нет. Проверьте, что он скопирован целиком.';
      case 'devices': return 'Этот ключ уже открыт на ' + ((r && r.max) || 5) + ' устройствах. Ответьте на письмо с ключом, и устройства сбросят.';
      case 'net': return 'Нет связи с сервером ключей. Проверьте интернет и попробуйте ещё раз.';
      case 'busy': return 'Сервер ключей занят. Попробуйте через минуту.';
      case 'wait': return 'Письмо сейчас отправить нельзя: недавно уже отправляли. Если ключ приходил, загляните в «Спам» и «Промоакции».' + (r && r.min ? ' Попробовать снова можно через ' + r.min + ' мин.' : ' Попробуйте позже.');
      case 'nourl': return 'Сервер ключей ещё не подключён.';
      case 'trial_used': return 'Пробный период на этой почте или этом устройстве уже был. Оформите подписку, чтобы продолжить.';
      case 'temp_mail': return 'На временную почту ключ не высылаем. Укажите свою обычную почту: на неё же придёт ключ после оплаты.';
      case 'bad_email': return 'Проверьте адрес почты.';
      case 'server': return 'Сервер ключей ответил ошибкой. Попробуйте ещё раз.';
      default: return '';
    }
  }

  function buyBtn(cls, text) {
    return BUY_URL ? '<a class="ocl-btn ' + cls + '" href="' + esc(BUY_URL) + '" target="_blank" rel="noopener">' + esc(text) + '</a>' : '';
  }

  function html() {
    const st = load();
    const msg = '<div class="ocl-msg' + (last.err ? ' err' : '') + '" id="oclMsg" role="status" aria-live="polite">' + esc(last.msg) + '</div>';
    const keyForm = (btn) => '<form class="ocl-form" data-f="key" novalidate>'
      + '<label>Ключ доступа<input class="key" name="key" id="oclKey" autocomplete="off" autocapitalize="characters" spellcheck="false" inputmode="text" placeholder="OC-XXXX-XXXX-XXXX-XXXX" value="' + esc(st.key || '') + '"' + (last.err ? ' aria-invalid="true" aria-describedby="oclMsg"' : '') + '></label>'
      + msg + '<button class="ocl-btn ocl-main" type="submit">' + btn + '</button></form>';
    const brand = '<div class="ocl-brand"><div class="ocl-mark" aria-hidden="true">O</div>OPEN Computers</div>';
    let body = '';
    if (view === 'enter') {
      body = '<h1 id="oclTitle">Введите ключ доступа</h1>'
        + '<p>Ключ приходит на почту после оплаты подписки или при оформлении пробного периода.</p>'
        + keyForm('Войти')
        + '<div class="ocl-more"><span>Нет ключа?</span>'
        + '<button class="ocl-btn ocl-sec" type="button" data-go="trial">Попробовать ' + TRIAL_DAYS + ' дней бесплатно</button>'
        + (BUY_URL ? '<a class="ocl-link" href="' + esc(BUY_URL) + '" target="_blank" rel="noopener">Оформить подписку, ' + PRICE + '</a>' : '')
        + '</div>';
    } else if (view === 'trial') {
      body = '<h1 id="oclTitle">' + TRIAL_DAYS + ' дней бесплатно</h1>'
        + '<p>Пришлём ключ на почту. Все разделы открыты, карта не нужна.</p>'
        + '<form class="ocl-form" data-f="trial" novalidate>'
        + '<label>Почта<input type="email" name="email" id="oclEmail" autocomplete="email" inputmode="email" spellcheck="false" placeholder="name@mail.ru"' + (last.err ? ' aria-invalid="true" aria-describedby="oclMsg"' : '') + '></label>'
        + msg + '<button class="ocl-btn ocl-main" type="submit">Прислать ключ</button></form>'
        + '<div class="ocl-more"><button class="ocl-link" type="button" data-go="enter">У меня уже есть ключ</button></div>';
    } else if (view === 'expired') {
      const trial = cur && cur.t === 'trial';
      body = '<h1 id="oclTitle">' + (trial ? 'Пробный период закончился' : 'Подписка закончилась') + '</h1>'
        + '<p>' + (cur && cur.u ? (trial ? 'Пробный период' : 'Оплаченный период') + ' закончился ' + esc(fmt(cur.u)) + '. ' : '')
        + 'Ваши данные на месте: оформите подписку, и приложение откроется как было, с тем же ключом.</p>'
        + '<div class="ocl-form">' + msg + buyBtn('ocl-main', trial ? 'Оформить подписку, ' + PRICE : 'Продлить подписку')
        + '<button class="ocl-btn ' + (BUY_URL ? 'ocl-sec' : 'ocl-main') + '" type="button" data-do="recheck">Я оплатил, проверить</button></div>'
        + '<div class="ocl-more"><button class="ocl-link" type="button" data-go="enter">Ввести другой ключ</button></div>';
    } else if (view === 'offline') {
      body = '<h1 id="oclTitle">Нужен интернет</h1>'
        + '<p>Приложение проверяет подписку раз в сутки и без связи работает до ' + OFFLINE_DAYS + ' дней. Подключитесь к интернету, чтобы продолжить. Данные на месте.</p>'
        + '<div class="ocl-form">' + msg + '<button class="ocl-btn ocl-main" type="button" data-do="recheck">Проверить снова</button></div>';
    } else if (view === 'blocked') {
      body = '<h1 id="oclTitle">Ключ отключён</h1>'
        + '<p>Если это ошибка, ответьте на письмо, в котором пришёл ключ. Данные вашего учёта на месте.</p>'
        + '<div class="ocl-more"><button class="ocl-link" type="button" data-go="enter">Ввести другой ключ</button></div>';
    }
    return '<div class="ocl-card ocl-in">' + brand + body + '</div>'
      + '<div class="ocl-foot">Данные учёта хранятся у вас: в браузере и в вашей Google Таблице или на Яндекс Диске.</div>';
  }

  function paint(fresh) {
    root.innerHTML = html();
    if (!fresh && reduce()) root.querySelector('.ocl-card').classList.remove('ocl-in');
    // фокус сразу в поле ввода (или на главную кнопку), чтобы можно было вставить ключ без мыши
    const f = root.querySelector('#oclKey, #oclEmail') || root.querySelector('.ocl-main');
    if (f) setTimeout(() => { try { f.focus({ preventScroll: true }); } catch (e) {} }, 30);
  }

  function setMsg(text, err) {
    last = { msg: text, err: !!err };
    const m = root && root.querySelector('#oclMsg');
    if (m) { m.textContent = text; m.classList.toggle('err', !!err); }
    const inp = root && root.querySelector('input');
    if (inp) { if (err) { inp.setAttribute('aria-invalid', 'true'); inp.setAttribute('aria-describedby', 'oclMsg'); } else inp.removeAttribute('aria-invalid'); }
  }

  function busy(btn, on, text) {
    if (!btn) return;
    if (on) { btn.dataset.t = btn.textContent; btn.textContent = text; btn.disabled = true; }
    else { btn.textContent = btn.dataset.t || btn.textContent; btn.disabled = false; }
  }

  async function onSubmit(e) {
    e.preventDefault();
    const form = e.target;
    const btn = form.querySelector('button[type=submit]');
    if (btn.disabled) return;
    if (form.dataset.f === 'key') {
      const key = normKey(form.key.value);
      if (!key) return setMsg('Ключ выглядит так: OC-XXXX-XXXX-XXXX-XXXX. Проверьте, что он скопирован целиком.', true);
      form.key.value = key;
      busy(btn, true, 'Проверяем…');
      setMsg('', false);
      const r = await refresh(key);
      busy(btn, false);
      if (r.ok) return open(true);
      if (r.code === 'expired') { save({ key: key, token: '', at: 0 }); cur = { t: r.tariff, u: r.until }; return lock('expired'); }
      if (r.code === 'blocked') return lock('blocked');
      setMsg(msgFor(r.code, r) || 'Не получилось проверить ключ.', true);
    } else if (form.dataset.f === 'trial') {
      const email = normEmail(form.email.value);
      if (!email) return setMsg('Проверьте адрес почты: например, name@mail.ru.', true);
      busy(btn, true, 'Отправляем…');
      setMsg('', false);
      const r = await call({ action: 'trial', email: email, device: DEV });
      busy(btn, false);
      if (r && r.ok) {
        view = 'enter';
        last = { msg: (r.again ? 'Ключ для этой почты уже есть, отправили его ещё раз на ' : 'Ключ отправлен на ') + email + '. Если письма нет, загляните в «Спам» или «Промоакции».', err: false };
        return paint(false);
      }
      setMsg(msgFor(r && r.code, r) || 'Не получилось отправить ключ.', true);
    }
  }

  async function onClick(e) {
    const go = e.target.closest('[data-go]');
    if (go) { view = go.dataset.go; last = { msg: '', err: false }; return paint(false); }
    const act = e.target.closest('[data-do]');
    if (act && act.dataset.do === 'recheck') {
      const st = load();
      if (!st.key) { view = 'enter'; return paint(false); }
      busy(act, true, 'Проверяем…');
      setMsg('', false);
      const r = await refresh(st.key);
      busy(act, false);
      if (r.ok) return open(true);
      if (r.code === 'expired') return setMsg('Оплата пока не пришла. Если вы только что оплатили, подождите минуту и проверьте снова.', false);
      if (r.code === 'blocked') return lock('blocked');
      setMsg(msgFor(r.code, r) || 'Не получилось проверить ключ.', true);
    }
  }

  /* ---------- открыть приложение ---------- */
  function open(animate) {
    api.state = 'open';
    if (root) {
      const el = root;
      root = null;
      if (mo) { mo.disconnect(); mo = null; }
      inerted.forEach(x => { x.inert = false; });
      inerted = [];
      if (animate && !reduce()) { el.classList.add('ocl-out'); setTimeout(() => el.remove(), 200); } else el.remove();
    }
    note();
  }

  /* за несколько дней до конца — тихая плашка внизу, раз в день */
  function note() {
    if (!cur || cur.t === 'owner' || document.getElementById('oclNote')) return;
    const left = cur.u - Date.now();
    const days = cur.t === 'trial' ? 3 : 4;
    if (left > days * DAY || left <= 0) return;
    const today = new Date().toDateString();
    try { if (localStorage.getItem(LS_NOTE) === today) return; } catch (e) {}
    if (!document.getElementById('oclCss')) { const st = document.createElement('style'); st.id = 'oclCss'; st.textContent = CSS; document.head.appendChild(st); }
    const n = document.createElement('div');
    n.className = 'ocl-note';
    n.id = 'oclNote';
    n.setAttribute('role', 'status');
    n.innerHTML = '<span>' + (cur.t === 'trial' ? 'Пробный период' : 'Подписка') + ' до ' + esc(fmt(cur.u)) + '</span>'
      + (BUY_URL ? '<a href="' + esc(BUY_URL) + '" target="_blank" rel="noopener">' + (cur.t === 'trial' ? 'Оформить' : 'Продлить') + '</a>' : '')
      + '<button type="button" aria-label="Скрыть">×</button>';
    n.querySelector('button').onclick = () => { try { localStorage.setItem(LS_NOTE, today); } catch (e) {} n.remove(); };
    document.body.appendChild(n);
  }

  api.check = () => background();
  api.open = v => lock(v || 'enter');
  api.forget = () => { try { localStorage.removeItem(LS); } catch (e) {} cur = null; lock('enter'); };

  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
