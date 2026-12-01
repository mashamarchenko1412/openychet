'use strict';

/* =========================================================
   Пример приложения сотрудника без Google Таблицы (29.11.2026).
   Кнопка «Посмотреть пример» на экране входа: вместо скрипта таблицы отвечает этот файл.
   Данные выдуманные и живут только в памяти: после перезагрузки страницы пример начинается заново,
   ничего никуда не отправляется. Отвечает в том же виде, что и скрипт (wState в sheets-script.js),
   но упрощённо: без цен закупки, точек склада и фото чек-листа.
   ========================================================= */

const wDemo = (() => {
  const CATS = [['Процессоры', 'cpu'], ['Материнские платы', 'board'], ['Видеокарты', 'gpu'], ['Оперативная память', 'ram'], ['Накопители', 'drive'], ['Блоки питания', 'psu'], ['Корпусы', 'tower'], ['Кулеры для процессора', 'fan'], ['Кулеры для корпуса', 'fan']];
  const WORK_ITEMS = [
    { id: 'wb', group: 'Сборка', name: 'Сборка ПК', price: 1500, unit: 'pc', auto: true, autoShip: false },
    { id: 'wc', group: 'Сборка', name: 'Укладка кабелей', price: 400, unit: 'pc', auto: false, autoShip: false },
    { id: 'wu', group: 'Сборка', name: 'Обновление BIOS', price: 300, unit: 'pc', auto: false, autoShip: false },
    { id: 'wt', group: 'Сервис', name: 'Диагностика и ремонт', price: 900, unit: 'hour', auto: false, autoShip: false },
    { id: 'wp', group: 'Продажи', name: 'Продажа на Авито', price: 3, unit: 'pct', auto: false, autoShip: false }
  ];
  const CHECK = ['Проверил термопасту и крепление кулера', 'Стресс-тест 15 минут без ошибок', 'Уложил кабели и закрепил стяжками', 'Упаковал с наполнителем'];
  const NEED_4060 = { src: 'tpl', name: 'Игровой ПК RTX 4060', parts: [
    { name: 'AMD Ryzen 5 7500F', cat: 'Процессоры', qty: 1, analog: false, alts: [] },
    { name: 'MSI PRO B650M-P', cat: 'Материнские платы', qty: 1, analog: true, alts: ['Gigabyte B650M D3HP'] },
    { name: 'MSI GeForce RTX 4060 Ventus 2X 8G', cat: 'Видеокарты', qty: 1, analog: false, alts: [] },
    { name: 'Kingston Fury Beast DDR5 16 ГБ', cat: 'Оперативная память', qty: 2, analog: false, alts: [] },
    { name: 'Samsung 980 1 ТБ', cat: 'Накопители', qty: 1, analog: true, alts: ['Kingston NV2 1 ТБ'] },
    { name: 'DeepCool PF650', cat: 'Блоки питания', qty: 1, analog: false, alts: [] },
    { name: 'Zalman S4 Plus', cat: 'Корпусы', qty: 1, analog: true, alts: [] }
  ] };
  let d = null, nextId = 1;
  const id = () => 9000000 + nextId++;
  const now = () => localNow();
  const today = () => now().slice(0, 10);
  const shift = (days, hm) => { const t = new Date(); t.setDate(t.getDate() + days); return localNow(t).slice(0, 10) + (hm ? 'T' + hm : ''); };
  const part = (name, cat) => ({ id: id(), name, cat });
  const comps = list => { const c = {}, order = []; list.forEach(p => { if (!c[p.name]) order.push(p.name); c[p.name] = (c[p.name] || 0) + 1; }); return order.map(n => ({ name: n, qty: c[n] })); };
  const pc = (name, status, extra) => Object.assign({ id: id(), name, status, comps: [
    part('AMD Ryzen 5 7500F', 'Процессоры'), part('MSI PRO B650M-P', 'Материнские платы'), part('MSI GeForce RTX 4060 Ventus 2X 8G', 'Видеокарты'),
    part('Kingston Fury Beast DDR5 16 ГБ', 'Оперативная память'), part('Kingston Fury Beast DDR5 16 ГБ', 'Оперативная память'), part('Samsung 980 1 ТБ', 'Накопители'),
    part('DeepCool PF650', 'Блоки питания'), part('Zalman S4 Plus', 'Корпусы'), part('DeepCool AK400', 'Кулеры для процессора')
  ], platform: '', src: '', sale: 0, order: '', shipBy: '', check: [], need: null, builtAt: '', soldAt: '', shippedAt: '' }, extra || {});

  function reset() {
    nextId = 1;
    const st = (name, cat, qty) => ({ id: id(), name, cat, qty });
    d = {
      n: 13,
      stock: [st('AMD Ryzen 5 7500F', 'Процессоры', 4), st('Intel Core i5-12400F', 'Процессоры', 2), st('AMD Ryzen 7 7700', 'Процессоры', 1),
        st('MSI PRO B650M-P', 'Материнские платы', 3), st('Gigabyte B760M DS3H', 'Материнские платы', 2),
        st('MSI GeForce RTX 4060 Ventus 2X 8G', 'Видеокарты', 3), st('Palit GeForce RTX 5060 Ti 16GB', 'Видеокарты', 1), st('Sapphire Pulse RX 7600', 'Видеокарты', 2),
        st('Kingston Fury Beast DDR5 16 ГБ', 'Оперативная память', 8), st('ADATA XPG Lancer DDR5 32 ГБ', 'Оперативная память', 2), st('Kingston Fury Beast DDR4 8 ГБ', 'Оперативная память', 4),
        st('Samsung 980 1 ТБ', 'Накопители', 5), st('Kingston NV2 1 ТБ', 'Накопители', 3), st('WD Blue SA510 500 ГБ', 'Накопители', 2),
        st('DeepCool PF650', 'Блоки питания', 4), st('Cougar GEX 750', 'Блоки питания', 1),
        st('Zalman S4 Plus', 'Корпусы', 3), st('DeepCool CC560', 'Корпусы', 2),
        st('DeepCool AK400', 'Кулеры для процессора', 6), st('ID-Cooling SE-224-XTS', 'Кулеры для процессора', 3),
        st('Arctic P12 PWM', 'Кулеры для корпуса', 10)],
      waiting: [
        { id: id(), name: 'MSI GeForce RTX 5070 Ventus 2X 12G', cat: 'Видеокарты', qty: 2, bought: shift(-3), expected: today() },
        { id: id(), name: 'AMD Ryzen 5 9600X', cat: 'Процессоры', qty: 3, bought: shift(-2), expected: shift(1) },
        { id: id(), name: 'Kingston Fury Beast DDR5 32 ГБ', cat: 'Оперативная память', qty: 4, bought: shift(-1), expected: '' }],
      builds: [
        pc('Сборка #10', 'Черновик', { builtAt: shift(-1, '16:20') }),
        pc('Сборка #11', 'В продаже', { platform: 'Ozon', src: 'ozon', sale: 89990, order: '0145-2231-1', shipBy: shift(1), need: NEED_4060, check: [CHECK[0]] }),
        pc('Сборка #12', 'В продаже', { platform: 'Авито', sale: 74500 })],
      orders: [
        { src: 'market', id: '51738820', title: 'Игровой компьютер Ryzen 5 / RTX 4060 / 32 ГБ / SSD 1 ТБ', shipBy: shift(1), total: 92490, offer: 'OPEN-4060', count: 1, need: NEED_4060 },
        { src: 'wb', id: '2847719034', title: 'Компьютер для работы и учёбы i5 / 16 ГБ', shipBy: shift(2), total: 41900, offer: 'OPEN-I5', count: 1, need: null }],
      recv: [], myParts: [], favs: [],
      work: [
        { id: id(), item: 'wb', at: shift(-1, '16:20'), status: 'ok', auto: true, note: 'Сборка #10', qty: 1 },
        { id: id(), item: 'wc', at: shift(-1, '16:40'), status: 'ok', note: 'Сборка #10', qty: 1 },
        { id: id(), item: 'wt', at: shift(-2, '13:00'), status: 'ok', note: 'Не стартовал ПК клиента', qty: 75, from: shift(-2, '11:45'), to: shift(-2, '13:00') },
        { id: id(), item: 'wb', at: shift(-3, '18:05'), status: 'rejected', auto: true, note: 'Сборка #9', qty: 1 },
        { id: id(), item: 'wu', at: today() + 'T10:15', status: 'pending', note: 'Сборка #12', qty: 1 }]
    };
  }

  const itemOf = w => WORK_ITEMS.find(i => i.id === w.item) || WORK_ITEMS[0];
  const amountOf = w => { const i = itemOf(w); return Math.round((i.unit === 'hour' ? i.price * w.qty / 60 : i.unit === 'pct' ? w.qty * i.price / 100 : i.price * w.qty) * 100) / 100; };
  const sumOf = list => Math.round(list.reduce((a, w) => a + amountOf(w), 0) * 100) / 100;
  const workRow = w => { const i = itemOf(w), day = String(w.at).slice(0, 10); return { id: w.id, name: i.name, group: i.group, unit: i.unit, price: i.price, qty: w.qty, amount: amountOf(w), note: w.note || '', status: w.status, auto: !!w.auto, ship: w.ship || 0, from: w.from || '', to: w.to || '', day, at: w.at, own: day === today() && w.status === 'pending' }; };
  const checkRow = b => ({ done: CHECK.every(c => b.check.includes(c)), ok: b.check.slice(), photos: [] });

  function state() {
    const day = today(), month = day.slice(0, 7), b = d.builds;
    const shown = d.work.filter(w => String(w.at).slice(0, 10) === day || w.status === 'pending' || (w.status === 'rejected' && String(w.at).slice(0, 7) === month));
    return {
      v: 99, demo: true,
      checklist: { items: CHECK.slice(), photo: false, pay: {} },
      works: { list: 'Прайс сборщика', items: WORK_ITEMS.map(i => Object.assign({}, i)), today: shown.map(workRow).reverse(),
        todaySum: sumOf(d.work.filter(w => String(w.at).slice(0, 10) === day && w.status !== 'rejected')),
        pendingSum: sumOf(d.work.filter(w => w.status === 'pending')),
        monthSum: sumOf(d.work.filter(w => String(w.at).slice(0, 7) === month && w.status === 'ok')) },
      catInfo: CATS.map(([name, icon]) => ({ name, icon, single: false })),
      myParts: d.myParts.map(p => Object.assign({}, p)), favs: d.favs.map(f => Object.assign({}, f)),
      platforms: ['Яндекс Маркет', 'Ozon', 'Wildberries', 'Авито'],
      orders: d.orders.map(o => Object.assign({}, o)),
      free: b.filter(x => x.status === 'Черновик').map(x => ({ id: x.id, name: x.name, parts: x.comps.length, comps: comps(x.comps) })),
      me: { name: 'Иван', role: 'Сборщик' }, company: 'Демо-магазин', accent: '', loc: '',
      can: { receive: true, build: true, ship: true, works: true }, nextName: `Сборка #${d.n}`,
      cats: CATS.map(c => c[0]),
      stock: d.stock.filter(x => x.qty > 0).map(x => Object.assign({}, x)),
      waiting: d.waiting.map(x => Object.assign({}, x)),
      ship: b.filter(x => x.status === 'В продаже').map(x => ({ id: x.id, name: x.name, platform: x.platform, src: x.src, sale: x.sale, unsell: String(x.soldAt).slice(0, 10) === day, order: x.order, shipBy: x.shipBy, parts: x.comps.length, comps: comps(x.comps), check: checkRow(x), need: x.need })),
      mine: b.filter(x => String(x.builtAt).slice(0, 10) === day).map(x => ({ id: x.id, name: x.name, parts: x.comps.length, undo: x.status === 'Черновик' })),
      recv: d.recv.map(r => Object.assign({}, r)),
      shipped: b.filter(x => x.status === 'В доставке' && String(x.shippedAt).slice(0, 10) === day).map(x => ({ id: x.id, name: x.name, platform: x.platform }))
    };
  }

  const fail = error => ({ ok: false, error });
  const findB = v => d.builds.find(x => x.id === +v);
  const toStock = (name, cat, qty) => { const x = { id: id(), name, cat, qty }; d.stock.push(x); return x; };
  const SRC_PLAT = { market: 'Яндекс Маркет', ozon: 'Ozon', wb: 'Wildberries', avito: 'Авито' };

  /* одно действие сотрудника; ответ — как у скрипта таблицы */
  function run(action, q) {
    if (action === 'w-state' || action === 'w-login') return { ok: true, token: 'demo', state: state() };
    if (action === 'w-logout') return { ok: true };
    if (action === 'w-history') {
      const m = /^\d{4}-\d{2}$/.test(String(q.month || '')) ? q.month : today().slice(0, 7);
      const entries = d.work.filter(w => String(w.at).slice(0, 7) === m).sort((a, b) => String(b.at).localeCompare(String(a.at))).map(w => {
        const r = workRow(w), bb = w.note && d.builds.find(x => x.name === w.note); r.ship = !!w.ship; r.pc = bb ? { name: bb.name, comps: comps(bb.comps) } : null; return r; });
      return { ok: true, history: { month: m, today: today(), since: shift(-60).slice(0, 7), entries } };
    }
    if (action === 'w-photo-get' || action === 'w-photo' || action === 'w-photo-del') return fail('в примере фото не сохраняются');
    if (action === 'w-fav') {
      if (q.part) { d.myParts = d.myParts.filter(m => !(m.type === q.part.type && m.name === q.part.name && (q.part.type !== 'other' || m.cat === q.part.cat))); if (q.on) d.myParts.push(q.part); }
      if (q.fav) { d.favs = d.favs.filter(f => !(f.kind === q.fav.kind && f.level === q.fav.level && f.value === q.fav.value)); if (q.on) d.favs.push(q.fav); }
    } else if (action === 'w-accept' || action === 'w-receive') {
      const items = action === 'w-receive' ? [{ id: q.id }] : (Array.isArray(q.items) ? q.items : []);
      if (!items.length) return fail('Выберите, что принимаете');
      items.forEach(it => {
        if (it.id) { const w = d.waiting.find(x => x.id === +it.id); if (!w) return; d.waiting = d.waiting.filter(x => x !== w); const x = toStock(w.name, w.cat, w.qty); d.recv.push({ id: x.id, name: x.name, cat: x.cat, qty: x.qty, used: 0, kind: 'wait', locked: false, wait: w }); }
        else { const src = it.from ? d.stock.find(x => x.id === +it.from) : null, qty = Math.max(1, Math.floor(+it.qty || 1)); const x = toStock(src ? src.name : String(it.name || 'Товар'), src ? src.cat : String(it.cat || 'Прочее'), qty); d.recv.push({ id: x.id, name: x.name, cat: x.cat, qty, used: 0, kind: 'new', locked: false }); }
      });
    } else if (action === 'w-recv-fix') {
      const r = d.recv.find(v => v.id === +q.id), x = d.stock.find(v => v.id === +q.id), qty = Math.floor(+q.qty || 0);
      if (!r || !x) return fail('Приёмка не найдена');
      if (!(qty >= 1)) return fail('Укажите количество');
      x.qty = qty; r.qty = qty;
    } else if (action === 'w-recv-undo') {
      const r = d.recv.find(v => v.id === +q.id);
      if (!r) return fail('Приёмка не найдена');
      d.recv = d.recv.filter(v => v !== r); d.stock = d.stock.filter(v => v.id !== r.id);
      if (r.wait) d.waiting.push(r.wait);
    } else if (action === 'w-build') {
      const items = (Array.isArray(q.items) ? q.items : []).filter(i => +i.n > 0);
      if (!items.length) return fail('Выберите детали для сборки');
      for (const i of items) { const x = d.stock.find(v => v.id === +i.id); if (!x || x.qty < +i.n) return fail('Не хватает на складе: ' + (x ? x.name : 'деталь')); }
      const list = [];
      items.forEach(i => { const x = d.stock.find(v => v.id === +i.id); x.qty -= +i.n; for (let k = 0; k < +i.n; k++) list.push({ id: x.id, name: x.name, cat: x.cat }); });
      const name = String(q.name || '').trim().slice(0, 80) || `Сборка #${d.n}`;
      d.n++;
      d.builds.push(pc(name, 'Черновик', { comps: list, builtAt: now() }));
      d.work.push({ id: id(), item: 'wb', at: now(), status: 'pending', auto: true, note: name, qty: 1 });
    } else if (action === 'w-build-undo') {
      const b = findB(q.id);
      if (!b || b.status !== 'Черновик') return fail('Сборка уже привязана к продаже');
      b.comps.forEach(p => { const x = d.stock.find(v => v.id === p.id); if (x) x.qty++; else toStock(p.name, p.cat, 1); });
      d.builds = d.builds.filter(v => v !== b);
      d.work = d.work.filter(w => !(w.auto && w.note === b.name && w.status === 'pending'));
    } else if (action === 'w-sell') {
      const b = findB(q.id);
      if (!b || b.status !== 'Черновик') return fail('Сборка уже продана — обновите список');
      b.platform = String(q.platform || ''); b.sale = +q.sale || 0; b.soldAt = now();
      b.status = q.shipped ? 'В доставке' : 'В продаже'; if (q.shipped) b.shippedAt = now();
    } else if (action === 'w-ship') {
      const b = findB(q.id);
      if (!b || b.status !== 'В продаже') return fail('Сборка уже не ждёт отправки — обновите список');
      if (!CHECK.every(c => b.check.includes(c))) return fail('Сначала заполните чек-лист: ' + CHECK.filter(c => !b.check.includes(c)).join(', '));
      if (+q.sale > 0) b.sale = +q.sale;
      b.status = 'В доставке'; b.shippedAt = now();
    } else if (action === 'w-ship-undo') {
      const b = findB(q.id);
      if (!b || b.status !== 'В доставке') return fail('Отгрузку уже не отменить');
      b.status = 'В продаже'; b.shippedAt = '';
    } else if (action === 'w-unsell') {
      const b = findB(q.id);
      if (!b) return fail('Сборка не найдена');
      b.status = 'Черновик'; b.platform = ''; b.sale = 0; b.soldAt = '';
    } else if (action === 'w-link') {
      const b = findB(q.id), o = d.orders.find(v => v.src === q.src && String(v.id) === String(q.order));
      if (!b || !o) return fail('Заказ или сборка не найдены — обновите список');
      d.orders = d.orders.filter(v => v !== o);
      Object.assign(b, { status: 'В продаже', platform: SRC_PLAT[o.src] || '', src: o.src, sale: o.total, order: String(o.id), shipBy: o.shipBy, need: o.need, soldAt: now() });
    } else if (action === 'w-check') {
      const b = findB(q.id);
      if (!b) return fail('Сборка не найдена');
      b.check = (Array.isArray(q.ok) ? q.ok : []).filter(c => CHECK.includes(c));
    } else if (action === 'w-work') {
      const i = WORK_ITEMS.find(v => v.id === q.item);
      if (!i) return fail('Такой работы нет в прайсе');
      const w = { id: id(), item: i.id, at: now(), status: 'pending', note: String(q.note || '').trim().slice(0, 120), qty: +q.qty || 1 };
      if (i.unit === 'hour') {
        const ms = v => new Date(v + ':00Z').getTime();
        if (!q.from || !q.to || !(ms(q.to) > ms(q.from))) return fail('Окончание должно быть позже начала');
        Object.assign(w, { from: q.from, to: q.to, at: q.to, qty: (ms(q.to) - ms(q.from)) / 60000 });
      }
      d.work.push(w);
    } else if (action === 'w-work-del') {
      d.work = d.work.filter(w => !(w.id === +q.id && w.status === 'pending'));
    } else return fail('forbidden');
    return { ok: true, state: state() };
  }

  return {
    /* как запрос к таблице: небольшая пауза, чтобы было видно «Сохранение…», и копия ответа */
    call(action, body) {
      if (!d) reset();
      return new Promise(res => setTimeout(() => res(JSON.parse(JSON.stringify(run(action, body || {})))), 250));
    },
    reset
  };
})();
