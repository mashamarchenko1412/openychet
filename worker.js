'use strict';

/* =========================================================
   OPEN Computers — приложение сотрудника.
   Рассчитано на iPad, встроенный в стол: всё управление — крупные плитки.
   Приёмка, сборка и отправка. Данных у себя не хранит: каждый раз спрашивает
   у скрипта Google Таблицы только то, что нужно сотруднику (без закупочных цен,
   клиентов и денег), а действия выполняет сам скрипт. На устройстве остаются
   только адрес таблицы и временный пропуск входа. Настройки (кто, что может,
   какая точка) — в главном приложении, в карточке сотрудника.
   ========================================================= */

const KEY = 'ocw';
const SCRIPT_NEEDED = 16; // версия кода таблицы, с которой работает это приложение
const WORKER_BUILD = 1; // номер выпуска — тот же, что APP_BUILD в app.js (сверяет «Выпуск обновлений/release.js»); скрипт таблицы не примет выпуск ниже W_MIN_BUILD
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plural = (n, f) => { const a = Math.abs(n) % 100, b = a % 10; return n + ' ' + (a > 10 && a < 20 ? f[2] : b > 1 && b < 5 ? f[1] : b === 1 ? f[0] : f[2]); };
const day = v => { const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}.${m[2]}` : ''; };
const GAS_URL = /^https:\/\/script\.google\.com\/\S+\/exec$/; // как в главном приложении: адреса Google Workspace выглядят иначе
const pad2 = n => String(n).padStart(2, '0');
const localNow = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
const NF = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const rub = n => NF.format(n) + ' ₽';
const PCS = ['штука', 'штуки', 'штук'], PARTS = ['деталь', 'детали', 'деталей'], MODELS = ['модель', 'модели', 'моделей'];

let store = (() => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { return {}; } })();
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) {} };

// адрес таблицы приходит в ссылке от руководителя: worker.html#u=…
const urlFrom = text => {
  const m = String(text).match(/[#&]u=([^&\s]+)/);
  if (!m) return '';
  try { const u = decodeURIComponent(m[1]); return GAS_URL.test(u) ? u : ''; } catch (e) { return ''; } // ссылку скопировали не целиком
};
// подключить таблицу; набранное в прежней поступление откладываем — вернётся вместе с ней
function useTable(u) {
  const parked = Object.assign({}, store.parked);
  if (store.url && !store.demo && Array.isArray(store.basket) && store.basket.length) parked[store.url] = store.basket;
  const basket = parked[u];
  delete parked[u];
  store = { url: u, theme: store.theme, accent: store.accent, shape: store.shape, buildView: store.buildView, timer: store.timer, basket, parked };
  keep();
}
let linkUrl = '', linkBad = false; // ссылка ведёт в другую таблицу — спросим, когда экран нарисован (askLink)
(() => {
  if (!/[#&]u=/.test(location.hash)) return;
  const u = urlFrom(location.hash);
  history.replaceState(null, '', location.pathname);
  if (!u) linkBad = true;
  else if (!store.url) useTable(u);
  else if (u !== store.url) linkUrl = u;
})();

const newReceive = () => ({ step: 'root', cat: '', path: [], q: '', item: null, back: 'cat', pad: '', manual: '', saveFav: false, sim: null, editIdx: null, fix: null, fresh: false });
const newShip = () => ({ step: 'list', build: null, order: null, plat: '', pad: '' });
const ui = { view: 'home', busy: false, loading: false, pick: {}, name: '', open: '', bcat: '', r: newReceive(), s: newShip(), w: { item: null, pad: '', note: '' }, basket: Array.isArray(store.basket) ? store.basket : [] };
/* поступление, которое сейчас набирает сотрудник: хранится на устройстве, чтобы не пропасть при перезапуске iPad */
const saveBasket = () => { store.basket = ui.basket; keep(); };
let state = null, toastTimer = 0, seq = 0, lastScreen = '';

function toast(msg) {
  const e = $('toast');
  e.textContent = msg;
  e.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => e.classList.remove('show'), 2800);
}
function confirmBox(text, ok, no = 'Отмена') {
  return new Promise(resolve => {
    $('dialogRoot').innerHTML = `<div class="dialog-back"><div class="dialog" role="alertdialog" aria-modal="true"><p>${esc(text)}</p><div class="dialog-actions">
      <button class="cta" data-dlg="1">${esc(ok)}</button><button class="secondary" data-dlg="0">${esc(no)}</button></div></div></div>`;
    $('dialogRoot').onclick = e => { const b = e.target.closest('[data-dlg]'); if (!b) return; $('dialogRoot').innerHTML = ''; $('dialogRoot').onclick = null; resolve(b.dataset.dlg === '1'); };
  });
}

/* Ссылка с другой таблицей: молча не переключаемся — по чужой ссылке сотрудник ввёл бы логин и пароль не туда. */
async function askLink() {
  if (linkBad) return toast('Ссылка не подходит — попросите у руководителя новую');
  if (!linkUrl) return;
  const parked = ui.basket.length && !store.demo ? '\n\nНабранное поступление сохранится: оно вернётся, когда вы снова подключите прежнюю таблицу.' : '';
  const answer = confirmBox('Эта ссылка подключит приложение к другой таблице, и входить нужно будет в неё. Подключайте другую, только если ссылку дал руководитель.' + parked, 'Оставить прежнюю', 'Подключить другую');
  const b = document.querySelector('#dialogRoot [data-dlg="1"]');
  if (b) b.focus();
  if (await answer) return;
  useTable(linkUrl);
  location.reload();
}

/* тема, цвет и форма плиток выбираются в настройках на этом устройстве; по умолчанию — как в системе, как в главном приложении и скруглённые */
const ACCENTS = [['#4969e9', 'Синий'], ['#6c5ce7', 'Индиго'], ['#0e9aa7', 'Бирюзовый'], ['#1aa276', 'Зелёный'], ['#d9730d', 'Оранжевый'], ['#e0508b', 'Розовый'], ['#e5484d', 'Красный'], ['#3b4252', 'Графит']];
const isHex = v => /^#[0-9a-f]{6}$/i.test(v || '');
function applyTheme() {
  const dark = store.theme === 'dark' || (store.theme !== 'light' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.dataset.shape = store.shape === 'square' ? 'square' : 'round';
  const accent = [store.accent, state && state.accent].find(isHex);
  if (accent) document.documentElement.style.setProperty('--blue', accent);
  else document.documentElement.style.removeProperty('--blue');
  const tc = document.querySelector('meta[name="theme-color"]');
  if (tc) tc.content = accent || '#4969e9';
}
try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme); } catch (e) {}

/* запрос к скрипту таблицы (без своих заголовков — иначе браузер шлёт «проверочный» запрос, который Google не принимает) */
async function api(action, body) {
  if (store.demo && typeof wDemo !== 'undefined') return wDemo.call(action, body); // пример без таблицы: отвечает worker-demo.js
  if (!store.url) throw new Error('нет адреса — откройте приложение по ссылке от руководителя');
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 30000);
  try {
    const res = await fetch(store.url, { method: 'POST', body: JSON.stringify(Object.assign({ action, token: store.token || '', now: localNow(), build: WORKER_BUILD }, body || {})), signal: ctrl.signal, redirect: 'follow', cache: 'no-store' });
    if (!res.ok) throw new Error('сервер ответил ' + res.status);
    let j;
    try { j = await res.json(); } catch (e) { throw new Error('ответил не скрипт таблицы — проверьте ссылку'); }
    if (j.update) { wUpd.lock = true; wUpdRender(); throw new Error(j.error || 'приложение устарело — обновите его'); }
    if (j.error === 'auth') { store.token = ''; keep(); state = null; render(); throw new Error('вход больше не действует — войдите снова'); }
    if (j.error === 'action' || j.error === 'key') throw new Error('руководителю нужно обновить код скрипта в Google Таблице');
    if (j.error === 'busy') throw new Error('таблица сейчас занята — повторите через минуту');
    return j;
  } catch (e) {
    throw e.name === 'AbortError' ? new Error('нет ответа — проверьте интернет') : e;
  } finally { clearTimeout(timer); }
}

/* новый ответ таблицы: выбранное приводим к тому, что реально есть, иначе устаревший выбор не дал бы собрать */
function setState(next) {
  ['stock', 'waiting', 'ship', 'mine', 'free', 'orders', 'platforms', 'myParts', 'favs', 'cats', 'catInfo', 'recv', 'shipped'].forEach(k => { if (!Array.isArray(next[k])) next[k] = []; });
  state = next;
  Object.keys(ui.pick).forEach(id => {
    const x = state.stock.find(s => s.id === +id);
    if (!x) delete ui.pick[id]; else if (ui.pick[id] > x.qty) ui.pick[id] = x.qty;
  });
  const was = ui.basket.length;
  ui.basket = ui.basket.filter(b => (b.kind === 'wait' ? state.waiting.some(x => x.id === b.id) : b.kind === 'more' ? state.stock.some(x => x.id === b.from) : true));
  if (ui.basket.length !== was) saveBasket();
  if (ui.w.item && !(state.works && state.works.items.some(i => i.id === ui.w.item.id))) ui.w = { item: null, pad: '', note: '' };
  const s = ui.s;
  if (s.build) { const fresh = state.ship.find(b => b.id === s.build.id) || state.free.find(b => b.id === s.build.id); if (fresh) s.build = fresh; }
  if (s.build && !state.free.some(b => b.id === s.build.id) && !state.ship.some(b => b.id === s.build.id)) ui.s = newShip();
  else if (s.order && !state.orders.some(o => o.src === s.order.src && o.id === s.order.id)) ui.s = newShip();
  applyTheme();
}
async function refresh(quiet) {
  if (!store.token || ui.busy || ui.loading) return;
  const mine = ++seq, before = JSON.stringify(state);
  ui.loading = true;
  if (!quiet || !state) render();
  try {
    const r = await api('w-state');
    if (!r.ok) throw new Error(r.error || 'ошибка');
    if (mine === seq) setState(r.state); // пока ждали, сотрудник успел что-то сделать — его ответ свежее
  } catch (e) { if (!quiet) toast('Не удалось обновить: ' + e.message); }
  finally { ui.loading = false; if (!quiet || !state || JSON.stringify(state) !== before) render(); } // без данных экран «Загрузка…» надо сменить, даже если запрос тихий
}

/* ---------- значки ---------- */
function icon(n, cls = '') {
  const p = {
    chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.9 2.9l-.1-.1a1.7 1.7 0 0 0-2.8 1.2v.1a2 2 0 1 1-4 0V21a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.9l.1-.1a1.7 1.7 0 0 0-1.2-2.8H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.9-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.9l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>', exit: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/>',
    back: '<path d="M19 12H5M12 19l-7-7 7-7"/>', chev: '<path d="m9 18 6-6-6-6"/>', minus: '<path d="M5 12h14"/>', plus: '<path d="M12 5v14M5 12h14"/>', check: '<path d="M20 6 9 17l-5-5"/>',
    box: '<path d="M21 8 12 3 3 8v8l9 5 9-5V8z"/><path d="m3 8 9 5 9-5"/><path d="M12 13v8"/>', receive: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>', layers: '<path d="m12 3 9 5-9 5-9-5 9-5z"/><path d="m3 13 9 5 9-5"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>', camera: '<path d="M3 8a2 2 0 0 1 2-2h2.5l1.5-2h6l1.5 2H19a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="4"/>', wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z"/>', send: '<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4 20-7z"/>', edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>', backspace: '<path d="M21 5H9l-6 7 6 7h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1z"/><path d="m16 9-5 6M11 9l5 6"/>', star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.6l6.2-.9z"/>',
    cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
    board: '<rect x="3" y="3" width="18" height="18" rx="2"/><rect x="7" y="7" width="5" height="5" rx="1"/><path d="M15 7h2M15 10h2M7 16h10M17 13v3"/>', gpu: '<rect x="2" y="6" width="20" height="11" rx="2"/><circle cx="9" cy="11.5" r="3"/><path d="M15 10h3M15 13h3M5 17v2M9 17v2"/>',
    ram: '<path d="M3 7h18v9H3z"/><path d="M7 10v3M11 10v3M15 10v3M19 10v3M5 16v3M9 16v3M13 16v3M17 16v3"/>', drive: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 11h18M7 15h.01M11 15h6"/>', psu: '<path d="M9 2v5M15 2v5"/><path d="M6 7h12v4a6 6 0 0 1-12 0V7z"/><path d="M12 17v5"/>',
    water: '<path d="M12 3s6 6.4 6 11a6 6 0 0 1-12 0c0-4.6 6-11 6-11z"/><path d="M9.5 14.5a2.5 2.5 0 0 0 2.5 2.5"/>', play: '<path d="M7 4.5v15l12-7.5z"/>', clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    tower: '<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M10 6h4"/><circle cx="12" cy="15" r="3"/>', fan: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="1.5"/><path d="M12 10.5c0-3 1-5 3.5-5 0 2.5-1.5 4-3.5 5zM13.5 12c3 0 5 1 5 3.5-2.5 0-4-1.5-5-3.5zM12 13.5c0 3-1 5-3.5 5 0-2.5 1.5-4 3.5-5zM10.5 12c-3 0-5-1-5-3.5 2.5 0 4 1.5 5 3.5z"/>',
    wifi: '<path d="M2 8.8a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01"/>', zap: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>', cable: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    mouse: '<rect x="6" y="3" width="12" height="18" rx="6"/><path d="M12 7v4"/>', keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>', monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>'
  };
  return `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${p[n] || p.box}</svg>`;
}
const CAT_ICON_BY_NAME = { 'СЖО': 'water', 'Кулеры для корпуса': 'fan', 'Кулеры для процессора': 'fan', 'Процессоры': 'cpu', 'Материнские платы': 'board', 'Видеокарты': 'gpu', 'Оперативная память': 'ram', 'Накопители': 'drive', 'Блоки питания': 'psu', 'Корпусы': 'tower', 'Корпуса': 'tower' };
const catInfo = c => state.catInfo.find(x => x.name === c) || {};
const catIcon = c => catInfo(c).icon || CAT_ICON_BY_NAME[c] || 'box';
/* все категории: сначала как в настройках, затем те, что встретились только на складе */
const allCats = () => [...new Set([...state.catInfo.map(c => c.name), ...state.cats, ...state.stock.map(x => x.cat)])];
const SRC_LOGO = { market: '<span class="mk-logo"></span>', ozon: '<span class="oz-logo"></span>', wb: '<span class="wb-logo"></span>', avito: '<span class="av-logo"></span>' };
const srcOfPlatform = n => (/маркет/i.test(n) ? 'market' : /ozon|озон/i.test(n) ? 'ozon' : /wildberries|вайлдберриз|\bwb\b/i.test(n) ? 'wb' : /авито|avito/i.test(n) ? 'avito' : '');

/* ---------- каталог для приёмки: те же названия и характеристики, что в главном приложении ---------- */
const capText = gb => (gb >= 1000 ? NF.format(gb / 1000) + ' ТБ' : gb + ' ГБ');
const driveKindShort = k => ({ nvme: 'SSD NVMe', ssd: 'SSD SATA', hdd: 'HDD', server: 'Серверный' }[k] || 'Накопитель');
const memSize = gb => (gb < 1 ? Math.round(gb * 1024) + ' МБ' : NF.format(gb) + ' ГБ');
const ramKitText = c => `${memSize(c.modules * c.size)} (${c.modules}×${memSize(c.size)})`;
const sortNum = (a, b) => parseFloat(a) - parseFloat(b);
/* levels: [поле, заголовок, подпись значения, порядок]; leaf — подпись модели; make — название и характеристики для склада */
const TREES = {
  cpu: {
    title: 'процессор', items: () => CPU_LIST.slice().sort((a, b) => a.server - b.server), levels: [['brand', 'Бренд'], ['socket', 'Сокет'], ['series', 'Серия']],
    leaf: x => x.model, sub: x => `${x.cores} ядер · ${x.threads} потоков${x.boost ? ' · до ' + x.boost + ' ГГц' : ''}`,
    make: x => ({ name: `${x.brand} ${x.model}`, spec: { type: 'cpu', brand: x.brand, socket: x.socket, model: x.model, cores: x.cores, threads: x.threads, boost: x.boost, tdp: x.tdp, igpu: x.igpu } })
  },
  mb: {
    title: 'плату', items: () => MB_LIST.map(x => Object.assign({ vendor: CPU_CATALOG.AMD[x.socket] ? 'AMD' : 'Intel' }, x)).sort((a, b) => a.server - b.server), levels: [['vendor', 'Платформа'], ['socket', 'Сокет'], ['chipset', 'Чипсет'], ['brand', 'Бренд']],
    leaf: x => x.model, sub: x => [x.ff, x.mem].filter(Boolean).join(' · '),
    make: x => ({ name: `${x.brand} ${x.model}`, spec: { type: 'mb', brand: x.brand, model: x.model, socket: x.socket, chipset: x.chipset === 'Другие' ? '' : x.chipset, ff: x.ff, mem: x.mem, slots: x.slots, maxmem: x.maxmem, generic: false } })
  },
  gpu: {
    title: 'видеокарту', items: () => GPU_CARD_LIST,
    levels: [['vendor', 'Производитель чипа'], ['series', 'Серия'], ['chip', 'Модель чипа'], ['brand', 'Бренд']],
    leaf: x => x.model, sub: x => (x.mem ? x.mem + ' ГБ' : ''),
    make: x => ({ name: `${x.brand} ${x.model}`, spec: { type: 'gpu', vendor: x.vendor, chip: x.chip, vram: x.mem, brand: x.brand, model: x.model, boost: x.boost, len: x.len, tdp: x.tdp, generic: false } })
  },
  ram: {
    title: 'память', items: () => RAM_LIST, levels: [['ddr', 'Тип памяти'], ['kit', 'Объём', k => { const [m, s] = k.split('x').map(Number); return ramKitText({ modules: m, size: s }); }, (a, b) => { const t = k => { const [m, s] = k.split('x').map(Number); return m * s; }; return t(a) - t(b); }], ['brand', 'Бренд'], ['model', 'Серия']],
    leaf: x => `${x.speed} МГц${x.cl ? ' CL' + x.cl : ''}`, sub: x => x.model,
    make: x => ({ name: `${x.brand} ${x.model} ${ramKitText(x)} ${x.ddr}-${x.speed}${x.cl ? ' CL' + x.cl : ''}`, spec: { type: 'ram', ddr: x.ddr, speed: x.speed, modules: x.modules, size: x.size, cl: x.cl, brand: x.brand, model: x.model, sodimm: x.sodimm, generic: false } })
  },
  drive: {
    title: 'накопитель', items: () => DRIVE_LIST, levels: [['kind', 'Тип', driveKindShort], ['cap', 'Объём', capText, sortNum], ['brand', 'Бренд']],
    leaf: x => x.model, sub: x => [x.ff, x.iface].filter(Boolean).join(' · '),
    make: x => ({ name: `${x.brand} ${x.model} ${capText(x.cap)}`, spec: { type: 'drive', kind: x.kind, cap: x.cap, ff: x.ff, iface: x.iface, rpm: x.rpm, brand: x.brand, model: x.model, generic: false } })
  },
  psu: {
    title: 'блок питания', items: () => PSU_LIST, levels: [['watt', 'Мощность', w => w + ' Вт', sortNum], ['brand', 'Бренд']],
    leaf: x => x.model, sub: x => [PSU_EFF[x.eff] || '', PSU_MOD[x.mod] || ''].filter(Boolean).join(' · '),
    make: x => ({ name: `${x.brand} ${x.model}${new RegExp('\\b' + x.watt + '\\b').test(x.model) ? '' : ' ' + x.watt + 'W'}`, spec: { type: 'psu', watt: x.watt, eff: x.eff, ff: x.ff, mod: x.mod, brand: x.brand, model: x.model, generic: false } })
  },
  case: {
    title: 'корпус', items: () => CASE_LIST, levels: [['ctype', 'Тип корпуса'], ['brand', 'Бренд']],
    leaf: x => x.model, sub: x => CASE_PANEL[x.panel] || '',
    make: x => ({ name: `${x.brand} ${x.model}`, spec: { type: 'case', ctype: x.ctype, brand: x.brand, model: x.model, panel: x.panel, vol: x.vol, psu: x.psu, gpuMax: 0, generic: false } })
  }
};
const KIND_BY_ICON = { cpu: 'cpu', board: 'mb', gpu: 'gpu', ram: 'ram', drive: 'drive', psu: 'psu', tower: 'case' };
const catKind = c => KIND_BY_ICON[catIcon(c)] || '';
const treeCache = {};
const treeItems = kind => treeCache[kind] || (treeCache[kind] = TREES[kind].items());
/* путь по каталогу — набор условий «поле = значение»: из избранного можно сразу перейти, например, к бренду, минуя сокет и серию */
function treeAt(kind, path) {
  let list = treeItems(kind);
  path.forEach(p => { list = list.filter(x => String(x[p.key]) === p.value); });
  return list;
}
function treeLevel(kind, path) { return TREES[kind].levels.find(l => !path.some(p => p.key === l[0])); }
function treeOptions(kind, path) {
  const lvl = treeLevel(kind, path);
  if (!lvl) return null;
  const list = treeAt(kind, path), count = new Map();
  list.forEach(x => { const k = String(x[lvl[0]]); count.set(k, (count.get(k) || 0) + 1); });
  const keys = [...count.keys()];
  if (lvl[3]) keys.sort(lvl[3]);
  const opts = keys.map(k => ({ key: lvl[0], value: k, label: lvl[2] ? lvl[2](k) : k, n: count.get(k), fav: isFav(kind, lvl[0], k) }));
  return { title: lvl[1], key: lvl[0], options: [...opts.filter(o => o.fav), ...opts.filter(o => !o.fav)] }; // избранное — первым
}
/* если на уровне единственный вариант — выбирать нечего, идём дальше */
function treeSkip(kind, path) {
  for (;;) {
    const o = treeOptions(kind, path);
    if (!o || o.options.length !== 1) return;
    path.push({ key: o.key, value: o.options[0].value, label: o.options[0].label, auto: true });
  }
}

/* ---------- простой режим: только характеристики, без бренда и модели, как в главном приложении ---------- */
const MB_MEM_CHOICES = { 'LGA1700': ['DDR4', 'DDR5'], 'LGA775': ['DDR2', 'DDR3'], 'LGA2011-3 (X99)': ['DDR4', 'DDR3'] };
const RAM_SPEEDS = { DDR5: [4800, 5200, 5600, 6000, 6400, 6800, 7200, 7600, 8000, 8400], DDR4: [2133, 2400, 2666, 2933, 3000, 3200, 3600, 4000, 4400], DDR3: [1066, 1333, 1600, 1866, 2133, 2400], DDR2: [533, 667, 800, 1066] };
const RAM_SIZES = { DDR5: [8, 16, 24, 32, 48, 64], DDR4: [4, 8, 16, 32, 64], DDR3: [2, 4, 8, 16], DDR2: [0.5, 1, 2, 4] };
const DRIVE_SIMPLE = {
  nvme: { ffs: ['M.2 2280', 'M.2 2242', 'M.2 2230'], ifaces: ['PCIe 3.0 x4', 'PCIe 4.0 x4', 'PCIe 5.0 x4'], caps: [128, 256, 512, 1000, 2000, 4000, 8000] },
  ssd: { ffs: ['2.5"', 'M.2 2280', 'mSATA'], ifaces: [], caps: [120, 128, 240, 256, 480, 500, 512, 960, 1000, 2000, 4000] },
  hdd: { ffs: ['3.5"', '2.5"'], ifaces: [], caps: [250, 320, 500, 1000, 2000, 3000, 4000, 6000, 8000, 10000, 12000, 14000, 16000, 18000, 20000, 22000, 24000] }
};
const PSU_WATTS = [300, 350, 400, 450, 500, 550, 600, 650, 700, 750, 800, 850, 1000, 1200, 1300, 1600];
const PSU_EFF_ORDER = ['none', 'white', 'bronze', 'silver', 'gold', 'platinum', 'titanium'];
const CASE_SIMPLE_TYPES = ['ATX Mid Tower', 'ATX Full Tower', 'ATX Mini Tower', 'MicroATX Mini Tower', 'MicroATX Mid Tower', 'Mini ITX Tower', 'Mini ITX Desktop', 'MicroATX Desktop', 'MicroATX Slim', 'HTPC'];
const opts = list => list.map(v => (Array.isArray(v) ? v : [v, String(v)]));
/* fields приводит зависимые значения в порядок и возвращает [поле, заголовок, варианты]; make — название и характеристики или null, пока не всё выбрано */
const SIMPLE = {
  mb: {
    init: () => ({ vendor: 'AMD', server: false, socket: '', chipset: '', ff: '', mem: '' }), need: 'Выберите чипсет',
    fields: m => {
      const sockets = Object.keys(MB_CHIPSETS).filter(sk => (CPU_CATALOG.AMD[sk] ? 'AMD' : 'Intel') === m.vendor && CPU_SERVER_SOCKETS.has(sk) === m.server);
      if (!sockets.includes(m.socket)) { m.socket = sockets[0] || ''; m.chipset = ''; }
      const chips = MB_CHIPSETS[m.socket] || [];
      if (!chips.includes(m.chipset)) m.chipset = chips.length === 1 ? chips[0] : '';
      const mems = MB_MEM_CHOICES[m.socket] || [MB_MEMORY[m.socket] || ''];
      if (!mems.includes(m.mem)) m.mem = mems[0];
      return [['vendor', 'Платформа', ['AMD', 'Intel']], ['server', 'Назначение', [[false, 'Для ПК'], [true, 'Серверные']]], ['socket', 'Сокет', sockets], ['chipset', 'Чипсет', chips], ['ff', 'Форм-фактор, необязательно', [['', 'Не указывать'], 'ATX', 'Micro ATX', 'Mini ITX', 'E-ATX']], ...(mems.length > 1 ? [['mem', 'Память', mems]] : [])];
    },
    make: m => (m.chipset ? { name: `Материнская плата ${m.chipset}, ${m.socket}${m.ff ? ', ' + m.ff : ''}`, spec: { type: 'mb', brand: '', model: '', socket: m.socket, chipset: m.chipset, ff: m.ff, mem: m.mem, slots: 0, maxmem: 0, generic: true } } : null)
  },
  gpu: {
    init: () => ({ vendor: 'NVIDIA', series: '', chip: '', mem: 0 }), need: 'Выберите модель и объём памяти',
    fields: m => {
      const series = (GPU_CHIPS[m.vendor] || []).map(([v]) => v);
      if (!series.includes(m.series)) { m.series = series[0] || ''; m.chip = ''; }
      const chips = GPU_CHIP_LIST.filter(c => c.vendor === m.vendor && c.series === m.series);
      if (!chips.some(c => c.chip === m.chip)) m.chip = '';
      const info = GPU_CHIP_INFO[m.chip], mems = info ? info.mems : [];
      if (!mems.includes(m.mem)) m.mem = mems.length === 1 ? mems[0] : 0;
      return [['vendor', 'Производитель чипа', ['NVIDIA', 'AMD', 'Intel']], ['series', 'Серия', series], ['chip', 'Модель', chips.map(c => [c.chip, c.chip.replace(/^(GeForce|Radeon) /, '')])], ...(mems.length ? [['mem', 'Видеопамять', mems.map(v => [v, v + ' ГБ'])]] : [])];
    },
    make: m => { const info = GPU_CHIP_INFO[m.chip]; return info && (info.mems.length < 2 || m.mem) ? { name: `Видеокарта ${m.chip}${m.mem ? ' ' + m.mem + ' ГБ' : ''}`, spec: { type: 'gpu', vendor: info.vendor, chip: info.chip, vram: m.mem, brand: '', model: '', boost: 0, len: 0, tdp: info.tdp, generic: true } } : null; }
  },
  ram: {
    init: () => ({ ddr: 'DDR5', speed: 5600, size: 16, modules: 2, sodimm: false }), need: '',
    fields: m => {
      if (!RAM_SPEEDS[m.ddr].includes(m.speed)) m.speed = { DDR5: 5600, DDR4: 3200, DDR3: 1600, DDR2: 800 }[m.ddr];
      if (!RAM_SIZES[m.ddr].includes(m.size)) m.size = { DDR5: 16, DDR4: 8, DDR3: 4, DDR2: 1 }[m.ddr];
      return [['ddr', 'Тип памяти', Object.keys(RAM_SPEEDS)], ['speed', 'Частота', RAM_SPEEDS[m.ddr].map(v => [v, v + ' МГц'])], ['size', 'Объём одного модуля', RAM_SIZES[m.ddr].map(v => [v, memSize(v)])], ['modules', 'Модулей в комплекте', [[1, '1 модуль'], [2, '2 модуля'], [4, '4 модуля'], [8, '8 модулей']]], ['sodimm', 'Форм-фактор', [[false, 'DIMM — для ПК'], [true, 'SO-DIMM — для ноутбуков']]]];
    },
    make: m => ({ name: `Оперативная память ${m.ddr} ${ramKitText(m)} ${m.speed} МГц${m.sodimm ? ' SO-DIMM' : ''}`, spec: { type: 'ram', ddr: m.ddr, speed: m.speed, modules: m.modules, size: m.size, cl: 0, brand: '', model: '', sodimm: m.sodimm, generic: true } })
  },
  drive: {
    init: () => ({ kind: 'nvme', cap: 1000, ff: 'M.2 2280', iface: '', rpm: 0 }), need: '',
    fields: m => {
      const o = DRIVE_SIMPLE[m.kind];
      if (!o.ffs.includes(m.ff)) m.ff = o.ffs[0];
      if (!o.caps.includes(m.cap)) m.cap = o.caps.includes(1000) ? 1000 : o.caps[0];
      if (m.kind !== 'nvme') m.iface = '';
      if (m.kind !== 'hdd') m.rpm = 0;
      return [['kind', 'Тип', Object.keys(DRIVE_SIMPLE).map(k => [k, driveKindShort(k)])], ['ff', 'Форм-фактор', o.ffs], ...(o.ifaces.length ? [['iface', 'Интерфейс, необязательно', [['', 'Не указывать'], ...o.ifaces]]] : []), ...(m.kind === 'hdd' ? [['rpm', 'Скорость вращения, необязательно', [[0, 'Не указывать'], [5400, '5400 об/мин'], [7200, '7200 об/мин']]]] : []), ['cap', 'Объём', o.caps.map(v => [v, capText(v)])]];
    },
    make: m => ({ name: `${driveKindShort(m.kind)} ${m.ff} ${capText(m.cap)}${m.kind === 'nvme' && m.iface ? ' ' + m.iface : ''}${m.rpm ? ' ' + m.rpm + ' об/мин' : ''}`, spec: { type: 'drive', kind: m.kind, cap: m.cap, ff: m.ff, iface: m.iface || (m.kind === 'ssd' && m.ff !== 'mSATA' ? 'SATA' : m.ff === 'mSATA' ? 'mSATA' : ''), rpm: m.rpm, brand: '', model: '', generic: true } })
  },
  psu: {
    init: () => ({ watt: 600, eff: 'bronze', ff: 'ATX', mod: 'no' }), need: '',
    fields: () => [['watt', 'Мощность', PSU_WATTS.map(v => [v, v + ' Вт'])], ['eff', 'Сертификат', PSU_EFF_ORDER.map(e => [e, e === 'none' ? 'Без сертификата' : (PSU_EFF[e] || '').replace('80 PLUS ', '') || '80 PLUS'])], ['ff', 'Форм-фактор', ['ATX', 'SFX', 'TFX', 'Flex ATX']], ['mod', 'Кабели', Object.entries(PSU_MOD)]],
    make: m => ({ name: `Блок питания ${m.watt} Вт${m.eff !== 'none' ? ' ' + (PSU_EFF[m.eff] || '') : ''}${m.ff !== 'ATX' ? ' ' + m.ff : ''}${m.mod !== 'no' ? ', ' + PSU_MOD[m.mod] : ''}`, spec: { type: 'psu', watt: m.watt, eff: m.eff, ff: m.ff, mod: m.mod, brand: '', model: '', generic: true } })
  },
  case: {
    init: () => ({ ctype: 'ATX Mid Tower', panel: 'glass', psu: 0 }), need: '',
    fields: () => [['ctype', 'Тип корпуса', CASE_SIMPLE_TYPES], ['panel', 'Боковая панель', ['glass', 'mesh', 'acrylic', 'solid'].map(p => [p, CASE_PANEL[p]])], ['psu', 'Блок питания в комплекте', [0, 300, 400, 450, 500, 550, 600].map(w => [w, w ? w + ' Вт' : 'Нет'])]],
    make: m => ({ name: `Корпус ${m.ctype}${m.panel !== 'solid' ? ', ' + CASE_PANEL[m.panel] : ''}${m.psu ? ', БП ' + m.psu + ' Вт' : ''}`, spec: { type: 'case', ctype: m.ctype, brand: '', model: '', panel: m.panel, vol: 0, psu: m.psu, gpuMax: 0, generic: true } })
  }
};
function receiveSimple() {
  const r = ui.r, kind = catKind(r.cat), cfg = SIMPLE[kind];
  r.sim = r.sim || cfg.init();
  const fields = cfg.fields(r.sim), made = cfg.make(r.sim), part = made && { type: kind, name: made.name, spec: made.spec };
  return `<div class="wk-scroll">${fields.map(([k, title, list]) => `<div class="wk-section">${esc(title)}</div><div class="wk-chips">${opts(list).map(([v, label], i) => `<button class="wk-chip ${r.sim[k] === v ? 'on' : ''}" data-act="sim" data-k="${k}" data-i="${i}" aria-pressed="${r.sim[k] === v}">${esc(label)}</button>`).join('')}</div>`).join('')}</div>
    <div class="wk-sim-foot"><div class="wk-sim-name">${made ? esc(made.name) : esc(cfg.need)}</div>
      ${made ? starBtn(isMine(part), 'fav-sim') : ''}<button class="wk-solid wk-sim-next" data-act="sim-next" ${made ? '' : 'disabled'}>Дальше ${icon('chev')}</button></div>`;
}

/* ---------- избранное: общее с главным приложением, хранится в настройках в таблице ---------- */
const isFav = (kind, level, value) => state.favs.some(f => f.kind === kind && f.level === level && f.value === String(value));
const isMine = p => state.myParts.some(m => m.type === p.type && m.name === p.name && (p.type !== 'other' || m.cat === p.cat));
const starBtn = (on, act, attrs = '') => `<button type="button" class="wk-star ${on ? 'on' : ''}" data-act="${act}" ${attrs} aria-pressed="${on}" aria-label="${on ? 'Убрать из избранного' : 'В избранное'}">${icon('star')}</button>`;
/* сразу показываем результат, а в таблицу отправляем по очереди. Ответ применяем только от последнего нажатия */
let favQueue = Promise.resolve(), favWaiting = 0;
function favSend(body) {
  favWaiting++; seq++;
  favQueue = favQueue.then(async () => {
    try {
      const r = await api('w-fav', body);
      if (!r.ok) throw new Error(r.error === 'forbidden' ? 'нужно обновить код скрипта в Google Таблице' : r.error || 'ошибка');
      favWaiting--;
      if (!favWaiting) { seq++; setState(r.state); render(); }
    } catch (e) {
      favWaiting--;
      toast('Избранное не сохранилось: ' + e.message);
      if (!favWaiting) refresh(true);
    }
  });
}
function toggleMine(part) {
  const on = !isMine(part);
  if (on) state.myParts.push(part);
  else state.myParts = state.myParts.filter(m => !(m.type === part.type && m.name === part.name && (part.type !== 'other' || m.cat === part.cat)));
  render();
  favSend({ part, on });
}
function toggleLevel(fav) {
  const on = !isFav(fav.kind, fav.level, fav.value);
  if (on) state.favs.push(fav);
  else state.favs = state.favs.filter(f => !(f.kind === fav.kind && f.level === fav.level && f.value === fav.value));
  render();
  favSend({ fav, on });
}
const favModelsOf = cat => { const kind = catKind(cat); return state.myParts.filter(p => (p.type === 'other' ? p.cat === cat : kind && p.type === kind)); };

/* ---------- общие части экранов ---------- */
const sections = () => { const c = state.can || {}; return ['receive', 'build', 'ship', 'works'].filter(k => c[k]); };
const screenTitles = { receive: 'Приёмка', build: 'Сборка', ship: 'Отправка', works: 'Работы', settings: 'Настройки' };
function titleOf() {
  if (ui.view === 'receive') {
    const r = ui.r;
    return r.step === 'root' ? 'Приёмка' : r.cat || 'Приёмка';
  }
  if (ui.view === 'build' && ui.bcat) return ui.bcat;
  if (ui.view === 'works' && ui.w.item) return ui.w.item.name;
  return screenTitles[ui.view] || (state.company || 'OPEN Computers');
}
function canGoBack() {
  if (ui.view === 'home') return false;
  if (ui.view === 'settings' || sections().length > 1 || (ui.view === 'build' && ui.bcat)) return true;
  if (ui.view === 'works') return !!ui.w.item;
  return ui.view === 'receive' ? ui.r.step !== 'root' : ui.view === 'ship' ? ui.s.step !== 'list' : false;
}
function headerHtml() {
  const s = state;
  return `<header class="wk-head">
    ${canGoBack() ? `<button class="wk-round" data-act="back" aria-label="Назад">${icon('back')}</button>` : ''}
    <div class="wk-title"><b>${esc(titleOf())}</b><small>${esc([s.me.name, s.me.role, s.loc].filter(Boolean).join(' · '))}</small></div>
    ${window.OCFeedback && OCFeedback.ready() ? `<button class="wk-round" data-fb-open aria-label="Написать разработчику">${icon('chat')}</button>` : ''}
 ${ui.view === 'settings' ? '' : `<button class="wk-round" data-act="go" data-v="settings" aria-label="Настройки">${icon('gear')}</button>`}
    <button class="wk-round" data-act="refresh" aria-label="Обновить" ${ui.busy || ui.loading ? 'disabled' : ''}>${icon('refresh')}</button>
    <button class="wk-round" data-act="logout" aria-label="Выйти">${icon('exit')}</button></header>
    ${s.demo ? `<div class="wk-demo"><span><b>Пример</b> Данные выдуманные: можно нажимать что угодно, после перезагрузки всё вернётся.</span><button data-act="logout">Выйти из примера</button></div>` : ''}
    ${(s.v || 0) < SCRIPT_NEEDED ? '<div class="wk-old">Руководителю нужно обновить код скрипта в Google Таблице: новые приёмка и отправка заработают после этого.</div>' : ''}`;
}
function padHtml() {
  return `<div class="wk-pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button type="button" data-act="pad" data-v="${n}">${n}</button>`).join('')}
    <button type="button" data-act="pad" data-v="c" aria-label="Очистить">C</button><button type="button" data-act="pad" data-v="0">0</button><button type="button" data-act="pad" data-v="b" aria-label="Стереть">${icon('backspace')}</button></div>`;
}
function padPress(cur, v, max) {
  if (v === 'c') return '';
  if (v === 'b') return cur.slice(0, -1);
  const next = (cur === '0' ? '' : cur) + v;
  return next.length > max ? cur : next;
}
const empty = text => `<div class="wk-empty">${esc(text)}</div>`;

/* ---------- настройки этого устройства ---------- */
function settingsView() {
  const sel = '<span class="wk-sel-mark">' + icon('check') + '</span>', t = store.theme === 'light' || store.theme === 'dark' ? store.theme : 'auto', own = isHex(store.accent) ? store.accent.toLowerCase() : '';
  const orgColor = isHex(state.accent) ? state.accent : '#4969e9';
  const themes = [['light', 'Белая', 'Белые плашки'], ['dark', 'Чёрная', 'Чёрные плашки'], ['auto', 'Как на устройстве', 'Днём белая, ночью чёрная, как настроено в iPad']];
  const shape = store.shape === 'square' ? 'square' : 'round';
  const bv = store.buildView === 'stack' ? 'stack' : 'tiles';
  const views = [['tiles', 'Большие плитки', 'Сначала категории, в категории — детали'], ['stack', 'Наложенные плашки', 'Категории стопкой, нажатая разворачивается']];
  const shapes = [['round', 'Скруглённые', 'Мягкие углы'], ['square', 'Угловатые', 'Прямые углы и плотная сетка, как в Windows 8']];
  const colors = [['', 'Как в главном приложении', orgColor], ...ACCENTS.map(([hex, name]) => [hex, name, hex])];
  return `<div class="wk-scroll">
    <div class="wk-section">Тема</div>
    <div class="wk-grid">${themes.map(([k, name, sub]) => `<button class="wk-tile tall ${t === k ? 'sel' : ''}" data-act="set-theme" data-v="${k}" aria-pressed="${t === k}">
      <span class="wk-tile-top"><span class="wk-theme-prev ${k}"><i></i><i></i></span>${t === k ? sel : ''}</span><span><b>${name}</b><small>${sub}</small></span></button>`).join('')}</div>
    <div class="wk-section">Вид сборки</div>
    <div class="wk-grid">${views.map(([k, name, sub]) => `<button class="wk-tile tall ${bv === k ? 'sel' : ''}" data-act="set-build" data-v="${k}" aria-pressed="${bv === k}">
      <span class="wk-tile-top"><span class="wk-view-prev ${k}"><i></i><i></i><i></i>${k === 'tiles' ? '<i></i>' : ''}</span>${bv === k ? sel : ''}</span><span><b>${name}</b><small>${sub}</small></span></button>`).join('')}</div>
    <div class="wk-section">Форма плиток</div>
    <div class="wk-grid">${shapes.map(([k, name, sub]) => `<button class="wk-tile tall ${shape === k ? 'sel' : ''}" data-act="set-shape" data-v="${k}" aria-pressed="${shape === k}">
      <span class="wk-tile-top"><span class="wk-shape-prev ${k}"><i></i><i></i><i></i><i></i></span>${shape === k ? sel : ''}</span><span><b>${name}</b><small>${sub}</small></span></button>`).join('')}</div>
    <div class="wk-section">Цвет оформления</div>
    <div class="wk-grid">${colors.map(([hex, name, shown]) => { const on = own === hex.toLowerCase(); return `<button class="wk-tile ${on ? 'sel' : ''}" data-act="set-accent" data-v="${hex}" aria-pressed="${on}">
      <span class="wk-tile-top"><span class="wk-dot" style="background:${esc(shown)}"></span>${on ? sel : ''}</span><span><b>${esc(name)}</b></span></button>`; }).join('')}</div>
    <div class="wk-section">Выбор сохраняется только на этом устройстве</div>
  </div>`;
}

/* ---------- главный экран ---------- */
function homeView() {
  const units = state.stock.reduce((a, x) => a + x.qty, 0), toShip = state.ship.length + state.orders.length;
  const data = {
    works: ['wrench', 'Работы', state.works ? `Подтверждено за месяц: ${rub(state.works.monthSum)}${state.works.pendingSum ? ` · ждёт: ${rub(state.works.pendingSum)}` : ''}` : 'Отметить сделанную работу', 0],
    receive: ['receive', 'Приёмка', state.waiting.length ? `Ждём ${plural(state.waiting.length, ['позицию', 'позиции', 'позиций'])}` : 'Принять товар на склад', state.waiting.length],
    build: ['layers', 'Сборка', buildOrders().length ? `Нужно собрать по заказам: ${buildOrders().length}` : units ? `На складе ${plural(units, PARTS)}` : 'На складе пока нет деталей', buildOrders().length],
    ship: ['send', 'Отправка', toShip ? [state.orders.length ? plural(state.orders.length, ['новый заказ', 'новых заказа', 'новых заказов']) : '', state.ship.length ? `ждут отгрузки: ${state.ship.length}` : ''].filter(Boolean).join(' · ') : state.free.length ? `Готовых компьютеров: ${state.free.length}` : 'Нечего отправлять', toShip]
  };
  return `<div class="wk-home wk-enter ${sections().length > 3 ? 'four' : ''}">${sections().map(k => { const [ic, t, sub, n] = data[k]; return `<button class="wk-big" data-act="go" data-v="${k}">${icon(ic)}${n ? `<em>${n}</em>` : ''}<b>${t}</b><small>${esc(sub)}</small></button>`; }).join('')}</div>`;
}

/* ---------- приёмка ---------- */
function receiveView() {
  const r = ui.r;
  if (r.step === 'cat') return withBasket(receiveCat());
  if (r.step === 'tree') return withBasket(receiveTree());
  if (r.step === 'other') return withBasket(receiveOther());
  if (r.step === 'simple') return withBasket(receiveSimple());
  if (r.step === 'manual') return `<div class="wk-scroll"><div class="wk-manual"><div class="field"><label for="wkManual">Название товара</label><input id="wkManual" value="${esc(r.manual)}" maxlength="120" autocomplete="off" placeholder="Например: кулер DeepCool AK400"></div>
    <button class="wk-tile wk-fav-toggle ${r.saveFav ? 'sel' : ''}" data-act="manual-fav" aria-pressed="${r.saveFav}"><span class="wk-star-mark ${r.saveFav ? 'on' : ''}">${icon('star')}</span><span><b>Сохранить в избранное</b><small>Появится в этой категории на всех iPad и в главном приложении</small></span></button>
    <button class="wk-solid" data-act="manual-next">Дальше ${icon('chev')}</button></div></div>`;
  if (r.step === 'qty') return receiveQty();
  const cats = allCats(), inBasket = x => ui.basket.some(b => b.kind === 'wait' && b.id === x.id), allIn = state.waiting.every(inBasket);
  return withBasket(`<div class="wk-scroll">
    ${state.waiting.length ? `<div class="wk-section-row"><div class="wk-section">Ждём поступления — нажмите, что пришло</div><button class="wk-link-btn" data-act="r-wait-all">${allIn ? 'Снять выбор' : 'Выбрать всё'}</button></div><div class="wk-grid">${state.waiting.map(x => `<button class="wk-tile tall ${inBasket(x) ? 'sel' : ''}" data-act="r-wait" data-id="${x.id}" aria-pressed="${inBasket(x)}">
      <span class="wk-tile-top">${icon(catIcon(x.cat))}${inBasket(x) ? `<span class="wk-sel-mark">${icon('check')}</span>` : `<span class="wk-num">${x.qty} шт.</span>`}</span>
      <span><b>${esc(x.name)}</b><small>${esc([x.bought ? 'заказан ' + day(x.bought) : '', x.expected ? 'ждём ' + day(x.expected) : ''].filter(Boolean).join(' · ') || x.cat)}</small></span></button>`).join('')}</div>` : ''}
    ${state.recv.length ? `<div class="wk-section">Принято сегодня — нажмите, чтобы исправить</div><div class="wk-grid">${state.recv.map(x => `<button class="wk-tile tall" data-act="r-fix" data-id="${x.id}" ${x.locked ? 'disabled' : ''}>
      <span class="wk-tile-top">${icon(catIcon(x.cat))}<span class="wk-num">${x.qty} шт.</span></span>
      <span><b>${esc(x.name)}</b><small>${x.locked ? (x.kind === 'new' ? 'Цена указана: исправит руководитель' : 'Уже в сборках: исправит руководитель') : x.used ? `Уже в сборках: ${x.used} шт.` : x.kind === 'new' ? 'Изменить количество или отменить' : 'Отменить приёмку'}</small></span></button>`).join('')}</div>` : ''}
    <div class="wk-section">Склад</div>
    <div class="wk-grid">${cats.map(c => { const list = state.stock.filter(x => x.cat === c), n = list.reduce((a, x) => a + x.qty, 0); return `<button class="wk-tile tall" data-act="r-cat" data-v="${esc(c)}">
      <span class="wk-tile-top">${icon(catIcon(c))}${n ? `<span class="wk-num">${n}</span>` : ''}</span>
      <span><b>${esc(c)}</b><small>${n ? plural(list.length, ['позиция', 'позиции', 'позиций']) : 'пока пусто'}</small></span></button>`; }).join('')}</div>
  </div>`);
}
/* справа — поступление: всё, что сотрудник выбрал; принимается одной кнопкой */
function withBasket(main) {
  const list = ui.basket, total = list.reduce((a, b) => a + b.qty, 0), hasNew = list.some(b => b.kind !== 'wait');
  return `<div class="wk-build"><div class="wk-recv-main">${main}</div>
    <aside class="wk-summary">
      <div class="wk-sum-head wk-sum-row2"><span>Поступление</span>${list.length ? '<button class="wk-link-btn" data-act="bk-clear">Очистить</button>' : ''}</div>
      <div class="wk-sum-list">${list.map((b, i) => `<div class="wk-bk-row"><span class="wk-bk-name">${esc(b.name)}</span>
        ${b.kind === 'wait' ? `<b class="wk-bk-qty">${b.qty} шт.</b><button class="wk-bk-btn" data-act="bk-dec" data-i="${i}" aria-label="Убрать">${icon('x')}</button>`
          : `<span class="wk-bk-step"><button class="wk-bk-btn" data-act="bk-dec" data-i="${i}" aria-label="Меньше">${icon(b.qty > 1 ? 'minus' : 'x')}</button><button class="wk-bk-qty wk-bk-edit" data-act="bk-edit" data-i="${i}" aria-label="Указать количество">${b.qty}</button><button class="wk-bk-btn" data-act="bk-inc" data-i="${i}" aria-label="Больше">${icon('plus')}</button></span>`}</div>`).join('') || '<div class="wk-note">Выберите, что пришло: товар появится здесь. Можно набрать сразу несколько позиций.</div>'}</div>
      ${hasNew ? '<div class="wk-note">Цену закупки новых товаров укажет руководитель в главном приложении.</div>' : ''}
      <button class="wk-solid" data-act="r-accept" ${list.length && !ui.busy ? '' : 'disabled'}>${icon('check')} Принять${total ? ' · ' + total + ' шт.' : ''}</button>
    </aside></div>`;
}
function receiveCat() {
  const r = ui.r, list = state.stock.filter(x => x.cat === r.cat);
  return `<div class="wk-scroll"><div class="wk-grid">
    <button class="wk-tile tall add" data-act="r-new"><span class="wk-tile-top">${icon('plus')}</span><span><b>Принять новый товар</b><small>${catKind(r.cat) ? 'Бренд и модель из каталога' : 'Указать название и количество'}</small></span></button>
    ${list.map(x => `<button class="wk-tile tall" data-act="r-more" data-id="${x.id}"><span class="wk-tile-top">${icon(catIcon(r.cat))}<span class="wk-num">${x.qty}</span></span><span><b>${esc(x.name)}</b><small>Принять ещё</small></span></button>`).join('')}
  </div></div>`;
}
const mineTile = (p, i) => `<div class="wk-tile has-star" role="button" tabindex="0" data-act="r-mine" data-i="${i}">${starBtn(true, 'fav-mine', `data-i="${i}"`)}<span class="wk-tile-top"></span><span><b>${esc(p.name)}</b></span></div>`;
const manualTile = `<button class="wk-tile dash" data-act="r-manual"><span class="wk-tile-top">${icon('edit')}</span><span><b>Нет в каталоге</b><small>Ввести название вручную</small></span></button>`;
/* категории без каталога: кулеры, кабели, «Прочее» и свои категории */
function receiveOther() {
  const list = favModelsOf(ui.r.cat);
  return `<div class="wk-scroll">${list.length ? `<div class="wk-section">Избранные модели</div>` : ''}<div class="wk-grid">${list.map(mineTile).join('')}
    <button class="wk-tile dash" data-act="r-manual"><span class="wk-tile-top">${icon('edit')}</span><span><b>Новая модель</b><small>Ввести название</small></span></button></div></div>`;
}
function receiveTree() {
  const r = ui.r, kind = catKind(r.cat), t = TREES[kind], q = r.q.trim().toLowerCase();
  const leafTile = (x, i) => { const made = t.make(x); return `<div class="wk-tile has-star" role="button" tabindex="0" data-act="r-leaf" data-i="${i}">${starBtn(isMine({ type: kind, name: made.name }), 'fav-leaf', `data-i="${i}"`)}<span class="wk-tile-top"></span><span><b>${esc(t.leaf(x))}</b><small>${esc(q || treeLevel(kind, r.path) ? [x.brand, t.sub(x)].filter(Boolean).join(' · ') : t.sub(x))}</small></span></div>`; };
  const search = `<input id="wkQ" class="wk-search" type="search" value="${esc(r.q)}" placeholder="Поиск: бренд или модель" autocomplete="off">`;
  const atRoot = !r.path.some(p => !p.auto);
  let top = '', body, heading;
  if (q.length >= 2) {
    const words = q.split(/\s+/), found = treeItems(kind).filter(x => { const hay = `${x.brand || ''} ${t.leaf(x)} ${x.model || ''}`.toLowerCase(); return words.every(w => hay.includes(w)); });
    r.leaves = found.slice(0, 60);
    heading = found.length ? `Найдено: ${found.length}${found.length > 60 ? ', показаны первые 60' : ''}` : 'Ничего не найдено';
    body = r.leaves.map(leafTile).join('') + manualTile;
  } else {
    if (atRoot) {
      const models = favModelsOf(r.cat);
      const levels = state.favs.filter(f => f.kind === kind && !r.path.some(p => p.key === f.level) && treeItems(kind).some(x => String(x[f.level]) === f.value));
      const levelName = k => (t.levels.find(l => l[0] === k) || [])[1] || '';
      if (models.length || levels.length) {
        top = `<div class="wk-section">Избранное</div><div class="wk-grid">${levels.map(f => `<div class="wk-tile has-star" role="button" tabindex="0" data-act="r-fav" data-level="${esc(f.level)}" data-v="${esc(f.value)}" data-label="${esc(f.label)}">${starBtn(true, 'fav-level', `data-level="${esc(f.level)}" data-v="${esc(f.value)}" data-label="${esc(f.label)}"`)}<span class="wk-tile-top"></span><span><b>${esc(f.label)}</b><small>${esc(levelName(f.level))}</small></span></div>`).join('')}${models.map(mineTile).join('')}</div>`;
      }
      if (SIMPLE[kind]) top += `<div class="wk-section">Быстрый выбор</div><div class="wk-grid"><button class="wk-tile add" data-act="r-simple"><span class="wk-tile-top">${icon('layers')}</span><span><b>Простой режим</b><small>Только характеристики, без бренда и модели</small></span></button></div>`;
    }
    const o = treeOptions(kind, r.path);
    if (o) {
      heading = o.title;
      body = o.options.map((v, i) => `<div class="wk-tile has-star" role="button" tabindex="0" data-act="r-opt" data-i="${i}">${starBtn(v.fav, 'fav-level', `data-level="${esc(v.key)}" data-v="${esc(v.value)}" data-label="${esc(v.label)}"`)}<span class="wk-tile-top"></span><span><b>${esc(v.label)}</b><small>${plural(v.n, MODELS)}</small></span></div>`).join('') + manualTile;
    } else {
      r.leaves = treeAt(kind, r.path).slice(0, 200);
      heading = r.path.filter(p => !p.auto).map(p => p.label).pop() || 'Модель';
      body = r.leaves.map(leafTile).join('') + manualTile;
    }
  }
  const crumbs = r.path.filter(p => !p.auto).map(p => p.label).join(' · ');
  return `${search}<div class="wk-scroll">${top}<div class="wk-section">${esc(heading)}${crumbs && heading !== crumbs ? ` <span class="wk-note">— ${esc(crumbs)}</span>` : ''}</div><div class="wk-grid">${body}</div></div>`;
}
function receiveQty() {
  const r = ui.r, n = +r.pad || 0, fix = r.fix, edit = r.editIdx != null;
  const note = fix ? (fix.used ? `Уже использовано в сборках: ${fix.used} шт., меньше указать нельзя. ` : '') + `Сейчас принято: ${fix.qty} шт.` : `${state.loc ? `Поступит на склад «${esc(state.loc)}». ` : ''}Цену закупки укажет руководитель в главном приложении.`;
  return `<div class="wk-entry">
    <div class="wk-entry-info"><h2>${esc(fix ? fix.name : r.item.name)}</h2><div class="wk-value">${r.pad || 0}<span>шт.</span></div>
      <div class="wk-note">${note}</div></div>
    <div class="wk-entry-side">${padHtml()}<button class="wk-solid" data-act="${fix ? 'r-fix-save' : 'r-save'}" ${n >= 1 && !ui.busy ? '' : 'disabled'}>${icon(fix || edit ? 'check' : 'plus')} ${fix ? 'Исправить количество' : edit ? 'Сохранить количество' : 'Добавить в поступление'}</button>
      ${fix && !fix.used ? '<button class="wk-solid ghost" data-act="r-fix-undo">Отменить всю приёмку</button>' : ''}</div>
  </div>`;
}

/* заказы, для которых известно, что собирать: нажатие сразу отмечает детали со склада */
const buildOrders = () => state.orders.filter(o => o.need && o.need.parts.length);
const buildOrdersBlock = () => { const list = buildOrders(); return list.length ? `<div class="wk-section">Нужно собрать по заказам</div><div class="wk-grid wk-grid-wide wk-build-orders">${list.map(o => orderTile(o, 'b-order')).join('')}</div>` : ''; };
function pickForOrder(o) {
  const left = {}, miss = [];
  ui.pick = {};
  state.stock.forEach(x => { left[x.id] = x.qty; });
  o.need.parts.forEach(p => {
    const names = [p.name, ...(p.alts || [])].map(normName);
    let want = p.qty;
    names.forEach(n => state.stock.filter(x => normName(x.name) === n).forEach(x => {
      const take = Math.min(want, left[x.id]);
      if (take > 0) { ui.pick[x.id] = (ui.pick[x.id] || 0) + take; left[x.id] -= take; want -= take; }
    }));
    if (want > 0) miss.push(p.name + (want > 1 ? ' ×' + want : ''));
  });
  ui.name = o.need.src === 'tpl' ? o.need.name : o.title.slice(0, 80);
  ui.bcat = ''; ui.open = '';
  const n = Object.values(ui.pick).reduce((a, v) => a + v, 0);
  toast(miss.length ? `Отмечено деталей: ${n}. Нет на складе: ${miss.join(', ')}` : `Отмечено деталей: ${n} — можно собирать`);
  render();
}
/* плитка детали: нажатие добавляет, минус убирает одну */
const partTile = x => { const v = ui.pick[x.id] || 0; return `<div class="wk-tile tall ${v ? 'on' : ''}" role="button" tabindex="0" data-act="pick" data-id="${x.id}">
  ${v ? `<button type="button" class="wk-minus" data-act="unpick" data-id="${x.id}" aria-label="Убрать одну">${icon('minus')}</button>` : ''}
  <span class="wk-tile-top"><span class="wk-num">${v ? '×' + v : ''}</span></span><span><b>${esc(x.name)}</b><small>на складе ${x.qty} шт.</small></span></div>`; };
function buildView() {
  const cats = allCats().filter(c => state.stock.some(x => x.cat === c));
  const picked = state.stock.filter(x => ui.pick[x.id] > 0), total = picked.reduce((a, x) => a + ui.pick[x.id], 0);
  if (ui.open && !cats.includes(ui.open)) ui.open = '';
  if (ui.bcat && !cats.includes(ui.bcat)) ui.bcat = '';
  const selText = c => state.stock.filter(x => x.cat === c && ui.pick[x.id] > 0).map(x => x.name + (ui.pick[x.id] > 1 ? ' ×' + ui.pick[x.id] : '')).join(', ');
  // большие плитки: категории, а в категории — её детали
  const tiles = ui.bcat ? `<div class="wk-scroll"><div class="wk-grid wk-grid-big">${state.stock.filter(x => x.cat === ui.bcat).map(partTile).join('')}</div></div>`
    : `<div class="wk-scroll">${buildOrdersBlock()}${buildOrders().length ? '<div class="wk-section">Выбрать вручную</div>' : ''}<div class="wk-grid wk-grid-big">${cats.map(c => { const n = state.stock.filter(x => x.cat === c).reduce((a, x) => a + x.qty, 0), sel = selText(c); return `<button class="wk-tile wk-cat ${sel ? 'picked' : ''}" data-act="b-cat" data-v="${esc(c)}">
      <span class="wk-tile-top">${icon(catIcon(c))}${sel ? `<span class="wk-sel-mark">${icon('check')}</span>` : `<span class="wk-num">${n}</span>`}</span>
      <span><b>${esc(c)}</b><small>${esc(sel || 'на складе ' + n + ' шт.')}</small></span></button>`; }).join('')}</div></div>`;
  const stack = store.buildView !== 'stack' ? '' : cats.map((c, i) => {
    const list = state.stock.filter(x => x.cat === c), sel = list.filter(x => ui.pick[x.id] > 0), units = list.reduce((a, x) => a + x.qty, 0);
    const selText = sel.length ? sel.map(x => x.name + (ui.pick[x.id] > 1 ? ' ×' + ui.pick[x.id] : '')).join(', ') : `${units} шт.`;
    return `<section class="wk-layer ${ui.open === c ? 'open' : ''}" data-cat="${esc(c)}" style="--t:${cats.length > 1 ? (i / (cats.length - 1)).toFixed(3) : 1};z-index:${i + 1}">
      <button class="wk-layer-head" data-act="layer" data-v="${esc(c)}" aria-expanded="${ui.open === c}">${icon(catIcon(c))}<span class="wk-layer-name">${esc(c)}</span><span class="wk-layer-sel ${sel.length ? 'on' : ''}">${esc(selText)}</span>${icon('chev', 'wk-chev')}</button>
      <div class="wk-layer-body"><div class="wk-grid">${list.map(x => { const v = ui.pick[x.id] || 0; return `<div class="wk-tile ${v ? 'on' : ''}" role="button" tabindex="0" data-act="pick" data-id="${x.id}">
        ${v ? `<button type="button" class="wk-minus" data-act="unpick" data-id="${x.id}" aria-label="Убрать одну">${icon('minus')}</button>` : ''}
        <span class="wk-tile-top"><span class="wk-num">${v ? '×' + v : ''}</span></span><span><b>${esc(x.name)}</b><small>на складе ${x.qty} шт.</small></span></div>`; }).join('')}</div></div>
    </section>`;
  }).join('');
  return `<div class="wk-build">
    ${!cats.length ? empty('На складе нет деталей') : store.buildView === 'stack' ? `<div class="wk-recv-main">${buildOrders().length ? `<div class="wk-orders-row">${buildOrdersBlock()}</div>` : ''}<div class="wk-stack ${ui.open ? 'has-open' : ''}">${stack}</div></div>` : `<div class="wk-recv-main">${tiles}</div>`}
    <aside class="wk-summary">
      <div class="field"><label for="wkName">Название сборки</label><input id="wkName" value="${esc(ui.name)}" maxlength="80" placeholder="${esc(state.nextName)}" autocomplete="off"></div>
      <div class="wk-sum-list">
        ${picked.map(x => `<div class="wk-sum-row"><span>${esc(x.name)}</span><b>×${ui.pick[x.id]}</b></div>`).join('') || '<div class="wk-note">Нажмите на категорию и выберите детали.</div>'}
        ${state.mine.length ? `<div class="wk-sum-today"><div class="wk-sum-title">Собрано сегодня</div>${state.mine.map(b => `<div class="wk-bk-row"><span class="wk-bk-name">${esc(b.name)}<small class="wk-work-sub">${plural(b.parts, PARTS)}</small></span>${b.undo ? `<button class="wk-bk-btn" data-act="b-undo" data-id="${b.id}" aria-label="Отменить сборку">${icon('x')}</button>` : ''}</div>`).join('')}</div>` : ''}
      </div>
      ${total || ui.name ? '<button class="wk-link-btn wk-reset" data-act="b-reset">Сбросить выбор</button>' : ''}
      <button class="wk-solid" data-act="build" ${total && !ui.busy ? '' : 'disabled'}>${icon('check')} Собрать${total ? ' · ' + plural(total, PARTS) : ''}</button>
    </aside>
  </div>`;
}
/* развернуть плитку, не перерисовывая экран: так работает анимация */
function openLayer(c) {
  ui.open = c;
  const stack = document.querySelector('.wk-stack');
  if (!stack) return;
  stack.classList.toggle('has-open', !!c);
  stack.querySelectorAll('.wk-layer').forEach(el => {
    const on = el.dataset.cat === c;
    el.classList.toggle('open', on);
    el.querySelector('.wk-layer-head').setAttribute('aria-expanded', on);
    if (on) setTimeout(() => el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 360);
  });
}

/* ---------- отправка ---------- */
/* состав: что нужно по заказу и что внутри компьютера */
const normName = v => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
function matchNeed(need, comps) {
  const res = { miss: [], check: [] };
  if (!need) return res;
  need.parts.forEach(p => {
    const names = [p.name, ...(p.alts || [])].map(normName);
    const have = (comps || []).filter(c => names.includes(normName(c.name))).reduce((a, c) => a + c.qty, 0);
    if (have >= p.qty) return;
    (p.analog ? res.check : res.miss).push(p.name);
  });
  return res;
}
const partLine = p => `<li>${esc(p.name)}${p.qty > 1 ? ` <b>×${p.qty}</b>` : ''}${p.analog ? ' <i>или лучше</i>' : (p.alts || []).length ? ` <i>или ${esc(p.alts.join(', '))}</i>` : ''}</li>`;
function needBlock(o) {
  const n = o.need;
  if (!n || !n.parts.length) return `<div class="wk-need none"><b>Состав не задан</b><small>Маркетплейс прислал только название${o.offer ? ` и артикул ${esc(o.offer)}` : ''}. Руководитель может указать компьютер во вкладке «Артикулы» главного приложения.</small></div>`;
  return `<div class="wk-need"><b>${n.src === 'tpl' ? `Нужно собрать: ${esc(n.name)}` : 'В прошлый раз отправляли'}</b><ul>${n.parts.map(partLine).join('')}</ul></div>`;
}
const compsBlock = comps => ((comps || []).length ? `<ul class="wk-comps">${comps.map(c => `<li>${esc(c.name)}${c.qty > 1 ? ` <b>×${c.qty}</b>` : ''}</li>`).join('')}</ul>` : '');
const matchTag = m => (m.miss.length ? `<span class="wk-match bad">Не хватает: ${esc(m.miss.join(', '))}</span>` : m.check.length ? `<span class="wk-match warn">Проверьте: ${esc(m.check.join(', '))}</span>` : '<span class="wk-match ok">Совпадает с заказом</span>');
const orderHead = o => `<span class="wk-tile-top">${SRC_LOGO[o.src] || ''}${o.shipBy ? `<span class="wk-due">до ${day(o.shipBy)}</span>` : ''}</span>
  <span><b>${esc(o.title || 'Заказ')}</b><small>№ ${esc(o.id)}${o.offer ? ' · артикул ' + esc(o.offer) : ''}${o.total ? ' · ' + rub(o.total) : ''}${o.count > 1 ? ` · нужно ${o.count} шт.` : ''}</small></span>`;
const orderTile = (o, act = 's-order', build) => `<button class="wk-tile wk-order" data-act="${act}" data-src="${o.src}" data-id="${esc(o.id)}">${orderHead(o)}${needBlock(o)}${build && o.need ? matchTag(matchNeed(o.need, build.comps)) : ''}</button>`;
function shipView() {
  const s = ui.s;
  if (s.step === 'pick') return shipPick();
  if (s.step === 'plat') return shipPlat();
  if (s.step === 'orders') return shipOrders();
  if (s.step === 'price') return shipPrice();
  if (s.step === 'check') return shipCheck();
  const has = state.ship.length || state.orders.length || state.free.length || state.shipped.length;
  return `<div class="wk-scroll">${has ? '' : empty('Нечего отправлять: нет готовых компьютеров и новых заказов')}
    ${state.ship.length ? `<div class="wk-section">Ждут отгрузки</div><div class="wk-grid wk-grid-wide">${state.ship.map(b => `<div class="wk-tile wk-order" role="button" tabindex="0" data-act="ship" data-id="${b.id}">
      <span class="wk-tile-top">${SRC_LOGO[b.src || srcOfPlatform(b.platform)] || icon('tower')}${b.shipBy ? `<span class="wk-due">до ${day(b.shipBy)}</span>` : ''}</span>
      <span><b>${esc(b.name)}</b><small>${esc([b.platform, b.order ? '№ ' + b.order : '', b.sale ? rub(b.sale) : 'цена не указана'].filter(Boolean).join(' · '))}</small></span>
      ${compsBlock(b.comps)}${b.need ? matchTag(matchNeed(b.need, b.comps)) : ''}
      ${b.unsell ? `<button type="button" class="wk-link-btn wk-undo" data-act="s-unsell" data-id="${b.id}">${icon('x')} Отменить продажу</button>` : ''}</div>`).join('')}</div>` : ''}
    ${state.shipped.length ? `<div class="wk-section">Отгружено сегодня — нажмите, чтобы отменить</div><div class="wk-grid">${state.shipped.map(b => `<button class="wk-tile" data-act="s-ship-undo" data-id="${b.id}"><span class="wk-tile-top">${icon('check')}</span><span><b>${esc(b.name)}</b><small>${esc([b.platform, 'отменить отгрузку'].filter(Boolean).join(' · '))}</small></span></button>`).join('')}</div>` : ''}
    ${state.orders.length ? `<div class="wk-section">Новые заказы маркетплейсов — выберите компьютер под заказ</div><div class="wk-grid wk-grid-wide">${state.orders.map(o => orderTile(o)).join('')}</div>` : ''}
    ${state.free.length ? `<div class="wk-section">Готовые компьютеры</div><div class="wk-grid wk-grid-wide">${state.free.map(b => `<button class="wk-tile wk-order" data-act="s-build" data-id="${b.id}">
      <span class="wk-tile-top">${icon('tower')}</span><span><b>${esc(b.name)}</b><small>${plural(b.parts, PARTS)} · выбрать площадку</small></span>${compsBlock(b.comps)}</button>`).join('')}</div>` : ''}
  </div>`;
}
/* чек-лист перед отгрузкой: пункты и фото готового компьютера */
const photoCache = {};
const needCheck = b => !!(state.checklist && b && b.check && !b.check.done);
function openCheck(b) {
  ui.s = Object.assign(newShip(), { step: 'check', build: b, ok: [...b.check.ok] });
  render();
  loadCheckPhotos();
}
const checkLeft = () => {
  const s = ui.s, cfg = state.checklist;
  const left = cfg.items.filter(t => !s.ok.includes(t));
  if (cfg.photo && !s.build.check.photos.length) left.push('фото готового ПК');
  return left;
};
function shipCheck() {
  const s = ui.s, b = s.build, cfg = state.checklist, left = checkLeft(), photos = b.check.photos;
  return `<div class="wk-build"><div class="wk-recv-main"><div class="wk-scroll">
      <div class="wk-section">Проверьте перед отгрузкой: ${esc(b.name)}</div>
      <div class="wk-grid">${cfg.items.map((t, i) => { const on = s.ok.includes(t); return `<button class="wk-tile tall ${on ? 'sel' : ''}" data-act="chk-item" data-i="${i}" aria-pressed="${on}"><span class="wk-tile-top">${icon('check')}${on ? `<span class="wk-sel-mark">${icon('check')}</span>` : ''}</span><span><b>${esc(t)}</b><small>${on ? 'Отмечено' : 'Нажмите, когда сделано'}${(cfg.pay || {})[t] ? `<br>При отгрузке запишется: ${esc(cfg.pay[t].name)} · ${rub(cfg.pay[t].price)}` : ''}</small></span></button>`; }).join('')}</div>
      <div class="wk-section">Фото готового компьютера${cfg.photo ? '' : ', необязательно'}</div>
      <div class="wk-grid">${photos.map(p => `<div class="wk-tile tall wk-photo" role="button" tabindex="0" data-act="chk-view" data-v="${esc(p.id)}">${photoCache[p.id] ? `<img src="${esc(photoCache[p.id])}" alt="Фото готового ПК">` : `<span class="wk-note-dark">Загрузка…</span>`}<button type="button" class="wk-minus" data-act="chk-photo-del" data-v="${esc(p.id)}" aria-label="Удалить фото">${icon('x')}</button></div>`).join('')}
        ${photos.length < 6 ? `<label class="wk-tile tall wk-photo-add ${ui.busy ? 'off' : ''}"><span class="wk-tile-top">${icon('camera')}</span><span><b>${ui.busy ? 'Сохраняю…' : 'Сделать фото'}</b><small>Откроется камера iPad</small></span><input type="file" id="wkPhoto" accept="image/*" capture="environment" hidden ${ui.busy ? 'disabled' : ''}></label>` : ''}</div>
    </div></div>
    <aside class="wk-summary">
      <div class="wk-sum-head">Чек-лист</div>
      <div class="wk-sum-list">${left.length ? `<div class="wk-note">Осталось: ${esc(left.join(', '))}</div>` : '<div class="wk-note">Всё готово, можно отгружать.</div>'}</div>
      <button class="wk-link-btn wk-reset" data-act="chk-save" ${ui.busy ? 'disabled' : ''}>Сохранить, отгружу позже</button>
      <button class="wk-solid" data-act="chk-done" ${left.length || ui.busy ? 'disabled' : ''}>${icon('send')} Отгружено</button>
    </aside></div>`;
}
async function loadCheckPhotos() {
  const b = ui.s.build;
  if (!b || !b.check) return;
  for (const p of b.check.photos) {
    if (photoCache[p.id]) continue;
    try {
      const r = await api('w-photo-get', { photo: p.id });
      if (r.ok) { photoCache[p.id] = r.data; if (ui.s.step === 'check') render(); }
    } catch (e) {}
  }
}
const shrinkImage = file => new Promise((resolve, reject) => {
  const fr = new FileReader();
  fr.onerror = () => reject(new Error('не удалось прочитать файл'));
  fr.onload = () => {
    const img = new Image();
    img.onerror = () => reject(new Error('это не фото'));
    img.onload = () => {
      const k = Math.min(1, 1280 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      let q = .72, out = c.toDataURL('image/jpeg', q);
      while (out.length > 300000 && q > .3) { q -= .1; out = c.toDataURL('image/jpeg', q); }
      resolve(out);
    };
    img.src = fr.result;
  };
  fr.readAsDataURL(file);
});
async function addPhoto(file) {
  const b = ui.s.build;
  if (!b) return;
  let dataUrl;
  try { dataUrl = await shrinkImage(file); } catch (e) { return toast('Не удалось обработать фото: ' + e.message); }
  const before = b.check.photos.map(p => p.id), keepOk = ui.s.ok;
  const ok = await act('w-photo', { id: b.id, data: dataUrl });
  if (!ok) return;
  ui.s.ok = keepOk;
  const added = ui.s.build.check.photos.find(p => !before.includes(p.id));
  if (added) photoCache[added.id] = dataUrl;
  render();
  loadCheckPhotos();
}
/* после чек-листа: нет цены — спрашиваем её, иначе отгружаем */
const shipToast = id => toast(state.works && state.works.today.some(e => e.auto && e.ship === id) ? 'Отгружено и записано в «Мои записи»' : 'Отмечено: передано в доставку');
async function finishShip(b) {
  if (!b.sale) { ui.s = Object.assign(newShip(), { step: 'price', build: b, plat: '' }); return render(); }
  ui.s = newShip();
  return act('w-ship', { id: b.id }, () => shipToast(b.id));
}
function shipPick() {
  const o = ui.s.order;
  // сначала компьютеры, которые совпадают с заказом
  const rank = b => { const m = matchNeed(o.need, b.comps); return m.miss.length ? 2 : m.check.length ? 1 : 0; };
  const list = state.free.slice().sort((a, b) => rank(a) - rank(b));
  return `<div class="wk-scroll"><div class="wk-order-card">${orderHead(o)}${needBlock(o)}</div>
    <div class="wk-section">Какой компьютер отправляем по этому заказу?</div>
    <div class="wk-grid wk-grid-wide">${list.map(b => `<button class="wk-tile wk-order" data-act="s-link" data-id="${b.id}"><span class="wk-tile-top">${icon('tower')}</span><span><b>${esc(b.name)}</b><small>${plural(b.parts, PARTS)}</small></span>${compsBlock(b.comps)}${o.need ? matchTag(matchNeed(o.need, b.comps)) : ''}</button>`).join('')}</div>
    ${state.free.length ? '' : empty('Готовых компьютеров нет — сначала соберите в разделе «Сборка»')}</div>`;
}
function shipPlat() {
  return `<div class="wk-scroll"><div class="wk-section">Где продан «${esc(ui.s.build.name)}»?</div><div class="wk-grid">${state.platforms.map(p => { const src = srcOfPlatform(p), n = state.orders.filter(o => o.src === src).length; return `<button class="wk-tile tall" data-act="s-plat" data-v="${esc(p)}">
    <span class="wk-tile-top">${SRC_LOGO[src] || icon('send')}${n ? `<span class="wk-num">${n}</span>` : ''}</span><span><b>${esc(p)}</b><small>${n ? plural(n, ['новый заказ', 'новых заказа', 'новых заказов']) : 'указать цену продажи'}</small></span></button>`; }).join('')}</div></div>`;
}
function shipOrders() {
  const s = ui.s, src = srcOfPlatform(s.plat);
  return `<div class="wk-scroll"><div class="wk-section">Заказы ${esc(s.plat)}: какой отправляем с «${esc(s.build.name)}»?</div><div class="wk-grid wk-grid-wide">
    ${state.orders.filter(o => o.src === src).map(o => orderTile(o, 's-link-order', s.build)).join('')}
    <button class="wk-tile tall dash" data-act="s-noorder"><span class="wk-tile-top">${icon('edit')}</span><span><b>Без заказа</b><small>Указать цену продажи вручную</small></span></button>
  </div></div>`;
}
function shipPrice() {
  const s = ui.s, n = +s.pad || 0, sell = s.step === 'price' && !!s.plat;
  return `<div class="wk-entry">
    <div class="wk-entry-info"><h2>${esc(s.build.name)}</h2>${s.plat ? `<div class="wk-note">${esc(s.plat)}</div>` : ''}<div class="wk-value">${s.pad ? NF.format(n) : 0}<span>₽</span></div>
      <div class="wk-note">Цена продажи. Всё остальное заполнит руководитель в главном приложении.</div></div>
    <div class="wk-entry-side">${padHtml()}
      <button class="wk-solid" data-act="s-sold" data-v="1" ${n > 0 && !ui.busy ? '' : 'disabled'}>${icon('send')} Отгружено</button>
      ${sell ? `<button class="wk-solid ghost" data-act="s-sold" data-v="0" ${n > 0 && !ui.busy ? '' : 'disabled'}>Продан, отгрузка позже</button>` : ''}
    </div></div>`;
}

/* ---------- работы: сдельная оплата по прайс-листу ---------- */
const minutesText = n => { const h = Math.floor(n / 60), m = Math.round(n % 60); return [h ? h + ' ч' : '', m || !h ? m + ' мин' : ''].filter(Boolean).join(' '); };
const workPrice = i => (i.unit === 'hour' ? `${rub(i.price)} за час` : i.unit === 'pct' ? `${i.price}% от суммы` : `${rub(i.price)} за штуку`);
const workQtyText = w => (w.unit === 'hour' ? (w.from && w.to ? `с ${String(w.from).slice(11, 16)} до ${String(w.to).slice(11, 16)}, ` : '') + minutesText(w.qty) : w.unit === 'pct' ? `${w.price}% от ${rub(w.qty)}` : `${w.qty} шт.`);
const WORK_STATUS = { pending: 'Ждёт подтверждения', ok: 'Подтверждено', rejected: 'Отклонено' };
const WORK_AMOUNT = { pc: (p, q) => p * q, hour: (p, q) => (p * q) / 60, pct: (p, q) => (q * p) / 100 };
function worksView() {
  const w = state.works;
  if (!w) return empty('Обновите приложение');
  if (ui.w.item) return workEntry();
  const groups = [...new Set(w.items.map(i => i.group))];
  const main = w.items.length ? `<div class="wk-scroll">${groups.map(g => `<div class="wk-section">${esc(g)}</div><div class="wk-grid">${w.items.filter(i => i.group === g).map(i => `<button class="wk-tile tall" data-act="w-item" data-id="${i.id}"><span class="wk-tile-top">${icon('wrench')}</span><span><b>${esc(i.name)}</b><small>${esc(workPrice(i))}${i.auto ? '<br>Записывается само при сборке' : ''}${i.autoShip ? '<br>Записывается само при отгрузке' : ''}</small></span></button>`).join('')}</div>`).join('')}</div>`
    : empty('Руководитель ещё не назначил вам прайс-лист работ');
  return `<div class="wk-build"><div class="wk-recv-main">${main}</div>
    <aside class="wk-summary wk-sum-open" data-act="hist-open" role="button" tabindex="0" aria-label="Открыть всю историю записей">
      <div class="wk-sum-head wk-sum-link"><span>Мои записи</span>${icon('back')}</div>
      <div class="wk-sum-list">${w.today.map(e => `<div class="wk-bk-row"><span class="wk-bk-name">${esc(e.name)}<small class="wk-work-sub">${esc(workQtyText(e))}${e.note ? ' · ' + esc(e.note) : ''}${e.day && !e.own && e.day !== localNow().slice(0, 10) ? ' · ' + day(e.day) : ''}</small><em class="wk-work-tag ${e.status}">${WORK_STATUS[e.status] || ''}${e.auto ? ' · авто' : ''}</em></span><b class="wk-bk-qty ${e.status === 'rejected' ? 'off' : ''}">${rub(e.amount)}</b>${e.own ? `<button class="wk-bk-btn" data-act="w-del" data-id="${e.id}" aria-label="Убрать запись">${icon('x')}</button>` : ''}</div>`).join('') || '<div class="wk-note">Нажмите на работу, когда её сделаете: она появится здесь.</div>'}</div>
      <div class="wk-work-total"><span>Ждёт подтверждения</span><b>${rub(w.pendingSum || 0)}</b></div>
      <div class="wk-work-total month"><span>Подтверждено за месяц</span><b>${rub(w.monthSum)}</b></div>
    </aside></div>`;
}
function workEntry() {
  const i = ui.w.item;
  if (i.unit === 'hour') return ui.w.manual ? workManual() : `<div class="wk-entry">
    <div class="wk-entry-info"><h2>${esc(i.name)}</h2><div class="wk-note">${esc(workPrice(i))}</div>
      <div class="wk-note">Запустите секундомер, когда начинаете работу. Если забыли — укажите время вручную. В зарплату войдёт после подтверждения руководителем.</div></div>
    <div class="wk-entry-side"><button class="wk-start" data-act="w-start">${icon('play')}<b>Начать работу</b><small>Секундомер на весь экран</small></button>
      <button class="wk-solid ghost" data-act="w-manual">${icon('clock')} Указать время вручную</button></div>
  </div>`;
  const raw = +ui.w.pad || 0, qty = i.unit === 'pc' ? raw || 1 : raw, sum = qty ? WORK_AMOUNT[i.unit](i.price, qty) : 0;
  const shown = i.unit === 'pct' ? `${NF.format(raw)}<span>₽</span>` : `${qty}<span>шт.</span>`;
  const hint = i.unit === 'pct' ? 'Укажите цену продажи.' : '';
  return `<div class="wk-entry">
    <div class="wk-entry-info"><h2>${esc(i.name)}</h2><div class="wk-note">${esc(workPrice(i))}</div><div class="wk-value">${shown}</div>
      ${hint ? `<div class="wk-note">${esc(hint)}</div>` : ''}
      <div class="wk-note">В зарплату войдёт после подтверждения руководителем.</div>
      <div class="wk-work-sum">Сумма: <b>${rub(Math.round(sum * 100) / 100)}</b></div>
      <div class="field"><label for="wkWorkNote">Комментарий, необязательно</label><input id="wkWorkNote" value="${esc(ui.w.note)}" maxlength="120" autocomplete="off" placeholder="Например, Сборка #12"></div></div>
    <div class="wk-entry-side">${padHtml()}<button class="wk-solid" data-act="w-save" ${qty > 0 && !ui.busy ? '' : 'disabled'}>${icon('check')} Записать</button></div>
  </div>`;
}
/* забыл включить секундомер: дата и время с … до … */
function workManual() {
  const w = ui.w, today = localNow().slice(0, 10);
  return `<div class="wk-entry">
    <div class="wk-entry-info"><h2>${esc(w.item.name)}</h2><div class="wk-note">${esc(workPrice(w.item))}</div>
      <div class="field"><label for="wkDate">Дата</label><input id="wkDate" type="date" value="${esc(w.date || today)}" max="${today}"></div>
      <div class="wk-time-row"><div class="field"><label for="wkFrom">Начало</label><input id="wkFrom" type="time" value="${esc(w.from || '')}"></div><div class="field"><label for="wkTo">Окончание</label><input id="wkTo" type="time" value="${esc(w.to || '')}"></div></div>
      <div class="field"><label for="wkWorkNote">Комментарий, необязательно</label><input id="wkWorkNote" value="${esc(w.note)}" maxlength="120" autocomplete="off" placeholder="Например, забыл включить секундомер"></div></div>
    <div class="wk-entry-side wk-time-side"><div class="wk-value" id="wkDur">—</div><div class="wk-work-sum">Сумма: <b id="wkDurSum">0 ₽</b></div><div class="wk-note" id="wkDurHint"></div>
      <button class="wk-solid" id="wkTimeSave" data-act="w-save-time" disabled>${icon('check')} Записать</button></div>
  </div>`;
}
function manualSpan() {
  const w = ui.w, date = w.date || localNow().slice(0, 10);
  if (!w.from || !w.to) return { hint: 'Укажите начало и окончание' };
  const from = `${date}T${w.from}`, to = `${date}T${w.to}`, mins = (new Date(to + ':00Z') - new Date(from + ':00Z')) / 60000;
  if (!(mins > 0)) return { hint: 'Окончание должно быть позже начала' };
  if (to > localNow()) return { hint: 'Время окончания ещё не наступило' };
  return { from, to, mins };
}
function updateManual() {
  if (!$('wkDur')) return;
  const sp = manualSpan();
  $('wkDur').textContent = sp.mins ? minutesText(sp.mins) : '—';
  $('wkDurSum').textContent = rub(sp.mins ? Math.round(WORK_AMOUNT.hour(ui.w.item.price, sp.mins) * 100) / 100 : 0);
  $('wkDurHint').textContent = sp.hint || '';
  $('wkTimeSave').disabled = !sp.mins;
}

/* ---------- секундомер работы: на весь экран, пока идёт — другие разделы недоступны.
   Время начала хранится на устройстве, поэтому перезапуск или сон iPad его не сбивают ---------- */
let timerEl = null, timerTick = 0, wakeLock = null;
const clockText = ms => { const t = Math.max(0, Math.floor(ms / 1000)); return [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60].map(pad2).join(':'); };
function holdScreen() { try { if (navigator.wakeLock && timerEl && !wakeLock) navigator.wakeLock.request('screen').then(l => { wakeLock = l; l.addEventListener('release', () => { wakeLock = null; }); }).catch(() => {}); } catch (e) {} }
function showTimer() {
  const t = store.timer;
  if (!t || timerEl) return;
  timerEl = document.createElement('div');
  timerEl.className = 'wk-timer'; timerEl.setAttribute('role', 'dialog'); timerEl.setAttribute('aria-modal', 'true'); timerEl.setAttribute('aria-label', 'Секундомер работы');
  timerEl.innerHTML = `<div class="wk-timer-in"><div class="wk-timer-name">${esc(t.name)}</div><div class="wk-timer-sub">Начато в ${esc(localNow(new Date(t.start)).slice(11, 16))} · ${esc(rub(t.price))} за час</div>
    <div class="wk-timer-clock" id="wkClock" role="timer">${clockText(Date.now() - t.start)}</div>
    <div class="wk-timer-sum">Сумма: <b id="wkClockSum">0 ₽</b></div>
    <div class="field wk-timer-note"><label for="wkTimerNote">Комментарий, необязательно</label><input id="wkTimerNote" value="${esc(t.note || '')}" maxlength="120" autocomplete="off"></div>
    <button class="wk-solid wk-timer-stop" data-act="t-stop">${icon('check')} Закончить работу</button>
    <button class="wk-solid ghost wk-timer-cancel" data-act="t-cancel">Отменить без записи</button></div>`;
  document.body.appendChild(timerEl);
  const tick = () => { const ms = Date.now() - t.start; if (!timerEl) return; $('wkClock').textContent = clockText(ms); $('wkClockSum').textContent = rub(Math.round(t.price * ms / 36000) / 100); };
  tick();
  timerTick = setInterval(tick, 1000);
  holdScreen();
}
function hideTimer() {
  clearInterval(timerTick);
  if (timerEl) { timerEl.remove(); timerEl = null; }
  if (wakeLock) { try { wakeLock.release(); } catch (e) {} wakeLock = null; }
}
function clearTimer() { delete store.timer; keep(); hideTimer(); }
/* минута начала и длительность: меньше минуты засчитывается как минута */
function timerSpan(t, now = Date.now()) {
  const mins = Math.max(1, Math.round((now - t.start) / 60000)), start = Math.floor(t.start / 60000) * 60000;
  return { from: localNow(new Date(start)), to: localNow(new Date(start + mins * 60000)), mins };
}

/* ---------- история записей: панель «Мои записи» разворачивается справа налево на весь экран ---------- */
const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const WEEKDAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const hist = { el: null, month: '', day: '', data: null, loading: false, error: '' };
const shiftMonth = (m, d) => { const [y, n] = m.split('-').map(Number), t = new Date(y, n - 1 + d, 1); return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}`; };
function histRect() {
  const from = document.querySelector('.wk-summary');
  const r = from ? from.getBoundingClientRect() : { top: innerHeight / 4, left: innerWidth / 2, right: innerWidth, bottom: innerHeight };
  return { top: r.top + 'px', left: r.left + 'px', right: innerWidth - r.right + 'px', bottom: innerHeight - r.bottom + 'px' };
}
function openHist() {
  if (hist.el) return;
  const today = localNow().slice(0, 10);
  hist.month = today.slice(0, 7); hist.day = today; hist.data = null; hist.error = '';
  const el = document.createElement('div');
  el.className = 'wk-hist'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'История записей');
  Object.assign(el.style, histRect());
  document.body.appendChild(el);
  hist.el = el;
  renderHist();
  void el.offsetWidth; // начальное положение применилось — теперь окно поедет влево
  el.classList.add('open');
  ['top', 'left', 'right', 'bottom'].forEach(k => { el.style[k] = ''; });
  loadHist();
}
function closeHist() {
  const el = hist.el;
  if (!el) return;
  hist.el = null;
  el.classList.remove('open');
  Object.assign(el.style, histRect());
  let gone = false;
  const drop = () => { if (!gone) { gone = true; el.remove(); } };
  el.addEventListener('transitionend', e => { if (e.target === el && e.propertyName === 'left') drop(); });
  setTimeout(drop, 450);
}
async function loadHist() {
  hist.loading = true; hist.error = ''; renderHist();
  const asked = hist.month;
  try {
    const r = await api('w-history', { month: asked });
    if (!r.ok) throw new Error(r.error === 'forbidden' ? 'руководителю нужно обновить код скрипта в Google Таблице' : r.error || 'ошибка');
    if (asked === hist.month) hist.data = r.history;
  } catch (e) { hist.error = e.message; }
  hist.loading = false;
  renderHist(true);
}
const histEntries = () => (hist.data ? hist.data.entries : []);
function histDays() {
  const [y, m] = hist.month.split('-').map(Number), last = new Date(y, m, 0).getDate(), today = localNow().slice(0, 10), out = [];
  for (let d = 1; d <= last; d++) {
    const key = `${hist.month}-${pad2(d)}`, list = histEntries().filter(e => String(e.at).slice(0, 10) === key);
    out.push({ key, d, wd: WEEKDAYS[new Date(y, m - 1, d).getDay()], future: key > today, today: key === today, n: list.length, sum: list.filter(e => e.status !== 'rejected').reduce((a, e) => a + e.amount, 0) });
  }
  return out;
}
function histCard(e) {
  return `<article class="wk-hc ${e.status}">
    <div class="wk-hc-time">${esc(String(e.at).slice(11, 16))}</div>
    <div class="wk-hc-main">
      <div class="wk-hc-top"><b>${esc(e.name)}</b><span class="wk-hc-sum ${e.status === 'rejected' ? 'off' : ''}">${rub(e.amount)}</span></div>
      <div class="wk-hc-sub">${esc([e.group, workQtyText(e), e.unit === 'pc' ? rub(e.price) + ' за штуку' : e.unit === 'hour' ? rub(e.price) + ' за час' : ''].filter(Boolean).join(' · '))}</div>
      <div class="wk-hc-tags"><em class="wk-work-tag ${e.status}">${WORK_STATUS[e.status] || ''}</em>${e.auto ? `<em class="wk-hc-auto">Записано автоматически при ${e.ship ? 'отгрузке' : 'сборке'}</em>` : ''}</div>
      ${e.pc ? `<div class="wk-need wk-hc-pc"><b>Компьютер: ${esc(e.pc.name)}</b>${e.pc.comps.length ? `<ul>${e.pc.comps.map(c => `<li>${esc(c.name)}${c.qty > 1 ? ` <b>×${c.qty}</b>` : ''}</li>`).join('')}</ul>` : ''}</div>` : ''}
      ${e.note && !(e.pc && e.pc.name === e.note) ? `<div class="wk-hc-note">Комментарий: ${esc(e.note)}</div>` : ''}
      ${e.own ? `<button class="wk-link-btn wk-hc-del" data-act="w-del" data-id="${e.id}">${icon('x')} Убрать запись</button>` : ''}
    </div></article>`;
}
function renderHist(scrollDay) {
  const el = hist.el;
  if (!el) return;
  const old = el.querySelector('.wk-hist-days'), stripX = old ? old.scrollLeft : 0, old2 = el.querySelector('.wk-hist-list'), listY = old2 ? old2.scrollTop : 0;
  const [y, m] = hist.month.split('-').map(Number), days = histDays(), cur = days.find(d => d.key === hist.day);
  const list = histEntries().filter(e => String(e.at).slice(0, 10) === hist.day);
  const sumOf = st => list.filter(e => e.status === st).reduce((a, e) => a + e.amount, 0);
  const since = hist.data && hist.data.since, canBack = !since || hist.month > since, canNext = hist.month < localNow().slice(0, 7);
  el.innerHTML = `<div class="wk-hist-in">
    <header class="wk-hist-head">
      <button class="wk-round wk-hist-close" data-act="hist-close" aria-label="Закрыть">${icon('chev')}</button>
      <div class="wk-hist-title"><b>Мои записи</b><small>${cur ? `${cur.d} ${MONTHS[m - 1].toLowerCase().replace(/ь$/, 'я').replace(/й$/, 'я').replace(/т$/, 'та')}, ${cur.wd}` : ''}</small></div>
      <div class="wk-hist-month"><button class="wk-round" data-act="hist-month" data-v="-1" aria-label="Предыдущий месяц" ${canBack ? '' : 'disabled'}>${icon('back')}</button><b>${MONTHS[m - 1]} ${y}</b><button class="wk-round" data-act="hist-month" data-v="1" aria-label="Следующий месяц" ${canNext ? '' : 'disabled'}>${icon('chev')}</button></div>
    </header>
    <div class="wk-hist-days" role="tablist">${days.map(d => `<button class="wk-hd ${d.key === hist.day ? 'on' : ''} ${d.today ? 'today' : ''}" role="tab" aria-selected="${d.key === hist.day}" data-act="hist-day" data-v="${d.key}" ${d.future ? 'disabled' : ''}><small>${d.wd}</small><b>${d.d}</b><i>${d.n ? rub(Math.round(d.sum)) : '—'}</i></button>`).join('')}</div>
    <div class="wk-hist-total"><span>Записей за день: <b>${list.length}</b></span><span>Подтверждено: <b>${rub(sumOf('ok'))}</b></span><span>Ждёт: <b>${rub(sumOf('pending'))}</b></span>${sumOf('rejected') ? `<span>Отклонено: <b>${rub(sumOf('rejected'))}</b></span>` : ''}</div>
    <div class="wk-hist-list">${hist.error ? `<div class="wk-hist-empty">Не удалось загрузить: ${esc(hist.error)}<br><button class="wk-link-btn" data-act="hist-reload">Повторить</button></div>`
      : hist.loading && !hist.data ? '<div class="wk-hist-empty">Загрузка…</div>'
      : list.map(histCard).join('') || '<div class="wk-hist-empty">В этот день записей нет</div>'}</div>
  </div>`;
  const strip = el.querySelector('.wk-hist-days'), list2 = el.querySelector('.wk-hist-list');
  strip.scrollLeft = stripX; list2.scrollTop = listY;
  if (scrollDay) { const on = strip.querySelector('.wk-hd.on'); if (on) strip.scrollLeft = on.offsetLeft - (strip.clientWidth - on.offsetWidth) / 2; }
}

