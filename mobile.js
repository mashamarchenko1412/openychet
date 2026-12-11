/* OPEN Computers — приложение для телефона и планшета.
   Данные, расчёты (прибыль, себестоимость, налоги, остатки) и синхронизация — из app.js: он подключён на этой же
   странице в «тихом» режиме (window.OC_MOBILE из mobile-boot.js) и свой компьютерный экран не рисует.
   Здесь — экраны телефона. Детали интерфейса описаны в mobile.css (классы m-*).

   Как устроено:
   • списки разделов (склад, продажи, финансы, клиенты…) нарисованы здесь заново, под палец;
   • карточки и формы (приход, продажа, операция, клиент, настройки…) — это окна компьютерной версии:
     app.js открывает их как обычно, а этот файл переносит окно в отдельный экран телефона («движок окон»).
     Простые формы проходятся по шагам — один вопрос на экран, в конце «Проверьте и сохраните».
     Правила сохранения при этом общие с компьютером — их ничего не дублирует.
   Важно: в разметке этого файла не использовать атрибут data-action — его перехватывает app.js;
   у нас свои атрибуты data-act. Весь код внутри одной функции, чтобы имена не пересекались с app.js. */
(() => {
  'use strict';
  const $m = id => document.getElementById(id);
  const reduce = () => reduceMotion();
  const later = fn => setTimeout(fn, 0); // не requestAnimationFrame: в фоне он не идёт
  const deskRender = window.render;     // компьютерная отрисовка страниц — для настроек и отчётов

  /* ---------- пружина, как в iOS ----------
     Задаётся «затуханием» (1 — без отскока, 0.8 — лёгкий отскок) и «откликом» в секундах (меньше — быстрее).
     Движение всегда продолжается с текущего места и с текущей скоростью, поэтому его можно перехватить на середине.
     rest — с какой точностью считать, что пружина остановилась (для пикселей 0.1, для долей 0.002). */
  function spring(apply, { damping = 1, response = .35, value = 0, rest = .1 } = {}) {
    const s = { x: value, v: 0, to: value, damping, response, rest, raf: 0, last: 0, done: null };
    const frame = now => {
      const dt = Math.min(.05, Math.max(.001, (now - s.last) / 1000)); s.last = now;
      const k = (2 * Math.PI / s.response) ** 2, c = 4 * Math.PI * s.damping / s.response, n = 4, h = dt / n;
      for (let i = 0; i < n; i++) { s.v += (-k * (s.x - s.to) - c * s.v) * h; s.x += s.v * h; }
      if (Math.abs(s.x - s.to) < s.rest && Math.abs(s.v) < s.rest * 10) { s.raf = 0; s.x = s.to; s.v = 0; apply(s.x, 0); const d = s.done; s.done = null; if (d) d(); return; }
      apply(s.x, s.v);
      s.raf = requestAnimationFrame(frame);
    };
    s.set = (to, o = {}) => {
      s.to = to;
      if (o.v != null) s.v = o.v;
      if (o.damping) s.damping = o.damping;
      if (o.response) s.response = o.response;
      s.done = o.done || null;
      if (reduce() || document.hidden) return s.jump(to);
      if (!s.raf) { s.last = performance.now(); s.raf = requestAnimationFrame(frame); }
    };
    // сразу в точку (палец тянет — элемент идёт за ним один к одному)
    s.jump = (to, v = 0) => { if (s.raf) cancelAnimationFrame(s.raf); s.raf = 0; s.x = s.to = to; s.v = v; apply(to, v); const d = s.done; s.done = null; if (d) d(); };
    apply(value, 0);
    return s;
  }
  // куда «докатится» брошенное пальцем — формула прокрутки iOS
  const project = (v, d = .99) => v / 1000 * d / (1 - d);
  // за краем элемент идёт за пальцем всё туже, а не упирается
  const rubber = (over, dim, c = .55) => over * dim * c / (dim + c * Math.abs(over));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  // скорость пальца по последним точкам (px/с); старые точки (палец остановился) не считаются
  const velocity = pts => { const last = pts[pts.length - 1]; if (!last) return 0; const recent = pts.filter(p => last[0] - p[0] < 100); const a = recent[0]; return last[0] - a[0] > 8 ? (last[1] - a[1]) / (last[0] - a[0]) * 1000 : 0; };

  /* ---------- тема и цвет оформления: из настроек учёта, как на компьютере ---------- */
  function mApply() {
    const r = document.documentElement;
    r.dataset.theme = resolvedTheme();
    r.style.setProperty('--m-accent', data.settings.accent || '#4969e9');
    r.style.setProperty('--blue', data.settings.accent || '#4969e9');
    later(() => {
      const bg = getComputedStyle(document.body).backgroundColor;
      document.querySelectorAll('meta[name="theme-color"]').forEach(m => m.setAttribute('content', bg));
    });
  }
  window.applyAppearance = mApply; // app.js зовёт его после загрузки данных из облака и смены темы в настройках
  if (window.matchMedia) matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { mApply(); });

  /* ---------- подсказка внизу ---------- */
  let toastT = 0;
  function mToast(msg) {
    const e = $m('mToast');
    e.textContent = msg;
    e.classList.add('is-on');
    clearTimeout(toastT);
    toastT = setTimeout(() => e.classList.remove('is-on'), Math.min(9000, Math.max(2600, String(msg).length * 60)));
  }
  window.toast = mToast;
  // новое уведомление (заказ, деньги, склад) — короткой подсказкой; полный список — под колокольчиком
  window.showBanner = n => { if (!document.body.classList.contains('locked')) mToast(n.text ? `${n.title}. ${n.text}` : n.title); };

  /* ---------- короткий вопрос снизу: единственное, что появляется поверх экрана ---------- */
  const BTN_CLS = { cta: 'm-btn--primary', 'danger-btn': 'm-btn--danger', secondary: 'm-btn--soft' };
  // body — своё содержимое между заголовком и кнопками: нажатие на [data-shv] закрывает лист с этим значением,
  // остальное внутри body разбирает onClick(e, box) (вернул true — нажатие обработано)
  function sheet({ title = '', text = '', body = '', onClick = null, buttons }) {
    return new Promise(resolve => {
      const root = $m('sheetRoot'), back = document.activeElement, long = !title && String(text).length > 70;
      root.innerHTML = `<div class="m-scrim" data-sh="-1"></div>
        <div class="m-sheet${body ? ' has-body' : ''}" role="alertdialog" aria-modal="true" aria-labelledby="mShT">
          ${title ? `<h2 id="mShT">${esc(title)}</h2>${body && !text ? '' : `<p>${esc(text)}</p>`}` : long ? `<p id="mShT" class="m-sheet-text">${esc(text)}</p>` : `<h2 id="mShT">${esc(text)}</h2><p></p>`}
          ${body}
          <div class="m-btns">${buttons.map((b, i) => `<button class="m-btn ${BTN_CLS[b.cls] || 'm-btn--soft'}" data-sh="${i}">${esc(b.label)}</button>`).join('')}</div>
        </div>`;
      const scrim = root.querySelector('.m-scrim'), box = root.querySelector('.m-sheet');
      later(() => { scrim.classList.add('is-open'); box.classList.add('is-open'); const f = box.querySelector('.m-btn--soft') || box.querySelector('.m-btn'); if (f) f.focus({ preventScroll: true }); });
      const close = v => {
        document.removeEventListener('keydown', onKey);
        scrim.classList.remove('is-open'); box.classList.remove('is-open');
        setTimeout(() => { if (root.contains(box)) root.innerHTML = ''; }, 360);
        if (back && back.focus && back.isConnected) back.focus({ preventScroll: true });
        resolve(v);
      };
      sheet.close = () => close(null);
      const onKey = e => { if (e.key === 'Escape') close(null); };
      document.addEventListener('keydown', onKey);
      root.onclick = e => {
        if (onClick && onClick(e, box)) return;
        const v = e.target.closest('[data-shv]');
        if (v) { if (!v.disabled) close(v.dataset.shv); return; }
        const b = e.target.closest('[data-sh]');
        if (!b) return;
        const i = +b.dataset.sh;
        close(i < 0 ? null : buttons[i].value);
      };
    });
  }
  /* ---------- выбор дня: свой календарь в листе снизу (системный на телефонах и во встроенных браузерах
     ведёт себя по-разному, а иногда не открывается вовсе) ---------- */
  const MON_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  function datePick(val, max, title = 'День операции') {
    const p2 = n => String(n).padStart(2, '0');
    const iso = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
    const ago = n => { const d = new Date(max + 'T12:00'); d.setDate(d.getDate() - n); return iso(d); };
    let ym = (val || max).slice(0, 7);
    const cal = () => {
      const [y, m] = ym.split('-').map(Number), lead = (new Date(y, m - 1, 1).getDay() + 6) % 7, days = new Date(y, m, 0).getDate();
      let cells = '<i></i>'.repeat(lead);
      for (let d = 1; d <= days; d++) {
        const v = `${y}-${p2(m)}-${p2(d)}`;
        cells += `<button type="button" class="${v === val ? 'is-on' : ''}${v === max ? ' is-today' : ''}" data-shv="${v}" aria-label="${d} ${MON_GEN[m - 1]}"${v === val ? ' aria-pressed="true"' : ''}${v > max ? ' disabled' : ''}>${d}</button>`;
      }
      return `<div class="m-cal"><div class="m-period"><button type="button" class="m-icon-btn" data-cal="-1" aria-label="Предыдущий месяц">${ic('chevronLeft')}</button><b>${esc(periodLabel(ym))}</b><button type="button" class="m-icon-btn" data-cal="1" aria-label="Следующий месяц"${ym >= max.slice(0, 7) ? ' disabled' : ''}>${ic('chevronRight')}</button></div>
        <div class="m-cal-dow">${['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'].map(x => `<span>${x}</span>`).join('')}</div><div class="m-cal-grid">${cells}</div></div>`;
    };
    const quick = `<div class="m-cal-q">${[['Сегодня', 0], ['Вчера', 1], ['Позавчера', 2]].map(([l, n]) => { const v = ago(n); return `<button type="button" class="${v === val ? 'is-on' : ''}" data-shv="${v}">${l}</button>`; }).join('')}</div>`;
    return sheet({
      title, body: quick + cal(),
      buttons: [{ label: 'Отмена', value: null, cls: 'secondary' }],
      onClick: (e, box) => {
        const n = e.target.closest('[data-cal]'); if (!n) return false;
        if (n.disabled) return true;
        const [y, m] = ym.split('-').map(Number); ym = iso(new Date(y, m - 1 + +n.dataset.cal, 1)).slice(0, 7);
        const c = box.querySelector('.m-cal'); c.outerHTML = cal();
        const nc = box.querySelector('.m-cal-grid'); if (nc && !reduce()) nc.classList.add(+n.dataset.cal > 0 ? 'from-r' : 'from-l');
        return true;
      }
    });
  }
  const sheetOpen = () =>!!$m('sheetRoot').querySelector('.m-sheet.is-open');
  // вопросы из app.js (подтверждения, выбор при конфликте синхронизации) — тем же листом снизу
  window.dialog = (text, buttons) => new Promise(resolve => {
    const done = v => { dialogResolve = null; resolve(v); };
    dialogResolve = v => { $m('sheetRoot').innerHTML = ''; done(v); };
    sheet({ text, buttons }).then(v => { if (dialogResolve) done(v); });
  });
  const ask = (title, text, ok, danger = true) => sheet({ title, text, buttons: [{ label: ok, value: true, cls: danger ? 'danger-btn' : 'cta' }, { label: 'Отмена', value: false, cls: 'secondary' }] }).then(v => v === true);

  /* ---------- экраны: новый въезжает справа, «назад» — обратно; кнопка «Назад» телефона работает так же ---------- */
  const stack = [];
  let ignorePop = 0;
  /* сколько записей истории добавлено поверх начальной (нашими экранами и app.js). По нему «к началу раздела»
     отматывает ровно свои шаги и никогда не уводит со страницы приложения */
  let hist = 0;
  const pushStateOrig = history.pushState.bind(history);
  history.pushState = (s, t, u) => { hist++; return pushStateOrig(s, t, u); };
  /* history.go() срабатывает не сразу: пока идёт отмотка, новые записи откладываем, иначе шаги перепутаются */
  let rewinding = false, rwTimer = 0;
  const afterRw = [];
  const whenReady = fn => { if (rewinding) afterRw.push(fn); else fn(); };
  const rwDone = () => { if (!rewinding) return; rewinding = false; clearTimeout(rwTimer); afterRw.splice(0).forEach(f => f()); };
  let mountingRoot = false; // корень раздела рисуется без стрелки «назад» (см. head)
  function mount(scr) {
    const snap = scr.el.firstChild ? morphSnap(scr.el) : null;
    const fl = scr.el.firstChild ? flipSnap(scr.el, scr.el) : null;
    if (fl) scr.el.classList.remove('is-enter', 'is-enter-push'); // перерисовка во время появления: второй раз не выплывать
    mountingRoot = !!scr.root;
    try { scr.el.innerHTML = scr.html(); } finally { mountingRoot = false; }
    // старый вид ставим сразу, до первых замеров (fitAll): браузер должен впервые увидеть элемент именно в старом виде
    const moves = morphRun(scr.el, snap);
    wireHead(scr);
    fitAll(scr.el);
    if (scr.after) scr.after(scr);
    morphGo(moves);
    // прокрутку возвращаем только теперь: она заставляет браузер посчитать стили, и если сделать это раньше
    // morphRun, переходу «от старого вида к новому» не от чего будет идти
    if (scr.keepY != null) { scr.el.scrollTop = scr.keepY; scr.keepY = null; }
    flipPlay(scr.el, scr.el, fl);
  }
  /* перерисовка без скачков. Экран рисуется заново целиком, поэтому CSS-переходам не от чего идти.
     У элементов с data-mk (столбик, полоса, точка графика, подложка вкладок) запоминаем вид до перерисовки,
     ставим его новому элементу и отпускаем — CSS плавно ведёт к новому виду.
     Числа с data-num досчитываются от прежнего значения к новому (формат — data-fmt). */
  // фишки фильтров тоже «перетекают»: выбранная плавно темнеет, прежняя светлеет
  const MK_SEL = '[data-mk], .m-chip[data-v]';
  const mkOf = e => e.dataset.mk || (e.dataset.v != null ? 'chip|' + (e.dataset.act || '') + '|' + e.dataset.v : '');
  function morphSnap(root) {
    const m = new Map();
    root.querySelectorAll(MK_SEL).forEach(e => m.set(mkOf(e), { st: e.getAttribute('style') || '', cl: e.getAttribute('class') || '', n: e.dataset.num }));
    return m;
  }
  function morphRun(root, snap) {
    const moves = [];
    if (!snap || !snap.size || reduce()) return moves;
    root.querySelectorAll(MK_SEL).forEach(e => {
      const o = snap.get(mkOf(e));
      if (!o) return;
      const st = e.getAttribute('style') || '', cl = e.getAttribute('class') || '';
      if (o.st !== st || o.cl !== cl) { moves.push([e, st, cl]); e.setAttribute('style', o.st); e.setAttribute('class', o.cl); }
      if (e.dataset.num != null && o.n != null && o.n !== e.dataset.num) countTo(e, +o.n, +e.dataset.num);
    });
    return moves;
  }
  function morphGo(moves) {
    if (!moves.length) return;
    // браузер должен «увидеть» старый вид каждого элемента (и подложки вкладок — она в ::before), иначе переходу не от чего идти
    moves.forEach(([e]) => { getComputedStyle(e).getPropertyValue('opacity'); if (e.classList.contains('m-tabs')) getComputedStyle(e, '::before').getPropertyValue('transform'); });
    moves.forEach(([e, st, cl]) => { if (st) e.setAttribute('style', st); else e.removeAttribute('style'); e.setAttribute('class', cl); });
  }
  const NUMF = { m: v => (v < 0 ? '−' : '') + money(Math.abs(v)), s: v => (v > 0 ? '+' : v < 0 ? '−' : '') + money(Math.abs(v)), k: v => kShort(v) };
  function countTo(e, from, to) {
    const f = NUMF[e.dataset.fmt || 'm'], end = e.textContent, t0 = performance.now(), dur = 560;
    if (!f || !isFinite(from) || !isFinite(to)) return;
    let done = false;
    const fin = () => { if (done) return; done = true; e.textContent = end; };
    const step = now => {
      if (done) return;
      const p = Math.min(1, (now - t0) / dur), k = p >= 1 ? 1 : 1 - Math.pow(2, -10 * p);
      if (p >= 1) return fin();
      e.textContent = f(Math.round(from + (to - from) * k));
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    setTimeout(fin, dur + 80); // в фоне кадры не идут — итог всё равно встанет
  }

  /* ---------- плавные перестановки (FLIP) ----------
     Экран и списки рисуются заново целиком, поэтому без этого строки при фильтре, поиске, раскрытии просто прыгают.
     До перерисовки запоминаем, где стоял каждый элемент (по ключу: действие + номер записи), после — ставим его
     в старое место и отпускаем в новое. Новые элементы проявляются снизу, плашки плавно меняют высоту. */
  const FLIP_SEL = '.m-title, .m-plate, .m-row, .m-chip, .m-fig, .m-tile, .m-act4, .m-label, .m-empty, .m-more-btn, .m-nt-day, .m-search, .m-findrow, .m-note';
  const FLIP_EASE = 'cubic-bezier(.2, .8, .2, 1)';
  function flipKeys(root) {
    const seen = new Map(), out = new Map();
    root.querySelectorAll(FLIP_SEL).forEach(e => {
      if (e.closest('.m-dock, .m-head')) return;
      const d = e.dataset, g = e.classList.contains('m-plate') ? 'p' : e.classList[0];
      const k = g === 'p' ? 'p' : g + '|' + (d.act || '') + '|' + (d.a || '') + '|' + (d.id ?? d.v ?? d.k ?? d.i ?? (d.act ? '' : e.textContent.trim().slice(0, 32)));
      const n = (seen.get(k) || 0) + 1;
      seen.set(k, n);
      out.set(k + '#' + n, e);
    });
    return out;
  }
  function flipSnap(root, sc) {
    if (reduce() || !sc) return null;
    const base = sc.getBoundingClientRect().top - sc.scrollTop, m = new Map();
    flipKeys(root).forEach((e, k) => { const r = e.getBoundingClientRect(); if (r.width) m.set(k, { x: r.left, y: r.top - base, h: r.height }); });
    return m;
  }
  function flipPlay(root, sc, old) {
    if (!old || !old.size || reduce() || document.hidden) return;
    const sr = sc.getBoundingClientRect(), base = sr.top - sc.scrollTop, top0 = sc.scrollTop - 150, bot0 = sc.scrollTop + sr.height + 150;
    const cur = [], fresh = [];
    flipKeys(root).forEach((e, k) => {
      if (e.closest('.from-r, .from-l, .is-fwd, .is-bwd')) return; // вкладка/шаг и так въезжает целиком — второе движение не нужно
      const r = e.getBoundingClientRect();
      if (!r.width) return;
      const y = r.top - base;
      if (y > bot0 || y + r.height < top0) return; // за краем экрана двигать нечего
      const o = old.get(k);
      if (o) cur.push({ e, dx: o.x - r.left, dy: o.y - y, oh: o.h, h: r.height });
      else fresh.push(e);
    });
    // строка внутри плашки двигается вместе с плашкой: ей добавляем только свой сдвиг относительно плашки
    const byEl = new Map(cur.map(c => [c.e, c]));
    cur.forEach(c => {
      const p = c.e.parentElement && c.e.parentElement.closest('.m-plate'), pc = p && byEl.get(p);
      const dx = c.dx - (pc ? pc.dx : 0), dy = c.dy - (pc ? pc.dy : 0);
      const isP = c.e.classList.contains('m-plate');
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) c.e.animate([{ transform: `translate(${isP ? 0 : dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 420, easing: FLIP_EASE });
      if (isP && Math.abs(c.oh - c.h) > 2) {
        c.e.style.overflow = 'hidden';
        const a = c.e.animate([{ height: c.oh + 'px' }, { height: c.h + 'px' }], { duration: 420, easing: FLIP_EASE });
        a.onfinish = a.oncancel = () => { c.e.style.overflow = ''; };
      }
    });
    // новое: только «верхний» новый элемент (плашка целиком, а не каждая её строка), и не там, где уже едет вкладка
    let n = 0;
    fresh.forEach(e => {
      if (fresh.some(f => f !== e && f.contains(e))) return;
      e.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 340, delay: 40 + Math.min(n++, 8) * 28, easing: FLIP_EASE, fill: 'backwards' });
    });
  }
  /* заменить список на месте (поиск, фильтр) — с плавной перестановкой */
  function swap(el, html) {
    if (!el) return;
    const sc = el.closest('.m-screen') || el, snap = flipSnap(el, sc);
    el.innerHTML = html;
    fitAll(el);
    flipPlay(el, sc, snap);
  }

  /* ---------- появление экрана: содержимое мягко выплывает по очереди, крупные суммы набегают ---------- */
  function enterFx(scr, pushed) {
    if (reduce()) return;
    const body = scr.el.querySelector(':scope > .m-body');
    if (body) {
      [...body.children].forEach((c, i) => c.style.setProperty('--ei', Math.min(i, 9)));
      scr.el.classList.add(pushed ? 'is-enter-push' : 'is-enter');
      setTimeout(() => scr.el.classList.remove('is-enter', 'is-enter-push'), 1200);
    }
    countIn(scr.el, pushed ? 260 : 120);
  }
  function countIn(root, delay) {
    if (reduce()) return;
    root.querySelectorAll('.m-fig b, .m-hero-num, .m-fn-big, .m-review-total b').forEach(e => {
      if (e.children.length || e.dataset.counted) return;
      const end = e.textContent, m = end.trim().match(/^([−-])?([\d\s]+?)(\s?₽)?$/);
      if (!m) return;
      const v = +m[2].replace(/\D/g, '');
      if (!isFinite(v) || v < 3) return;
      const sign = m[1] || '', f = m[3] ? x => sign + money(x) : x => sign + x;
      e.dataset.counted = '1';
      const dur = 760;
      let t0 = 0, done = false;
      const fin = () => { if (!done) { done = true; e.textContent = end; } };
      const step = now => {
        if (done) return;
        if (!t0) t0 = now;
        const p = Math.min(1, (now - t0) / dur);
        if (p >= 1) return fin();
        e.textContent = f(Math.round(v * (1 - Math.pow(2, -10 * p))));
        requestAnimationFrame(step);
      };
      e.textContent = f(0);
      setTimeout(() => requestAnimationFrame(step), delay);
      setTimeout(fin, delay + dur + 120);
    });
  }
  function makeScreen(opts) {
    const el = document.createElement('section');
    el.className = 'm-screen';
    return Object.assign({ el, nav: true, dirty: false }, opts);
  }
  function push(opts) {
    const scr = makeScreen(opts), prev = stack[stack.length - 1];
    stack.push(scr);
    scr.el.classList.add('is-next');
    $m('stack').appendChild(scr.el); // сначала на страницу, потом содержимое: размеры нужны для подгонки сумм
    mount(scr);
    enterFx(scr, true);
    setNav(scr.nav);
    // экран-окно в историю не пишем: «Назад» для окон обрабатывает сам app.js (закрывает окно и возвращает запись)
    if (!scr.noHistory) whenReady(() => { try { history.pushState({ m: stack.length }, ''); } catch (e) {} });
    scr.el.getBoundingClientRect();
    later(() => { scr.el.classList.remove('is-next'); if (prev) prev.el.classList.add('is-behind'); });
    if (scr.focus) setTimeout(() => { const f = scr.el.querySelector(scr.focus); if (f) f.focus({ preventScroll: true }); }, reduce() ? 0 : 360);
    return scr;
  }
  /* убрать верхний экран (историю браузера уже сдвинули) */
  function popNow() {
    if (stack.length < 2) return;
    const top = stack.pop(), prev = stack[stack.length - 1];
    if (top.onPop) top.onPop(top);
    top.el.classList.add('is-leaving');
    prev.el.classList.remove('is-behind');
    const gone = () => top.el.remove();
    top.el.addEventListener('transitionend', e => { if (e.target === top.el) gone(); }, { once: true });
    setTimeout(gone, 520);
    setNav(prev.nav);
    if (prev.dirty) redraw(prev);
    if (prev.resume) prev.resume(prev);
  }
  /* наша стрелка «назад» — то же, что кнопка «Назад» телефона */
  const back = () => { if (stack.length > 1) history.back(); };
  /* убрать запись истории без перехода (окно закрылось само — например, после «Сохранить») */
  const dropEntry = () => whenReady(() => {
    if (hist <= 0) return;
    rewinding = true; ignorePop++; hist--; history.back();
    rwTimer = setTimeout(() => { ignorePop = 0; rwDone(); }, 800);
  });
  /* «Назад» телефона и жест. Событие приходит сюда из mobile-boot.js раньше, чем его увидел бы app.js */
  window.__mPop = () => {
    // в уже открытом приложении открыли ссылку из QR-кода: браузер только дописал её к адресу — это не «назад»
    if (/pair=/.test(location.hash)) {
      const h = location.hash;
      try { history.replaceState({ m: stack.length }, '', location.pathname + location.search); } catch (e) {}
      hist++;
      return openPairLink(h);
    }
    if (ignorePop) { ignorePop--; if (!ignorePop) rwDone(); return; }
    hist = Math.max(0, hist - 1);
    if (sheetOpen() && sheet.close) { sheet.close(); try { history.pushState({ m: stack.length }, ''); } catch (e) {} return; }
    const t = stack[stack.length - 1];
    if (t && t.stepBack && t.stepBack()) { try { history.pushState({ m: stack.length }, ''); } catch (e) {} return; } // сценарий: на шаг назад
    if (t && t.host) { t.byHistory = true; t.host.close(); return; } // экран уберёт движок окон, когда окно закроется
    popNow();
  };
  window.navigate = (r, fromHistory) => { if (!fromHistory) goRoute(r); };

  function setNav(on) { document.body.classList.toggle('no-nav', !on); }

  /* перерисовать экран на месте, не теряя прокрутку и не сбивая ввод */
  function redraw(scr) {
    scr.dirty = false;
    if (scr.static) { if (scr.refresh) scr.refresh(scr); return; }
    const ae = document.activeElement;
    if (ae && scr.el.contains(ae) && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) { scr.dirty = true; if (scr.soft) scr.soft(scr); return; }
    const y = scr.el.scrollTop;
    scr.keepY = y;
    mount(scr);
    scr.el.scrollTop = y;
  }
  // данные изменились (синхронизация, сохранение) — app.js зовёт render(): обновляем открытые экраны
  window.render = () => {
    stack.forEach((s, i) => { if (i === stack.length - 1) redraw(s); else s.dirty = true; });
    mBell();
  };
  const top = () => stack[stack.length - 1];

  /* шапка: у верха прозрачная, при прокрутке — матовое стекло, заголовок переезжает в неё */
  function wireHead(scr) {
    const head = scr.el.querySelector('.m-head'), title = scr.el.querySelector('.m-title');
    if (!head) return;
    const upd = () => {
      const y = scr.el.scrollTop;
      head.classList.toggle('is-stuck', y > 4);
      if (title) head.classList.toggle('is-titled', y > title.offsetTop + title.offsetHeight - head.offsetHeight - 8);
      else head.classList.add('is-titled');
    };
    scr.upd = upd; // после перерисовки шапка новая — слушатель зовёт всегда свежий upd
    if (!scr.wired) { scr.el.addEventListener('scroll', () => scr.upd(), { passive: true }); scr.wired = true; }
    upd();
  }

  /* длинная сумма не обрезается и не переносится, а уменьшается до ширины места */
  function fit(e) {
    e.style.fontSize = '';
    if (e.scrollWidth <= e.clientWidth + 1) return;
    const fs = parseFloat(getComputedStyle(e).fontSize);
    e.style.fontSize = Math.max(13, Math.floor(fs * e.clientWidth / e.scrollWidth) - 1) + 'px';
  }
  const fitAll = root => (root || document).querySelectorAll('[data-fit]').forEach(fit);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => fitAll());
  window.addEventListener('resize', () => fitAll(), { passive: true });

  /* ---------- детали разметки ---------- */
  const chev = () => ic('chevronRight', 'm-chev');
  const head = ({ back: b = false, title = '', right = '' } = {}) => `<header class="m-head">
    <div class="m-head-side">${b && !mountingRoot ? `<button class="m-icon-btn" data-act="back" aria-label="Назад">${ic('chevronLeft')}</button>` : ''}</div>
    <div class="m-head-title">${esc(title)}</div>
    <div class="m-head-side">${right}</div></header>`;
  const titleBlock = (h, p) => `<div class="m-title"><h1>${esc(h)}</h1>${p ? `<p>${esc(p)}</p>` : ''}</div>`;
  const label = (t, extra = '') => `<div class="m-label"><span>${esc(t)}</span>${extra}</div>`;
  const attrs = (act, args) => act ? ` data-act="${act}"${Object.entries(args || {}).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('')}` : '';
  /* строка плашки. act — что делает нажатие (data-act), args — его данные (data-*) */
  // номер телефона не разрывается переносом посередине
  const noBreakNums = s => String(s).replace(/\+?\d[\d \-()]{6,}\d/g, m => m.replace(/ /g, ' ').replace(/-/g, '‑'))
    .replace(/(\d) (?=\d{3}(?!\d))/g, '$1 ').replace(/(\d) ₽/g, '$1 ₽').replace(/ ([#№])( ?)(\d)/g, (m, s, sp, n) => ' ' + s + (sp ? ' ' : '') + n); // суммы «60 000 ₽» не рвутся на две строки
  function row({ icon = '', title, sub = '', meta = '', end = null, endSub = '', endHtml = '', bad = false, good = false, count = null, act = '', args = {}, unread = false, chevron = true, dim = false, cls = '' }) {
    const tag = act ? 'button' : 'div';
    title = noBreakNums(title); sub = noBreakNums(sub); if (end != null) end = noBreakNums(end); endSub = noBreakNums(endSub);
    return `<${tag} class="m-row${icon ? ' has-ic' : ''}${cls ? ' ' + cls : ''}"${act ? ' type="button"' : ''}${attrs(act, args)}>
      ${icon ? `<span class="m-row-ic">${icon}</span>` : ''}
      <span class="m-row-main"><b${dim ? ' class="is-empty"' : ''}>${unread ? '<i class="m-unread" aria-label="Новое"></i>' : ''}${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}${meta ? `<small class="m-row-meta">${esc(meta)}</small>` : ''}</span>
      ${end != null ? `<span class="m-row-end${bad ? ' is-bad' : good ? ' is-good' : ''}"><b>${esc(end)}</b>${endSub ? `<small>${esc(endSub)}</small>` : ''}</span>` : ''}${endHtml}
      ${count != null ? `<em class="m-count">${esc(String(count))}</em>` : ''}
      ${act && chevron ? chev() : ''}</${tag}>`;
  }
  const empty = (icon, title, text, btn = '') => `<div class="m-empty">${ic(icon)}<b>${esc(title)}</b><p>${esc(text)}</p>${btn}</div>`;
  const tile = (icon, title, sub, act, args, extra = '') => `<button class="m-tile${extra}" type="button"${attrs(act, args)}>${ic(icon)}<span><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span></button>`;
  /* вкладки раздела: key — что хранит выбор в ui экрана */
  const tabs = (list, cur, act) => `<div class="m-tabs" data-mk="tabs:${act}" style="--n:${list.length};--i:${Math.max(0, list.findIndex(t => t[0] === cur))}">${list.map(([k, t]) => `<button type="button" class="${k === cur ? 'is-on' : ''}" data-act="${act}" data-v="${esc(k)}">${esc(t)}</button>`).join('')}</div>`;
  const chips = (list, cur, act) => `<div class="m-chips">${list.map(([k, t, n]) => `<button type="button" class="m-chip${k === cur ? ' is-on' : ''}" data-act="${act}" data-v="${esc(k)}">${esc(t)}${n != null ? ` <i>${n}</i>` : ''}</button>`).join('')}</div>`;
  const search = (id, value, ph) => `<label class="m-search">${ic('search')}<input class="m-input" id="${id}" type="search" value="${esc(value || '')}" placeholder="${esc(ph)}" enterkeyhint="search" autocomplete="off"></label>`;
  /* длинные списки: первые строки и кнопка «Показать ещё» — учёт рассчитан и на компании с тысячами записей */
  const MORE = {}, PAGE = 40;
  const page = (key, list) => { const n = MORE[key] || PAGE; return { items: list.slice(0, n), rest: Math.max(0, list.length - n) }; };
  const moreBtn = (key, rest) => (rest ? `<button type="button" class="m-more-btn" data-act="more" data-k="${esc(key)}">${rest > PAGE ? `Показать ещё ${PAGE}<small>осталось ${rest}</small>` : `Показать оставшиеся ${rest}`}</button>` : '');
  const paged = (key, list, rowFn) => { const p = page(key, list); return plate(p.items.map(rowFn).join('')) + moreBtn(key, p.rest); };
  const resetMore = (...keys) => keys.forEach(k => Object.keys(MORE).forEach(m => { if (m === k || m.startsWith(k + ':')) delete MORE[m]; }));
  // поиск появляется, когда записей становится заметно больше, чем помещается на экран
  const SEARCH_FROM = 6;
  const plate = inner => `<div class="m-plate">${inner}</div>`;
  const gap = () => '<div class="m-gap"></div>';
  /* логотипы площадок и кассы — те же картинки, что в компьютерной версии (icons/mp) */
  const MP_CLS = { market: 'mk', ozon: 'oz', wb: 'wb', avito: 'av', atol: 'kk' };
  const mpLogo = src => (MP_CLS[src] ? `<span class="${MP_CLS[src]}-logo m-mp" aria-hidden="true"></span>` : '');
  const platSrc = p => { const s = String(p || '').toLowerCase(); return /маркет|yandex|market/.test(s) ? 'market' : /ozon|озон/.test(s) ? 'ozon' : /wildberr|^wb\b|^вб\b/.test(s) ? 'wb' : /авито|avito/.test(s) ? 'avito' : ''; };
  const mpOfBuild = b => (b.market ? 'market' : b.ozon ? 'ozon' : b.wb ? 'wb' : b.avito ? 'avito' : platSrc(b.platform));
  const dayOf = v => (v ? fmtDay(v) : '');

  /* колокольчик в шапке: число новых уведомлений, точка — если есть вопросы без ответа */
  function bellHtml() {
    const n = unreadCount(), tasks = n ? 0 : inboxTasks().length;
    const dot = n ? `<span class="m-dot">${n > 99 ? '99+' : n}</span>` : tasks ? '<span class="m-dot is-dot"></span>' : '';
    return `<button class="m-icon-btn m-bell" data-act="bell" aria-label="${n ? `Уведомления: новых ${n}` : 'Уведомления'}">${ic('bell')}${dot}</button>`;
  }
  function mBell() { document.querySelectorAll('.m-bell').forEach(b => { b.outerHTML = bellHtml(); }); }
  window.updateBell = mBell;
  const rootHead = title => head({ title, right: bellHtml() });

  /* ---------- действие компьютерной версии по имени (открыть карточку, форму, окно) ---------- */
  function act(name, d = {}) {
    // у этих действий на телефоне свои пошаговые сценарии (ниже, «Сценарии по шагам»)
    const own = { 'stock-add': () => stockAddFlow(d.cat), 'stock-edit': () => stockAddFlow('', +d.id),'wh-writeoff': () => writeoffFlow(), 'wh-inventory': () => inventoryFlow(), 'wh-move': () => moveFlow(), 'mv-new': () => moveFlow(d.id ? +d.id : 0),
      'pend-all': () => pendFlow(pendingBuys().map(x => x.id)), 'pend-open': () => pendFlow([+d.id]),
      'op-new': () => opQuick('', d.type), // расход, доход, перевод — одним экраном быстрой записи
      ...(data.ops.some(o => o.id === String(d.id)) ? { 'op-open': () => opQuick(String(d.id)) } : {}), // автооперации открывают свою запись (продажу, закупку)
      'cli-open': () => (findClient(+d.id) ? push(cliScreen(+d.id)) : mToast('Клиента уже нет в базе')), 'cli-new': () => push(cliEdit(0)),
      'parts-sell': () => partsSaleFlow(+d.id || 0), 'pl-new': () => priceListFlow(0), 'pl-open': () => priceListFlow(+d.id),
      'bi-new': () => buyinFlow(0), 'bik-new-pc': () => buyinFlow(0, { kind: 'pc' }), 'bik-new-parts': () => buyinFlow(0, { kind: 'parts' }), 'bik-new-trade': () => buyinFlow(0, { kind: 'pc', method: 'tradein' }),
      'bi-reopen': () => { const t = findBuyin(+d.id); if (!t) return; t.status = 'eval'; t.doneAt = ''; save(); render(); buyinFlow(t.id); },
      // оценка, которую клиент ещё обдумывает, — по шагам; выкупленная или отказ — карточкой компьютера
      ...((findBuyin(+d.id) || {}).status === 'eval' ? { 'bi-open': () => buyinFlow(+d.id) } : {}) }[name];
    if (own) return own();
    const fn = actions[name];
    if (!fn) return mToast('Это действие пока недоступно');
    const el = document.createElement('button');
    Object.entries(d).forEach(([k, v]) => { el.dataset[k] = v; });
    try { fn(el, { target: el, preventDefault() {}, stopPropagation() {} }); }
    catch (err) { console.error(err); mToast('Не получилось открыть. Попробуйте ещё раз'); }
  }

  /* =====================================================================================
     ДВИЖОК ОКОН: окно компьютерной версии (форма, карточка, выбор из каталога, календарь,
     обратная связь) показывается отдельным экраном телефона.
     ===================================================================================== */
  const HOSTS = [
    { id: 'modalRoot', el: () => $m('modalRoot'), box: () => $m('modalRoot').querySelector('.modal-back:not(.closing) > .modal'), close: () => closeModal() },
    { id: 'pickerRoot', el: () => $m('pickerRoot'), box: () => $m('pickerRoot').querySelector('.picker-back:not(.closing) > *'), close: () => closePicker() },
    { id: 'fb', el: () => document.querySelector('.fb-root'), box: () => { const r = document.querySelector('.fb-root'); return r && r.querySelector('.modal-back:not(.closing) > .modal'); }, close: () => { const b = document.querySelector('.fb-root [data-fb="close"], .fb-root .fb-close, .fb-root .close'); if (b) b.click(); else { const r = document.querySelector('.fb-root'); if (r) r.remove(); } } }
  ];
  HOSTS.forEach(h => { h.scr = null; });
  let syncQueued = false;
  function hostSync() {
    syncQueued = false;
    HOSTS.forEach(h => {
      if (h.mute) return; // окно заполняет пошаговый сценарий — своего экрана ему не нужно
      const box = h.box();
      if (box && !h.scr) openHost(h, box);
      else if (!box && h.scr) closeHost(h);
      else if (box && h.scr) refreshHost(h, box);
    });
  }
  const queueSync = () => { if (!syncQueued) { syncQueued = true; Promise.resolve().then(hostSync); } };
  const hostMo = new MutationObserver(queueSync);
  hostMo.observe($m('modalRoot'), { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
  hostMo.observe($m('pickerRoot'), { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  new MutationObserver(queueSync).observe(document.body, { childList: true });
  const boxTitle = box => {
    // карточка продажи у app.js всегда «Детали сборки» — у комплектующих, проданных отдельно, своё название
    if (box.querySelector('[data-form="sale"]')) { const b = findBuild(currentSaleId); if (b && b.kind === 'parts') return 'Продажа комплектующих'; }
    const h = box.querySelector('.modal-head h2, h2, .picker-head b, .picker h3, h3'); return h ? h.textContent.trim() : '';
  };
  const saleParts = box => { const sf = box.querySelector('[data-form="sale"]'), b = sf && findBuild(currentSaleId); return !!(b && b.kind === 'parts'); };

  function openHost(h, box) {
    // редактор шаблона app.js никогда не показываем формой: только пошаговым сценарием tplFlow
    if (h === HOSTS[0] && box.querySelector('#tplName, [data-form="tplpart"]')) {
      h.mute = true;
      if (!tplOn) { const p = tplEdit ? JSON.parse(JSON.stringify(tplEdit)) : null; later(() => tplFlow(p && p.id && data.templates.some(x => x.id === p.id) ? p.id : 0, p)); }
      return;
    }
    // так же продажа комплектующих и прайс-лист: если окно app.js открылось в обход сценария — заменяем сценарием
    const raw = h === HOSTS[0] && (box.querySelector('#psQuery') ? () => partsSaleFlow(0)
      : box.querySelector('#plName') ? (pid => () => priceListFlow(data.priceLists.some(x => x.id === pid) ? pid : 0))(plEdit && plEdit.id) : null);
    if (raw) { deskDrop(); later(raw); return; }
    const scr = push({
      nav: false, static: true, host: h,
      html: () => head({ back: true, title: boxTitle(box) || 'Окно' }) + `<div class="m-wiz" hidden></div><div class="m-body m-host"></div>`,
      after: s => { s.el.querySelector('.m-host').appendChild(h.el()); }
    });
    // окно обратной связи закрывается само (класс closing, потом удаление) уже внутри экрана — следим за ним здесь
    if (h.id === 'fb') {
      const hostBox = scr.el.querySelector('.m-host');
      scr.mo = new MutationObserver(queueSync);
      scr.mo.observe(hostBox, { childList: true });
      scr.mo.observe(h.el(), { subtree: true, attributes: true, attributeFilter: ['class'] });
    }
    h.scr = scr;
    h.title = boxTitle(box);
    const t = scr.el.querySelector('.m-head-title'); if (t) t.parentElement.classList.add('is-titled');
    scr.el.querySelector('.m-head').classList.add('is-titled');
    if (h.id !== 'fb') wizStart(scr, box); // у окон выбора по шагам идут только формы «Своя модель»
    later(() => { const f = box.querySelector('input:not([type=hidden]):not([type=checkbox]), textarea'); if (f && !scr.wiz && !box.querySelector('.detail-list')) f.focus({ preventScroll: true }); });
  }
  function refreshHost(h, box) {
    const t = boxTitle(box);
    const el = h.scr.el.querySelector('.m-head-title');
    if (el && t && el.textContent !== t) el.textContent = t;
    if (h.id !== 'fb') {
      if (t !== h.title) { h.title = t; wizStart(h.scr, box); } // в том же окне открылась другая форма
      else if (h.scr.wiz) wizRefresh(h.scr);
    }
  }
  function closeHost(h) {
    const scr = h.scr; h.scr = null;
    if (scr.mo) { scr.mo.disconnect(); scr.mo = null; }
    const el = h.el();
    if (el && h.id !== 'fb') $m('deskHome').appendChild(el);
    const i = stack.indexOf(scr);
    if (i < 0) return;
    if (i === stack.length - 1) { popNow(); if (!scr.byHistory) dropEntry(); } // окно закрылось само — убираем и его запись в истории
    else { stack.splice(i, 1); scr.el.remove(); }
  }

  /* ---------- пошаговый ввод для простых форм ----------
     Форма простая, если в ней только поля (выбор, число, текст, дата, флажок) и кнопки внизу.
     Новая запись — шаги по одному полю, в конце «Проверьте и сохраните».
     Существующая — сразу список строк «поле — значение»; нажатие на строку открывает это поле. */
  const inHidden = (el, box) => { for (let n = el; n && n !== box; n = n.parentElement) if (n.hidden || n.style.display === 'none' || n.classList.contains('m-hid') || n.classList.contains('hidden')) return true; return false; };
  function fieldInfo(f, box) {
    const lab = f.querySelector(':scope > label, label');
    const name = lab ? lab.textContent.replace(/\s+/g, ' ').trim() : '';
    const date = f.querySelector('input[type=hidden] + .date-btn');
    if (date) { const inp = $m(date.dataset.for); return inp ? { kind: 'date', el: inp, btn: date, name, key: inp.id } : null; }
    const ctrls = [...f.querySelectorAll('input:not([type=hidden]), select, textarea')].filter(c => !inHidden(c, box) || c.tagName === 'SELECT');
    // выбор кнопками внутри поля (значок категории, вид точки): скрытое поле + несколько кнопок одного действия
    const grp = !ctrls.length && optGroup(f, box);
    if (grp) return { kind: 'seg', el: f, opts: grp, name: name || 'Выберите вариант', key: 'grp-' + grp[0].dataset.action };
    if (ctrls.length !== 1) return ctrls.length ? 'complex' : null;
    const c = ctrls[0];
    if (c.type === 'file' || c.type === 'radio') return 'complex';
    const key = c.id || name;
    if (/^(month|time|date|week)$/.test(c.type)) return { kind: 'native', el: c, name, key };
    if (c.tagName === 'SELECT') return { kind: 'select', el: c, name, key };
    if (c.tagName === 'TEXTAREA') return { kind: 'text', el: c, name, key, multi: true };
    if (c.type === 'checkbox') return { kind: 'check', el: c, name: name || (c.closest('label') || {}).textContent || '', key };
    if (c.type === 'number' || /decimal|numeric/.test(c.inputMode || c.getAttribute('inputmode') || '')) return { kind: 'num', el: c, name, key, decimal: c.inputMode === 'decimal' || c.getAttribute('inputmode') === 'decimal' || c.step === 'any' || c.step === '0.01' };
    if (/^(text|tel|email|search|url|password)$/.test(c.type)) return { kind: 'text', el: c, name, key };
    return 'complex';
  }
  const DANGER = '.danger-btn, [data-action$="-del"], [data-action$="-delete"], [data-action="stock-delete"]';
  /* подсказки внутри формы (кнопка в пояснении: «платите по займу?») — не мешают шагам, показываются на экране проверки */
  const HELPER = '.notice, .m-hint, .m-lead, .hint, p, small';
  // служебные места окна: шапка, низ с кнопками (у окон выбора из каталога — свои классы)
  const CHROME = '.m-foot, .btn-row, .modal-head, .m-more, .dialog-actions, .seg, .picker-head, .pick-actions';
  const isOn = o => o.matches('.active, .on, [aria-pressed="true"]');
  function optGroup(f, box) {
    if (!f.querySelector('input[type=hidden]')) return null;
    const bs = [...f.querySelectorAll('button[data-action]')].filter(b => b.dataset.action !== 'date-open' && !inHidden(b, box));
    return bs.length >= 2 && bs.every(b => b.dataset.action === bs[0].dataset.action) ? bs : null;
  }
  // подпись над переключателем: ближайший заголовок перед ним (скрытые поля пропускаем)
  function segName(f) {
    let p = f.previousElementSibling;
    while (p && p.matches('input[type=hidden]')) p = p.previousElementSibling;
    return p && p.matches('label, small, .m-gh, .cat-title') ? p.textContent.trim() : '';
  }
  function wizScan(box) {
    const parts = [...box.querySelectorAll('.field, .seg, .switch-row')].filter(f => !inHidden(f, box) && !f.parentElement.closest('.field, .seg, .switch-row'));
    if (!parts.length) return null;
    const items = [];
    for (const f of parts) {
      if (f.matches('.seg')) {
        const opts = [...f.querySelectorAll('button[data-action]')];
        if (opts.length < 2) return null;
        items.push({ kind: 'seg', el: f, opts, key: 'seg' + items.length, name: f.getAttribute('aria-label') || segName(f) || 'Выберите вариант' });
      } else if (f.matches('.switch-row')) {
        const c = f.querySelector('input[type=checkbox]');
        if (!c) return null;
        items.push({ kind: 'check', el: c, key: c.id || c.dataset.setting || 'chk' + items.length, name: (f.querySelector('b') || f).textContent.replace(/\s+/g, ' ').trim() });
      } else { const it = fieldInfo(f, box); if (it === 'complex') return null; if (it) items.push(it); }
    }
    const opt = new Set(items.filter(i => i.kind === 'seg').flatMap(i => i.opts));
    const extra = [...box.querySelectorAll('[data-action]')].filter(b => !b.closest(CHROME) && !opt.has(b) && b.dataset.action !== 'date-open' && !inHidden(b, box));
    const helpers = extra.filter(b => b.closest(HELPER));
    // отдельная кнопка прямо в окне («Выплатить» в карточке сотрудника) — кнопкой на экране проверки
    const loose = extra.filter(b => !helpers.includes(b) && b.tagName === 'BUTTON' && b.parentElement === box);
    if (extra.length > helpers.length + loose.length || box.querySelector('table, [data-inv], #biRows, .m-rows button, .picker, .gen-list') || box.matches('.picker:not(.my-form)')) return null;
    const primary = [...box.querySelectorAll('.m-foot .cta, .btn-row .cta, .pick-actions .cta, button.cta')].find(b => !inHidden(b, box));
    const edit = !!box.querySelector(DANGER);
    if (!primary || !items.some(i => i.kind !== 'check' && i.kind !== 'seg') || (items.length > 16 && !edit)) return null;
    return { items, primary, helpers, loose };
  }
  const monthText = v => { const [y, m] = String(v).split('-'); return y && m ? new Intl.DateTimeFormat('ru', { month: 'long', year: 'numeric' }).format(new Date(+y, +m - 1, 1)).replace(/\s*г\.$/, '') : v; };
  const optTitle = o => { const b = o.querySelector('b'); return (b ? b.textContent : o.textContent).replace(/\s+/g, ' ').trim(); };
  const valText = it => {
    if (it.kind === 'seg') { const o = it.opts.find(isOn); return o ? optTitle(o) : ''; }
    if (it.kind === 'select') { const o = it.el.selectedOptions[0]; return o ? o.text.trim() : ''; }
    if (it.kind === 'date') return it.el.value ? (it.btn.querySelector('span') || it.btn).textContent.trim() : '';
    if (it.kind === 'check') return it.el.checked ? 'Да' : 'Нет';
    if (it.kind === 'native' && it.el.type === 'month') return it.el.value ? monthText(it.el.value) : '';
    if (it.el.type === 'password') return it.el.value ? '•'.repeat(Math.min(10, it.el.value.length)) : ''; // пароль на экране проверки не показываем
    return String(it.el.value || '').trim();
  };
  const unitOf = name => (/₽|руб|цена|стоимост|сумм|оклад|комисси|доставк|закупк|выкуп/i.test(name) && !/%/.test(name) ? '₽' : /%/.test(name) ? '%' : /шт|колич|остаток|в партии/i.test(name) ? 'шт.' : '');
  const cleanName = n => n.replace(/,\s*(₽|%|шт\.?)\s*$/i, '').replace(/\s*(\(|—\s*|-\s*)(необязательно|по желанию)\)?\s*$/i, '').trim();
  function setVal(it, v) {
    if (it.kind === 'seg') { const o = it.opts[+v]; if (o && !isOn(o)) o.click(); return; }
    if (it.kind === 'date') { setDateValue(it.el.id, v); return; }
    if (it.kind === 'check') { it.el.checked = !!v; it.el.dispatchEvent(new Event('change', { bubbles: true })); return; }
    it.el.value = v;
    it.el.dispatchEvent(new Event('input', { bubbles: true }));
    it.el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function wizStart(scr, box) {
    const info = wizScan(box);
    const area = scr.el.querySelector('.m-wiz'), hostEl = scr.el.querySelector('.m-host');
    scr.wiz = null;
    if (!info) { area.hidden = true; hostEl.hidden = false; return; }
    const edit = !!box.querySelector(DANGER);
    scr.wiz = { box, step: edit ? -1 : 0, edit, trail: [] };
    area.hidden = false; hostEl.hidden = true;
    // «Назад» (стрелка в шапке, кнопка на шаге, жест, кнопка телефона) — на предыдущий шаг, а не закрыть окно
    scr.stepBack = () => wizBack(scr);
    wizDraw(scr, true);
  }
  function wizBack(scr) {
    const w = scr.wiz;
    if (!w || w.busy) return false;
    if (w.fromReview) { w.fromReview = false; w.step = -1; wizDraw(scr, true, -1); return true; }
    if (!w.trail.length) return false;
    w.step = w.trail.pop(); wizDraw(scr, true, -1); return true;
  }
  function wizRefresh(scr) {
    const w = scr.wiz;
    if (!w || w.busy) return;
    const info = wizScan(w.box);
    if (!info) { scr.wiz = null; scr.el.querySelector('.m-wiz').hidden = true; scr.el.querySelector('.m-host').hidden = false; return; }
    if (w.step < 0) wizDraw(scr); // на экране проверки обновляем значения и итоги
  }
  /* шаги: все поля, кроме флажков (они видны на экране проверки) */
  const wizSteps = info => info.items.filter(it => it.kind !== 'check');
  function wizDraw(scr, moved, dir = 1) {
    const w = scr.wiz, info = wizScan(w.box), area = scr.el.querySelector('.m-wiz');
    if (!info) return;
    if (moved) stepSlide(area, dir);
    w.info = info;
    const steps = wizSteps(info);
    if (w.step >= steps.length) w.step = -1;
    const hd = scr.el.querySelector('.m-head-title');
    if (w.step < 0) { area.innerHTML = wizReview(w, info); if (hd) hd.textContent = boxTitle(w.box); }
    else {
      const it = steps[w.step];
      area.innerHTML = wizStep(w, it, w.step, steps.length);
      if (hd) hd.textContent = boxTitle(w.box);
      w.cur = it;
      if (it.kind === 'num') wizPad(area, it);
      later(() => { const f = area.querySelector('.m-wiz-input'); if (f) f.focus({ preventScroll: true }); });
    }
    fitAll(area);
    scr.el.scrollTop = 0;
  }
  function wizStep(w, it, i, n) {
    const q = cleanName(it.name) || 'Значение';
    const next = stepBtns(w.trail.length || w.fromReview ? 'wiz-back' : '', `<button class="m-btn m-btn--primary" type="button" data-act="wiz-next">${w.fromReview ? 'Готово' : 'Дальше'}</button>`, w.fromReview);
    const prog = `<div class="m-progress m-wiz-prog" aria-hidden="true">${Array.from({ length: n + 1 }, (_, k) => `<i class="${k <= i ? 'is-done' : ''}"></i>`).join('')}</div>`;
    const stepTxt = `Шаг ${i + 1} из ${n}`;
    const qBlock = `<div class="m-board"><div class="m-board-q">${esc(q)}</div><div class="m-board-hint">${stepTxt}</div></div>`;
    if (it.kind === 'seg') {
      const icons = it.opts.every(o => !optTitle(o) && o.querySelector('svg'));
      const tileIn = o => {
        if (icons) return `<span class="m-tile-svg">${o.innerHTML}</span>`; // значок из окна компьютера
        const s = o.querySelector('small');
        // «…— в меню слева» относится к компьютеру, на телефоне такого меню нет
        const sub = s ? s.textContent.trim().replace(/\s*[^.]*меню слева\.?$/, '') : '';
        return `<span><b>${esc(optTitle(o))}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>`;
      };
      const long = !icons && it.opts.some(o => o.querySelector('small')); // варианты с пояснением — списком во всю ширину
      return `<div class="m-step">${prog}<div class="m-step-main">${qBlock}<div class="m-tiles m-wiz-tiles${icons ? ' is-icons' : long ? ' is-list' : ''}">${it.opts.map((o, k) => `<button type="button" class="m-tile is-opt${isOn(o) ? ' is-on' : ''}" data-act="wiz-opt" data-v="${k}"${icons ? ` aria-label="${esc(o.getAttribute('aria-label') || '')}"` : ''}>${tileIn(o)}</button>`).join('')}</div></div><div class="m-step-foot">${next}</div></div>`;
    }
    if (it.kind === 'native') {
      return `<div class="m-step">${prog}<div class="m-step-main">${qBlock}<input class="m-input m-wiz-input" type="${esc(it.el.type)}" data-act-input="wiz-text" value="${esc(it.el.value)}"></div><div class="m-step-foot">${next}</div></div>`;
    }
    if (it.kind === 'select') {
      const opts = [...it.el.options].filter(o => !o.disabled);
      return `<div class="m-step">${prog}<div class="m-step-main">${qBlock}<div class="m-tiles m-wiz-tiles">${opts.map(o => `<button type="button" class="m-tile is-opt${o.value === it.el.value ? ' is-on' : ''}" data-act="wiz-opt" data-v="${esc(o.value)}"><span><b>${esc(o.text.trim().replace(/^—\s*|\s*—$/g, '') || 'Не указывать')}</b></span></button>`).join('')}</div></div><div class="m-step-foot">${next}</div></div>`;
    }
    if (it.kind === 'num') {
      const unit = unitOf(it.name);
      return `<div class="m-step">${prog}<div class="m-step-main m-step-num">
        <div class="m-board"><div class="m-board-q">${esc(q)}</div><div class="m-board-hint">${stepTxt}</div><div class="m-board-val" data-unit="${esc(unit)}"></div></div>
        <div>${padHtml(it.decimal || unit === '₽')}</div></div><div class="m-step-foot">${next}</div></div>`;
    }
    if (it.kind === 'date') {
      const v = it.el.value ? it.el.value.slice(0, 16) : '';
      return `<div class="m-step">${prog}<div class="m-step-main">${qBlock}<input class="m-input m-wiz-input" type="datetime-local" data-act-input="wiz-date" value="${esc(v)}">
        <div class="m-btns two m-wiz-quick"><button class="m-btn m-btn--ghost" type="button" data-act="wiz-now">Сейчас</button><button class="m-btn m-btn--ghost" type="button" data-act="wiz-clear">Не указывать</button></div></div><div class="m-step-foot">${next}</div></div>`;
    }
    const list = it.el.getAttribute('list');
    return `<div class="m-step">${prog}<div class="m-step-main">${qBlock}${it.multi ? `<textarea class="m-input m-wiz-input" data-act-input="wiz-text" rows="4" placeholder="${esc(it.el.placeholder || '')}">${esc(it.el.value)}</textarea>`
      : `<input class="m-input m-wiz-input" data-act-input="wiz-text" type="${it.el.type === 'password' ? 'password' : it.el.type === 'email' ? 'email' : it.el.type === 'tel' ? 'tel' : 'text'}" value="${esc(it.el.value)}" placeholder="${esc(it.el.placeholder || '')}"${list ? ` list="${esc(list)}"` : ''} autocomplete="off" enterkeyhint="next">`}</div><div class="m-step-foot">${next}</div></div>`;
  }
  function wizReview(w, info) {
    const rowOf = (it, k) => {
      if (it.kind === 'check') return `<label class="m-toggle"><span class="m-row-main"><b>${esc(cleanName(it.name))}</b></span><input type="checkbox" data-act-input="wiz-check" data-k="${k}"${it.el.checked ? ' checked' : ''}${it.el.disabled ? ' disabled' : ''}><span class="m-switch"></span></label>`;
      const on = it.kind === 'seg' && it.opts.find(isOn);
      if (on && !optTitle(on) && on.querySelector('svg')) return row({ icon: on.innerHTML, title: 'Выбран', sub: cleanName(it.name), act: 'wiz-edit', args: { k } }); // значок
      const v = valText(it), unit = unitOf(it.name), none = !v || /^—.*—$/.test(v); // «— не выбрана —» из списка — тоже пусто
      const emptyTxt = it.el.type === 'password' && it.el.placeholder === 'не менять' ? 'не менять' : 'не указано';
      return row({ title: none ? (v ? v.replace(/^—\s*|\s*—$/g, '') : emptyTxt) : it.kind === 'num' && unit && !/₽|%|шт/.test(v) ? `${fmtNum(v)} ${unit}` : v, dim: none, sub: cleanName(it.name), act: 'wiz-edit', args: { k } });
    };
    // разделы окна («Данные», «Оплата»…) — отдельными плашками с подписью
    const heads = [...w.box.querySelectorAll('.cat-title')].filter(h => !inHidden(h, w.box));
    const secOf = it => { let s = null; heads.forEach(h => { if (h.compareDocumentPosition(it.el) & Node.DOCUMENT_POSITION_FOLLOWING) s = h; }); return s; };
    const groups = [];
    info.items.forEach((it, k) => { const s = heads.length > 1 ? secOf(it) : null; let g = groups[groups.length - 1]; if (!g || g.s !== s) groups.push(g = { s, html: '' }); g.html += rowOf(it, k); });
    const rows = groups.map((g, i) => (i || g.s ? flLabel(g.s ? g.s.textContent.trim() : '') : '') + `<div class="m-plate m-review">${g.html}</div>`).join('');
    // сводка вверху карточки (начислено / выплачено / к выплате) — цифрами в ряд, под ней отдельные кнопки окна («Выплатить»)
    const lead = [...w.box.querySelectorAll('.cli-sum')].filter(e => !inHidden(e, w.box)).map(e => `<div class="m-plate m-wiz-lead">${[...e.children].map(d => `<div><small>${esc((d.querySelector('small') || {}).textContent || '')}</small><b>${esc((d.querySelector('b') || d).textContent.trim())}</b></div>`).join('')}</div>`).join('')
      + (info.loose || []).map(b => `<button class="m-btn m-btn--soft m-wiz-loose" type="button" data-act="wiz-foot" data-i="${(info.loose || []).indexOf(b)}">${esc(b.textContent.trim())}</button>`).join('');
    // итоги и подсказки окна (себестоимость за штуку, прибыль и т. п.) — текстом
    const sumEls = [...w.box.querySelectorAll('.m-foot .m-sum, .m-calc, .m-figs, .unit-preview, .sale-preview, #salePreview, .m-lines, .preview')].filter(e => !inHidden(e, w.box) && e.textContent.trim());
    // текст итогов без кнопок внутри («подставить поступление» — отдельной кнопкой ниже)
    // (окно скрыто — innerText там не делит строки, поэтому переносы ставим сами)
    const plain = e => { const c = e.cloneNode(true); c.querySelectorAll('button').forEach(n => n.remove()); c.querySelectorAll('br').forEach(n => n.replaceWith('\n')); c.querySelectorAll('div, p, li').forEach(n => n.append('\n')); return c.textContent; };
    const sums = sumEls.map(e => { const t = plain(e); return `<p class="m-wiz-sum">${esc(t.replace(/\s*\n\s*/g, ' · ').replace(/[\s.·]+$/, '').replace(/\s{2,}/g, ' ').trim())}</p>`; }).join('');
    // состав карточки (детали и себестоимость продажи) — строками над полями: без него не видно, что именно продано
    const parts = saleParts(w.box);
    const comp = [...w.box.querySelectorAll('.detail-list')].filter(e => !inHidden(e, w.box)).map(e => {
      const ls = [...e.querySelectorAll('.detail-line')].map(l => [(l.querySelector('small') || {}).textContent || '', (l.querySelector('b') || {}).textContent || '']).filter(([a]) => a.trim());
      if (!ls.length) return '';
      let tot = ls.length > 1 && /^Себестоимость$/.test(ls[ls.length - 1][0].trim()) ? ls.pop() : null;
      if (tot && ls.length === 1) tot = null; // одна деталь — её цена и есть себестоимость, второй раз не пишем
      return flLabel(parts ? 'Что продано' : 'Состав') + `<div class="m-plate m-review">${ls.map(([a, b]) => b.trim().length > 18 ? row({ title: b.trim(), sub: a.trim(), cls: 'is-stack' }) : row({ title: a.trim(), end: b.trim() || null })).join('')}
        ${tot ? `<div class="m-review-total"><span>${esc(tot[0].trim())}</span><b>${esc(tot[1].trim())}</b></div>` : ''}</div>`;
    }).join('');
    // .m-more — дополнительные действия карточки («Разбор», «Гарантийный талон», «Шаблон из этой сборки»)
    const foot = (info.loose || []).concat([...w.box.querySelectorAll('.m-more button, .m-foot button, .btn-row button, .pick-actions button')].filter(b => !inHidden(b, w.box) && b !== info.primary && !/^(Отмена|Закрыть|Назад)$/i.test(b.textContent.trim())
      && !(parts && b.dataset.action === 'tpl-from-this'))).concat(info.helpers || []);
    const btn = (b, i) => `<button class="m-btn ${b.matches(DANGER) ? 'm-btn--danger' : 'm-btn--soft'}" type="button" data-act="wiz-foot" data-i="${i}">${esc(b.textContent.trim())}</button>`;
    w.foot = foot;
    const nLoose = (info.loose || []).length; // они уже стоят под сводкой
    // пояснение к кнопке-подсказке (например, «Платите по займу?…») — текстом над кнопками
    const hp = (info.helpers || [])[0], hpBox = hp && hp.closest(HELPER);
    const hint = hpBox && !sumEls.includes(hpBox) ? (() => { const c = hpBox.cloneNode(true); c.querySelectorAll('button, [data-action]').forEach(n => n.remove()); return c.textContent.replace(/\s+/g, ' ').trim(); })() : '';
    return `<div class="m-body has-dock">${titleBlock(w.edit ? boxTitle(w.box) : 'Проверьте и сохраните', w.edit ? 'Нажмите на строку, чтобы изменить' : boxTitle(w.box))}
      ${lead ? lead + '<div class="m-gap"></div>' : ''}${comp}${comp ? flLabel(w.box.querySelector('[data-form="sale"]') ? 'Продажа' : 'Данные') : ''}${rows}${sums ? `<div class="m-plate pad">${sums}</div>` : ''}${hint ? `<p class="m-note">${esc(hint)}</p>` : ''}
      ${foot.length > nLoose ? `<div class="m-btns m-wiz-more">${foot.map(btn).slice(nLoose).join('')}</div>` : ''}
      <button class="m-link m-wiz-full" type="button" data-act="wiz-full">Показать всю форму целиком</button></div>
      <div class="m-dock">${w.trail.length ? `<button class="m-btn m-btn--back m-btn--icon" type="button" data-act="wiz-back" aria-label="Предыдущий шаг">${ic('chevronLeft')}</button>` : ''}<button class="m-btn m-btn--primary" type="button" data-act="wiz-save">${esc(info.primary.textContent.trim() || 'Сохранить')}</button></div>`;
  }
  const fmtNum = v => { const n = Number(String(v).replace(',', '.').replace(/\s/g, '')); return isNaN(n) ? v : NF.format(n); };
  /* циферблат для числового шага: пишет прямо в поле формы */
  function padHtml(decimal) {
    const k = ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => `<button type="button" data-act="pad" data-k="${d}">${d}</button>`).join('');
    return `<div class="m-pad" role="group" aria-label="Цифры">${k}${decimal ? '<button type="button" class="is-fn" data-act="pad" data-k=",">,</button>' : '<button type="button" class="is-fn" data-act="pad" data-k="00">00</button>'}<button type="button" data-act="pad" data-k="0">0</button><button type="button" class="is-fn" data-act="pad" data-k="del" aria-label="Стереть">${ic('backspace')}</button></div>`;
  }
  const fmtDigits = s => { if (!s) return ''; const [i, f] = s.split(','); const int = (i || '0').replace(/\B(?=(\d{3})+(?!\d))/g, ' '); return f != null ? int + ',' + f : int; };
  function boardShow(el, s) {
    const unit = el.dataset.unit || '';
    el.classList.toggle('is-empty', !s);
    el.innerHTML = `${s ? esc(fmtDigits(s)) : '0'}<span class="m-caret"></span>${unit ? `<i>${esc(unit)}</i>` : ''}`;
    fit(el);
  }
  function wizPad(area, it) {
    const el = area.querySelector('.m-board-val');
    let s = String(it.el.value || '').replace('.', ',').replace(/\s/g, '');
    if (s === '0') s = '';
    boardShow(el, s);
    area.padPress = k => {
      if (k === 'del') s = s.slice(0, -1);
      else if (k === ',') { if (!s.includes(',')) s = (s || '0') + ','; }
      else { const [i, f] = s.split(','); if (f != null) { if (f.length < 2) s += k; } else if ((i + k).replace(/^0+/, '').length <= 9) s = (s === '0' ? '' : s) + k; if (s === '00') s = '0'; }
      boardShow(el, s);
      setVal(it, s.replace(',', '.'));
    };
  }
  async function wizNext(scr) {
    const w = scr.wiz;
    if (w.fromReview) { w.fromReview = false; w.step = -1; return wizDraw(scr, true); }
    w.trail.push(w.step);
    w.step++;
    wizDraw(scr, true);
  }
  /* низ шага: «Назад» слева (когда есть куда возвращаться) и главная кнопка */
  const stepBtns = (backAct, main, toReview) => `<div class="m-step-btns${backAct ? ' has-back' : ''}">${backAct ? `<button class="m-btn m-btn--back" type="button" data-act="${backAct}" aria-label="${toReview ? 'Назад к проверке' : 'Предыдущий шаг'}">${ic('chevronLeft')}<span>Назад</span></button>` : ''}${main}</div>`;
  /* смена шага: новый приходит справа, при «Назад» — слева */
  function stepSlide(area, dir) {
    if (!area || reduce()) return;
    area.classList.remove('is-fwd', 'is-bwd'); void area.offsetWidth;
    area.classList.add(dir < 0 ? 'is-bwd' : 'is-fwd');
    // перерисовка внутри шага (ввод, выбор) не должна снова проигрывать сдвиг
    clearTimeout(area.slideT); area.slideT = setTimeout(() => area.classList.remove('is-fwd', 'is-bwd'), 340);
  }

  /* =====================================================================================
     СЦЕНАРИИ ПО ШАГАМ: приход, списание, пересчёт, перемещение, счёт для закупок.
     Свои экраны телефона; на одном шаге — несколько связанных вопросов, в конце «Проверьте и сохраните».
     Сохраняют функции app.js — через его окно, открытое незаметно (у окна нет своего экрана: MODAL.mute),
     поэтому правила и проверки общие с компьютером.
     ===================================================================================== */
  const MODAL = HOSTS[0];
  const deskBox = () => $m('modalRoot').querySelector('.modal-back:not(.closing) > .modal');
  const wait = ms => new Promise(r => setTimeout(r, ms));
  function deskQuiet(fn) { MODAL.mute = true; try { fn(); } catch (err) { console.error(err); } return deskBox(); }
  function deskDrop() {
    if (deskBox()) { try { closeModal(); } catch (err) {} }
    $m('modalRoot').innerHTML = '';
    document.body.classList.remove('modal-open');
    MODAL.mute = false;
  }
  const fire = (el, type) => { if (el) el.dispatchEvent(new Event(type, { bubbles: true })); };
  const dv = id => ($m(id) ? $m(id).value : '');
  function deskSet(id, v) { const el = $m(id); if (!el) return; el.value = v; fire(el, 'input'); fire(el, 'change'); }
  // варианты выбора из списка окна; «Вернуть поставщику — деньги назад» → заголовок и пояснение
  const optsOf = id => { const s = $m(id); return s ? [...s.options].filter(o => !o.disabled).map(o => { const [t, s2] = o.text.trim().split(' — '); return { v: o.value, t, s: s2 || '' }; }) : []; };
  const optText = id => { const s = $m(id), o = s && s.selectedOptions[0]; return o ? o.text.trim().split(' — ')[0] : ''; };
  const cleanNum = v => String(v).replace(/\s/g, '').replace(',', '.');

  /* детали шагов */
  const choice = (k, list, cur, cls = '') => `<div class="m-choice${cls}">${list.map(o => `<button type="button" class="m-tile is-opt${String(o.v) === String(cur) ? ' is-on' : ''}" data-act="fl" data-k="${k}" data-v="${esc(o.v)}"><span><b>${esc(o.t)}</b>${o.s ? `<small>${esc(o.s)}</small>` : ''}</span></button>`).join('')}</div>`;
  const flLabel = t => `<div class="m-flow-label">${esc(t)}</div>`;
  const fNum = (k, label, v, unit) => `<label class="m-field"><span>${esc(label)}</span><span class="m-num-in"><input class="m-input" data-act-input="fl" data-k="${k}" type="text" inputmode="${unit === 'шт.' ? 'numeric' : 'decimal'}" value="${esc(v)}" placeholder="0" autocomplete="off" enterkeyhint="next"><i>${esc(unit)}</i></span></label>`;
  const fText = (k, label, v, ph, extra = '') => `<label class="m-field"><span>${esc(label)}</span><input class="m-input" data-act-input="fl" data-k="${k}"${extra} type="text" value="${esc(v)}" placeholder="${esc(ph || '')}" autocomplete="off" enterkeyhint="done"></label>`;
  const fDate = (k, label, v) => `<label class="m-field"><span>${esc(label)}</span><input class="m-input" data-act-input="fl" data-k="${k}" type="datetime-local" value="${esc(String(v || '').slice(0, 16))}"></label>`;
  // строка со счётчиком «− 3 +»; число можно вписать и с клавиатуры
  const stepRow = (k, id, n, max, title, sub, cls = '') => `<div class="m-row m-stepper${cls}"><span class="m-row-main"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>
    <span class="m-step-n"><button type="button" data-act="fl" data-k="${k}" data-id="${id}" data-d="-1" aria-label="Меньше"${n <= 0 ? ' disabled' : ''}>${ic('minus')}</button><input class="m-step-in" data-act-input="fl" data-k="${k}-in" data-id="${id}" type="text" inputmode="numeric" value="${n}" aria-label="Количество: ${esc(title)}"><button type="button" data-act="fl" data-k="${k}" data-id="${id}" data-d="1" aria-label="Больше"${max != null && n >= max ? ' disabled' : ''}>${ic('plus')}</button></span></div>`;
  const findBox = (k, v, ph) => `<label class="m-search">${ic('search')}<input class="m-input" data-act-input="fl" data-k="${k}" type="search" value="${esc(v || '')}" placeholder="${esc(ph)}" enterkeyhint="search" autocomplete="off"></label>`;
  const byCat = xs => { const g = []; xs.forEach(x => { let c = g.find(y => y.cat === x.cat); if (!c) g.push(c = { cat: x.cat, items: [] }); c.items.push(x); }); return g; };
  const qMatch = (x, q) => !q || normQ(`${x.name} ${x.cat}`).includes(normQ(q));

  /* движок сценария */
  function flow(def) {
    const f = { def, st: def.state || {}, i: 0, trail: [], fromReview: false, done: false };
    f.i = def.reviewFirst ? -1 : flowFrom(f, def.start || 0); // существующая запись — сразу строками «поле — значение»
    const scr = push({
      nav: false, static: true, flow: f,
      html: () => head({ back: true, title: def.title }) + '<div class="m-flow"></div>',
      after: s => flowDraw(s, true),
      resume: s => { if (!(def.onResume && def.onResume(s.flow, s))) flowDraw(s); } // вернулись с экрана выбора модели из каталога
    });
    scr.stepBack = () => {
      if (f.done) return false;
      const area = scr.el.querySelector('.m-flow');
      if (def.onBack && f.i >= 0 && def.onBack(f.st)) { stepSlide(area, -1); flowDraw(scr, true); return true; } // «Назад» внутри шага (из каталога — к списку)
      if (!f.trail.length) return false;
      let j = f.trail.pop();
      if (j < 0) j = -1; // правка с экрана проверки — назад к проверке
      f.i = j; f.fromReview = false; stepSlide(area, -1); flowDraw(scr, true); return true; };
    scr.onPop = () => { if (def.onPop) def.onPop(f.st, f.done); };
    return scr;
  }
  const flowSkip = (f, s) => !!(s.skip && s.skip(f.st));
  function flowFrom(f, j) { for (; j < f.def.steps.length; j++) if (!flowSkip(f, f.def.steps[j])) return j; return -1; }
  const val = (x, st) => (typeof x === 'function' ? x(st) : x);
  function flowDraw(scr, reset) {
    const f = scr.flow, def = f.def, area = scr.el.querySelector('.m-flow');
    if (!area || f.done) return;
    const live = def.steps.filter(s => !flowSkip(f, s)), y = scr.el.scrollTop;
    if (f.i >= 0) {
      const s = def.steps[f.i], k = live.indexOf(s);
      const sub = val(s.hint, f.st), hint = `${def.stepWord || 'Шаг'} ${k + 1} из ${live.length}`;
      const canBack = f.trail.length || f.fromReview || !!(def.canBack && def.canBack(f.st));
      const main = val(s.noNext, f.st) ? '' : `<button class="m-btn m-btn--primary" type="button" data-act="fl-next">${f.fromReview ? 'Готово' : 'Дальше'}</button>`;
      const next = main || canBack ? `<div class="m-step-foot">${stepBtns(canBack ? 'fl-back' : '', main, f.fromReview)}</div>` : '';
      area.innerHTML = `<div class="m-step">
        <div class="m-progress m-wiz-prog" aria-hidden="true">${live.map((_, j) => `<i class="${j <= k ? 'is-done' : ''}"></i>`).join('')}<i></i></div>
        <div class="m-step-main"><div class="m-board"><div class="m-board-q">${esc(val(s.q, f.st))}</div><div class="m-board-hint">${esc(hint)}</div>${sub ? `<div class="m-board-note">${esc(sub)}</div>` : ''}</div>
          <div class="m-flow-body">${s.body(f.st)}</div></div>${next}</div>`;
      if (reset && s.focus) later(() => { const el = area.querySelector(s.focus); if (el) el.focus({ preventScroll: true }); });
    } else {
      const r = def.review(f.st);
      const more = def.more || [];
      area.innerHTML = `<div class="m-body has-dock">${def.reviewFirst ? titleBlock(def.title, 'Нажмите на строку, чтобы изменить') : titleBlock('Проверьте и сохраните', def.title)}
        <div class="m-plate m-review">${r.rows.map(x => row({ title: x.v || 'не указано', dim: !x.v, sub: x.t, act: x.s != null ? 'fl-edit' : '', args: x.s != null ? { s: x.s } : {} })).join('')}
        ${r.total ? `<div class="m-review-total"><span>${esc(r.total[0])}</span><b>${esc(r.total[1])}</b></div>` : ''}</div>
        ${r.note ? `<p class="m-note">${esc(r.note)}</p>` : ''}
        ${more.length ? `<div class="m-btns m-wiz-more">${more.map((m, i) => `<button class="m-btn ${m.danger ? 'm-btn--danger' : 'm-btn--soft'}" type="button" data-act="fl-more" data-i="${i}">${esc(m.t)}</button>`).join('')}</div>` : ''}</div>
        <div class="m-dock">${f.trail.length ? `<button class="m-btn m-btn--back m-btn--icon" type="button" data-act="fl-back" aria-label="Предыдущий шаг">${ic('chevronLeft')}</button>` : ''}<button class="m-btn m-btn--primary" type="button" data-act="fl-save">${esc(val(def.saveLabel, f.st) || 'Сохранить')}</button></div>`;
    }
    fitAll(area);
    scr.el.scrollTop = reset ? 0 : y;
  }
  function flowNext(scr) {
    const f = scr.flow;
    if (!f || f.i < 0) return;
    const s = f.def.steps[f.i], err = s.ok ? s.ok(f.st) : '';
    if (err) return mToast(err);
    if (f.fromReview) { f.fromReview = false; f.trail.pop(); f.i = -1; }
    else { f.trail.push(f.i); f.i = flowFrom(f, f.i + 1); }
    stepSlide(scr.el.querySelector('.m-flow'), 1);
    flowDraw(scr, true);
  }
  function flowOn(scr, b) {
    const f = scr.flow;
    if (!f || f.i < 0) return;
    const s = f.def.steps[f.i], r = s.on && s.on(b.dataset.k, b.dataset, f.st, b);
    if (r === 'next') {
      b.parentElement.querySelectorAll('.m-tile').forEach(x => x.classList.toggle('is-on', x === b));
      setTimeout(() => { if (top() === scr && f.def.steps[f.i] === s) flowNext(scr); }, reduce() ? 0 : 140);
    } else if (r === 'draw') flowDraw(scr);
    else if (r === 'later') setTimeout(() => { if (top() === scr) flowDraw(scr); }, 90); // кнопка окна могла открыть каталог
    else if (r && r.go != null) { f.trail.push(-1); f.i = r.go; f.fromReview = true; flowDraw(scr, true); } // дописать пропущенное — и сразу к проверке
  }
  function flowInput(scr, t) {
    const f = scr.flow;
    if (!f || f.i < 0) return;
    const s = f.def.steps[f.i];
    if (s.input) s.input(t.dataset.k, t, f.st, scr.el.querySelector('.m-flow'));
  }

  /* ---------- Приход: категория → модель → количество и цена → даты и оплата ---------- */
  function stockAddFlow(cat, id = 0) {
    if (id && !findStock(id)) return;
    if (!deskQuiet(() => openStockModal(id, cat || ''))) { MODAL.mute = false; return; }
    if (!id) setDateValue('sRecv', nowInput()); // чаще всего детали уже в руках; «Ещё едут» — один щелчок
    const st = { recv: dv('sRecv') ? 'now' : 'wait', btns: [] };
    const qty = () => Math.floor(num(dv('sQty'))), base = () => Math.max(0, num(dv('sBase'))), dlv = () => Math.max(0, num(dv('sDelivery')));
    const batch = () => ($m('sBatch') ? Math.max(Math.floor(num(dv('sBatch'))), qty()) : qty()); // цена штуки считается от партии
    const unit = () => (batch() >= 1 ? unitCost(base(), dlv(), batch()) : 0);
    const unitLine = () => (batch() >= 1 ? `${moneyP(unit())} за штуку${dlv() ? ` (закупка ${moneyP(base() / batch())} + доставка ${moneyP(dlv() / batch())})` : ''}` : 'Цена за штуку посчитается, когда впишете количество');
    flow({
      title: id ? 'Изменить деталь' : 'Приход', saveLabel: id ? 'Сохранить' : 'Добавить на склад', state: st, onPop: deskDrop, reviewFirst: !!id,
      // модель выбрана в каталоге — сразу следующий шаг, без лишнего «Дальше»
      onResume: (f, s) => { if (f.i !== 1 || !dv('sName') || dv('sName') === st.nameBefore) return false; st.nameBefore = dv('sName'); flowDraw(s); setTimeout(() => { if (top() === s && f.i === 1) flowNext(s); }, reduce() ? 0 : 320); return true; },
      more: id ? [{ t: 'Удалить со склада', danger: true, run: async () => { const b = $m('modalRoot').querySelector('[data-action="stock-delete"]'); if (!b) return false; b.click(); for (let k = 0; k < 120 && deskBox(); k++) await wait(100); return !deskBox(); } }] : [],
      steps: [
        { q: 'Что пришло?', hint: 'Категория детали', body: () => choice('cat', optsOf('sCat'), dv('sCat')), on: (k, d) => { deskSet('sCat', d.v); return 'next'; } },
        { q: 'Какая модель?', hint: () => optText('sCat'),
          body: () => modelBody(st),
          on: (k, d) => { const b = st.btns[+d.i]; st.nameBefore = dv('sName'); if (b) b.click(); return 'later'; },
          input: (k, t) => { const el = $m(t.dataset.id); if (el) { el.value = t.value; fire(el, 'input'); } },
          ok: () => (dv('sName').trim() ? '' : 'Выберите модель или впишите название') },
        { q: 'Сколько и почём?', hint: 'Цена за штуку посчитается сама', focus: 'input',
          body: () => `<p class="m-flow-calc is-top" id="flCalc">${esc(unitLine())}</p><div class="m-flow-fields">${fNum('sQty', id ? 'Сейчас на складе' : 'Количество', dv('sQty'), 'шт.')}${$m('sBatch') ? fNum('sBatch', 'Было в партии', dv('sBatch'), 'шт.') : ''}${fNum('sBase', 'Заплатили за всю партию', dv('sBase'), '₽')}${fNum('sDelivery', 'Доставка за партию', dv('sDelivery'), '₽')}</div>`,
          input: (k, t, s, area) => { deskSet(k, cleanNum(t.value)); const c = area.querySelector('#flCalc'); if (c) c.textContent = unitLine(); },
          ok: () => (!(qty() >= (id ? 0 : 1)) ? (id ? 'Остаток не может быть отрицательным' : 'Количество — минимум 1') : dv('sBase') === '' || !(num(dv('sBase'), -1) >= 0) ? 'Впишите, сколько заплатили за партию' : '') },
        { q: 'Когда и с какого счёта?', hint: 'Сумма спишется со счёта датой покупки',
          body: () => `${fDate('buy', 'Когда купили', dv('sBuy'))}
            ${flLabel('Детали уже на складе?')}${choice('recv', [{ v: 'now', t: 'Уже на складе' }, { v: 'wait', t: 'Ещё едут' }], st.recv, ' is-two')}
            ${st.recv === 'wait' ? `<div class="m-gap"></div>${fDate('recvAt', 'Когда приедут — необязательно', dv('sRecv'))}` : ''}
            ${flLabel('С какого счёта платили')}${choice('acc', optsOf('sPayAcc'), dv('sPayAcc'), ' is-list')}
            ${$m('sLoc') ? flLabel('Куда поступает') + choice('loc', optsOf('sLoc'), dv('sLoc'), ' is-list') : ''}`,
          on: (k, d) => {
            if (k === 'recv') { st.recv = d.v; setDateValue('sRecv', d.v === 'now' ? nowInput() : ''); }
            else if (k === 'acc') deskSet('sPayAcc', d.v);
            else if (k === 'loc') deskSet('sLoc', d.v);
            return 'draw';
          },
          input: (k, t) => { if (k === 'buy') setDateValue('sBuy', t.value); else if (k === 'recvAt') setDateValue('sRecv', t.value); } }
      ],
      review: () => {
        const recv = dv('sRecv');
        return { rows: [
          { t: 'Категория', v: optText('sCat'), s: 0 }, { t: 'Модель', v: dv('sName'), s: 1 },
          { t: id ? 'Сейчас на складе' : 'Количество', v: `${qty()} шт.`, s: 2 }, ...($m('sBatch') ? [{ t: 'Было в партии', v: `${batch()} шт.`, s: 2 }] : []), { t: 'Заплатили за партию', v: money(base()), s: 2 }, { t: 'Доставка', v: dlv() ? money(dlv()) : 'нет', s: 2 },
          { t: 'Куплено', v: dv('sBuy') ? fmtFull(dv('sBuy')) : 'сейчас', s: 3 },
          { t: 'Поступление', v: !recv ? 'ещё едут' : parseLocal(recv) > new Date() ? 'приедут ' + fmtFull(recv) : 'уже на складе', s: 3 },
          { t: 'Оплата', v: optText('sPayAcc'), s: 3 },
          ...($m('sLoc') ? [{ t: 'Точка', v: optText('sLoc'), s: 3 }] : [])
        ], total: ['Цена за штуку', moneyP(unit())], note: dv('sPayAcc') === 'later' ? 'Счёт оплаты можно указать позже — закупка будет ждать в «Финансах».' : '' };
      },
      save: async () => { const b = $m('modalRoot').querySelector('[data-action="stock-save"]'); if (!b) return false; b.click(); await wait(20); return !deskBox(); }
    });
  }
  // шаг «Модель»: то, что предлагает окно компьютера для этой категории (каталог, простой вид, мои модели, вручную)
  function modelBody(st) {
    const area = $m('nameArea');
    if (!area) return '';
    const pick = area.querySelector('.spec-pick');
    let h = '';
    if (pick) { const b = pick.querySelector('.spec-main b'), s = pick.querySelector('.spec-main small'); h += plate(row({ icon: ic(catIcon(dv('sCat'))), title: b ? b.textContent : '', sub: s ? s.textContent : '' })); }
    const inputs = [...area.querySelectorAll('input:not([type=hidden])')].filter(i => !inHidden(i, area));
    h += inputs.map(i => {
      const lab = i.id === 'sName' ? 'Название модели' : ((area.querySelector(`label[for="${i.id}"]`) || {}).textContent || i.placeholder || '').split(' — ')[0].trim();
      return `<div class="m-gap"></div>${fText('mirror', lab, i.value, i.placeholder, ` data-id="${esc(i.id)}"${i.type === 'number' ? ' inputmode="numeric"' : ''}`)}`;
    }).join('');
    st.btns = [...area.querySelectorAll('button')].filter(b => !inHidden(b, area) && !b.classList.contains('star-btn'));
    const t = b => b.textContent.replace(/\s+/g, ' ').trim();
    if (st.btns.length) h += flLabel(pick || inputs.length ? 'Или выберите иначе' : 'Откуда взять модель') + plate(st.btns.map((b, i) => row({ icon: b.querySelector('.ic') ? b.querySelector('.ic').outerHTML : '', title: t(b) === 'Изменить' ? 'Изменить выбор' : t(b), sub: b.classList.contains('gen-chip') ? 'из моих моделей' : '', act: 'fl', args: { k: 'btn', i } })).join(''));
    return h;
  }

  /* ---------- Списание и брак: деталь → сколько и почему → что делаем ---------- */
  function writeoffFlow(id0 = 0, mode = 'writeoff') {
    const avail = () => data.stock.filter(x => x.qty > 0 && isArrived(x)).sort((a, b) => allCatNames().indexOf(a.cat) - allCatNames().indexOf(b.cat) || a.name.localeCompare(b.name, 'ru'));
    if (!avail().length) return mToast('На складе нет деталей в наличии');
    const st = { id: 0, q: '' };
    const x = () => findStock(st.id);
    const choose = id => { deskQuiet(() => openDefectModal(id, mode)); if (deskBox()) st.id = id; };
    if (id0) { choose(id0); if (!st.id) { MODAL.mute = false; return; } }
    const listHtml = () => { const g = byCat(avail().filter(y => qMatch(y, st.q))); return g.length ? g.map(c => flLabel(c.cat) + plate(c.items.map(y => row({ title: y.name, sub: `${y.qty} шт. в наличии, ${money(y.cost)} за шт.`, act: 'fl', args: { k: 'pick', v: y.id } })).join(''))).join('') : plate(empty('search', 'Ничего не нашлось', 'Измените запрос.')); };
    const n = () => Math.floor(num(dv('dfN'), 1));
    flow({
      title: mode === 'writeoff' ? 'Списание' : 'Брак', saveLabel: () => (dv('dfAction') === 'writeoff' ? 'Списать' : 'Сохранить'), state: st, start: id0 ? 1 : 0,
      onPop: (s, done) => { if (done) setTimeout(deskDrop, 450); else deskDrop(); }, // после сохранения app.js сам открывает карточку детали — тихо закрываем
      steps: [
        { q: 'Что списать?', hint: 'Детали в наличии', skip: () => !!id0, noNext: () => !st.id,
          body: () => `${avail().length > 6 ? findBox('q', st.q, 'Найти деталь') + '<div class="m-gap"></div>' : ''}<div id="flList">${listHtml()}</div>`,
          on: (k, d) => { choose(+d.v); return st.id ? 'next' : ''; },
          input: (k, t, s, area) => { st.q = t.value; swap(area.querySelector('#flList'), listHtml()); },
          ok: () => (st.id ? '' : 'Выберите деталь') },
        { q: 'Сколько и почему?', hint: () => (x() ? x().name : ''),
          body: () => `${plate(stepRow('n', 0, n(), x() ? x().qty : null, 'Сколько штук', x() ? `в наличии ${x().qty} шт.` : ''))}
            ${flLabel('Причина')}${choice('reason', optsOf('dfReason'), dv('dfReason'))}
            <div class="m-gap"></div>${fText('note', 'Комментарий — необязательно', dv('dfNote'), 'Например, нет изображения')}`,
          on: (k, d) => { if (k === 'n') deskSet('dfN', Math.max(1, Math.min(x().qty, n() + +d.d))); else if (k === 'reason') deskSet('dfReason', d.v); return 'draw'; },
          input: (k, t) => { if (k === 'note') deskSet('dfNote', t.value); else if (k === 'n-in') deskSet('dfN', t.value.replace(/\D/g, '')); },
          ok: () => (!(n() >= 1) ? 'Сколько штук — минимум 1' : n() > x().qty ? `В наличии только ${x().qty} шт.` : '') },
        { q: 'Что делаем?', hint: () => `${n()} шт. на ${money(n() * x().cost)} по закупке`,
          body: () => `${choice('action', optsOf('dfAction'), dv('dfAction'), ' is-list')}
            ${dv('dfAction') === 'return' ? `<div class="m-gap"></div>${fNum('dfRefund', 'Сколько вернул поставщик', dv('dfRefund'), '₽')}${flLabel('Деньги пришли на счёт')}${choice('acc', optsOf('dfAcc'), dv('dfAcc'), ' is-list')}` : ''}`,
          on: (k, d) => { deskSet(k === 'acc' ? 'dfAcc' : 'dfAction', d.v); return 'draw'; },
          input: (k, t) => deskSet(k, cleanNum(t.value)) }
      ],
      review: () => {
        const a = dv('dfAction'), y = x();
        return { rows: [
          ...(id0 ? [{ t: 'Деталь', v: y.name }] : [{ t: 'Деталь', v: y.name, s: 0 }]),
          { t: 'Сколько', v: `${n()} шт.`, s: 1 }, { t: 'Причина', v: optText('dfReason'), s: 1 }, ...(dv('dfNote') ? [{ t: 'Комментарий', v: dv('dfNote'), s: 1 }] : []),
          { t: 'Что делаем', v: optText('dfAction'), s: 2 },
          ...(a === 'return' ? [{ t: 'Вернул поставщик', v: money(num(dv('dfRefund'))), s: 2 }, { t: 'На счёт', v: optText('dfAcc'), s: 2 }] : [])
        ], total: a === 'writeoff' ? ['Убыток', money(n() * y.cost)] : a === 'return' ? ['Вернётся на счёт', money(num(dv('dfRefund')))] : ['По закупке', money(n() * y.cost)],
        note: 'Эти штуки сразу уйдут из наличия и не попадут в сборки.' };
      },
      save: async () => { const b = $m('modalRoot').querySelector('[data-action="df-save"]'); if (!b) return false; b.click(); await wait(20); return !deskBox(); }
    });
  }

  /* ---------- Инвентаризация: что пересчитываем → сколько по факту ---------- */
  function inventoryFlow() {
    const xs = () => data.stock.filter(x => x.qty > 0 && isArrived(x)).sort((a, b) => allCatNames().indexOf(a.cat) - allCatNames().indexOf(b.cat) || a.name.localeCompare(b.name, 'ru'));
    if (!xs().length) return mToast('На складе нет деталей в наличии');
    const st = { cat: null, fact: {}, q: '' };
    const fact = x => (st.fact[x.id] != null ? st.fact[x.id] : x.qty);
    const mine = () => xs().filter(x => !st.cat || x.cat === st.cat);
    const diffTxt = x => { const d = fact(x) - x.qty; return `в учёте ${x.qty} шт.${d < 0 ? `, не хватает ${-d}` : d > 0 ? `, лишних ${d}` : ''}`; };
    const listHtml = () => { const g = byCat(mine().filter(x => qMatch(x, st.q))); return g.length ? g.map(c => (st.cat ? '' : flLabel(c.cat)) + plate(c.items.map(x => stepRow('f', x.id, fact(x), null, x.name, diffTxt(x), fact(x) !== x.qty ? ' is-diff' : '')).join(''))).join('') : plate(empty('search', 'Ничего не нашлось', 'Измените запрос.')); };
    const sumTxt = () => { const d = xs().filter(x => fact(x) !== x.qty), loss = sum(d.filter(x => fact(x) < x.qty), x => (x.qty - fact(x)) * x.cost); return d.length ? `${plural(d.length, ['расхождение', 'расхождения', 'расхождений'])}${loss ? `, недостача на ${money(loss)}` : ''}` : 'Пока всё сходится с учётом'; };
    const cats = allCatNames().filter(c => xs().some(x => x.cat === c));
    flow({
      title: 'Инвентаризация', saveLabel: 'Сохранить итоги', state: st,
      steps: [
        { q: 'Что пересчитываем?', hint: 'Весь склад или одну категорию',
          body: () => choice('cat', [{ v: '', t: 'Весь склад', s: plural(xs().length, ['позиция', 'позиции', 'позиций']) }].concat(cats.map(c => ({ v: c, t: c, s: plural(xs().filter(x => x.cat === c).length, ['позиция', 'позиции', 'позиций']) }))), st.cat == null ? '\u0000' : st.cat),
          on: (k, d) => { st.cat = d.v; st.q = ''; return 'next'; }, ok: () => (st.cat == null ? 'Выберите, что пересчитываем' : '') },
        { q: 'Сколько есть на самом деле?', hint: () => st.cat || 'Весь склад',
          body: () => `${mine().length > 8 ? findBox('q', st.q, 'Найти деталь') + '<div class="m-gap"></div>' : ''}<div id="flList">${listHtml()}</div><p class="m-flow-calc" id="flCalc">${esc(sumTxt())}</p>`,
          on: (k, d) => { const x = findStock(+d.id); if (x) st.fact[x.id] = Math.max(0, fact(x) + +d.d); return 'draw'; },
          input: (k, t, s, area) => {
            if (k === 'q') { st.q = t.value; swap(area.querySelector('#flList'), listHtml()); }
            else if (k === 'f-in') { const x = findStock(+t.dataset.id); if (!x) return; const v = t.value.replace(/\D/g, ''); st.fact[x.id] = v === '' ? x.qty : +v; const sm = t.closest('.m-row').querySelector('small'); if (sm) sm.textContent = diffTxt(x); t.closest('.m-row').classList.toggle('is-diff', fact(x) !== x.qty); }
            const c = area.querySelector('#flCalc'); if (c) c.textContent = sumTxt();
          } }
      ],
      review: () => {
        const d = xs().filter(x => fact(x) !== x.qty), short = d.filter(x => fact(x) < x.qty), extra = sum(d.filter(x => fact(x) > x.qty), x => fact(x) - x.qty);
        const loss = sum(short, x => (x.qty - fact(x)) * x.cost);
        return { rows: d.length ? d.map(x => ({ t: x.name, v: `${x.qty} → ${fact(x)} шт. (${fact(x) < x.qty ? 'не хватает ' + (x.qty - fact(x)) : 'лишних ' + (fact(x) - x.qty)})`, s: 1 })) : [{ t: 'Итог', v: 'Всё сходится с учётом', s: 1 }],
          total: loss ? ['Недостача', money(loss)] : null,
          note: [short.length ? 'Нехватка спишется как недостача и попадёт в убытки.' : '', extra ? `Лишних ${extra} шт. сами не добавятся — оформите для них приход с ценой.` : ''].filter(Boolean).join(' ') };
      },
      save: async () => {
        if (!deskQuiet(() => whInventoryModal())) { deskDrop(); return false; }
        $m('modalRoot').querySelectorAll('[data-inv]').forEach(inp => { const v = st.fact[+inp.dataset.inv]; if (v != null) inp.value = v; });
        await whInventorySave();
        const ok = !deskBox(); deskDrop(); return ok;
      }
    });
  }

  /* ---------- Перемещение: откуда и куда → что везём → как везём ---------- */
  function moveFlow(stockId = 0) {
    if (!multiLoc()) return mToast('Перемещать можно, когда точек склада две или больше. Добавьте точку: Настройки → «Склад и продажи» → «Склады и точки»');
    const x0 = stockId ? findStock(stockId) : null;
    const from0 = x0 ? data.locations.map(l => l.id).find(id => locQty(x0, id) > 0) || activeLoc() : findLoc(ui.whLoc) ? ui.whLoc : activeLoc();
    const st = { from: from0, to: data.locations.find(l => l.id !== from0).id, pick: x0 ? { [x0.id]: 1 } : {}, transit: false, note: '', q: '' };
    const items = () => data.stock.filter(x => locQty(x, st.from) > 0).sort((a, b) => allCatNames().indexOf(a.cat) - allCatNames().indexOf(b.cat) || a.name.localeCompare(b.name, 'ru'));
    const picked = () => Object.keys(st.pick).map(id => ({ x: findStock(+id), n: st.pick[id] })).filter(e => e.x && e.n > 0 && locQty(e.x, st.from) > 0).map(e => ({ x: e.x, n: Math.min(e.n, locQty(e.x, st.from)) }));
    const locOpts = list => list.map(l => ({ v: l.id, t: l.name, s: plural(locUnits(l.id), ['штука', 'штуки', 'штук']) }));
    const listHtml = () => { const g = byCat(items().filter(x => qMatch(x, st.q))); return g.length ? g.map(c => flLabel(c.cat) + plate(c.items.map(x => stepRow('p', x.id, Math.min(st.pick[x.id] || 0, locQty(x, st.from)), locQty(x, st.from), x.name, `есть ${locQty(x, st.from)} шт.`, st.pick[x.id] ? ' is-diff' : '')).join(''))).join('') : plate(empty('box', 'Здесь нет товара', `На точке «${locName(st.from)}» пусто.`)); };
    const sumTxt = () => { const p = picked(); return p.length ? `Везём ${plural(sum(p, e => e.n), ['штуку', 'штуки', 'штук'])} на ${money(sum(p, e => e.n * e.x.cost))} по закупке` : 'Ничего не выбрано'; };
    flow({
      title: 'Перемещение', saveLabel: 'Переместить', state: st,
      steps: [
        { q: 'Откуда и куда?', hint: 'Точки склада',
          body: () => `${flLabel('Откуда')}${choice('from', locOpts(data.locations), st.from, ' is-list')}${flLabel('Куда')}${choice('to', locOpts(data.locations.filter(l => l.id !== st.from)), st.to, ' is-list')}`,
          on: (k, d) => { if (k === 'from') { st.from = d.v; if (st.to === st.from) st.to = data.locations.find(l => l.id !== st.from).id; } else st.to = d.v; return 'draw'; },
          ok: () => (st.from === st.to ? 'Точки «откуда» и «куда» совпадают' : '') },
        { q: 'Что везём?', hint: () => `С точки «${locName(st.from)}»`,
          body: () => `${items().length > 8 ? findBox('q', st.q, 'Найти товар') + '<div class="m-gap"></div>' : ''}<div id="flList">${listHtml()}</div><p class="m-flow-calc" id="flCalc">${esc(sumTxt())}</p>`,
          on: (k, d) => { const x = findStock(+d.id); if (x) st.pick[x.id] = Math.max(0, Math.min(locQty(x, st.from), (st.pick[x.id] || 0) + +d.d)); return 'draw'; },
          input: (k, t, s, area) => {
            if (k === 'q') { st.q = t.value; swap(area.querySelector('#flList'), listHtml()); }
            else if (k === 'p-in') { const x = findStock(+t.dataset.id); if (!x) return; st.pick[x.id] = Math.min(locQty(x, st.from), +t.value.replace(/\D/g, '') || 0); t.closest('.m-row').classList.toggle('is-diff', st.pick[x.id] > 0); }
            const c = area.querySelector('#flCalc'); if (c) c.textContent = sumTxt();
          },
          ok: () => (picked().length ? '' : 'Выберите, что перемещаем') },
        { q: 'Как везём?', hint: () => `${locName(st.from)} → ${locName(st.to)}`,
          body: () => `${plate(`<label class="m-toggle"><span class="m-row-main"><b>Товар в пути</b><small>Остатки появятся на «${esc(locName(st.to))}», когда там нажмут «Принять». Выключено — товар переедет сразу.</small></span><input type="checkbox" data-act-input="fl" data-k="transit"${st.transit ? ' checked' : ''}><span class="m-switch"></span></label>`)}
            <div class="m-gap"></div>${fText('note', 'Комментарий — необязательно', st.note, 'Например, везёт курьер')}`,
          input: (k, t) => { if (k === 'transit') st.transit = t.checked; else if (k === 'note') st.note = t.value; } }
      ],
      review: () => { const p = picked(); return { rows: [{ t: 'Откуда и куда', v: `${locName(st.from)} → ${locName(st.to)}`, s: 0 }, ...p.map(e => ({ t: e.x.name, v: `${e.n} шт.`, s: 1 })), { t: 'Как везём', v: st.transit ? 'В пути — примут на месте' : 'Сразу на месте', s: 2 }, ...(st.note ? [{ t: 'Комментарий', v: st.note, s: 2 }] : [])], total: ['По закупке', money(sum(p, e => e.n * e.x.cost))] }; },
      save: async () => {
        if (!deskQuiet(() => openMove({ from: st.from }))) { deskDrop(); return false; }
        $m('mvFrom').value = st.from; $m('mvTo').value = st.to; $m('mvNote').value = st.note; $m('mvTransit').checked = st.transit;
        mvPick = Object.fromEntries(picked().map(e => [e.x.id, e.n]));
        saveMove();
        const ok = !deskBox(); deskDrop(); return ok;
      }
    });
  }

  /* ---------- Закупки без счёта: на каждом шаге — закупка и счёт, с которого за неё платили ---------- */
  function pendFlow(ids) {
    const list = ids.map(id => findStock(id)).filter(x => x && x.payAcc === 'later');
    if (!list.length) return mToast('У всех закупок уже указан счёт');
    if (!data.accounts.some(a => !a.archived)) return mToast('Сначала добавьте счёт: Настройки → Деньги и налоги');
    const st = { acc: {} };
    const accOpts = () => data.accounts.filter(a => !a.archived).map(a => ({ v: a.id, t: a.name, s: `остаток ${money(accBalance(a.id))}` })).concat({ v: 'none', t: 'Не учитывать в деньгах', s: 'платили не из денег бизнеса' });
    const accName = v => (v === 'none' ? 'Не учитывать в деньгах' : (accById(v) || {}).name || '');
    flow({
      title: list.length > 1 ? 'Закупки без счёта' : 'Закупка без счёта', stepWord: 'Закупка', saveLabel: 'Сохранить', state: st,
      steps: list.map(x => ({
        q: x.name, hint: `${x.batchQty} шт. на ${money(buyAmount(x))}, куплено ${fmtDay(x.purchaseAt || x.receivedAt)}`,
        body: () => flLabel('С какого счёта платили') + choice('acc', accOpts(), st.acc[x.id] || '', ' is-list'),
        on: (k, d) => { st.acc[x.id] = d.v; return 'next'; },
        ok: () => (st.acc[x.id] ? '' : 'Выберите счёт')
      })),
      review: () => ({ rows: list.map((x, i) => ({ t: `${x.name}, ${money(buyAmount(x))}`, v: accName(st.acc[x.id]), s: i })),
        total: ['Спишется со счетов', money(sum(list.filter(x => st.acc[x.id] !== 'none'), buyAmount))], note: 'Каждая сумма спишется датой своей покупки.' }),
      save: async () => {
        list.forEach(x => { if (!deskQuiet(() => openPendModal([x.id]))) return; deskSet('pendAcc', st.acc[x.id]); savePend(); });
        deskDrop();
        mToast(list.length > 1 ? `Счёт указан для ${plural(list.length, ['закупки', 'закупок', 'закупок'])}` : `Готово: ${accName(st.acc[list[0].id])}`);
        return true;
      }
    });
  }
  /* ---------- Продажа комплектующих: что продаём → где и почём ----------
     Сохраняет savePartsSale из app.js (через его окно, открытое незаметно), после — окно продажи, как на компьютере. */
  function partsSaleFlow(id0 = 0) {
    const avail = () => psAvail().sort((a, b) => allCatNames().indexOf(a.cat) - allCatNames().indexOf(b.cat) || a.name.localeCompare(b.name, 'ru'));
    if (!avail().length) return mToast('На складе нет комплектующих в наличии');
    const x0 = id0 ? findStock(id0) : null;
    const st = { pick: x0 && x0.qty > 0 && isArrived(x0) ? { [x0.id]: 1 } : {}, plat: '', price: '', name: '', q: '' };
    const picked = () => Object.keys(st.pick).map(id => ({ x: findStock(+id), n: st.pick[id] })).filter(e => e.x && e.n > 0);
    const cost = () => round2(sum(picked(), e => e.n * e.x.cost));
    const units = () => sum(picked(), e => e.n);
    const sale = () => Math.max(0, num(cleanNum(st.price)));
    const gain = () => { const s = sale(), p = platformInfo(st.plat), fee = p && p.fee ? p.fee : 0; return s ? round2(s * (1 - fee / 100) - cost() - Math.round(s * taxRate(st.plat))) : null; };
    const autoName = () => { const p = picked(); return p.length === 1 ? p[0].x.name + (p[0].n > 1 ? ` ×${p[0].n}` : '') : `Комплектующие: ${plural(units(), ['деталь', 'детали', 'деталей'])}`; };
    const listHtml = () => { const g = byCat(avail().filter(x => qMatch(x, st.q) || st.pick[x.id])); return g.length ? g.map(c => flLabel(c.cat) + plate(c.items.map(x => stepRow('p', x.id, st.pick[x.id] || 0, x.qty, x.name, `${x.qty} шт. на складе, ${money(x.cost)} за шт.`, st.pick[x.id] ? ' is-diff' : '')).join(''))).join('') : plate(empty('search', 'Ничего не нашлось', 'Измените запрос.')); };
    const pickTxt = () => (units() ? `${plural(units(), ['деталь', 'детали', 'деталей'])}, себестоимость ${money(cost())}` : 'Отметьте, что продаёте, кнопкой «+»');
    const gainTxt = () => { const g = gain(); return g == null ? 'Укажите цену — покажем примерную прибыль' : `Прибыль ≈ ${g < 0 ? '−' : '+'}${money(Math.abs(g))}${platformInfo(st.plat) || taxRate(st.plat) ? ' после комиссии и налога' : ''}`; };
    const platOpts = () => [{ v: '', t: 'Не выбрана', s: 'укажете позже' }].concat(platforms().map(p => ({ v: p.name, t: p.name, s: p.fee ? `комиссия ${p.fee}%` : '' })));
    flow({
      title: 'Продажа комплектующих', saveLabel: 'Создать продажу', state: st,
      steps: [
        { q: 'Что продаём?', hint: 'Детали в наличии',
          body: () => `<p class="m-flow-calc is-top" id="flCalc">${esc(pickTxt())}</p>${avail().length > 6 ? findBox('q', st.q, 'Найти деталь') + '<div class="m-gap"></div>' : ''}<div id="flList">${listHtml()}</div>`,
          on: (k, d) => { const x = findStock(+d.id); if (x) st.pick[x.id] = Math.max(0, Math.min(x.qty, (st.pick[x.id] || 0) + +d.d)); return 'draw'; },
          input: (k, t, s, area) => {
            if (k === 'q') { st.q = t.value; swap(area.querySelector('#flList'), listHtml()); }
            else if (k === 'p-in') { const x = findStock(+t.dataset.id); if (!x) return; st.pick[x.id] = Math.min(x.qty, +t.value.replace(/\D/g, '') || 0); t.closest('.m-row').classList.toggle('is-diff', st.pick[x.id] > 0); }
            const c = area.querySelector('#flCalc'); if (c) c.textContent = pickTxt();
          },
          ok: () => (picked().length ? '' : 'Выберите хотя бы одну деталь') },
        { q: 'Где и почём?', hint: () => pickTxt(), focus: '[data-k="price"]',
          body: () => `<p class="m-flow-calc is-top" id="flCalc">${esc(gainTxt())}</p><div class="m-flow-fields">${fNum('price', 'Цена продажи', st.price, '₽')}</div>
            ${flLabel('Площадка')}${choice('plat', platOpts(), st.plat, ' is-list')}
            <div class="m-gap"></div>${fText('name', 'Название продажи — необязательно', st.name, autoName(), ' maxlength="80"')}`,
          on: (k, d) => { st.plat = d.v; return 'draw'; },
          input: (k, t, s, area) => { st[k] = t.value; const c = area.querySelector('#flCalc'); if (c) c.textContent = gainTxt(); } }
      ],
      review: () => {
        const g = gain();
        return { rows: [...picked().map(e => ({ t: `${e.x.cat}, ${money(e.x.cost)} за шт.`, v: `${e.x.name}${e.n > 1 ? ` × ${e.n}` : ''}`, s: 0 })),
          { t: 'Цена продажи', v: sale() ? money(sale()) : '', s: 1 }, { t: 'Площадка', v: st.plat || 'не выбрана', s: 1 }, { t: 'Название', v: st.name.trim() || autoName(), s: 1 }],
        total: g == null ? ['Себестоимость', money(cost())] : ['Прибыль ≈', `${g < 0 ? '−' : ''}${money(Math.abs(g))}`],
        note: 'Детали спишутся со склада. Статус, деньги и дату оплаты укажете в карточке продажи — она откроется сразу после сохранения.' };
      },
      save: async () => {
        if (!deskQuiet(() => openPartsSale())) { deskDrop(); return false; }
        psSel = Object.fromEntries(picked().map(e => [e.x.id, e.n]));
        deskSet('psName', st.name.trim()); deskSet('psPlatform', st.plat); deskSet('psPrice', sale() ? String(sale()) : '');
        const n0 = data.builds.length;
        savePartsSale();
        const ok = data.builds.length > n0;
        if (!ok) { deskDrop(); return false; }
        MODAL.mute = false; // окно продажи (откроется через мгновение) — уже обычным экраном
        return true;
      }
    });
  }

  /* ---------- Шаблон сборки: название и цена → детали ----------
     Правка идёт в tplEdit, как на компьютере; окно редактора app.js открыто незаметно (MODAL.mute),
     его функции добавляют детали, замены и сохраняют. Каталоги и выбор со склада — обычными экранами. */
  let tplOn = false;
  function tplFlow(id = 0, preset = null) {
    const t0 = id ? data.templates.find(x => x.id === id) : null;
    if (id && !t0) return;
    tplEdit = JSON.parse(JSON.stringify(preset || t0 || { id: 0, name: '', price: 0, offerId: '', plan: 0, parts: [] }));
    tplOn = true;
    if (!deskQuiet(() => renderTemplateEditor())) { tplOn = false; deskDrop(); return; }
    const st = { sub: null, alt: 0, btns: [] };
    const T = () => tplEdit;
    const editorBack = () => { st.sub = null; st.alt = 0; if (!$m('tplName')) renderTemplateEditor(); };
    const units = () => sum(T().parts, s => s.qty);
    const nowTxt = () => { if (!T().parts.length) return 'Добавьте детали — со склада, из «Моих моделей» или из каталога'; const s = templateStatus(migrateTemplate(T())), miss = s.missing.map(m => slotLabel(m.slot) + (m.need > 1 ? ' ×' + m.need : '')).join(', ');
      // missing — чего не хватает на ЕЩЁ один компьютер; при made > 0 так и пишем, иначе «можно 1, не хватает того же» звучит как ошибка
      if (!s.made) return miss ? `Со склада собрать пока нельзя. Не хватает: ${miss}` : 'Со склада собрать пока нельзя';
      return `Со склада можно собрать: ${s.made}${miss ? `. Для ещё одного не хватает: ${miss}` : ''}`; };
    const fitNow = s => { const m = new Map(); data.stock.filter(x => x.qty > 0 && isArrived(x) && slotFits(s, x)).forEach(x => m.set(x.name, (m.get(x.name) || 0) + x.qty)); return [...m].map(([n, q]) => `${n} — ${q} шт.`).join(', '); };
    const partHtml = s => `<div class="m-plate m-tp-part">
        <div class="m-tp-top"><span class="m-tp-ic">${ic(catIcon(s.cat))}</span><span class="m-row-main"><b>${esc(s.name)}</b><small>${esc(s.cat)}${s.spec ? ' · ' + esc(specShort(s.spec)) : ''}</small></span>
          <button type="button" class="m-bi-del" data-act="fl" data-k="del" data-id="${s.id}" aria-label="Убрать деталь">${ic('x')}</button></div>
        ${s.spec ? `<label class="m-toggle m-tp-analog"><span class="m-row-main"><b>Или лучше</b><small>${esc(s.analog ? 'подойдёт любая не хуже: ' + analogText(s.spec) : 'только эта модель и замены')}</small></span><input type="checkbox" data-act-input="fl" data-k="analog" data-id="${s.id}"${s.analog ? ' checked' : ''}><span class="m-switch"></span></label>` : ''}
        ${(s.alts || []).length ? `<div class="m-tp-alts"><small class="m-tp-alts-l">Можно поставить вместо неё</small>${s.alts.map((a, i) => `<span class="m-tp-alt">${esc(a.name)}<button type="button" data-act="fl" data-k="altdel" data-id="${s.id}" data-i="${i}" aria-label="Убрать замену ${esc(a.name)}">${ic('x')}</button></span>`).join('')}</div>` : ''}
        <small class="m-tp-fit">${esc(fitNow(s) ? 'Сейчас подходит: ' + fitNow(s) : 'Сейчас на складе ничего не подходит')}</small>
        <div class="m-tp-foot"><span class="m-step-n"><button type="button" data-act="fl" data-k="qty" data-id="${s.id}" data-d="-1" aria-label="Меньше"${s.qty <= 1 ? ' disabled' : ''}>${ic('minus')}</button><b class="m-tp-q">${s.qty}</b><button type="button" data-act="fl" data-k="qty" data-id="${s.id}" data-d="1" aria-label="Больше"${s.qty >= 16 ? ' disabled' : ''}>${ic('plus')}</button></span>
          <button type="button" class="m-btn m-btn--ghost m-tp-altadd" data-act="fl" data-k="altadd" data-id="${s.id}">${ic('plus')} Замена</button></div></div>`;
    const slot = () => st.alt && T().parts.find(x => x.id === st.alt);
    const part = (d) => T().parts.find(x => x.id === +d.id);
    flow({
      title: t0 ? 'Шаблон сборки' : 'Новый шаблон', saveLabel: 'Сохранить шаблон', state: st, reviewFirst: !!t0,
      onPop: (s, done) => { tplOn = false; if (!done) deskDrop(); },
      onBack: () => { if (!st.sub) return false; editorBack(); return true; },
      canBack: () => !!st.sub,
      // вернулись из каталога или выбора со склада: деталь уже в шаблоне — показываем список
      onResume: (f, s) => { if (st.sub && !$m('nameArea')) { st.sub = null; st.alt = 0; } flowDraw(s); return true; },
      more: t0 ? [{ t: 'Удалить шаблон', danger: true, run: async () => {
        if (!(await confirmBox('Удалить шаблон? Сборки и склад не изменятся.', 'Удалить'))) return false;
        data.templates = data.templates.filter(x => x.id !== id); tplEdit = null;
        deskDrop(); save(); render(); mToast('Шаблон удалён'); return true;
      } }] : [],
      steps: [
        { q: 'Как назовём и почём продаём?', hint: 'Цену можно не указывать', focus: 'input',
          body: () => `<div class="m-flow-fields">${fText('name', 'Название', T().name, 'Например, Игровой ПК R5 / RTX 4060', ' maxlength="80"')}${fNum('price', 'Цена продажи — необязательно', T().price || '', '₽')}</div>`,
          // и в скрытое окно: функции app.js перед каждой правкой состава читают название и цену оттуда
          input: (k, el) => { if (k === 'name') { T().name = el.value; if ($m('tplName')) $m('tplName').value = el.value; } else { T().price = Math.max(0, num(cleanNum(el.value))); if ($m('tplPrice')) $m('tplPrice').value = T().price || ''; } },
          ok: () => (T().name.trim() ? '' : 'Укажите название шаблона') },
        { q: () => (st.sub === 'cat' ? 'Какая деталь?' : st.sub === 'model' ? (slot() ? 'Замена для ' + slot().name : 'Какая модель?') : `Детали · ${units()}`),
          hint: () => (st.sub === 'model' ? optText('sCat') : st.sub ? '' : 'Что входит в компьютер'), noNext: () => !!st.sub,
          body: () => {
            if (st.sub === 'cat') return `${choice('cat', optsOf('sCat'), '', '')}<div class="m-gap"></div><div class="m-btns"><button type="button" class="m-btn m-btn--ghost" data-act="fl" data-k="back">Отмена</button></div>`;
            if (st.sub === 'model') return `${modelBody(st)}<div class="m-gap"></div><div class="m-btns">
                <button type="button" class="m-btn m-btn--primary" data-act="fl" data-k="addpart">${slot() ? 'Добавить замену' : 'Добавить в шаблон'}</button>
                <button type="button" class="m-btn m-btn--soft" data-act="fl" data-k="fromstock">Выбрать из того, что было на складе</button>
                <button type="button" class="m-btn m-btn--ghost" data-act="fl" data-k="back">Отмена</button></div>`;
            return `<p class="m-flow-calc is-top">${esc(nowTxt())}</p>${T().parts.map(partHtml).join('')}
              <div class="m-btns"><button type="button" class="m-btn m-btn--soft" data-act="fl" data-k="stock">${ic('box')} Со склада или из моих моделей</button>
              <button type="button" class="m-btn m-btn--ghost" data-act="fl" data-k="add">${ic('plus')} Из каталога или вручную</button></div>`;
          },
          on: (k, d) => {
            const s = part(d);
            if (k === 'qty' && s) s.qty = Math.min(16, Math.max(1, s.qty + +d.d));
            else if (k === 'del' && s) T().parts = T().parts.filter(x => x !== s);
            else if (k === 'altdel' && s) s.alts.splice(+d.i, 1);
            else if (k === 'stock') { openTemplatePartPicker(0); return ''; }
            else if (k === 'add') { st.alt = 0; openTemplatePartForm(0); st.sub = 'cat'; }
            else if (k === 'altadd' && s) { st.alt = s.id; openTemplatePartForm(s.id); st.sub = 'model'; }
            else if (k === 'cat') { deskSet('sCat', d.v); st.sub = 'model'; }
            else if (k === 'btn') { const b = st.btns[+d.i]; if (b) b.click(); return 'later'; }
            else if (k === 'addpart') { if (!dv('sName').trim()) { mToast('Выберите модель или впишите название'); return ''; } const b = $m('modalRoot').querySelector('[data-action="tpl-part-add"]'); if (b) b.click(); editorBack(); }
            else if (k === 'fromstock') { openTemplatePartPicker(st.alt); return ''; }
            else if (k === 'back') editorBack();
            else return '';
            if (!st.sub && $m('tplName')) renderTemplateEditor(); // скрытый редактор — в том же состоянии
            return 'draw';
          },
          input: (k, el) => {
            if (k === 'analog') { const s = part(el.dataset); if (s) s.analog = el.checked; const sm = el.closest('.m-toggle').querySelector('small'); if (sm && s) sm.textContent = s.analog ? 'подойдёт любая не хуже: ' + analogText(s.spec) : 'только эта модель и замены'; }
            else if (k === 'mirror') { const m = $m(el.dataset.id); if (m) { m.value = el.value; fire(m, 'input'); } }
          },
          ok: () => (st.sub ? 'Сначала добавьте деталь или нажмите «Отмена»' : T().parts.length ? '' : 'Добавьте хотя бы одну деталь') }
      ],
      review: () => ({
        rows: [{ t: 'Название', v: T().name.trim(), s: 0 }, { t: 'Цена продажи', v: T().price ? money(T().price) : 'не указана', s: 0 },
          ...(T().parts.length ? T().parts.map(s => ({ t: `${s.cat}${(s.alts || []).length ? ', замен: ' + s.alts.length : ''}${s.analog && s.spec ? ', или лучше' : ''}`, v: s.name + (s.qty > 1 ? ` × ${s.qty}` : ''), s: 1 })) : [{ t: 'Детали', v: '', s: 1 }])],
        note: nowTxt()
      }),
      save: async () => {
        if (!T().name.trim()) { mToast('Укажите название шаблона'); return false; }
        if (!T().parts.length) { mToast('Добавьте хотя бы одну деталь'); return false; }
        editorBack();
        renderTemplateEditor();
        $m('tplName').value = T().name; $m('tplPrice').value = T().price || '';
        saveTemplate();
        const ok = !deskBox(); deskDrop(); return ok;
      }
    });
  }
  window.openTemplateEditor = (id, preset) => tplFlow(id, preset); // «Новый шаблон», «Состав», «Шаблон из этой сборки»

  /* ---------- Прайс-лист работ: название → работы и цены → что записывается само ----------
     Правка идёт в копии (plEdit, как на компьютере), сохраняет savePriceList из app.js. */
  function priceListFlow(id = 0) {
    const l0 = data.priceLists.find(x => x.id === id);
    const st = { l: JSON.parse(JSON.stringify(l0 || { id: 0, name: '', items: [], autoBuild: 0, autoCheck: [], autoParts: [] })), edit: null };
    const l = st.l;
    l.autoCheck = l.autoCheck || []; l.autoParts = l.autoParts || [];
    const named = () => l.items.filter(i => i.name.trim());
    const pcItems = () => named().filter(i => i.unit === 'pc');
    const groups = () => [...new Set([...WORK_GROUPS, ...l.items.map(i => i.group)])];
    const UNITS = Object.entries(WORK_UNITS).map(([v, t]) => ({ v, t: v === 'pct' ? '%' : t }));
    // работа — две строки: название; цена, за что платим, удалить
    const itemHtml = (i, k) => `<div class="m-pl-item">
        <input class="m-input m-pl-name" data-act-input="fl" data-k="name" data-i="${k}" value="${esc(i.name)}" placeholder="Название работы" maxlength="100" autocomplete="off" aria-label="Название работы">
        <div class="m-pl-nums"><span class="m-num-in"><input class="m-input" data-act-input="fl" data-k="price" data-i="${k}" type="text" inputmode="decimal" value="${i.price || ''}" placeholder="0" autocomplete="off" aria-label="Цена: ${esc(i.name)}"><i>${i.unit === 'pct' ? '%' : '₽'}</i></span>
          <select class="m-input" data-act-input="fl" data-k="unit" data-i="${k}" aria-label="Как оплачивается">${UNITS.map(u => `<option value="${u.v}"${u.v === i.unit ? ' selected' : ''}>${esc(u.t)}</option>`).join('')}</select>
          <button type="button" class="m-bi-del" data-act="fl" data-k="del" data-i="${k}" aria-label="Удалить работу">${ic('x')}</button></div></div>`;
    const sel = (k, i, list, cur, aria) => `<select class="m-input" data-act-input="fl" data-k="${k}" data-i="${i}" aria-label="${esc(aria)}">${list.map(o => `<option value="${esc(o.v)}"${String(o.v) === String(cur) ? ' selected' : ''}>${esc(o.t)}</option>`).join('')}</select>`;
    const workOpts = first => [{ v: 0, t: first }].concat(pcItems().map(i => ({ v: i.id, t: i.name })));
    const autoBuildTxt = () => (l.autoBuild === -1 ? 'Ничего не записывать' : (pcItems().find(i => i.id === l.autoBuild) || {}).name || 'Первая работа из группы «Сборка»');
    flow({
      title: l0 ? 'Прайс-лист' : 'Новый прайс-лист', saveLabel: 'Сохранить', state: st, reviewFirst: !!l0,
      // то же, что «Удалить прайс-лист» на компьютере (pl-del)
      more: l0 ? [{ t: 'Удалить прайс-лист', danger: true, run: async () => {
        if (!(await confirmBox('Удалить прайс-лист? Уже записанные работы и начисления сохранятся.', 'Удалить'))) return false;
        data.priceLists = data.priceLists.filter(x => x.id !== id);
        data.staff.forEach(x => { if (x.priceList === id) x.priceList = 0; });
        save(); render(); mToast('Прайс-лист удалён');
        setTimeout(openPriceLists, 450); // обратно к списку прайс-листов, как после сохранения
        return true;
      } }] : [],
      steps: [
        { q: 'Как назовём прайс-лист?', hint: 'Например, по должности', focus: 'input',
          body: () => `<div class="m-flow-fields">${fText('name', 'Название', l.name, 'Например, Сборщик', ' maxlength="60"')}</div>`,
          input: (k, t) => { l.name = t.value; },
          ok: () => (l.name.trim() ? '' : 'Укажите название прайс-листа') },
        { q: () => (st.edit != null ? 'В какую группу?' : 'Работы и цены'), noNext: () => st.edit != null,
          hint: () => (st.edit != null ? '' : 'Работы с нулевой ценой сотрудник не видит'),
          body: () => (st.edit != null
            ? `${choice('grp', groups().map(v => ({ v, t: v })), '')}<div class="m-gap"></div><div class="m-btns"><button type="button" class="m-btn m-btn--ghost" data-act="fl" data-k="grpcancel">Отмена</button></div>`
            : `${l.items.length ? '' : `<div class="m-btns"><button type="button" class="m-btn m-btn--soft" data-act="fl" data-k="preset">${ic('layers')} Заполнить типовыми работами</button></div><div class="m-gap"></div>`}
              ${groups().filter(g => l.items.some(i => i.group === g)).map(g => flLabel(g) + plate(l.items.map((i, k) => (i.group === g ? itemHtml(i, k) : '')).join(''))).join('')}
              <div class="m-gap"></div><div class="m-btns"><button type="button" class="m-btn m-btn--ghost" data-act="fl" data-k="add">${ic('plus')} Добавить работу</button></div>`),
          on: (k, d) => {
            if (k === 'preset') l.items = WORK_PRESET.map(([group, name, unit]) => ({ id: uid(), group, name, unit, price: 0 }));
            else if (k === 'add') st.edit = 'new';
            else if (k === 'grpcancel') st.edit = null;
            else if (k === 'grp') {
              l.items.push({ id: uid(), group: d.v, name: '', price: 0, unit: 'pc' }); st.edit = null;
              const i = l.items.length - 1;
              setTimeout(() => { const s = top(); const inp = s && s.el.querySelector(`[data-k="name"][data-i="${i}"]`); if (inp) { inp.closest('.m-pl-item').scrollIntoView({ block: 'center' }); inp.focus({ preventScroll: true }); } }, 30);
            } else if (k === 'del') l.items.splice(+d.i, 1);
            return 'draw';
          },
          input: (k, t, s, area) => {
            const i = l.items[+t.dataset.i];
            if (!i) return;
            if (k === 'name') i.name = t.value;
            else if (k === 'price') i.price = Math.max(0, num(cleanNum(t.value)));
            else if (k === 'unit') { i.unit = t.value; const u = t.parentElement.querySelector('.m-num-in i'); if (u) u.textContent = i.unit === 'pct' ? '%' : '₽'; }
          },
          ok: () => (!named().length ? 'Добавьте хотя бы одну работу' : l.items.some(i => i.unit === 'pct' && i.price > 100) ? 'Процент не может быть больше 100' : '') },
        { q: 'Что записывается само?', hint: 'Работа появится у сотрудника и будет ждать вашего подтверждения',
          body: () => `${flLabel('Когда сотрудник сохраняет сборку')}${sel('auto', 0, [{ v: 0, t: 'Первая работа из группы «Сборка»' }].concat(pcItems().map(i => ({ v: i.id, t: i.name }))).concat({ v: -1, t: 'Ничего не записывать' }), l.autoBuild || 0, 'Работа при сборке')}
            ${flLabel('При отгрузке по чек-листу')}${checkItems().length ? plate(checkItems().map((p, n) => { const cur = l.autoCheck.find(r => r.point === p); return `<div class="m-row m-pl-rule"><span class="m-row-main"><b>${esc(p)}</b></span>${sel('chk', n, workOpts('Не записывать'), cur ? cur.item : 0, 'Работа за пункт: ' + p)}</div>`; }).join('')) : `<p class="m-note">В чек-листе пока нет пунктов.</p>`}
            ${flLabel('За каждую деталь в сборке')}${l.autoParts.length ? plate(l.autoParts.map((r, n) => `<div class="m-row m-pl-rule is-two">${sel('pc', n, [...new Set([...allCatNames(), r.cat])].map(c => ({ v: c, t: c })), r.cat, 'Категория деталей')}${sel('pw', n, workOpts('Выберите работу'), r.item, 'Работа')}<button type="button" class="m-bi-del" data-act="fl" data-k="ruledel" data-i="${n}" aria-label="Убрать правило">${ic('x')}</button></div>`).join('')) : ''}
            <div class="m-btns"><button type="button" class="m-btn m-btn--ghost" data-act="fl" data-k="ruleadd">${ic('plus')} Добавить правило</button></div>
            <p class="m-note">Например, в сборке 8 вентиляторов — запишется «Установка вентилятора» × 8. Подходят только работы за штуку.</p>`,
          on: (k, d) => { if (k === 'ruleadd') l.autoParts.push({ cat: allCatNames()[0] || '', item: 0 }); else if (k === 'ruledel') l.autoParts.splice(+d.i, 1); return 'draw'; },
          input: (k, t) => {
            const n = +t.dataset.i;
            if (k === 'auto') l.autoBuild = num(t.value);
            else if (k === 'chk') { const p = checkItems()[n]; l.autoCheck = l.autoCheck.filter(r => r.point !== p); if (num(t.value)) l.autoCheck.push({ point: p, item: num(t.value) }); }
            else if (k === 'pc' && l.autoParts[n]) l.autoParts[n].cat = t.value;
            else if (k === 'pw' && l.autoParts[n]) l.autoParts[n].item = num(t.value);
          } }
      ],
      review: () => {
        const priced = named().filter(i => i.price > 0);
        return { rows: [{ t: 'Название', v: l.name.trim(), s: 0 },
          ...(priced.length ? priced.map(i => ({ t: i.group, v: `${i.name} — ${plUnitText(i)}`, s: 1 })) : [{ t: 'Работы', v: named().length ? 'у всех нулевая цена' : '', s: 1 }]),
          ...(named().length > priced.length ? [{ t: 'Без цены (сотрудник не видит)', v: plural(named().length - priced.length, ['работа', 'работы', 'работ']), s: 1 }] : []),
          { t: 'При сборке', v: autoBuildTxt(), s: 2 },
          { t: 'По чек-листу', v: l.autoCheck.length ? plural(l.autoCheck.length, ['пункт', 'пункта', 'пунктов']) : 'не записывать', s: 2 },
          { t: 'За детали в сборке', v: l.autoParts.filter(r => r.item).length ? plural(l.autoParts.filter(r => r.item).length, ['правило', 'правила', 'правил']) : 'нет', s: 2 }],
        note: 'Назначьте прайс-лист сотруднику в его карточке: он будет отмечать сделанное в своём приложении.' };
      },
      save: async () => {
        if (!l.name.trim()) { mToast('Укажите название прайс-листа'); return false; }
        if (!named().length) { mToast('Добавьте хотя бы одну работу'); return false; }
        plEdit = JSON.parse(JSON.stringify(l));
        if (!deskQuiet(() => renderPriceList(true))) { deskDrop(); return false; }
        savePriceList();
        const ok = !deskBox() || !plEdit;
        deskDrop();
        return ok;
      }
    });
  }

  /* ---------- Скупка и trade-in: что принесли → что внутри и почём → кто принёс → расчёт → что делаем ----------
     Сохраняет saveBuyin из app.js (через его окно, открытое незаметно), поэтому выкуп, склад и деньги — как на компьютере. */
  function buyinFlow(id = 0, preset = {}) {
    const t = id ? findBuyin(id) : null;
    if (id && (!t || t.status !== 'eval')) return;
    const c = t && findClient(t.clientId);
    const method = t ? t.method : preset.method === 'tradein' ? 'tradein' : 'cash', kind = t ? t.kind : preset.kind === 'parts' ? 'parts' : 'pc';
    const accDef = m => defAcc(m === 'tradein' ? 'sales' : 'purchases') || 'none';
    const st = { kind, method, acc: t && t.payAcc ? t.payAcc : accDef(method), accSet: !!t, name: c ? c.name : '', phone: c ? c.phone || c.email || '' : '',
      title: t ? t.title : '', cond: t ? t.cond : '', items: (t && t.items.length ? t.items : biSeedRows(kind)).map(x => ({ ...x })), mode: t ? 'eval' : '', catFor: null };
    const named = () => st.items.filter(x => x.name.trim());
    const total = () => round2(sum(named(), x => x.qty * x.price));
    const sumTxt = () => (named().length ? `Итого выкуп ${money(total())}, ${plural(sum(named(), x => x.qty), ['деталь', 'детали', 'деталей'])}` : 'Впишите, что внутри и сколько платим за штуку');
    const accOpts = () => data.accounts.filter(a => !a.archived).map(a => ({ v: a.id, t: a.name, s: `остаток ${money(accBalance(a.id))}` })).concat({ v: 'none', t: 'Не учитывать в деньгах', s: 'платим не из денег бизнеса' });
    const accName = v => (v === 'none' || !v ? 'Не учитывать в деньгах' : (accById(v) || {}).name || '');
    const buyErr = () => (!named().length ? 'Добавьте хотя бы одну позицию с названием' : !st.name.trim() && !st.phone.trim() ? 'Укажите, у кого выкупаем: имя или телефон' : '');
    const MODES = { stock: ['Выкупить и разобрать на склад', 'детали встанут на склад как б/у'], whole: ['Выкупить и продать целиком', 'компьютер сразу пойдёт в продажу'], eval: ['Только оценка', 'клиент думает, деньги и склад не меняются'] };
    const itemHtml = (x, i) => `<div class="m-plate m-bi-item">
        <div class="m-bi-head"><button type="button" class="m-bi-cat" data-act="fl" data-k="catof" data-i="${i}">${ic(catIcon(x.cat))}<span data-catlab="${i}">${esc(x.cat)}</span>${ic('chevronRight', 'm-bi-chev')}</button>
          <button type="button" class="m-bi-del" data-act="fl" data-k="del" data-i="${i}" aria-label="Убрать позицию">${ic('x')}</button></div>
        <input class="m-input" data-act-input="fl" data-k="name" data-i="${i}" list="flNames" value="${esc(x.name)}" placeholder="${esc(BI_HINTS[x.cat] || 'Название')}" maxlength="120" autocomplete="off" enterkeyhint="next" aria-label="Название">
        <div class="m-bi-nums"><span class="m-num-in"><input class="m-input" data-act-input="fl" data-k="qty" data-i="${i}" type="text" inputmode="numeric" value="${x.qty}" autocomplete="off" aria-label="Штук"><i>шт.</i></span>
          <span class="m-num-in"><input class="m-input" data-act-input="fl" data-k="price" data-i="${i}" type="text" inputmode="decimal" value="${x.price || ''}" placeholder="0" autocomplete="off" aria-label="Цена выкупа за штуку"><i>₽/шт.</i></span></div>
        <small class="m-bi-ref" data-ref="${i}">${esc(biRef(x.name))}</small></div>`;
    const later2 = fn => setTimeout(() => { const s = top(); if (s && s.flow) fn(s.el); }, 30);
    // выкуп, оценка или отказ — через окно app.js с теми же полями
    const doSave = async mode => {
      if (mode === 'stock' || mode === 'whole') { const err = buyErr(); if (err) { mToast(err); return false; } }
      if (mode === 'whole' && st.kind !== 'pc') { mToast('Целиком продаётся только компьютер'); return false; }
      if (!deskQuiet(() => openBuyin(id, { kind: st.kind, method: st.method }))) { deskDrop(); return false; }
      biKind = st.kind;
      $m('biClient').value = st.name.trim(); $m('biPhone').value = st.phone.trim(); $m('biTitle').value = st.title.trim(); $m('biCond').value = st.cond.trim();
      setBiRows(st.items.map(x => ({ ...x, name: x.name.trim() })));
      $m('biMethod').value = st.method; $m('biAcc').value = st.acc || 'none';
      saveBuyin(id, mode);
      const ok = !deskBox(); deskDrop(); return ok;
    };
    flow({
      title: t ? `Скупка № ${t.no}` : st.method === 'tradein' ? 'Trade-in' : 'Приём б/у', state: st, reviewFirst: !!t,
      saveLabel: () => (st.mode === 'eval' || !st.mode ? 'Сохранить оценку' : `Выкупить за ${money(total())}`),
      more: t ? [{ t: 'Выкупить и разобрать на склад', run: () => doSave('stock') }, ...(kind === 'pc' ? [{ t: 'Выкупить и продать целиком', run: () => doSave('whole') }] : []), { t: 'Клиент отказался', danger: true, run: () => doSave('decline') }] : [],
      steps: [
        { q: 'Что принесли?', hint: 'Компьютер целиком или отдельные детали',
          body: () => `${choice('kind', [{ v: 'pc', t: 'Компьютер', s: 'оценим по деталям' }, { v: 'parts', t: 'Детали', s: 'видеокарта, память…' }], st.kind)}
            <div class="m-gap"></div><div class="m-flow-fields">${fText('title', 'Как назвать — необязательно', st.title, st.kind === 'pc' ? 'Например, ПК на i5 и GTX 1660' : 'Например, RTX 3060 и память', ' maxlength="100"')}
            ${fText('cond', 'Состояние и комплектация — необязательно', st.cond, 'Всё работает, без коробок', ' maxlength="300"')}</div>`,
          on: (k, d) => { if (d.v !== st.kind) { const blank = !st.items.some(x => x.name.trim() || x.price); st.kind = d.v; if (blank) st.items = biSeedRows(st.kind); if (st.kind !== 'pc' && st.mode === 'whole') st.mode = ''; } return 'draw'; },
          input: (k, el) => { st[k] = el.value; } },
        { q: () => (st.catFor == null ? 'Что внутри и почём?' : st.catFor === 'new' ? 'Какая деталь?' : 'Какая категория?'),
          hint: () => (st.catFor == null ? 'Строки без названия не сохранятся' : ''), noNext: () => st.catFor != null,
          body: () => (st.catFor != null
            ? `${choice('cat', allCatNames().map(v => ({ v, t: v })), st.catFor === 'new' ? '' : (st.items[st.catFor] || {}).cat)}<div class="m-gap"></div><div class="m-btns"><button type="button" class="m-btn m-btn--ghost" data-act="fl" data-k="catcancel">Отмена</button></div>`
            : `<p class="m-flow-calc is-top" id="flCalc">${esc(sumTxt())}</p>${st.items.map(itemHtml).join('')}
              <div class="m-gap"></div><div class="m-btns"><button type="button" class="m-btn m-btn--ghost" data-act="fl" data-k="add">${ic('plus')} Добавить позицию</button></div>
              <datalist id="flNames">${[...new Set(data.stock.map(x => x.name))].slice(0, 500).map(n => `<option value="${esc(n)}">`).join('')}</datalist>`),
          on: (k, d) => {
            if (k === 'add') { st.catFor = 'new'; later2(el => { el.scrollTop = 0; }); }
            else if (k === 'catof') { st.catFor = +d.i; later2(el => { el.scrollTop = 0; }); }
            else if (k === 'catcancel') st.catFor = null;
            else if (k === 'cat') {
              let i = st.catFor;
              if (i === 'new') { st.items.push({ name: '', cat: d.v, qty: 1, price: 0 }); i = st.items.length - 1; } else if (st.items[i]) st.items[i].cat = d.v;
              st.catFor = null;
              later2(el => { const inp = el.querySelector(`[data-k="name"][data-i="${i}"]`); if (inp) { inp.closest('.m-bi-item').scrollIntoView({ block: 'center' }); if (!inp.value) inp.focus({ preventScroll: true }); } });
            }
            else if (k === 'del') { st.items.splice(+d.i, 1); if (!st.items.length) st.items = biSeedRows('parts'); }
            return 'draw';
          },
          input: (k, el, s, area) => {
            const i = +el.dataset.i, x = st.items[i];
            if (!x) return;
            if (k === 'name') {
              x.name = el.value;
              const m = data.stock.find(y => y.name.toLowerCase() === x.name.trim().toLowerCase());
              if (m && m.cat !== x.cat) { x.cat = m.cat; const lab = area.querySelector(`[data-catlab="${i}"]`); if (lab) lab.textContent = m.cat; }
              const r = area.querySelector(`[data-ref="${i}"]`); if (r) r.textContent = biRef(x.name);
            } else if (k === 'qty') x.qty = Math.max(1, Math.floor(num(cleanNum(el.value), 1)));
            else if (k === 'price') x.price = round2(Math.max(0, num(cleanNum(el.value))));
            const cl = area.querySelector('#flCalc'); if (cl) cl.textContent = sumTxt();
          },
          ok: () => (st.items.some(x => !x.name.trim() && x.price > 0) ? 'У позиции с ценой не указано название' : '') },
        { q: 'Кто принёс?', hint: 'Чтобы выкупить, нужно имя или телефон', focus: 'input',
          body: () => `<div class="m-flow-fields">${fText('name', 'Имя', st.name, 'Например, Алексей', ' list="flCli" maxlength="80" autocapitalize="words"')}${fText('phone', 'Телефон или e-mail — необязательно', st.phone, '+7…', ' maxlength="64"')}</div>
            <datalist id="flCli">${data.clients.slice(0, 500).map(x => `<option value="${esc(x.name)}">`).join('')}</datalist>`,
          input: (k, el, s, area) => {
            if (k === 'phone') { st.phone = el.value; return; }
            st.name = el.value;
            const cl = data.clients.find(x => x.name.toLowerCase() === st.name.trim().toLowerCase());
            if (cl && !st.phone.trim()) { st.phone = cl.phone || cl.email || ''; const p = area.querySelector('[data-k="phone"]'); if (p) p.value = st.phone; }
          } },
        { q: 'Как рассчитываемся?', hint: () => (st.method === 'tradein' ? 'Клиент доплачивает разницу за покупку' : 'Выплатим клиенту деньги'),
          body: () => `${choice('method', [{ v: 'cash', t: 'Деньгами', s: 'выплатить клиенту' }, { v: 'tradein', t: 'Trade-in', s: 'в счёт покупки' }], st.method)}
            ${flLabel(st.method === 'tradein' ? 'С какого счёта спишется зачёт' : 'С какого счёта платим')}${choice('acc', accOpts(), st.acc, ' is-list')}`,
          on: (k, d) => { if (k === 'method') { st.method = d.v; if (!st.accSet) st.acc = accDef(d.v); } else { st.acc = d.v; st.accSet = true; } return 'draw'; } },
        { q: 'Что делаем сейчас?', hint: () => sumTxt(), skip: () => !!t, noNext: () => !st.mode,
          body: () => choice('mode', Object.keys(MODES).filter(m => m !== 'whole' || st.kind === 'pc').map(v => ({ v, t: MODES[v][0], s: MODES[v][1] })), st.mode, ' is-list'),
          // чего-то не хватает для выкупа — открываем тот шаг, после него сразу «Проверьте и сохраните»
          on: (k, d) => { st.mode = d.v; const err = d.v === 'eval' ? '' : buyErr(); if (!err) return 'next'; mToast(err); return { go: named().length ? 2 : 1 }; },
          ok: () => (st.mode ? '' : 'Выберите, что делаем') }
      ],
      review: () => ({
        rows: [
          { t: 'Что принесли', v: [st.kind === 'pc' ? 'Компьютер' : 'Детали', st.title.trim()].filter((x, i, a) => x && a.indexOf(x) === i).join(': '), s: 0 },
          ...(st.cond.trim() ? [{ t: 'Состояние', v: st.cond.trim(), s: 0 }] : []),
          ...(named().length ? named().map(x => ({ t: `${x.cat}, ${x.qty} шт. по ${money(x.price)}`, v: x.name.trim(), s: 1 })) : [{ t: 'Позиции', v: '', s: 1 }]),
          { t: 'Клиент', v: [st.name.trim(), st.phone.trim()].filter(Boolean).join(', '), s: 2 },
          { t: 'Расчёт', v: st.method === 'tradein' ? 'Trade-in, в счёт покупки' : 'Деньгами', s: 3 },
          { t: st.method === 'tradein' ? 'Зачёт со счёта' : 'Со счёта', v: accName(st.acc), s: 3 },
          ...(t ? [] : [{ t: 'Что делаем', v: (MODES[st.mode] || [])[0] || '', s: 4 }])
        ],
        total: ['Итого выкуп', money(total())],
        note: st.mode === 'eval' ? 'Оценка сохранится в «Скупке», деньги и склад не изменятся.' : biHint(st.method)
      }),
      save: () => doSave(st.mode || 'eval')
    });
  }

  // кнопки этих действий внутри окон компьютерной версии (карточка детали и др.) — тоже ведут в сценарии телефона
  const OWN_DESK = ['stock-add', 'stock-edit', 'mv-new', 'df-new', 'pend-open', 'pend-all', 'wh-writeoff', 'wh-inventory', 'wh-move', 'bi-new', 'bi-open', 'bi-reopen', 'bik-new-pc', 'bik-new-parts', 'bik-new-trade', 'parts-sell', 'pl-new', 'pl-open'];
  window.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-action]');
    if (!b || MODAL.mute || !OWN_DESK.includes(b.dataset.action) || !b.closest('#stack')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const name = b.dataset.action, id = +b.dataset.id || 0;
    if (deskBox()) closeModal();
    setTimeout(() => (name === 'df-new' ? writeoffFlow(id, 'hold') : act(name, id ? { id } : {})), 80);
  }, true);

  /* =====================================================================================
     ОБЗОР
     ===================================================================================== */
  // те же цифры, что на «Своём столе» компьютера: берём расчёт из dashboard() в app.js целиком
  function dashCtx() {
    let c = null;
    const orig = window.deskHtml;
    window.deskHtml = x => { c = x; return ''; };
    try { dashboard(); } catch (e) { console.error(e); } finally { window.deskHtml = orig; }
    return c;
  }
  function homeScreen() {
    return {
      nav: true,
      html() {
        const hasData = hasLocalData();
        const top = rootHead('Обзор') + `<div class="m-body">${titleBlock('Обзор', companyName())}${demoBar()}`;
        if (!hasData) return top + plate(empty('box', 'Учёт пока пустой', 'Примите первую поставку на склад — потом соберите компьютер и продайте его. Прибыль посчитается сама.', `<div class="m-btns"><button class="m-btn m-btn--primary" data-act="go" data-r="stock-add">Принять поставку</button><button class="m-btn m-btn--soft" data-act="first">Первый запуск и пример</button></div>`)) + '</div>';
        const c = dashCtx();
        if (!c) return top + plate(empty('alert', 'Не удалось посчитать обзор', 'Попробуйте открыть приложение заново.')) + '</div>';
        // на телефоне всё одной колонкой; на планшете (m-cols) — парами рядом
        return top + `<div class="m-cols is-even">${heroHtml(c)}${figsHtml(c)}</div>`
          + `<div class="m-cols"><section>${todoHtml(c)}</section><section>${salesHtml()}</section></div>` + platHtml(c) + '</div>';
      }
    };
  }
  const demoBar = () => (onb.demo ? `<div class="m-plate m-note-plate">${row({ icon: ic('alert'), title: 'Это пример магазина', sub: 'Данные выдуманные и никуда не отправляются. Нажмите, чтобы начать свой учёт.', act: 'demo-exit' })}</div>` : '');
  function heroHtml(c) {
    const maxAbs = Math.max(1, ...c.series.map(m => Math.abs(m.profit)));
    const bars = c.series.map((m, i) => {
      const h = Math.max(4, Math.round(Math.abs(m.profit) / maxAbs * 100));
      const cls = (i === c.series.length - 1 ? ' is-cur' : '') + (m.profit < 0 ? ' is-neg' : '');
      return `<span class="m-bar${cls}"><em>${m.profit ? esc(kShort(m.profit)) : ''}</em><i style="--h:${h}%"></i><small>${esc(m.label)}</small></span>`;
    }).join('');
    const note = c.delta == null ? 'В прошлом месяце продаж не было' : `${c.delta >= 0 ? '+' : '−'}${Math.abs(c.delta)}% к прошлому месяцу`;
    return `<button class="m-plate m-hero" data-act="go" data-r="reports" aria-label="Прибыль за ${esc(c.monthName)}: ${esc(money(c.cur))}. Открыть отчёты">
      <span class="m-hero-top"><span>Прибыль за ${esc(c.monthName)}</span>${chev()}</span>
      <b class="m-hero-num${c.cur < 0 ? ' is-neg' : ''}" data-fit>${esc(money(c.cur))}</b>
      <span class="m-hero-note">${esc(note)}</span>
      <span class="m-bars" aria-hidden="true">${bars}</span></button>`;
  }
  function figsHtml(c) {
    const work = c.pipe.slice(0, 3), workN = work.reduce((a, p) => a + p.n, 0), workSum = work.reduce((a, p) => a + p.sum, 0);
    const fig = (r, t, v, sub) => `<button class="m-fig" data-act="go" data-r="${r}"><small>${esc(t)}</small><b data-fit>${esc(v)}</b><small class="m-fig-sub">${esc(sub)}</small></button>`;
    return `<div class="m-plate"><div class="m-figs">
      ${fig('builds', `Выручка за ${c.monthName}`, money(c.monthRevenue), plural(c.monthSold.length, ['продажа', 'продажи', 'продаж']))}
      ${fig('finance', 'На счетах', money(c.cash), 'все счета')}
      ${fig('warehouse', 'Склад по закупке', money(stockCapital()), c.units + ' шт.')}
      ${fig('builds', 'Сборки в работе', String(workN), workSum ? money(workSum) : 'нет')}
    </div></div>`;
  }
  let todoAll = false;
  function todoHtml(c) {
    const list = c.attn, shown = todoAll ? list : list.slice(0, 5);
    const rows = shown.map(([a, r, text, cnt, , filter, tabName]) => row({ title: text, count: cnt, act: 'go', args: { r: a === 'fin-pend' ? 'pend' : r, f: filter || '', t: tabName || '' } })).join('');
    const more = list.length > shown.length ? `<button class="m-row" type="button" data-act="todo-all"><span class="m-row-main"><b>Показать все дела: ${list.length}</b></span>${chev()}</button>` : '';
    return label('Нужно сделать', list.length ? `<small>${plural(list.length, ['дело', 'дела', 'дел'])}</small>` : '')
      + plate(list.length ? rows + more : empty('check', 'Срочных дел нет', 'Заказы собраны, склад в порядке, долгов с прошедшим сроком нет.'));
  }
  const soldList = () => data.builds.filter(isSold).sort((a, z) => saleDate(z).localeCompare(saleDate(a)) || z.id - a.id);
  function salesHtml() {
    const sold = soldList().slice(0, 5);
    if (!sold.length) return label('Последние продажи') + plate(empty('tag', 'Продаж пока нет', 'Проданные компьютеры и детали появятся здесь с прибылью по каждому.'));
    return label('Последние продажи', '<button type="button" data-act="go" data-r="builds" data-f="Продан">Все</button>') + plate(sold.map(saleRow).join(''));
  }
  const saleRow = b => row({ title: b.name, sub: [b.platform || 'Площадка не указана', saleDate(b) ? fmtDay(saleDate(b)) : ''].filter(Boolean).join(', '), end: money(profit(b)), endSub: 'с ' + money(b.sale), bad: profit(b) < 0, act: 'build', args: { id: b.id } });
  function platHtml(c) {
    if (!c.platRows.length) return '';
    return label('Площадки', '<small>за всё время</small>') + plate(c.platRows.map(([k, v]) => row({ title: k, sub: plural(v.n, ['продажа', 'продажи', 'продаж']), end: money(v.p), bad: v.p < 0 })).join(''));
  }

  /* =====================================================================================
     СКЛАД: позиции, скупка, перемещения
     ===================================================================================== */
  const ST = { tab: 'stock', filter: 'Все', q: '' };
  const STOCK_FILTERS = ['Все', 'В наличии', 'Мало', 'Ожидание', 'Без цены', 'Б/у', 'Брак', 'Архив'];
  function stockScreen() {
    return {
      nav: true,
      html() {
        const t = [['stock', 'Склад']];
        if (data.settings.buyinOn !== false) t.push(['buyin', 'Скупка']);
        if (multiLoc()) t.push(['moves', 'Перемещения']);
        if (!t.some(x => x[0] === ST.tab)) ST.tab = 'stock';
        const sumAll = stockCapital(), units = sum(data.stock, x => x.qty);
        return rootHead('Склад') + `<div class="m-body">${titleBlock(ST.tab === 'buyin' ? 'Скупка и trade-in' : ST.tab === 'moves' ? 'Перемещения' : 'Склад', `${units} шт. на ${money(sumAll)}`)}
          ${t.length > 1 ? tabs(t, ST.tab, 'st-tab') + gap() : ''}${ST.tab === 'buyin' ? buyinBody() : ST.tab === 'moves' ? movesBody() : stockBody()}</div>`;
      },
      soft: scr => { const l = scr.el.querySelector('#stList'); if (l) swap(l, stockList()); }
    };
  }
  // быстрые действия раздела: четыре небольшие кнопки в один ряд
  const quick = (icon, t, a, args, full, sub) => `<button type="button" class="m-act4"${attrs(a, args)} aria-label="${esc(full || t)}">${ic(icon)}<span>${esc(t)}${sub ? `<small>${esc(sub)}</small>` : ''}</span></button>`;
  const fName = f => (f === 'Ожидание' ? 'Ожидается' : f);
  function stockBody() {
    const counts = {};
    STOCK_FILTERS.forEach(f => { const keep = ui.stockFilter; ui.stockFilter = f; const q = ui.stockQuery; ui.stockQuery = ''; counts[f] = filterStock().length; ui.stockFilter = keep; ui.stockQuery = q; });
    const on = ST.filter !== 'Все';
    // фильтры спрятаны в кнопку слева от поиска; выбранный фильтр виден строкой под поиском
    const panel = ST.open ? `<div class="m-filter-panel">${chips(STOCK_FILTERS.map(f => [f, fName(f), counts[f]]).filter(([f, , n]) => f === 'Все' || n || f === ST.filter), ST.filter, 'st-filter')}</div>`
      : on ? `<div class="m-filter-now"><span>Показано: <b>${esc(fName(ST.filter))}</b></span><button type="button" data-act="st-filter" data-v="Все">Показать все</button></div>` : '';
    return `<div class="m-acts4">${quick('plus', 'Приход', 'go', { r: 'stock-add' }, 'Приход: принять детали')}${quick('minus', 'Списать', 'desk', { a: 'wh-writeoff' }, 'Списать: брак, недостача')}${quick('check', 'Пересчёт', 'desk', { a: 'wh-inventory' }, 'Инвентаризация: пересчёт остатков')}${quick('arrowRight', 'Перенос', 'desk', { a: 'wh-move' }, 'Переместить между точками')}</div>${gap()}
      <div class="m-findrow"><button type="button" class="m-filter-btn${on ? ' is-on' : ''}${ST.open ? ' is-open' : ''}" data-act="st-filters" aria-expanded="${!!ST.open}" aria-label="Фильтры${on ? ': ' + esc(fName(ST.filter)) : ''}">${ic(ST.open ? 'x' : 'sliders')}</button>${search('stQ', ST.q, 'Поиск по складу')}</div>
      ${panel}
      <div id="stList">${stockList()}</div>`;
  }
  function stockList() {
    ui.stockFilter = ST.filter; ui.stockQuery = ST.q;
    const list = filterStock();
    if (!list.length) return gap() + plate(ST.q || ST.filter !== 'Все' ? empty('search', 'Ничего не найдено', 'Измените поиск или фильтр.') : empty('box', 'На складе пока пусто', 'Примите первую поставку — детали появятся здесь по категориям.', '<button class="m-btn m-btn--primary" data-act="go" data-r="stock-add">Принять поставку</button>'));
    const groups = [];
    list.forEach(x => { let g = groups.find(y => y.cat === x.cat); if (!g) groups.push(g = { cat: x.cat, items: [] }); g.items.push(x); });
    return groups.map(g => label(g.cat, `<small>${plural(sum(g.items, x => x.qty), ['шт.', 'шт.', 'шт.'])} · ${money(sum(g.items, x => x.qty * x.cost))}</small>`.replace(' · ', ', '))
      + paged('st:' + g.cat, g.items, stockRow)).join('');
  }
  function stockRow(x) {
    const st = [];
    if (x.spec) st.push(specShort(x.spec));
    if (x.needCost) st.push('без цены закупки');
    if (x.qty > 0 && !isArrived(x)) st.push('ждём' + (x.receivedAt ? ' ' + dayOf(x.receivedAt) : ''));
    if (heldDefects(x)) st.push('брак ' + heldDefects(x) + ' шт.');
    if (x.used) st.push('б/у');
    return row({ icon: ic(catIcon(x.cat)), title: x.name, sub: st.filter(Boolean).join(', '), end: `${x.qty} шт.`, endSub: money(x.cost), bad: isLow(x), act: 'desk', args: { a: 'stock-open', id: x.id } });
  }
  /* скупка: поиск по номеру, клиенту, телефону, деталям; фильтр по состоянию — кнопкой слева от поиска */
  const BI = { q: '', f: 'all', open: false };
  const BI_F = [['all', 'Все'], ['eval', 'Ждут ответа'], ['stocked', 'На складе'], ['whole', 'Продаём целиком'], ['declined', 'Отказ'], ['tradein', 'Trade-in']];
  const biMatch = (t, f) => f === 'all' || (f === 'tradein' ? t.method === 'tradein' : t.status === f);
  const biName = f => (BI_F.find(x => x[0] === f) || BI_F[0])[1];
  function buyinBody() {
    const on = BI.f !== 'all', cnt = f => data.buyins.filter(t => biMatch(t, f)).length;
    const panel = BI.open ? `<div class="m-filter-panel">${chips(BI_F.map(([k, t]) => [k, t, cnt(k)]).filter(([k, , n]) => k === 'all' || n || k === BI.f), BI.f, 'bi-f')}</div>`
      : on ? `<div class="m-filter-now"><span>Показано: <b>${esc(biName(BI.f))}</b></span><button type="button" data-act="bi-f" data-v="all">Показать все</button></div>` : '';
    return `<div class="m-acts4 is-three">${quick('tower', 'Компьютер', 'desk', { a: 'bik-new-pc' }, 'Принять компьютер')}${quick('cpu', 'Детали', 'desk', { a: 'bik-new-parts' }, 'Принять детали')}${quick('refresh', 'Trade-in', 'desk', { a: 'bik-new-trade' }, 'Trade-in: в счёт новой покупки')}</div>
      ${data.buyins.length ? `${gap()}<div class="m-findrow"><button type="button" class="m-filter-btn${on ? ' is-on' : ''}${BI.open ? ' is-open' : ''}" data-act="bi-filters" aria-expanded="${!!BI.open}" aria-label="Фильтр${on ? ': ' + esc(biName(BI.f)) : ''}">${ic(BI.open ? 'x' : 'sliders')}</button>${search('biQ', BI.q, 'Номер, клиент, телефон, деталь')}</div>${panel}` : ''}
      <div id="biList">${buyinList()}</div>`;
  }
  function buyinList() {
    if (!data.buyins.length) return label('Все приёмы') + plate(empty('users', 'Приёмов пока нет', 'Когда клиент принесёт б/у компьютер или детали, оформите приём: оценка, расчёт и разбор на склад здесь же.'));
    const q = normQ(BI.q);
    const hay = t => { const c = findClient(t.clientId); return normQ(['№' + t.no, t.title, t.cond, c && c.name, c && c.phone, c && c.email, ...t.items.map(i => i.name)].filter(Boolean).join(' ')); };
    const list = data.buyins.filter(t => biMatch(t, BI.f) && (!q || hay(t).includes(q))).sort((a, b) => String(b.at).localeCompare(String(a.at)));
    if (!list.length) return gap() + plate(empty('search', 'Ничего не найдено', 'Измените поиск или фильтр.'));
    if (q || BI.f !== 'all') return label(q ? 'Найдено' : biName(BI.f), `<small>${list.length}</small>`) + paged('bi', list, buyinRow);
    const waiting = list.filter(t => t.status === 'eval'), done = list.filter(t => t.status !== 'eval');
    return (waiting.length ? label('Ждут ответа', `<small>${waiting.length}</small>`) + paged('bi:w', waiting, buyinRow) : '')
      + (done.length ? label('Выкуплено и отказы', `<small>${done.length}</small>`) + paged('bi', done, buyinRow) : '');
  }
  const buyinRow = t => { const c = findClient(t.clientId); return row({ title: `№ ${t.no} ${t.title || (t.kind === 'pc' ? 'Компьютер' : 'Детали')}`, sub: [BI_STATUS[t.status], t.method === 'tradein' ? 'trade-in' : '', c ? c.name : '', dayOf(t.at)].filter(Boolean).join(', '), end: money(buyinTotal(t)), act: 'desk', args: { a: 'bi-open', id: t.id } }); };
  /* перемещения: в пути — всегда сверху; завершённые — с поиском по номеру, точке, детали */
  const MV = { q: '' };
  const moveRow = m => row({ icon: ic('share'), title: `№ ${m.no}: ${locName(m.from)} → ${locName(m.to)}`, sub: `${plural(sum(m.items, i => i.n), ['деталь', 'детали', 'деталей'])}, ${dayOf(m.at)}`, end: m.status === 'transit' ? 'в пути' : 'принято', act: 'desk', args: { a: 'mv-open', id: m.id } });
  function movesBody() {
    return `<div class="m-acts4 is-one">${quick('arrowRight', 'Новое перемещение', 'desk', { a: 'mv-new' })}</div>
      ${data.moves.length > SEARCH_FROM ? gap() + search('mvQ', MV.q, 'Номер, точка, деталь, комментарий') : ''}<div id="mvList">${movesList()}</div>`;
  }
  function movesList() {
    const q = normQ(MV.q);
    const hay = m => normQ(['№' + m.no, locName(m.from), locName(m.to), m.note, ...m.items.map(i => (findStock(i.stockId) || {}).name || i.name)].join(' '));
    const all = data.moves.filter(m => !q || hay(m).includes(q)).sort((a, b) => String(b.at).localeCompare(String(a.at)));
    const tr = all.filter(m => m.status === 'transit'), done = all.filter(m => m.status !== 'transit');
    if (q && !all.length) return gap() + plate(empty('search', 'Ничего не найдено', 'Измените поиск.'));
    return `${tr.length ? label('В пути', `<small>${tr.length}</small>`) + paged('mv:t', tr, moveRow) : ''}
      ${label('Завершённые', done.length ? `<small>${done.length}</small>` : '')}${done.length ? paged('mv', done, moveRow) : plate(empty('share', 'Перемещений пока нет', 'Отправьте детали с одной точки на другую — пока они в пути, их видно здесь.'))}`;
  }

  /* =====================================================================================
     СБОРКА: части по слотам, проверка совместимости, шаблоны, сборка по заказу
     ===================================================================================== */
  // название: введённое на телефоне, иначе — из шаблона или заказа (app.js кладёт его в builderName)
  function buildName() { const i = $m('bName'); return (i && i.value) || (typeof builderName === 'string' ? builderName : '') || ''; }
  const buildOrder = () => (ui.marketOrder ? ['Яндекс Маркет', ui.marketOrder] : ui.ozonOrder ? ['Ozon', ui.ozonOrder] : ui.wbOrder ? ['Wildberries', ui.wbOrder] : ui.avOrder ? ['Авито', ui.avOrder] : null);
  const allOrders = () => [...marketPending().map(o => ['mk-build', o, 'Яндекс Маркет']), ...ozonPending().map(o => ['oz-build', o, 'Ozon']), ...wbPending().map(o => ['wb-build', o, 'Wildberries']), ...avPending().map(o => ['av-build', o, 'Авито'])];
  function buildScreen() {
    return {
      nav: true,
      html() {
        const ents = bdEntries(), slots = bdSlots();
        const cost = round2(sum(ents, e => e.n * e.p.cost)), pw = buildPower(ents), warns = ents.length ? buildWarnings(ents) : [];
        const tpl = data.templates.map(t => ({ t, s: templateStatus(t) })), made = sum(tpl, x => x.s.made);
        const orders = allOrders(), ord = buildOrder();
        // откуда эта сборка: заказ площадки и/или шаблон, какие детали заменены
        const ctx = ord || ui.builderFrom ? plate(row({ icon: ic(ord ? 'cart' : 'layers'), title: ord ? `Под заказ ${ord[0]}, № ${ord[1]}` : `По шаблону «${ui.builderFrom}»`,
          sub: [ord && ui.builderFrom ? `шаблон «${ui.builderFrom}»` : '', (ui.builderSubs || []).length ? 'замены: ' + ui.builderSubs.join('; ') : ''].filter(Boolean).join(', ') || 'Проверьте детали и нажмите «Собрать компьютер»' })) + gap() : '';
        const slotRows = slots.map(s => {
          const mine = ents.filter(e => e.p.cat === s.cat), need0 = bdNeed(s.cat, ents);
          const need = need0 === 'нужен' && /плата|Память/.test(s.label) ? 'нужна' : need0; // «нужна память», «нужна плата»
          return row({ icon: ic(catIcon(s.cat)), title: s.label, sub: mine.length ? mine.map(e => (e.n > 1 ? e.n + ' × ' : '') + e.p.name).join(', ') : need ? need : 'не выбрано', end: mine.length ? money(sum(mine, e => e.n * e.p.cost)) : null, act: 'slot', args: { cat: s.cat } });
        }).join('');
        return rootHead('Сборка') + `<div class="m-body">${titleBlock('Сборка', ents.length ? plural(sum(ents, e => e.n), ['деталь', 'детали', 'деталей']) + ' в сборке' : 'Выберите детали по частям')}
          <div class="m-acts4 is-two">${quick('layers', 'По шаблону', 'tpl-list', {}, `Собрать по шаблону${tpl.length ? ', можно собрать ' + made : ''}`, tpl.length ? (made ? `можно собрать ${made}` : 'не хватает деталей') : 'шаблонов пока нет')}${quick('cart', 'По заказу', 'orders', {}, 'Собрать по заказу площадки', orders.length ? plural(orders.length, ['новый заказ', 'новых заказа', 'новых заказов']) : 'новых заказов нет')}</div>${gap()}
          ${ctx}
          ${plate(slotRows || empty('box', 'Не из чего собирать', 'На складе нет деталей в наличии. Сначала примите поставку.', '<button class="m-btn m-btn--primary" data-act="go" data-r="stock-add">Принять поставку</button>'))}
          ${ents.length ? label('Итог') + `<div class="m-plate">
            <div class="m-figs"><div class="m-fig"><small>Себестоимость</small><b data-fit>${esc(money(cost))}</b></div><div class="m-fig"><small>Потребление</small><b data-fit>${pw.need ? '≈ ' + pw.need + ' Вт' : '—'}</b><small class="m-fig-sub">${pw.rec ? 'блок от ' + pw.rec + ' Вт' : ''}</small></div></div>
            ${warns.length ? warns.map(t => row({ icon: ic('alert'), title: t })).join('') : row({ icon: ic('check'), title: 'Совместимость в порядке' })}
          </div>
          <label class="m-field m-gap-top"><span>Название сборки</span><input class="m-input" id="bdNameM" value="${esc(buildName())}" placeholder="${esc(defaultBuildName())}" autocomplete="off"></label>
          <div class="m-btns m-gap-top"><button class="m-btn m-btn--primary" data-act="build-save">Собрать компьютер</button><button class="m-btn m-btn--ghost" data-act="build-clear">Начать заново</button></div>`
          : ctx ? '<div class="m-btns m-gap-top"><button class="m-btn m-btn--ghost" data-act="build-clear">Отменить и начать заново</button></div>' : ''}
        </div>`;
      }
    };
  }
  /* часть компьютера: детали этой категории со склада и подходит ли каждая к уже выбранным */
  function slotScreen(cat) {
    return {
      nav: false,
      html() {
        const ents = bdEntries(), list = bdAvail().filter(x => x.cat === cat).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
        const rows = list.map(x => {
          const [st, txt] = bdFit(x, ents), n = builderSel[x.id] || 0;
          return `<div class="m-row m-pick${n ? ' is-on' : ''}${st === 'bad' ? ' is-bad-fit' : ''}">
            <button type="button" class="m-row-main m-pick-main" data-act="pick" data-id="${x.id}"><b>${esc(x.name)}</b><small>${esc([txt, `${x.qty} шт. на складе`, money(x.cost)].filter(Boolean).join(', '))}</small></button>
            ${n ? `<span class="m-step-n"><button type="button" data-act="pick-dec" data-id="${x.id}" aria-label="Меньше">${ic('minus')}</button><b>${n}</b><button type="button" data-act="pick" data-id="${x.id}" aria-label="Больше">${ic('plus')}</button></span>` : `<span class="m-fit m-fit-${st || 'none'}">${st === 'ok' ? ic('check') : st === 'bad' ? ic('x') : st === 'warn' ? ic('alert') : ''}</span>`}
          </div>`;
        }).join('');
        return head({ back: true, title: cat }) + `<div class="m-body has-dock">${titleBlock(cat, 'Нажмите на деталь, чтобы добавить')}
          ${plate(rows || empty(catIcon(cat), 'Нет в наличии', 'Этой детали сейчас нет на складе.'))}</div>
          <div class="m-dock"><button class="m-btn m-btn--primary" data-act="back">Готово</button></div>`;
      }
    };
  }
  /* по шаблону: сначала те, что можно собрать из склада; у остальных — чего не хватает (нажатие открывает состав) */
  const TP = { q: '' };
  function tplListScreen() {
    return {
      nav: false,
      html() {
        return head({ back: true, title: 'По шаблону' }) + `<div class="m-body">${titleBlock('По шаблону', 'Детали отметятся сами, останется проверить и собрать')}
          <div class="m-acts4 is-one">${quick('plus', 'Новый шаблон сборки', 'desk', { a: 'tpl-new' })}</div>
          ${data.templates.length > SEARCH_FROM ? gap() + search('tpQ', TP.q, 'Название шаблона или деталь') : ''}<div id="tpList">${tplPickList()}</div></div>`;
      }
    };
  }
  function tplPickList() {
    if (!data.templates.length) return gap() + plate(empty('layers', 'Шаблонов пока нет', 'Шаблон — это список деталей готовой конфигурации, например «Игровой на RTX 4060». Создайте его один раз, и дальше такой компьютер собирается в одно нажатие.', '<button class="m-btn m-btn--primary" data-act="desk" data-a="tpl-new">Создать шаблон</button>'));
    const q = normQ(TP.q);
    const list = data.templates.filter(t => !q || normQ([t.name, ...t.parts.map(s => s.name)].join(' ')).includes(q)).map(t => ({ t, s: templateStatus(t) }));
    const can = list.filter(x => x.s.made), cant = list.filter(x => !x.s.made);
    const miss = s => s.missing.slice(0, 3).map(m => `${m.slot.name}${m.need > 1 ? ' × ' + m.need : ''}`).join(', ') + (s.missing.length > 3 ? ` и ещё ${s.missing.length - 3}` : '');
    const r1 = ({ t, s }) => row({ icon: ic('layers'), title: t.name, sub: `можно собрать: ${s.made}`, end: t.price ? money(t.price) : null, endSub: t.price ? 'цена' : '', act: 'desk', args: { a: 'tpl-build', id: t.id } });
    const r2 = ({ t, s }) => row({ icon: ic('layers'), title: t.name, sub: s.missing.length ? 'нет: ' + miss(s) : 'не хватает деталей', end: t.price ? money(t.price) : null, act: 'desk', args: { a: 'tpl-edit', id: t.id } });
    if (!list.length) return gap() + plate(empty('search', 'Ничего не найдено', 'Измените поиск.'));
    return `${can.length ? label('Можно собрать', `<small>${can.length}</small>`) + paged('tpb', can, r1) : ''}
      ${cant.length ? label('Не хватает деталей', `<small>${cant.length}</small>`) + paged('tpb:n', cant, r2) + '<p class="m-note">Нажмите на шаблон, чтобы посмотреть состав и что докупить.</p>' : ''}`;
  }
  /* по заказу: новые заказы площадок без компьютера; площадки здесь только читаются */
  const OR = { q: '' };
  function ordersScreen() {
    return {
      nav: false,
      html() {
        const orders = allOrders();
        return head({ back: true, title: 'По заказу' }) + `<div class="m-body">${titleBlock('По заказу', 'Новые заказы, для которых ещё нет компьютера')}
          ${orders.length > SEARCH_FROM ? search('orQ', OR.q, 'Номер заказа, товар, площадка') : ''}<div id="orList">${ordersList()}</div>
          <p class="m-note">Если к товару площадки привязан шаблон (раздел «Артикулы»), детали отметятся сами. Заказы на площадках приложение не меняет, только читает.</p></div>`;
      }
    };
  }
  function ordersList() {
    const orders = allOrders(), q = normQ(OR.q);
    if (!orders.length) {
      const on = typeof googleReady === 'function' && googleReady();
      return gap() + plate(empty('cart', 'Новых заказов нет', on ? 'Заказы Яндекс Маркета, Ozon, Wildberries и Авито появятся здесь сами, как только придут.' : 'Заказы площадок приходят сами, когда подключена Google Таблица и интеграции с площадками.',
        on ? '' : '<button class="m-btn m-btn--primary" data-act="set-page" data-p="integrations">Открыть интеграции</button>'));
    }
    const list = orders.filter(([, o, p]) => !q || normQ(`${o.id} ${p} ${orderTitle(o)}`).includes(q));
    const or = ([a, o, p]) => row({ icon: mpLogo({ mk: 'market', oz: 'ozon', wb: 'wb', av: 'avito' }[a.slice(0, 2)]) || ic('cart'), title: `${p}, № ${o.id}`, sub: orderTitle(o), end: money(o.total), act: 'desk', args: { a, id: o.id } });
    return gap() + (list.length ? paged('or', list, or) : plate(empty('search', 'Ничего не найдено', 'Измените поиск.')));
  }

  /* =====================================================================================
     ПРОДАЖИ: этапы, продажа, заказы площадок, возвраты
     ===================================================================================== */
  const SL = { stage: 'all' };
  const STAGES = [['all', 'Все'], ['Черновик', 'Собраны'], ['В продаже', 'В продаже'], ['В доставке', 'В доставке'], ['Продан', 'Проданы'], ['Отменён', 'Отменены'], ['ret', 'Возвраты']];
  function salesScreen() {
    return {
      nav: true,
      html() {
        const inStage = b => SL.stage === 'all' || b.status === SL.stage;
        const cnt = s => (s === 'ret' ? returnsState.list.length + data.builds.filter(b => b.ret).length : s === 'all' ? data.builds.length : data.builds.filter(b => b.status === s).length);
        if (!SL.stage) SL.stage = 'all';
        const ordersN = marketPending().length + ozonPending().length + wbPending().length + avPending().length;
        let list;
        if (SL.stage === 'ret') list = retBody();
        else {
          const q = normQ(SL.q || '');
          const bs = data.builds.filter(b => inStage(b) && (!q || normQ([b.name, b.buyer, b.platform, b.market && b.market.orderId, b.ozon && b.ozon.postingId, b.wb && b.wb.orderId].filter(Boolean).join(' ')).includes(q))).sort((a, z) => (z.mv || z.id) - (a.mv || a.id));
          const slRow = b => row({ icon: mpLogo(mpOfBuild(b)) || ic(b.kind === 'parts' ? 'box' : 'tower'), title: b.name, sub: [b.kind === 'parts' ? 'комплектующие' : '', SL.stage === 'all' ? (b.status === 'Черновик' ? 'собран' : String(b.status || '').toLowerCase()) : '', b.platform, b.buyer, b.status === 'Продан' ? dayOf(saleDate(b)) : '', b.market ? 'Маркет № ' + b.market.orderId : b.ozon ? 'Ozon № ' + b.ozon.postingId : b.wb ? 'WB № ' + b.wb.orderId : ''].filter(Boolean).join(', '),
            end: b.status === 'Продан' ? money(profit(b)) : b.sale ? money(b.sale) : money(b.cost), endSub: b.status === 'Продан' ? 'прибыль' : b.sale ? 'цена' : 'себестоимость', bad: b.status === 'Продан' && profit(b) < 0, act: 'build', args: { id: b.id } });
          list = bs.length ? paged('sl:' + SL.stage, bs, slRow)
            : plate(SL.q ? empty('search', 'Ничего не найдено', 'Измените запрос или этап.') : empty('tag', 'Здесь пусто', SL.stage === 'Черновик' ? 'Соберите компьютер в разделе «Сборка» — он появится здесь.' : SL.stage === 'all' ? 'Соберите компьютер или продайте детали — продажи появятся здесь.' : 'На этом этапе сейчас ничего нет.'));
        }
        const stName = (STAGES.find(([s]) => s === SL.stage) || [, ''])[1];
        // этапы — кнопкой слева от поиска, как фильтры склада; выбранный этап виден строкой под поиском
        const panel = SL.open ? `<div class="m-filter-panel">${chips(STAGES.map(([s, t]) => [s, t, cnt(s)]), SL.stage, 'sl-stage')}</div>`
          : `<div class="m-filter-now"><span>Этап: <b>${esc(stName)}</b>, ${cnt(SL.stage)}</span><button type="button" data-act="sl-open">Сменить</button></div>`;
        return rootHead('Продажи') + `<div class="m-body">${titleBlock('Продажи', `В работе: ${data.builds.filter(b => ['Черновик', 'В продаже', 'В доставке'].includes(b.status)).length}`)}
          <div class="m-acts4 is-two">${quick('box', 'Продать детали', 'desk', { a: 'parts-sell' }, 'Продать детали без сборки')}${ordersN ? quick('cart', `Заказы: ${ordersN}`, 'orders', {}, `Заказы площадок: ${ordersN}`) : quick('layers', 'Собрать', 'tab', { i: 2 }, 'Собрать новый компьютер')}</div>${gap()}
          <div class="m-findrow"><button type="button" class="m-filter-btn${SL.open ? ' is-open' : ''}" data-act="sl-open" aria-expanded="${!!SL.open}" aria-label="Этап: ${esc(stName)}">${ic(SL.open ? 'x' : 'sliders')}</button>${search('slQ', SL.q || '', 'Поиск по продажам')}</div>
          ${panel}<div id="slList">${gap()}${list}</div></div>`;
      }
    };
  }
  function retBody() {
    const q = normQ(SL.q || '');
    const all = returnsState.list.map(x => ({ x, hay: normQ(`${x.orderId} ${(returnBuild(x) || {}).name || ''}`) })).concat(data.builds.filter(b => b.ret).map(b => ({ b, hay: normQ(`${b.name} ${b.buyer || ''}`) }))).filter(e => !q || e.hay.includes(q));
    const rr = e => (e.x ? row({ icon: ic('refresh'), title: `${retTypeText(e.x)}: заказ № ${e.x.orderId}`, sub: (returnBuild(e.x) || {}).name || '', act: 'desk', args: { a: 'ret-open', id: e.x.id } })
      : row({ icon: ic('refresh'), title: e.b.name, sub: 'возврат оформлен вручную', act: 'build', args: { id: e.b.id } }));
    return all.length ? paged('ret', all, rr) : plate(q ? empty('search', 'Ничего не найдено', 'Измените запрос.') : empty('refresh', 'Возвратов нет', 'Возвраты с площадок появятся здесь, если включены в настройках интеграций.'));
  }

  /* =====================================================================================
     ФИНАНСЫ (06.12.2026): обзор с графиками, операции с фильтрами, отчёты и займы — наглядно.
     Все расчёты — функции app.js (allOps, profitReport, cashReport, balanceReport, debtNow),
     поэтому цифры на телефоне совпадают с компьютером. Цвет оформления — только у выбранного и у итога.
     ===================================================================================== */
  const FN = { tab: 'overview', q: '', m: '', pt: '', type: '', acc: '', om: '', open: false, enter: true, dir: 0, flash: '' };
  const FN_TABS = [['overview', 'Обзор'], ['ops', 'Операции'], ['reports', 'Отчёты'], ['debts', 'Займы']];
  const fnCur = () => nowInput().slice(0, 7);
  const fnM = n => (n < 0 ? '−' : '') + money(Math.abs(n));
  const fnS = n => (n > 0 ? '+' : n < 0 ? '−' : '') + money(Math.abs(n));
  const fnMon = k => MONTHS[+k.slice(5) - 1].toLowerCase();
  const fnPct = (a, b) => (b ? String(pct(a, b)).replace('.', ',') + '%' : '');
  // mk — имя числа для плавной смены (см. morphRun): при смене месяца и после записи оно досчитывается от прежнего
  const fnFig = (t, v, sub, cls = '', mk = '', n = null) => `<div class="m-fig"><small>${esc(t)}</small><b data-fit${cls ? ` class="${cls}"` : ''}${mk ? ` data-mk="${mk}" data-num="${round2(n)}" data-fmt="m"` : ''}>${esc(v)}</b>${sub ? `<small class="m-fig-sub">${esc(sub)}</small>` : ''}</div>`;
  function financeScreen() {
    FN.enter = true; FN.dir = 0;
    return {
      nav: true, fin: true,
      html() {
        let body = '';
        try { body = FN.tab === 'ops' ? opsBody() : FN.tab === 'reports' ? reportsBody() : FN.tab === 'debts' ? debtsBody() : fnOverview(); }
        catch (err) { console.error(err); body = plate(empty('alert', 'Не получилось посчитать', 'Откройте раздел ещё раз. Если не поможет — напишите разработчику.')); }
        // is-enter — графики прорисовываются (только при открытии раздела и смене вкладки, не при каждой перерисовке)
        const cls = 'm-fn' + (FN.enter ? ' is-enter' : '') + (FN.dir > 0 ? ' from-r' : FN.dir < 0 ? ' from-l' : '');
        return head({ back: true, title: 'Финансы', right: bellHtml() }) + `<div class="m-body">${titleBlock('Финансы', FN.tab === 'overview' ? '' : 'Деньги на счетах: ' + fnM(cashTotal(null, allOps())))}${tabs(FN_TABS, FN.tab, 'fn-tab')}${gap()}<div class="${cls}">${body}</div></div>`;
      },
      after: () => { FN.enter = false; FN.dir = 0; FN.flash = ''; },
      soft: scr => { if (FN.tab !== 'ops') return; const put = (s, h) => { const l = scr.el.querySelector(s); if (l) swap(l, h); }; put('#fnList', opsList()); put('#fnSum', opsSum()); }
    };
  }

  /* ---------- Обзор: деньги и счета, кнопки записи, месяц (прибыль, куда ушла выручка, расходы), последние операции ---------- */
  function fnOverview() {
    const ops = allOps(), cur = fnCur();
    if (!FN.m || FN.m > cur) FN.m = cur;
    const accs = data.accounts.filter(a => !a.archived), pend = pendingBuys();
    const neg = accs.filter(a => accBalance(a.id, null, ops) < 0);
    // учёт денег не настроен — старые закупки уводят счета в минус: подсказываем, где поправить
    const setup = !data.settings.moneyFrom ? row({ icon: ic('alert'), title: 'Настройте учёт денег', sub: 'Укажите дату начала учёта и остатки на счетах, иначе старые закупки уведут счета в минус', act: 'set-page', args: { p: 'finance' } })
      : neg.length ? row({ icon: ic('alert'), title: `На счёте «${neg[0].name}» минус`, sub: 'Проверьте начальный остаток счёта или с какого счёта оплачены закупки', act: 'set-page', args: { p: 'finance' } }) : '';
    const alerts = setup + (pend.length ? row({ icon: ic('alert'), title: 'Закупки без счёта оплаты', sub: `Укажите, с какого счёта платили: ${money(sum(pend, buyAmount))}`, count: pend.length, act: 'desk', args: { a: 'pend-all' } }) : '');
    const last = ops.slice(0, 5);
    return `${cashHero(ops, accs)}
      ${gap()}${fnActs()}
      ${alerts ? gap() + plate(alerts) : ''}
      ${gap()}${monthBlock()}
      ${recurringBlock()}
      ${label('Последние операции', last.length ? '<button type="button" data-act="fn-tab" data-v="ops">Все</button>' : '')}${plate(last.map(opRow).join('') || empty('wallet', 'Операций пока нет', 'Продажи, закупки и займы попадают сюда сами. Расходы и доходы вносите кнопками выше.'))}`;
  }
  // запись расхода, дохода, перевода — сразу на экран быстрой записи (opQuick)
  const fnActs = () => `<div class="m-acts4 is-three m-fn-acts">${quick('minus', 'Расход', 'oq-new', { type: 'out' })}${quick('plus', 'Доход', 'oq-new', { type: 'in' })}${quick('refresh', 'Перевод', 'oq-new', { type: 'transfer' }, 'Перевод между счетами')}</div>`;
  /* плавная линия через точки без «выбросов»: кривая не уходит выше или ниже настоящих значений (монотонная) */
  const f1 = v => v.toFixed(1);
  function fnCurve(p) {
    const n = p.length;
    if (n < 3) return p.map((q, j) => `${j ? 'L' : 'M'}${f1(q[0])},${f1(q[1])}`).join('');
    const m = [], t = [];
    for (let j = 0; j < n - 1; j++) m[j] = (p[j + 1][1] - p[j][1]) / (p[j + 1][0] - p[j][0]);
    t[0] = m[0]; t[n - 1] = m[n - 2];
    for (let j = 1; j < n - 1; j++) t[j] = m[j - 1] * m[j] <= 0 ? 0 : (m[j - 1] + m[j]) / 2;
    for (let j = 0; j < n - 1; j++) {
      if (!m[j]) { t[j] = 0; t[j + 1] = 0; continue; }
      const a = t[j] / m[j], b = t[j + 1] / m[j], h = a * a + b * b;
      if (h > 9) { const s = 3 / Math.sqrt(h); t[j] = s * a * m[j]; t[j + 1] = s * b * m[j]; }
    }
    let d = `M${f1(p[0][0])},${f1(p[0][1])}`;
    for (let j = 0; j < n - 1; j++) { const h = (p[j + 1][0] - p[j][0]) / 3; d += `C${f1(p[j][0] + h)},${f1(p[j][1] + t[j] * h)} ${f1(p[j + 1][0] - h)},${f1(p[j + 1][1] - t[j + 1] * h)} ${f1(p[j + 1][0])},${f1(p[j + 1][1])}`; }
    return d;
  }
  /* деньги на счетах: линия по концам месяцев, касание месяца — его остаток; ниже — счета (касание — операции счёта) */
  function cashHero(ops, accs) {
    const all = lastMonths(12);
    const v12 = all.map((k, j) => (j === 11 ? cashTotal(null, ops) : cashTotal(periodRange(k).to, ops)));
    // месяцы до начала учёта (линия стоит на месте) не рисуем: начинаем за месяц до первого движения, но не короче полугода
    const first = v12.findIndex(v => v !== v12[0]);
    const s = first < 0 ? 6 : Math.min(6, Math.max(0, first - 1));
    const keys = all.slice(s), vals = v12.slice(s), n = keys.length;
    let i = keys.indexOf(FN.pt); if (i < 0) i = n - 1;
    const now = i === n - 1;
    const prev = i ? vals[i - 1] : cashTotal(periodRange(keys[0]).from, ops), ch = round2(vals[i] - prev);
    const W = 300, H = 88, min = Math.min(0, ...vals), max = Math.max(1, ...vals);
    const y = v => 8 + (1 - (v - min) / (max - min || 1)) * (H - 16);
    const pts = vals.map((v, j) => [j * W / (n - 1), y(v)]), line = fnCurve(pts);
    const zero = min < 0 ? `<line x1="0" x2="${W}" y1="${f1(y(0))}" y2="${f1(y(0))}" class="m-ln-zero"/>` : '';
    const lx = (pts[i][0] / W * 100).toFixed(2), ly = (pts[i][1] / H * 100).toFixed(2);
    // подписи месяцев: до 7 — все; больше — через один, у выбранного всегда (соседи тогда молчат, чтобы не слипались)
    const axis = keys.map((k, j) => `<small class="${j === i ? 'is-on' : ''}">${n <= 7 || j === i || ((n - 1 - j) % 2 === 0 && Math.abs(j - i) > 1) ? esc(monShort(k)) : ''}</small>`).join('');
    const accRows = accs.map(a => { const v = accBalance(a.id, null, ops); return `<button type="button" class="m-fn-acc" data-act="fn-acc" data-id="${esc(a.id)}"><span>${esc(a.name)}</span><b class="${v < 0 ? 'is-neg' : ''}">${esc(fnM(v))}</b>${chev()}</button>`; }).join('')
      || `<button type="button" class="m-fn-acc" data-act="desk" data-a="acc-edit" data-id=""><span>Добавить счёт</span>${chev()}</button>`;
    return `<div class="m-plate m-hero m-fn-hero">
      <span class="m-hero-top"><span>${now ? 'Деньги на счетах' : 'На конец месяца: ' + esc(periodLabel(keys[i]).toLowerCase())}</span>${now ? '' : '<button type="button" class="m-ln-now" data-act="fn-pt" data-v="">Сейчас</button>'}</span>
      <b class="m-hero-num${vals[i] < 0 ? ' is-neg' : ''}" data-fit data-mk="fn-cash" data-num="${round2(vals[i])}" data-fmt="m">${esc(fnM(vals[i]))}</b>
      <span class="m-hero-note">${ch ? `${esc(fnS(ch))} за ${esc(fnMon(keys[i]))}` : `За ${esc(fnMon(keys[i]))} без изменений`}</span>
      <div class="m-ln-wrap"><div class="m-ln" style="--n:${n}"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${zero}<path d="${line}L${W},${H}L0,${H}Z" class="m-ln-area"/><path d="${line}" class="m-ln-line"/></svg>
        <i class="m-ln-rule" data-mk="fn-rule" style="left:${lx}%"></i><i class="m-ln-dot" data-mk="fn-dot" style="left:${lx}%;top:${ly}%"></i>
        <div class="m-ln-hits">${keys.map((k, j) => `<button type="button" data-act="fn-pt" data-v="${j === n - 1 ? '' : k}" aria-label="${esc(periodLabel(k))}: ${esc(fnM(vals[j]))}" aria-pressed="${j === i}"></button>`).join('')}</div></div>
      <div class="m-ln-axis" style="--n:${n}" aria-hidden="true">${axis}</div></div>
      <div class="m-fn-accs">${accRows}</div></div>`;
  }
  /* месяц: чистая прибыль крупно, столбики прибыли за полгода (касание — выбрать месяц), цифры месяца,
     куда ушла выручка и расходы по статьям — всё в одной плашке */
  function monthBlock() {
    const cur = fnCur(), k = FN.m, six = lastMonths(6);
    const keys = six.includes(k) ? six : [0, 1, 2, 3, 4, 5].map(j => shiftPeriod(k, j - 5));
    const reps = keys.map(m => { const r = profitReport(m); return { k: m, r, rev: round2(r.revenue + r.otherRevenue) }; });
    const sel = reps.find(x => x.k === k), r = sel.r, R = sel.rev;
    const max = Math.max(1, ...reps.map(x => Math.abs(x.r.net)));
    const h = v => (v ? Math.max(5, Math.round(Math.abs(v) / max * 100)) : 0);
    const bars = reps.map((x, j) => `<button type="button" class="m-pb${x.k === k ? ' is-on' : ''}" data-mk="fn-pbb${j}" data-act="fn-m" data-v="${x.k}" aria-pressed="${x.k === k}" aria-label="${esc(periodLabel(x.k))}: чистая прибыль ${esc(fnM(x.r.net))}" style="--k:${j}">
        <span class="m-pb-col"><em>${x.r.net ? esc(kShort(x.r.net)) : ''}</em><i data-mk="fn-pb${j}" class="${x.r.net < 0 ? 'is-neg' : ''}" style="--h:${h(x.r.net)}%"></i></span><small>${esc(monShort(x.k))}</small></button>`).join('');
    const exp = Math.max(0, round2(r.opex + r.other + r.interest + r.defects - r.service));
    const cf = cashReport(k), inM = round2(sum(cf.sections, s => sum(s.ins, x => x.v))), outM = round2(sum(cf.sections, s => sum(s.outs, x => x.v)));
    const pr = (reps.find(x => x.k === shiftPeriod(k, -1)) || { r: profitReport(shiftPeriod(k, -1)) }).r, dNet = round2(r.net - pr.net);
    // доля — от выручки, как в полосе «Куда ушла выручка» ниже, чтобы проценты рядом не расходились
    const IN_MON = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'];
    const pm = IN_MON[+shiftPeriod(k, -1).slice(5) - 1];
    const cmp = !(pr.net || r.net) ? '' : !dNet ? `столько же, сколько в ${pm}` : `на ${money(Math.abs(dNet))} ${dNet > 0 ? 'больше' : 'меньше'}, чем в ${pm}`;
    const note = (R ? fnPct(Math.max(0, r.net), R) + ' от выручки' : 'продаж не было') + (cmp ? `<br>${esc(cmp)}` : '');
    return `<div class="m-plate m-fn-month">
      <div class="m-period"><button type="button" class="m-icon-btn" data-act="fn-m" data-v="${shiftPeriod(k, -1)}" aria-label="Предыдущий месяц">${ic('chevronLeft')}</button><b>${esc(periodLabel(k))}</b><button type="button" class="m-icon-btn" data-act="fn-m" data-v="${shiftPeriod(k, 1)}" aria-label="Следующий месяц"${k >= cur ? ' disabled' : ''}>${ic('chevronRight')}</button></div>
      <div class="m-fn-mhead"><small>Чистая прибыль</small><b class="m-fn-big${r.net < 0 ? ' is-neg' : ''}" data-fit data-mk="fn-net" data-num="${round2(r.net)}" data-fmt="m">${esc(fnM(r.net))}</b><span>${note}</span></div>
      <div class="m-pbars">${bars}</div>
      <div class="m-figs m-fn-figs">${fnFig('Выручка', fnM(R), plural(r.soldCount, ['продажа', 'продажи', 'продаж']), '', 'fn-rev', R)}${fnFig('Расходы бизнеса', fnM(exp), exp ? 'без закупки деталей' : 'не было', '', 'fn-exp', exp)}${fnFig('Пришло на счета', fnM(inM), '', '', 'fn-in', inM)}${fnFig('Ушло со счетов', fnM(outM), '', '', 'fn-out', outM)}</div>
      ${splitPart(r, R)}${expPart(k)}</div>`;
  }
  /* куда ушла выручка месяца: одна полоса из частей и расшифровка */
  function splitPart(r, R) {
    if (!R) return '';
    const exp = Math.max(0, round2(r.opex + r.other + r.interest + r.defects - r.service));
    const parts = [['Себестоимость', r.cogs, 's1'], ['Комиссии площадок', r.mpFees, 's2'], ['Расходы бизнеса', exp, 's3'], ['Налог', r.tax.total, 's4'], ['Чистая прибыль', Math.max(0, r.net), 'is-net']].filter(p => p[1] > 0);
    return `<div class="m-fn-part"><h3 class="m-fn-h">Куда ушла выручка</h3>
      <div class="m-split" role="img" aria-label="${esc(parts.map(p => `${p[0]} ${fnPct(p[1], R)}`).join(', '))}">${parts.map(p => `<i class="${p[2]}" data-mk="fn-s-${p[2]}" style="flex:${p[1]}"></i>`).join('')}</div>
      <div class="m-lg">${parts.map(p => `<div class="m-lg-row"><i class="${p[2]}"></i><span>${esc(p[0])}</span><b>${esc(fnM(p[1]))}</b><small>${esc(fnPct(p[1], R))}</small></div>`).join('')}</div>
      ${r.net < 0 ? `<p class="m-lg-note">Месяц в убытке: расходы больше выручки на ${esc(fnM(-r.net))}.</p>` : ''}</div>`;
  }
  /* расходы бизнеса по статьям (закупка товара, займы и вывод денег сюда не входят); не было — блока нет */
  function expPart(k) {
    const rg = periodRange(k), m = new Map();
    allOps().filter(o => o.type === 'out' && inRange(o.at, rg)).forEach(o => {
      const c = catById(o.cat), g = OP_GROUPS[c.group];
      if (!g || !g.pl || g.pl === 'revenue') return;
      m.set(c.name, (m.get(c.name) || 0) + o.amount);
    });
    let rows = [...m].map(([name, v]) => ({ name, v: round2(v) })).sort((a, b) => b.v - a.v);
    if (!rows.length) return '';
    if (rows.length > 6) rows = rows.slice(0, 5).concat([{ name: 'Остальные статьи', v: round2(sum(rows.slice(5), x => x.v)) }]);
    const max = rows[0].v;
    return `<div class="m-fn-part"><h3 class="m-fn-h">Расходы по статьям</h3><div class="m-hbars">${rows.map((x, j) => `<div class="m-hbar" style="--k:${j}"><span>${esc(x.name)}</span><b>${esc(fnM(x.v))}</b><i style="--w:${(x.v / max * 100).toFixed(1)}%"></i></div>`).join('')}</div></div>`;
  }
  function recurringBlock() {
    const list = (data.recurring || []).filter(r => !r.off && r.amount > 0);
    if (!list.length) return '';
    const out = sum(list.filter(r => r.type === 'out'), r => r.amount);
    return label('Регулярные платежи', out ? `<small>${esc(money(out))} в месяц</small>` : '') + plate(list.map(r => row({ icon: ic('clock'), title: r.name || catById(r.cat).name, sub: `${r.day}-го числа, создаётся сам`, end: (r.type === 'in' ? '+' : '−') + money(r.amount), good: r.type === 'in' })).join(''));
  }

  /* =====================================================================================
     БЫСТРАЯ ЗАПИСЬ ОПЕРАЦИИ (06.12.2026): один экран вместо семи шагов.
     Сумма — циферблатом, статья — касанием (последняя использованная уже выбрана), счёт, день и комментарий —
     по желанию. Сохраняет так же, как окно компьютера (saveOp в app.js): те же поля и проверки.
     ===================================================================================== */
  const OQ_AUTO = new Set(['purchase', 'sale', 'mpfee']); // эти статьи приложение обычно проводит само — в конец списка
  function oqCats(t, keep) {
    const cats = data.settings.opCats.filter(c => c.kind === (t === 'in' ? 'in' : 'out') && (!['loan_in', 'loan_out', 'interest'].includes(c.id) || c.id === keep));
    const use = new Map();
    data.ops.forEach(o => { if (o.type === t) use.set(o.cat, (use.get(o.cat) || 0) + 1); });
    return cats.map((c, i) => ({ c, n: use.get(c.id) || 0, i, a: OQ_AUTO.has(c.id) ? 1 : 0 })).sort((x, z) => x.a - z.a || z.n - x.n || x.i - z.i).map(x => x.c);
  }
  const OQ_VERB = { out: 'расход', in: 'доход', transfer: 'перевод' };
  function opQuick(id, type) {
    const o = id ? data.ops.find(x => x.id === id) : null;
    const accs = () => data.accounts.filter(a => !a.archived || (o && (a.id === o.acc || a.id === o.toAcc)));
    const st = { id: o ? o.id : '', t: o ? o.type : ['in', 'out', 'transfer'].includes(type) ? type : 'out', s: o ? String(o.amount).replace('.', ',') : '',
      cat: o ? o.cat : '', acc: o ? o.acc : defAcc('main'), to: o ? o.toAcc : '', at: o ? o.at : '', note: o ? o.note : '', all: false };
    if (!accs().some(a => a.id === st.acc)) st.acc = (accs()[0] || {}).id || '';
    const fix = () => {
      if (st.t === 'transfer') { if (!st.to || st.to === st.acc) st.to = (accs().find(a => a.id !== st.acc) || {}).id || ''; return; }
      const list = oqCats(st.t, st.cat);
      if (list.some(c => c.id === st.cat)) return;
      const lastOp = data.ops.filter(x => x.type === st.t && list.some(c => c.id === x.cat)).sort((a, z) => String(z.at).localeCompare(String(a.at)))[0];
      st.cat = lastOp ? lastOp.cat : ((list.find(c => c.id === (st.t === 'in' ? 'other_in' : 'other_out')) || list[0] || {}).id || '');
    };
    fix();
    const today = nowInput().slice(0, 10), yest = toLocalInput(new Date(Date.now() - 864e5)).slice(0, 10);
    const day = () => (st.at || nowInput()).slice(0, 10);
    const dayTxt = () => { const d = day(); return d === today ? 'Сегодня' : d === yest ? 'Вчера' : (() => { const [y, m, dd] = d.split('-').map(Number); return dd + ' ' + ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'][m - 1] + (y !== +today.slice(0, 4) ? ' ' + y : ''); })(); };
    const chip = (act, v, t, on, extra = '') => `<button type="button" class="m-chip${on ? ' is-on' : ''}" data-act="${act}" data-v="${esc(v)}"${extra}>${esc(t)}</button>`;
    const mid = () => {
      const list = accs(), T = st.t;
      let h = '';
      if (T !== 'transfer') {
        // сколько статей видно сразу: на невысоком экране (iPhone SE) — 3, иначе 5; остальные — по «Все статьи»
        const cats = oqCats(T, st.cat), lim = innerHeight < 620 ? 1 : innerHeight < 720 ? 3 : 5, many = cats.length > lim + 1 && !st.all;
        let shown = many ? cats.slice(0, lim) : cats;
        if (many && !shown.some(c => c.id === st.cat)) shown = shown.slice(0, lim - 1).concat(cats.filter(c => c.id === st.cat));
        const hint = opCatHint(st.cat);
        h += `${flLabel('Статья')}<div class="m-oq-cats">${shown.map(c => chip('oq-cat', c.id, c.name, c.id === st.cat)).join('')}${many ? `<button type="button" class="m-chip is-more" data-act="oq-all">Все статьи<i>${cats.length}</i></button>` : ''}${!st.id && T === 'in' && !many ? '<button type="button" class="m-chip is-more" data-act="desk" data-a="debt-open" data-id="">Займ или инвестиции</button>' : ''}</div>
          <p class="m-oq-hint" id="oqHint"${hint ? '' : ' hidden'}>${esc(hint)}</p>`;
      }
      if (T === 'transfer') {
        h += `${flLabel('Откуда')}<div class="m-chips" data-grp="acc">${list.map(a => chip('oq-acc', a.id, a.name, a.id === st.acc)).join('')}</div>
          ${flLabel('Куда')}<div class="m-chips" data-grp="to">${list.map(a => chip('oq-to', a.id, a.name, a.id === st.to, a.id === st.acc ? ' disabled' : '')).join('')}</div>`;
      }
      // счёт, день и комментарий — одной строкой: обычно их не меняют, поэтому они не отнимают место у статей и цифр.
      // День — прозрачное поле даты поверх кнопки: касание сразу открывает календарь телефона
      const accChip = T !== 'transfer' && list.length > 1 ? `<button type="button" class="m-chip m-oq-opt" data-act="oq-acc-pick" aria-label="${T === 'in' ? 'На какой счёт' : 'С какого счёта'}">${ic('wallet')}<span id="oqAccT">${esc((accById(st.acc) || { name: 'Счёт' }).name)}</span></button>` : '';
      const noteOpen = st.noteOpen || st.note;
      h += `<div class="m-oq-opts${accChip ? '' : ' is-two'}">${accChip}<button type="button" class="m-chip m-oq-opt m-oq-date" data-act="oq-date" aria-label="День операции">${ic('calendar')}<span id="oqDateT">${esc(dayTxt())}</span></button><button type="button" class="m-chip m-oq-opt is-icon${noteOpen ? ' is-on' : ''}" data-act="oq-note" aria-label="Комментарий">${ic('edit')}</button></div>
        ${noteOpen ? `<input class="m-input m-oq-note" id="oqNote" value="${esc(st.note || '')}" maxlength="200" autocomplete="off" enterkeyhint="done" placeholder="${T === 'out' ? 'Комментарий: за что или кому' : T === 'in' ? 'Комментарий: от кого' : 'Комментарий'}">` : ''}`;
      // займы проводятся в «Займах» (там видны долг, проценты и сроки) — подсказка в полном списке статей, где ищут «займ»
      const debts = data.debts.filter(x => !x.closedAt), showAll = st.all || !(oqCats(T, st.cat).length > (innerHeight < 720 ? 4 : 6));
      if (!st.id && showAll && T === 'out' && debts.length) h += `<div class="m-oq-tip"><p>Платите по займу? Внесите платёж в займ — он сам разделится на проценты и долг.</p><div class="m-chips">${debts.map(x => `<button type="button" class="m-chip" data-act="desk" data-a="op-to-pay" data-id="${esc(x.id)}">${esc(x.name)}</button>`).join('')}</div></div>`;
      return h;
    };
    const btnTxt = () => { const a = round2(num(st.s.replace(',', '.'))); return (st.id ? 'Сохранить' : 'Записать ' + OQ_VERB[st.t]) + (a > 0 ? ' · ' + money(a) : ''); };
    return push({
      nav: false, oq: st,
      html: () => head({ back: true, title: st.id ? (st.t === 'transfer' ? 'Перевод' : st.t === 'in' ? 'Доход' : 'Расход') : 'Новая запись' }) + `<div class="m-oq">
        <div class="m-oq-top">${st.id ? '' : tabs([['out', 'Расход'], ['in', 'Доход'], ['transfer', 'Перевод']], st.t, 'oq-type')}
          <div class="m-oq-board${st.t === 'in' ? ' is-in' : ''}"><span class="m-oq-sign" aria-hidden="true">${st.t === 'in' ? '+' : st.t === 'out' ? '−' : ''}</span><div class="m-board-val" data-unit="₽"></div></div></div>
        <div class="m-oq-mid" id="oqMid">${mid()}</div>
        <div class="m-oq-pad">${padHtml(true)}</div></div>
        <div class="m-dock">${st.id ? `<button class="m-btn m-btn--ghost m-btn--icon" type="button" data-act="oq-del" aria-label="Удалить операцию">${ic('trash')}</button>` : ''}<button class="m-btn m-btn--primary" type="button" data-act="oq-save" id="oqSave">${esc(btnTxt())}</button></div>`,
      after(scr) {
        const area = scr.el.querySelector('.m-oq'), el = area.querySelector('.m-board-val');
        if (st.s === '0') st.s = '';
        boardShow(el, st.s);
        // середина не влезла (маленький экран, подсказка о займе) — снизу мягкое затухание: видно, что можно прокрутить
        const over = () => { const m = scr.el.querySelector('#oqMid'); if (m) m.classList.toggle('is-over', m.scrollHeight > m.clientHeight + 2); };
        area.mid = () => { const m = scr.el.querySelector('#oqMid'); if (m) m.innerHTML = mid(); over(); };
        area.dayTxt = dayTxt;
        later(over);
        area.fix = fix;
        area.padPress = k => {
          let s = st.s;
          if (k === 'del') s = s.slice(0, -1);
          else if (k === ',') { if (!s.includes(',')) s = (s || '0') + ','; }
          else { const [i, f] = s.split(','); if (f != null) { if (f.length < 2) s += k; } else if ((i + k).replace(/^0+/, '').length <= 9) s = (s === '0' ? '' : s) + k; if (s === '00') s = '0'; }
          if (s === st.s) return;
          st.s = s;
          boardShow(el, s);
          if (!reduce()) { el.classList.remove('is-bump'); void el.offsetWidth; el.classList.add('is-bump'); }
          const b = scr.el.querySelector('#oqSave'); if (b) b.textContent = btnTxt();
        };
      }
    });
  }
  async function oqSave(cur, b) {
    const st = cur.oq, amount = round2(num(st.s.replace(',', '.')));
    if (!(amount > 0)) {
      const bd = cur.el.querySelector('.m-oq-board');
      if (bd && !reduce()) { bd.classList.remove('is-shake'); void bd.offsetWidth; bd.classList.add('is-shake'); }
      return mToast('Наберите сумму');
    }
    if (!st.acc) return mToast('Сначала добавьте счёт: Настройки → Деньги и налоги');
    if (st.t === 'transfer' && (!st.to || st.to === st.acc)) return mToast('Выберите разные счета');
    if (st.t !== 'transfer' && !st.cat) return mToast('Выберите статью');
    const old = st.id ? data.ops.find(x => x.id === st.id) : null;
    const o = migrateOp({ ...(old || {}), id: st.id || uid(), at: st.at || nowInput(), type: st.t, amount, acc: st.acc, toAcc: st.t === 'transfer' ? st.to : '', cat: st.t === 'transfer' ? '' : st.cat,
      party: st.t === 'transfer' ? '' : (old ? old.party : ''), note: String(st.note || '').trim().slice(0, 200), rec: old ? old.rec : '' });
    const i = data.ops.findIndex(x => x.id === o.id);
    if (i >= 0) data.ops[i] = o; else data.ops.push(o);
    save();
    if (stack.some(s => s.fin)) FN.flash = o.id; // в списке операций новая строка коротко подсветится
    stack.forEach(s => { if (s !== cur) s.dirty = true; });
    b.classList.add('is-done');
    back();
    mToast(st.id ? 'Изменения сохранены' : `Записан ${OQ_VERB[st.t]}: ${money(amount)}`);
  }
  const fnOpTitle = o => (o.type === 'transfer' ? `Перевод: ${(accById(o.acc) || { name: '?' }).name} на ${(accById(o.toAcc) || { name: '?' }).name}` : catById(o.cat).name);
  function opRow(o) {
    const tr = o.type === 'transfer', a = accById(o.acc);
    // «из продаж», «из займа» не пишем: название статьи уже говорит об этом
    const how = o.rec && !o.auto ? 'регулярный' : '';
    // подпись — одна строка: что (заметка или контрагент), счёт — только если счетов несколько
    const many = data.accounts.filter(x => !x.archived).length > 1 && !FN.acc;
    const sub = [o.note || o.party || '', !tr && a && many ? a.name : '', how].filter(Boolean).join(', ');
    // без значка: знак «+/−» у суммы уже говорит, пришло или ушло, а названию нужна ширина
    return row({ title: fnOpTitle(o), sub, end: (o.type === 'in' ? '+' : o.type === 'out' ? '−' : '') + money(o.amount), good: o.type === 'in', cls: o.id === FN.flash ? 'is-new' : '', act: 'desk', args: { a: 'op-open', id: o.id } });
  }

  /* ---------- Операции: поиск, фильтры (что, счёт, месяц), итоги и список по дням ---------- */
  function opsFiltered() {
    const q = normQ(FN.q || '');
    return allOps().filter(o => (!FN.type || o.type === FN.type) && (!FN.acc || o.acc === FN.acc || o.toAcc === FN.acc) && (!FN.om || String(o.at).slice(0, 7) === FN.om)
      && (!q || normQ([o.note, o.party, o.type === 'transfer' ? 'перевод' : catById(o.cat).name, (accById(o.acc) || {}).name, Math.round(o.amount)].join(' ')).includes(q)));
  }
  const fnChips = (k, list, cur) => `<div class="m-chips">${list.map(([v, t]) => `<button type="button" class="m-chip${v === cur ? ' is-on' : ''}" data-act="fn-f" data-k="${k}" data-v="${esc(v)}">${esc(t)}</button>`).join('')}</div>`;
  function opsBody() {
    const accs = data.accounts.filter(a => !a.archived);
    if (FN.acc && !accById(FN.acc)) FN.acc = '';
    const months = [...new Set(allOps().map(o => String(o.at).slice(0, 7)))].sort().reverse().slice(0, 12);
    const TY = [['', 'Все'], ['in', 'Доходы'], ['out', 'Расходы'], ['transfer', 'Переводы']];
    const on = [FN.type && TY.find(t => t[0] === FN.type)[1], FN.acc && accById(FN.acc).name, FN.om && periodLabel(FN.om)].filter(Boolean);
    const panel = FN.open ? `<div class="m-filter-panel">${flLabel('Что')}${fnChips('type', TY, FN.type)}
        ${accs.length > 1 ? flLabel('Счёт') + fnChips('acc', [['', 'Все счета'], ...accs.map(a => [a.id, a.name])], FN.acc) : ''}
        ${months.length ? flLabel('Когда') + fnChips('om', [['', 'Всё время'], ...months.map(m => [m, periodLabel(m)])], FN.om) : ''}</div>`
      : on.length ? `<div class="m-filter-now"><span>${esc(on.join(', '))}</span><button type="button" data-act="fn-reset">Сбросить</button></div>` : '';
    return `<div class="m-acts4 is-three">${quick('minus', 'Расход', 'desk', { a: 'op-new', type: 'out' })}${quick('plus', 'Доход', 'desk', { a: 'op-new', type: 'in' })}${quick('refresh', 'Перевод', 'desk', { a: 'op-new', type: 'transfer' }, 'Перевод между счетами')}</div>${gap()}
      <div class="m-findrow"><button type="button" class="m-filter-btn${FN.open ? ' is-open' : ''}" data-act="fn-open" aria-expanded="${!!FN.open}" aria-label="Фильтры операций">${ic(FN.open ? 'x' : 'sliders')}</button>${search('fnQ', FN.q, 'Статья, контрагент, заметка, сумма')}</div>
      ${panel}${gap()}<div id="fnSum">${opsSum()}</div>
      ${FN.acc ? `<div class="m-gap"></div>${plate(row({ icon: ic('edit'), title: `Счёт «${accById(FN.acc).name}»`, sub: 'Название, начальный остаток, архив', act: 'desk', args: { a: 'acc-edit', id: FN.acc } }))}` : ''}
      <div id="fnList">${opsList()}</div>`;
  }
  function opsSum() {
    const list = opsFiltered(), ins = list.filter(o => o.type === 'in'), outs = list.filter(o => o.type === 'out');
    const ops = n => plural(n, ['операция', 'операции', 'операций']);
    const fIn = fnFig('Пришло', '+' + money(sum(ins, o => o.amount)), ops(ins.length), 'is-good'), fOut = fnFig('Ушло', '−' + money(sum(outs, o => o.amount)), ops(outs.length));
    if (FN.type === 'transfer') { const tr = list.filter(o => o.type === 'transfer'); return `<div class="m-plate"><div class="m-figs is-one">${fnFig('Переведено между счетами', money(sum(tr, o => o.amount)), ops(tr.length))}</div></div>`; }
    // выбран один вид — вторая цифра была бы нулём, показываем только нужную
    return `<div class="m-plate"><div class="m-figs${FN.type ? ' is-one' : ''}">${FN.type === 'out' ? fOut : FN.type === 'in' ? fIn : fIn + fOut}</div></div>`;
  }
  function opsList() {
    const list = opsFiltered();
    if (!list.length) return gap() + plate(empty('search', 'Операций не найдено', FN.q || FN.type || FN.acc || FN.om ? 'Измените поиск или фильтры.' : 'Продажи, закупки и займы попадают сюда сами. Расходы и доходы вносите кнопками выше.'));
    const pg = page('ops', list), days = [];
    pg.items.forEach(o => { const d = String(o.at).slice(0, 10), g = days[days.length - 1]; if (g && g.d === d) g.ops.push(o); else days.push({ d, at: o.at, ops: [o] }); });
    // у каждого дня — итог: сколько пришло минус сколько ушло (переводы между своими счетами не считаются)
    return days.map(g => { const net = round2(sum(g.ops, o => (o.type === 'in' ? o.amount : o.type === 'out' ? -o.amount : 0))); return label(fdDay(g.at), net ? `<small>${esc(fnS(net))}</small>` : '') + plate(g.ops.map(opRow).join('')); }).join('') + moreBtn('ops', pg.rest);
  }

  /* ---------- Отчёты: прибыль (ОПиУ), деньги (ДДС), баланс — с картинкой сверху и расшифровкой ниже ---------- */
  const repLine = (t, v, cls = '', hint = '') => `<div class="m-rep-row${cls ? ' ' + cls : ''}"><span>${esc(t)}${hint ? `<small>${esc(hint)}</small>` : ''}</span><b class="${v < 0 ? 'is-neg' : ''}">${esc(fnM(v))}</b></div>`;
  function reportsBody() {
    const p = ui.finPeriod || fnCur(), kind = ['pl', 'cf', 'bal'].includes(ui.finReport) ? ui.finReport : 'pl';
    const scale = /^\d{4}-\d{2}$/.test(p) ? 'm' : /Q/.test(p) ? 'q' : 'y';
    const kinds = `<div class="m-chips m-rep-kinds">${[['pl', 'Прибыль'], ['cf', 'Деньги'], ['bal', 'Баланс']].map(([k, t]) => `<button type="button" class="m-chip${k === kind ? ' is-on' : ''}" data-act="desk" data-a="fin-report" data-value="${k}">${t}</button>`).join('')}</div>`;
    const per = kind === 'bal' ? '' : `<div class="m-plate m-rep-per"><div class="m-period"><button type="button" class="m-icon-btn" data-act="desk" data-a="fin-period" data-d="-1" aria-label="Раньше">${ic('chevronLeft')}</button><b>${esc(periodLabel(p))}</b><button type="button" class="m-icon-btn" data-act="desk" data-a="fin-period" data-d="1" aria-label="Позже"${p >= fnCur().slice(0, p.length) && scale === 'm' ? ' disabled' : ''}>${ic('chevronRight')}</button></div>
      <div class="m-seg3">${[['m', 'Месяц'], ['q', 'Квартал'], ['y', 'Год']].map(([k, t]) => `<button type="button" class="${k === scale ? 'is-on' : ''}" data-act="desk" data-a="fin-scale" data-value="${k}">${t}</button>`).join('')}</div></div>`;
    return kinds + gap() + per + (kind === 'cf' ? cfReport(p) : kind === 'bal' ? balReport() : plReport(p));
  }
  function plReport(p) {
    const r = profitReport(p), pr = profitReport(shiftPeriod(p, -1)), R = round2(r.revenue + r.otherRevenue);
    const d = round2(r.net - pr.net), exp = round2(r.opex + r.other + r.interest + r.defects - r.service);
    const note = [r.netRevenue ? 'рентабельность ' + fnPct(r.net, r.netRevenue) : 'продаж не было', pr.net || r.net ? `к прошлому периоду ${fnS(d)}` : ''].filter(Boolean).join(', ');
    // водопад: от выручки отнимаются части, остаток — прибыль. Каждая полоса стоит там, где её часть «откусывает» выручку
    let wf = '';
    if (R > 0) {
      let left = R;
      const step = (t, v) => { if (!(v > 0)) return ''; const from = Math.max(0, left - Math.max(0, v)); const w = Math.max(0, Math.min(left, v)); const s = `<div class="m-wf-row"><span>${esc(t)}</span><b>${esc(v ? '−' + money(v) : '0 ₽')}</b><div class="m-wf-track"><i style="left:${(from / R * 100).toFixed(2)}%;width:${(w / R * 100).toFixed(2)}%"></i></div></div>`; left = round2(left - v); return s; };
      wf = `<div class="m-wf-row is-base"><span>Выручка</span><b>${esc(money(R))}</b><div class="m-wf-track"><i style="left:0;width:100%"></i></div></div>`
        + step('Комиссии площадок', r.mpFees) + step('Себестоимость', r.cogs) + step('Расходы бизнеса', Math.max(0, exp)) + (taxOn() ? step('Налог', r.tax.total) : '')
        + `<div class="m-wf-row is-net${r.net < 0 ? ' is-neg' : ''}"><span>Чистая прибыль</span><b>${esc(fnM(r.net))}</b><div class="m-wf-track"><i style="left:0;width:${(Math.max(0, r.net) / R * 100).toFixed(2)}%"></i></div></div>`;
    }
    const t = data.settings.tax;
    return `${gap()}<div class="m-plate m-hero m-rep-hero"><span class="m-hero-top"><span>Чистая прибыль, ${esc(periodLabel(p).toLowerCase())}</span></span>
        <b class="m-hero-num${r.net < 0 ? ' is-neg' : ''}" data-fit>${esc(fnM(r.net))}</b><span class="m-hero-note">${esc(note)}</span></div>
      ${wf ? label('Из чего сложилась') + `<div class="m-plate pad m-wf">${wf}</div>` : ''}
      ${label('Подробно')}<div class="m-plate m-rep">
        ${repLine('Выручка от продаж', r.revenue, 'is-strong', plural(r.soldCount, ['продажа', 'продажи', 'продаж']))}
        ${r.otherRevenue ? repLine('Прочая выручка', r.otherRevenue) : ''}
        ${repLine('Комиссии и услуги площадок', -r.mpFees)}
        ${repLine('Чистая выручка', r.netRevenue, 'is-sub')}
        ${repLine('Себестоимость проданного', -r.cogs, '', 'детали в проданных компьютерах')}
        ${repLine('Валовая прибыль', r.gross, 'is-total', r.netRevenue ? 'маржа ' + fnPct(r.gross, r.netRevenue) : '')}
        ${r.opexLines.map(x => repLine(x.name, -x.v, 'is-in')).join('') || repLine('Операционные расходы', 0, 'is-in')}
        ${repLine('Операционная прибыль', r.operating, 'is-total')}
        ${r.otherLines.map(x => repLine(x.name, -x.v, 'is-in')).join('')}
        ${r.interest ? repLine('Проценты по займам', -r.interest, 'is-in') : ''}
        ${r.defects ? repLine('Брак и списания', -r.defects, 'is-in', 'за вычетом возвратов поставщикам') : ''}
        ${r.service ? repLine('Сервис и гарантия', r.service, 'is-in', 'платные ремонты минус детали') : ''}
        ${repLine('Прибыль до налога', r.beforeTax, 'is-sub')}
        ${taxOn() ? repLine(`Налог, ${TAX_MODES[t.mode].name}`, -r.tax.total, 'is-in', 'оценка: ' + r.tax.text) : ''}
        ${repLine('Чистая прибыль', r.net, 'is-grand')}</div>
      <p class="m-note">Выручка и себестоимость — по продажам этого периода. Закупка деталей — не расход: она становится себестоимостью, когда компьютер продан. Налог — оценка по режиму из настроек${r.taxPaid ? `; уплачено налогов в периоде: ${money(r.taxPaid)}` : ''}.</p>`;
  }
  function cfReport(p) {
    const r = cashReport(p), ins = round2(sum(r.sections, s => sum(s.ins, x => x.v))), outs = round2(sum(r.sections, s => sum(s.outs, x => x.v))), max = Math.max(1, ins, outs);
    const vs = (t, v, cls) => `<div class="m-wf-row ${cls}"><span>${esc(t)}</span><b>${esc(money(v))}</b><div class="m-wf-track"><i style="left:0;width:${(v / max * 100).toFixed(2)}%"></i></div></div>`;
    return `${gap()}<div class="m-plate m-hero m-rep-hero"><span class="m-hero-top"><span>Деньги на конец периода</span></span>
        <b class="m-hero-num${r.end < 0 ? ' is-neg' : ''}" data-fit>${esc(fnM(r.end))}</b><span class="m-hero-note">${esc(`на начало ${fnM(r.start)}, за период ${fnS(r.net)}`)}</span></div>
      ${label('Пришло и ушло')}<div class="m-plate pad m-wf">${vs('Пришло', ins, 'is-net')}${vs('Ушло', outs, '')}</div>
      ${r.sections.every(s => !s.ins.length && !s.outs.length) ? plate(row({ icon: ic('wallet'), title: 'Движений денег не было', sub: 'Выберите другой период стрелками выше' })) : ''}
      ${r.sections.filter(s => s.ins.length || s.outs.length).map(s => label(s.name, s.ins.length || s.outs.length ? `<small>${esc(fnS(s.net))}</small>` : '') + `<div class="m-plate m-rep">${s.ins.map(x => repLine(x.name, x.v, 'is-good')).join('')}${s.outs.map(x => repLine(x.name, -x.v)).join('') || ''}${s.ins.length || s.outs.length ? '' : '<div class="m-rep-row is-none"><span>Движений не было</span></div>'}</div>`).join('')}
      <p class="m-note">Движение денег по факту: когда деньги пришли на счёт или ушли с него. Переводы между своими счетами не считаются.</p>`;
  }
  function balReport() {
    const b = balanceReport(), cash = round2(sum(b.cash, x => x.v));
    const parts = [['Деньги на счетах', cash, 's1'], ['Детали на складе', b.stock, 's2'], ['Готовые компьютеры', b.ready, 's3'], ['Ждём от площадок', b.receivable, 's4'], ['Брак и ремонты', round2(b.held + b.inService), 's5']].filter(p => p[1] > 0);
    const A = sum(parts, p => p[1]) || 1;
    return `${gap()}<div class="m-plate m-hero m-rep-hero"><span class="m-hero-top"><span>Собственный капитал на сегодня</span></span>
        <b class="m-hero-num${b.equity < 0 ? ' is-neg' : ''}" data-fit>${esc(fnM(b.equity))}</b><span class="m-hero-note">${esc(`всё имущество ${fnM(b.assets)} минус долги ${fnM(b.debts + b.unpaid)}`)}</span></div>
      ${parts.length ? label('Из чего состоит имущество') + `<div class="m-plate pad"><div class="m-split">${parts.map(p => `<i class="${p[2]}" style="flex:${p[1]}"></i>`).join('')}</div>
        <div class="m-lg">${parts.map(p => `<div class="m-lg-row"><i class="${p[2]}"></i><span>${esc(p[0])}</span><b>${esc(fnM(p[1]))}</b><small>${esc(fnPct(p[1], A))}</small></div>`).join('')}</div></div>` : ''}
      ${label('Имущество')}<div class="m-plate m-rep">${b.cash.map(x => repLine(x.name, x.v)).join('')}
        ${repLine('Детали на складе', b.stock, 'по цене закупки, вместе с ожидаемыми')}
        ${repLine('Готовые и непроданные компьютеры', b.ready, 'по себестоимости')}
        ${b.receivable ? repLine('Ожидается от площадок', b.receivable, 'продано, деньги ещё не пришли') : ''}
        ${b.held ? repLine('Брак, ждущий решения', b.held) : ''}
        ${b.inService ? repLine('Детали в ремонтах', b.inService) : ''}
        ${repLine('Всего имущества', b.assets, 'is-total')}</div>
      ${label('Долги')}<div class="m-plate m-rep">${repLine('Займы и инвестиции к возврату', -b.debts)}
        ${b.unpaid ? repLine('Закупки без указанного счёта', -b.unpaid, 'ещё не списаны со счетов') : ''}
        ${repLine('Собственный капитал', b.equity, 'is-grand', 'имущество минус долги')}</div>
      <p class="m-note">Капитал — сколько стоит бизнес за вычетом долгов: деньги, товар и непроданные компьютеры.</p>`;
  }

  /* ---------- Займы: сколько осталось вернуть, ближайший срок, прогресс по каждому ---------- */
  function debtsBody() {
    const open = data.debts.filter(d => !d.closedAt), closed = data.debts.filter(d => d.closedAt);
    const owed = round2(sum(open, d => debtNow(d).owed)), late = open.filter(d => debtDueInfo(d).overdue);
    const next = open.filter(d => d.dueAt).sort((a, z) => String(a.dueAt).localeCompare(String(z.dueAt)))[0];
    const card = d => {
      const n = debtNow(d), info = debtDueInfo(d), paid = Math.min(d.amount, n.principalPaid), share = d.amount ? paid / d.amount : 0;
      return `<button type="button" class="m-plate m-debt${info.overdue ? ' is-late' : ''}" data-act="desk" data-a="debt-details" data-id="${esc(d.id)}">
        <span class="m-debt-top"><span class="m-row-main"><b>${esc(d.name)}</b><small>${esc([d.kind, d.rate ? rateText(d) : 'без процентов'].filter(Boolean).join(', '))}</small></span><span class="m-row-end${info.overdue ? ' is-bad' : ''}"><b>${esc(money(n.owed))}</b><small>осталось</small></span>${chev()}</span>
        <span class="m-debt-bar" aria-hidden="true"><i style="width:${(share * 100).toFixed(1)}%"></i></span>
        <span class="m-debt-foot"><span>Вернули ${esc(money(paid))} из ${esc(money(d.amount))}</span><span class="${info.overdue ? 'is-bad' : ''}">${esc(d.dueAt ? info.text.replace(/\s·\s/, ', ') : 'без срока')}</span></span></button>`;
    };
    const cr = d => row({ icon: ic('check'), title: d.name, sub: `закрыт ${dayOf(d.closedAt)}, ${money(d.amount)}`, act: 'desk', args: { a: 'debt-details', id: d.id } });
    return `<div class="m-acts4 is-one">${quick('plus', 'Новый займ или инвестиция', 'desk', { a: 'debt-open', id: '' })}</div>${gap()}
      ${open.length ? `<div class="m-plate m-hero m-rep-hero"><span class="m-hero-top"><span>Осталось вернуть</span></span><b class="m-hero-num" data-fit>${esc(money(owed))}</b>
        <span class="m-hero-note${late.length ? ' is-bad' : ''}">${esc(late.length ? `Просрочено: ${plural(late.length, ['займ', 'займа', 'займов'])}` : next ? `Ближайший срок — ${next.name}, ${fmtDay(next.dueAt)}` : 'Сроков возврата нет')}</span></div>` : ''}
      ${label('Открытые', `<small>${open.length}</small>`)}${open.length ? open.map(card).join('') : plate(empty('clock', 'Открытых займов нет', 'Займы и инвестиции с графиком возврата появятся здесь: сколько вернули и сколько осталось.'))}
      ${closed.length ? label('Закрытые', `<small>${closed.length}</small>`) + paged('debt:c', closed, cr) : ''}`;
  }

  /* =====================================================================================
     КЛИЕНТЫ: база, сервис, гарантия
     ===================================================================================== */
  const CL = { tab: 'clients', q: '', f: 'all', dir: '' };
  const CL_TABS = [['clients', 'Клиенты'], ['service', 'Сервис'], ['warranty', 'Гарантия']];
  function clientsScreen() {
    return {
      nav: true,
      html() {
        const body = CL.tab === 'service' ? serviceBody() : CL.tab === 'warranty' ? warrantyBody() : clientsBody();
        const sub = CL.tab === 'service' ? svSubtitle() : CL.tab === 'warranty' ? wrSubtitle() : data.clients.length ? plural(data.clients.length, ['клиент', 'клиента', 'клиентов']) : 'База покупателей';
        return head({ back: true, title: 'Клиенты', right: bellHtml() }) + `<div class="m-body">${titleBlock('Клиенты', sub)}${tabs(CL_TABS, CL.tab, 'cl-tab')}${gap()}<div class="m-sec${CL.dir ? ' from-' + CL.dir : ''}">${body}</div></div>`;
      },
      after: () => { CL.dir = ''; },
      soft: scr => { const l = scr.el.querySelector('#clList'); if (l) swap(l, clientsList()); }
    };
  }
  /* сводка по клиенту: покупки, сумма, последняя активность, открытые ремонты */
  function cliStat(c) {
    const buys = clientBuys(c), sold = buys.filter(isSold), tickets = clientTickets(c);
    return { c, buys, sold, total: sum(sold, b => b.sale), last: sold[0] ? saleDate(sold[0]) : c.at, open: tickets.filter(svOpen).length, tickets };
  }
  const CL_F = [['all', 'Все'], ['buy', 'Покупали'], ['sv', 'В ремонте'], ['none', 'Без покупок']];
  const clFit = (s, f) => f === 'buy' ? s.sold.length > 0 : f === 'sv' ? s.open > 0 : f === 'none' ? !s.sold.length : true;
  const avatar = n => `<span class="m-av" aria-hidden="true">${esc(cliInitials(n))}</span>`;
  function clientsBody() {
    const st = data.clients.map(cliStat), buyers = st.filter(s => s.sold.length), inSv = st.filter(s => s.open).length;
    const loose = unlinkedBuyers().length;
    const counts = Object.fromEntries(CL_F.map(([k]) => [k, st.filter(s => clFit(s, k)).length]));
    if (CL.f !== 'all' && !counts[CL.f]) CL.f = 'all';
    return `<div class="m-acts4 is-two">${quick('plus', 'Новый клиент', 'cli-new')}${quick('wrench', 'Принять в ремонт', 'desk', { a: 'sv-new' })}</div>
      ${data.clients.length ? `${gap()}<div class="m-plate"><div class="m-figs">${fnFig('Покупали', String(buyers.length), buyers.length ? 'из ' + data.clients.length : 'пока никто')}${fnFig('Принесли выручки', money(sum(buyers, s => s.total)), buyers.length ? 'в среднем ' + money(Math.round(sum(buyers, s => s.total) / buyers.length)) : '')}</div>
        ${inSv ? row({ icon: ic('wrench'), title: `В ремонте: ${plural(inSv, ['клиент', 'клиента', 'клиентов'])}`, sub: 'Открыть вкладку «Сервис»', act: 'cl-tab', args: { v: 'service' } }) : ''}</div>` : ''}
      ${loose ? `${gap()}<div class="m-plate">${row({ icon: ic('users'), title: `Покупатели без карточки: ${loose}`, sub: 'Указаны в продажах, но не в базе. Нажмите, чтобы добавить всех', act: 'cli-import' })}</div>` : ''}
      ${data.clients.length ? `${gap()}${search('clQ', CL.q, 'Имя, телефон, почта')}${data.clients.length > 1 ? `<div class="m-chips m-cl-f">${CL_F.filter(([k]) => k === 'all' || counts[k]).map(([k, t]) => `<button type="button" class="m-chip${k === CL.f ? ' is-on' : ''}" data-act="cl-f" data-v="${k}">${esc(t)} <i>${counts[k]}</i></button>`).join('')}</div>` : ''}` : ''}
      <div id="clList">${clientsList()}</div>`;
  }
  function clientsList() {
    const q = normQ(CL.q.trim()), qd = digits(CL.q);
    const list = data.clients.map(cliStat)
      .filter(s => clFit(s, CL.f) && (!q || normQ([s.c.name, s.c.email, s.c.note].join(' ')).includes(q) || (qd.length >= 3 && digits(s.c.phone).includes(qd))))
      .sort((a, b) => String(b.last).localeCompare(String(a.last)));
    const cr = s => row({ icon: avatar(s.c.name), title: s.c.name || 'Без имени', sub: [s.c.phone || s.c.email || 'без контактов', s.open ? 'в ремонте' : s.sold[0] ? 'покупка ' + fmtDay(saleDate(s.sold[0])) : ''].filter(Boolean).join(', '),
      end: s.sold.length ? money(s.total) : null, endSub: s.sold.length ? plural(s.sold.length, ['покупка', 'покупки', 'покупок']) : '', act: 'cli-open', args: { id: s.c.id }, cls: 'is-cli' });
    if (!data.clients.length) return gap() + plate(empty('users', 'Клиентов пока нет', 'Карточка покупателя заводится сама, когда в продаже указано имя или телефон. Можно добавить и вручную.', `<button class="m-btn m-btn--primary" type="button" data-act="cli-new">Добавить клиента</button>`));
    return gap() + (list.length ? paged('cl', list, cr) : plate(empty('search', 'Никого не нашли', q ? 'Измените поиск или фильтр.' : 'В этом фильтре пока никого.')));
  }

  /* карточка клиента: связаться, покупки с гарантией, ремонты, заметка */
  function cliScreen(id) {
    return {
      nav: false, cli: id,
      html() {
        const c = findClient(id);
        if (!c) return head({ back: true, title: 'Клиент' }) + `<div class="m-body">${plate(empty('users', 'Клиент удалён', 'Этой карточки больше нет.'))}</div>`;
        const s = cliStat(c), tel = telHref(c.phone);
        const contact = [c.phone, c.email].filter(Boolean);
        const acts = [tel ? `<a class="m-act4" href="${esc(tel)}">${ic('phone')}<span>Позвонить</span></a>` : '', c.email ? `<a class="m-act4" href="mailto:${esc(c.email)}">${ic('send')}<span>Написать</span></a>` : '',
          quick('edit', 'Изменить', 'cli-edit', { id }), quick('wrench', 'В ремонт', 'desk', { a: 'sv-new', client: id }, 'Принять в ремонт')].filter(Boolean);
        const buyRow = b => { const w = isSold(b) ? wrInfo(b) : null; return row({ icon: ic(b.kind === 'parts' ? 'cpu' : 'layers'), title: b.name, sub: [fmtDay(saleDate(b)), b.platform].filter(Boolean).join(', ') || b.status,
          meta: isSold(b) ? (w ? (w.active ? 'гарантия до ' + fmtDay(w.end) : 'гарантия закончилась') : 'без гарантии') : b.status, end: b.sale ? money(b.sale) : null, act: 'desk', args: { a: 'sale-open', id: b.id } }); };
        const tRow = t => row({ icon: ic('wrench'), title: `№ ${t.no} ${ticketDevice(t)}`, sub: [SV_STAGE[t.stage], t.paid ? 'платно' : 'по гарантии'].join(', '), meta: 'принят ' + fmtDay(t.at), act: 'desk', args: { a: 'sv-open', id: t.id } });
        const bis = typeof buyinOn === 'function' && buyinOn() ? data.buyins.filter(t => t.clientId === c.id).sort((a, z) => z.no - a.no) : [];
        return head({ back: true, title: c.name || 'Клиент' }) + `<div class="m-body">
          <div class="m-cli-hero">${avatar(c.name)}<div><h1>${esc(c.name || 'Без имени')}</h1><p>${esc(contact.join(', ') || 'Контактов нет')}</p></div></div>
          <div class="m-acts4${acts.length === 4 ? '' : acts.length === 3 ? ' is-three' : ' is-two'} m-cli-acts">${acts.join('')}</div>${gap()}
          <div class="m-plate"><div class="m-figs is-three">${fnFig('Сумма покупок', money(s.total))}${fnFig('Покупок', String(s.sold.length))}${fnFig('Ремонтов', String(s.tickets.length), s.open ? 'в работе ' + s.open : '')}</div></div>
          ${c.note ? `${label('Заметка')}<div class="m-plate pad"><p class="m-cli-note">${esc(c.note)}</p></div>` : ''}
          ${label('Покупки', s.buys.length ? `<small>${s.buys.length}</small>` : '')}${s.buys.length ? paged('cli:b' + id, s.buys, buyRow) : plate(empty('tag', 'Покупок пока нет', 'Укажите этого клиента в окне продажи — покупка появится здесь с гарантией.'))}
          ${label('Ремонты', `<button type="button" data-act="desk" data-a="sv-new" data-client="${id}">Принять</button>`)}${s.tickets.length ? paged('cli:t' + id, s.tickets, tRow) : plate(empty('wrench', 'Ремонтов не было', 'Если клиент принесёт устройство, примите его здесь.'))}
          ${bis.length ? label('Скупка и trade-in') + plate(bis.map(t => row({ icon: ic('refresh'), title: `№ ${t.no} ${t.title || 'Приём'}`, sub: fmtDay(t.at), act: 'desk', args: { a: 'bi-open', id: t.id } })).join('')) : ''}
          <p class="m-cli-since">В базе с ${esc(fmtDay(c.at))}</p>
          <div class="m-btns"><button class="m-btn m-btn--danger" type="button" data-act="cli-del" data-id="${id}">${ic('trash')} Удалить клиента</button></div></div>`;
      }
    };
  }
  /* новый клиент и правка: одно короткое окно, четыре поля */
  function cliEdit(id) {
    const c = findClient(id);
    return {
      nav: false, focus: id ? '' : '#ceName',
      html: () => head({ back: true, title: c ? 'Изменить клиента' : 'Новый клиент' }) + `<div class="m-body has-dock">${titleBlock(c ? c.name || 'Клиент' : 'Новый клиент', c ? '' : 'Достаточно имени или телефона')}
        <div class="m-form">
          <label class="m-field"><span>Имя или организация</span><input class="m-input" id="ceName" value="${esc(c ? c.name : '')}" maxlength="80" autocomplete="off" autocapitalize="words" placeholder="Например, Иван Петров" enterkeyhint="next"></label>
          <label class="m-field"><span>Телефон</span><input class="m-input" id="cePhone" type="tel" inputmode="tel" value="${esc(c ? c.phone : '')}" maxlength="32" autocomplete="off" placeholder="+7 900 000-00-00" enterkeyhint="next"></label>
          <label class="m-field"><span>E-mail</span><input class="m-input" id="ceEmail" type="email" inputmode="email" value="${esc(c ? c.email : '')}" maxlength="80" autocomplete="off" autocapitalize="off" placeholder="Необязательно" enterkeyhint="next"></label>
          <label class="m-field"><span>Заметка</span><textarea class="m-input" id="ceNote" rows="3" maxlength="300" placeholder="Откуда пришёл, что любит, реквизиты организации">${esc(c ? c.note : '')}</textarea></label>
        </div></div>
        <div class="m-dock"><button class="m-btn m-btn--primary" type="button" data-act="cli-save" data-id="${id || 0}">${c ? 'Сохранить' : 'Добавить клиента'}</button></div>`
    };
  }
  /* сохранение — по тем же правилам, что на компьютере (saveClient в app.js) */
  function cliSave(id, b) {
    const v = k => (($m(k) || {}).value || '').trim();
    const name = v('ceName'), phone = v('cePhone'), email = v('ceEmail'), note = (($m('ceNote') || {}).value || '').slice(0, 300);
    const bad = (sel, msg) => { const el = $m(sel); if (el) { el.classList.remove('is-error', 'is-shake'); void el.offsetWidth; el.classList.add('is-error', 'is-shake'); el.addEventListener('input', () => el.classList.remove('is-error'), { once: true }); el.focus(); } mToast(msg); };
    if (!name && !phone) return bad('ceName', 'Укажите имя или телефон');
    if (email && !isEmail(email)) return bad('ceEmail', 'Проверьте e-mail');
    const pk = phoneKey(phone), dup = pk && data.clients.find(x => x.id !== id && phoneKey(x.phone) === pk);
    if (dup) return bad('cePhone', `Этот телефон уже у клиента «${dup.name}»`);
    let c = findClient(id);
    if (!c) { c = migrateClient({ at: nowInput() }); data.clients.push(c); }
    Object.assign(c, { name: (name || phone).slice(0, 80), phone: phone.slice(0, 32), email: email.slice(0, 80), note });
    data.builds.filter(x => x.clientId === c.id).forEach(x => { x.buyer = c.name; if (!x.buyerContact) x.buyerContact = c.phone || c.email; });
    save();
    stack.forEach(s => { s.dirty = true; });
    back();
    mToast(id ? 'Клиент сохранён' : 'Клиент добавлен');
  }
  async function cliDelete(id) {
    const c = findClient(id);
    if (!c || !(await ask(`Удалить клиента «${c.name}»?`, 'Его продажи и ремонты останутся, но без карточки покупателя.', 'Удалить'))) return;
    data.clients = data.clients.filter(x => x !== c);
    data.builds.forEach(x => { if (x.clientId === c.id) { x.clientId = 0; x.buyer = ''; x.buyerContact = ''; } });
    data.service.forEach(t => { if (t.clientId === c.id) t.clientId = 0; });
    save(); stack.forEach(s => { s.dirty = true; }); back(); mToast('Клиент удалён');
  }
  const svSubtitle = () => { const a = data.service.filter(svOpen).length; return a ? `В работе: ${a}` : 'Ремонтов в работе нет'; };
  const wrSubtitle = () => { const n = data.builds.filter(b => isSold(b) && (wrInfo(b) || {}).active).length; return n ? `На гарантии: ${n}` : 'Гарантии и напоминания'; };
  /* сервис: этапы фильтром, сколько дней в ремонте, готовые к выдаче — первыми */
  const SV_F = [['open', 'В работе'], ['ready', 'Готовы'], ['received', 'Приняты'], ['diag', 'Диагностика'], ['repair', 'Ремонт'], ['issued', 'Выданы']];
  const svFit = (t, f) => f === 'open' ? svOpen(t) : f === 'repair' ? t.stage === 'repair' || t.stage === 'replace' : t.stage === f;
  function serviceBody() {
    const counts = Object.fromEntries(SV_F.map(([k]) => [k, data.service.filter(t => svFit(t, k)).length]));
    if (!CL.sf || (CL.sf !== 'open' && !counts[CL.sf])) CL.sf = counts.open || !counts.issued ? 'open' : 'issued';
    return `<div class="m-acts4 is-one">${quick('plus', 'Принять в ремонт', 'desk', { a: 'sv-new' }, 'Принять в ремонт: гарантия или платно', 'Гарантийный или платный')}</div>
      ${data.service.length ? `${gap()}${search('svQ', CL.sq || '', 'Номер, устройство, клиент, телефон')}<div class="m-chips m-cl-f">${SV_F.filter(([k]) => k === 'open' || counts[k]).map(([k, t]) => `<button type="button" class="m-chip${k === CL.sf ? ' is-on' : ''}" data-act="sv-f" data-v="${k}">${esc(t)} <i>${counts[k]}</i></button>`).join('')}</div>` : ''}
      <div id="svList">${serviceList()}</div>`;
  }
  function serviceList() {
    const q = normQ(CL.sq || '');
    const hay = t => { const c = findClient(t.clientId); return normQ(['№' + t.no, ticketDevice(t), c && c.name, c && c.phone, t.problem].filter(Boolean).join(' ')); };
    const rank = t => (t.stage === 'ready' ? 0 : 1);
    const list = data.service.filter(t => svFit(t, CL.sf || 'open') && (!q || hay(t).includes(q))).sort((a, b) => rank(a) - rank(b) || String(b.at).localeCompare(String(a.at)));
    const tr = t => { const c = findClient(t.clientId), d = svDays(t), open = svOpen(t);
      return row({ icon: ic(t.stage === 'ready' ? 'check' : 'wrench'), title: `№ ${t.no} ${ticketDevice(t)}`, sub: [SV_STAGE[t.stage], c ? c.name : '', t.paid ? 'платно' : 'по гарантии'].filter(Boolean).join(', '), meta: t.problem || '',
        end: open ? plural(d, ['день', 'дня', 'дней']) : fmtDay(t.doneAt || t.at), endSub: open ? 'в ремонте' : 'выдан', bad: open && d > 14, act: 'desk', args: { a: 'sv-open', id: t.id } }); };
    if (!data.service.length) return gap() + plate(empty('wrench', 'Ремонтов пока не было', 'Примите устройство — оно пойдёт по этапам: принят, диагностика, ремонт, готов, выдан.'));
    return gap() + (list.length ? paged('sv:' + (CL.sf || 'open'), list, tr) : plate(empty(q ? 'search' : 'wrench', q ? 'Ничего не найдено' : 'Здесь пусто', q ? 'Измените поиск или этап.' : 'Ремонтов на этом этапе нет.')));
  }
  /* гарантия: сколько осталось, кому скоро напомнить; нажатие — карточка гарантии с текстом напоминания */
  const WR_F = [['soon', 'Скоро закончится'], ['active', 'Действует'], ['ended', 'Закончилась']];
  const wrFit = (w, f) => f === 'soon' ? w.soon : f === 'active' ? w.active : !w.active;
  function warrantyBody() {
    const all = data.builds.filter(isSold).map(b => wrInfo(b)).filter(Boolean);
    const counts = Object.fromEntries(WR_F.map(([k]) => [k, all.filter(w => wrFit(w, k)).length]));
    if (!CL.wf || !counts[CL.wf]) CL.wf = counts.soon ? 'soon' : counts.active ? 'active' : counts.ended ? 'ended' : 'active';
    const vis = WR_F.filter(([k]) => counts[k]);
    return `${all.length ? `${search('wrQ', CL.wq || '', 'Компьютер, покупатель, телефон')}${vis.length > 1 ? `<div class="m-chips m-cl-f">${vis.map(([k, t]) => `<button type="button" class="m-chip${k === CL.wf ? ' is-on' : ''}" data-act="wr-f" data-v="${k}">${esc(t)} <i>${counts[k]}</i></button>`).join('')}</div>` : ''}` : ''}<div id="wrList">${warrantyList()}</div>`;
  }
  function warrantyList() {
    const q = normQ(CL.wq || '');
    const hay = b => { const c = findClient(b.clientId); return normQ([b.name, b.buyer, b.buyerContact, c && c.name, c && c.phone, b.market && b.market.orderId, b.ozon && b.ozon.postingId, b.wb && b.wb.orderId].filter(Boolean).join(' ')); };
    const f = CL.wf || 'active';
    const list = data.builds.filter(isSold).map(b => ({ b, w: wrInfo(b) })).filter(x => x.w && wrFit(x.w, f) && (!q || hay(x.b).includes(q)))
      .sort((a, z) => f === 'ended' ? z.w.end - a.w.end : a.w.end - z.w.end);
    const wr = ({ b, w }) => { const c = findClient(b.clientId);
      return row({ icon: ic('shield'), title: b.name, sub: [c ? c.name : b.buyer, 'до ' + fmtDay(w.end)].filter(Boolean).join(', '), meta: b.wrNotified ? 'напомнили ' + fmtDay(b.wrNotified) : '',
        end: w.active ? (w.left ? plural(w.left, ['день', 'дня', 'дней']) : 'сегодня') : 'закончилась', endSub: w.active ? 'осталось' : '', bad: w.soon, act: 'desk', args: { a: 'wr-remind', id: b.id } }); };
    if (!data.builds.some(b => isSold(b) && wrInfo(b))) return gap() + plate(empty('shield', 'Гарантий пока нет', 'Проданные компьютеры с гарантией появятся здесь с датой окончания — приложение подскажет, кому напомнить.'));
    return gap() + (f === 'soon' && list.length ? `<p class="m-note m-note-on">Напомните покупателю: пока гарантия действует, он может бесплатно проверить компьютер. Нажмите на строку — там готовый текст.</p>` : '')
      + (list.length ? paged('wr:' + f, list, wr) : plate(empty(q ? 'search' : 'shield', q ? 'Ничего не найдено' : 'Здесь пусто', q ? 'Измените поиск.' : 'В этой группе гарантий нет.')));
  }

  /* =====================================================================================
     СОТРУДНИКИ: карточки, работы на подтверждение, прайс-листы
     ===================================================================================== */
  const STF = { q: '' };
  function staffScreen() {
    return {
      nav: true,
      html() {
        const act0 = activeStaff(), pend = pendingWorks(), p = monthKey();
        const sums = act0.map(x => { let m = null, debt = 0; try { m = staffMonth(x, p); debt = staffDebt(x); } catch (e) { console.error(e); } return { x, acc: m ? m.accrued : 0, debt }; });
        const owe = sum(sums.filter(s => s.debt > 0), s => s.debt), acc = sum(sums, s => s.acc);
        const plCount = (data.priceLists || []).length;
        return head({ back: true, title: 'Сотрудники', right: bellHtml() }) + `<div class="m-body">${titleBlock('Сотрудники', act0.length ? plural(act0.length, ['человек в команде', 'человека в команде', 'человек в команде']) : 'Команда и оплата работы')}
          <div class="m-acts4 is-two">${quick('plus', 'Сотрудник', 'desk', { a: 'st-new' }, 'Новый сотрудник', 'Добавить в команду')}${quick('file', 'Прайс‑листы', 'desk', { a: 'pl-list' }, 'Прайс-листы: цены работ', plCount ? plural(plCount, ['прайс-лист', 'прайс-листа', 'прайс-листов']) : 'Цены за работу')}</div>
          ${act0.length ? `${gap()}<div class="m-plate"><div class="m-figs">${fnFig('Начислено', money(acc), 'за ' + monShortName(p))}${fnFig('К выплате', money(owe), owe ? 'на сегодня' : 'долгов нет')}</div></div>` : ''}
          ${pend.length ? label('Ждут подтверждения', `<button type="button" data-act="desk" data-a="wl-all">Подтвердить все</button>`) + paged('wl', pend, w => row({ icon: ic('clock'), title: w.name || 'Работа', sub: [staffName(w.staff), workQty(w), dayOf(w.at)].filter(Boolean).join(', '), end: w.amount ? money(w.amount) : null, act: 'desk', args: { a: 'wl-open', id: w.id } })) : ''}
          ${data.staff.length > SEARCH_FROM ? gap() + search('stfQ', STF.q, 'Имя, роль, телефон') : ''}<div id="stfList">${staffList(sums)}</div></div>`;
      },
      soft: scr => { const l = scr.el.querySelector('#stfList'); if (l) swap(l, staffList()); }
    };
  }
  const monShortName = p => { const m = +String(p).slice(5, 7); return ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'][m - 1] || 'месяц'; };
  function staffList(sums) {
    const q = normQ(STF.q || '');
    const debtOf = x => { const s = (sums || []).find(y => y.x === x); if (s) return s.debt; try { return x.active ? staffDebt(x) : 0; } catch (e) { return 0; } };
    const fit = x => !q || normQ([x.name, x.role, x.phone].join(' ')).includes(q);
    const act0 = data.staff.filter(x => x.active && fit(x)).sort((a, b) => a.name.localeCompare(b.name, 'ru')), arch = data.staff.filter(x => !x.active && fit(x));
    const sr = x => { const d = x.active ? debtOf(x) : 0, app = x.app && x.app.login;
      return row({ icon: avatar(x.name), title: x.name, sub: [x.role && x.role !== 'Другое' ? x.role : '', app ? 'есть вход в приложение' : '', x.active ? '' : 'в архиве'].filter(Boolean).join(', ') || 'Сотрудник', end: d > 0 ? money(d) : null, endSub: d > 0 ? 'к выплате' : '', act: 'desk', args: { a: 'st-open', id: x.id }, cls: 'is-cli', dim: !x.active }); };
    if (!data.staff.length) return gap() + plate(empty('idcard', 'Сотрудников пока нет', 'Добавьте сотрудника: выберите, как ему платить (оклад, проценты или прайс-лист), и при желании дайте вход в приложение для iPad.', `<button class="m-btn m-btn--primary" type="button" data-act="desk" data-a="st-new">Добавить сотрудника</button>`));
    if (q && !act0.length && !arch.length) return gap() + plate(empty('search', 'Никого не нашли', 'Измените поиск.'));
    return `${label('Команда', `<small>${act0.length}</small>`)}${act0.length ? paged('stf', act0, sr) : plate(empty('idcard', 'Работающих нет', 'Все сотрудники в архиве.'))}
      ${arch.length ? label('В архиве', `<small>${arch.length}</small>`) + paged('stf:a', arch, sr) : ''}`;
  }

  /* =====================================================================================
     АРТИКУЛЫ И ШАБЛОНЫ
     ===================================================================================== */
  const AR = { tab: 'articles', f: 'all', tf: 'all', dir: '' };
  const AR_TABS = [['articles', 'Артикулы'], ['templates', 'Шаблоны']];
  /* шаблон: сколько можно собрать из склада и чего не хватает — считается один раз на отрисовку */
  const tplStat = tp => { try { return templateStatus(tp); } catch (e) { return { made: 0, missing: [] }; } };
  function articlesScreen() {
    return {
      nav: true,
      html() {
        const sub = AR.tab === 'templates' ? (data.templates.length ? plural(data.templates.length, ['шаблон сборки', 'шаблона сборки', 'шаблонов сборки']) : 'Готовые конфигурации')
          : (data.articles || []).length ? plural(data.articles.length, ['артикул площадок', 'артикула площадок', 'артикулов площадок']) : 'Товары площадок и что под них собирать';
        return head({ back: true, title: 'Артикулы и шаблоны', right: bellHtml() }) + `<div class="m-body">${titleBlock('Артикулы и шаблоны', sub)}${tabs(AR_TABS, AR.tab, 'ar-tab')}${gap()}<div class="m-sec${AR.dir ? ' from-' + AR.dir : ''}">${AR.tab === 'templates' ? tplBody() : artBody()}</div></div>`;
      },
      after: () => { AR.dir = ''; },
      soft: scr => { const l = scr.el.querySelector('#arList'); if (l) swap(l, arList()); }
    };
  }
  const artTpl = a => data.templates.find(t => t.id === a.tplId) || null;
  const AR_F = [['all', 'Все'], ['none', 'Без шаблона'], ...Object.entries(ART_SRC)];
  const arFit = (a, f) => f === 'all' || (f === 'none' ? !artTpl(a) : a.src === f);
  function artBody() {
    const arts = data.articles || [], waiting = articlesWaiting();
    const counts = Object.fromEntries(AR_F.map(([k]) => [k, arts.filter(a => arFit(a, k)).length]));
    const vis = AR_F.filter(([k]) => k === 'all' || counts[k]);
    if (!counts[AR.f]) AR.f = 'all';
    return `<div class="m-acts4 is-one">${quick('plus', 'Новый артикул', 'desk', { a: 'art-new' }, 'Новый артикул для площадки', 'Связать товар площадки с шаблоном')}</div>
      ${waiting.length ? label('Заказы ждут компьютер', `<small>${waiting.length}</small>`) + `<p class="m-note m-note-on">Для этих товаров не выбран шаблон — нажмите и выберите, что собирать.</p>` + paged('ar:w', waiting, w => row({ icon: mpLogo(w.src) || ic('cart'), title: w.title || w.offer, sub: `${ART_SRC[w.src] || ''}, артикул ${w.offer}`, end: 'выбрать', act: 'desk', args: { a: 'art-order', src: w.src, offer: w.offer, note: w.title || '' } })) : ''}
      ${arts.length ? `${gap()}${search('arQ', AR.q || '', 'Артикул, название, шаблон')}${vis.length > 2 ? `<div class="m-chips m-cl-f">${vis.map(([k, t]) => `<button type="button" class="m-chip${k === AR.f ? ' is-on' : ''}" data-act="ar-f" data-v="${k}">${mpLogo(k)}${esc(t.replace(/^Яндекс /, ''))} <i>${counts[k]}</i></button>`).join('')}</div>` : ''}` : ''}
      <div id="arList">${arList()}</div>`;
  }
  const TP_F = [['all', 'Все'], ['can', 'Можно собрать'], ['cant', 'Не хватает деталей']];
  function tplBody() {
    const tps = data.templates, st = new Map(tps.map(tp => [tp.id, tplStat(tp)]));
    AR.st = st;
    const can = tps.filter(tp => st.get(tp.id).made > 0).length;
    const counts = { all: tps.length, can, cant: tps.length - can };
    if (!counts[AR.tf]) AR.tf = 'all';
    return `<div class="m-acts4 is-two">${quick('plus', 'Новый шаблон', 'desk', { a: 'tpl-new' }, 'Новый шаблон сборки')}${quick('layers', 'Собрать', 'tab-build', {}, 'Перейти в «Сборку»', 'По шаблону')}</div>
      ${tps.length ? `${gap()}${search('arQ', AR.q || '', 'Шаблон или деталь')}${can && counts.cant ? `<div class="m-chips m-cl-f">${TP_F.map(([k, t]) => `<button type="button" class="m-chip${k === AR.tf ? ' is-on' : ''}" data-act="tp-f" data-v="${k}">${esc(t)} <i>${counts[k]}</i></button>`).join('')}</div>` : ''}` : ''}
      <div id="arList">${arList()}</div>`;
  }
  function arList() {
    const q = normQ(AR.q || '');
    if (AR.tab === 'templates') {
      const st = AR.st || new Map();
      const S = tp => st.get(tp.id) || tplStat(tp);
      const list = data.templates.filter(tp => (AR.tf === 'all' || (AR.tf === 'can') === S(tp).made > 0) && (!q || normQ([tp.name, ...tp.parts.map(s => s.name)].join(' ')).includes(q)))
        .sort((a, z) => S(z).made - S(a).made || a.name.localeCompare(z.name, 'ru'));
      const miss = s => s.missing.length ? 'не хватает: ' + s.missing.slice(0, 2).map(m => (m.slot.name || m.slot.cat || 'деталь').split(' ').slice(0, 3).join(' ')).join(', ') + (s.missing.length > 2 ? ` и ещё ${s.missing.length - 2}` : '') : '';
      const tr = tp => { const s = S(tp); return row({ icon: ic('layers'), title: tp.name, sub: [plural(tp.parts.length, ['деталь', 'детали', 'деталей']), tp.price ? money(tp.price) : ''].filter(Boolean).join(', '), meta: s.made ? '' : miss(s),
        end: s.made ? 'можно ' + s.made : null, act: 'desk', args: { a: 'tpl-edit', id: tp.id } }); };
      if (!data.templates.length) return gap() + plate(empty('layers', 'Шаблонов пока нет', 'Шаблон — список деталей готовой конфигурации. По нему видно, сколько таких компьютеров можно собрать из склада.', `<button class="m-btn m-btn--primary" type="button" data-act="desk" data-a="tpl-new">Создать шаблон</button>`));
      return gap() + (list.length ? paged('tp', list, tr) : plate(empty('search', 'Ничего не найдено', 'Измените поиск или фильтр.')));
    }
    const arts = data.articles || [];
    const list = arts.filter(a => arFit(a, AR.f) && (!q || normQ([a.offer, ART_SRC[a.src], a.note, (artTpl(a) || {}).name].join(' ')).includes(q)));
    const ar = a => { const tp = artTpl(a);
      const made = tp ? tplStat(tp).made : 0;
      return row({ icon: mpLogo(a.src) || ic('tag'), title: a.note || a.offer, sub: [ART_SRC[a.src], a.note ? a.offer : ''].filter(Boolean).join(' · '), meta: tp ? '«' + tp.name + '»' + (made ? '' : ', нет деталей') : 'шаблон не выбран',
        end: made ? 'можно ' + made : null, cls: 'is-art', act: 'desk', args: { a: 'art-edit', id: a.id } }); };
    if (!arts.length) return gap() + plate(empty('tag', 'Артикулов пока нет', 'Артикул связывает товар на площадке с шаблоном сборки: когда придёт заказ, будет видно, что собирать.', `<button class="m-btn m-btn--primary" type="button" data-act="desk" data-a="art-new">Добавить артикул</button>`));
    return gap() + (list.length ? paged('ar', list, ar) : plate(empty('search', 'Ничего не найдено', 'Измените поиск или фильтр.')));
  }

  /* =====================================================================================
     НАСТРОЙКИ (07.12.2026): свои экраны телефона — строки, варианты, переключатели и живые образцы.
     Значения меняются теми же правилами, что на компьютере: поля и переключатели с data-setting, data-tax,
     data-shopshare обрабатывает app.js (setSetting и др.), кнопки — действия компьютерной версии через act().
     Синхронизация и площадки берут подробные шаги из компьютерной отрисовки (там много состояний),
     но показываются в виде телефона (.m-raw).
     ===================================================================================== */
  const SET_OLD = { warranty: 'brand', accounting: 'finance', money: 'finance', platforms: 'catalog', categories: 'catalog', mine: 'catalog', app: 'data' };
  const INT_INFO = { ym: ['market', 'Яндекс Маркет', 'Заказы FBS, выплаты, возвраты'], oz: ['ozon', 'Ozon', 'Заказы FBS и rFBS, начисления, возвраты'], wb: ['wb', 'Wildberries', 'Заказы FBS, отчёт реализации, возвраты'], av: ['avito', 'Авито', 'Заказы с Авито Доставкой, деньги, возвраты'], kk: ['atol', 'Онлайн-касса', 'Чеки по 54-ФЗ через АТОЛ Онлайн'] };
  const MACC = [['purchases', 'Закупки склада'], ['sales', 'Деньги за продажи'], ['loans', 'Займы и платежи'], ['main', 'Новые операции']];
  const clip = (t, n) => { t = String(t || ''); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
  const stDot = st => `<i class="m-st m-st--${st}" aria-hidden="true"></i>`;
  const whenShort = v => { const d = String(v || '').slice(0, 10); return d === nowInput().slice(0, 10) ? 'сегодня ' + String(v).slice(11, 16) : fmtDay(v); };
  const sizeText = b => (b > 1048576 ? (b / 1048576).toFixed(1).replace('.', ',') + ' МБ' : Math.max(1, Math.round(b / 1024)) + ' КБ');
  const dbBytes = () => { try { return new Blob([JSON.stringify(DB)]).size; } catch (e) { return 0; } };
  const syncInfo = () => (!cloudReady() ? ['off', 'выключена'] : syncState.lastError ? ['bad', 'ошибка'] : !syncState.lastSyncAt ? ['wait', 'ждёт первой'] : ['ok', whenShort(syncState.lastSyncAt)]);
  const backupInfo = () => { const b = lastBackupAt(); if (!b) return [dataAtRisk() ? 'bad' : 'off', 'не было']; return [daysSince(b) <= BACKUP_DAYS ? 'ok' : dataAtRisk() ? 'bad' : 'wait', whenShort(toLocalInput(new Date(b)))]; };
  const mpStack = () => `<span class="m-mp-stack" aria-hidden="true">${['market', 'ozon', 'wb', 'avito'].map(mpLogo).join('')}</span>`;
  const coMark = cls => { const l = data.settings.logo; return `<span class="m-co-mark${cls ? ' ' + cls : ''}${l ? ' is-logo' : ''}" aria-hidden="true">${l ? `<img src="${esc(l)}" alt="">` : esc(companyName()[0].toUpperCase())}</span>`; };
  // переключатель настройки: сохраняет app.js (data-setting), экран перерисовывается после изменения
  const tgl = (key, title, sub = '', on = !!data.settings[key]) => `<label class="m-toggle"><span class="m-row-main"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span><input type="checkbox" data-setting="${key}" data-type="bool"${on ? ' checked' : ''}><span class="m-switch"></span></label>`;
  // поле настройки; hint — готовая разметка (текст из данных — через esc)
  const sfIn = (key, lbl, { num = false, mode = 'decimal', unit = '', ph = '', max = 60, hint = '', cap = false } = {}) => {
    const v = data.settings[key];
    const inp = `<input class="m-input" id="sf_${key}" data-setting="${key}" data-type="text" type="text"${num ? ` inputmode="${mode}"` : ''} value="${esc(v == null ? '' : v)}" placeholder="${esc(ph)}" maxlength="${max}" autocomplete="off"${cap ? '' : ' autocapitalize="off"'} spellcheck="false" enterkeyhint="done">`;
    return `<label class="m-field m-sf"><span>${esc(lbl)}</span>${unit ? `<span class="m-num-in">${inp}<i>${esc(unit)}</i></span>` : inp}</label>${hint ? `<p class="m-sf-hint">${hint}</p>` : ''}`;
  };
  const sfArea = (key, lbl, { ph = '', max = 600, rows = 4, hint = '' } = {}) => `<label class="m-field m-sf"><span>${esc(lbl)}</span><textarea class="m-input" id="sf_${key}" data-setting="${key}" data-type="text" rows="${rows}" maxlength="${max}" placeholder="${esc(ph)}">${esc(data.settings[key] || '')}</textarea></label>${hint ? `<p class="m-sf-hint">${hint}</p>` : ''}`;
  // вариант из нескольких: строка с кружком справа, выбранный — с галочкой
  const optRow = ({ title, sub = '', on = false, act, args = {}, icon = '' }) => `<button type="button" class="m-row m-opt${icon ? ' has-ic' : ''}${on ? ' is-on' : ''}"${attrs(act, args)} aria-pressed="${on}">${icon ? `<span class="m-row-ic">${icon}</span>` : ''}<span class="m-row-main"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span><span class="m-radio" aria-hidden="true">${ic('check')}</span></button>`;
  const addRow = (title, act, args) => row({ icon: ic('plus'), title, cls: 'is-add', chevron: false, act, args });
  const primaryBtn = (title, a, args = {}, icon = 'plus') => `<div class="m-gap"></div><button type="button" class="m-btn m-btn--primary"${attrs('desk', { a, ...args })}>${ic(icon)} ${esc(title)}</button>`;
  const setHead = (t, sub = '') => head({ back: true, title: t }) + `<div class="m-body m-set">${titleBlock(t, sub)}`;

  /* ---------- главный экран настроек ---------- */
  function settingsScreen() {
    return {
      nav: true, set: true,
      html() {
        const s = data.settings, [ss, st] = syncInfo(), [bs, bt] = backupInfo(), linked = googleReady() || (yaMode() && cloudReady());
        const named = ACCENTS.find(a => a[0] === String(s.accent || '').toLowerCase());
        const theme = { light: 'Светлая', dark: 'Тёмная' }[s.theme] || 'Авто';
        const accs = data.accounts.filter(a => !a.archived).length;
        const n = [marketState, ozonState, wbState, avState, kassaState].filter(x => x && x.connected).length;
        const hs = (icon, t, st2, v, p) => `<button type="button" class="m-sh" data-act="set-page" data-p="${p}">${ic(icon)}<small>${t}</small><b>${stDot(st2)}<span>${esc(v)}</span></b></button>`;
        return head({ back: true, title: 'Настройки' }) + `<div class="m-body m-set">${titleBlock('Настройки', '')}
          <button type="button" class="m-plate m-set-co" data-act="set-page" data-p="brand">${coMark('is-big')}<span class="m-set-co-t"><b>${esc(companyName())}</b><small>${esc(s.companyTag || 'Название, логотип, гарантийный талон')}</small></span>${chev()}</button>
          <div class="m-plate m-set-health">${hs('cloud', 'Синхронизация', ss, st, 'sync')}${hs('download', 'Копия данных', bs, bt, 'data')}${hs('lock', 'PIN-код', s.pinHash ? 'ok' : 'off', s.pinHash ? 'включён' : 'нет', 'security')}</div>
          ${label('Вид и доступ')}${plate(row({ icon: `<span class="m-set-sw" style="--c:${esc(s.accent || '#4969e9')}"></span>`, title: 'Внешний вид', sub: `${theme} тема · ${named ? named[1].toLowerCase() : 'свой цвет'}`, act: 'set-page', args: { p: 'look' } })
            + row({ icon: ic(s.pinHash ? 'lock' : 'shield'), title: 'Безопасность', sub: s.pinHash ? (bioOn() ? 'PIN-код и вход по ' + bioName() : 'Вход по PIN-коду') : 'PIN-код не установлен', act: 'set-page', args: { p: 'security' } }))}
          ${label('Учёт')}${plate(row({ icon: ic('wallet'), title: 'Деньги и налоги', sub: [taxOn() ? (TAX_MODES[s.tax.mode] || TAX_MODES.usn6).name : 'Налоги не считаются', plural(accs, ['счёт', 'счёта', 'счетов'])].join(' · '), act: 'set-page', args: { p: 'finance' } })
            + row({ icon: ic('box'), title: 'Склад и продажи', sub: [plural(data.locations.length, ['точка', 'точки', 'точек']), plural(platforms().length, ['площадка', 'площадки', 'площадок']), plural(cats().length, ['категория', 'категории', 'категорий'])].join(' · '), act: 'set-page', args: { p: 'catalog' } }))}
          ${label('Связь')}${plate(row({ icon: ic('phone'), title: 'Подключить к компьютеру', sub: linked ? 'Подключено — данные общие с компьютером' : 'Общие данные по QR-коду или коду', act: 'connect' })
            + row({ icon: ic('cloud'), title: 'Синхронизация', sub: cloudReady() ? (yaMode() ? 'Яндекс Диск' : 'Google Таблица') + ' · ' + st : 'Данные только на этом устройстве', act: 'set-page', args: { p: 'sync' } })
            + row({ icon: ic('cart'), title: 'Площадки и касса', sub: n ? `Подключено: ${n} из 5` : 'Не подключены', endHtml: mpStack(), act: 'set-page', args: { p: 'integrations' } }))}
          ${label('Приложение')}${plate(row({ icon: ic('database'), title: 'Данные и резервные копии', sub: `Копия: ${bt} · занято ${sizeText(dbBytes())}`, act: 'set-page', args: { p: 'data' } })
            + row({ icon: ic('help'), title: 'Обучение', sub: 'Коротко, где что в приложении', act: 'tour' })
            + (window.OCFeedback && OCFeedback.ready() ? row({ icon: ic('chat'), title: 'Написать разработчику', sub: 'Ошибка, идея или вопрос', act: 'fb' }) : ''))}</div>`;
      }
    };
  }

  /* ---------- Внешний вид: тема образцами экрана, цвет кружками, формат дат вариантами ---------- */
  function lookScreen() {
    return {
      set: true,
      html() {
        const s = data.settings, th = s.theme || 'auto', acc = String(s.accent || '#4969e9').toLowerCase(), named = ACCENTS.find(a => a[0] === acc);
        const mini = `<i class="m-mini-h"></i><i class="m-mini-p is-big"></i><i class="m-mini-p"></i><i class="m-mini-p"></i><i class="m-mini-n"></i>`;
        const shot = k => (k === 'auto' ? `<span class="m-mini is-light">${mini}</span><span class="m-mini is-dark is-half">${mini}</span>` : `<span class="m-mini is-${k}">${mini}</span>`);
        const fmtAs = f => { const o = s.dateFormat; s.dateFormat = f; let r = ''; try { r = fmtFull(nowInput()); } catch (e) {} s.dateFormat = o; return r; };
        const DF_SUB = { dmyt: 'Число и время', dmy: 'В списках без времени', long: 'Месяц словом' };
        return setHead('Внешний вид', 'Меняется сразу на всех экранах') + `
          ${label('Тема')}<div class="m-plate pad"><div class="m-themes">${[['auto', 'Авто'], ['light', 'Светлая'], ['dark', 'Тёмная']].map(([k, t]) => `<button type="button" class="m-theme${th === k ? ' is-on' : ''}" data-act="set-v" data-k="theme" data-v="${k}" aria-pressed="${th === k}"><span class="m-theme-shot">${shot(k)}</span><b>${t}</b></button>`).join('')}</div>
            <p class="m-sf-hint">«Авто» — как в системе телефона: днём светлая, ночью тёмная.</p></div>
          ${label('Цвет оформления')}<div class="m-plate pad"><div class="m-swatches">${ACCENTS.map(([c, nm]) => `<button type="button" class="m-swatch${acc === c ? ' is-on' : ''}" style="--c:${c}" data-act="set-v" data-k="accent" data-v="${c}" aria-label="${esc(nm)}" aria-pressed="${acc === c}">${ic('check')}</button>`).join('')}
            <label class="m-swatch is-custom${named ? '' : ' is-on'}" style="--c:${named ? 'transparent' : esc(acc)}" aria-label="Свой цвет">${ic(named ? 'plus' : 'check')}<input type="color" value="${esc(acc)}" data-setting="accent" data-type="text"></label></div>
            <p class="m-sf-hint"><b>${esc(named ? named[1] : 'Свой цвет')}</b> — цвет фона, кнопок и отметок во всём приложении</p></div>
          ${label('Уведомления')}<div class="m-plate"><div class="m-ban-demo" aria-hidden="true"><span class="m-ban">${mpLogo('market')}<span><b>Новый заказ</b><small>Яндекс Маркет · Игровой ПК</small></span><em>сейчас</em></span></div>
            ${tgl('banners', 'Показывать сразу', 'Короткая подсказка, когда приходит заказ, деньги или что-то требует решения. Все уведомления в любом случае копятся под колокольчиком', s.banners !== false)}</div>
          ${label('Формат дат')}${plate(DATE_FORMATS.map(([k]) => optRow({ title: fmtAs(k), sub: DF_SUB[k] || '', on: (s.dateFormat || 'dmyt') === k, act: 'set-v', args: { k: 'dateFormat', v: k } })).join(''))}</div>`;
      }
    };
  }

  /* ---------- Безопасность: замок с точками PIN, смена и отключение, вход по лицу, автоблокировка ---------- */
  function securityScreen() {
    return {
      set: true,
      html() {
        const s = data.settings, has = !!s.pinHash, bio = has && (bioAvail || bioOn());
        return setHead('Безопасность') + `
          <div class="m-plate m-pin-hero${has ? ' is-on' : ''}"><span class="m-pin-ic">${ic(has ? 'lock' : 'shield')}</span><span class="m-pin-dots" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
            <b>${has ? 'Приложение закрыто PIN-кодом' : 'PIN-код не установлен'}</b><small>${has ? 'При открытии приложение спросит четыре цифры' : 'Приложение открывается сразу, без кода'}</small>
            ${has ? '' : `<button type="button" class="m-btn m-btn--primary" data-act="desk" data-a="pin-open" data-mode="set">Установить PIN-код</button>`}</div>
          ${has ? plate(row({ icon: ic('edit'), title: 'Сменить PIN-код', act: 'desk', args: { a: 'pin-open', mode: 'change' } }) + row({ icon: ic('x'), title: 'Отключить PIN-код', cls: 'is-danger', chevron: false, act: 'desk', args: { a: 'pin-open', mode: 'remove' } })) : ''}
          ${bio ? label('Вход без кода') + plate(`<label class="m-toggle"><span class="m-row-main"><b>Вход по ${esc(bioName())}</b><small>${bioOn() ? 'Включён. PIN-код остаётся запасным входом' : 'Вместо ввода PIN. Лицо и отпечаток остаются в телефоне, приложение их не получает'}</small></span><input type="checkbox" data-act-input="bio"${bioOn() ? ' checked' : ''}><span class="m-switch"></span></label>`)
            : !has && bioAvail ? `<p class="m-note">После установки PIN-кода можно будет входить по ${esc(bioName())}.</p>` : ''}
          ${has ? label('Когда снова спрашивать PIN') + plate(AUTOLOCK.map(([v, t]) => optRow({ title: t, on: +s.autoLock === v, act: 'set-v', args: { k: 'autoLock', v } })).join('')) : ''}
          <p class="m-note">PIN-код защищает от случайного просмотра. Сами данные на устройстве не шифруются.</p></div>`;
      }
    };
  }

  /* ---------- Компания: как видно название и логотип, значок «Домой», гарантийный талон (макет листа) ---------- */
  function brandScreen() {
    return {
      set: true,
      html() {
        const s = data.settings, own = s.warrantyMode === 'own', m = Math.max(0, Math.round(+s.warrantyMonths || 0));
        const logoBtns = `<div class="m-btns${s.logo ? ' two' : ''}"><label class="m-btn m-btn--soft m-file">${ic('camera')} ${s.logo ? 'Заменить' : 'Загрузить логотип'}<input type="file" id="logoFile" accept="image/*"></label>${s.logo ? `<button type="button" class="m-btn m-btn--danger" data-act="desk" data-a="logo-del">Убрать</button>` : ''}</div>`;
        const homeOn = s.homeIcon !== false;
        const home = s.logo ? label('Значок на экране «Домой»') + `<div class="m-plate"><div class="m-home-prev${homeOn ? '' : ' is-off'}" aria-hidden="true"><span class="m-home-app"><img src="${esc(s.logo)}" alt=""></span><small>${esc(clip(homeName(), 12))}</small></div>
            ${tgl('homeIcon', 'Значок из логотипа', 'На экране «Домой» телефона и в списке программ компьютера', homeOn)}
            ${homeOn ? `<div class="m-sf-box">${sfIn('homeName', 'Подпись под значком', { ph: companyName(), max: 30, cap: true, hint: 'На iPhone видно около 12 символов. Пусто — название компании.' })}</div>` : ''}</div>
          <p class="m-note">Уже установленный значок iPhone сам не меняет: удалите приложение с экрана «Домой» и добавьте заново (Safari → «Поделиться» → «На экран Домой»). Перед этим проверьте синхронизацию или скачайте копию — на iPhone вместе со значком удаляются данные.</p>` : '';
        const paper = `<div class="m-talon" aria-hidden="true"><div class="m-talon-top">${coMark()}<span><b>${esc(clip(companyName(), 22))}</b><small>Гарантийный талон</small></span></div>
          <i class="m-talon-l"></i><i class="m-talon-l is-m"></i><div class="m-talon-term"><small>Срок гарантии</small><b>${m ? plural(m, ['месяц', 'месяца', 'месяцев']) : 'без гарантии'}</b></div>
          <i class="m-talon-l"></i><i class="m-talon-l is-s"></i><i class="m-talon-l is-m"></i>${s.warrantyContacts ? `<small class="m-talon-c">${esc(clip(String(s.warrantyContacts).split('\n')[0], 34))}</small>` : '<small class="m-talon-c is-empty">контакты для покупателя</small>'}</div>`;
        const ownFile = typeof talonInfo !== 'undefined' && talonInfo;
        const ownH = own ? plate((ownFile ? row({ icon: ic('file'), title: ownFile.name, sub: `${ownFile.type === 'application/pdf' ? 'PDF' : 'Картинка'} · ${fileSize(ownFile.size)} · загружен ${fmtDay(ownFile.at)}`, act: 'desk', args: { a: 'talon-view' } }) : '')
            + `<div class="m-sf-box">${ownFile ? '' : '<p class="m-sf-hint is-top">Файл ещё не загружен — пока выдаётся базовый талон.</p>'}<div class="m-btns${ownFile ? ' two' : ''}"><label class="m-btn m-btn--soft m-file">${ic('upload')} ${ownFile ? 'Заменить' : 'Загрузить талон'}<input type="file" id="talonFile" accept="application/pdf,image/jpeg,image/png,image/webp"></label>${ownFile ? '<button type="button" class="m-btn m-btn--danger" data-act="desk" data-a="talon-del">Удалить</button>' : ''}</div></div>`
            + tgl('warrantyCard', 'Добавлять карточку сборки', 'Отдельная страница: состав компьютера и срок гарантии'))
          + '<p class="m-note">PDF или картинка до 10 МБ. Файл хранится на этом устройстве — на другом загрузите его ещё раз.</p>' : '';
        return setHead('Компания') + `
          <div class="m-plate"><div class="m-brand">${coMark('is-big')}<span class="m-brand-t"><b>${esc(companyName())}</b><small>${esc(s.companyTag || 'подпись под названием')}</small></span></div>
            <div class="m-sf-box">${sfIn('companyName', 'Название компании', { max: 40, cap: true })}${sfIn('companyTag', 'Подпись под названием', { max: 40, cap: true, ph: 'Например, сборка игровых ПК', hint: 'Можно оставить пустой.' })}
            <div class="m-gap"></div>${logoBtns}<p class="m-sf-hint">Картинка обрежется в квадрат — после выбора её можно сдвинуть и увеличить. Без логотипа показывается первая буква названия.</p></div></div>
          ${home}
          ${label('Гарантийный талон')}<div class="m-plate">${own ? '' : `<div class="m-talon-wrap">${paper}</div>`}
            ${optRow({ title: 'Базовый талон', sub: 'Рисует приложение: логотип, состав, срок, условия и контакты', on: !own, act: 'set-v', args: { k: 'warrantyMode', v: 'basic' } })}
            ${optRow({ title: 'Свой файл', sub: 'Ваш талон в PDF или картинкой', on: own, act: 'set-v', args: { k: 'warrantyMode', v: 'own' } })}</div>
          ${ownH}
          <div class="m-plate"><div class="m-sf-box">${sfIn('warrantyMonths', 'Гарантия по умолчанию', { num: true, mode: 'numeric', unit: 'мес.', max: 2, hint: own ? 'Печатается в карточке сборки.' : 'Для каждой сборки срок можно поменять при печати талона.' })}
            ${own ? '' : sfArea('warrantyContacts', 'Контакты для покупателя', { ph: 'Телефон, Telegram, сайт, магазин на Маркете', max: 300, rows: 3 }) + sfArea('warrantyTerms', 'Условия гарантии', { ph: typeof WARRANTY_TERMS === 'string' ? WARRANTY_TERMS : '', max: 3000, rows: 7, hint: 'Пусто — печатается стандартный текст (он виден серым в поле).' })}</div></div></div>`;
      }
    };
  }

  /* ---------- Деньги и налоги ---------- */
  function financeSetScreen() {
    return {
      set: true,
      html() {
        const s = data.settings, t = s.tax, ops = allOps(), list = data.accounts.slice().sort((a, b) => (a.archived ? 1 : 0) - (b.archived ? 1 : 0));
        const live = list.filter(a => !a.archived), tot = sum(live, a => accBalance(a.id, null, ops));
        const AIC = { cash: 'wallet', card: 'wallet', market: 'cart', bank: 'database' };
        const accRow = a => { const bal = accBalance(a.id, null, ops); return row({ icon: ic(AIC[a.kind] || 'database'), title: a.name, sub: [ACC_KINDS[a.kind] && ACC_KINDS[a.kind] !== a.name ? ACC_KINDS[a.kind] : '', a.archived ? 'в архиве' : ''].filter(Boolean).join(' · '), end: money(bal), bad: bal < 0, dim: a.archived, act: 'desk', args: { a: 'acc-edit', id: a.id } }); };
        const rate = (key, lbl) => `<label class="m-field m-sf"><span>${esc(lbl)}</span><span class="m-num-in"><input class="m-input" data-tax="${key}" type="text" inputmode="decimal" value="${esc(t[key])}" autocomplete="off" enterkeyhint="done"><i>%</i></span></label>`;
        const rates = t.mode === 'usn15' ? rate('usn15', 'Ставка') + rate('usnMin', 'Минимальный налог') : t.mode === 'npd' ? rate('npd', 'Ставка') : t.mode === 'osno' ? rate('vat', 'НДС') + rate('profit', 'Налог на прибыль') : rate('usn6', 'Ставка');
        const cOut = s.opCats.filter(c => c.kind === 'out').length, cIn = s.opCats.filter(c => c.kind === 'in').length, rec = data.recurring.filter(r => !r.off).length;
        const taxOff = s.taxOn === false;
        return setHead('Деньги и налоги') + `
          <div class="m-plate"><div class="m-set-total"><small>Всего на счетах</small><b class="${tot < 0 ? 'is-neg' : ''}" data-fit>${esc(money(tot))}</b></div>${list.map(accRow).join('')}${addRow('Добавить счёт', 'desk', { a: 'acc-edit', id: '' })}</div>
          ${plate(row({ icon: ic('calendar'), title: 'Начало учёта денег', end: s.moneyFrom ? fmtDay(s.moneyFrom) : 'не задано', act: 'set-mfrom' }))}
          <p class="m-note">Начинаете вести деньги в приложении сейчас — укажите сегодняшний день и реальные остатки на счетах.</p>
          ${label('Налоги')}<div class="m-plate">${tgl('taxOn', 'Считать налоги', 'Выключите, если налог не нужен: он пропадёт из прибыли и отчётов. Включите — всё пересчитается', !taxOff)}
            ${taxOff ? '' : Object.entries(TAX_MODES).map(([k, md]) => optRow({ title: md.name, sub: md.hint.charAt(0).toUpperCase() + md.hint.slice(1), on: t.mode === k, act: 'desk', args: { a: 'tax-mode', value: k } })).join('')
              + `<div class="m-sf-box">${rates}${sfIn('defaultTax', 'Налог площадок по умолчанию', { num: true, unit: '%', max: 5, hint: 'Для площадок, у которых свой налог не задан. Считается от полной цены продажи.' })}</div>`}</div>
          ${taxOff ? '' : '<p class="m-note">Налог в отчёте о прибыли — оценка, а не расчёт для декларации.</p>'}
          ${label('Куда записывать автоматически')}${plate(MACC.map(([k, l]) => row({ title: l, end: (accById(defAcc(k)) || {}).name || '—', act: 'set-macc', args: { k } })).join(''))}
          ${label('Статьи и регулярные платежи')}${plate(row({ icon: ic('tag'), title: 'Статьи расходов и доходов', sub: `Расходов ${cOut}, доходов ${cIn}`, act: 'set-sub', args: { v: 'opcats' } })
            + row({ icon: ic('clock'), title: 'Регулярные платежи', sub: rec ? plural(rec, ['платёж', 'платежа', 'платежей']) + ' каждый месяц' : 'Аренда, зарплата, подписки — создаются сами', act: 'set-sub', args: { v: 'rec' } }))}</div>`;
      }
    };
  }
  const OC = { f: 'out', q: '' };
  function ocList() {
    const q = OC.q.trim().toLowerCase(), list = data.settings.opCats.filter(c => c.kind === OC.f && (!q || c.name.toLowerCase().includes(q)));
    if (!list.length) return plate(empty('search', 'Ничего не найдено', 'Измените поиск.'));
    return paged('oc', list, c => row({ title: c.name, sub: ((OP_GROUPS[c.group] || {}).name || '') + (SYSTEM_CATS.has(c.id) ? ' · нужна для автоопераций' : ''), act: 'desk', args: { a: 'cat-op-edit', id: c.id } }));
  }
  function opCatsScreen() {
    return {
      set: true,
      html() {
        const all = data.settings.opCats, n = k => all.filter(c => c.kind === k).length;
        return setHead('Статьи', 'По ним операции раскладываются в отчётах') + `
          ${chips([['out', 'Расходы', n('out')], ['in', 'Доходы', n('in')]], OC.f, 'oc-f')}${gap()}
          ${n(OC.f) > SEARCH_FROM ? search('ocQ', OC.q, 'Найти статью') + gap() : ''}<div id="ocList">${ocList()}</div>
          ${primaryBtn('Добавить статью', 'cat-op-edit', { id: '' })}</div>`;
      }
    };
  }
  function recScreen() {
    return {
      set: true,
      html() {
        const list = data.recurring;
        return setHead('Регулярные платежи', 'Операция создаётся сама каждый месяц в указанный день') + `
          ${list.length ? paged('rec', list, r => row({ icon: ic('clock'), title: r.name, sub: `${r.day}-го числа · ${(catById(r.cat) || {}).name || ''}${r.off ? ' · выключен' : ''}`, end: (r.type === 'in' ? '+' : '−') + money(r.amount), dim: r.off, act: 'desk', args: { a: 'rec-edit', id: r.id } }))
            : plate(empty('clock', 'Регулярных платежей нет', 'Аренда, зарплата, подписки: добавьте один раз — операция будет создаваться сама.'))}
          ${primaryBtn('Добавить платёж', 'rec-edit', { id: '' })}</div>`;
      }
    };
  }

  /* ---------- Склад и продажи ---------- */
  function catalogScreen() {
    return {
      set: true,
      html() {
        const s = data.settings, me = activeLoc(), locs = DB.locations, cl = cats();
        const locRow = l => row({ icon: ic(locIcon(l)), title: l.name, sub: [locKindName(l), l.addr, multiLoc() && l.id === me ? 'это устройство' : ''].filter(Boolean).join(' · '), end: money(locCapital(l.id)), endSub: plural(locUnits(l.id), ['штука', 'штуки', 'штук']), act: 'desk', args: { a: 'loc-open', value: l.id } });
        const platIc = p => mpLogo({ 'яндекс маркет': 'market', ozon: 'ozon', wildberries: 'wb', 'авито': 'avito' }[String(p.name || '').trim().toLowerCase()]) || `<span class="m-letter">${esc(String(p.name || '?')[0].toUpperCase())}</span>`;
        const platRow = (p, i) => row({ icon: platIc(p), title: p.name, sub: `комиссия ${p.fee ? p.fee + '%' : 'не задана'} · налог ${p.tax == null ? s.defaultTax + '%' : p.tax + '%'}`, act: 'plat-tap', args: { i } });
        const myLocSel = multiLoc() ? `<div class="m-sf-box"><label class="m-field m-sf"><span>Это устройство работает на точке</span><select class="m-input" id="myLoc">${locs.map(l => `<option value="${esc(l.id)}"${l.id === myLoc || (!findLoc(myLoc) && l.id === mainStore().id) ? ' selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label><p class="m-sf-hint">Запоминается только на этом устройстве: с этой точки списываются детали, на неё встаёт новый товар.</p></div>` : '';
        const share = multiShop() ? label('Что у магазинов общее') + plate(SHOP_SHARE.map(([k, t, h]) => `<label class="m-toggle"><span class="m-row-main"><b>${esc(t)}</b><small>${esc(h)}</small></span><input type="checkbox" data-shopshare="${k}"${DB.settings.shopShare[k] ? ' checked' : ''}><span class="m-switch"></span></label>`).join('')) : '';
        const mine = s.myParts.length, favs = s.favs.length;
        return setHead('Склад и продажи') + `
          ${label('Магазины и склады')}<div class="m-plate">${locs.map(locRow).join('')}${addRow('Добавить склад или магазин', 'desk', { a: 'loc-open', value: '' })}${myLocSel}</div>
          <p class="m-note">${multiLoc() ? 'Магазин — торговая точка со своими продажами, сборками и сотрудниками. Склад — только хранение, он общий для всех магазинов.' : 'Сейчас точка одна. Добавьте склад — появятся остатки по складам и перемещения. Добавьте магазин — у него будут свои продажи и сотрудники.'}</p>
          ${share}
          ${label('Площадки продаж')}<div class="m-plate">${platforms().map(platRow).join('')}${addRow('Добавить площадку', 'desk', { a: 'plat-add' })}</div>
          <p class="m-note">Комиссия нужна, чтобы прибыль считалась сразу после продажи. Точная сумма подставится, когда площадка начислит деньги.</p>
          ${label('Комплектующие')}${plate(row({ icon: ic('layers'), title: 'Категории', sub: cl.slice(0, 3).map(c => c.name).join(', ') + (cl.length > 3 ? ` и ещё ${cl.length - 3}` : ''), count: cl.length, act: 'set-sub', args: { v: 'cats' } })
            + row({ icon: ic('star'), title: 'Мои модели и избранное', sub: mine || favs ? `Своих моделей: ${mine}, избранного: ${favs}` : 'Показываются первыми при выборе детали', act: 'set-sub', args: { v: 'mine' } }))}
          ${label('Склад и сборки')}<div class="m-plate"><div class="m-sf-box">${sfIn('lowStock', 'Порог «мало на складе»', { num: true, mode: 'numeric', unit: 'шт.', max: 4, hint: 'Для категории можно задать свой порог — в «Категориях».' })}
            ${sfIn('buildNameTemplate', 'Название новой сборки', { max: 60, cap: true, hint: `{n} — номер сборки, {date} — сегодняшняя дата. Сейчас получится: <b>${esc(defaultBuildName())}</b>` })}</div>
            ${tgl('buildWarnings', 'Проверять состав сборки', 'Предупредит, если нет процессора, платы, блока питания или корпуса')}</div>
          ${label('Работа магазина')}<div class="m-plate">${tgl('buyinOn', 'Скупка и trade-in б/у', 'Приём старых компьютеров и деталей с оценкой. Выключите, если не скупаете, — уже принятое сохранится', s.buyinOn !== false)}
            ${tgl('checklistOn', 'Чек-лист перед отгрузкой', 'Перед отгрузкой нужно отметить все пункты')}
            ${s.checklistOn ? `<div class="m-sf-box">${sfArea('checkItems', 'Пункты — каждый с новой строки', { max: 600, rows: 4 })}</div>${tgl('checkPhoto', 'Фото готового ПК обязательно', 'Фото хранятся в вашей Google Таблице, последние 300')}` : ''}</div></div>`;
      }
    };
  }
  const CT = { q: '' };
  function catsList() {
    const q = CT.q.trim().toLowerCase(), list = cats().map((c, i) => [c, i]).filter(([c]) => !q || c.name.toLowerCase().includes(q));
    if (!list.length) return plate(empty('search', 'Ничего не найдено', 'Измените поиск.'));
    return paged('ct', list, ([c, i]) => row({ icon: ic(iconName(c.icon)), title: c.name, sub: `${c.single ? 'одна на сборку' : 'несколько на сборку'} · порог ${c.low == null ? data.settings.lowStock : c.low} шт.`, act: 'cat-tap', args: { i } }));
  }
  function catsScreen() {
    return {
      set: true,
      html() {
        return setHead('Категории', 'Порядок здесь — порядок в сборке и фильтрах') + `
          ${cats().length > SEARCH_FROM ? search('ctQ', CT.q, 'Найти категорию') + gap() : ''}<div id="ctList">${catsList()}</div>
          <p class="m-note">Нажмите на категорию, чтобы изменить, переставить или удалить её. «${esc(FALLBACK_CAT)}» удалить нельзя — в неё переносятся позиции удалённых категорий.</p>
          ${primaryBtn('Добавить категорию', 'cat-add')}</div>`;
      }
    };
  }
  function mineScreen() {
    return {
      set: true,
      html() {
        const s = data.settings, TN = { cpu: 'Процессоры', mb: 'Материнские платы', gpu: 'Видеокарты', ram: 'Оперативная память', drive: 'Накопители', psu: 'Блоки питания', case: 'Корпуса' };
        const gen = [...new Set(s.myParts.filter(p => p.type === 'other').map(p => p.cat))];
        const groups = [...gen.map(c => [c, myGenOf(c).map(p => [p, p.note || ''])]), ...Object.keys(TN).filter(t => myPartsOf(t).length).map(t => [TN[t], myPartsOf(t).map(p => [p, specText(p.spec)])])];
        const x = `<span class="m-row-x" aria-hidden="true">${ic('trash')}</span>`;
        return setHead('Мои модели', 'Показываются первыми при выборе детали') + `
          ${groups.length ? groups.map(([t, l]) => label(t) + plate(l.map(([p, sub]) => row({ title: p.name, sub, endHtml: x, chevron: false, act: 'my-tap', args: { id: p.id } })).join(''))).join('')
            : plate(empty('star', 'Своих моделей пока нет', 'Добавляются при выборе детали: «Добавить свою модель» или звёздочка у выбранной модели.'))}
          ${label('Избранные бренды и серии')}${plate(Object.keys(TN).map(t => { const l = s.favs.filter(f => f.kind === t); return row({ title: TN[t], sub: l.length ? l.map(f => '★ ' + f.label).join(', ') : 'Ничего не выбрано', act: 'desk', args: { a: 'fav-open', kind: t } }); }).join(''))}</div>`;
      }
    };
  }

  /* ---------- компьютерная отрисовка раздела → узлы в экран телефона (.m-raw).
     Подсказки «?» компьютера (.st-q) становятся обычным текстом под заголовком */
  function deskMove(scr, page, pick, before) {
    const host = scr.el.querySelector('.m-raw');
    if (!host) return;
    const ae = document.activeElement;
    if (ae && host.contains(ae) && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return; // не сбиваем ввод
    const y = scr.el.scrollTop;
    route = 'settings'; ui.setPage = page; ui.setPageNext = '';
    if (before) before();
    try { deskRender(); } catch (e) { console.error(e); }
    host.innerHTML = '';
    pick($m('app')).forEach(n => host.appendChild(n));
    host.querySelectorAll('.st-q').forEach(q => { const t = document.createElement('small'); t.className = 'm-q'; t.textContent = q.dataset.tip || q.getAttribute('aria-label') || ''; q.replaceWith(t); });
    host.querySelectorAll('[data-action="set-page"]').forEach(b => { b.dataset.act = 'set-page'; b.dataset.p = b.dataset.value; b.removeAttribute('data-action'); });
    host.hidden = !host.children.length;
    scr.el.scrollTop = y;
  }
  // состояния площадок и кассы — те же, что на плитках компьютера
  function intStates(draw) {
    if (draw) { route = 'settings'; ui.setPage = 'integrations'; try { deskRender(); } catch (e) { console.error(e); } }
    const out = {};
    $m('app').querySelectorAll('.sv-int').forEach(b => { const p = b.querySelector('.sy-pill'); out[b.dataset.value] = p ? [p.classList.contains('ok') ? 'ok' : p.classList.contains('err') ? 'bad' : p.classList.contains('wait') ? 'wait' : 'off', p.textContent.trim()] : ['off', '']; });
    return out;
  }

  /* ---------- Синхронизация: схема «устройство — облако — площадки», состояние, устройства ---------- */
  const devRow = d => row({ icon: ic(/iphone|ipad|android|телефон|смартфон|планшет/i.test(d.name) ? 'phone' : 'monitor'), title: d.name,
    sub: [d.id === DEVICE_ID ? 'это устройство' : '', staffName(d.staff) || 'сотрудник не выбран', multiLoc() ? locName(findLoc(d.loc) ? d.loc : data.locations[0].id) : '', d.seen ? 'заходили ' + fmtDay(d.seen) : ''].filter(Boolean).join(' · '), act: 'desk', args: { a: 'dev-open', value: d.id } });
  function syncScreen() {
    return {
      set: true,
      html() {
        const ready = googleReady(), ya = yaMode(), on = cloudReady(), err = !!syncState.lastError;
        const mpOn = [marketState, ozonState, wbState, avState].filter(x => x && x.connected).length;
        const node = (icon, t, sub, st) => `<div class="m-map-n is-${st}"><span>${ic(icon)}</span><b>${t}</b><small>${esc(sub)}</small></div>`;
        const link = ok => `<i class="m-map-l${ok ? ' is-on' : ''}" aria-hidden="true"></i>`;
        let hasBefore = false; try { hasBefore = !!localStorage.getItem(BEFORE_CLOUD_KEY); } catch (e) {}
        const scriptOld = (syncState.scriptV || 1) < SHEETS_SCRIPT_VERSION;
        const badKey = on && !ya && /ключ (не подош|не совпад|смен)/i.test(syncState.lastError || '');
        const devs = data.devices.slice().sort((a, b) => (b.id === DEVICE_ID) - (a.id === DEVICE_ID) || String(b.seen).localeCompare(String(a.seen)));
        return setHead('Синхронизация', on ? 'Данные общие для всех ваших устройств' : 'Сейчас данные только на этом устройстве') + `
          <div class="m-plate m-map">${node(instPlatform() === 'desktop' ? 'monitor' : 'phone', 'Это устройство', syncState.dirty ? 'есть неотправленное' : 'данные на месте', 'ok')}${link(on && !err)}
            ${node(ya ? 'cloud' : 'database', ya ? 'Яндекс Диск' : 'Google Таблица', on ? (err ? 'ошибка' : syncState.lastSyncAt ? 'подключено' : 'ждёт первой') : 'не подключено', on ? (err ? 'bad' : 'ok') : 'off')}${link(on && mpOn > 0)}
            ${node('cart', 'Площадки', mpOn ? 'подключено ' + mpOn : 'не подключены', mpOn ? 'ok' : 'off')}</div>
          ${plate(row({ title: 'Последняя синхронизация', end: syncState.lastSyncAt ? fmtFull(syncState.lastSyncAt) : '—' })
            + (ya ? row({ title: 'Аккаунт Яндекса', end: yaReady() ? data.settings.yaLogin || 'вход выполнен' : '—' }) : ready ? row({ title: 'Код скрипта в таблице', end: scriptOld ? 'нужно обновить' : 'актуальный', bad: scriptOld }) : '')
            + tgl('autoSync', 'Отправлять автоматически', 'Через пару секунд после изменения, а новые данные — при открытии приложения'))}
          <p class="m-note">${esc(syncStatusText())}</p>
          ${on || hasBefore ? `<div class="m-gap"></div><div class="m-btns">${badKey ? `<button type="button" class="m-btn m-btn--primary" data-act="connect">${ic('phone')} Подключить заново</button>` : ''}${on ? `<button type="button" class="m-btn ${badKey ? 'm-btn--ghost' : 'm-btn--primary'}" data-act="desk" data-a="sync-now">${ic('refresh')} Синхронизировать сейчас</button>` : ''}${hasBefore ? '<button type="button" class="m-btn m-btn--ghost" data-act="desk" data-a="cloud-undo">Вернуть данные, заменённые при синхронизации</button>' : ''}</div>` : ''}
          ${label('Подключение')}${plate(row({ icon: ic('phone'), title: 'Подключить к компьютеру', sub: ready ? 'Уже подключено к таблице' : 'Проще всего: QR-код на компьютере', act: 'connect' })
            + row({ icon: ic(ya ? 'cloud' : 'database'), title: 'Где хранить данные', sub: (ya ? 'Яндекс Диск' : 'Google Таблица') + ' · как подключить', act: 'sync-setup' }))}
          ${label('Устройства')}${plate(devs.map(devRow).join(''))}
          ${on ? '' : '<p class="m-note">Пока синхронизация не подключена, список устройств есть только здесь.</p>'}</div>`;
      }
    };
  }
  // выбор хранилища: две карточки с тем, что умеет каждый вариант
  function plansHtml() {
    const ya = yaMode();
    const card = (v, icon, name, sub, rows) => { const on = (v === 'yandex') === ya; return `<button type="button" class="m-plan${on ? ' is-on' : ''}" data-act="desk" data-a="cloud-mode" data-value="${v}" aria-pressed="${on}">
      <span class="m-plan-h">${ic(icon)}<span><b>${name}</b><small>${sub}</small></span><span class="m-radio" aria-hidden="true">${ic('check')}</span></span>
      ${rows.map(([ok, t]) => `<span class="m-plan-r${ok ? '' : ' is-no'}">${ic(ok ? 'check' : 'x')}<span>${t}</span></span>`).join('')}</button>`; };
    return card('google', 'database', 'Google Таблица', 'Все возможности приложения', [[1, 'Маркет, Ozon, Wildberries, Авито и касса'], [1, 'Заказы проверяются, даже когда приложение закрыто'], [1, 'Приложение сотрудника для iPad'], [0, 'Данные хранятся у Google, за рубежом'], [0, 'Настройка — около 10 минут на компьютере']])
      + card('yandex', 'cloud', 'Яндекс Диск', 'Данные в России, подключение за минуту', [[1, 'Вход через Яндекс'], [1, 'Данные на вашем Диске'], [1, 'Ozon и Wildberries'], [0, 'Заказы проверяются, только пока приложение открыто'], [0, 'Нет Маркета, Авито, кассы и приложения сотрудника']]);
  }
  function syncSetupScreen() {
    return {
      set: true, static: true,
      html: () => setHead('Где хранить данные') + `<div class="m-plans"></div><div class="m-desk m-raw"></div></div>`,
      after: scr => { scr.refresh(scr); },
      refresh: scr => {
        const p = scr.el.querySelector('.m-plans');
        if (p) p.innerHTML = YA_CLIENT_ID ? plansHtml() : '';
        deskMove(scr, 'sync', app => { const c = app.querySelector('.sv-raw .sy-card'); return c ? [c] : []; });
      }
    };
  }

  /* ---------- Площадки и касса: плитки с состоянием, внутри — шаги подключения ---------- */
  function intsScreen() {
    return {
      set: true,
      html() {
        const st = intStates(true), n = Object.values(st).filter(x => x[0] === 'ok').length;
        return setHead('Площадки и касса', n ? `Подключено: ${n} из 5` : 'Заказы, выплаты и чеки — без ручного ввода') + `
          <div class="m-ints">${Object.entries(INT_INFO).map(([k, [src, name]]) => { const s = st[k] || ['off', 'Не подключено']; return `<button type="button" class="m-int-tile" data-act="int-open" data-v="${k}"><span class="m-int-logo">${mpLogo(src)}</span><b>${esc(name)}</b><small>${stDot(s[0])}${esc(s[1])}</small></button>`; }).join('')}</div>
          <p class="m-note">${yaMode() ? 'Данные на Яндекс Диске: Ozon и Wildberries подключаются прямо здесь. Маркет, Авито и касса работают только через Google Таблицу.' : 'Площадки и касса подключаются через Google Таблицу: токены, ключи и пароли хранятся только в ней, приложение их не видит.'} Приложение только читает заказы, выплаты и возвраты — в кабинетах площадок ничего не меняет.</p></div>`;
      }
    };
  }
  function intScreen(id) {
    const [src, name, desc] = INT_INFO[id] || INT_INFO.ym;
    return {
      set: true, static: true,
      html: () => head({ back: true, title: name }) + `<div class="m-body m-set"><div class="m-plate m-int-hero"></div><div class="m-desk m-raw m-int"></div></div>`,
      after: scr => { scr.refresh(scr); },
      refresh: scr => {
        deskMove(scr, 'integrations', app => { const cb = app.querySelector('.sv-grid .sv-card .sv-cb'); if (!cb) return []; const kids = [...cb.children]; const last = kids[kids.length - 1]; if (last && last.classList.contains('notice')) kids.pop(); return kids; }, () => { ui.intSel = id; });
        const s = intStates(false)[id] || ['off', 'Не подключено'];
        const h = scr.el.querySelector('.m-int-hero');
        if (h) h.innerHTML = `<span class="m-int-logo">${mpLogo(src)}</span><b>${esc(name)}</b><small>${esc(desc)}</small><span class="m-pill">${stDot(s[0])}${esc(s[1])}</span>`;
      }
    };
  }

  /* ---------- Данные: место на устройстве, защита, установка, копии, обслуживание ---------- */
  function dataSetScreen() {
    return {
      set: true,
      html() {
        const bytes = dbBytes(), used = Math.min(100, bytes / (5 * 1048576) * 100), cloud = cloudReady(), [ss, st] = syncInfo(), [bs, bt] = backupInfo();
        const ps = storagePersist === 'granted' ? ['ok', 'включена'] : storagePersist === 'na' ? ['off', 'не поддерживается'] : storagePersist === 'denied' ? ['wait', 'пока не разрешена'] : ['off', 'проверяю…'];
        const sRow = (icon, t, s2, v) => row({ icon: ic(icon), title: t, endHtml: `<span class="m-st-end">${stDot(s2)}<span>${esc(v)}</span></span>` });
        const dRow = (icon, t, sub, a, cls = '') => row({ icon: ic(icon), title: t, sub, cls, chevron: false, act: 'desk', args: { a } });
        return setHead('Данные и копии') + `
          <div class="m-plate m-meter"><small>Занято на этом устройстве</small><b>${sizeText(bytes)}</b><span class="m-meter-bar"><i style="width:${Math.max(1.5, used).toFixed(1)}%"></i></span><small>из ~5 МБ · ${cloud ? 'копия данных лежит в облаке' : 'данные хранятся только здесь'}</small></div>
          ${label('Защита данных')}${plate(sRow('cloud', 'Синхронизация', ss, st) + sRow('download', 'Резервная копия', bs, bt) + sRow('lock', 'Защита от очистки браузером', ps[0], ps[1]))}
          <p class="m-note">${dataAtRisk() ? '<b>Данные под угрозой.</b> ' : ''}Надёжнее всего — синхронизация. Без неё скачивайте резервную копию хотя бы раз в неделю.${isIOS() && !isStandalone() ? ' На iPhone установите приложение на экран «Домой» — тогда Safari не удалит данные.' : ''}</p>
          ${label('Установка')}${plate(isStandalone() ? row({ icon: ic('check'), title: 'Приложение установлено', sub: 'Открывается со своего значка, на весь экран' })
            : row({ icon: ic('phone'), title: 'Установить на экран «Домой»', sub: 'Свой значок, работа без интернета, данные не сотрутся', act: 'set-sub', args: { v: 'install' } }))}
          ${label('Копии и экспорт')}${plate(dRow('download', 'Скачать резервную копию', 'Файл со всеми данными', 'backup-download') + dRow('copy', 'Скопировать данные', 'Если файл не скачивается', 'backup-copy')
            + dRow('upload', 'Восстановить из копии', 'Из файла или текста', 'import-open') + dRow('file', 'Продажи в CSV', 'Для Excel', 'csv-sales') + dRow('file', 'Склад в CSV', 'Для Excel', 'csv-stock'))}
          ${label('Обслуживание')}${plate(dRow('refresh', 'Обновить приложение', 'Если что-то работает не так — сбросит кэш', 'app-refresh') + dRow('sliders', 'Сбросить оформление и параметры', 'Данные учёта останутся', 'reset-settings')
            + dRow('trash', 'Очистить все данные', 'Только на этом устройстве', 'reset-data', 'is-danger'))}</div>`;
      }
    };
  }
  function installScreen() {
    let p = instPlatform();
    return {
      set: true,
      setP(v) { if (INSTALL_STEPS[v]) p = v; },
      html() {
        return setHead('Установка', 'Полминуты — и приложение на экране «Домой»') + `
          ${tabs([['ios', 'iPhone и iPad'], ['android', 'Android'], ['desktop', 'Компьютер']], p, 'inst-tab')}${gap()}
          <div class="m-plate pad"><ol class="m-steps">${INSTALL_STEPS[p].map(([t, d]) => `<li><b>${esc(t)}</b><small>${esc(d)}</small></li>`).join('')}</ol></div>
          ${installPrompt && p !== 'ios' ? primaryBtn('Установить сейчас', 'install', {}, 'download') : ''}
          ${p === 'ios' ? '<p class="m-note">На iPhone установка особенно важна: без неё Safari может удалить данные, если долго не открывать приложение.</p>' : ''}</div>`;
      }
    };
  }
  /* ---------- подключение к компьютеру ----------
     Компьютер показывает QR-код (Настройки → Синхронизация → «Телефон и планшет»). Камера открывает ссылку
     …/mobile.html#pair=oc2,КОД,АДРЕС (одноразовый код на 10 минут) или старую …#pair=oc1,КЛЮЧ,АДРЕС.
     Ни ссылка, ни вставленный код сами НИЧЕГО не подключают: сначала экран «Подключить телефон к таблице?» (pairScreen).
     Иначе чужая ссылка тихо увела бы учёт в чужую таблицу. До нажатия «Подключить» настройки не меняются и на
     новый адрес не уходит ни одного запроса. Единственное место, где адрес таблицы меняется по коду, — pairApply. */
  const PAIR_RE = /(oc1|oc2),([^,\s&#]+),([^,\s&#]+)/;
  function parsePair(s) {
    const m = PAIR_RE.exec(String(s || '').replace(/%2C/gi, ',')); // некоторые приложения кодируют запятые в ссылке
    if (!m) return null;
    const [raw, tag, val, rest] = m;
    let url = '';
    try {
      url = /^https%3A/i.test(rest) ? decodeURIComponent(rest) : /^[\w-]+$/.test(rest) ? `https://script.google.com/macros/s/${rest}/exec` : '';
      if (!GAS_URL.test(url) || new URL(url).hostname !== 'script.google.com') return null;
    } catch (e) { return null; }
    if (tag === 'oc2') {
      const code = val.toUpperCase().replace(/[^A-Z0-9]/g, '');
      return /^[A-HJ-NP-Z2-9]{16}$/.test(code) ? { url, code, key: '', raw } : null;
    }
    return /^[A-Za-z0-9_-]{8,64}$/.test(val) ? { url, code: '', key: val, raw } : null;
  }
  const ownData = () => hasLocalData() && !onb.demo; // пример магазина — не данные
  const sameSheet = p => googleReady() && !onb.demo && apiUrl() === p.url;
  let pendingPair = null; // ссылку открыли при закрытом PIN — спросим после разблокировки
  /* единый вход: и по ссылке, и по вставленному коду */
  function openPair(p, link = false) {
    if (!p) { mToast(link ? 'Ссылка не подошла. Создайте на компьютере новый код' : 'Код не подошёл. Создайте на компьютере новый и вставьте его целиком'); return; }
    if (p.key && sameSheet(p) && data.settings.apiKey === p.key) { mToast('Телефон уже подключён к этой таблице'); pullCloud(true); return; }
    push(pairScreen(p, link));
  }
  function openPairLink(hash) {
    if (lockState.locked) { pendingPair = hash; return; }
    openPair(parsePair(hash), true);
  }
  function pairScreen(p, link) {
    const st = { p, how: '', busy: false, err: '', key: p.key, gone: false };
    return {
      nav: false, pair: st,
      onPop() { st.gone = true; },
      html() {
        const same = sameSheet(p), own = ownData(), linked = !same && cloudReady() && !onb.demo;
        let before = ''; try { before = (JSON.parse(localStorage.getItem(BEFORE_CLOUD_KEY) || 'null') || {}).at || ''; } catch (e) {}
        const facts = row({ icon: ic('alert'), title: 'Подключайте, только если сами открыли этот код на своём компьютере', sub: 'Владелец таблицы увидит ваши данные и сможет их менять. Если код прислал кто-то другой, нажмите «Не подключать».' })
          + (linked ? row({ icon: ic('cloud'), title: yaMode() ? 'Яндекс Диск сменится на таблицу' : 'Таблица сменится', sub: `Сейчас телефон подключён к ${yaMode() ? 'Яндекс Диску' : 'другой Google Таблице'}. Там всё останется, но новые изменения с телефона туда больше не попадут.${syncState.dirty && own ? ' Последние изменения ещё не отправлены.' : ''}` }) : '')
          + (same ? row({ icon: ic('check'), title: 'Это ваша нынешняя таблица', sub: 'Обновится только ключ доступа, данные останутся на месте.' }) : '')
          + (onb.demo ? row({ icon: ic('box'), title: 'Пример магазина удалится', sub: 'Вместе со всем, что вы в нём меняли.' }) : '');
        const choice = !same && own ? label('Что сделать с данными на телефоне?') + `<div class="m-plate" role="group" aria-label="Что сделать с данными на телефоне">`
          + optRow({ title: 'Взять данные из таблицы', sub: `Данные телефона сохранятся копией. Вернуть их можно в «Настройки» → «Синхронизация».${before ? ` Прежняя копия от ${fmtDay(before)} заменится.` : ''}`, on: st.how === 'load', act: 'pair-how', args: { v: 'load' } })
          + optRow({ title: 'Отправить данные телефона в таблицу', sub: 'Если в таблице уже есть учёт, приложение спросит, какой оставить.', on: st.how === 'send', act: 'pair-how', args: { v: 'send' } }) + '</div>' : '';
        const toHome = link && isIOS() && !standalone();
        return head({ back: true, title: 'Подключение' }) + `<div class="m-step m-pair"><div class="m-step-main">
          <div class="m-board"><div class="m-board-q">${same ? 'Обновить подключение к таблице?' : 'Подключить телефон к таблице?'}</div></div>
          ${plate(facts)}${choice}
          ${toHome ? `<p class="m-note">Пользуетесь приложением со значка на экране «Домой»? Скопируйте код, откройте приложение со значка и вставьте его: «Настройки» → «Синхронизация» → «Подключить к компьютеру».</p>` : ''}
          </div><div class="m-step-foot">
          ${st.err ? `<p class="m-pair-err" role="alert">${esc(st.err)}</p>` : ''}
          <button class="m-btn m-btn--primary${st.busy ? ' is-loading' : ''}" type="button" data-act="pair-yes"${st.busy ? ' aria-busy="true"' : ''}>Подключить</button>
          ${toHome ? `<button class="m-btn m-btn--ghost" type="button" data-act="pair-copy">${ic('copy')} Скопировать код для значка</button>` : ''}
          <button class="m-btn m-btn--ghost" type="button" data-act="pair-no">Не подключать</button></div></div>`;
      }
    };
  }
  const pairFail = text => Object.assign(new Error(text), { pair: true });
  /* запрос на новый адрес. Не callCloud: он ходит на адрес из настроек, а их до успеха менять нельзя */
  async function pairPost(url, body, lost) {
    const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 30000);
    try {
      const res = await fetch(url, { method: 'POST', body: JSON.stringify(body), signal: ctrl.signal, redirect: 'follow', cache: 'no-store' });
      const j = res.ok ? await res.json() : null;
      if (!j || typeof j !== 'object') throw new Error('');
      return j;
    } catch (e) { throw pairFail(lost); } finally { clearTimeout(timer); }
  }
  /* одноразовый код → ключ таблицы */
  async function pairTake(p) {
    const r = await pairPost(p.url, { action: 'pair-take', code: p.code }, 'Таблица не ответила, а код мог уже сработать. Проверьте интернет и создайте на компьютере новый код.');
    if (r.ok === true && /^[A-Za-z0-9_-]{16,64}$/.test(String(r.key || ''))) return String(r.key);
    if (r.pair) throw pairFail(clip(r.error, 260) || ({ wrong: 'Код не подошёл. Создайте на компьютере новый.', used: 'Этот код уже использован. Если подключали не вы, смените ключ на компьютере.', expired: 'Код устарел: он действует 10 минут. Создайте на компьютере новый.', busy: 'Таблица занята. Попробуйте ещё раз через минуту.' }[r.pair] || 'Код больше не действует. Создайте на компьютере новый.'));
    if (r.error === 'key') throw pairFail('Обновите скрипт таблицы на компьютере: «Настройки» → «Синхронизация». Потом создайте новый код.');
    throw pairFail('Таблица не приняла код. Создайте на компьютере новый.');
  }
  /* нажали «Подключить» */
  async function pairConnect(st) {
    if (st.busy || st.gone || lockState.locked) return;
    const paint = () => { const s = stack.find(x => x.pair === st); if (s) redraw(s); };
    const p = st.p, noChoice = () => !sameSheet(p) && ownData() && !st.how;
    st.err = '';
    if (updLock) { st.err = 'Сначала обновите приложение на телефоне.'; paint(); return; }
    if (noChoice()) { st.err = 'Выберите, что сделать с данными на телефоне.'; paint(); return; }
    st.busy = true; paint();
    try {
      if (!st.key) st.key = await pairTake(p); // код срабатывает один раз: полученный ключ помним, чтобы «Подключить» можно было нажать снова
      if (st.gone) return;
      const r = await pairPost(p.url, { key: st.key, action: 'pull', rev: -1, appBuild: APP_BUILD }, 'Таблица не ответила. Проверьте интернет и попробуйте ещё раз.');
      if (!r.ok) throw pairFail(r.error === 'key' ? 'Ключ не подошёл: возможно, его сменили. Создайте на компьютере новый код.' : r.error === 'busy' ? 'Таблица занята другим устройством. Попробуйте через минуту.' : 'Таблица ответила ошибкой. Попробуйте ещё раз.');
      if (r.update || Math.max(num(r.needBuild), num(r.data && r.data.needBuild)) > APP_BUILD) throw pairFail('Данные в таблице от более новой версии. Сначала обновите приложение на телефоне.');
      // прежняя синхронизация ещё идёт: дождёмся, иначе её ответ лёг бы поверх новой таблицы
      for (let i = 0; syncing && i < 160; i++) await new Promise(ok => setTimeout(ok, 250));
      if (st.gone) return;
      if (syncing) throw pairFail('Идёт синхронизация с прежней таблицей. Попробуйте через минуту.');
      if (noChoice()) throw pairFail('Выберите, что сделать с данными на телефоне.');
      const full = !!(r.rev && r.data);
      const badData = () => pairFail('Данные в таблице не удалось прочитать. Телефон не подключён, всё осталось как было.');
      // сначала разбираем пришедшее, и только потом что-то меняем: не объект (строка, число, список) — это не учёт
      if ((r.data != null && (typeof r.data !== 'object' || Array.isArray(r.data))) || (num(r.rev) > 0 && !r.data)) throw badData();
      if (full) { try { migrate(JSON.parse(JSON.stringify(r.data))); } catch (e) { throw badData(); } finally { syncLocs(); } } // syncLocs: migrate запоминает точки чужого учёта, возвращаем свои
      const copy = st.how === 'load' && !sameSheet(p) && ownData();
      if (copy && !full) throw pairFail('В этой таблице пока нет данных, загружать нечего. Телефон не подключён, его данные на месте.');
      const send = st.how === 'send' && ownData(), same = sameSheet(p);
      const undo = pairSnapshot();
      try { pairApply(st, r, { full, copy, send, same }); }
      catch (e) {
        undo();
        const err = e && e.pair ? e : badData();
        if (!stack.some(s => s.pair === st)) { setTab(0, false, true); mToast(err.message); }
        throw err;
      }
      mToast(send ? 'Подключено. Отправляю данные телефона в таблицу…' : 'Подключено');
      if (!same && (send || !full)) cloudChanged(); else pullCloud(true);
    } catch (e) {
      st.err = e && e.pair ? e.message : 'Не получилось подключиться. Попробуйте ещё раз.';
    } finally { st.busy = false; if (st.err) paint(); }
  }
  /* снимок всего, что меняет подключение. Возвращает функцию отката: либо подключились целиком, либо всё как было —
     иначе после сбоя в настройках остался бы чужой адрес, и следующее сохранение отправило бы учёт туда */
  function pairSnapshot() {
    const ls = [STORAGE_KEY, STORAGE_KEY + '_onb', STORAGE_KEY + '_tour', SYNC_KEY, BEFORE_CLOUD_KEY, NOTIF_KEY].map(k => [k, localStorage.getItem(k)]);
    const db = DB, settings = { ...DB.settings }, onb0 = onb, tour0 = { ...tourState }, sync0 = { ...syncState }, notif0 = JSON.stringify(notifState), sel0 = builderSel, name0 = builderName;
    return () => {
      clearTimeout(syncTimer);
      DB = db;
      Object.keys(db.settings).forEach(k => { if (!(k in settings)) delete db.settings[k]; });
      Object.assign(db.settings, settings);
      onb = onb0; tourState = tour0; syncState = sync0; notifState = JSON.parse(notif0); builderSel = sel0; builderName = name0;
      scopeTick++; syncLocs();
      const back2 = ls.filter(([k, v]) => localStorage.getItem(k) !== v);
      back2.forEach(([k]) => localStorage.removeItem(k)); // сначала освобождаем место, потом пишем прежнее
      back2.forEach(([k, v]) => { if (v != null) localStorage.setItem(k, v); });
      mApply();
      try { window.render(); } catch (e) {}
      if (syncState.dirty) scheduleSync(); // прежняя таблица ждёт своих изменений
    };
  }
  /* всё, что меняется при подключении; на новый адрес отсюда ничего не уходит */
  function pairApply(st, r, { full, copy, send, same }) {
    const p = st.p;
    clearTimeout(syncTimer);
    if (copy) {
      try { localStorage.setItem(BEFORE_CLOUD_KEY, JSON.stringify({ at: nowInput(), data: exportData(false) })); }
      catch (e) { throw pairFail('На телефоне не хватило места для копии данных. Телефон не подключён, данные на месте.'); }
    }
    if (onb.demo) { // пример убираем; настройки самого телефона (тема, PIN) остаются
      const keep = {}; LOCAL_SETTINGS.concat('dateFormat').forEach(k => { keep[k] = data.settings[k]; });
      DB = migrate({ settings: keep });
      builderSel = {}; builderName = null;
      notifState.list = []; notifState.seen = {}; saveNotifs();
    }
    Object.assign(data.settings, { cloud: 'google', apiUrl: p.url, apiKey: st.key });
    onb = { done: true, step: 0 }; onbSave();
    tourState.done = true; try { localStorage.setItem(STORAGE_KEY + '_tour', JSON.stringify(tourState)); } catch (e) {}
    if (same) { syncState.lastError = ''; persist(); writeSyncState(); }
    else if (!send && full) {
      syncState = { dirty: false, lastSyncAt: '', lastError: '', rev: 0, paused: false, scriptV: r.v || 0, renderError: '' };
      applyCloud(r.data, r.rev);
    } else persist();
    const saved = (JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {}).settings || {};
    if (saved.apiUrl !== p.url || saved.apiKey !== st.key) throw pairFail('На телефоне не хватило места. Телефон не подключён, данные на месте.');
    st.gone = true;
    setTab(0);
  }
  function connectScreen() {
    return {
      nav: false, focus: '#pairIn',
      html() {
        const linked = googleReady();
        return head({ back: true, title: 'Подключение' }) + `<div class="m-step"><div class="m-step-main">
          <div class="m-board"><div class="m-board-q">Подключить к компьютеру</div><div class="m-board-hint">Телефон и компьютер будут работать с одними данными</div></div>
          <div class="m-plate pad"><ol class="m-steps">
            <li><b>На компьютере откройте «Настройки» → «Синхронизация»</b><small>Внизу, в блоке «Телефон и планшет», будет QR-код</small></li>
            <li><b>Наведите на него камеру телефона</b><small>Откроется страница с вопросом, подключать ли телефон</small></li>
            ${isIOS() ? `<li><b>Открываете приложение со значка на экране «Домой»?</b><small>На той странице нажмите «Скопировать код для значка», вернитесь сюда и вставьте код</small></li>` : ''}
          </ol></div>
          <textarea class="m-input m-pair-in" id="pairIn" rows="3" placeholder="Код или ссылка с компьютера" aria-label="Код или ссылка с компьютера" autocomplete="off" autocapitalize="off" spellcheck="false"></textarea>
          ${navigator.clipboard && navigator.clipboard.readText ? `<div class="m-btns"><button class="m-btn m-btn--ghost" type="button" data-act="pair-paste">${ic('copy')} Вставить из буфера</button></div>` : ''}
          ${linked ? `<p class="m-note">Сейчас телефон уже подключён к таблице. ${esc(syncStatusText())}</p>` : ''}
          </div><div class="m-step-foot"><button class="m-btn m-btn--primary" type="button" data-act="pair-go">Дальше</button></div></div>`;
      }
    };
  }

  /* раздел настроек по ключу (старые ключи разделов ведут в новые) */
  function setPageScreen(p) {
    p = SET_OLD[p] || p;
    const f = { brand: brandScreen, look: lookScreen, security: securityScreen, finance: financeSetScreen, catalog: catalogScreen, sync: syncScreen, integrations: intsScreen, data: dataSetScreen }[p];
    return f ? f() : settingsScreen();
  }

  /* =====================================================================================
     ЕЩЁ, УВЕДОМЛЕНИЯ, КАРТОЧКА ПРОДАЖИ
     ===================================================================================== */
  /* ---------- Уведомления ----------
     Сверху — вопросы, которые ждут решения (с кнопками). Ниже лента по дням: одинаковые уведомления
     одного дня («Заканчивается на складе» ×5) свёрнуты в одну строку и раскрываются нажатием.
     Нажатие на уведомление — его окно: текст целиком, к чему относится (заказ, сборка, деталь, займ) и что можно сделать. */
  const NT = { f: 'all', open: {} };
  const NT_G = [['orders', 'Заказы и продажи', ['market', 'ozon', 'wb', 'avito', 'sale', 'client']], ['stock', 'Склад', ['stock']], ['money', 'Деньги', ['loan']], ['sys', 'Система', ['sync', 'error', 'info']]];
  const NT_SRC = { market: 'Яндекс Маркет', ozon: 'Ozon', wb: 'Wildberries', avito: 'Авито', client: 'Клиенты', sale: 'Продажи', stock: 'Склад', loan: 'Займы', sync: 'Синхронизация', error: 'Важно', info: 'Приложение' };
  const ntIcon = k => mpLogo(k) || ic({ market: 'cart', ozon: 'cart', wb: 'cart', avito: 'cart', client: 'users', sale: 'tag', stock: 'box', loan: 'wallet', sync: 'cloud', error: 'alert', info: 'bell' }[k] || 'bell');
  const ntFit = (n, f) => f === 'all' || (f === 'new' ? !n.viewed : (NT_G.find(g => g[0] === f) || [0, 0, []])[2].includes(n.kind));
  const ntTime = v => String(v || '').slice(11, 16);
  const ntDay = v => { const d = String(v || '').slice(0, 10), t = nowInput().slice(0, 10), y = toLocalInput(new Date(Date.now() - 864e5)).slice(0, 10);
    if (d === t) return 'Сегодня'; if (d === y) return 'Вчера';
    const [yy, mm, dd] = d.split('-').map(Number); return yy ? `${dd} ${MON_GEN[mm - 1]}${yy !== +t.slice(0, 4) ? ' ' + yy : ''}` : 'Раньше'; };
  function openInbox() { push(inboxScreen()); }
  function inboxScreen() {
    return {
      nav: true,
      html() {
        const all = notifState.list, tasks = inboxTasks(), unread = unreadCount();
        const counts = { all: all.length, new: unread };
        NT_G.forEach(([k]) => { counts[k] = all.filter(n => ntFit(n, k)).length; });
        const groups = NT_G.filter(([k]) => counts[k]);
        if (!counts[NT.f] && NT.f !== 'all') NT.f = 'all';
        const chipsH = all.length && (groups.length > 1 || (unread && unread < all.length)) ? `<div class="m-chips m-cl-f">${[['all', 'Все'], ...(unread && unread < all.length ? [['new', 'Новые']] : []), ...(groups.length > 1 ? groups.map(([k, t]) => [k, t.split(' ')[0]]) : [])].map(([k, t]) => `<button type="button" class="m-chip${k === NT.f ? ' is-on' : ''}" data-act="nt-f" data-v="${k}">${esc(t)} <i>${counts[k]}</i></button>`).join('')}</div>` : '';
        const more = all.length ? `<button class="m-icon-btn" type="button" data-act="nt-menu" aria-label="Действия с уведомлениями">${ic('more')}</button>` : '';
        return head({ back: true, title: 'Уведомления', right: more }) + `<div class="m-body">${titleBlock('Уведомления', unread ? `Новых: ${unread}` : all.length ? 'Всё прочитано' : '')}
          ${tasks.length ? label('Нужно решить', `<small>${tasks.length}</small>`) + `<div class="m-plate m-nt-tasks">${tasks.map(ntTaskHtml).join('')}</div>` : ''}
          ${all.length ? (tasks.length ? label('Лента') : '') + chipsH + `<div id="ntList">${ntListHtml()}</div>`
            : tasks.length ? '' : plate(empty('bell', 'Уведомлений пока нет', 'Сюда придут новые заказы площадок, поступления денег, напоминания о складе, гарантиях и займах.'))}</div>`;
      }
    };
  }
  function ntTaskHtml(t, i) {
    return `<div class="m-row has-ic m-task"><span class="m-row-ic m-nt-ic">${ntIcon(t.kind)}</span><span class="m-row-main"><b>${esc(t.title)}</b><small>${esc(t.text)}</small>
      ${(t.actions || []).length ? `<span class="m-task-acts">${t.actions.map(([, l, cls], k) => `<button type="button" class="m-btn ${cls === 'cta' ? 'm-btn--primary' : 'm-btn--soft'}" data-act="task" data-i="${i}" data-k="${k}">${esc(l)}</button>`).join('')}</span>` : ''}</span></div>`;
  }
  /* лента: по дням; одинаковые заголовки одного дня — одной строкой с числом */
  function ntListHtml() {
    const list = notifState.list.filter(n => ntFit(n, NT.f));
    if (!list.length) return plate(empty('bell', 'Здесь пусто', NT.f === 'new' ? 'Новых уведомлений нет — всё прочитано.' : 'В этой группе уведомлений нет.'));
    const lim = MORE.nt || PAGE;
    const days = [];
    list.forEach(n => { const d = ntDay(n.at); let g = days[days.length - 1]; if (!g || g.d !== d) days.push(g = { d, items: [] });
      const key = d + '|' + n.title; let pack = g.items.find(p => p.key === key);
      if (!pack) g.items.push(pack = { key, list: [] }); pack.list.push(n); });
    let shown = 0, out = '';
    for (const g of days) {
      if (shown >= lim) break;
      let rows = '';
      for (const p of g.items) {
        if (shown >= lim) break;
        shown += 1;
        rows += p.list.length > 1 ? ntPackHtml(p) : ntRowHtml(p.list[0]);
      }
      out += `<div class="m-nt-day">${esc(g.d)}</div><div class="m-plate">${rows}</div>`;
    }
    const total = days.reduce((s, g) => s + g.items.length, 0);
    return out + moreBtn('nt', Math.max(0, total - shown));
  }
  const ntRowHtml = (n, inner) => `<button type="button" class="m-row has-ic m-nt-row${n.viewed ? '' : ' is-unread'}${inner ? ' is-inner' : ''}" data-act="nt-open" data-id="${esc(n.id)}">
    <span class="m-row-ic m-nt-ic">${ntIcon(n.kind)}</span><span class="m-row-main"><b>${n.viewed ? '' : '<i class="m-unread" aria-label="Новое"></i>'}${esc(inner ? n.text || n.title : n.title)}</b>${!inner && n.text ? `<small class="m-nt-text">${esc(n.text)}</small>` : ''}</span>
    <span class="m-nt-time">${esc(ntTime(n.at))}</span></button>`;
  function ntPackHtml(p) {
    const n0 = p.list[0], fresh = p.list.filter(n => !n.viewed).length, open = !!NT.open[p.key];
    const names = p.list.map(n => (n.text || '').split(':')[0]).filter(Boolean);
    return `<button type="button" class="m-row has-ic m-nt-row m-nt-pack${fresh ? ' is-unread' : ''}${open ? ' is-open' : ''}" data-act="nt-pack" data-k="${esc(p.key)}" aria-expanded="${open}">
      <span class="m-row-ic m-nt-ic">${ntIcon(n0.kind)}</span><span class="m-row-main"><b>${fresh ? '<i class="m-unread" aria-label="Новое"></i>' : ''}${esc(n0.title)}</b><small class="m-nt-text">${esc(names.length ? names.slice(0, 3).join(', ') + (names.length > 3 ? ` и ещё ${names.length - 3}` : '') : plural(p.list.length, ['уведомление', 'уведомления', 'уведомлений']))}</small></span>
      <em class="m-count">${p.list.length}</em>${ic('chevronRight', 'm-chev m-nt-chev')}</button>
      ${open ? `<div class="m-nt-sub">${p.list.map(n => ntRowHtml(n, true)).join('')}</div>` : ''}`;
  }
  /* окно уведомления: то же содержание, что на компьютере (openNotif в app.js), по текущим данным */
  function ntInfo(n) {
    const r = n.ref || {}, rows = [], acts = [];
    const o = r.order ? marketOrder(r.order) : null, oz = r.posting ? ozonOrder(r.posting) : null, wo = r.wbOrder ? wbOrder(r.wbOrder) : null, ao = r.avOrder ? avOrder(r.avOrder) : null;
    const b = r.build ? findBuild(r.build) : r.order ? data.builds.find(x => x.market && x.market.orderId === String(r.order)) : r.posting ? data.builds.find(x => x.ozon && x.ozon.postingId === String(r.posting)) : r.wbOrder ? data.builds.find(x => x.wb && x.wb.orderId === String(r.wbOrder)) : r.avOrder ? data.builds.find(x => x.avito && x.avito.orderId === String(r.avOrder)) : null;
    const x = r.stock ? findStock(r.stock) : null, d = r.debt ? data.debts.find(y => y.id === r.debt) : null;
    const add = (t, v) => { if (v !== '' && v != null) rows.push([t, String(v)]); };
    if (o) { add('Заказ Маркета', '№ ' + o.id); add('Товар', orderTitle(o)); add('Сумма', money(o.total)); add('Статус', marketStatusText(o)); if (o.shipDate && o.status === 'PROCESSING') add('Отгрузить до', shipByText(o.shipDate)); }
    if (oz) { add('Отправление Ozon', '№ ' + oz.id); add('Товар', orderTitle(oz)); add('Сумма', money(oz.total)); add('Статус', ozonStatusText(oz)); }
    if (ao) { add('Заказ Авито', '№ ' + ao.id); add('Товар', orderTitle(ao)); add('Сумма', money(ao.total)); add('Статус', avStatusText(ao)); }
    if (wo) { add('Заказ WB', '№ ' + wo.id); add('Артикул', orderTitle(wo)); add('Сумма', money(wo.total)); add('Статус', wbStatusText(wo)); }
    if (b) { add('Сборка', b.name); add('Статус сборки', b.status); if (isSold(b)) { add('Поступило', money(b.received)); add('Прибыль', money(profit(b))); } }
    if (x) { add('Деталь', x.name); add('Категория', x.cat); add('Остаток', x.qty + ' шт.'); }
    if (d) { const c = debtNow(d); add('Займ', d.name); add('Срок', debtDueInfo(d).text); add('Осталось вернуть', money(c.owed)); }
    const gone = (r.order || r.posting || r.wbOrder || r.avOrder || r.build || r.stock || r.debt) && !(o || oz || wo || ao || b || x || d);
    if (r.conflict && syncState.paused) acts.push(['conf-pull', 'Загрузить из таблицы', 1], ['conf-push', 'Оставить данные этого устройства', 0]);
    const ask2 = (on, y, nn) => { if (on) acts.push([y, 'Вернуть детали на склад', 1, b.id], [nn, 'Не возвращать', 0, b.id]); };
    ask2(b && b.market && b.market.askReturn, 'mk-ret-yes', 'mk-ret-no'); ask2(b && b.ozon && b.ozon.askReturn, 'oz-ret-yes', 'oz-ret-no');
    ask2(b && b.wb && b.wb.askReturn, 'wb-ret-yes', 'wb-ret-no'); ask2(b && b.avito && b.avito.askReturn, 'av-ret-yes', 'av-ret-no');
    const rt = r.ret && typeof findReturn === 'function' ? findReturn(r.ret) : null;
    if (rt) acts.push(['ret-open', 'Подробнее о возврате', 1, rt.id]);
    if (o && marketPending(true).some(y => y.id === o.id)) acts.push(['mk-link', 'Привязать сборку', 1, o.id]);
    if (oz && ozonPending(true).some(y => y.id === oz.id)) acts.push(['oz-link', 'Привязать сборку', 1, oz.id]);
    if (wo && wbPending(true).some(y => y.id === wo.id)) acts.push(['wb-link', 'Привязать сборку', 1, wo.id]);
    if (ao && avPending(true).some(y => y.id === ao.id)) acts.push(['av-link', 'Привязать сборку', 1, ao.id]);
    if (b) acts.push(['sale-open', isSold(b) ? 'Открыть продажу' : 'Открыть сборку', acts.length ? 0 : 1, b.id]);
    if (x) acts.push(['stock-open', 'Открыть деталь', acts.length ? 0 : 1, x.id], ['stock-add', 'Оприходовать ещё', 0, x.cat]);
    if (d) acts.push(['debt-details', 'Открыть займ', acts.length ? 0 : 1, d.id]);
    const RN = { builds: 'Открыть продажи', warehouse: 'Открыть склад', finance: 'Открыть финансы', settings: 'Открыть настройки', dashboard: 'Открыть обзор', builder: 'Открыть сборку', clients: 'Открыть клиентов' };
    if (!acts.length && /резервн/i.test(n.title)) acts.push(['nt-set', 'Сделать резервную копию', 1, 'data']);
    if (!acts.length && n.route && n.route !== 'inbox' && RN[n.route]) acts.push(['nt-go', RN[n.route], 1, n.route]);
    return { rows, acts, gone };
  }
  function ntScreen(id) {
    return {
      nav: false,
      html() {
        const n = notifState.list.find(x => String(x.id) === String(id));
        if (!n) return head({ back: true, title: 'Уведомление' }) + `<div class="m-body">${plate(empty('bell', 'Уведомление удалено', 'Его больше нет в списке.'))}</div>`;
        const { rows, acts, gone } = ntInfo(n);
        const when = `${ntDay(n.at).replace(/^(\D)/, m => m.toLowerCase())}, ${ntTime(n.at)}`;
        return head({ back: true, title: NT_SRC[n.kind] || 'Уведомление' }) + `<div class="m-body">
          <div class="m-nt-hero"><span class="m-nt-ic is-big">${ntIcon(n.kind)}</span><h1>${esc(n.title)}</h1><p>${esc(NT_SRC[n.kind] || 'Уведомление')}, ${esc(when)}</p></div>
          ${n.text ? `<div class="m-plate pad"><p class="m-nt-full">${esc(n.text)}</p></div>` : ''}
          ${rows.length ? label('Подробности') + `<div class="m-plate m-review">${rows.map(([t, v]) => row({ title: v, sub: t })).join('')}</div>` : ''}
          ${gone ? `<p class="m-note">То, к чему относилось уведомление, уже удалено или больше недоступно.</p>` : ''}
          <div class="m-btns m-nt-acts">${acts.map(([a, l, main, v]) => `<button class="m-btn ${main ? 'm-btn--primary' : 'm-btn--soft'}" type="button" data-act="nt-do" data-a="${esc(a)}" data-v="${esc(v == null ? '' : v)}">${esc(l)}</button>`).join('')}
            <button class="m-btn m-btn--ghost" type="button" data-act="nt-del" data-id="${esc(n.id)}">${ic('trash')} Удалить уведомление</button></div></div>`;
      }
    };
  }

  /* раздел, который пока открывается только как окно компьютерной версии */
  function soonScreen(title, icon) {
    return { nav: true, html: () => head({ back: true, title }) + `<div class="m-body">${titleBlock(title)}${plate(empty(icon, 'Раздел в работе', 'Пока этот раздел есть в компьютерной версии.'))}</div>` };
  }

  /* =====================================================================================
     ПЕРВЫЙ ЗАПУСК И ОБУЧЕНИЕ
     ===================================================================================== */
  function firstScreen() {
    return {
      nav: false,
      html() {
        return `<div class="m-step m-first"><div class="m-step-main m-done">${markHtml()}<h2>OPEN Computers</h2>
          <p>Учёт склада, сборок, продаж и денег для тех, кто продаёт компьютеры.</p></div>
          <div class="m-step-foot">
            <button class="m-btn m-btn--primary" data-act="first-new">Начать свой учёт</button>
            <button class="m-btn m-btn--ghost" data-act="first-sync">Учёт уже ведётся на компьютере</button>
            <button class="m-btn m-btn--ghost" data-act="first-demo">Посмотреть на примере</button>
          </div></div>`;
      }
    };
  }
  function companyStep() {
    return {
      nav: false, focus: '#fcName',
      html: () => head({ back: true, title: 'Новый учёт' }) + `<div class="m-step"><div class="m-step-main"><div class="m-board"><div class="m-board-q">Как называется ваша компания?</div><div class="m-board-hint">Название будет в шапке приложения и на гарантийных талонах</div></div>
        <input class="m-input" id="fcName" value="${esc(data.settings.companyName || '')}" placeholder="Например, OPEN Computers" autocomplete="organization" enterkeyhint="next"></div>
        <div class="m-step-foot"><button class="m-btn m-btn--primary" data-act="first-name">Дальше</button></div></div>`
    };
  }
  const TOUR = [
    ['home', 'Обзор', 'Прибыль за месяц, деньги на счетах, склад и всё, что нужно сделать сегодня. Нажмите на любую цифру, чтобы открыть подробности.'],
    ['box', 'Склад', 'Приход деталей, остатки по категориям, брак, списание, инвентаризация, скупка б/у и перемещения между точками.'],
    ['layers', 'Сборка', 'Выберите детали по частям — приложение само проверит, подходят ли они друг к другу и хватит ли блока питания.'],
    ['tag', 'Продажи', 'Собранные компьютеры по этапам: в продаже, в доставке, продан. Заказы площадок, возвраты, чеки и гарантийные талоны.'],
    ['more', 'Ещё', 'Финансы, клиенты, сотрудники, артикулы, настройки и уведомления.']
  ];
  function tourScreen(i = 0) {
    return {
      nav: false,
      html() {
        const [icon, t, d] = TOUR[i];
        return head({ back: true, title: 'Обучение' }) + `<div class="m-step"><div class="m-progress m-wiz-prog" aria-hidden="true">${TOUR.map((_, k) => `<i class="${k <= i ? 'is-done' : ''}"></i>`).join('')}</div>
          <div class="m-step-main m-done"><div class="m-done-mark is-icon">${ic(icon)}</div><h2>${esc(t)}</h2><p>${esc(d)}</p></div>
          <div class="m-step-foot">${stepBtns(i ? 'back' : '', `<button class="m-btn m-btn--primary" data-act="tour-next" data-i="${i}">${i < TOUR.length - 1 ? 'Дальше' : 'Понятно'}</button>`)}</div></div>`;
      }
    };
  }
  const tourEndAll = () => { tourState.done = true; try { localStorage.setItem(STORAGE_KEY + '_tour', JSON.stringify(tourState)); } catch (e) {} setTab(0); };

  /* ---------- нижнее меню ----------
     Плашка выбранного раздела — отдельный слой. При смене раздела она переезжает пружиной и на ходу чуть
     увеличивается, как «линза» в iOS. Её можно тянуть пальцем: подсвечивается раздел под ней, отпустил — открылся
     (брошенная плашка докатывается по инерции). «Ещё» — не раздел, а меню, которое вылетает вверх из кнопки;
     выбранный в нём раздел становится пятой вкладкой со своим значком и названием. */
  const MORE_ITEMS = [
    { k: 'finance', icon: 'wallet', name: 'Финансы', screen: () => financeScreen() },
    { k: 'clients', icon: 'users', name: 'Клиенты', screen: () => clientsScreen() },
    { k: 'staff', icon: 'idcard', name: 'Сотрудники', screen: () => staffScreen() },
    { k: 'articles', icon: 'file', name: 'Артикулы и шаблоны', short: 'Артикулы', screen: () => articlesScreen() },
    { k: 'settings', icon: 'sliders', name: 'Настройки', screen: () => settingsScreen() }
  ];
  let tab = 0, moreKey = '';
  const moreItem = () => MORE_ITEMS.find(m => m.k === moreKey) || MORE_ITEMS[0];
  const TABS = [
    { icon: 'home', name: 'Обзор', screen: homeScreen },
    { icon: 'box', name: 'Склад', screen: stockScreen },
    { icon: 'layers', name: 'Сборка', screen: buildScreen },
    { icon: 'tag', name: 'Продажи', screen: salesScreen },
    { icon: 'more', name: 'Ещё', screen: () => moreItem().screen() }
  ];
  const navEl = $m('nav');
  let pill = null, pillX = null, pillL = null;
  const navItems = () => [...navEl.querySelectorAll('.m-nav-item')];
  const navStep = () => { const it = navItems(); return it[1] ? it[1].offsetLeft - it[0].offsetLeft : 0; };
  // плашка: сдвиг, «линза» (увеличение, пока её тянут или она едет) и лёгкое растяжение по скорости
  function pillPaint() {
    if (!pill || !pillX || !pillL) return;
    const x = pillX.x, l = pillL.x, st = Math.min(.08, Math.abs(pillX.v) / 9000);
    pill.style.transform = `translate3d(${x.toFixed(2)}px,0,0) scale(${(1 + .1 * l + st).toFixed(4)},${(1 + .1 * l - st * .5).toFixed(4)})`;
    pill.style.setProperty('--lift', l.toFixed(3));
    const step = navStep(), lit = step ? clamp(Math.round(x / step), 0, TABS.length - 1) : tab;
    navItems().forEach((b, i) => b.classList.toggle('is-lit', i === lit));
  }
  function renderNav() {
    if (!pill) {
      navEl.innerHTML = `<span class="m-nav-pill" aria-hidden="true"></span>` + TABS.map((t, i) => `<button class="m-nav-item" type="button" data-act="tab" data-i="${i}"${i === 4 ? ' aria-haspopup="menu" aria-expanded="false"' : ''}></button>`).join('');
      pill = navEl.querySelector('.m-nav-pill');
      pillX = spring(pillPaint, { response: .34 });
      pillL = spring(pillPaint, { response: .25, rest: .002 });
      later(() => pillX.jump(tab * navStep())); // встать на место, когда меню уже имеет размеры
    }
    const m = tab === 4 ? moreItem() : null;
    navItems().forEach((b, i) => {
      const t = i === 4 && m ? { icon: m.icon, name: m.short || m.name } : TABS[i];
      const html = `${ic(t.icon)}<span>${esc(t.name)}</span>`;
      if (b.dataset.html !== t.name) { b.innerHTML = html; b.dataset.html = t.name; }
      b.classList.toggle('is-on', i === tab);
      if (i === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    pillTo(tab);
  }
  /* плашка едет к разделу; при переезде через несколько вкладок ненадолго «приподнимается» */
  function pillTo(i, v) {
    const step = navStep();
    if (!step) return later(() => pillX.jump(i * navStep()));
    const to = i * step;
    if (Math.abs(pillX.to - to) < .5 && v == null) return;
    const far = Math.abs(pillX.x - to) > step * .5;
    pillX.set(to, { damping: v == null ? 1 : .82, response: .34, v });
    if (far && !navDrag) { pillL.set(1, { response: .18 }); setTimeout(() => { if (!navDrag) pillL.set(0, { response: .32 }); }, 150); }
  }
  window.addEventListener('resize', () => { if (pillX && !navDrag) pillX.jump(tab * navStep()); }, { passive: true });

  /* перетаскивание плашки пальцем */
  let navDrag = null, navSwallow = 0;
  navEl.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button > 0 || document.body.classList.contains('no-nav')) return;
    navDrag = { id: e.pointerId, x0: e.clientX, px: pillX.x, on: false, pts: [[e.timeStamp, e.clientX]] };
  });
  navEl.addEventListener('pointermove', e => {
    const d = navDrag;
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.x0;
    if (!d.on) {
      if (Math.abs(dx) < 8) return;
      d.on = true; // дальше плашка идёт за пальцем точно на столько, на сколько он сдвинулся от точки касания
      try { navEl.setPointerCapture(e.pointerId); } catch (err) {}
      navEl.classList.add('is-drag');
      pillL.set(1, { response: .2 });
      if (menuOpen) closeMenu(true);
    }
    d.pts.push([e.timeStamp, e.clientX]); if (d.pts.length > 8) d.pts.shift();
    const step = navStep(), max = (TABS.length - 1) * step;
    let x = d.px + e.clientX - d.x0;
    if (x < 0) x = -rubber(-x, step); else if (x > max) x = max + rubber(x - max, step);
    pillX.jump(x, velocity(d.pts));
  });
  const navEnd = e => {
    const d = navDrag;
    if (!d || e.pointerId !== d.id) return;
    navDrag = null;
    if (!d.on) return;
    navEl.classList.remove('is-drag');
    navSwallow = Date.now();
    const v = e.type === 'pointercancel' ? 0 : velocity(d.pts), step = navStep();
    const i = e.type === 'pointercancel' ? tab : clamp(Math.round((pillX.x + project(v, .98)) / step), 0, TABS.length - 1); // инерция короче, чем у прокрутки: вкладки рядом
    pillL.set(0, { response: .32 });
    pillX.set(i * step, { v, damping: .8, response: .34 });
    if (i === 4) openMenu();
    else if (i !== tab || stack.length > 1) setTab(i);
  };
  navEl.addEventListener('pointerup', navEnd);
  navEl.addEventListener('pointercancel', navEnd);

  /* меню «Ещё»: вылетает вверх из кнопки и прячется туда же */
  const menuRoot = document.createElement('div');
  menuRoot.className = 'm-menu-root';
  menuRoot.innerHTML = `<div class="m-menu-scrim" data-act="menu-close"></div><div class="m-menu" id="moreMenu" role="menu" aria-label="Ещё"></div>`;
  document.body.appendChild(menuRoot);
  const menuEl = menuRoot.querySelector('.m-menu'), menuScrim = menuRoot.querySelector('.m-menu-scrim');
  let menuOpen = false;
  const menuP = spring(p => {
    const o = clamp(p * 1.5, 0, 1);
    menuEl.style.opacity = o.toFixed(3);
    menuEl.style.transform = `scale(${(.35 + .65 * p).toFixed(4)})`;
    menuScrim.style.opacity = clamp(p, 0, 1).toFixed(3);
    menuRoot.classList.toggle('is-shown', p > .001 || menuOpen);
  }, { rest: .002 });
  function menuHtml() {
    const n = unreadCount(), cur = tab === 4 ? moreKey || MORE_ITEMS[0].k : '';
    const it = m => `<button type="button" class="m-menu-item${cur === m.k ? ' is-on' : ''}" role="menuitem" data-act="menu-go" data-k="${m.k}">${ic(m.icon)}<span>${esc(m.name)}</span></button>`;
    return `<div class="m-menu-group">${MORE_ITEMS.slice(0, 4).map(it).join('')}</div>
      <div class="m-menu-group">${it(MORE_ITEMS[4])}<button type="button" class="m-menu-item" role="menuitem" data-act="menu-bell">${ic('bell')}<span>Уведомления</span>${n ? `<em>${n}</em>` : ''}</button>
        ${window.OCFeedback && OCFeedback.ready() ? `<button type="button" class="m-menu-item" role="menuitem" data-act="menu-fb">${ic('chat')}<span>Написать разработчику</span></button>` : ''}</div>
      <div class="m-menu-group"><label class="m-menu-item m-menu-toggle">${ic('moon')}<span>Тёмная тема</span><input type="checkbox" data-act-input="dark"${resolvedTheme() === 'dark' ? ' checked' : ''}><i class="m-switch"></i></label></div>`;
  }
  function openMenu() {
    menuOpen = true;
    menuEl.innerHTML = menuHtml();
    const nr = navEl.getBoundingClientRect(), more = navItems()[4].getBoundingClientRect();
    menuEl.style.right = Math.max(8, innerWidth - nr.right) + 'px';
    menuEl.style.bottom = (innerHeight - nr.top + 10) + 'px';
    menuRoot.classList.add('is-shown');
    // меню растёт из кнопки «Ещё»: точка начала — над её серединой
    const mw = menuEl.offsetWidth, mh = menuEl.offsetHeight, ml = innerWidth - parseFloat(menuEl.style.right) - mw;
    menuEl.style.transformOrigin = `${(more.left + more.width / 2 - ml).toFixed(1)}px ${(mh + 10 + more.height / 2).toFixed(1)}px`;
    navItems()[4].setAttribute('aria-expanded', 'true');
    navEl.classList.add('is-menu');
    menuP.set(1, { damping: .86, response: .34 });
    later(() => { const f = menuEl.querySelector('.m-menu-item'); if (f) f.focus({ preventScroll: true }); });
  }
  function closeMenu(keepPill) {
    if (!menuOpen) return;
    menuOpen = false;
    navItems()[4].setAttribute('aria-expanded', 'false');
    navEl.classList.remove('is-menu');
    menuP.set(0, { damping: 1, response: .24, done: () => { if (!menuOpen) menuRoot.classList.remove('is-shown'); } });
    if (!keepPill) pillTo(tab); // меню закрыли без выбора — плашка возвращается к открытому разделу
  }
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && menuOpen) { closeMenu(); navItems()[4].focus(); } });
  /* раздел из меню «Ещё» становится пятой вкладкой */
  function openMore(k) { moreKey = k; setTab(4, false, true); }

  /* раздел нижнего меню: все открытые поверх экраны закрываются, корень раздела проявляется на месте */
  function setTab(i, first, force) {
    if (menuOpen) closeMenu(true);
    HOSTS.forEach(h => {
      if (!h.scr) return;
      const el = h.el(), s = h.scr; h.scr = null;
      if (s.mo) { s.mo.disconnect(); s.mo = null; }
      if (h.id === 'fb') h.close(); else if (el) $m('deskHome').appendChild(el);
    });
    if ($m('modalRoot').querySelector('.modal-back')) { closePicker(); $m('modalRoot').innerHTML = ''; document.body.classList.remove('modal-open'); }
    if (i === 4 && !moreKey) moreKey = MORE_ITEMS[0].k;
    if (!first && !force && i === tab && stack.length === 1) { stack[0].el.scrollTo({ top: 0, behavior: reduce() ? 'auto' : 'smooth' }); return; }
    if (rewinding) afterRw.length = 0; // отложенные записи для экранов, которые сейчас закрываются, больше не нужны
    if (hist > 0 && !rewinding) { rewinding = true; ignorePop++; history.go(-hist); hist = 0; rwTimer = setTimeout(() => { ignorePop = 0; rwDone(); }, 800); }
    // раздел меняется «перетеканием», как Склад ↔ Скупка: плашки нового раздела вырастают из плашек прежнего
    const was = !first && stack.length === 1 && stack[0].el.scrollTop < 140 ? flipSnap(stack[0].el, stack[0].el) : null;
    stack.splice(0).forEach(s => { if (s.onPop) s.onPop(s); s.el.remove(); });
    tab = i;
    renderNav();
    const scr = makeScreen(TABS[i].screen());
    scr.root = true;
    stack.push(scr);
    if (!first) scr.el.classList.add('is-tab');
    $m('stack').appendChild(scr.el);
    mount(scr);
    if (was && was.size) { flipPlay(scr.el, scr.el, was); countIn(scr.el, 80); } else enterFx(scr, false);
    setNav(true);
  }
  /* куда ведёт раздел главного приложения (из «Нужно сделать», уведомлений, ссылок) */
  function goRoute(r, f = '', t = '') {
    if (r === 'analytics') r = 'finance';
    if (r === 'inbox') return openInbox();
    if (r === 'dashboard') return setTab(0);
    if (r === 'warehouse') { ST.tab = t === 'moves' ? 'moves' : 'stock'; ST.filter = STOCK_FILTERS.includes(f) ? f : 'Все'; ST.q = ''; return setTab(1); }
    if (r === 'builder') return setTab(2);
    if (r === 'builds') { if (f) SL.stage = f; return setTab(3); }
    if (r === 'stock-add') return act('stock-add');
    if (r === 'finance' || r === 'reports' || r === 'pend') { FN.tab = r === 'reports' ? 'reports' : 'overview'; if (r === 'pend') return act('pend-all'); return openMore('finance'); }
    if (r === 'clients') { CL.tab = ['service', 'warranty'].includes(t) ? t : 'clients'; return openMore('clients'); }
    if (r === 'staff') return openMore('staff');
    if (r === 'articles' || r === 'templates') { AR.tab = r === 'templates' ? 'templates' : 'articles'; return openMore('articles'); }
    if (r === 'settings') { const p = ui.setPageNext; ui.setPageNext = ''; openMore('settings'); if (p) push(setPageScreen(p)); return; }
    push(soonScreen('Раздел', 'box'));
  }

  /* карточка сборки или продажи: окно компьютерной версии (продажа, отчёт) */
  function openBuild(id) {
    const b = findBuild(id);
    if (!b) return;
    if (isSold(b) || b.status === 'Отменён') act('report-open', { id }); else act('sale-open', { id });
  }

  /* ---------- экран PIN: тот же PIN и та же проверка, что на компьютере (lockKey в app.js) ---------- */
  function markHtml() {
    const logo = data.settings.logo;
    return `<div class="m-mark">${logo && /^data:image\//.test(logo) ? `<img src="${esc(logo)}" alt="">` : esc(companyName().charAt(0).toUpperCase())}</div>`;
  }
  window.renderLock = (msg = '') => {
    const dots = [0, 1, 2, 3].map(i => `<i class="${i < lockState.buf.length ? 'is-on' : ''}"></i>`).join('');
    const keys = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(k => `<button type="button" data-act="pin" data-k="${k}">${k}</button>`).join('');
    $m('mLock').innerHTML = `<div class="m-lock" role="dialog" aria-modal="true" aria-label="Вход в приложение"><div class="m-lock-in">
      ${markHtml()}<h2>Введите PIN</h2>
      <div class="m-dots${lockState.shake ? ' is-shake' : ''}" aria-label="Введено цифр: ${lockState.buf.length} из 4">${dots}</div>
      <div class="m-lock-msg" role="status">${esc(msg)}</div>
      ${bioOn() ? `<button class="m-btn m-btn--ghost" type="button" data-act="bio">Войти по ${esc(bioName())}</button>` : ''}
      <div class="m-pad" role="group" aria-label="Цифры PIN">${keys}
        <button type="button" class="is-fn" data-act="pin-forgot" aria-label="Забыли PIN">${ic('help')}</button>
        <button type="button" data-act="pin" data-k="0">0</button>
        <button type="button" class="is-fn" data-act="pin" data-k="del" aria-label="Стереть">${ic('backspace')}</button></div>
    </div></div>`;
  };
  const origUnlock = window.unlockApp;
  window.unlockApp = () => {
    origUnlock(); $m('mLock').innerHTML = '';
    if (pendingPair) { const h = pendingPair; pendingPair = null; openPairLink(h); } // ссылку открыли при закрытом PIN
  };

  /* ---------- жест «назад»: смахнуть экран от левого края, как в iPhone ----------
     Экран идёт за пальцем один к одному, предыдущий выезжает из-под него. Отпустил дальше середины (или смахнул
     быстро) — экран уходит, иначе возвращается на место. Только в приложении с экрана «Домой»: в Safari этот жест
     занят самим браузером. В пошаговом сценарии на втором шаге и дальше жест не работает — там «назад» ведёт на шаг. */
  const standalone = () => navigator.standalone === true || !!(window.matchMedia && matchMedia('(display-mode: standalone)').matches);
  const stackEl = $m('stack');
  let edge = null;
  stackEl.addEventListener('touchstart', e => {
    const t = e.touches[0];
    if (e.touches.length !== 1 || t.clientX > 24 || stack.length < 2 || !standalone() || sheetOpen() || menuOpen) return;
    const cur = top();
    if (cur.flow && !cur.flow.done && cur.flow.trail.length) return;
    edge = { x0: t.clientX, y0: t.clientY, on: false, pts: [[e.timeStamp, t.clientX]], cur, prev: stack[stack.length - 2], x: 0 };
  }, { passive: true });
  stackEl.addEventListener('touchmove', e => {
    const g = edge;
    if (!g) return;
    const t = e.touches[0], dx = t.clientX - g.x0, dy = t.clientY - g.y0;
    if (!g.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { edge = null; return; } // это прокрутка
      if (dx < 10) return;
      g.on = true;
      g.cur.el.classList.add('is-swipe'); g.prev.el.classList.add('is-swipe');
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    }
    e.preventDefault();
    g.pts.push([e.timeStamp, t.clientX]); if (g.pts.length > 8) g.pts.shift();
    const w = stackEl.clientWidth;
    g.x = Math.max(0, t.clientX - g.x0);
    const k = Math.min(1, g.x / w);
    g.cur.el.style.transform = `translate3d(${g.x}px,0,0)`;
    g.prev.el.style.transform = `translate3d(${(-22 * (1 - k)).toFixed(2)}%,0,0)`;
    g.prev.el.style.filter = `brightness(${(.86 + .14 * k).toFixed(3)})`;
  }, { passive: false });
  const edgeEnd = e => {
    const g = edge;
    if (!g) return;
    edge = null;
    if (!g.on) return;
    const v = e.type === 'touchcancel' ? 0 : velocity(g.pts), go = g.x + project(v, .99) > stackEl.clientWidth / 2;
    // снимаем «палец» — дальше экраны доезжают обычным переходом с того места, где их отпустили
    [g.cur, g.prev].forEach(s => { s.el.classList.remove('is-swipe'); s.el.style.transform = ''; s.el.style.filter = ''; });
    if (go) { g.cur.el.classList.add('is-leaving'); g.prev.el.classList.remove('is-behind'); back(); }
  };
  stackEl.addEventListener('touchend', edgeEnd);
  stackEl.addEventListener('touchcancel', edgeEnd);

  /* настройка поменялась: открытый экран показывает новое значение, остальные перерисуются при возврате.
     wait — после действия компьютерной версии (оно могло открыть своё окно поверх) */
  function setDirty(cur, wait = false) {
    stack.forEach(s => { if (s !== cur) s.dirty = true; });
    if (!wait) { redraw(cur); return; }
    cur.dirty = true;
    setTimeout(() => { if (top() === cur && cur.dirty) redraw(cur); }, 60);
  }

  /* ---------- нажатия ---------- */
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled || b.tagName === 'INPUT') return;
    const a = b.dataset.act, d = b.dataset, cur = top();
    if (a === 'tab') {
      if (Date.now() - navSwallow < 400) return; // это был конец перетаскивания плашки, а не нажатие
      const i = +d.i;
      if (i === 4) { if (menuOpen) closeMenu(); else openMenu(); } else setTab(i);
    }
    else if (a === 'menu-close') closeMenu();
    else if (a === 'menu-go') { if (d.k === 'clients') CL.tab = 'clients'; if (d.k === 'finance') FN.tab = 'overview'; openMore(d.k); }
    else if (a === 'menu-bell') { closeMenu(); openInbox(); }
    else if (a === 'menu-fb') { closeMenu(); const t = document.createElement('button'); t.setAttribute('data-fb-open', ''); document.body.appendChild(t); t.click(); t.remove(); }
    else if (a === 'back') back();
    else if (a === 'go') goRoute(d.r, d.f || '', d.t || '');
    else if (a === 'desk') { act(d.a, Object.fromEntries(Object.entries(d).filter(([k]) => !['act', 'a'].includes(k)))); if (cur.set) setDirty(cur, true); }
    else if (a === 'bell') openInbox();
    else if (a === 'build') openBuild(+d.id);
    else if (a === 'todo-all') { todoAll = true; redraw(cur); }
    else if (a === 'seen') { const n = notifState.list.find(x => String(x.id) === d.id); if (n) { n.viewed = true; saveNotifs(); } window.render(); }
    else if (a === 'nt-f') { NT.f = d.v; resetMore('nt'); redraw(cur); }
    else if (a === 'nt-open') {
      const n = notifState.list.find(x => String(x.id) === d.id); if (!n) return;
      if (!n.viewed) { n.viewed = true; saveNotifs(); mBell(); cur.dirty = true; }
      push(ntScreen(n.id));
    }
    else if (a === 'nt-pack') {
      const open = !NT.open[d.k]; NT.open[d.k] = open;
      if (open) { let ch = false; notifState.list.forEach(n => { if (!n.viewed && ntDay(n.at) + '|' + n.title === d.k) { n.viewed = true; ch = true; } }); if (ch) { saveNotifs(); mBell(); } }
      redraw(cur);
    }
    else if (a === 'nt-do') {
      if (d.a === 'nt-go') goRoute(d.v);
      else if (d.a === 'nt-set') push(setPageScreen(d.v));
      else act(d.a, { id: d.v, cat: d.v });
      stack.forEach(s => { if (s !== top()) s.dirty = true; });
    }
    else if (a === 'nt-del') {
      notifState.list = notifState.list.filter(n => String(n.id) !== d.id); saveNotifs(); mBell();
      stack.forEach(s => { if (s !== cur) s.dirty = true; }); back(); mToast('Уведомление удалено');
    }
    else if (a === 'nt-menu') {
      const unread = unreadCount(), read = notifState.list.filter(n => n.viewed).length;
      const v = await sheet({ title: 'Уведомления', text: '', buttons: [...(unread ? [{ label: 'Отметить все прочитанными', value: 'read', cls: 'secondary' }] : []), ...(read ? [{ label: `Удалить прочитанные (${read})`, value: 'clear', cls: 'danger-btn' }] : []), { label: 'Отмена', value: null, cls: 'secondary' }] });
      if (v === 'read') { notifState.list.forEach(n => { n.viewed = true; }); saveNotifs(); mBell(); redraw(cur); mToast('Все уведомления прочитаны'); }
      else if (v === 'clear') { notifState.list = notifState.list.filter(n => !n.viewed); saveNotifs(); mBell(); NT.open = {}; redraw(cur); mToast('Прочитанные удалены'); }
    }
    else if (a === 'seen-all') { notifState.list.forEach(n => { n.viewed = true; }); saveNotifs(); window.render(); }
    else if (a === 'task') { const t = inboxTasks()[+d.i]; const x = t && t.actions[+d.k]; if (x) { if (x[0] === 'nav') goRoute(x[3]); else act(x[0], { id: x[3] != null ? x[3] : '', route: x[3] || '' }); } }
    // склад
    else if (a === 'st-tab') { ST.tab = d.v; redraw(cur); }
    else if (a === 'st-filter') { ST.filter = d.v; ST.open = false; redraw(cur); }
    else if (a === 'st-filters') { ST.open = !ST.open; redraw(cur); }
    // пошаговые сценарии
    else if (a === 'fl-next') flowNext(cur);
    else if (a === 'fl-edit') { const f = cur.flow; if (!f) return; f.trail.push(-1); f.i = +d.s; f.fromReview = true; stepSlide(cur.el.querySelector('.m-flow'), 1); flowDraw(cur, true); }
    else if (a === 'fl-back' || a === 'wiz-back') { if (cur.stepBack) cur.stepBack(); }
    else if (a === 'fl-save') {
      const f = cur.flow;
      if (!f || b.classList.contains('is-loading')) return;
      b.classList.add('is-loading');
      let ok = false;
      try { ok = await f.def.save(f.st); } catch (err) { console.error(err); mToast('Не получилось сохранить. Попробуйте ещё раз'); }
      b.classList.remove('is-loading');
      if (ok && top() === cur) { f.done = true; back(); }
    }
    else if (a === 'fl') flowOn(cur, b);
    else if (a === 'fl-more') { const f = cur.flow, m = f && (f.def.more || [])[+d.i]; if (!m) return; const ok = await m.run(f.st); if (ok && top() === cur) { f.done = true; back(); } }
    // сборка
    else if (a === 'slot') push(slotScreen(d.cat));
    else if (a === 'pick' || a === 'pick-dec') {
      const x = findStock(+d.id);
      if (!x) return;
      const n = (builderSel[x.id] || 0) + (a === 'pick' ? 1 : -1);
      if (n > x.qty) return mToast(`На складе только ${x.qty} шт.`);
      if (n <= 0) delete builderSel[x.id]; else builderSel[x.id] = n;
      try { bdDraftSync(); } catch (err) {}
      redraw(cur); stack.forEach(s => { if (s !== cur) s.dirty = true; });
      if (a === 'pick' && n === 1 && bdSingle(x.cat)) setTimeout(back, reduce() ? 0 : 260); // одна деталь на часть — сразу назад к списку частей
    }
    else if (a === 'build-save') { const inp = $m('bdNameM'); $m('bName').value = inp ? inp.value : ''; await saveBuild(); if (!bdEntries().length) { $m('bName').value = ''; SL.stage = 'Черновик'; mToast('Сборка сохранена — она в «Продажах»'); redraw(cur); } }
    else if (a === 'build-clear') { if (await ask('Начать сборку заново?', 'Все выбранные детали уберутся из сборки.', 'Начать заново', false)) { builderSel = {}; $m('bName').value = ''; builderName = null; ui.builderFrom = ''; ui.builderSubs = []; ui.marketOrder = null; ui.ozonOrder = null; ui.wbOrder = null; ui.avOrder = null; try { bdDraftSync(); } catch (err) {} redraw(cur); } }
    else if (a === 'tpl-list') push(tplListScreen());
    else if (a === 'orders') push(ordersScreen());
    // продажи, финансы, клиенты, артикулы
    else if (a === 'sl-stage') { SL.stage = d.v; SL.open = false; redraw(cur); }
    else if (a === 'sl-open') { SL.open = !SL.open; redraw(cur); }
    else if (a === 'fn-tab') {
      const i = FN_TABS.findIndex(t => t[0] === d.v), j = FN_TABS.findIndex(t => t[0] === FN.tab);
      if (i === j) { cur.el.scrollTo({ top: 0, behavior: reduce() ? 'auto' : 'smooth' }); return; }
      FN.dir = 0; FN.enter = true; FN.tab = d.v; FN.open = false; redraw(cur); cur.el.scrollTop = 0;
    }
    else if (a === 'fn-pt') { FN.pt = d.v || ''; redraw(cur); }
    // быстрая запись операции
    else if (a === 'oq-new') opQuick('', d.type);
    else if (a === 'oq-type' || a === 'oq-cat' || a === 'oq-acc' || a === 'oq-to' || a === 'oq-day' || a === 'oq-all') {
      const st = cur.oq, area = cur.el.querySelector('.m-oq');
      if (!st || !area) return;
      // выбор в группе: подложка переезжает на нажатую «таблетку», экран не перерисовывается
      const pick = () => { b.parentElement.querySelectorAll('.m-chip').forEach(x => x.classList.toggle('is-on', x === b)); };
      if (a === 'oq-type') { if (st.t === d.v) return; if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); st.t = d.v; st.all = false; area.fix(); redraw(cur); const m = cur.el.querySelector('#oqMid'); if (m && !reduce()) m.classList.add('is-swap'); }
      else if (a === 'oq-cat') { st.cat = d.v; pick(); const h = cur.el.querySelector('#oqHint'), t = opCatHint(st.cat); if (h) { h.textContent = t; h.hidden = !t; } }
      else if (a === 'oq-acc') { st.acc = d.v; if (st.t === 'transfer') { area.fix(); area.mid(); } else pick(); }
      else if (a === 'oq-to') { st.to = d.v; pick(); }
      else if (a === 'oq-all') { st.all = true; area.mid(); }
      else if (a === 'oq-day') {
        const t = new Date(Date.now() - (+d.v) * 864e5);
        st.at = d.v === '0' ? '' : toLocalInput(t);
        pick();
        const dt = cur.el.querySelector('.m-oq-date'), s = cur.el.querySelector('#oqDateT'), inp = cur.el.querySelector('#oqDate');
        if (dt) dt.classList.remove('is-on'); if (s) s.textContent = 'Другой день'; if (inp) inp.value = toLocalInput(t).slice(0, 10);
      }
    }
    else if (a === 'oq-acc-pick') {
      const st = cur.oq; if (!st) return;
      const list = data.accounts.filter(x => !x.archived || x.id === st.acc);
      const v = await sheet({ title: st.t === 'in' ? 'На какой счёт' : 'С какого счёта', text: '', buttons: list.map(x => ({ label: x.name, value: x.id, cls: x.id === st.acc ? 'cta' : 'secondary' })) });
      if (!v || top() !== cur) return;
      st.acc = v; const t = cur.el.querySelector('#oqAccT'); if (t) t.textContent = (accById(v) || {}).name || '';
    }
    else if (a === 'oq-date') {
      const st = cur.oq; if (!st) return;
      const v = await datePick((st.at || nowInput()).slice(0, 10), nowInput().slice(0, 10));
      if (v && top() === cur) oqDateSet(cur, v);
    }
    else if (a === 'oq-note') {
      const st = cur.oq, area = cur.el.querySelector('.m-oq'); if (!st || !area) return;
      if (!st.noteOpen && !st.note) { st.noteOpen = true; area.mid(); }
      const n = cur.el.querySelector('#oqNote'); if (n) n.focus();
    }
    else if (a === 'oq-save') { if (cur.oq && !b.classList.contains('is-done')) await oqSave(cur, b); }
    else if (a === 'oq-del') {
      const st = cur.oq;
      if (!st || !st.id || !(await ask('Удалить операцию?', 'Она пропадёт из списка, отчётов и остатков на счетах.', 'Удалить'))) return;
      data.ops = data.ops.filter(o => o.id !== st.id); save();
      stack.forEach(s => { if (s !== cur) s.dirty = true; });
      back(); mToast('Операция удалена');
    }
    else if (a === 'fn-m') { if (d.v <= nowInput().slice(0, 7)) { FN.m = d.v; redraw(cur); } }
    else if (a === 'fn-acc') { FN.tab = 'ops'; FN.acc = d.id; FN.type = ''; FN.om = ''; FN.q = ''; FN.open = false; resetMore('ops'); redraw(cur); cur.el.scrollTop = 0; }
    else if (a === 'fn-open') { FN.open = !FN.open; redraw(cur); }
    else if (a === 'fn-f') { FN[d.k] = d.v; resetMore('ops'); redraw(cur); }
    else if (a === 'fn-reset') { FN.type = ''; FN.acc = ''; FN.om = ''; resetMore('ops'); redraw(cur); }
    else if (a === 'cl-tab') {
      if (CL.tab === d.v) { cur.el.scrollTo({ top: 0, behavior: reduce() ? 'auto' : 'smooth' }); return; }
      const ix = k => CL_TABS.findIndex(t => t[0] === k);
      CL.dir = ''; CL.tab = d.v; redraw(cur);
      const tb = cur.el.querySelector('.m-tabs'); if (tb && cur.el.scrollTop > tb.offsetTop) cur.el.scrollTop = Math.max(0, tb.offsetTop - 70);
    }
    else if (a === 'cl-f') { CL.f = d.v; resetMore('cl'); redraw(cur); }
    else if (a === 'sv-f') { CL.sf = d.v; redraw(cur); }
    else if (a === 'wr-f') { CL.wf = d.v; redraw(cur); }
    else if (a === 'cli-new') push(cliEdit(0));
    else if (a === 'cli-open') push(cliScreen(+d.id));
    else if (a === 'cli-edit') push(cliEdit(+d.id));
    else if (a === 'cli-save') cliSave(+d.id, b);
    else if (a === 'cli-del') await cliDelete(+d.id);
    else if (a === 'cli-import') {
      const n = unlinkedBuyers().length; if (!n) return;
      if (!(await ask(`Добавить в базу: ${plural(n, ['покупатель', 'покупателя', 'покупателей'])}?`, 'Для каждого появится карточка клиента, а его продажи к ней привяжутся.', 'Добавить', false))) return;
      importBuyers();
    }
    else if (a === 'ar-tab') {
      if (AR.tab === d.v) { cur.el.scrollTo({ top: 0, behavior: reduce() ? 'auto' : 'smooth' }); return; }
      AR.dir = ''; AR.tab = d.v; AR.q = ''; redraw(cur);
    }
    else if (a === 'ar-f') { AR.f = d.v; resetMore('ar'); redraw(cur); }
    else if (a === 'tp-f') { AR.tf = d.v; resetMore('tp'); redraw(cur); }
    else if (a === 'tab-build') setTab(2);
    // длинные списки и поиск скупки
    else if (a === 'more') { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); MORE[d.k] = (MORE[d.k] || PAGE) + PAGE; redraw(cur); }
    else if (a === 'bi-f') { BI.f = d.v; BI.open = false; resetMore('bi'); redraw(cur); }
    else if (a === 'bi-filters') { BI.open = !BI.open; redraw(cur); }
    // настройки
    else if (a === 'set-v') { if (setSetting(d.k, d.v)) { if (d.k === 'theme' || d.k === 'accent') mApply(); setDirty(cur); } }
    else if (a === 'set-mfrom') {
      const s = data.settings, today = nowInput().slice(0, 10);
      let go = 'pick';
      if (s.moneyFrom) go = await sheet({ title: 'Начало учёта денег', text: `Сейчас: с ${fmtDay(s.moneyFrom)}. Операции раньше этого дня не попадают в остатки счетов.`, buttons: [{ label: 'Выбрать другой день', value: 'pick', cls: 'cta' }, { label: 'Убрать дату', value: 'del', cls: 'danger-btn' }, { label: 'Отмена', value: null, cls: 'secondary' }] });
      if (go === 'del') { s.moneyFrom = ''; save(); window.render(); }
      else if (go === 'pick') { const v = await datePick(s.moneyFrom || today, today, 'С какого дня считать деньги'); if (v) { s.moneyFrom = v; save(); window.render(); } }
    }
    else if (a === 'set-macc') {
      const s = data.settings;
      const list = data.accounts.filter(x => !x.archived), now = defAcc(d.k);
      const m = MACC.find(x => x[0] === d.k);
      const v = await sheet({ title: m ? m[1] : 'Счёт', body: `<div class="m-sheet-list">${list.map(x => `<button type="button" class="m-row m-opt${x.id === now ? ' is-on' : ''}" data-shv="${esc(x.id)}"><span class="m-row-main"><b>${esc(x.name)}</b><small>${esc(money(accBalance(x.id)))}</small></span><span class="m-radio" aria-hidden="true">${ic('check')}</span></button>`).join('')}</div>`, buttons: [{ label: 'Отмена', value: null, cls: 'secondary' }] });
      if (v) { s.moneyAcc[d.k] = String(v); save(); setDirty(cur); }
    }
    else if (a === 'set-sub') { const f = { opcats: opCatsScreen, rec: recScreen, cats: catsScreen, mine: mineScreen, install: installScreen }[d.v]; if (f) push(f()); }
    else if (a === 'oc-f') { OC.f = d.v; OC.q = ''; resetMore('oc'); redraw(cur); }
    else if (a === 'plat-tap') {
      const i = +d.i, p = platforms()[i]; if (!p) return;
      if (builtinPlat(p.name)) act('plat-edit', { i });
      else { const v = await sheet({ title: p.name || 'Площадка', buttons: [{ label: 'Изменить', value: 'edit', cls: 'cta' }, { label: 'Удалить', value: 'del', cls: 'danger-btn' }, { label: 'Отмена', value: null, cls: 'secondary' }] }); if (v) act(v === 'edit' ? 'plat-edit' : 'plat-del', { i }); }
      setDirty(cur, true);
    }
    else if (a === 'cat-tap') {
      const i = +d.i, c = cats()[i]; if (!c) return;
      const n = cats().length;
      const v = await sheet({ title: c.name || 'Категория', buttons: [{ label: 'Изменить', value: 'cat-edit', cls: 'cta' }].concat(i > 0 ? [{ label: 'Поднять выше', value: 'cat-up' }] : [], i < n - 1 ? [{ label: 'Опустить ниже', value: 'cat-down' }] : [], [{ label: 'Удалить', value: 'cat-del', cls: 'danger-btn' }, { label: 'Отмена', value: null, cls: 'secondary' }]) });
      if (v) { act(v, { i }); setDirty(cur, true); }
    }
    else if (a === 'my-tap') { act('my-del', { id: d.id }); setDirty(cur, true); }
    else if (a === 'int-open') push(intScreen(d.v));
    else if (a === 'sync-setup') push(syncSetupScreen());
    else if (a === 'inst-tab') { if (cur.setP) { cur.setP(d.v); redraw(cur); } }
    else if (a === 'set-page') push(setPageScreen(d.p));
    else if (a === 'fb') { if (window.OCFeedback) { const t = document.createElement('button'); t.setAttribute('data-fb-open', ''); document.body.appendChild(t); t.click(); t.remove(); } }
    else if (a === 'tour') push(tourScreen(0));
    else if (a === 'tour-next') { const i = +d.i + 1; if (i < TOUR.length) { push(tourScreen(i)); } else tourEndAll(); }
    else if (a === 'demo-exit') act('demo-exit');
    // первый запуск
    else if (a === 'first') push(firstScreen());
    else if (a === 'first-new') push(companyStep());
    else if (a === 'first-name') { const v = ($m('fcName') || {}).value || ''; if (!v.trim()) return mToast('Напишите название — его можно поменять потом'); data.settings.companyName = v.trim(); onb = { done: true, step: 0 }; onbSave(); save(); push(tourScreen(0)); }
    else if (a === 'first-sync' || a === 'connect') push(connectScreen());
    else if (a === 'pair-paste') { try { const t = await navigator.clipboard.readText(); const f = $m('pairIn'); if (f) f.value = t; if (!parsePair(t)) mToast('В буфере нет кода — скопируйте его на компьютере'); } catch (err) { mToast('Не получилось прочитать буфер — вставьте код в поле вручную'); } }
    else if (a === 'pair-go') { const f = $m('pairIn'); if (f) f.blur(); openPair(parsePair(f ? f.value : '')); }
    else if (a === 'pair-how') { const st = cur.pair; if (st && !st.busy) { st.how = d.v; st.err = ''; redraw(cur); } }
    else if (a === 'pair-yes') { if (cur.pair) await pairConnect(cur.pair); }
    else if (a === 'pair-copy') { if (cur.pair) mToast(await copyText(cur.pair.p.raw) ? 'Код скопирован. Откройте приложение со значка и вставьте его' : 'Не получилось скопировать код'); }
    else if (a === 'pair-no') { back(); mToast('Не подключено. Всё осталось как было'); }
    else if (a === 'first-demo') { tourState.done = true; try { localStorage.setItem(STORAGE_KEY + '_tour', JSON.stringify(tourState)); } catch (err) {} loadDemo(); setTab(0); }
    // PIN
    else if (a === 'pin') lockKey(d.k);
    else if (a === 'pin-forgot') lockForgot();
    else if (a === 'bio') bioUnlock(false);
    // пошаговая форма
    else if (a === 'wiz-opt') { const w = cur.wiz; if (!w) return; setVal(w.cur, d.v); b.parentElement.querySelectorAll('.m-tile').forEach(x => x.classList.toggle('is-on', x === b)); setTimeout(() => wizNext(cur), reduce() ? 0 : 160); }
    else if (a === 'wiz-next') wizNext(cur);
    else if (a === 'wiz-edit') { const w = cur.wiz; const steps = wizSteps(w.info); const it = w.info.items[+d.k]; w.step = steps.indexOf(it); w.fromReview = true; wizDraw(cur); }
    else if (a === 'wiz-now') { const w = cur.wiz; setVal(w.cur, nowInput()); wizNext(cur); }
    else if (a === 'wiz-clear') { const w = cur.wiz; setVal(w.cur, ''); wizNext(cur); }
    else if (a === 'wiz-save') { const w = cur.wiz; if (w) { b.classList.add('is-loading'); w.info.primary.click(); setTimeout(() => b.classList.remove('is-loading'), 600); } }
    else if (a === 'wiz-foot') { const w = cur.wiz; const x = w && w.foot && w.foot[+d.i]; if (x) x.click(); }
    else if (a === 'wiz-full') { cur.wiz = null; cur.el.querySelector('.m-wiz').hidden = true; cur.el.querySelector('.m-host').hidden = false; }
    else if (a === 'pad') { const area = cur.el.querySelector('.m-wiz, .m-oq'); if (area && area.padPress) area.padPress(d.k); }
  });
  // день операции в быстрой записи. Время: у новой записи — текущее (встанет в списке дня по порядку),
  // у исправляемой — её прежнее; «сегодня» у новой записи — пусто, время возьмётся в момент записи
  function oqDateSet(cur, val) {
    const st = cur && cur.oq; if (!st || !/^\d{4}-\d\d-\d\d$/.test(val || '')) return;
    const now = nowInput(), today = now.slice(0, 10), v = val > today ? today : val;
    const time = st.id && st.at ? String(st.at).slice(10) : now.slice(10);
    st.at = v === today && !st.id ? '' : v + time;
    const s = cur.el.querySelector('#oqDateT'), area = cur.el.querySelector('.m-oq');
    if (s && area && area.dayTxt) s.textContent = area.dayTxt();
    const b = cur.el.querySelector('.m-oq-date'); if (b && !reduce()) { b.classList.remove('is-bump'); void b.offsetWidth; b.classList.add('is-bump'); }
  }
  document.addEventListener('input', e => {
    const t = e.target, cur = top();
    const put = (sel, html) => { const l = cur.el.querySelector(sel); if (l) swap(l, html); };
    if (t.id === 'tpQ') { TP.q = t.value; resetMore('tpb'); put('#tpList', tplPickList()); }
    else if (t.id === 'orQ') { OR.q = t.value; resetMore('or'); put('#orList', ordersList()); }
    else if (t.id === 'biQ') { BI.q = t.value; resetMore('bi'); put('#biList', buyinList()); }
    else if (t.id === 'mvQ') { MV.q = t.value; resetMore('mv'); put('#mvList', movesList()); }
    else if (t.id === 'svQ') { CL.sq = t.value; resetMore('sv'); put('#svList', serviceList()); }
    else if (t.id === 'wrQ') { CL.wq = t.value; resetMore('wr'); put('#wrList', warrantyList()); }
    else if (t.id === 'arQ') { AR.q = t.value; resetMore('ar'); resetMore('tp'); put('#arList', arList()); }
    else if (t.id === 'slQ') { SL.q = t.value; resetMore('sl'); resetMore('ret'); const l = cur.el.querySelector('#slList'), tmp = document.createElement('div'); tmp.innerHTML = salesScreen().html(); const nl = tmp.querySelector('#slList'); if (l && nl) swap(l, nl.innerHTML); }
    else if (t.id === 'stQ') { ST.q = t.value; resetMore('st'); const l = cur.el.querySelector('#stList'); if (l) swap(l, stockList()); }
    else if (t.id === 'stfQ') { STF.q = t.value; resetMore('stf'); const l = cur.el.querySelector('#stfList'); if (l) swap(l, staffList()); }
    else if (t.id === 'clQ') { CL.q = t.value; resetMore('cl'); const l = cur.el.querySelector('#clList'); if (l) swap(l, clientsList()); }
    else if (t.id === 'fnQ') { FN.q = t.value; resetMore('ops'); put('#fnList', opsList()); put('#fnSum', opsSum()); }
    else if (t.id === 'ocQ') { OC.q = t.value; resetMore('oc'); put('#ocList', ocList()); }
    else if (t.id === 'ctQ') { CT.q = t.value; put('#ctList', catsList()); }
    else if (t.id === 'oqNote' && cur.oq) cur.oq.note = t.value;
    else if (t.dataset.actInput === 'wiz-text' && cur.wiz) setVal(cur.wiz.cur, t.value);
    else if (t.dataset.actInput === 'fl') flowInput(cur, t);
  });
  document.addEventListener('change', e => {
    const t = e.target, cur = top();
    if (t.dataset.actInput === 'dark') { data.settings.theme = t.checked ? 'dark' : 'light'; persist(); mApply(); }
    else if (t.dataset.actInput === 'wiz-date' && cur.wiz) setVal(cur.wiz.cur, t.value);
    else if (t.dataset.actInput === 'wiz-check' && cur.wiz) { const it = cur.wiz.info.items[+t.dataset.k]; if (it) setVal(it, t.checked); }
    else if (t.dataset.actInput === 'fl' && (t.type === 'checkbox' || t.type === 'datetime-local')) flowInput(cur, t);
    else if (t.dataset.actInput === 'bio') { const on = t.checked; t.checked = !on; act(on ? 'bio-on' : 'bio-off'); setTimeout(() => { if (top() === cur) redraw(cur); }, 400); }
    // настройки: app.js уже сохранил значение (data-setting, data-tax, data-shopshare, #myLoc) — показываем новое
    else if (cur && cur.set && !cur.static && (t.dataset.setting || t.dataset.tax != null || t.dataset.shopshare != null || t.id === 'myLoc')) {
      if (t.dataset.setting === 'theme' || t.dataset.setting === 'accent') mApply();
      later(() => { if (top() === cur) setDirty(cur); });
    }
  });
  document.addEventListener('keydown', e => {
    const cur = top();
    if (e.key === 'Enter' && e.target.dataset && e.target.dataset.actInput === 'wiz-text' && e.target.tagName === 'INPUT') { e.preventDefault(); wizNext(cur); }
    // Enter в поле сценария: к следующему полю шага, с последнего — «Дальше»
    if (e.key === 'Enter' && e.target.dataset && e.target.dataset.actInput === 'fl' && e.target.tagName === 'INPUT' && e.target.type !== 'search') {
      e.preventDefault();
      const all = [...cur.el.querySelectorAll('.m-flow-body .m-input')], i = all.indexOf(e.target);
      if (all[i + 1]) all[i + 1].focus(); else { e.target.blur(); flowNext(cur); }
    }
    // быстрая запись: цифры с клавиатуры (планшет с клавиатурой), Enter — записать; в поле комментария Enter убирает клавиатуру
    if (cur && cur.oq) {
      if (e.target.id === 'oqNote') { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } }
      else if (!e.target.closest('input, textarea') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const area = cur.el.querySelector('.m-oq');
        if (area && area.padPress) {
          if (/^[0-9]$/.test(e.key)) area.padPress(e.key); else if (e.key === 'Backspace') area.padPress('del'); else if (e.key === ',' || e.key === '.') area.padPress(',');
          else if (e.key === 'Enter') { const b = cur.el.querySelector('#oqSave'); if (b) { e.preventDefault(); b.click(); } }
        }
      }
    }
    if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.dataset && (e.target.dataset.setting || e.target.dataset.tax != null)) { e.preventDefault(); e.target.blur(); }
    if (e.key === 'Enter' && e.target.id === 'fcName') { e.preventDefault(); const b = document.querySelector('[data-act="first-name"]'); if (b) b.click(); }
    if (cur && cur.wiz && cur.wiz.step >= 0 && cur.wiz.cur && cur.wiz.cur.kind === 'num' && !e.target.closest('input, textarea')) {
      const area = cur.el.querySelector('.m-wiz');
      if (/^[0-9]$/.test(e.key)) area.padPress(e.key); else if (e.key === 'Backspace') area.padPress('del'); else if (e.key === ',' || e.key === '.') area.padPress(','); else if (e.key === 'Enter') wizNext(cur);
    }
  });

  /* ---------- запуск ---------- */
  mApply();
  renderNav();
  const pairHash = location.hash; // ссылка из QR-кода компьютера: …/mobile.html#pair=… — читаем до того, как адрес очистится
  try { history.replaceState({ m: 1 }, '', location.pathname + location.search); } catch (e) {}
  setTab(0, true);
  if (!onb.done && !hasLocalData()) push(firstScreen());
  if (data.settings.pinHash) lockApp();
  if (/pair=/.test(pairHash)) openPairLink(pairHash);
  if (corruptNotice) mToast('Данные были повреждены — копия сохранена, приложение запущено с чистого листа');
  // для проверок и снимков: ?still=1 — без анимаций, чтобы снимок не попадал на середину перехода
  if (new URLSearchParams(location.search).get('still')) { const st = document.createElement('style'); st.textContent = '*,*::before,*::after{transition:none!important;animation-duration:0s!important;animation-delay:0s!important}'; document.head.appendChild(st); }
  window.__m = { stack, push, setTab, goRoute, openInbox, act, sale: id => openBuild(id), screens: { financeScreen, clientsScreen, staffScreen, articlesScreen, settingsScreen, setPageScreen, firstScreen, tourScreen } };
})();
