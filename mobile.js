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
  function sheet({ title = '', text = '', buttons }) {
    return new Promise(resolve => {
      const root = $m('sheetRoot'), back = document.activeElement, long = !title && String(text).length > 70;
      root.innerHTML = `<div class="m-scrim" data-sh="-1"></div>
        <div class="m-sheet" role="alertdialog" aria-modal="true" aria-labelledby="mShT">
          ${title ? `<h2 id="mShT">${esc(title)}</h2><p>${esc(text)}</p>` : long ? `<p id="mShT" class="m-sheet-text">${esc(text)}</p>` : `<h2 id="mShT">${esc(text)}</h2><p></p>`}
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
        const b = e.target.closest('[data-sh]');
        if (!b) return;
        const i = +b.dataset.sh;
        close(i < 0 ? null : buttons[i].value);
      };
    });
  }
  const sheetOpen = () => !!$m('sheetRoot').querySelector('.m-sheet.is-open');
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
    mountingRoot = !!scr.root;
    try { scr.el.innerHTML = scr.html(); } finally { mountingRoot = false; }
    wireHead(scr);
    fitAll(scr.el);
    if (scr.after) scr.after(scr);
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
    setTimeout(gone, 420);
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
  const noBreakNums = s => String(s).replace(/\+?\d[\d \-()]{6,}\d/g, m => m.replace(/ /g, ' ').replace(/-/g, '‑'));
  function row({ icon = '', title, sub = '', meta = '', end = null, endSub = '', bad = false, count = null, act = '', args = {}, unread = false, chevron = true, dim = false }) {
    const tag = act ? 'button' : 'div';
    sub = noBreakNums(sub);
    return `<${tag} class="m-row${icon ? ' has-ic' : ''}"${act ? ' type="button"' : ''}${attrs(act, args)}>
      ${icon ? `<span class="m-row-ic">${icon}</span>` : ''}
      <span class="m-row-main"><b${dim ? ' class="is-empty"' : ''}>${unread ? '<i class="m-unread" aria-label="Новое"></i>' : ''}${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}${meta ? `<small class="m-row-meta">${esc(meta)}</small>` : ''}</span>
      ${end != null ? `<span class="m-row-end${bad ? ' is-bad' : ''}"><b>${esc(end)}</b>${endSub ? `<small>${esc(endSub)}</small>` : ''}</span>` : ''}
      ${count != null ? `<em class="m-count">${esc(String(count))}</em>` : ''}
      ${act && chevron ? chev() : ''}</${tag}>`;
  }
  const empty = (icon, title, text, btn = '') => `<div class="m-empty">${ic(icon)}<b>${esc(title)}</b><p>${esc(text)}</p>${btn}</div>`;
  const tile = (icon, title, sub, act, args, extra = '') => `<button class="m-tile${extra}" type="button"${attrs(act, args)}>${ic(icon)}<span><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span></button>`;
  /* вкладки раздела: key — что хранит выбор в ui экрана */
  const tabs = (list, cur, act) => `<div class="m-tabs" style="--n:${list.length};--i:${Math.max(0, list.findIndex(t => t[0] === cur))}">${list.map(([k, t]) => `<button type="button" class="${k === cur ? 'is-on' : ''}" data-act="${act}" data-v="${esc(k)}">${esc(t)}</button>`).join('')}</div>`;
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
  const boxTitle = box => { const h = box.querySelector('.modal-head h2, h2, .picker-head b, .picker h3, h3'); return h ? h.textContent.trim() : ''; };

  function openHost(h, box) {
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
    if (h.id === 'modalRoot') wizStart(scr, box);
    later(() => { const f = box.querySelector('input:not([type=hidden]):not([type=checkbox]), textarea'); if (f && !scr.wiz && !box.querySelector('.detail-list')) f.focus({ preventScroll: true }); });
  }
  function refreshHost(h, box) {
    const t = boxTitle(box);
    const el = h.scr.el.querySelector('.m-head-title');
    if (el && t && el.textContent !== t) el.textContent = t;
    if (h.id === 'modalRoot') {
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
  const inHidden = (el, box) => { for (let n = el; n && n !== box; n = n.parentElement) if (n.hidden || n.style.display === 'none' || n.classList.contains('m-hid')) return true; return false; };
  function fieldInfo(f, box) {
    const lab = f.querySelector(':scope > label, label');
    const name = lab ? lab.textContent.replace(/\s+/g, ' ').trim() : '';
    const date = f.querySelector('input[type=hidden] + .date-btn');
    if (date) { const inp = $m(date.dataset.for); return inp ? { kind: 'date', el: inp, btn: date, name, key: inp.id } : null; }
    const ctrls = [...f.querySelectorAll('input:not([type=hidden]), select, textarea')].filter(c => !inHidden(c, box) || c.tagName === 'SELECT');
    if (ctrls.length !== 1) return ctrls.length ? 'complex' : null;
    const c = ctrls[0];
    if (c.type === 'file' || c.type === 'radio') return 'complex';
    const key = c.id || name;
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
  function wizScan(box) {
    const parts = [...box.querySelectorAll('.field, .seg, .switch-row')].filter(f => !inHidden(f, box) && !f.parentElement.closest('.field, .seg, .switch-row'));
    if (!parts.length) return null;
    const items = [];
    for (const f of parts) {
      if (f.matches('.seg')) {
        const opts = [...f.querySelectorAll('button[data-action]')];
        if (opts.length < 2) return null;
        const prev = f.previousElementSibling;
        items.push({ kind: 'seg', el: f, opts, key: 'seg' + items.length, name: f.getAttribute('aria-label') || (prev && prev.matches('label, small, .m-gh') ? prev.textContent.trim() : '') || 'Выберите вариант' });
      } else if (f.matches('.switch-row')) {
        const c = f.querySelector('input[type=checkbox]');
        if (!c) return null;
        items.push({ kind: 'check', el: c, key: c.id || c.dataset.setting || 'chk' + items.length, name: (f.querySelector('b') || f).textContent.replace(/\s+/g, ' ').trim() });
      } else { const it = fieldInfo(f, box); if (it === 'complex') return null; if (it) items.push(it); }
    }
    const extra = [...box.querySelectorAll('[data-action]')].filter(b => !b.closest('.m-foot, .btn-row, .modal-head, .m-more, .dialog-actions, .seg') && b.dataset.action !== 'date-open' && !inHidden(b, box));
    const helpers = extra.filter(b => b.closest(HELPER));
    if (extra.length > helpers.length || box.querySelector('table, [data-inv], #biRows, .m-rows button, .picker, .gen-list')) return null;
    const primary = [...box.querySelectorAll('.m-foot .cta, .btn-row .cta, button.cta')].find(b => !inHidden(b, box));
    if (!primary || !items.some(i => i.kind !== 'check' && i.kind !== 'seg') || items.length > 16) return null;
    return { items, primary, helpers };
  }
  const valText = it => {
    if (it.kind === 'seg') { const o = it.opts.find(b => b.matches('.active, .on, [aria-pressed="true"]')); return o ? o.textContent.trim() : ''; }
    if (it.kind === 'select') { const o = it.el.selectedOptions[0]; return o ? o.text.trim() : ''; }
    if (it.kind === 'date') return it.el.value ? (it.btn.querySelector('span') || it.btn).textContent.trim() : '';
    if (it.kind === 'check') return it.el.checked ? 'Да' : 'Нет';
    return String(it.el.value || '').trim();
  };
  const unitOf = name => (/₽|руб|цена|стоимост|сумм|оклад|комисси|доставк|закупк|выкуп/i.test(name) && !/%/.test(name) ? '₽' : /%/.test(name) ? '%' : /шт|колич|остаток|в партии/i.test(name) ? 'шт.' : '');
  const cleanName = n => n.replace(/,\s*(₽|%|шт\.?)\s*$/i, '').replace(/\s*(\(|—\s*|-\s*)(необязательно|по желанию)\)?\s*$/i, '').trim();
  function setVal(it, v) {
    if (it.kind === 'seg') { const o = it.opts[+v]; if (o && !o.matches('.active, .on')) o.click(); return; }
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
    scr.wiz = { box, step: edit ? -1 : 0, edit, back: [] };
    area.hidden = false; hostEl.hidden = true;
    wizDraw(scr);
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
  function wizDraw(scr) {
    const w = scr.wiz, info = wizScan(w.box), area = scr.el.querySelector('.m-wiz');
    if (!info) return;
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
    const next = `<button class="m-btn m-btn--primary" type="button" data-act="wiz-next">${w.fromReview ? 'Готово' : 'Дальше'}</button>`;
    const prog = `<div class="m-progress m-wiz-prog" aria-hidden="true">${Array.from({ length: n + 1 }, (_, k) => `<i class="${k <= i ? 'is-done' : ''}"></i>`).join('')}</div>`;
    const stepTxt = `Шаг ${i + 1} из ${n}`;
    const qBlock = `<div class="m-board"><div class="m-board-q">${esc(q)}</div><div class="m-board-hint">${stepTxt}</div></div>`;
    if (it.kind === 'seg') {
      return `<div class="m-step">${prog}<div class="m-step-main">${qBlock}<div class="m-tiles m-wiz-tiles">${it.opts.map((o, k) => `<button type="button" class="m-tile is-opt${o.matches('.active, .on') ? ' is-on' : ''}" data-act="wiz-opt" data-v="${k}"><span><b>${esc(o.textContent.trim())}</b></span></button>`).join('')}</div></div><div class="m-step-foot">${next}</div></div>`;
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
    const rows = info.items.map((it, k) => {
      if (it.kind === 'check') return `<label class="m-toggle"><span class="m-row-main"><b>${esc(cleanName(it.name))}</b></span><input type="checkbox" data-act-input="wiz-check" data-k="${k}"${it.el.checked ? ' checked' : ''}${it.el.disabled ? ' disabled' : ''}><span class="m-switch"></span></label>`;
      const v = valText(it), unit = unitOf(it.name), none = !v || /^—.*—$/.test(v); // «— не выбрана —» из списка — тоже пусто
      return row({ title: none ? (v ? v.replace(/^—\s*|\s*—$/g, '') : 'не указано') : it.kind === 'num' && unit && !/₽|%|шт/.test(v) ? `${fmtNum(v)} ${unit}` : v, dim: none, sub: cleanName(it.name), act: 'wiz-edit', args: { k } });
    }).join('');
    // итоги и подсказки окна (себестоимость за штуку, прибыль и т. п.) — текстом
    const sums = [...w.box.querySelectorAll('.m-foot .m-sum, .m-calc, .m-figs, .unit-preview, .sale-preview, .m-lines, .preview')].filter(e => !inHidden(e, w.box) && e.textContent.trim())
      .map(e => `<p class="m-wiz-sum">${esc(e.innerText.replace(/\s*\n\s*/g, ' · ').trim())}</p>`).join('');
    const foot = [...w.box.querySelectorAll('.m-foot button, .btn-row button')].filter(b => !inHidden(b, w.box) && b !== info.primary && !/^(Отмена|Закрыть)$/i.test(b.textContent.trim())).concat(info.helpers || []);
    const btn = (b, i) => `<button class="m-btn ${b.matches(DANGER) ? 'm-btn--danger' : 'm-btn--soft'}" type="button" data-act="wiz-foot" data-i="${i}">${esc(b.textContent.trim())}</button>`;
    w.foot = foot;
    // пояснение к кнопке-подсказке (например, «Платите по займу?…») — текстом над кнопками
    const hp = (info.helpers || [])[0], hpBox = hp && hp.closest(HELPER);
    const hint = hpBox ? (() => { const c = hpBox.cloneNode(true); c.querySelectorAll('button, [data-action]').forEach(n => n.remove()); return c.textContent.replace(/\s+/g, ' ').trim(); })() : '';
    return `<div class="m-body has-dock">${titleBlock(w.edit ? boxTitle(w.box) : 'Проверьте и сохраните', w.edit ? 'Нажмите на строку, чтобы изменить' : boxTitle(w.box))}
      <div class="m-plate m-review">${rows}</div>${sums ? `<div class="m-plate pad">${sums}</div>` : ''}${hint ? `<p class="m-note">${esc(hint)}</p>` : ''}
      ${foot.length ? `<div class="m-btns m-wiz-more">${foot.map(btn).join('')}</div>` : ''}
      <button class="m-link m-wiz-full" type="button" data-act="wiz-full">Показать всю форму целиком</button></div>
      <div class="m-dock"><button class="m-btn m-btn--primary" type="button" data-act="wiz-save">${esc(info.primary.textContent.trim() || 'Сохранить')}</button></div>`;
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
    if (w.fromReview) { w.fromReview = false; w.step = -1; return wizDraw(scr); }
    w.step++;
    wizDraw(scr);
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
    scr.stepBack = () => { if (f.done || !f.trail.length) return false; f.i = f.trail.pop(); f.fromReview = false; flowDraw(scr, true); return true; };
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
      const next = val(s.noNext, f.st) ? '' : `<div class="m-step-foot"><button class="m-btn m-btn--primary" type="button" data-act="fl-next">${f.fromReview ? 'Готово' : 'Дальше'}</button></div>`;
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
        <div class="m-dock"><button class="m-btn m-btn--primary" type="button" data-act="fl-save">${esc(val(def.saveLabel, f.st) || 'Сохранить')}</button></div>`;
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
          input: (k, t, s, area) => { st.q = t.value; area.querySelector('#flList').innerHTML = listHtml(); },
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
            if (k === 'q') { st.q = t.value; area.querySelector('#flList').innerHTML = listHtml(); }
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
            if (k === 'q') { st.q = t.value; area.querySelector('#flList').innerHTML = listHtml(); }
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
  const OWN_DESK = ['stock-add', 'stock-edit', 'mv-new', 'df-new', 'pend-open', 'pend-all', 'wh-writeoff', 'wh-inventory', 'wh-move', 'bi-new', 'bi-open', 'bi-reopen', 'bik-new-pc', 'bik-new-parts', 'bik-new-trade'];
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
      soft: scr => { const l = scr.el.querySelector('#stList'); if (l) l.innerHTML = stockList(); }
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
    const or = ([a, o, p]) => row({ icon: ic('cart'), title: `${p}, № ${o.id}`, sub: orderTitle(o), end: money(o.total), act: 'desk', args: { a, id: o.id } });
    return gap() + (list.length ? paged('or', list, or) : plate(empty('search', 'Ничего не найдено', 'Измените поиск.')));
  }

  /* =====================================================================================
     ПРОДАЖИ: этапы, продажа, заказы площадок, возвраты
     ===================================================================================== */
  const SL = { stage: '' };
  const STAGES = [['Черновик', 'Собраны'], ['В продаже', 'В продаже'], ['В доставке', 'В доставке'], ['Продан', 'Проданы'], ['Отменён', 'Отменены'], ['ret', 'Возвраты']];
  function salesScreen() {
    return {
      nav: true,
      html() {
        const cnt = s => (s === 'ret' ? returnsState.list.length + data.builds.filter(b => b.ret).length : data.builds.filter(b => b.status === s).length);
        if (!SL.stage) SL.stage = (STAGES.find(([s]) => s !== 'Продан' && s !== 'Отменён' && s !== 'ret' && cnt(s)) || STAGES[3])[0];
        const ordersN = marketPending().length + ozonPending().length + wbPending().length + avPending().length;
        let list;
        if (SL.stage === 'ret') list = retBody();
        else {
          const q = normQ(SL.q || '');
          const bs = data.builds.filter(b => b.status === SL.stage && (!q || normQ([b.name, b.buyer, b.platform, b.market && b.market.orderId, b.ozon && b.ozon.postingId, b.wb && b.wb.orderId].filter(Boolean).join(' ')).includes(q))).sort((a, z) => (z.mv || z.id) - (a.mv || a.id));
          const slRow = b => row({ icon: ic(b.kind === 'parts' ? 'box' : 'tower'), title: b.name, sub: [b.platform, b.buyer, b.status === 'Продан' ? dayOf(saleDate(b)) : '', b.market ? 'Маркет № ' + b.market.orderId : b.ozon ? 'Ozon № ' + b.ozon.postingId : b.wb ? 'WB № ' + b.wb.orderId : ''].filter(Boolean).join(', '),
            end: b.status === 'Продан' ? money(profit(b)) : b.sale ? money(b.sale) : money(b.cost), endSub: b.status === 'Продан' ? 'прибыль' : b.sale ? 'цена' : 'себестоимость', bad: b.status === 'Продан' && profit(b) < 0, act: 'build', args: { id: b.id } });
          list = bs.length ? paged('sl:' + SL.stage, bs, slRow)
            : plate(SL.q ? empty('search', 'Ничего не найдено', 'Измените запрос или этап.') : empty('tag', 'Здесь пусто', SL.stage === 'Черновик' ? 'Соберите компьютер в разделе «Сборка» — он появится здесь.' : 'На этом этапе сейчас ничего нет.'));
        }
        const stName = (STAGES.find(([s]) => s === SL.stage) || [, ''])[1];
        // этапы — кнопкой слева от поиска, как фильтры склада; выбранный этап виден строкой под поиском
        const panel = SL.open ? `<div class="m-filter-panel">${chips(STAGES.map(([s, t]) => [s, t, cnt(s)]), SL.stage, 'sl-stage')}</div>`
          : `<div class="m-filter-now"><span>Этап: <b>${esc(stName)}</b>, ${cnt(SL.stage)}</span><button type="button" data-act="sl-open">Сменить</button></div>`;
        return rootHead('Продажи') + `<div class="m-body">${titleBlock('Продажи', plural(data.builds.filter(b => ['Черновик', 'В продаже', 'В доставке'].includes(b.status)).length, ['сборка в работе', 'сборки в работе', 'сборок в работе']))}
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
     ФИНАНСЫ: счета, операции, отчёты, займы
     ===================================================================================== */
  const FN = { tab: 'overview', q: '' };
  function financeScreen() {
    return {
      nav: true,
      html() {
        const t = [['overview', 'Обзор'], ['ops', 'Операции'], ['reports', 'Отчёты'], ['debts', 'Займы']];
        const body = FN.tab === 'ops' ? opsBody() : FN.tab === 'reports' ? reportsBody() : FN.tab === 'debts' ? debtsBody() : finOverview();
        return head({ back: true, title: 'Финансы', right: bellHtml() }) + `<div class="m-body">${titleBlock('Финансы', 'Деньги на счетах: ' + money(cashTotal(null, allOps())))}${tabs(t, FN.tab, 'fn-tab')}${gap()}${body}</div>`;
      },
      after: scr => { if (FN.tab === 'reports') wireReport(scr); }
    };
  }
  function finOverview() {
    const ops = allOps(), pend = pendingBuys();
    const accs = data.accounts.filter(a => !a.archived).map(a => row({ icon: ic(a.kind === 'cash' ? 'wallet' : 'database'), title: a.name, end: money(accBalance(a.id, null, ops)), bad: accBalance(a.id, null, ops) < 0, act: 'desk', args: { a: 'acc-edit', id: a.id } })).join('');
    return `<div class="m-acts4 is-three">${quick('minus', 'Расход', 'desk', { a: 'op-new', type: 'out' })}${quick('plus', 'Доход', 'desk', { a: 'op-new', type: 'in' })}${quick('arrowRight', 'Перевод', 'desk', { a: 'op-new', type: 'transfer' }, 'Перевод между счетами')}</div>
      ${pend.length ? gap() + plate(row({ icon: ic('alert'), title: 'Закупки без счёта оплаты', sub: 'Укажите, с какого счёта платили', count: pend.length, act: 'desk', args: { a: 'pend-all' } })) : ''}
      ${label('Счета', '<button type="button" data-act="desk" data-a="acc-edit" data-id="">Добавить</button>')}${plate(accs)}
      ${label('Последние операции', '<button type="button" data-act="fn-tab" data-v="ops">Все</button>')}${plate(ops.slice(0, 6).map(opRow).join('') || empty('wallet', 'Операций пока нет', 'Расходы, доходы и переводы появятся здесь. Продажи и закупки попадают сюда сами.'))}`;
  }
  function opRow(o) {
    const sign = o.type === 'in' ? '+' : o.type === 'out' ? '−' : '';
    const title = o.type === 'transfer' ? `Перевод: ${(accById(o.acc) || {}).name || '?'} → ${(accById(o.toAcc) || {}).name || '?'}` : catById(o.cat).name;
    return row({ title, sub: [o.party, o.note].filter(Boolean).join(', ') || (accById(o.acc) || {}).name || '', meta: dayOf(o.at), end: sign + money(o.amount), bad: o.type === 'out', act: 'desk', args: { a: 'op-open', id: o.id } });
  }
  function opsBody() {
    const q = FN.q.trim().toLowerCase();
    const list = allOps().filter(o => !q || [o.note, o.party, o.type === 'transfer' ? 'перевод' : catById(o.cat).name, (accById(o.acc) || {}).name, Math.round(o.amount)].join(' ').toLowerCase().includes(q));
    let html = '', last = '';
    const chunks = [];
    const pg = page('ops', list);
    pg.items.forEach(o => { const d = String(o.at).slice(0, 10); if (d !== last) { if (html) chunks.push(html); html = ''; last = d; chunks.push(label(fmtDay(o.at))); } html += opRow(o); if (html.length > 0) { chunks.push(plate(html)); html = ''; } });
    // соседние строки одного дня — в одной плашке
    const merged = chunks.join('').replace(/<\/div><div class="m-plate">/g, '');
    return `${search('fnQ', FN.q, 'Статья, контрагент, заметка, сумма')}<div id="fnList">${merged ? merged + moreBtn('ops', pg.rest) : gap() + plate(empty('search', 'Операций не найдено', 'Измените поиск.'))}</div>`;
  }
  function reportsBody() {
    // отчёты — те же, что на компьютере (прибыль, баланс, налоги): берём готовую разметку и оформляем под телефон
    let html = '';
    try { html = finReportsView(); } catch (e) { console.error(e); }
    return `<div class="m-desk m-report">${html}</div>`;
  }
  function wireReport() { /* кнопки отчёта (период, вид) — это действия app.js; после них он зовёт render() */ }
  function debtsBody() {
    const open = data.debts.filter(d => !d.closedAt), closed = data.debts.filter(d => d.closedAt);
    const dr = d => { const info = debtDueInfo(d); return row({ icon: ic('clock'), title: d.name, sub: d.dueAt ? info.text : 'без срока', end: money(debtNow(d).owed), endSub: 'осталось', bad: info.overdue, act: 'desk', args: { a: 'debt-details', id: d.id } }); };
    return `<div class="m-acts4 is-one">${quick('plus', 'Новый займ или инвестиция', 'desk', { a: 'debt-open', id: '' })}</div>
      ${label('Открытые', `<small>${open.length}</small>`)}${plate(open.map(dr).join('') || empty('clock', 'Открытых займов нет', 'Займы и инвестиции с графиком возврата появятся здесь.'))}
      ${closed.length ? label('Закрытые') + plate(closed.map(dr).join('')) : ''}`;
  }

  /* =====================================================================================
     КЛИЕНТЫ: база, сервис, гарантия
     ===================================================================================== */
  const CL = { tab: 'clients', q: '' };
  function clientsScreen() {
    return {
      nav: true,
      html() {
        const t = [['clients', 'Клиенты'], ['service', 'Сервис'], ['warranty', 'Гарантия']];
        const body = CL.tab === 'service' ? serviceBody() : CL.tab === 'warranty' ? warrantyBody() : clientsBody();
        return head({ back: true, title: 'Клиенты', right: bellHtml() }) + `<div class="m-body">${titleBlock('Клиенты', plural(data.clients.length, ['клиент', 'клиента', 'клиентов']))}${tabs(t, CL.tab, 'cl-tab')}${gap()}${body}</div>`;
      },
      soft: scr => { const l = scr.el.querySelector('#clList'); if (l) l.innerHTML = clientsList(); }
    };
  }
  function clientsBody() {
    return `<div class="m-acts4 is-two">${quick('plus', 'Новый клиент', 'desk', { a: 'cli-new' })}${quick('wrench', 'В ремонт', 'desk', { a: 'sv-new' }, 'Принять в ремонт')}</div>${gap()}
      ${search('clQ', CL.q, 'Имя, телефон, почта')}<div id="clList">${clientsList()}</div>`;
  }
  function clientsList() {
    const q = CL.q.trim().toLowerCase();
    const list = data.clients.filter(c => !q || [c.name, c.phone, c.email].join(' ').toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    const bought = c => data.builds.filter(b => b.clientId === c.id && isSold(b));
    const cr = c => { const bs = bought(c); return row({ title: c.name || 'Без имени', sub: c.phone || c.email || '', end: bs.length ? money(sum(bs, b => b.sale)) : null, endSub: bs.length ? plural(bs.length, ['покупка', 'покупки', 'покупок']) : '', act: 'desk', args: { a: 'cli-open', id: c.id } }); };
    return gap() + (list.length ? paged('cl', list, cr)
      : plate(empty('users', q ? 'Никого не нашли' : 'Клиентов пока нет', q ? 'Измените поиск.' : 'Покупатели добавляются сами при продаже с указанием имени, или вручную.')));
  }
  function serviceBody() {
    return `<div class="m-acts4 is-one">${quick('plus', 'Принять в ремонт', 'desk', { a: 'sv-new' }, 'Принять в ремонт: гарантия или платно')}</div>
      ${data.service.length > SEARCH_FROM ? gap() + search('svQ', CL.sq || '', 'Номер, устройство, клиент, телефон') : ''}<div id="svList">${serviceList()}</div>`;
  }
  function serviceList() {
    const q = normQ(CL.sq || '');
    const hay = t => { const c = findClient(t.clientId); return normQ(['№' + t.no, t.device, (findBuild(t.buildId) || {}).name, c && c.name, c && c.phone, t.problem].filter(Boolean).join(' ')); };
    const list = data.service.filter(t => !q || hay(t).includes(q)).sort((a, b) => String(b.at).localeCompare(String(a.at)));
    const active = list.filter(t => t.stage !== 'issued'), done = list.filter(t => t.stage === 'issued');
    const tr = t => { const c = findClient(t.clientId); return row({ icon: ic('wrench'), title: `№ ${t.no} ${t.device || (findBuild(t.buildId) || {}).name || 'Устройство'}`, sub: [SV_STAGE[t.stage], c ? c.name : '', t.paid ? 'платный' : 'гарантия'].filter(Boolean).join(', '), meta: dayOf(t.at), act: 'desk', args: { a: 'sv-open', id: t.id } }); };
    if (q && !list.length) return gap() + plate(empty('search', 'Ничего не найдено', 'Измените поиск.'));
    return `${label('В работе', `<small>${active.length}</small>`)}${active.length ? paged('sv:a', active, tr) : plate(empty('wrench', q ? 'В работе не найдено' : 'Ремонтов в работе нет', q ? 'Измените поиск.' : 'Принятые в ремонт устройства появятся здесь по этапам.'))}
      ${done.length ? label('Выданы', `<small>${done.length}</small>`) + paged('sv', done, tr) : ''}`;
  }
  function warrantyBody() {
    const n = data.builds.filter(b => isSold(b) && wrInfo(b)).length;
    return `${n > SEARCH_FROM ? search('wrQ', CL.wq || '', 'Компьютер, покупатель, телефон') : ''}<div id="wrList">${warrantyList()}</div>`;
  }
  function warrantyList() {
    const q = normQ(CL.wq || '');
    const hay = b => { const c = findClient(b.clientId); return normQ([b.name, b.buyer, b.phone, c && c.phone, b.market && b.market.orderId, b.ozon && b.ozon.postingId, b.wb && b.wb.orderId].filter(Boolean).join(' ')); };
    const list = data.builds.filter(b => isSold(b) && wrInfo(b) && (!q || hay(b).includes(q))).map(b => ({ b, w: wrInfo(b) })).sort((a, z) => String(a.w.until || '').localeCompare(String(z.w.until || '')));
    const soon = list.filter(x => x.w.soon), act = list.filter(x => x.w.active && !x.w.soon);
    const wr = ({ b, w }) => row({ icon: ic('shield'), title: b.name, sub: [b.buyer, w.text || (w.until ? 'до ' + dayOf(w.until) : '')].filter(Boolean).join(', '), act: 'build', args: { id: b.id } });
    return `${soon.length ? label('Скоро закончится', `<small>${soon.length}</small>`) + paged('wr:s', soon, wr) : ''}
      ${label('На гарантии', `<small>${act.length}</small>`)}${act.length ? paged('wr', act, wr) : plate(q ? empty('search', 'Ничего не найдено', 'Измените поиск.') : empty('shield', 'Гарантий пока нет', 'Проданные компьютеры с гарантией появятся здесь с датой окончания.'))}`;
  }

  /* =====================================================================================
     СОТРУДНИКИ: карточки, работы на подтверждение, прайс-листы
     ===================================================================================== */
  function staffScreen() {
    return {
      nav: true,
      html() {
        const st = data.staff.slice().sort((a, b) => (b.active - a.active) || a.name.localeCompare(b.name, 'ru')), pend = pendingWorks();
        return head({ back: true, title: 'Сотрудники', right: bellHtml() }) + `<div class="m-body">${titleBlock('Сотрудники', activeStaff().length ? plural(activeStaff().length, ['работает', 'работают', 'работают']) : 'Пока никого')}
          <div class="m-acts4 is-two">${quick('plus', 'Сотрудник', 'desk', { a: 'st-new' }, 'Новый сотрудник')}${quick('file', 'Прайс-листы', 'desk', { a: 'pl-list' }, 'Прайс-листы: цены работ')}</div>
          ${pend.length ? label('Ждут подтверждения', `<button type="button" data-act="desk" data-a="wl-all">Подтвердить все</button>`) + paged('wl', pend, w => row({ icon: ic('clock'), title: w.name || w.title || 'Работа', sub: [staffName(w.staff), dayOf(w.at)].filter(Boolean).join(', '), end: w.sum != null ? money(w.sum) : null, act: 'desk', args: { a: 'wl-open', id: w.id } })) : ''}
          ${label('Команда', st.length ? `<small>${st.length}</small>` : '')}${plate(st.map(x => row({ icon: ic('idcard'), title: x.name, sub: [x.role, x.active ? '' : 'в архиве', x.app && x.app.login ? 'есть доступ к приложению' : ''].filter(Boolean).join(', '), act: 'desk', args: { a: 'st-open', id: x.id } })).join('') || empty('idcard', 'Сотрудников пока нет', 'Добавьте сотрудника — ему можно дать вход в приложение для iPad и назначить оплату.'))}</div>`;
      }
    };
  }

  /* =====================================================================================
     АРТИКУЛЫ И ШАБЛОНЫ
     ===================================================================================== */
  const AR = { tab: 'articles' };
  function articlesScreen() {
    return {
      nav: true,
      html() {
        const t = [['articles', 'Артикулы'], ['templates', 'Шаблоны']];
        let body;
        if (AR.tab === 'templates') {
          body = `<div class="m-acts4 is-one">${quick('plus', 'Новый шаблон сборки', 'desk', { a: 'tpl-new' })}</div>
            ${data.templates.length > SEARCH_FROM ? gap() + search('arQ', AR.q || '', 'Название шаблона или деталь') : ''}<div id="arList">${arList()}</div>`;
        } else {
          const waiting = articlesWaiting();
          body = `<div class="m-acts4 is-one">${quick('plus', 'Новый артикул для площадки', 'desk', { a: 'art-new' })}</div>
            ${waiting.length ? label('Заказы ждут компьютер', `<small>${waiting.length}</small>`) + paged('ar:w', waiting, w => row({ icon: ic('cart'), title: w.title || w.offer, sub: `${ART_SRC[w.src] || ''}, артикул ${w.offer}. Выберите шаблон`, act: 'desk', args: { a: 'art-order', src: w.src, offer: w.offer, note: w.title || '' } })) : ''}
            ${(data.articles || []).length > SEARCH_FROM ? gap() + search('arQ', AR.q || '', 'Артикул, площадка, шаблон') : ''}<div id="arList">${arList()}</div>`;
        }
        return head({ back: true, title: 'Артикулы и шаблоны', right: bellHtml() }) + `<div class="m-body">${titleBlock('Артикулы и шаблоны', 'Для маркетплейсов')}${tabs(t, AR.tab, 'ar-tab')}${gap()}${body}</div>`;
      }
    };
  }

  function arList() {
    const q = normQ(AR.q || '');
    if (AR.tab === 'templates') {
      const list = data.templates.filter(tp => !q || normQ([tp.name, ...tp.parts.map(s => s.name)].join(' ')).includes(q));
      const tr = tp => { const s = templateStatus(tp); return row({ icon: ic('layers'), title: tp.name, sub: `${plural(tp.parts.length, ['деталь', 'детали', 'деталей'])}, можно собрать: ${s.made}`, end: tp.price ? money(tp.price) : null, act: 'desk', args: { a: 'tpl-edit', id: tp.id } }); };
      return gap() + (list.length ? paged('tp', list, tr) : plate(q ? empty('search', 'Ничего не найдено', 'Измените поиск.') : empty('layers', 'Шаблонов пока нет', 'Шаблон — это список деталей готовой конфигурации. По нему видно, сколько таких компьютеров можно собрать.')));
    }
    const tplName = id => (data.templates.find(t => t.id === id) || {}).name || '';
    const list = (data.articles || []).filter(a => !q || normQ([a.offer, ART_SRC[a.src], a.note, tplName(a.tplId)].join(' ')).includes(q));
    const ar = a => row({ icon: ic('tag'), title: a.note || a.offer, sub: [ART_SRC[a.src], a.note ? 'артикул ' + a.offer : '', tplName(a.tplId) ? 'шаблон «' + tplName(a.tplId) + '»' : 'шаблон не выбран'].filter(Boolean).join(', '), act: 'desk', args: { a: 'art-edit', id: a.id } });
    return gap() + (list.length ? paged('ar', list, ar) : plate(q ? empty('search', 'Ничего не найдено', 'Измените поиск.') : empty('tag', 'Артикулов пока нет', 'Артикул связывает товар на площадке с шаблоном сборки: по нему видно, что собирать под заказ.')));
  }

  /* =====================================================================================
     НАСТРОЙКИ: разделы списком; содержимое раздела — настройки компьютерной версии под телефон
     ===================================================================================== */
  // разделы те же, что в настройках компьютера (ключи — как в settings() app.js)
  const SET_PAGES = [['brand', 'Компания, логотип, гарантийный талон', 'tag'], ['look', 'Внешний вид', 'palette'], ['security', 'Безопасность и PIN', 'lock'], ['finance', 'Учёт, деньги и налоги', 'wallet'],
    ['catalog', 'Склад, точки, площадки, категории', 'box'], ['sync', 'Синхронизация', 'cloud'], ['integrations', 'Интеграции и касса', 'layers'], ['data', 'Приложение, данные, резервная копия', 'database']];
  function settingsScreen() {
    return {
      nav: true,
      html() {
        return head({ back: true, title: 'Настройки' }) + `<div class="m-body">${titleBlock('Настройки', companyName())}
          ${plate(SET_PAGES.map(([k, t, i]) => row({ icon: ic(i), title: t, act: 'set-page', args: { p: k } })).join(''))}
          ${label('Помощь')}${plate(row({ icon: ic('help'), title: 'Обучение', sub: 'Коротко, где что в приложении', act: 'tour' }) + (window.OCFeedback && OCFeedback.ready() ? row({ icon: ic('chat'), title: 'Написать разработчику', sub: 'Ошибка, идея или вопрос', act: 'fb' }) : '') + row({ icon: ic('refresh'), title: 'Синхронизировать сейчас', sub: syncStatusText(), act: 'desk', args: { a: 'sync-now' } }))}</div>`;
      }
    };
  }
  /* раздел настроек: компьютерная отрисовка в скрытом месте → содержимое переносится в экран телефона.
     Все переключатели и поля — настоящие: их обрабатывает app.js, как на компьютере */
  function setPageScreen(p) {
    const name = (SET_PAGES.find(x => x[0] === p) || [p, 'Настройки'])[1];
    const drawDesk = () => {
      route = 'settings'; ui.setPage = p; ui.setPageNext = '';
      try { deskRender(); } catch (e) { console.error(e); }
      const src = $m('app').querySelector('#stDc, .sv-grid, .st-body') || $m('app');
      return src;
    };
    return {
      nav: false, static: true,
      html: () => head({ back: true, title: name }) + `<div class="m-body"><div class="m-title"><h1>${esc(name)}</h1></div><div class="m-desk m-settings"></div></div>`,
      after: scr => { scr.refresh(scr); },
      refresh: scr => {
        const host = scr.el.querySelector('.m-settings');
        if (!host) return;
        const ae = document.activeElement;
        if (ae && host.contains(ae) && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return; // не сбиваем ввод
        const y = scr.el.scrollTop;
        const src = drawDesk();
        host.innerHTML = '';
        // переносим узлы целиком: их события и данные остаются рабочими
        [...src.children].forEach(n => { if (!n.matches('.sv-hero, .st-head, .page-head, .sv-nav, .st-nav')) host.appendChild(n); });
        host.querySelectorAll('.sv-ni, .st-di, .sv-hero').forEach(n => n.remove());
        // настройки, которые меняют только вид компьютерной версии, на телефоне не показываем
        host.querySelectorAll('.sv-card, .st-part').forEach(c => { const h = c.querySelector('.sv-ch, .cat-title, h3'); if (h && /^(Фон|Размытие под окнами|Вид «Сборки»)/.test(h.textContent.trim())) c.remove(); });
        scr.el.scrollTop = y;
      }
    };
  }

  /* =====================================================================================
     ЕЩЁ, УВЕДОМЛЕНИЯ, КАРТОЧКА ПРОДАЖИ
     ===================================================================================== */
  function openInbox() { push(inboxScreen()); }
  function inboxScreen() {
    return {
      nav: true,
      html() {
        const list = notifState.list, tasks = inboxTasks(), unread = unreadCount();
        // непрочитанное отмечается прочитанным по нажатию — стрелки нет, это не переход
        const rowN = n => row({ icon: ic(NOTIF_ICON[n.kind] || 'bell'), title: n.title, sub: n.text, meta: fmtOr(n.at, ''), act: n.viewed ? '' : 'seen', args: { id: n.id }, unread: !n.viewed, chevron: false });
        const rowT = (t, i) => `<div class="m-row has-ic m-task"><span class="m-row-ic">${ic(NOTIF_ICON[t.kind] || 'alert')}</span><span class="m-row-main"><b>${esc(t.title)}</b><small>${esc(t.text)}</small>
          ${(t.actions || []).length ? `<span class="m-task-acts">${t.actions.map(([a, l, cls, id], k) => `<button type="button" class="m-btn ${cls === 'cta' ? 'm-btn--primary' : 'm-btn--soft'}" data-act="task" data-i="${i}" data-k="${k}">${esc(l)}</button>`).join('')}</span>` : ''}</span></div>`;
        return head({ back: true, title: 'Уведомления' }) + `<div class="m-body">${titleBlock('Уведомления', unread ? `Новых: ${unread}` : 'Новых нет')}
          ${tasks.length ? label('Требуют решения', `<small>${tasks.length}</small>`) + plate(tasks.map(rowT).join('')) : ''}
          ${label('Лента', unread ? '<button type="button" data-act="seen-all">Прочитать все</button>' : '')}
          ${list.length ? paged('nt', list, rowN) : plate(empty('bell', 'Уведомлений пока нет', 'Сюда придут новые заказы площадок, поступления денег, напоминания о складе и займах.'))}</div>`;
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
          <div class="m-step-foot"><button class="m-btn m-btn--primary" data-act="tour-next" data-i="${i}">${i < TOUR.length - 1 ? 'Дальше' : 'Понятно'}</button></div></div>`;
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
    stack.splice(0).forEach(s => { if (s.onPop) s.onPop(s); s.el.remove(); });
    tab = i;
    renderNav();
    const scr = makeScreen(TABS[i].screen());
    scr.root = true;
    stack.push(scr);
    if (!first) scr.el.classList.add('is-tab');
    $m('stack').appendChild(scr.el);
    mount(scr);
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
    if (r === 'settings') return openMore('settings');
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
  window.unlockApp = () => { origUnlock(); $m('mLock').innerHTML = ''; };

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
    else if (a === 'desk') act(d.a, Object.fromEntries(Object.entries(d).filter(([k]) => !['act', 'a'].includes(k))));
    else if (a === 'bell') openInbox();
    else if (a === 'build') openBuild(+d.id);
    else if (a === 'todo-all') { todoAll = true; redraw(cur); }
    else if (a === 'seen') { const n = notifState.list.find(x => String(x.id) === d.id); if (n) { n.viewed = true; saveNotifs(); } window.render(); }
    else if (a === 'seen-all') { notifState.list.forEach(n => { n.viewed = true; }); saveNotifs(); window.render(); }
    else if (a === 'task') { const t = inboxTasks()[+d.i]; const x = t && t.actions[+d.k]; if (x) { if (x[0] === 'nav') goRoute(x[3]); else act(x[0], { id: x[3] != null ? x[3] : '', route: x[3] || '' }); } }
    // склад
    else if (a === 'st-tab') { ST.tab = d.v; redraw(cur); }
    else if (a === 'st-filter') { ST.filter = d.v; ST.open = false; redraw(cur); }
    else if (a === 'st-filters') { ST.open = !ST.open; redraw(cur); }
    // пошаговые сценарии
    else if (a === 'fl-next') flowNext(cur);
    else if (a === 'fl-edit') { const f = cur.flow; if (!f) return; f.trail.push(-1); f.i = +d.s; f.fromReview = true; flowDraw(cur, true); }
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
    else if (a === 'fn-tab') { FN.tab = d.v; redraw(cur); }
    else if (a === 'cl-tab') { CL.tab = d.v; redraw(cur); }
    else if (a === 'ar-tab') { AR.tab = d.v; AR.q = ''; redraw(cur); }
    // длинные списки и поиск скупки
    else if (a === 'more') { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); MORE[d.k] = (MORE[d.k] || PAGE) + PAGE; redraw(cur); }
    else if (a === 'bi-f') { BI.f = d.v; BI.open = false; resetMore('bi'); redraw(cur); }
    else if (a === 'bi-filters') { BI.open = !BI.open; redraw(cur); }
    else if (a === 'set-page') push(setPageScreen(d.p));
    else if (a === 'fb') { if (window.OCFeedback) { const t = document.createElement('button'); t.setAttribute('data-fb-open', ''); document.body.appendChild(t); t.click(); t.remove(); } }
    else if (a === 'tour') push(tourScreen(0));
    else if (a === 'tour-next') { const i = +d.i + 1; if (i < TOUR.length) { push(tourScreen(i)); } else tourEndAll(); }
    else if (a === 'demo-exit') act('demo-exit');
    // первый запуск
    else if (a === 'first') push(firstScreen());
    else if (a === 'first-new') push(companyStep());
    else if (a === 'first-name') { const v = ($m('fcName') || {}).value || ''; if (!v.trim()) return mToast('Напишите название — его можно поменять потом'); data.settings.companyName = v.trim(); onb = { done: true, step: 0 }; onbSave(); save(); push(tourScreen(0)); }
    else if (a === 'first-sync') { onb = { done: true, step: 0 }; onbSave(); openMore('settings'); push(setPageScreen('sync')); }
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
    else if (a === 'pad') { const area = cur.el.querySelector('.m-wiz'); if (area && area.padPress) area.padPress(d.k); }
  });
  document.addEventListener('input', e => {
    const t = e.target, cur = top();
    const put = (sel, html) => { const l = cur.el.querySelector(sel); if (l) l.innerHTML = html; };
    if (t.id === 'tpQ') { TP.q = t.value; resetMore('tpb'); put('#tpList', tplPickList()); }
    else if (t.id === 'orQ') { OR.q = t.value; resetMore('or'); put('#orList', ordersList()); }
    else if (t.id === 'biQ') { BI.q = t.value; resetMore('bi'); put('#biList', buyinList()); }
    else if (t.id === 'mvQ') { MV.q = t.value; resetMore('mv'); put('#mvList', movesList()); }
    else if (t.id === 'svQ') { CL.sq = t.value; resetMore('sv'); put('#svList', serviceList()); }
    else if (t.id === 'wrQ') { CL.wq = t.value; resetMore('wr'); put('#wrList', warrantyList()); }
    else if (t.id === 'arQ') { AR.q = t.value; resetMore('ar'); resetMore('tp'); put('#arList', arList()); }
    else if (t.id === 'slQ') { SL.q = t.value; resetMore('sl'); resetMore('ret'); const l = cur.el.querySelector('#slList'), tmp = document.createElement('div'); tmp.innerHTML = salesScreen().html(); const nl = tmp.querySelector('#slList'); if (l && nl) l.innerHTML = nl.innerHTML; }
    else if (t.id === 'stQ') { ST.q = t.value; resetMore('st'); const l = cur.el.querySelector('#stList'); if (l) l.innerHTML = stockList(); }
    else if (t.id === 'clQ') { CL.q = t.value; resetMore('cl'); const l = cur.el.querySelector('#clList'); if (l) l.innerHTML = clientsList(); }
    else if (t.id === 'fnQ') { FN.q = t.value; resetMore('ops'); const l = cur.el.querySelector('#fnList'); if (l) { const tmp = document.createElement('div'); tmp.innerHTML = opsBody(); const nl = tmp.querySelector('#fnList'); l.innerHTML = nl ? nl.innerHTML : ''; } }
    else if (t.dataset.actInput === 'wiz-text' && cur.wiz) setVal(cur.wiz.cur, t.value);
    else if (t.dataset.actInput === 'fl') flowInput(cur, t);
  });
  document.addEventListener('change', e => {
    const t = e.target, cur = top();
    if (t.dataset.actInput === 'dark') { data.settings.theme = t.checked ? 'dark' : 'light'; persist(); mApply(); }
    else if (t.dataset.actInput === 'wiz-date' && cur.wiz) setVal(cur.wiz.cur, t.value);
    else if (t.dataset.actInput === 'wiz-check' && cur.wiz) { const it = cur.wiz.info.items[+t.dataset.k]; if (it) setVal(it, t.checked); }
    else if (t.dataset.actInput === 'fl' && (t.type === 'checkbox' || t.type === 'datetime-local')) flowInput(cur, t);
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
    if (e.key === 'Enter' && e.target.id === 'fcName') { e.preventDefault(); const b = document.querySelector('[data-act="first-name"]'); if (b) b.click(); }
    if (cur && cur.wiz && cur.wiz.step >= 0 && cur.wiz.cur && cur.wiz.cur.kind === 'num' && !e.target.closest('input, textarea')) {
      const area = cur.el.querySelector('.m-wiz');
      if (/^[0-9]$/.test(e.key)) area.padPress(e.key); else if (e.key === 'Backspace') area.padPress('del'); else if (e.key === ',' || e.key === '.') area.padPress(','); else if (e.key === 'Enter') wizNext(cur);
    }
  });

  /* ---------- запуск ---------- */
  mApply();
  renderNav();
  try { history.replaceState({ m: 1 }, '', location.pathname + location.search); } catch (e) {}
  setTab(0, true);
  if (!onb.done && !hasLocalData()) push(firstScreen());
  if (data.settings.pinHash) lockApp();
  if (corruptNotice) mToast('Данные были повреждены — копия сохранена, приложение запущено с чистого листа');
  // для проверок и снимков: ?still=1 — без анимаций, чтобы снимок не попадал на середину перехода
  if (new URLSearchParams(location.search).get('still')) { const st = document.createElement('style'); st.textContent = '*,*::before,*::after{transition:none!important;animation-duration:0s!important;animation-delay:0s!important}'; document.head.appendChild(st); }
  window.__m = { stack, push, setTab, goRoute, openInbox, act, sale: id => openBuild(id), screens: { financeScreen, clientsScreen, staffScreen, articlesScreen, settingsScreen, setPageScreen, firstScreen, tourScreen } };
})();