/* ---------- отрисовка ---------- */
function loginView() {
  return `<div class="wk-login">
    <div class="wk-mark">O</div>
    <h1>Вход для сотрудника</h1>
    <p class="wk-sub">Логин и пароль выдаёт руководитель — в главном приложении, в карточке сотрудника.</p>
    ${store.url ? '' : `<div class="field"><label for="wkUrl">Ссылка от руководителя</label><input id="wkUrl" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Вставьте ссылку на приложение"></div>`}
    <div class="field"><label for="wkLogin">Логин</label><input id="wkLogin" value="${esc(store.login || '')}" autocomplete="username" autocapitalize="off" spellcheck="false"></div>
    <div class="field"><label for="wkPass">Пароль</label><input id="wkPass" type="password" autocomplete="current-password"></div>
    <button class="wk-solid" data-act="login" ${ui.busy ? 'disabled' : ''}>${ui.busy ? 'Вход…' : 'Войти'}</button>
    ${typeof wDemo !== 'undefined' ? `<button class="wk-solid ghost wk-demo-btn" data-act="demo" ${ui.busy ? 'disabled' : ''}>Посмотреть пример без входа</button><p class="wk-sub wk-demo-sub">Выдуманный склад и заказы, ничего не сохраняется</p>` : ''}
  </div>`;
}
const SCROLLERS = ['.wk-scroll', '.wk-stack', '.wk-layer.open .wk-layer-body', '.wk-sum-list'];
function render() {
  const root = $('wk');
  // секундомер закрывает всё, но не экран входа: если вход истёк, после входа он продолжится с того же времени
  if (store.token && store.timer) showTimer(); else hideTimer();
  if (!store.token || !state) {
    root.innerHTML = store.token && !state ? `<div class="wk-login"><div class="wk-mark">O</div><p class="wk-sub">${ui.loading ? 'Загрузка…' : 'Нет связи с таблицей.'}</p>${ui.loading ? '' : '<button class="wk-solid" data-act="refresh">Повторить</button><br><button class="wk-solid ghost" data-act="logout">Выйти</button>'}</div>` : loginView();
    lastScreen = '';
    return;
  }
  const list = sections();
  if (ui.view !== 'settings' && !list.includes(ui.view)) ui.view = list.length === 1 ? list[0] : 'home';
  const key = [ui.view, ui.r.step, ui.r.cat, ui.r.path.length, ui.s.step, ui.bcat, ui.w.item ? ui.w.item.id : ''].join('|');
  const same = key === lastScreen, kept = same ? SCROLLERS.map(sel => { const e = document.querySelector(sel); return e ? e.scrollTop : 0; }) : null;
  const focus = document.activeElement && document.activeElement.id, pos = focus === 'wkQ' ? document.activeElement.selectionStart : null;
  const body = ui.view === 'settings' ? settingsView() : ui.view === 'works' && list.includes('works') ? worksView() : !list.length ? empty('Руководитель пока не открыл вам ни одного раздела') : ui.view === 'receive' ? receiveView() : ui.view === 'build' ? buildView() : ui.view === 'ship' ? shipView() : homeView();
  root.innerHTML = headerHtml() + `<section class="wk-body ${same ? '' : 'wk-enter'}">${body}</section>`;
  if (kept) SCROLLERS.forEach((sel, i) => { const e = document.querySelector(sel); if (e) e.scrollTop = kept[i]; });
  lastScreen = key;
  if (focus && $(focus)) { $(focus).focus(); if (pos != null) try { $(focus).setSelectionRange(pos, pos); } catch (e) {} }
  updateManual();
}

/* ---------- действия ---------- */
async function doLogin() {
  if ($('wkUrl')) {
    const raw = $('wkUrl').value.trim(), u = urlFrom(raw) || raw;
    if (!GAS_URL.test(u)) return toast('Ссылка не подходит — попросите у руководителя ссылку на приложение');
    store.url = u;
  }
  const login = $('wkLogin').value.trim().toLowerCase(), password = $('wkPass').value;
  if (!login || !password) return toast('Введите логин и пароль');
  store.login = login; keep(); // при ошибке логин останется в поле
  ui.busy = true; render();
  try {
    const r = await api('w-login', { login, password });
    if (!r.ok) throw new Error(r.error === 'locked' ? `слишком много попыток — подождите ${r.wait} мин.` : r.error === 'login' ? 'неверный логин или пароль' : r.error || 'ошибка');
    store.token = r.token; store.login = login; keep();
    ui.view = 'home';
    setState(r.state);
  } catch (e) { toast('Не удалось войти: ' + e.message); }
  finally { ui.busy = false; render(); }
}
async function act(action, body, done) {
  if (ui.busy) return false;
  ui.busy = true; seq++; render();
  let ok = false;
  try {
    const r = await api(action, body);
    if (!r.ok) throw new Error(r.error === 'forbidden' ? 'этот раздел вам закрыт или не обновлён код таблицы' : r.error || 'ошибка');
    setState(r.state);
    ok = true;
    if (done) done();
  } catch (e) { toast('Не получилось: ' + e.message); }
  finally { ui.busy = false; render(); }
  return ok;
}
function goBack() {
  if (ui.view === 'receive') {
    const r = ui.r;
    if (r.step === 'qty') { r.step = r.back; r.editIdx = null; r.fix = null; r.fresh = false; r.pad = ''; }
    else if (r.step === 'manual') r.step = catKind(r.cat) ? 'tree' : 'other';
    else if (r.step === 'simple' || r.step === 'other') r.step = r.step === 'simple' ? 'tree' : 'cat';
    else if (r.step === 'tree') {
      if (r.q) r.q = '';
      else if (r.path.length) {
        while (r.path.length && r.path[r.path.length - 1].auto) r.path.pop(); // уровни с единственным вариантом пользователь не выбирал
        r.path.pop();
        if (!r.path.length && treeOptions(catKind(r.cat), []).options.length < 2) r.step = 'cat';
      }
      else r.step = 'cat';
    } else if (r.step === 'cat') { r.step = 'root'; r.cat = ''; }
    else ui.view = 'home';
  } else if (ui.view === 'ship') {
    const s = ui.s;
    if (s.step === 'price') {
      if (!s.plat) ui.s = newShip();
      else if (state.orders.some(o => o.src === srcOfPlatform(s.plat))) s.step = 'orders';
      else s.step = 'plat';
    } else if (s.step === 'orders') s.step = 'plat';
    else if (s.step === 'plat' || s.step === 'pick') ui.s = newShip();
    else ui.view = 'home';
  } else if (ui.view === 'build' && ui.bcat) ui.bcat = '';
  else if (ui.view === 'works' && ui.w.manual) ui.w.manual = false;
  else if (ui.view === 'works' && ui.w.item) { ui.w.item = null; ui.w.pad = ''; ui.w.note = ''; }
  else ui.view = 'home';
  render();
}
function chooseItem(item, back) {
  const r = ui.r;
  r.item = item; r.back = back; r.pad = ''; r.step = 'qty';
  render();
}
async function linkOrder(src, orderId, buildId) {
  // компьютер не совпадает с заказом — переспрашиваем, но решение за сотрудником
  const order = state.orders.find(o => o.src === src && o.id === String(orderId)), pc = state.free.find(b => b.id === buildId);
  const m = order && pc ? matchNeed(order.need, pc.comps) : { miss: [] };
  if (m.miss.length && !(await confirmBox(`В компьютере «${pc.name}» не хватает того, что нужно по заказу: ${m.miss.join(', ')}. Всё равно отправить его?`, 'Всё равно отправить'))) return;
  const ok = await act('w-link', { src, order: orderId, id: buildId });
  if (!ok) return;
  ui.s = newShip(); render();
  const b = state.ship.find(v => v.id === buildId);
  toast('Заказ привязан к компьютеру');
  if (b && await confirmBox(`Компьютер «${b.name}» уже передан в доставку?`, 'Да, отгружено', 'Позже')) {
    if (needCheck(b)) return openCheck(b);
    await act('w-ship', { id: buildId }, () => shipToast(buildId));
  }
}
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const a = el.dataset.act, id = +el.dataset.id || 0, r = ui.r, s = ui.s;
  if (a === 'login') return doLogin();
  if (a === 'demo') { // пример: вход без логина, ответы — из worker-demo.js
    store.demo = true; store.token = 'demo'; keep(); wDemo.reset(); ui.view = 'home';
    const r = await api('w-state'); setState(r.state); render(); return toast('Это пример — можно нажимать что угодно');
  }
  if (a === 'refresh') return refresh();
  if (a === 'back') return goBack();
  if (a === 'go') { ui.view = el.dataset.v; ui.r = newReceive(); ui.s = newShip(); ui.bcat = ''; ui.w = { item: null, pad: '', note: '' }; return render(); }
  if (a === 'logout') {
    if (!(await confirmBox(store.demo ? 'Выйти из примера?' : 'Выйти из приложения?', 'Выйти'))) return;
    try { await api('w-logout'); } catch (err) {}
    if (store.demo) { store.demo = false; clearTimer(); }
    closeHist(); store.token = ''; store.basket = []; ui.basket = []; keep(); state = null; ui.pick = {}; ui.view = 'home'; ui.open = ''; ui.bcat = ''; ui.r = newReceive(); ui.s = newShip(); return render();
  }
  if (a === 'set-theme') { store.theme = el.dataset.v === 'auto' ? '' : el.dataset.v; keep(); applyTheme(); return render(); }
  if (a === 'set-build') { store.buildView = el.dataset.v === 'stack' ? 'stack' : ''; ui.open = ''; ui.bcat = ''; keep(); return render(); }
  if (a === 'set-shape') { store.shape = el.dataset.v === 'square' ? 'square' : ''; keep(); applyTheme(); return render(); }
  if (a === 'set-accent') { store.accent = el.dataset.v; keep(); applyTheme(); return render(); }
  if (a === 'pad') {
    if (ui.view === 'receive' && r.fresh && /\d/.test(el.dataset.v)) { r.pad = ''; r.fresh = false; } // первая цифра заменяет подставленное число
    if (ui.view === 'works') ui.w.pad = padPress(ui.w.pad, el.dataset.v, ui.w.item.unit === 'pct' ? 9 : 3);
    else if (ui.view === 'receive') r.pad = padPress(r.pad, el.dataset.v, 4);
    else s.pad = padPress(s.pad, el.dataset.v, 9);
    return render();
  }
  // история записей
  if (a === 'hist-open') return openHist();
  if (a === 'hist-close') return closeHist();
  if (a === 'hist-reload') return loadHist();
  if (a === 'hist-day') { hist.day = el.dataset.v; const l = hist.el && hist.el.querySelector('.wk-hist-list'); if (l) l.scrollTop = 0; return renderHist(); }
  if (a === 'hist-month') {
    hist.month = shiftMonth(hist.month, +el.dataset.v);
    const today = localNow().slice(0, 10), [y, m] = hist.month.split('-').map(Number);
    hist.day = hist.month === today.slice(0, 7) ? today : `${hist.month}-${pad2(new Date(y, m, 0).getDate())}`;
    hist.data = null;
    return loadHist();
  }
  // работы
  if (a === 'w-item') { const it = state.works.items.find(v => v.id === id); if (it) { ui.w = { item: it, pad: '', note: '' }; render(); } return; }
  if (a === 'w-save') {
    const it = ui.w.item, qty = it.unit === 'pc' ? +ui.w.pad || 1 : +ui.w.pad || 0;
    if (!qty) return toast('Укажите сумму');
    return act('w-work', { item: it.id, qty, note: ui.w.note }, () => { toast('Записано, ждёт подтверждения'); ui.w = { item: null, pad: '', note: '' }; });
  }
  if (a === 'w-start') {
    const it = ui.w.item;
    store.timer = { item: it.id, name: it.name, price: it.price, start: Date.now(), note: ui.w.note };
    keep();
    ui.w = { item: null, pad: '', note: '' };
    render();
    return showTimer();
  }
  if (a === 'w-manual') { ui.w.manual = true; ui.w.date = localNow().slice(0, 10); ui.w.from = ''; ui.w.to = ''; render(); return updateManual(); }
  if (a === 'w-save-time') {
    const sp = manualSpan();
    if (!sp.mins) return toast(sp.hint);
    return act('w-work', { item: ui.w.item.id, from: sp.from, to: sp.to, note: ui.w.note }, () => { toast('Записано, ждёт подтверждения'); ui.w = { item: null, pad: '', note: '' }; });
  }
  if (a === 't-stop') {
    const t = store.timer;
    if (!t) return hideTimer();
    const sp = timerSpan(t);
    if (!(await confirmBox(`Закончить работу «${t.name}»? Время: ${minutesText(sp.mins)}, сумма: ${rub(Math.round(t.price * sp.mins / 60 * 100) / 100)}.`, 'Закончить', 'Продолжить'))) return;
    return act('w-work', { item: t.item, from: sp.from, to: sp.to, note: t.note || '' }, () => { clearTimer(); toast('Записано, ждёт подтверждения'); });
  }
  if (a === 't-cancel') {
    if (!(await confirmBox('Отменить секундомер? Время не запишется.', 'Отменить без записи', 'Продолжить работу'))) return;
    clearTimer();
    return render();
  }
  if (a === 'w-del') {
    const e0 = state.works.today.find(v => v.id === id) || histEntries().find(v => v.id === id);
    if (!e0 || !(await confirmBox(`Убрать запись «${e0.name}» на ${rub(e0.amount)}?`, 'Убрать'))) return;
    const removed = await act('w-work-del', { id }, () => toast('Запись убрана'));
    if (removed && hist.el) loadHist();
    return;
  }
  // приёмка
  if (a === 'r-wait') {
    const x = state.waiting.find(v => v.id === id);
    if (!x) return;
    const i = ui.basket.findIndex(b => b.kind === 'wait' && b.id === id);
    if (i >= 0) ui.basket.splice(i, 1); else ui.basket.push({ kind: 'wait', id, name: x.name, qty: x.qty });
    saveBasket();
    return render();
  }
  if (a === 'r-wait-all') {
    const all = state.waiting.every(x => ui.basket.some(b => b.kind === 'wait' && b.id === x.id));
    ui.basket = ui.basket.filter(b => b.kind !== 'wait');
    if (!all) state.waiting.forEach(x => ui.basket.push({ kind: 'wait', id: x.id, name: x.name, qty: x.qty }));
    saveBasket();
    return render();
  }
  if (a === 'bk-inc' || a === 'bk-dec') {
    const b = ui.basket[+el.dataset.i];
    if (!b) return;
    if (a === 'bk-inc') b.qty = Math.min(9999, b.qty + 1);
    else if (b.kind !== 'wait' && b.qty > 1) b.qty--;
    else ui.basket.splice(+el.dataset.i, 1);
    saveBasket();
    return render();
  }
  if (a === 'r-accept') {
    const list = ui.basket, total = list.reduce((t, b) => t + b.qty, 0);
    if (!list.length || !(await confirmBox(`Принять на склад ${plural(list.length, ['позицию', 'позиции', 'позиций'])}, всего ${plural(total, PCS)}?`, 'Принять'))) return;
    const items = list.map(b => (b.kind === 'wait' ? { id: b.id } : b.kind === 'more' ? { from: b.from, qty: b.qty } : { name: b.name, cat: b.cat, spec: b.spec || null, qty: b.qty }));
    return act('w-accept', { items }, () => {
      ui.basket = []; saveBasket();
      r.step = 'root'; r.cat = ''; r.item = null; r.pad = ''; r.path = []; r.q = '';
      toast(`Принято на склад: ${plural(total, PCS)}`);
    });
  }
  if (a === 'r-cat') { r.cat = el.dataset.v; r.step = 'cat'; return render(); }
  if (a === 'r-new') {
    const kind = catKind(r.cat);
    r.path = []; r.q = ''; r.manual = ''; r.saveFav = false; r.sim = null;
    if (!kind) { r.step = 'other'; return render(); }
    treeSkip(kind, r.path);
    r.step = 'tree';
    return render();
  }
  if (a === 'r-more') { const x = state.stock.find(v => v.id === id); return x && chooseItem({ name: x.name, from: id }, 'cat'); }
  if (a === 'r-opt') {
    const kind = catKind(r.cat), o = treeOptions(kind, r.path).options[+el.dataset.i];
    r.path.push({ key: o.key, value: o.value, label: o.label });
    treeSkip(kind, r.path);
    return render();
  }
  if (a === 'r-fav') { const kind = catKind(r.cat); r.path.push({ key: el.dataset.level, value: el.dataset.v, label: el.dataset.label }); treeSkip(kind, r.path); return render(); }
  if (a === 'r-leaf') { const made = TREES[catKind(r.cat)].make(r.leaves[+el.dataset.i]); return chooseItem({ name: made.name, spec: made.spec }, 'tree'); }
  if (a === 'r-mine') { const p = favModelsOf(r.cat)[+el.dataset.i]; return p && chooseItem({ name: p.name, spec: p.spec }, r.step); }
  if (a === 'r-manual') { r.step = 'manual'; r.manual = r.q || ''; r.saveFav = false; return render(); }
  if (a === 'r-simple') { r.step = 'simple'; return render(); }
  if (a === 'sim') {
    const f = SIMPLE[catKind(r.cat)].fields(r.sim).find(v => v[0] === el.dataset.k);
    if (f) { r.sim[f[0]] = opts(f[2])[+el.dataset.i][0]; render(); }
    return;
  }
  if (a === 'sim-next') { const made = SIMPLE[catKind(r.cat)].make(r.sim); return made && chooseItem({ name: made.name, spec: made.spec }, 'simple'); }
  if (a === 'manual-fav') { r.saveFav = !r.saveFav; return render(); }
  // избранное
  if (a === 'fav-level') return toggleLevel({ kind: catKind(r.cat), level: el.dataset.level, value: el.dataset.v, label: el.dataset.label });
  if (a === 'fav-leaf') { const kind = catKind(r.cat), made = TREES[kind].make(r.leaves[+el.dataset.i]); return toggleMine({ type: kind, name: made.name, spec: made.spec, cat: '' }); }
  if (a === 'fav-mine') { const p = favModelsOf(r.cat)[+el.dataset.i]; return p && toggleMine(p); }
  if (a === 'fav-sim') { const kind = catKind(r.cat), made = SIMPLE[kind].make(r.sim); return made && toggleMine({ type: kind, name: made.name, spec: made.spec, cat: '' }); }
  if (a === 'manual-next') {
    const name = ($('wkManual').value || '').trim();
    if (!name) return toast('Введите название товара');
    const part = { type: 'other', cat: r.cat, name, spec: null };
    if (r.saveFav && !isMine(part)) toggleMine(part);
    return chooseItem({ name, spec: null }, 'manual');
  }
  if (a === 'r-save') {
    const qty = +r.pad || 0, it = r.item;
    if (r.editIdx != null) {
      if (ui.basket[r.editIdx]) ui.basket[r.editIdx].qty = qty;
      saveBasket();
      r.step = r.back; r.item = null; r.pad = ''; r.editIdx = null;
      return render();
    }
    const same = ui.basket.find(b => (it.from ? b.kind === 'more' && b.from === it.from : b.kind === 'new' && b.cat === r.cat && b.name === it.name));
    if (same) same.qty = Math.min(9999, same.qty + qty);
    else ui.basket.push(it.from ? { kind: 'more', from: it.from, name: it.name, qty } : { kind: 'new', name: it.name, cat: r.cat, spec: it.spec || null, qty });
    saveBasket();
    r.step = 'cat'; r.item = null; r.pad = ''; r.path = []; r.q = '';
    toast('Добавлено в поступление');
    return render();
  }
  if (a === 'bk-edit') {
    const b = ui.basket[+el.dataset.i];
    if (!b) return;
    r.editIdx = +el.dataset.i; r.item = { name: b.name }; r.back = r.step; r.pad = String(b.qty); r.fresh = true; r.step = 'qty';
    return render();
  }
  if (a === 'bk-clear') {
    if (!(await confirmBox(`Убрать из поступления все позиции: ${ui.basket.length}?`, 'Очистить'))) return;
    ui.basket = []; saveBasket();
    return render();
  }
  if (a === 'r-fix') {
    const x = state.recv.find(v => v.id === id);
    if (!x || x.locked) return;
    if (x.kind === 'wait') {
      if (!(await confirmBox(`Отменить приёмку «${x.name}»? Позиция вернётся в «Ждём поступления».`, 'Отменить приёмку', 'Оставить'))) return;
      return act('w-recv-undo', { id }, () => toast('Приёмка отменена'));
    }
    r.fix = x; r.pad = String(x.qty); r.fresh = true; r.back = 'root'; r.step = 'qty';
    return render();
  }
  if (a === 'r-fix-save') {
    const qty = +r.pad || 0, fix = r.fix;
    if (fix.used && qty < fix.used) return toast(`Уже использовано в сборках: ${fix.used} шт.`);
    return act('w-recv-fix', { id: fix.id, qty }, () => { toast('Количество исправлено'); ui.r = newReceive(); });
  }
  if (a === 'r-fix-undo') {
    const fix = r.fix;
    if (!(await confirmBox(`Отменить приёмку «${fix.name}»? Позиция исчезнет со склада.`, 'Отменить приёмку', 'Оставить'))) return;
    return act('w-recv-undo', { id: fix.id }, () => { toast('Приёмка отменена'); ui.r = newReceive(); });
  }
  // сборка
  if (a === 'b-order') {
    const o = state.orders.find(v => v.src === el.dataset.src && v.id === el.dataset.id);
    if (!o) return;
    if (Object.keys(ui.pick).some(k => ui.pick[k] > 0) && !(await confirmBox('Заменить уже выбранные детали составом этого заказа?', 'Заменить'))) return;
    return pickForOrder(o);
  }
  if (a === 'b-cat') { ui.bcat = el.dataset.v; return render(); }
  if (a === 'b-reset') {
    if (!(await confirmBox('Убрать все выбранные детали и начать сборку заново?', 'Сбросить'))) return;
    ui.pick = {}; ui.name = ''; ui.bcat = ''; ui.open = '';
    toast('Выбор сброшен');
    return render();
  }
  if (a === 'b-undo') {
    const b = state.mine.find(v => v.id === id);
    if (!b || !(await confirmBox(`Отменить сборку «${b.name}»? Детали вернутся на склад, а автоматические записи о работе исчезнут.`, 'Отменить сборку', 'Оставить'))) return;
    return act('w-build-undo', { id }, () => toast('Сборка отменена, детали на складе'));
  }
  if (a === 'layer') return openLayer(ui.open === el.dataset.v ? '' : el.dataset.v);
  if (a === 'unpick') { e.stopPropagation(); ui.pick[id] = Math.max(0, (ui.pick[id] || 0) - 1); return render(); }
  if (a === 'pick') {
    const x = state.stock.find(v => v.id === id);
    if (!x) return;
    if (catInfo(x.cat).single) {
      const was = ui.pick[id] > 0;
      state.stock.filter(v => v.cat === x.cat).forEach(v => { delete ui.pick[v.id]; });
      if (!was) ui.pick[id] = 1;
      // в больших плитках одна деталь на компьютер: выбрали — возвращаемся к категориям
      if (store.buildView !== 'stack') { if (!was) ui.bcat = ''; return render(); }
      render();
      if (was) return;
      // одна деталь на компьютер: сразу открываем следующую ещё не выбранную категорию
      const cats = allCats().filter(c => state.stock.some(v => v.cat === c)), next = cats.slice(cats.indexOf(x.cat) + 1).find(c => !state.stock.some(v => v.cat === c && ui.pick[v.id] > 0));
      return requestAnimationFrame(() => openLayer(next || ''));
    }
    if ((ui.pick[id] || 0) >= x.qty) return toast('Больше нет на складе');
    ui.pick[id] = (ui.pick[id] || 0) + 1;
    return render();
  }
  if (a === 'build') {
    const items = Object.keys(ui.pick).filter(k => ui.pick[k] > 0).map(k => ({ id: +k, n: ui.pick[k] }));
    const name = ui.name.trim() || state.nextName;
    if (!items.length || !(await confirmBox(`Собрать «${name}» из ${plural(items.reduce((t, i) => t + i.n, 0), ['детали', 'деталей', 'деталей'])}? Детали спишутся со склада.`, 'Собрать'))) return;
    return act('w-build', { name, items }, () => { ui.pick = {}; ui.name = ''; ui.open = ''; ui.bcat = ''; const auto = state.works && state.works.today.find(e => e.auto && e.note === name); toast(auto ? 'Сборка сохранена и записана в «Мои записи»' : 'Сборка сохранена'); });
  }
  // отправка
  if (a === 'ship') {
    const b = state.ship.find(v => v.id === id);
    if (!b) return;
    if (needCheck(b)) return openCheck(b);
    if (!b.sale) { ui.s = Object.assign(newShip(), { step: 'price', build: b, plat: '' }); return render(); }
    if (!(await confirmBox(`Отметить «${b.name}» отгруженным?`, 'Отгружено'))) return;
    return act('w-ship', { id }, () => shipToast(id));
  }
  if (a === 'chk-item') {
    const t = state.checklist.items[+el.dataset.i];
    s.ok = s.ok.includes(t) ? s.ok.filter(v => v !== t) : [...s.ok, t];
    return render();
  }
  if (a === 'chk-view') {
    const src = photoCache[el.dataset.v];
    if (!src) return;
    $('dialogRoot').innerHTML = `<div class="dialog-back wk-photo-big" role="dialog" aria-modal="true" aria-label="Фото готового ПК"><img src="${esc(src)}" alt="Фото готового ПК"></div>`;
    $('dialogRoot').onclick = () => { $('dialogRoot').innerHTML = ''; $('dialogRoot').onclick = null; };
    return;
  }
  if (a === 'chk-photo-del') {
    if (!(await confirmBox('Удалить это фото?', 'Удалить'))) return;
    const keepOk = s.ok, photo = el.dataset.v, done2 = await act('w-photo-del', { id: s.build.id, photo });
    if (done2) { delete photoCache[photo]; ui.s.ok = keepOk; render(); }
    return;
  }
  if (a === 'chk-save') {
    const id2 = s.build.id;
    return act('w-check', { id: id2, ok: s.ok }, () => { toast('Чек-лист сохранён'); ui.s = newShip(); });
  }
  if (a === 'chk-done') {
    const id2 = s.build.id, saved = await act('w-check', { id: id2, ok: s.ok });
    if (!saved) return;
    const fresh = state.ship.find(v => v.id === id2);
    if (!fresh) { ui.s = newShip(); return render(); }
    return finishShip(fresh);
  }
  if (a === 's-unsell') {
    const b = state.ship.find(v => v.id === id);
    if (!b || !(await confirmBox(`Отменить продажу «${b.name}»? Компьютер снова станет свободным${b.order ? ', заказ вернётся в список новых' : ''}.`, 'Отменить продажу', 'Оставить'))) return;
    return act('w-unsell', { id }, () => toast('Продажа отменена'));
  }
  if (a === 's-ship-undo') {
    const b = state.shipped.find(v => v.id === id);
    if (!b || !(await confirmBox(`Отменить отгрузку «${b.name}»? Компьютер вернётся в «Ждут отгрузки», неподтверждённые записи за эту отгрузку исчезнут.`, 'Отменить отгрузку', 'Оставить'))) return;
    return act('w-ship-undo', { id }, () => toast('Отгрузка отменена'));
  }
  if (a === 's-order') { const o = state.orders.find(v => v.src === el.dataset.src && v.id === el.dataset.id); if (o) { ui.s = Object.assign(newShip(), { step: 'pick', order: o }); render(); } return; }
  if (a === 's-link') return linkOrder(s.order.src, s.order.id, id);
  if (a === 's-build') { const b = state.free.find(v => v.id === id); if (b) { ui.s = Object.assign(newShip(), { step: 'plat', build: b }); render(); } return; }
  if (a === 's-plat') {
    s.plat = el.dataset.v; s.pad = '';
    s.step = state.orders.some(o => o.src === srcOfPlatform(s.plat)) ? 'orders' : 'price';
    return render();
  }
  if (a === 's-link-order') return linkOrder(el.dataset.src, el.dataset.id, s.build.id);
  if (a === 's-noorder') { s.step = 'price'; s.pad = ''; return render(); }
  if (a === 's-sold') {
    const sale = +s.pad || 0, shipped = el.dataset.v === '1', b = s.build;
    const done = () => { if (shipped) shipToast(b.id); else toast('Продано, ждёт отгрузки'); ui.s = newShip(); };
    if (s.plat && shipped && state.checklist) { // сначала продажа, потом чек-лист: отгрузить без него нельзя
      const sold = await act('w-sell', { id: b.id, platform: s.plat, sale, shipped: false });
      if (!sold) return;
      const fresh = state.ship.find(v => v.id === b.id);
      if (needCheck(fresh)) return openCheck(fresh);
      ui.s = newShip();
      return act('w-ship', { id: b.id }, done);
    }
    return s.plat ? act('w-sell', { id: b.id, platform: s.plat, sale, shipped }, done) : act('w-ship', { id: b.id, sale }, done);
  }
});
document.addEventListener('change', e => { if (e.target.id === 'wkPhoto' && e.target.files[0]) addPhoto(e.target.files[0]); });
document.addEventListener('input', e => {
  if (e.target.id === 'wkName') ui.name = e.target.value;
  else if (e.target.id === 'wkManual') ui.r.manual = e.target.value;
  else if (e.target.id === 'wkWorkNote') ui.w.note = e.target.value;
  else if (e.target.id === 'wkTimerNote') { if (store.timer) { store.timer.note = e.target.value; keep(); } }
  else if (e.target.id === 'wkDate' || e.target.id === 'wkFrom' || e.target.id === 'wkTo') { ui.w[{ wkDate: 'date', wkFrom: 'from', wkTo: 'to' }[e.target.id]] = e.target.value; updateManual(); }
  else if (e.target.id === 'wkQ') { ui.r.q = e.target.value; render(); }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && (e.target.id === 'wkPass' || e.target.id === 'wkLogin')) doLogin();
  else if (e.key === 'Enter' && e.target.id === 'wkManual') { const b = document.querySelector('[data-act="manual-next"]'); if (b) b.click(); }
  else if (e.key === 'Escape' && hist.el) closeHist();
  else if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('div[data-act], aside[data-act]')) { e.preventDefault(); e.target.click(); }
});
// вернулись в приложение — подтягиваем свежие данные; iPad на столе не закрывают, поэтому и по таймеру
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { refresh(true); holdScreen(); } });
setInterval(() => { if (document.visibilityState === 'visible') refresh(true); }, 120000);

// обратная связь: что приложение сообщает о себе вместе с сообщением разработчику
if (window.OCFeedback) OCFeedback.context = () => ({ app: 'worker', company: state ? state.company : '', who: state ? [state.me.name, state.me.role].filter(Boolean).join(', ') : '', screen: !state ? 'вход' : ui.view === 'home' ? 'главный экран' : titleOf() });

/* ---------- Обновления: как в главном приложении (app.js, «Обновления»), оформление — update.css ----------
   Новый выпуск — полоска «Вышла новая версия»; выпуск ниже обязательного (version.json → min) или ответ таблицы
   «приложение устарело» — экран «Нужно обновить» поверх всего */
const wUpd = { info: null, lock: false, busy: false, at: 0, later: 0 };
const UPD_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 21v-5h5"/><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/></svg>';
async function wCheckUpdate(force) {
  if (location.protocol === 'file:' || store.demo || (!force && Date.now() - wUpd.at < 5 * 60000)) return;
  wUpd.at = Date.now();
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return;
    const j = await r.json();
    wUpd.info = { build: Math.floor(+j.build) || 0, min: Math.floor(+j.min) || 0 };
  } catch (e) { return; }
  if (wUpd.info.min > WORKER_BUILD) wUpd.lock = true;
  wUpdRender();
}
function wUpdRender() {
  let lock = $('updLock');
  if (wUpd.lock) {
    const company = (state && state.company) || 'OPEN Computers';
    const first = !lock;
    if (!lock) {
      lock = document.createElement('div');
      lock.id = 'updLock'; lock.className = 'upd-lock'; lock.setAttribute('role', 'alertdialog'); lock.setAttribute('aria-modal', 'true'); lock.setAttribute('aria-labelledby', 'updLockT');
      lock.addEventListener('click', wUpdClick);
      document.body.appendChild(lock);
      document.body.classList.add('upd-locked');
    }
    lock.innerHTML = `<div class="upd-lock-in">
      <span class="upd-brand"><span class="onb-mark">${esc(company[0].toUpperCase())}</span><b>${esc(company)}</b></span>
      <h1 id="updLockT">Нужно обновить приложение</h1>
      <p>Вышла новая версия приложения сотрудника. Пока iPad не обновится, отметки отсюда не отправляются — так ничего не потеряется и не перепутается.</p>
      <button type="button" class="upd-lock-go" data-upd="go" ${wUpd.busy ? 'disabled' : ''}>${UPD_SVG} ${wUpd.busy ? 'Обновляю…' : 'Обновить'}</button>
      <small class="upd-note" id="updNote">Вход и записи на месте — обновление их не трогает.</small>
    </div>`;
    // под экраном «Нужно обновить» всё остальное недоступно (Tab туда не попадает)
    [...document.body.children].forEach(el => { if (el !== lock && el.id !== 'toast' && el.tagName !== 'SCRIPT') el.inert = true; });
    if (first) setTimeout(() => { const b = lock.querySelector('button'); if (b) b.focus(); }, 60);
  } else if (lock) { lock.remove(); document.body.classList.remove('upd-locked'); [...document.body.children].forEach(el => { el.inert = false; }); }
  const show = !wUpd.lock && wUpd.info && wUpd.info.build > WORKER_BUILD && wUpd.later !== wUpd.info.build;
  let bar = $('updBar');
  if (!show) { if (bar) bar.remove(); return; }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'updBar'; bar.className = 'upd-bar w'; bar.setAttribute('role', 'status');
    bar.addEventListener('click', wUpdClick);
    document.body.appendChild(bar);
  }
  bar.innerHTML = `<span class="upd-ic">${UPD_SVG}</span>
    <div class="upd-txt"><b>Вышла новая версия</b><small>Обновление займёт пару секунд, вход и записи останутся</small></div>
    <div class="upd-act"><button type="button" class="upd-later" data-upd="later">Позже</button><button type="button" class="upd-go" data-upd="go" ${wUpd.busy ? 'disabled' : ''}>${wUpd.busy ? 'Обновляю…' : 'Обновить'}</button></div>`;
}
function wUpdClick(e) {
  const b = e.target.closest('[data-upd]');
  if (!b || b.disabled) return;
  if (b.dataset.upd === 'later') { wUpd.later = wUpd.info ? wUpd.info.build : 0; wUpdRender(); return; }
  if (navigator.onLine === false) { const n = $('updNote'); if (n) n.textContent = 'Нет интернета — подключитесь и нажмите ещё раз.'; else toast('Нет интернета — подключитесь и нажмите ещё раз'); return; }
  wUpd.busy = true; wUpdRender();
  const u = new URL(location.href);
  u.searchParams.set('u', Date.now().toString(36));
  location.replace(u.href);
}
try { const u = new URL(location.href); if (u.searchParams.has('u')) { u.searchParams.delete('u'); history.replaceState(null, '', u.href); } } catch (e) {}
setTimeout(() => wCheckUpdate(true), 2500);
setInterval(() => { if (document.visibilityState === 'visible') wCheckUpdate(false); }, 15 * 60000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wCheckUpdate(false); });

applyTheme();
render();
refresh(true);
askLink();
