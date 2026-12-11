/* Код для Google Таблицы (Расширения → Apps Script).
   Приложение подставляет вместо __KEY__ ключ синхронизации и даёт его скопировать
   (Настройки → Google Таблица → «Код скрипта»).

   Как устроено хранение:
   — лист «_data» (скрытый): полная копия данных приложения, разбитая на куски по 40 000 символов
     (в одной ячейке помещается не больше 50 000). По ней устройства получают данные друг друга;
   — остальные листы — те же данные для просмотра. Что и как на них показать, присылает приложение
     (sheetSpecs в app.js): заголовки, типы колонок, строки, итоги, карточки и графики сводки.
     Скрипт только рисует, поэтому новые колонки и листы не требуют обновлять код в таблице;
   — номер версии данных (rev): каждое устройство отправляет номер версии, от которой оно отталкивалось.
     Если в таблице уже более новая версия с другого устройства, отправка не перезапишет её молча,
     а приложение спросит, какие данные оставить.
   SHEETS_SCRIPT_VERSION должен совпадать с VERSION в коде ниже: по нему приложение понимает,
   что пользователь ещё не обновил скрипт, и подсказывает это в настройках. */
const SHEETS_SCRIPT_VERSION = 21;
const SHEETS_SCRIPT = String.raw`/* OPEN Computers — синхронизация приложения с этой Google Таблицей.
   Ничего здесь не меняйте. Ключ ниже должен совпадать с ключом в приложении
   (Настройки → Google Таблица). Все листы, кроме скрытого «_data», приложение
   перерисовывает при каждой синхронизации — данные правьте в приложении.
   Яндекс Маркет, Ozon, Wildberries и Авито подключаются через меню таблицы «OPEN Computers» (на компьютере):
   токены и ключи хранятся только в свойствах этого скрипта и в приложение не передаются. */
var KEY = '__KEY__';
var VERSION = 21;
/* обновления. Код запускает загрузчик (SHEETS_LOADER ниже): он передаёт KEY и LOADER. Приложение присылает номер
   своего выпуска (appBuild) и с какого выпуска понятны его данные (needBuild): более старое приложение данные
   не отправит — иначе оно затёрло бы поля, которых не знает. Сотрудник — так же, по W_MIN_BUILD */
var W_MIN_BUILD = 1;
var OLD_APP = 'Приложение на этом устройстве устарело — обновите его: кнопка «Обновить» или закройте и откройте приложение заново. Данные не отправлены, чтобы не затереть более новые.';
var OLD_WORKER = 'Приложение сотрудника устарело — обновите его: кнопка «Обновить» или закройте и откройте приложение заново.';
/* Ключ синхронизации. Если код вставлен из приложения, ключ вписан выше. У копии таблицы-шаблона его нет:
   тогда ключ запоминается при первом подключении приложения (адрес веб-приложения знает только владелец),
   а сбросить его можно в меню «OPEN Computers».
   Ключ можно сменить из приложения (key-rotate): новый лежит в свойстве syncKey. Если ключ вписан в код, рядом в
   syncKeyFor — какой именно вписанный ключ он заменил: вставили код заново с другим ключом — действует вписанный,
   так что владелец таблицы всегда может вернуть себе доступ. То же правило — в загрузчике (ldKeyNow_). */
function keyNow() {
  var props = PropertiesService.getScriptProperties(), saved = props.getProperty('syncKey') || '';
  if (KEY === '__' + 'KEY__') return saved;
  return saved && props.getProperty('syncKeyFor') === KEY ? saved : KEY;
}
function keyOk(k) {
  k = String(k || '');
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(k)) return false;
  var now = keyNow();
  if (now) return k === now;
  PropertiesService.getScriptProperties().setProperty('syncKey', k);
  return true;
}
/* смена ключа: старый перестаёт действовать сразу и везде. Зовётся только с действующим ключом и под замком */
function keyRotate(nk) {
  var props = PropertiesService.getScriptProperties();
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(nk)) return { ok: false, error: 'новый ключ не подошёл' };
  if (KEY !== '__' + 'KEY__') {
    // загрузчик первой версии сверяет ключ только с вписанным: старый ключ остался бы рабочим для обновления скрипта
    if (typeof LOADER !== 'undefined' && LOADER && !(LOADER.v >= 2)) return { ok: false, paste: true, error: 'сначала вставьте код скрипта в таблицу заново' };
    props.setProperty('syncKey', nk); // порядок важен: если прервётся здесь, действует прежний ключ
    props.setProperty('syncKeyFor', KEY);
  } else props.setProperty('syncKey', nk);
  props.deleteProperty('pair');
  return { ok: true };
}
/* Одноразовый код подключения телефона: приложение на компьютере просит его своим ключом (pair-new), телефон меняет
   на ключ (pair-take). Живёт 10 минут, срабатывает один раз, после 10 неверных попыток гаснет; новый код отменяет
   прежний. В свойствах лежит только отпечаток кода. */
var PAIR_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', PAIR_LEN = 16, PAIR_SEC = 600, PAIR_TRIES = 10;
function pairHash(code) { return hexOf(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'pair:' + code, Utilities.Charset.UTF_8)); }
function pairNew() {
  var b = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Utilities.getUuid() + Date.now()), code = '';
  for (var i = 0; i < PAIR_LEN; i++) code += PAIR_ABC.charAt((b[i] + 256) % 32);
  PropertiesService.getScriptProperties().setProperty('pair', JSON.stringify({ h: pairHash(code), exp: Date.now() + PAIR_SEC * 1000, n: 0 }));
  return { ok: true, code: code, sec: PAIR_SEC };
}
function pairTake(raw) {
  var no = function (why, text) { return { ok: false, pair: why, error: text }; };
  var none = 'Этот код больше не действует. Создайте новый на компьютере.';
  var props = PropertiesService.getScriptProperties(), code = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!props.getProperty('pair')) return no('none', none);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return no('busy', 'Таблица занята. Попробуйте ещё раз через несколько секунд.');
  try {
    var st = null;
    try { st = JSON.parse(props.getProperty('pair') || 'null'); } catch (err) { st = null; }
    if (!st || !st.h) return no('none', none);
    if (!(Date.now() < st.exp)) { props.deleteProperty('pair'); return no('expired', 'Прошло больше 10 минут, и код перестал действовать. Создайте новый на компьютере.'); }
    if (code.length !== PAIR_LEN || pairHash(code) !== st.h) {
      st.n = (+st.n || 0) + 1;
      if (st.n >= PAIR_TRIES) { props.deleteProperty('pair'); return no('none', 'Слишком много неверных попыток, код погашен. Создайте новый на компьютере.'); }
      props.setProperty('pair', JSON.stringify(st));
      return no('wrong', 'Код не подошёл. Возможно, на компьютере уже создали новый.');
    }
    if (st.used) return no('used', 'Этот код уже использован. Если подключались не вы, смените ключ на компьютере: Настройки → Синхронизация → «Сменить ключ».');
    var key = keyNow();
    if (!key) return no('none', none);
    st.used = 1; // сначала гасим код, потом отдаём ключ
    props.setProperty('pair', JSON.stringify(st));
    return { ok: true, key: key };
  } finally { lock.releaseLock(); }
}
function resetKey() {
  var ui = SpreadsheetApp.getUi();
  if (KEY !== '__' + 'KEY__') { ui.alert('Ключ вписан в код скрипта. Чтобы сменить его, вставьте код заново из приложения: Настройки → Синхронизация → «Код скрипта для таблицы».'); return; }
  if (ui.alert('Сбросить ключ приложения?', 'Таблица примет ключ того устройства, которое подключится первым. Делайте это, только если потеряли ключ: остальные устройства потом подключите заново.', ui.ButtonSet.OK_CANCEL) !== ui.Button.OK) return;
  PropertiesService.getScriptProperties().deleteProperty('syncKey');
  PropertiesService.getScriptProperties().deleteProperty('pair');
  ui.alert('Ключ сброшен. Откройте приложение и нажмите «Синхронизировать сейчас».');
}
/* требование версии приложения (needBuild) может поднять только устройство с ключом; если его подняли по ошибке
   и все устройства видят «Нужно обновить приложение», владелец снимает требование здесь */
function resetNeedBuild() {
  var ui = SpreadsheetApp.getUi(), props = PropertiesService.getScriptProperties();
  var cur = +props.getProperty('needBuild') || 0, dataNeed = 0, data = null;
  try { data = readData(); dataNeed = (data && Math.floor(+data.needBuild)) || 0; } catch (e) { data = null; }
  var need = Math.max(cur, dataNeed);
  if (!need) { ui.alert('Требования версии приложения нет — сбрасывать нечего.'); return; }
  if (ui.alert('Сбросить требование версии приложения?', 'Сейчас таблица принимает данные только от приложения выпуска ' + need + ' или новее. Сбрасывайте, только если все ваши устройства показывают «Нужно обновить приложение», хотя обновлять нечего. Если на каком-то устройстве действительно новая версия, сначала обновите остальные.', ui.ButtonSet.OK_CANCEL) !== ui.Button.OK) return;
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    props.deleteProperty('needBuild');
    if (data && dataNeed) { delete data.needBuild; writeData(JSON.stringify(data)); }
  } finally { lock.releaseLock(); }
  ui.alert('Требование сброшено. На устройствах нажмите «Синхронизировать сейчас» или перезапустите приложение.');
}
var DATA_SHEET = '_data';
var CHUNK = 40000;
var INK = '#172133', SOFT = '#566277', MUTED = '#8993a5', ZEBRA = '#f6f8fc', WHITE = '#ffffff', CARD = '#f1f4ff';
var FORMATS = {
  money: '#,##0" ₽";-#,##0" ₽"', sign: '#,##0" ₽";-#,##0" ₽"', int: '#,##0', pct: '0.0%', date: 'dd.mm.yyyy hh:mm'
};
var RIGHT = { money: 1, sign: 1, int: 1, pct: 1 };
FORMATS.day = 'dd.mm.yyyy';
var MARKET_API = 'https://api.partner.market.yandex.ru';
var MARKET_SHEET = '_market';
var MARKET_KEEP_DAYS = 60;
var RETURNS_SHEET = '_returns';
var RETURNS_KEEP_DAYS = 120;
var OZON_API = 'https://api-seller.ozon.ru';
var OZON_SHEET = '_ozon';
var OZON_KEEP_DAYS = 60;
var OZ_RETURNS_SHEET = '_ozreturns';
var WB_MP = 'https://marketplace-api.wildberries.ru';
var WB_STAT = 'https://statistics-api.wildberries.ru';
var WB_RET = 'https://returns-api.wildberries.ru';
var WB_SHEET = '_wb';
var WB_RETURNS_SHEET = '_wbreturns';
var WB_KEEP_DAYS = 60;
var AV_API = 'https://api.avito.ru';
var AV_SHEET = '_avito';
var AV_KEEP_DAYS = 60;
var ATOL_PROD = 'https://online.atol.ru/possystem/v5';
var ATOL_TEST = 'https://testonline.atol.ru/possystem/v5';

function doGet() {
  return out({ ok: true, app: 'OPEN Computers', message: 'Скрипт работает. Скопируйте адрес этой страницы в приложение.' });
}

function doPost(e) {
  var req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, error: 'bad-request' }); }
  // приложение сотрудника: свой вход по логину и паролю, без ключа синхронизации
  if (req && /^w-/.test(String(req.action || ''))) return workerApi(req);
  if (req && req.action === 'pair-take') return out(pairTake(req.code)); // телефон подключается: вместо ключа — одноразовый код
  if (!req || !keyOk(req.key)) return out({ ok: false, error: 'key' });
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return out({ ok: false, error: 'busy' });
  try {
    if (!keyOk(req.key)) return out({ ok: false, error: 'key' }); // пока ждали замка, ключ могли сменить
    if (req.action === 'pair-new') return out(pairNew());
    if (req.action === 'key-rotate') return out(req.newKey === req.key ? { ok: true } : keyRotate(String(req.newKey || '')));
    var props = PropertiesService.getScriptProperties();
    var meta = JSON.parse(props.getProperty('meta') || '{"rev":0}');
    var needBuild = +props.getProperty('needBuild') || 0;
    if (req.action === 'pull') {
      var res = { ok: true, rev: meta.rev, updatedAt: meta.updatedAt || '', device: meta.device || '', needBuild: needBuild, market: marketInfo(), ozon: ozonInfo(), wb: wbInfo(), avito: avitoInfo(), kassa: kassaInfo() };
      if (meta.rev && req.rev !== meta.rev) res.data = readData();
      return out(res);
    }
    if (req.action === 'photo-put') {
      var ph = photoPut(req.data, req.build);
      return out(ph.error ? { ok: false, error: ph.error } : { ok: true, id: ph.id });
    }
    if (req.action === 'photo-get') { var pg = photoGet(String(req.id || '')); return out(pg ? { ok: true, data: pg } : { ok: false, error: 'Фото уже удалено: хранятся последние ' + PHOTO_KEEP }); }
    if (req.action === 'photo-del') { photoDel(String(req.id || '')); return out({ ok: true }); }
    if (req.action === 'returns' || req.action === 'returns-poll') {
      if (req.action === 'returns-poll') { returnsPollInner(); var oc = ozonCfg(); if (oc) ozonReturnsPoll(oc, true); var wt = wbToken(); if (wt) wbReturnsPoll(wt, readWb(), true); if (avitoCfg()) avitoPollInner(true); }
      return out({ ok: true, returns: returnsInfo(), ozReturns: ozonReturnsInfo(), wbReturns: wbReturnsInfo(), avReturns: avitoReturnsInfo() });
    }
    // онлайн-касса АТОЛ (54-ФЗ): чек отправляет только кнопка в приложении, логин и пароль кассы — только в этой таблице
    if (req.action === 'kassa-info') return out({ ok: true, kassa: kassaInfo() });
    if (req.action === 'receipt') {
      var op = req.op === 'sell_refund' ? 'sell_refund' : 'sell';
      var sent = atolCall('post', '/' + op, req.doc || {});
      return out({ ok: true, kassa: kassaInfo(), result: { uuid: sent.uuid || '', status: sent.status || (sent.error ? 'fail' : 'wait'), error: atolErr(sent.error), code: sent.error ? sent.error.code : 0 } });
    }
    if (req.action === 'receipt-status') {
      var rep = atolCall('get', '/report/' + encodeURIComponent(String(req.uuid || '')));
      return out({ ok: true, result: { status: rep.status || (rep.error ? 'fail' : 'wait'), payload: rep.payload || null, error: atolErr(rep.error) } });
    }
    if (req.action === 'market-poll') {
      var n = marketPollInner(true);
      var m = JSON.parse(props.getProperty('meta') || '{"rev":0}');
      return out({ ok: true, found: n, rev: m.rev, market: marketInfo() });
    }
    if (req.action === 'ozon-poll') {
      var oz = ozonPollInner(true);
      var mo = JSON.parse(props.getProperty('meta') || '{"rev":0}');
      return out({ ok: true, found: oz, rev: mo.rev, ozon: ozonInfo() });
    }
    if (req.action === 'wb-poll') {
      var wn = wbPollInner(true);
      var mw = JSON.parse(props.getProperty('meta') || '{"rev":0}');
      return out({ ok: true, found: wn, rev: mw.rev, wb: wbInfo() });
    }
    if (req.action === 'avito-poll') {
      var an = avitoPollInner(true);
      var ma = JSON.parse(props.getProperty('meta') || '{"rev":0}');
      return out({ ok: true, found: an, rev: ma.rev, avito: avitoInfo() });
    }
    if (req.action === 'push') {
      if ((Math.floor(+req.appBuild) || 0) < needBuild) return out({ ok: false, update: true, needBuild: needBuild, error: OLD_APP });
      var reqNeed = Math.floor(+req.needBuild) || 0;
      // После последней синхронизации устройства данные менял только сам скрипт (статусы заказов Маркета и Ozon)?
      // Тогда это не конфликт: принимаем данные устройства и заново накладываем на них заказы.
      var mergeMarket = false;
      if (!req.force && (req.baseRev || 0) !== meta.rev) {
        if ((meta.auto || AUTO_DEVICES[meta.device]) && meta.marketBase === (req.baseRev || 0)) mergeMarket = true;
        else return out({ ok: false, conflict: true, rev: meta.rev, updatedAt: meta.updatedAt || '', device: meta.device || '' });
      }
      writeData(JSON.stringify(req.data || {}));
      // требовать можно не больше собственного выпуска устройства (настоящее приложение больше и не просит)
      if (reqNeed > needBuild && reqNeed <= Math.floor(+req.appBuild) && reqNeed <= 100000) props.setProperty('needBuild', String(reqNeed));
      var next = { rev: meta.rev + 1, updatedAt: new Date().toISOString(), device: String(req.device || '') };
      props.setProperty('meta', JSON.stringify(next));
      // данные уже сохранены; если оформление листов не удастся, синхронизация всё равно успешна
      var renderError = '';
      try { if (req.sheets) renderAll(req.sheets, req.accent); else writeTables(req.tables || {}); }
      catch (err) { renderError = String(err && err.message || err); }
      if (mergeMarket) { // приложение увидит изменения при следующей загрузке
        var st = readMarket(); applyMarketToData(st.orders, st.fin);
        var so = readOzon(); applyOzonToData(so.orders, so.fin);
        var sw = readWb(); applyWbToData(sw.orders, sw.fin);
        applyAvitoToData(readAvito().orders);
        replayWorkerOps(req.baseRev || 0);
      } else if (req.force && req.baseRev && replayWorkerOps(req.baseRev)) mergeMarket = true; // «оставить данные этого устройства» не должно отменять принятый товар и сборки
      return out({ ok: true, rev: next.rev, updatedAt: next.updatedAt, renderError: renderError, merged: mergeMarket, market: marketInfo(), ozon: ozonInfo(), wb: wbInfo(), avito: avitoInfo() });
    }
    return out({ ok: false, error: 'action' });
  } catch (err) {
    return out({ ok: false, error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

function out(obj) {
  obj.v = VERSION;
  obj.lv = typeof LOADER !== 'undefined' && LOADER ? LOADER.v : 0; // версия загрузчика: 0 — код вставлен целиком, по-старому
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function book() { return SpreadsheetApp.getActiveSpreadsheet(); }

function sheet(name) {
  var ss = book();
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

/* ---------- полная копия данных ---------- */
/* куски начинаются с «~», чтобы таблица не приняла их за число, дату или формулу */
function writeData(text) { writeChunks(DATA_SHEET, text); }
function readData() { return readChunks(DATA_SHEET); }

function writeChunks(name, text) {
  var sh = sheet(name);
  var rows = [];
  for (var i = 0; i < text.length; i += CHUNK) rows.push(['~' + text.slice(i, i + CHUNK)]);
  if (!rows.length) rows.push(['~{}']);
  sh.clearContents();
  var range = sh.getRange(1, 1, rows.length, 1);
  range.setNumberFormat('@');
  range.setValues(rows);
  if (!sh.isSheetHidden()) sh.hideSheet();
}

function readChunks(name) {
  var sh = book().getSheetByName(name);
  if (!sh || sh.getLastRow() < 1) return null;
  var vals = sh.getRange(1, 1, sh.getLastRow(), 1).getValues();
  var text = vals.map(function (r) { return String(r[0]).replace(/^~/, ''); }).join('');
  try { return JSON.parse(text); } catch (err) { return null; }
}

/* ---------- оформленные листы ---------- */
function renderAll(specs, accent) {
  accent = /^#[0-9a-f]{6}$/i.test(accent || '') ? accent : '#4969e9';
  var ss = book(), moved = false, errors = [];
  specs.forEach(function (spec, i) {
    try {
      var sh = sheet(spec.name);
      reset(sh);
      if (spec.kind === 'dashboard') renderDashboard(sh, spec, accent);
      else renderSheet(sh, spec, accent);
      sh.setTabColor(spec.tab || accent);
      if (sh.getIndex() !== i + 1) { ss.setActiveSheet(sh); ss.moveActiveSheet(i + 1); moved = true; }
    } catch (err) { errors.push(spec.name + ': ' + (err && err.message || err)); }
  });
  removeEmptyDefault();
  if (moved) ss.setActiveSheet(ss.getSheets()[0]);
  if (errors.length) throw new Error(errors.join('; '));
}

function reset(sh) {
  sh.getCharts().forEach(function (c) { sh.removeChart(c); });
  var f = sh.getFilter();
  if (f) f.remove();
  sh.getBandings().forEach(function (b) { b.remove(); });
  sh.setFrozenRows(0);
  sh.setFrozenColumns(0);
  sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).breakApart();
  sh.clear();
  sh.setConditionalFormatRules([]);
  sh.setHiddenGridlines(true);
}

function ensureSize(sh, rows, cols) {
  if (sh.getMaxRows() < rows) sh.insertRowsAfter(sh.getMaxRows(), rows - sh.getMaxRows());
  if (sh.getMaxColumns() < cols) sh.insertColumnsAfter(sh.getMaxColumns(), cols - sh.getMaxColumns());
}

/* даты приходят как «2026-10-28T20:35» и пишутся числом-датой таблицы — без сдвига часовых поясов */
function cellValue(v, t) {
  if (v === null || v === undefined || v === '') return '';
  if (t === 'date') {
    var m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
    if (!m) return String(v);
    return (Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) - Date.UTC(1899, 11, 30)) / 86400000;
  }
  if (typeof v === 'string' && /^[=+\-@]/.test(v)) return "'" + v; // текст не должен стать формулой
  return v;
}

function titleBlock(sh, spec) {
  ensureSize(sh, 4, 2);
  sh.getRange(1, 1).setValue(spec.title || spec.name).setFontSize(18).setFontWeight('bold').setFontColor(INK);
  sh.getRange(2, 1).setValue(spec.subtitle || '').setFontSize(10).setFontColor(MUTED);
  sh.getRange(1, 1, 2, 1).setWrapStrategy(SpreadsheetApp.WrapStrategy.OVERFLOW).setVerticalAlignment('middle');
  sh.setRowHeight(1, 42);
  sh.setRowHeight(2, 22);
  sh.setRowHeight(3, 12);
}

/* таблица с шапкой цвета приложения, полосами, цветными статусами и строкой итогов; возвращает следующую свободную строку */
function renderTable(sh, t, r0, accent) {
  var cols = t.columns, n = cols.length;
  var rows = (t.rows || []).map(function (r) { return cols.map(function (c, i) { return cellValue(r[i], c.t); }); });
  ensureSize(sh, r0 + rows.length + 3, n + 1);
  sh.getRange(r0, 1, 1, n)
    .setValues([cols.map(function (c) { return c.h; })])
    .setBackground(accent).setFontColor(WHITE).setFontWeight('bold').setFontSize(10)
    .setVerticalAlignment('middle').setWrap(true);
  cols.forEach(function (c, i) {
    if (RIGHT[c.t]) sh.getRange(r0, i + 1).setHorizontalAlignment('right');
    else if (c.t === 'status') sh.getRange(r0, i + 1).setHorizontalAlignment('center');
  });
  sh.setRowHeight(r0, 36);
  var r = r0 + 1;
  if (!rows.length) {
    sh.getRange(r, 1).setValue(t.empty || 'Пока нет данных').setFontColor(MUTED).setFontStyle('italic').setFontSize(10);
    return r + 1;
  }
  var range = sh.getRange(r, 1, rows.length, n);
  range.setValues(rows);
  var bg = [], fg = [], fw = [];
  rows.forEach(function (row, ri) {
    var base = ri % 2 ? ZEBRA : WHITE, b = [], f = [], w = [];
    cols.forEach(function (c, ci) {
      var v = row[ci], cb = base, cf = INK, cw = 'normal';
      if (c.t === 'status' && t.colors && t.colors[v]) { cb = t.colors[v][0]; cf = t.colors[v][1]; cw = 'bold'; }
      else if (c.t === 'sign' && typeof v === 'number') { cf = v < 0 ? '#c2454c' : v > 0 ? '#127a58' : INK; cw = 'bold'; }
      else if (c.t === 'bold') cw = 'bold';
      else if (c.t === 'date' || c.t === 'muted') cf = SOFT;
      b.push(cb); f.push(cf); w.push(cw);
    });
    bg.push(b); fg.push(f); fw.push(w);
  });
  range.setBackgrounds(bg).setFontColors(fg).setFontWeights(fw).setFontSize(10).setVerticalAlignment('middle');
  cols.forEach(function (c, ci) {
    var col = sh.getRange(r, ci + 1, rows.length, 1);
    if (FORMATS[c.t]) col.setNumberFormat(FORMATS[c.t]);
    if (c.t === 'status') col.setHorizontalAlignment('center');
    col.setWrapStrategy(c.t === 'wrap' ? SpreadsheetApp.WrapStrategy.WRAP : SpreadsheetApp.WrapStrategy.CLIP);
  });
  r += rows.length;
  if (t.totals) {
    sh.getRange(r, 1, 1, n)
      .setValues([cols.map(function (c, i) { return cellValue(t.totals[i], c.t); })])
      .setFontWeight('bold').setBackground('#e9eefc').setFontColor(INK).setFontSize(10).setVerticalAlignment('middle')
      .setBorder(true, null, null, null, null, null, accent, SpreadsheetApp.BorderStyle.SOLID_MEDIUM);
    cols.forEach(function (c, ci) { if (FORMATS[c.t]) sh.getRange(r, ci + 1).setNumberFormat(FORMATS[c.t]); });
    sh.setRowHeight(r, 28);
    r++;
  }
  return r;
}

/* обычный лист: заголовок, таблица с фильтрами в шапке, закреплённая шапка */
function renderSheet(sh, spec, accent) {
  titleBlock(sh, spec);
  renderTable(sh, spec, 4, accent);
  spec.columns.forEach(function (c, i) { if (c.w) sh.setColumnWidth(i + 1, c.w); });
  sh.setFrozenRows(4);
  if (spec.rows && spec.rows.length) sh.getRange(4, 1, spec.rows.length + 1, spec.columns.length).createFilter();
}

/* сводка: карточки с главными цифрами, под ними таблицы-разрезы, справа графики */
function renderDashboard(sh, spec, accent) {
  titleBlock(sh, spec);
  var widths = spec.widths || [150, 150, 150, 150, 150, 150, 24];
  ensureSize(sh, 60, 16);
  widths.forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });
  var r = 4, cards = spec.cards || [];
  for (var i = 0; i < cards.length; i += 3) {
    for (var j = 0; j < 3 && i + j < cards.length; j++) {
      var c = cards[i + j], col = 1 + j * 2;
      sh.getRange(r, col, 1, 2).merge()
        .setValue(c.label).setFontSize(9).setFontColor(SOFT).setBackground(CARD).setVerticalAlignment('bottom');
      var val = sh.getRange(r + 1, col, 1, 2).merge();
      val.setValue(cellValue(c.value, c.t)).setFontSize(17).setFontWeight('bold').setFontColor(c.color || INK)
        .setBackground(CARD).setVerticalAlignment('middle').setHorizontalAlignment('left');
      if (FORMATS[c.t]) val.setNumberFormat(FORMATS[c.t]);
      sh.getRange(r, col, 2, 2).setBorder(true, true, true, true, null, null, WHITE, SpreadsheetApp.BorderStyle.SOLID_THICK);
    }
    sh.setRowHeight(r, 26);
    sh.setRowHeight(r + 1, 38);
    sh.setRowHeight(r + 2, 10);
    r += 3;
  }
  r += 1;
  (spec.sections || []).forEach(function (s) {
    ensureSize(sh, r + (s.rows || []).length + 20, 16);
    sh.getRange(r, 1).setValue(s.title).setFontSize(13).setFontWeight('bold').setFontColor(INK);
    sh.setRowHeight(r, 32);
    var head = r + 1;
    var end = renderTable(sh, s, head, accent);
    if (s.chart && s.rows && s.rows.length) {
      addChart(sh, s, head, accent);
      end = Math.max(end, head + 15); // график выше короткой таблицы — следующий раздел ниже графика
    }
    r = end + 2;
  });
}

function addChart(sh, s, head, accent) {
  var ch = s.chart, n = s.rows.length;
  var b = sh.newChart().setPosition(head - 1, 8, 0, 0).setNumHeaders(1)
    .setOption('title', ch.title || s.title).setOption('width', 560).setOption('height', 300)
    .setOption('legend', { position: ch.type === 'pie' ? 'right' : 'bottom' }).setOption('backgroundColor', WHITE)
    .setOption('titleTextStyle', { color: INK, fontSize: 13, bold: true });
  b.addRange(sh.getRange(head, ch.x + 1, n + 1, 1));
  ch.series.forEach(function (ci) { b.addRange(sh.getRange(head, ci + 1, n + 1, 1)); });
  if (ch.type === 'pie') {
    b.setChartType(Charts.ChartType.PIE).setOption('pieHole', 0.45)
      .setOption('colors', [accent, '#1aa276', '#f0a34b', '#e56b70', '#8b6cf0', '#2bb3c0', '#c58b2a', '#6b778c', '#d65db1', '#4cb050']);
  } else {
    b.setChartType(Charts.ChartType.COLUMN).setOption('colors', [accent, '#1aa276', '#f0a34b'])
      .setOption('vAxis', { format: '#,##0', gridlines: { color: '#eef1f5' } });
  }
  sh.insertChart(b.build());
}

/* ---------- Яндекс Маркет (модель FBS) ----------
   Меню «OPEN Computers» → «Подключить Яндекс Маркет»: токен проверяется, находятся магазины FBS,
   и ставится автоматическая проверка заказов каждые 5 минут. Найденные заказы хранятся на скрытом
   листе «_market» и уходят в приложение вместе с данными. Если заказ привязан в приложении к сборке,
   скрипт сам меняет её статус: отгружен — «В доставке», доставлен — «Продан», отменён — «Отменён». */
/* пункты меню «OPEN Computers». Пункт с номером id вызывает функцию загрузчика menu_<id> (их у него 60).
   Номера не менять и не занимать повторно: открытое меню могло остаться от прошлой версии кода. null — разделитель */
var MENU = [
  [1, 'Подключить Яндекс Маркет', connectMarket], [2, 'Проверить заказы Маркета сейчас', pollMarketMenu], [3, 'Отключить Яндекс Маркет', disconnectMarket], null,
  [4, 'Подключить возвраты Маркета', connectReturns], [5, 'Отключить возвраты Маркета', disconnectReturns], null,
  [6, 'Подключить Ozon', connectOzon], [7, 'Проверить заказы Ozon сейчас', pollOzonMenu], [8, 'Отключить Ozon', disconnectOzon], null,
  [9, 'Подключить Wildberries', connectWb], [10, 'Проверить заказы Wildberries сейчас', pollWbMenu], [11, 'Отключить Wildberries', disconnectWb], null,
  [12, 'Подключить Авито', connectAvito], [13, 'Проверить заказы Авито сейчас', pollAvitoMenu], [14, 'Отключить Авито', disconnectAvito], null,
  [15, 'Подключить онлайн-кассу АТОЛ', connectKassa], [16, 'Отключить онлайн-кассу', disconnectKassa], null,
  [17, 'Сбросить ключ приложения', resetKey], [18, 'Сбросить требование версии приложения', resetNeedBuild]
];
function onOpen() {
  var m = SpreadsheetApp.getUi().createMenu('OPEN Computers');
  MENU.forEach(function (it) { if (it) m.addItem(it[1], 'menu_' + it[0]); else m.addSeparator(); });
  if (typeof LOADER !== 'undefined' && LOADER && LOADER.items) {
    m.addSeparator();
    LOADER.items.forEach(function (it) { m.addItem(it[0], it[1]); });
  }
  m.addToUi();
}
function menuRun(id) {
  var it = MENU.filter(function (x) { return x && x[0] === +id; })[0];
  if (it) return it[2]();
  SpreadsheetApp.getUi().alert('Этот пункт меню устарел — обновите страницу таблицы.');
}

/* ---------- Онлайн-касса АТОЛ Онлайн (протокол v5, ФФД 1.2) ----------
   Логин, пароль и код группы — из файла настроек интеграции в личном кабинете АТОЛ Онлайн.
   Хранятся только в свойствах этого скрипта; приложение их не видит и только просит пробить чек. */
function connectKassa() {
  var ui = SpreadsheetApp.getUi();
  var mode = ui.alert('Онлайн-касса АТОЛ Онлайн',
    'Подключить настоящую кассу?\n\n«Да» — боевой сервер: чеки уходят в налоговую.\n«Нет» — тестовый сервер АТОЛ: чеки не настоящие, для проверки.', ui.ButtonSet.YES_NO_CANCEL);
  if (mode === ui.Button.CANCEL || mode === ui.Button.CLOSE) return;
  var test = mode === ui.Button.NO;
  var ask = function (title, text) { var r = ui.prompt(title, text, ui.ButtonSet.OK_CANCEL); return r.getSelectedButton() === ui.Button.OK ? r.getResponseText().trim() : ''; };
  var where = test ? ' (тестовые данные из документации АТОЛ)' : ' из файла настроек интеграции в личном кабинете АТОЛ Онлайн';
  var login = ask('Логин кассы', 'Логин' + where); if (!login) return;
  var pass = ask('Пароль кассы', 'Пароль' + where); if (!pass) return;
  var group = ask('Код группы касс', 'Код группы (group_code)' + where); if (!group) return;
  var cfg = { base: test ? ATOL_TEST : ATOL_PROD, login: login, pass: pass, group: group };
  try { atolToken(cfg, true); } catch (err) { ui.alert('Не удалось подключиться к АТОЛ Онлайн: ' + err.message); return; }
  var props = PropertiesService.getScriptProperties();
  props.setProperties({ atolBase: cfg.base, atolLogin: login, atolPass: pass, atolGroup: group });
  ui.alert('Онлайн-касса подключена' + (test ? ' — тестовый сервер, чеки не настоящие' : '') + '.\n\nЧеки пробиваются кнопкой «Пробить чек» в окне продажи в приложении. Реквизиты (ИНН, система налогообложения, НДС) заполните в приложении: Настройки → Синхронизация → Онлайн-касса.');
}
function disconnectKassa() {
  var props = PropertiesService.getScriptProperties();
  ['atolBase', 'atolLogin', 'atolPass', 'atolGroup', 'atolToken', 'atolTokenAt'].forEach(function (k) { props.deleteProperty(k); });
  SpreadsheetApp.getUi().alert('Онлайн-касса отключена. Логин и пароль удалены из таблицы.');
}
function kassaCfg() {
  var p = PropertiesService.getScriptProperties().getProperties();
  return p.atolLogin ? { base: p.atolBase || ATOL_PROD, login: p.atolLogin, pass: p.atolPass, group: p.atolGroup } : null;
}
function kassaInfo() { var c = kassaCfg(); return { connected: !!c, test: !!(c && c.base === ATOL_TEST) }; }
function atolErr(e) { return e ? String(e.text || 'ошибка').trim() + (e.code ? ' (код ' + e.code + ')' : '') : ''; }
/* токен живёт 24 часа — храним его и берём новый за час до конца или по ошибке «токен истёк» */
function atolToken(cfg, fresh) {
  var props = PropertiesService.getScriptProperties();
  if (!fresh) {
    var t = props.getProperty('atolToken'), at = +(props.getProperty('atolTokenAt') || 0);
    if (t && Date.now() - at < 23 * 3600 * 1000) return t;
  }
  var r = UrlFetchApp.fetch(cfg.base + '/getToken', { method: 'post', contentType: 'application/json; charset=utf-8', muteHttpExceptions: true,
    payload: JSON.stringify({ login: cfg.login, pass: cfg.pass, source: 'OPEN Computers' }) });
  var j = {};
  try { j = JSON.parse(r.getContentText() || '{}'); } catch (e) {}
  if (!j.token) throw new Error(atolErr(j.error) || ('АТОЛ ответил ' + r.getResponseCode()));
  props.setProperty('atolToken', j.token);
  props.setProperty('atolTokenAt', String(Date.now()));
  return j.token;
}
function atolCall(method, path, body) {
  var cfg = kassaCfg();
  if (!cfg) return { error: { text: 'онлайн-касса не подключена в таблице — меню OPEN Computers → «Подключить онлайн-кассу АТОЛ»' } };
  for (var attempt = 0; attempt < 2; attempt++) {
    var opt = { method: method, headers: { Token: atolToken(cfg, attempt > 0) }, contentType: 'application/json; charset=utf-8', muteHttpExceptions: true };
    if (body && method === 'post') opt.payload = JSON.stringify(body);
    var r = UrlFetchApp.fetch(cfg.base + '/' + encodeURIComponent(cfg.group) + path, opt), j;
    try { j = JSON.parse(r.getContentText() || '{}'); } catch (e) { j = { error: { text: 'непонятный ответ АТОЛ (' + r.getResponseCode() + ')' } }; }
    if (attempt === 0 && j.error && (j.error.code === 10 || j.error.code === 11)) continue; // токен истёк — берём новый и повторяем
    return j;
  }
  return { error: { text: 'не удалось авторизоваться в АТОЛ Онлайн' } };
}

function connectMarket() {
  var ui = SpreadsheetApp.getUi();
  var res = ui.prompt('Подключение Яндекс Маркета',
    'Вставьте API-токен из кабинета продавца Маркета. Он сохранится только в этой таблице.', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  var token = res.getResponseText().trim();
  if (!token) return;
  var camps;
  try { camps = marketCampaigns(token); } catch (err) { ui.alert('Не удалось подключиться: ' + err.message); return; }
  var fbs = camps.filter(function (c) { return c.placementType === 'FBS'; });
  if (!fbs.length) {
    ui.alert('В кабинете не найдено магазинов FBS.' + (camps.length ? ' Найдены: ' + camps.map(function (c) { return c.domain + ' (' + c.placementType + ')'; }).join(', ') : ''));
    return;
  }
  var props = PropertiesService.getScriptProperties();
  props.setProperty('marketToken', token);
  props.setProperty('marketCampaigns', JSON.stringify(fbs.map(function (c) { return { id: c.id, name: c.domain || String(c.id), business: c.business && c.business.id }; })));
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'marketPoll') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('marketPoll').timeBased().everyMinutes(5).create();
  var names = fbs.map(function (c) { return c.domain || c.id; }).join(', ');
  var n = marketPoll();
  var err = readMarket().error;
  ui.alert(err ? 'Маркет подключён (' + names + '), но заказы получить не удалось: ' + err
    : 'Яндекс Маркет подключён: ' + names + '.\nНайдено заказов за последние 30 дней: ' + n + '.\nДальше заказы проверяются автоматически каждые 5 минут.');
}

function pollMarketMenu() {
  var ui = SpreadsheetApp.getUi();
  if (!PropertiesService.getScriptProperties().getProperty('marketToken')) { ui.alert('Маркет не подключён: меню OPEN Computers → «Подключить Яндекс Маркет».'); return; }
  var n = marketPoll();
  var err = readMarket().error;
  ui.alert(err ? 'Ошибка: ' + err : 'Готово. Новых и изменённых заказов: ' + n + '.');
}

function disconnectMarket() {
  var props = PropertiesService.getScriptProperties();
  props.deleteProperty('marketToken');
  props.deleteProperty('marketCampaigns');
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'marketPoll') ScriptApp.deleteTrigger(t); });
  SpreadsheetApp.getUi().alert('Яндекс Маркет отключён. Токен удалён из таблицы.');
}

function marketFetch(token, method, path, body) {
  var opt = { method: method, headers: { 'Api-Key': token }, muteHttpExceptions: true, contentType: 'application/json' };
  if (body) opt.payload = JSON.stringify(body);
  var r = UrlFetchApp.fetch(MARKET_API + path, opt);
  var code = r.getResponseCode(), text = r.getContentText();
  if (code === 401 || code === 403) throw new Error('токен не подходит или у него нет доступа к заказам (код ' + code + ')');
  if (code === 420 || code === 429) throw new Error('Маркет просит подождать: слишком много запросов');
  if (code >= 300) throw new Error('Маркет ответил ' + code + ': ' + text.slice(0, 200));
  return JSON.parse(text || '{}');
}

function marketCampaigns(token) {
  var out = [], pageToken = '', guard = 0;
  do {
    var res = marketFetch(token, 'get', '/v2/campaigns?limit=100' + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''));
    out = out.concat(res.campaigns || []);
    pageToken = res.paging && res.paging.nextPageToken;
  } while (pageToken && ++guard < 20);
  return out;
}

/* запуск по расписанию (и из меню): со своей блокировкой, чтобы не столкнуться с синхронизацией приложения */
function marketPoll() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return 0;
  try { return marketPollInner(); } finally { lock.releaseLock(); }
}

/* забирает заказы, изменившиеся с прошлой проверки (в первый раз — за 30 дней) */
function marketPollInner(force) {
  var props = PropertiesService.getScriptProperties();
  var token = props.getProperty('marketToken');
  if (!token) return 0;
  var camps = JSON.parse(props.getProperty('marketCampaigns') || '[]');
  var store = readMarket(), started = new Date(), count = 0;
  var from = store.polledAt ? new Date(new Date(store.polledAt).getTime() - 15 * 60000) : new Date(0);
  var oldest = new Date(started.getTime() - 29 * 86400000);
  if (from < oldest) from = oldest; // Маркет отдаёт изменения не больше чем за 30 дней
  var byBusiness = {};
  camps.forEach(function (c) { (byBusiness[c.business] = byBusiness[c.business] || []).push(c.id); });
  try {
    Object.keys(byBusiness).forEach(function (bid) {
      var pageToken = '', guard = 0;
      do {
        var res = marketFetch(token, 'post', '/v1/businesses/' + bid + '/orders?limit=50' + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''), {
          campaignIds: byBusiness[bid], programTypes: ['FBS'], fake: false,
          dates: { updateDateFrom: from.toISOString(), updateDateTo: started.toISOString() }
        });
        (res.orders || []).forEach(function (o) { var n = normOrder(o); if (n) { store.orders[n.id] = n; count++; } });
        pageToken = res.paging && res.paging.nextPageToken;
      } while (pageToken && ++guard < 40);
    });
    store.polledAt = started.toISOString();
    store.error = '';
  } catch (err) {
    store.error = String(err && err.message || err);
  }
  var keep = started.getTime() - MARKET_KEEP_DAYS * 86400000;
  Object.keys(store.orders).forEach(function (id) { var o = store.orders[id]; if (new Date(o.updated || o.created).getTime() < keep) delete store.orders[id]; });
  try { marketFinance(token, camps, store, force); } catch (err) { store.finError = String(err && err.message || err); }
  writeMarket(store);
  applyMarketToData(store.orders, store.fin || {});
  return count;
}

/* Точные суммы по проданным заказам: отчёт Маркета по заказам (stats/orders) даёт удержанные комиссии
   по видам и платёжное поручение, которым Маркет перевёл деньги. Проверяем раз в час (из приложения — сразу)
   только заказы проданных сборок, по которым деньги ещё не пришли. */
function marketFinance(token, camps, store, force) {
  var props = PropertiesService.getScriptProperties();
  var last = +(props.getProperty('marketFinAt') || 0);
  if (!force && Date.now() - last < 55 * 60000) return;
  var data = readData();
  if (!data || !data.builds) return;
  var need = {};
  data.builds.forEach(function (b) {
    var m = b.market;
    if (!m || !m.orderId || (m.fin && m.fin.paidOn)) return;
    var o = store.orders[m.orderId];
    if (b.status !== 'Продан' && !(o && o.status === 'DELIVERED')) return; // доставлен только что — статус сборки поменяется в этой же проверке
    var camp = (o && o.campaignId) || m.campaignId || (camps[0] && camps[0].id);
    if (camp) (need[camp] = need[camp] || []).push(+m.orderId);
  });
  if (!Object.keys(need).length) return; // ждать нечего — следующий заказ проверим сразу после доставки
  props.setProperty('marketFinAt', String(Date.now()));
  store.fin = store.fin || {};
  Object.keys(need).forEach(function (camp) {
    var ids = need[camp];
    for (var i = 0; i < ids.length; i += 50) {
      var res;
      try {
        res = marketFetch(token, 'post', '/v2/campaigns/' + camp + '/stats/orders?limit=50', { orders: ids.slice(i, i + 50) });
      } catch (err) {
        if (/код 403/.test(err.message)) throw new Error('для точных сумм выплат токену нужен доступ «Финансы и бухгалтерия» (можно только чтение)');
        throw err;
      }
      var list = (res.result && res.result.orders) || res.orders || [];
      list.forEach(function (o) {
        var parts = {}, total = 0;
        (o.commissions || []).forEach(function (c) { var a = +c.actual || 0; if (!a) return; parts[c.type] = Math.round(((parts[c.type] || 0) + a) * 100) / 100; total += a; });
        var paidOn = '', po = '', refund = false;
        (o.payments || []).forEach(function (p) {
          if (p.type === 'REFUND') refund = true;
          if (p.type === 'PAYMENT' && p.paymentOrder && p.paymentOrder.date) {
            var d = String(p.paymentOrder.date).slice(0, 10);
            if (d > paidOn) { paidOn = d; po = String(p.paymentOrder.id || ''); }
          }
        });
        store.fin[String(o.id)] = { commission: Math.round(total * 100) / 100, parts: Object.keys(parts).map(function (k) { return [k, parts[k]]; }), paidOn: paidOn, po: po, refund: refund };
      });
    }
  });
  store.finError = '';
}

function moneyOf(x) { return x == null ? 0 : typeof x === 'number' ? x : +(x.value || 0); }
function localTime(iso) {
  if (!iso) return '';
  var d = new Date(iso);
  return isNaN(d) ? '' : Utilities.formatDate(d, Session.getScriptTimeZone(), "yyyy-MM-dd'T'HH:mm");
}
function dayOf(v) {
  var s = String(v || ''), m = s.match(/^(\d{2})-(\d{2})-(\d{4})/);
  return m ? m[3] + '-' + m[2] + '-' + m[1] : s.slice(0, 10);
}
/* из ответа Маркета берём только нужное приложению: номер, статус, даты, товары и сумму */
function normOrder(o) {
  if (!o || !o.orderId) return null;
  var items = (o.items || []).map(function (it) {
    var p = it.prices || {};
    return { offerId: String(it.offerId || ''), name: String(it.offerName || it.offerId || 'Товар'), count: +it.count || 1,
      price: Math.round((moneyOf(p.payment) + moneyOf(p.cashback) + moneyOf(p.subsidy)) * 100) / 100 };
  });
  var ship = (o.delivery && o.delivery.shipment) || {};
  return {
    id: String(o.orderId), campaignId: o.campaignId || 0, status: String(o.status || ''), substatus: String(o.substatus || ''),
    created: localTime(o.creationDate), updated: String(o.updateDate || o.creationDate || ''), shipDate: dayOf(ship.shipmentDate),
    items: items, total: Math.round(items.reduce(function (a, it) { return a + it.price; }, 0) * 100) / 100
  };
}

function readMarket() {
  var m = readChunks(MARKET_SHEET) || {};
  return { orders: m.orders || {}, polledAt: m.polledAt || '', error: m.error || '', fin: m.fin || {}, finError: m.finError || '' };
}
function writeMarket(store) { writeChunks(MARKET_SHEET, JSON.stringify(store)); }

function marketInfo() {
  var props = PropertiesService.getScriptProperties();
  var connected = !!props.getProperty('marketToken');
  var store = readMarket();
  var orders = Object.keys(store.orders).map(function (id) { return store.orders[id]; })
    .sort(function (a, b) { return String(b.created).localeCompare(String(a.created)); });
  return { connected: connected, campaigns: JSON.parse(props.getProperty('marketCampaigns') || '[]').map(function (c) { return c.name; }),
    polledAt: store.polledAt, error: store.error, finError: store.finError, orders: orders };
}

/* ---------- статусы привязанных сборок (та же логика есть в app.js — applyMarketOrder) ---------- */
var APP_RANK = { 'Черновик': 0, 'В продаже': 1, 'В доставке': 2, 'Продан': 3 };
function appStatusFor(o) {
  if (o.status === 'CANCELLED' || o.status === 'RETURNED') return 'Отменён';
  if (o.status === 'DELIVERED') return 'Продан';
  if (o.status === 'DELIVERY' || o.status === 'PICKUP' || (o.status === 'PROCESSING' && o.substatus === 'SHIPPED')) return 'В доставке';
  if (o.status === 'PROCESSING' || o.status === 'PENDING') return 'В продаже';
  return '';
}
function nowLocal() { return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd'T'HH:mm"); }
function platformFee(settings, name) {
  var p = ((settings && settings.platforms) || []).filter(function (x) { return x.name === name; })[0];
  return p && p.fee ? p.fee : 0;
}
function applyOrder(b, o, settings) {
  var m = b.market;
  var changed = (m.status || '') !== o.status || (m.substatus || '') !== o.substatus || (m.shipBy || '') !== o.shipDate;
  m.status = o.status; m.substatus = o.substatus; m.shipBy = o.shipDate;
  return applyAppStatus(b, m, appStatusFor(o), settings) || changed;
}
/* общее для Маркета и Ozon: m — привязка к заказу (b.market или b.ozon), st — статус сборки по заказу */
function applyAppStatus(b, m, st, settings) {
  if (!st || st === b.status || b.status === 'Отменён') return false; // отменённую сборку не трогаем
  if (st !== 'Отменён' && (APP_RANK[st] || 0) <= (APP_RANK[b.status] || 0)) return false; // статус только «вперёд»
  if ((st === 'В доставке' || st === 'Продан') && !b.shipDate) b.shipDate = nowLocal();
  if (st === 'Продан') {
    if (!(b.received > 0) && b.sale > 0) {
      b.received = Math.round(b.sale * (1 - platformFee(settings, b.platform) / 100) * 100) / 100;
      b.fee = Math.round((b.sale - b.received) * 100) / 100;
      m.estimated = true; // точную сумму пользователь укажет, когда придут деньги
    }
    if (!b.paidAt) b.paidAt = nowLocal();
  }
  if (st === 'Отменён') m.askReturn = !b.returned && (b.components || []).length > 0; // спросим в приложении
  b.status = st;
  return true;
}
/* точная сумма: цена заказа минус комиссии Маркета. Не трогаем, если пользователь сам вписал поступление */
function finKey(b) {
  var f = b.market.fin || {};
  return JSON.stringify([f.commission || 0, f.paidOn || '', f.po || '', f.parts || [], b.received, b.fee, b.paidAt, !!b.market.estimated]);
}
function applyFinance(b, f) {
  var m = b.market, before = finKey(b);
  m.fin = { commission: f.commission, paidOn: f.paidOn, po: f.po, parts: f.parts };
  if (b.status === 'Продан' && m.estimated && b.sale > 0 && f.commission > 0) {
    b.received = Math.round((b.sale - f.commission) * 100) / 100;
    b.fee = f.commission;
    if (f.paidOn) { b.paidAt = f.paidOn + 'T12:00'; m.estimated = false; } // деньги пришли — сумма окончательная
  }
  return before !== finKey(b);
}
function applyMarketToData(orders, fin) {
  var data = readData();
  if (!data || !data.builds) return;
  var changed = false;
  data.builds.forEach(function (b) {
    if (b.market && b.market.orderId && orders[b.market.orderId] && applyOrder(b, orders[b.market.orderId], data.settings)) changed = true;
    if (b.market && b.market.orderId && fin && fin[b.market.orderId] && applyFinance(b, fin[b.market.orderId])) changed = true;
  });
  if (!changed) return;
  writeData(JSON.stringify(data));
  bumpAuto('Яндекс Маркет');
}
/* новая версия данных от самого скрипта (заказы Маркета или Ozon).
   marketBase — версия, от которой отталкивались устройства до этих изменений (см. push в doPost) */
var AUTO_DEVICES = { 'Яндекс Маркет': 1, 'Ozon': 1, 'Wildberries': 1, 'Авито': 1 };
function bumpAuto(device) {
  var props = PropertiesService.getScriptProperties();
  var meta = JSON.parse(props.getProperty('meta') || '{"rev":0}');
  var base = (meta.auto || AUTO_DEVICES[meta.device]) && meta.marketBase != null ? meta.marketBase : meta.rev;
  props.setProperty('meta', JSON.stringify({ rev: meta.rev + 1, updatedAt: new Date().toISOString(), device: device, marketBase: base, auto: true }));
  return meta.rev + 1;
}

/* ---------- Ozon (FBS и rFBS) ----------
   Client-Id и API-ключ — из кабинета продавца Ozon (Настройки → Seller API). Хранятся только в свойствах
   этого скрипта; приложение их не видит. Раз в 5 минут скрипт забирает отправления за 30 дней и двигает
   статусы привязанных сборок, а раз в час — начисления Ozon по проданным заказам: сколько придёт
   и какие удержания. Скрипт только читает данные Ozon и ничего в кабинете не меняет. */
function connectOzon() {
  var ui = SpreadsheetApp.getUi();
  var r1 = ui.prompt('Подключение Ozon (шаг 1 из 2)', 'Вставьте Client-Id из кабинета продавца Ozon: Настройки → Seller API.', ui.ButtonSet.OK_CANCEL);
  if (r1.getSelectedButton() !== ui.Button.OK) return;
  var client = r1.getResponseText().trim();
  if (!client) return;
  var r2 = ui.prompt('Подключение Ozon (шаг 2 из 2)', 'Вставьте API-ключ. Он сохранится только в этой таблице.', ui.ButtonSet.OK_CANCEL);
  if (r2.getSelectedButton() !== ui.Button.OK) return;
  var key = r2.getResponseText().trim();
  if (!key) return;
  try { ozonPostings({ client: client, key: key }, new Date(Date.now() - 86400000), new Date(), 1); }
  catch (err) { ui.alert('Не удалось подключиться: ' + err.message); return; }
  var props = PropertiesService.getScriptProperties();
  props.setProperty('ozonClient', client);
  props.setProperty('ozonKey', key);
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'ozonPoll') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('ozonPoll').timeBased().everyMinutes(5).create();
  var n = ozonPollLocked(true);
  var err = readOzon().error;
  ui.alert(err ? 'Ozon подключён, но заказы получить не удалось: ' + err
    : 'Ozon подключён.\nНайдено отправлений за последние 30 дней: ' + n + '.\nДальше заказы проверяются автоматически каждые 5 минут, возвраты — каждые 10.\nВозвраты в приложении включаются в Настройки → «Интеграции» → Ozon.');
}

function pollOzonMenu() {
  var ui = SpreadsheetApp.getUi();
  if (!ozonCfg()) { ui.alert('Ozon не подключён: меню OPEN Computers → «Подключить Ozon».'); return; }
  var n = ozonPollLocked(true);
  var err = readOzon().error;
  ui.alert(err ? 'Ошибка: ' + err : 'Готово. Новых и изменённых отправлений: ' + n + '.');
}

function disconnectOzon() {
  var props = PropertiesService.getScriptProperties();
  props.deleteProperty('ozonClient');
  props.deleteProperty('ozonKey');
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'ozonPoll') ScriptApp.deleteTrigger(t); });
  SpreadsheetApp.getUi().alert('Ozon отключён. Client-Id и API-ключ удалены из таблицы.');
}

function ozonCfg() {
  var props = PropertiesService.getScriptProperties();
  var client = props.getProperty('ozonClient'), key = props.getProperty('ozonKey');
  return client && key ? { client: client, key: key } : null;
}

function ozonFetch(cfg, path, body) {
  var r = UrlFetchApp.fetch(OZON_API + path, { method: 'post', headers: { 'Client-Id': cfg.client, 'Api-Key': cfg.key },
    contentType: 'application/json', payload: JSON.stringify(body || {}), muteHttpExceptions: true });
  var code = r.getResponseCode(), text = r.getContentText();
  if (code === 401 || code === 403) throw new Error('Client-Id или API-ключ не подходят либо у ключа нет нужного доступа (код ' + code + ')');
  if (code === 429) throw new Error('Ozon просит подождать: слишком много запросов');
  if (code >= 300) {
    var msg = '';
    try { msg = JSON.parse(text).message || ''; } catch (e) {}
    throw new Error('Ozon ответил ' + code + ': ' + (msg || text.slice(0, 200)));
  }
  return JSON.parse(text || '{}');
}

/* отправления FBS и rFBS, принятые в обработку за период (по 50 на страницу) */
function ozonPostings(cfg, since, to, maxPages) {
  var out = [], offset = 0, pages = 0;
  while (true) {
    var res = ozonFetch(cfg, '/v3/posting/fbs/list', { dir: 'DESC', filter: { since: since.toISOString(), to: to.toISOString() }, limit: 50, offset: offset });
    var r = res.result || {};
    out = out.concat(r.postings || []);
    offset += 50;
    if (!r.has_next || ++pages >= (maxPages || 40)) break;
  }
  return out;
}

/* из отправления берём только нужное приложению: номер, статус, даты, товары и сумму */
function normPosting(p) {
  if (!p || !p.posting_number) return null;
  var items = (p.products || []).map(function (it) {
    var q = +it.quantity || 1;
    return { offerId: String(it.offer_id || ''), name: String(it.name || it.offer_id || 'Товар'), count: q, price: Math.round((+it.price || 0) * q * 100) / 100 };
  });
  return {
    id: String(p.posting_number), orderNo: String(p.order_number || ''), status: String(p.status || ''), substatus: String(p.substatus || ''),
    created: localTime(p.in_process_at), shipDate: localTime(p.shipment_date).slice(0, 10),
    items: items, total: Math.round(items.reduce(function (a, it) { return a + it.price; }, 0) * 100) / 100
  };
}

/* запуск по расписанию: аргумент — служебное событие Google, поэтому принудительной проверки здесь нет */
function ozonPoll() { return ozonPollLocked(false); }
function ozonPollLocked(force) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return 0;
  try { return ozonPollInner(force); } finally { lock.releaseLock(); }
}

var OZON_FINAL = { delivered: 1, cancelled: 1, not_accepted: 1, cancelled_from_split_pending: 1 };
function ozonPollInner(force) {
  var cfg = ozonCfg();
  if (!cfg) return 0;
  var store = readOzon(), now = new Date(), count = 0, seen = {};
  var put = function (p) {
    var n = normPosting(p);
    if (!n) return;
    var old = store.orders[n.id];
    if (!old || old.status !== n.status || old.substatus !== n.substatus) count++;
    n.updated = now.toISOString();
    store.orders[n.id] = n; seen[n.id] = true;
  };
  try {
    ozonPostings(cfg, new Date(now.getTime() - 30 * 86400000), now).forEach(put);
    // привязанные отправления старше 30 дней, которые ещё не доехали, — проверяем по одному
    var data = readData(), extra = 0;
    ((data && data.builds) || []).forEach(function (b) {
      var m = b.ozon;
      if (!m || !m.postingId || seen[m.postingId] || OZON_FINAL[m.status] || extra >= 20) return;
      extra++;
      try { put((ozonFetch(cfg, '/v3/posting/fbs/get', { posting_number: m.postingId }).result) || null); } catch (e) {}
    });
    store.polledAt = now.toISOString();
    store.error = '';
  } catch (err) {
    store.error = String(err && err.message || err);
  }
  var keep = now.getTime() - OZON_KEEP_DAYS * 86400000;
  Object.keys(store.orders).forEach(function (id) { var o = store.orders[id]; if (new Date(o.updated || o.created).getTime() < keep) delete store.orders[id]; });
  try { ozonFinance(cfg, store, force); } catch (err) { store.finError = String(err && err.message || err); }
  writeOzon(store);
  ozonReturnsPoll(cfg, force);
  applyOzonToData(store.orders, store.fin || {});
  return count;
}

/* Начисления по проданным заказам: список операций Ozon за 30 дней (не чаще раза в час, из приложения — сразу).
   Сумма к выплате — все операции по отправлению вместе; удержания — разница с ценой продажи.
   Ozon добавляет удержания (например, эквайринг) ещё несколько дней после доставки — неделю пересчитываем. */
function ozonFinance(cfg, store, force) {
  var props = PropertiesService.getScriptProperties();
  if (!force && Date.now() - +(props.getProperty('ozonFinAt') || 0) < 55 * 60000) return;
  var data = readData();
  if (!data || !data.builds) return;
  var weekAgo = Utilities.formatDate(new Date(Date.now() - 7 * 86400000), Session.getScriptTimeZone(), 'yyyy-MM-dd'), need = {};
  data.builds.forEach(function (b) {
    var m = b.ozon;
    if (!m || !m.postingId || (m.fin && m.fin.paidOn && m.fin.paidOn < weekAgo)) return;
    var o = store.orders[m.postingId];
    if (b.status !== 'Продан' && !(o && o.status === 'delivered')) return; // доставлен только что — статус сборки поменяется в этой же проверке
    need[m.postingId] = true;
  });
  if (!Object.keys(need).length) return;
  props.setProperty('ozonFinAt', String(Date.now()));
  store.fin = store.fin || {};
  var to = new Date(), from = new Date(to.getTime() - 30 * 86400000), page = 1, pages = 1, acc = {};
  do {
    var res;
    try {
      res = ozonFetch(cfg, '/v3/finance/transaction/list', { filter: { date: { from: from.toISOString(), to: to.toISOString() }, operation_type: [], posting_number: '', transaction_type: 'all' }, page: page, page_size: 1000 });
    } catch (err) {
      if (/код 403/.test(err.message)) throw new Error('для сумм выплат API-ключу нужен доступ к финансам — создайте ключ с ролью «Admin read only» или «Финансы»');
      throw err;
    }
    var r = res.result || {};
    pages = +r.page_count || 1;
    (r.operations || []).forEach(function (op) {
      var pn = op.posting && op.posting.posting_number;
      if (!pn || !need[pn]) return;
      var a = acc[pn] = acc[pn] || { accr: 0, net: 0, parts: {}, on: '' };
      var add = function (k, v) { v = -(+v || 0); if (v) a.parts[k] = Math.round(((a.parts[k] || 0) + v) * 100) / 100; };
      a.accr += +op.accruals_for_sale || 0;
      a.net += +op.amount || 0;
      add('sale_commission', op.sale_commission);
      add('delivery_charge', op.delivery_charge);
      add('return_delivery_charge', op.return_delivery_charge);
      (op.services || []).forEach(function (s) { add(String(s.name || 'service'), s.price); });
      if ((+op.accruals_for_sale || 0) > 0) { var d = String(op.operation_date || '').slice(0, 10); if (d > a.on) a.on = d; }
    });
    page++;
  } while (page <= pages && page <= 30);
  Object.keys(acc).forEach(function (pn) {
    var a = acc[pn];
    if (!(a.accr > 0)) return; // продажа ещё не начислена
    var commission = Math.round((a.accr - a.net) * 100) / 100, partsSum = 0;
    var parts = Object.keys(a.parts).map(function (k) { partsSum += a.parts[k]; return [k, a.parts[k]]; });
    var rest = Math.round((commission - partsSum) * 100) / 100;
    if (Math.abs(rest) >= 0.01) parts.push(['other', rest]);
    store.fin[pn] = { commission: commission, net: Math.round(a.net * 100) / 100, parts: parts, paidOn: a.on };
  });
  store.finError = '';
}

function readOzon() {
  var m = readChunks(OZON_SHEET) || {};
  return { orders: m.orders || {}, polledAt: m.polledAt || '', error: m.error || '', fin: m.fin || {}, finError: m.finError || '' };
}
function writeOzon(store) { writeChunks(OZON_SHEET, JSON.stringify(store)); }

function ozonInfo() {
  var store = readOzon();
  var orders = Object.keys(store.orders).map(function (id) { return store.orders[id]; })
    .sort(function (a, b) { return String(b.created).localeCompare(String(a.created)); });
  return { connected: !!ozonCfg(), polledAt: store.polledAt, error: store.error, finError: store.finError, orders: orders };
}

/* статусы привязанных сборок (та же логика есть в app.js — ozonAppStatus) */
function ozonAppStatus(o) {
  var s = o.status;
  if (s === 'cancelled' || s === 'not_accepted' || s === 'cancelled_from_split_pending') return 'Отменён';
  if (s === 'delivered') return 'Продан';
  if (s === 'delivering' || s === 'driver_pickup' || s === 'sent_by_seller' || s === 'arbitration' || s === 'client_arbitration') return 'В доставке';
  if (/^(awaiting_registration|acceptance_in_progress|awaiting_approve|awaiting_packaging|awaiting_deliver|awaiting_verification)$/.test(s)) return 'В продаже';
  return '';
}
function applyPosting(b, o, settings) {
  var m = b.ozon;
  var changed = (m.status || '') !== o.status || (m.substatus || '') !== o.substatus || (m.shipBy || '') !== o.shipDate;
  m.status = o.status; m.substatus = o.substatus; m.shipBy = o.shipDate;
  return applyAppStatus(b, m, ozonAppStatus(o), settings) || changed;
}
/* сумма к выплате — из начислений Ozon. Не трогаем, если пользователь сам вписал поступление */
function applyOzonFinance(b, f) {
  var m = b.ozon, key = function () { return JSON.stringify([m.fin, b.sale, b.received, b.fee, b.paidAt, !!m.estimated, !!m.finAuto]); }, before = key();
  m.fin = { commission: f.commission, net: f.net, paidOn: f.paidOn, po: '', parts: f.parts };
  if (b.status === 'Продан' && (m.estimated || m.finAuto) && f.net > 0) {
    var net = Math.round(f.net * 100) / 100;
    if (net > b.sale) b.sale = net; // Ozon доплатил скидку из своих средств
    b.received = net;
    b.fee = Math.round((b.sale - net) * 100) / 100;
    if (f.paidOn) b.paidAt = f.paidOn + 'T12:00';
    m.estimated = false; m.finAuto = true; // сумма из начислений Ozon; пока идёт пересчёт, обновляем её сами
  }
  return before !== key();
}
function applyOzonToData(orders, fin) {
  var data = readData();
  if (!data || !data.builds) return;
  var changed = false;
  data.builds.forEach(function (b) {
    var m = b.ozon;
    if (!m || !m.postingId) return;
    if (orders[m.postingId] && applyPosting(b, orders[m.postingId], data.settings)) changed = true;
    if (fin && fin[m.postingId] && applyOzonFinance(b, fin[m.postingId])) changed = true;
  });
  if (!changed) return;
  writeData(JSON.stringify(data));
  bumpAuto('Ozon');
}

/* ---------- Wildberries (FBS) ----------
   Токен — из кабинета продавца WB: Профиль → Настройки → Доступ к API, категории «Маркетплейс», «Статистика»
   и «Возвраты», только чтение. Хранится только в свойствах этого скрипта. Раз в 5 минут скрипт забирает
   сборочные задания за 30 дней и их статусы, раз в час — отчёт реализации (сколько придёт за заказ),
   раз в 10 минут — заявки покупателей на возврат. В кабинете WB скрипт ничего не меняет. */
function connectWb() {
  var ui = SpreadsheetApp.getUi();
  var res = ui.prompt('Подключение Wildberries', 'Вставьте токен API из кабинета продавца WB (категории «Маркетплейс», «Статистика», «Возвраты», только чтение). Он сохранится только в этой таблице.', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  var token = res.getResponseText().trim();
  if (!token) return;
  try { wbFetch(token, WB_MP, '/api/v3/orders?limit=1&next=0'); }
  catch (err) { ui.alert('Не удалось подключиться: ' + err.message); return; }
  var props = PropertiesService.getScriptProperties();
  props.setProperty('wbToken', token);
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'wbPoll') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('wbPoll').timeBased().everyMinutes(5).create();
  var n = wbPollLocked(true);
  var err = readWb().error;
  ui.alert(err ? 'Wildberries подключён, но заказы получить не удалось: ' + err
    : 'Wildberries подключён.\nНайдено сборочных заданий за последние 30 дней: ' + n + '.\nДальше заказы проверяются автоматически каждые 5 минут, возвраты — каждые 10.\nВозвраты в приложении включаются в Настройки → «Интеграции» → Wildberries.');
}
function pollWbMenu() {
  var ui = SpreadsheetApp.getUi();
  if (!wbToken()) { ui.alert('Wildberries не подключён: меню OPEN Computers → «Подключить Wildberries».'); return; }
  var n = wbPollLocked(true);
  var err = readWb().error;
  ui.alert(err ? 'Ошибка: ' + err : 'Готово. Новых и изменённых заказов: ' + n + '.');
}
function disconnectWb() {
  PropertiesService.getScriptProperties().deleteProperty('wbToken');
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'wbPoll') ScriptApp.deleteTrigger(t); });
  SpreadsheetApp.getUi().alert('Wildberries отключён. Токен удалён из таблицы.');
}
function wbToken() { return PropertiesService.getScriptProperties().getProperty('wbToken') || ''; }

function wbFetch(token, host, path, method, body) {
  var opt = { method: method || 'get', headers: { 'Authorization': token }, muteHttpExceptions: true };
  if (body) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(body); }
  var r = UrlFetchApp.fetch(host + path, opt);
  var code = r.getResponseCode(), text = r.getContentText();
  var need = host === WB_STAT ? '«Статистика»' : host === WB_RET ? '«Возвраты»' : '«Маркетплейс»';
  if (code === 401 || code === 403) throw new Error('токен не подходит или у него нет доступа к категории ' + need + ' (код ' + code + ')');
  if (code === 429) throw new Error('WB просит подождать: слишком много запросов');
  if (code >= 300) {
    var msg = '';
    try { var j = JSON.parse(text); msg = j.detail || j.message || j.title || ''; } catch (e) {}
    throw new Error('WB ответил ' + code + ': ' + (msg || text.slice(0, 200)));
  }
  return JSON.parse(text || '{}');
}

/* запуск по расписанию: аргумент — служебное событие Google, поэтому принудительной проверки здесь нет */
function wbPoll() { return wbPollLocked(false); }
function wbPollLocked(force) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return 0;
  try { return wbPollInner(force); } finally { lock.releaseLock(); }
}

var WB_FINAL = { sold: 1, canceled: 1, canceled_by_client: 1, declined_by_client: 1, defect: 1, canceled_by_missed_call: 1 };
function normWbOrder(o, st) {
  if (!o || !o.id) return null;
  var price = Math.round(((o.convertedPrice || o.price || 0) / 100) * 100) / 100;
  var name = String(o.article || ('Артикул WB ' + (o.nmId || '')));
  return {
    id: String(o.id), rid: String(o.rid || ''), status: String((st && st.wbStatus) || 'waiting'), substatus: String((st && st.supplierStatus) || 'new'),
    created: localTime(o.createdAt), shipDate: '', items: [{ offerId: String(o.article || ''), name: name, count: 1, price: price }], total: price
  };
}
function wbPollInner(force) {
  var token = wbToken();
  if (!token) return 0;
  var store = readWb(), now = new Date(), count = 0, raw = {};
  try {
    var next = 0, pages = 0;
    var from = Math.floor((now.getTime() - 29 * 86400000) / 1000), to = Math.floor(now.getTime() / 1000);
    while (true) {
      var res = wbFetch(token, WB_MP, '/api/v3/orders?limit=1000&next=' + next + '&dateFrom=' + from + '&dateTo=' + to);
      (res.orders || []).forEach(function (o) { if (o && o.id) raw[o.id] = o; });
      if (!res.orders || res.orders.length < 1000 || !res.next || ++pages >= 20) break;
      next = res.next;
    }
    // статусы: свежие задания и привязанные, которые ещё не дошли до конца
    var ids = Object.keys(raw).map(Number), data = readData();
    ((data && data.builds) || []).forEach(function (b) {
      var m = b.wb;
      if (m && m.orderId && !raw[m.orderId] && !WB_FINAL[m.status] && store.orders[m.orderId]) ids.push(+m.orderId);
    });
    var st = {};
    for (var i = 0; i < ids.length; i += 1000) {
      var sr = wbFetch(token, WB_MP, '/api/v3/orders/status', 'post', { orders: ids.slice(i, i + 1000) });
      (sr.orders || []).forEach(function (s) { st[s.id] = s; });
    }
    ids.forEach(function (id) {
      var old = store.orders[id], n = raw[id] ? normWbOrder(raw[id], st[id]) : old && Object.assign({}, old, { status: String((st[id] && st[id].wbStatus) || old.status), substatus: String((st[id] && st[id].supplierStatus) || old.substatus) });
      if (!n) return;
      if (!old || old.status !== n.status || old.substatus !== n.substatus) count++;
      n.updated = now.toISOString();
      store.orders[n.id] = n;
    });
    store.polledAt = now.toISOString();
    store.error = '';
  } catch (err) {
    store.error = String(err && err.message || err);
  }
  var keep = now.getTime() - WB_KEEP_DAYS * 86400000;
  Object.keys(store.orders).forEach(function (id) { var o = store.orders[id]; if (new Date(o.updated || o.created).getTime() < keep) delete store.orders[id]; });
  try { wbFinance(token, store, force); } catch (err) { store.finError = String(err && err.message || err); }
  writeWb(store);
  applyWbToData(store.orders, store.fin || {});
  wbReturnsPoll(token, store, force);
  return count;
}

/* Отчёт реализации WB: строки связываются с заказом по srid (он равен rid сборочного задания).
   К выплате — «к перечислению продавцу» по продажам минус возвраты, логистика и штрафы. WB формирует отчёт
   раз в неделю, поэтому точная сумма появляется не сразу; до этого — оценка по комиссии площадки. */
function wbFinance(token, store, force) {
  var props = PropertiesService.getScriptProperties();
  if (!force && Date.now() - +(props.getProperty('wbFinAt') || 0) < 55 * 60000) return;
  var data = readData();
  if (!data || !data.builds) return;
  var weekAgo = Utilities.formatDate(new Date(Date.now() - 7 * 86400000), Session.getScriptTimeZone(), 'yyyy-MM-dd'), need = {};
  data.builds.forEach(function (b) {
    var m = b.wb, o = m && store.orders[m.orderId];
    if (!m || !m.orderId || (m.fin && m.fin.paidOn && m.fin.paidOn < weekAgo)) return;
    if (b.status !== 'Продан' && !(o && o.status === 'sold')) return;
    var rid = (o && o.rid) || m.rid;
    if (rid) need[rid] = m.orderId;
  });
  if (!Object.keys(need).length) return;
  props.setProperty('wbFinAt', String(Date.now()));
  store.fin = store.fin || {};
  var to = new Date(), from = new Date(to.getTime() - 45 * 86400000), rrdid = 0, guard = 0, acc = {};
  while (true) {
    var rows;
    try {
      rows = wbFetch(token, WB_STAT, '/api/v5/supplier/reportDetailByPeriod?dateFrom=' + ymdOf(from) + '&dateTo=' + ymdOf(to) + '&limit=100000&rrdid=' + rrdid);
    } catch (err) {
      if (/код 429/.test(err.message) || /подождать/.test(err.message)) return; // отчёт можно запрашивать раз в минуту — попробуем в следующий раз
      throw err;
    }
    if (!Array.isArray(rows) || !rows.length) break;
    rows.forEach(function (r) {
      var id = need[r.srid];
      if (!id) return;
      var a = acc[id] = acc[id] || { gross: 0, net: 0, parts: {}, on: '' };
      var sale = r.doc_type_name === 'Продажа', ret = r.doc_type_name === 'Возврат', pay = +r.ppvz_for_pay || 0, price = +r.retail_price_withdisc_rub || 0;
      var add = function (k, v) { v = +v || 0; if (v) a.parts[k] = Math.round(((a.parts[k] || 0) + v) * 100) / 100; };
      if (sale) { a.gross += price; a.net += pay; add('wb_commission', price - pay); var d = String(r.rr_dt || r.sale_dt || '').slice(0, 10); if (d > a.on) a.on = d; }
      if (ret) { a.gross -= price; a.net -= pay; add('wb_commission', -(price - pay)); }
      a.net -= (+r.delivery_rub || 0) + (+r.penalty || 0) + (+r.rebill_logistic_cost || 0);
      a.net += +r.additional_payment || 0;
      add('delivery', r.delivery_rub); add('penalty', r.penalty); add('rebill', r.rebill_logistic_cost); add('additional', -(+r.additional_payment || 0));
    });
    rrdid = rows[rows.length - 1].rrd_id || 0;
    if (rows.length < 100000 || !rrdid || ++guard >= 5) break;
  }
  Object.keys(acc).forEach(function (id) {
    var a = acc[id];
    if (!(a.gross > 0)) return; // продажа ещё не попала в отчёт
    var net = Math.round(a.net * 100) / 100;
    store.fin[id] = { commission: Math.round((a.gross - net) * 100) / 100, net: net, parts: Object.keys(a.parts).map(function (k) { return [k, a.parts[k]]; }), paidOn: a.on };
  });
  store.finError = '';
}

function readWb() {
  var m = readChunks(WB_SHEET) || {};
  return { orders: m.orders || {}, polledAt: m.polledAt || '', error: m.error || '', fin: m.fin || {}, finError: m.finError || '' };
}
function writeWb(store) { writeChunks(WB_SHEET, JSON.stringify(store)); }
function wbInfo() {
  var store = readWb();
  var orders = Object.keys(store.orders).map(function (id) { return store.orders[id]; })
    .sort(function (a, b) { return String(b.created).localeCompare(String(a.created)); });
  return { connected: !!wbToken(), polledAt: store.polledAt, error: store.error, finError: store.finError, orders: orders };
}

/* статусы привязанных сборок (та же логика есть в app.js — wbAppStatus) */
function wbAppStatus(o) {
  var w = o.status, s = o.substatus;
  if (w === 'sold') return 'Продан';
  if (WB_FINAL[w] || s === 'cancel' || s === 'reject' || s === 'cancel_missed_call') return 'Отменён';
  if (s === 'complete' || s === 'deliver' || /^(sorted|ready_for_pickup|postponed_delivery|accepted_by_carrier|sent_to_carrier)$/.test(w)) return 'В доставке';
  if (s === 'new' || s === 'confirm') return 'В продаже';
  return '';
}
function applyWbOrder(b, o, settings) {
  var m = b.wb;
  var changed = (m.status || '') !== o.status || (m.substatus || '') !== o.substatus;
  m.status = o.status; m.substatus = o.substatus; if (o.rid) m.rid = o.rid;
  return applyAppStatus(b, m, wbAppStatus(o), settings) || changed;
}
function applyWbFinance(b, f) {
  var m = b.wb, key = function () { return JSON.stringify([m.fin, b.sale, b.received, b.fee, b.paidAt, !!m.estimated, !!m.finAuto]); }, before = key();
  m.fin = { commission: f.commission, net: f.net, paidOn: f.paidOn, po: '', parts: f.parts };
  if (b.status === 'Продан' && (m.estimated || m.finAuto) && f.net > 0) {
    var net = Math.round(f.net * 100) / 100;
    if (net > b.sale) b.sale = net;
    b.received = net;
    b.fee = Math.round((b.sale - net) * 100) / 100;
    if (f.paidOn) b.paidAt = f.paidOn + 'T12:00';
    m.estimated = false; m.finAuto = true;
  }
  return before !== key();
}
function applyWbToData(orders, fin) {
  var data = readData();
  if (!data || !data.builds) return;
  var changed = false;
  data.builds.forEach(function (b) {
    var m = b.wb;
    if (!m || !m.orderId) return;
    if (orders[m.orderId] && applyWbOrder(b, orders[m.orderId], data.settings)) changed = true;
    if (fin && fin[m.orderId] && applyWbFinance(b, fin[m.orderId])) changed = true;
  });
  if (!changed) return;
  writeData(JSON.stringify(data));
  bumpAuto('Wildberries');
}

/* заявки покупателей на возврат (в том виде, что и возвраты Маркета); заказ находим по srid = rid */
function wbReturnsPoll(token, store, force) {
  var props = PropertiesService.getScriptProperties();
  if (!force && Date.now() - +(props.getProperty('wbRetAt') || 0) < 9.5 * 60000) return 0;
  props.setProperty('wbRetAt', String(Date.now()));
  var rs = readWbReturns(), now = new Date(), count = 0, byRid = {};
  Object.keys(store.orders).forEach(function (id) { var o = store.orders[id]; if (o.rid) byRid[o.rid] = id; });
  try {
    [false, true].forEach(function (arch) {
      var res = wbFetch(token, WB_RET, '/api/v1/claims?is_archive=' + arch + '&limit=200&offset=0');
      (res.claims || []).forEach(function (c) { var n = normWbReturn(c, byRid, arch); if (n) { rs.list[n.id] = n; count++; } });
    });
    rs.polledAt = now.toISOString();
    rs.error = '';
  } catch (err) { rs.error = String(err && err.message || err); }
  var keep = now.getTime() - RETURNS_KEEP_DAYS * 86400000;
  Object.keys(rs.list).forEach(function (id) { var x = rs.list[id]; if (new Date(x.updated || x.created).getTime() < keep) delete rs.list[id]; });
  writeChunks(WB_RETURNS_SHEET, JSON.stringify(rs));
  return count;
}
var WB_CLAIM = { 0: 'На рассмотрении', 1: 'Отказ', 2: 'Одобрено' };
var WB_CLAIM_EX = { 0: 'На рассмотрении', 1: 'Остаётся у покупателя', 2: 'Без возврата товара', 5: 'Без возврата товара', 8: 'Проверка на складе WB', 10: 'Возвращается продавцу' };
function normWbReturn(c, byRid, arch) {
  if (!c || !c.id) return null;
  return {
    id: 'wb-' + c.id, src: 'wb', orderId: byRid[c.srid] || String(c.srid || ''), rid: String(c.srid || ''), type: 'RETURN',
    created: localTime(c.dt), updated: String(c.dt_update || c.dt || ''), shipmentStatus: 'ex' + (c.status_ex == null ? '' : c.status_ex),
    statusText: WB_CLAIM_EX[c.status_ex] || 'Статус ' + c.status_ex, refundStatus: 'st' + (c.status == null ? '' : c.status), refundText: WB_CLAIM[c.status] || '',
    archived: !!arch, needsAnswer: !arch && (c.actions || []).length > 0, refundAmount: +c.price || 0, compensation: 0, fast: false,
    reason: String(c.user_comment || ''), product: String(c.imt_name || ''), photos: (c.photos || []).length, pickup: '', items: []
  };
}
function readWbReturns() {
  var m = readChunks(WB_RETURNS_SHEET) || {};
  return { list: m.list || {}, polledAt: m.polledAt || '', error: m.error || '' };
}
function wbReturnsInfo() {
  var st = readWbReturns();
  var list = Object.keys(st.list).map(function (id) { return st.list[id]; })
    .sort(function (a, b) { return String(b.created).localeCompare(String(a.created)); });
  return { on: !!wbToken(), polledAt: st.polledAt, error: st.error, list: list };
}

/* ---------- Авито (заказы с Авито Доставкой) ----------
   Client ID и Client secret — из кабинета Авито: Профиль → Интеграции и API (для бизнес-аккаунта).
   Хранятся только в свойствах этого скрипта. Раз в 5 минут скрипт забирает заказы за 30 дней: в заказе Авито
   сразу есть сумма к получению и комиссия, а возврат — внутри заказа (returnPolicy). В кабинете ничего не меняет. */
function connectAvito() {
  var ui = SpreadsheetApp.getUi();
  var r1 = ui.prompt('Подключение Авито (шаг 1 из 2)', 'Вставьте Client ID из кабинета Авито: Профиль → Интеграции и API.', ui.ButtonSet.OK_CANCEL);
  if (r1.getSelectedButton() !== ui.Button.OK) return;
  var id = r1.getResponseText().trim();
  if (!id) return;
  var r2 = ui.prompt('Подключение Авито (шаг 2 из 2)', 'Вставьте Client secret. Он сохранится только в этой таблице.', ui.ButtonSet.OK_CANCEL);
  if (r2.getSelectedButton() !== ui.Button.OK) return;
  var secret = r2.getResponseText().trim();
  if (!secret) return;
  var props = PropertiesService.getScriptProperties();
  try {
    var tok = avitoNewToken(id, secret);
    avitoGet(tok, '/order-management/1/orders?page=1&limit=1');
  } catch (err) { ui.alert('Не удалось подключиться: ' + err.message); return; }
  props.setProperty('avClient', id);
  props.setProperty('avSecret', secret);
  props.deleteProperty('avToken');
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'avitoPoll') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('avitoPoll').timeBased().everyMinutes(5).create();
  var n = avitoPollLocked(true);
  var err = readAvito().error;
  ui.alert(err ? 'Авито подключён, но заказы получить не удалось: ' + err
    : 'Авито подключён.\nНайдено заказов с Авито Доставкой за последние 30 дней: ' + n + '.\nДальше заказы и возвраты проверяются автоматически каждые 5 минут.\nВозвраты в приложении включаются в Настройки → «Интеграции» → Авито.');
}
function pollAvitoMenu() {
  var ui = SpreadsheetApp.getUi();
  if (!avitoCfg()) { ui.alert('Авито не подключён: меню OPEN Computers → «Подключить Авито».'); return; }
  var n = avitoPollLocked(true);
  var err = readAvito().error;
  ui.alert(err ? 'Ошибка: ' + err : 'Готово. Новых и изменённых заказов: ' + n + '.');
}
function disconnectAvito() {
  var props = PropertiesService.getScriptProperties();
  ['avClient', 'avSecret', 'avToken'].forEach(function (k) { props.deleteProperty(k); });
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'avitoPoll') ScriptApp.deleteTrigger(t); });
  SpreadsheetApp.getUi().alert('Авито отключён. Client ID и Client secret удалены из таблицы.');
}
function avitoCfg() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('avClient'), secret = props.getProperty('avSecret');
  return id && secret ? { id: id, secret: secret } : null;
}
function avitoNewToken(id, secret) {
  var r = UrlFetchApp.fetch(AV_API + '/token', { method: 'post', muteHttpExceptions: true, contentType: 'application/x-www-form-urlencoded',
    payload: { grant_type: 'client_credentials', client_id: id, client_secret: secret } });
  var code = r.getResponseCode(), j = {};
  try { j = JSON.parse(r.getContentText() || '{}'); } catch (e) {}
  if (code >= 300 || !j.access_token) throw new Error('Client ID или Client secret не подходят (код ' + code + (j.error_description || j.error ? ': ' + (j.error_description || j.error) : '') + ')');
  return { token: j.access_token, exp: Date.now() + (+j.expires_in || 86400) * 1000 };
}
/* временный ключ доступа живёт сутки — храним и обновляем заранее */
function avitoToken(fresh) {
  var props = PropertiesService.getScriptProperties(), cfg = avitoCfg();
  if (!cfg) return null;
  var t = JSON.parse(props.getProperty('avToken') || 'null');
  if (fresh || !t || t.exp - Date.now() < 10 * 60000) { t = avitoNewToken(cfg.id, cfg.secret); props.setProperty('avToken', JSON.stringify(t)); }
  return t;
}
function avitoGet(tok, path) {
  var r = UrlFetchApp.fetch(AV_API + path, { method: 'get', headers: { 'Authorization': 'Bearer ' + tok.token }, muteHttpExceptions: true });
  var code = r.getResponseCode(), text = r.getContentText();
  if (code === 401) throw new Error('ключ доступа Авито устарел (код 401)');
  if (code === 403) throw new Error('у приложения нет доступа к заказам Авито Доставки (код 403) — нужен бизнес-аккаунт с подключённой доставкой');
  if (code === 429) throw new Error('Авито просит подождать: слишком много запросов');
  if (code >= 300) {
    var msg = '';
    try { var j = JSON.parse(text); msg = (j.error && (j.error.message || j.error)) || j.message || ''; } catch (e) {}
    throw new Error('Авито ответил ' + code + ': ' + (msg || text.slice(0, 200)));
  }
  return JSON.parse(text || '{}');
}
/* запрос с повтором: если ключ доступа устарел раньше срока — берём новый */
function avitoCall(path) {
  try { return avitoGet(avitoToken(false), path); }
  catch (err) { if (/код 401/.test(err.message)) return avitoGet(avitoToken(true), path); throw err; }
}

function avitoPoll() { return avitoPollLocked(false); }
function avitoPollLocked(force) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return 0;
  try { return avitoPollInner(force); } finally { lock.releaseLock(); }
}

var AV_FINAL = { canceled: 1, closed: 1 };
function normAvitoOrder(o) {
  if (!o || !o.id) return null;
  var p = o.prices || {}, rp = o.returnPolicy || {}, sc = o.schedules || {}, dl = o.delivery || {};
  var items = (o.items || []).map(function (it) {
    var ip = it.prices || {}, q = +it.count || 1;
    return { offerId: String(it.id || it.avitoId || ''), name: String(it.title || 'Товар'), count: q, price: Math.round((+ip.total || +ip.price || 0) * 100) / 100 };
  });
  var sale = Math.round(((+p.price || 0) - (+p.discount || 0)) * 100) / 100;
  return {
    id: String(o.id), mpId: String(o.marketplaceId || ''), status: String(o.status || ''), substatus: '',
    created: localTime(o.createdAt), updated: String(o.updatedAt || o.createdAt || ''), shipDate: localTime(sc.shipTill).slice(0, 10), confirmTill: localTime(sc.confirmTill),
    items: items, total: sale || Math.round(items.reduce(function (a, it) { return a + it.price; }, 0) * 100) / 100,
    payout: Math.round((+p.total || 0) * 100) / 100, commission: Math.round((+p.commission || 0) * 100) / 100,
    returnStatus: String(rp.returnStatus || ''), returnTrack: String(rp.trackingNumber || ''), service: String(dl.serviceName || '')
  };
}
function avitoPollInner(force) {
  if (!avitoCfg()) return 0;
  var store = readAvito(), now = new Date(), count = 0, seen = {};
  var put = function (o) {
    var n = normAvitoOrder(o);
    if (!n) return;
    var old = store.orders[n.id];
    if (!old || old.status !== n.status || old.returnStatus !== n.returnStatus) count++;
    n.seen = now.toISOString();
    store.orders[n.id] = n; seen[n.id] = true;
  };
  try {
    var from = Math.floor((now.getTime() - 30 * 86400000) / 1000), page = 1;
    while (true) {
      var res = avitoCall('/order-management/1/orders?dateFrom=' + from + '&page=' + page + '&limit=20');
      var d = res.result || res.data || res;
      (d.orders || []).forEach(put);
      if (!d.hasMore || !(d.orders || []).length || ++page > 60) break;
    }
    // привязанные заказы старше 30 дней, которые ещё не закрыты, — по номерам
    var data = readData(), ids = [];
    ((data && data.builds) || []).forEach(function (b) { var m = b.avito; if (m && m.orderId && !seen[m.orderId] && !AV_FINAL[m.status]) ids.push(m.orderId); });
    for (var i = 0; i < ids.length && i < 100; i += 20) {
      var r2 = avitoCall('/order-management/1/orders?' + ids.slice(i, i + 20).map(function (x) { return 'ids=' + encodeURIComponent(x); }).join('&') + '&limit=20');
      ((r2.result || r2.data || r2).orders || []).forEach(put);
    }
    store.polledAt = now.toISOString();
    store.error = '';
  } catch (err) {
    store.error = String(err && err.message || err);
  }
  var keep = now.getTime() - AV_KEEP_DAYS * 86400000;
  Object.keys(store.orders).forEach(function (id) { var o = store.orders[id]; if (new Date(o.seen || o.updated).getTime() < keep) delete store.orders[id]; });
  writeAvito(store);
  applyAvitoToData(store.orders);
  return count;
}
function readAvito() {
  var m = readChunks(AV_SHEET) || {};
  return { orders: m.orders || {}, polledAt: m.polledAt || '', error: m.error || '' };
}
function writeAvito(store) { writeChunks(AV_SHEET, JSON.stringify(store)); }
function avitoInfo() {
  var store = readAvito();
  var orders = Object.keys(store.orders).map(function (id) { return store.orders[id]; })
    .sort(function (a, b) { return String(b.created).localeCompare(String(a.created)); });
  return { connected: !!avitoCfg(), polledAt: store.polledAt, error: store.error, finError: '', orders: orders };
}

/* статусы привязанных сборок (та же логика есть в app.js — avitoAppStatus); возврат и спор статус не двигают */
function avitoAppStatus(o) {
  var s = o.status;
  if (s === 'canceled') return 'Отменён';
  if (s === 'delivered' || s === 'closed') return 'Продан';
  if (s === 'in_transit') return 'В доставке';
  if (s === 'on_confirmation' || s === 'ready_to_ship') return 'В продаже';
  return '';
}
function applyAvitoOrder(b, o, settings) {
  var m = b.avito;
  var changed = (m.status || '') !== o.status || (m.returnStatus || '') !== o.returnStatus || (m.shipBy || '') !== o.shipDate;
  m.status = o.status; m.returnStatus = o.returnStatus; m.shipBy = o.shipDate;
  var moved = applyAppStatus(b, m, avitoAppStatus(o), settings);
  // сумма к получению известна сразу из заказа; деньги приходят, когда заказ закрыт
  if (b.status === 'Продан' && o.payout > 0 && (m.estimated || m.finAuto)) {
    var before = JSON.stringify([b.received, b.fee, b.paidAt, m.estimated, m.fin]);
    if (o.payout > b.sale) b.sale = o.payout;
    b.received = o.payout;
    b.fee = Math.round((b.sale - o.payout) * 100) / 100;
    var paid = o.status === 'closed' ? String(localTime(o.updated)).slice(0, 10) : '';
    m.fin = { commission: Math.round((b.sale - o.payout) * 100) / 100, net: o.payout, paidOn: paid, po: '', parts: o.commission ? [['commission', o.commission]] : [] };
    if (paid) { b.paidAt = paid + 'T12:00'; m.estimated = false; } else m.estimated = true;
    m.finAuto = true;
    if (before !== JSON.stringify([b.received, b.fee, b.paidAt, m.estimated, m.fin])) changed = true;
  }
  return moved || changed;
}
function applyAvitoToData(orders) {
  var data = readData();
  if (!data || !data.builds) return;
  var changed = false;
  data.builds.forEach(function (b) {
    var m = b.avito;
    if (m && m.orderId && orders[m.orderId] && applyAvitoOrder(b, orders[m.orderId], data.settings)) changed = true;
  });
  if (!changed) return;
  writeData(JSON.stringify(data));
  bumpAuto('Авито');
}
/* возвраты Авито — из самих заказов: «на возврате», спор или returnPolicy */
var AV_RET_TEXT = { in_transit: 'Возврат едет к вам', ready_to_pickup: 'Возврат ждёт вас в пункте выдачи', self_return: 'Покупатель вернёт товар сам' };
function avitoReturnsInfo() {
  var store = readAvito(), list = [];
  Object.keys(store.orders).forEach(function (id) {
    var o = store.orders[id];
    if (!o.returnStatus && o.status !== 'on_return' && o.status !== 'in_dispute') return;
    list.push({ id: 'av-' + o.id, src: 'av', orderId: o.id, type: 'RETURN', created: localTime(o.updated), updated: o.updated,
      shipmentStatus: o.returnStatus || o.status, statusText: AV_RET_TEXT[o.returnStatus] || (o.status === 'in_dispute' ? 'Открыт спор' : 'На возврате'),
      refundStatus: o.status, refundText: o.status === 'in_dispute' ? 'Спор' : o.status === 'closed' ? 'Закрыт' : '', final: !!AV_FINAL[o.status],
      refundAmount: o.total, compensation: 0, fast: false, reason: '', product: o.items.map(function (i) { return i.name; }).join(', '), pickup: o.service, track: o.returnTrack, items: [] });
  });
  list.sort(function (a, b) { return String(b.created).localeCompare(String(a.created)); });
  return { on: !!avitoCfg(), polledAt: store.polledAt, error: store.error, list: list };
}

/* ---------- Возвраты и невыкупы Маркета — отдельное подключение ----------
   Включается своим пунктом меню и проверяется своим расписанием (раз в 10 минут), поэтому не влияет
   на синхронизацию данных и заказов. Хранится на скрытом листе «_returns»; приложение забирает
   список отдельным запросом, только если в нём включены возвраты. Данные приложения скрипт не меняет:
   что делать с вернувшимся компьютером, решает пользователь в приложении. */
function connectReturns() {
  var ui = SpreadsheetApp.getUi(), props = PropertiesService.getScriptProperties();
  if (!props.getProperty('marketToken')) { ui.alert('Сначала подключите Яндекс Маркет: меню OPEN Computers → «Подключить Яндекс Маркет».'); return; }
  props.setProperty('returnsOn', '1');
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'returnsPoll') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('returnsPoll').timeBased().everyMinutes(10).create();
  var n = returnsPoll(), err = readReturns().error;
  ui.alert(err ? 'Возвраты подключены, но получить их не удалось: ' + err
    : 'Возвраты и невыкупы Маркета подключены.\nНайдено за последние 30 дней: ' + n + '.\nДальше проверяются автоматически каждые 10 минут.\nВ приложении включите: Настройки → «Интеграции» → Яндекс Маркет → «Возвраты».');
}
function disconnectReturns() {
  PropertiesService.getScriptProperties().deleteProperty('returnsOn');
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'returnsPoll') ScriptApp.deleteTrigger(t); });
  SpreadsheetApp.getUi().alert('Синхронизация возвратов отключена. Заказы Маркета продолжают работать.');
}
function returnsPoll() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return 0;
  try { return returnsPollInner(); } finally { lock.releaseLock(); }
}
function ymdOf(d) { return Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd'); }
function returnsPollInner() {
  var props = PropertiesService.getScriptProperties();
  var token = props.getProperty('marketToken');
  if (!token || !props.getProperty('returnsOn')) return 0;
  var camps = JSON.parse(props.getProperty('marketCampaigns') || '[]');
  var store = readReturns(), now = new Date(), count = 0;
  // в первый раз — за 30 дней, дальше — изменившиеся со вчерашнего дня (с запасом)
  var from = store.polledAt ? new Date(new Date(store.polledAt).getTime() - 86400000) : new Date(now.getTime() - 30 * 86400000);
  try {
    camps.forEach(function (c) {
      var pageToken = '', guard = 0;
      do {
        var res = marketFetch(token, 'get', '/v2/campaigns/' + c.id + '/returns?limit=50&fromDate=' + ymdOf(from) + '&toDate=' + ymdOf(now)
          + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''));
        var r = res.result || res;
        (r.returns || []).forEach(function (x) { var n = normReturn(x, c.id); if (n) { store.list[n.id] = n; count++; } });
        pageToken = r.paging && r.paging.nextPageToken;
      } while (pageToken && ++guard < 40);
    });
    store.polledAt = now.toISOString();
    store.error = '';
  } catch (err) { store.error = String(err && err.message || err); }
  var keep = now.getTime() - RETURNS_KEEP_DAYS * 86400000;
  Object.keys(store.list).forEach(function (id) { var x = store.list[id]; if (new Date(x.updated || x.created).getTime() < keep) delete store.list[id]; });
  writeChunks(RETURNS_SHEET, JSON.stringify(store));
  return count;
}
function pickupText(p) {
  if (!p) return '';
  var a = p.address;
  var addr = !a ? '' : typeof a === 'string' ? a : a.fullAddress || [a.city, a.street, a.house].filter(function (v) { return v; }).join(', ');
  return [p.name, addr].filter(function (v) { return v; }).join(' — ');
}
/* из ответа Маркета берём то, что показываем в приложении: тип, статусы, решения, суммы и компенсацию */
function normReturn(x, campaignId) {
  if (!x || !x.id) return null;
  var refund = 0, comp = 0, items = (x.items || []).map(function (it) {
    var decisions = (it.decisions || []).map(function (d) {
      refund += +d.refundAmount || 0; comp += +d.partnerCompensation || 0;
      return { type: String(d.decisionType || ''), reason: String(d.reasonType || ''), comment: String(d.comment || ''), count: +d.count || 0,
        refund: +d.refundAmount || 0, comp: +d.partnerCompensation || 0, photos: (d.images || []).length };
    });
    return { sku: String(it.shopSku || it.offerId || it.marketSku || ''), count: +it.count || 1, decisions: decisions };
  });
  return {
    id: String(x.id), orderId: String(x.orderId || ''), campaignId: campaignId, type: String(x.returnType || ''),
    created: localTime(x.creationDate), updated: String(x.updateDate || x.creationDate || ''),
    refundStatus: String(x.refundStatus || ''), shipmentStatus: String(x.shipmentStatus || ''),
    refundAmount: +x.refundAmount || refund, compensation: comp, fast: !!x.fastReturn, pickup: pickupText(x.logisticPickupPoint), items: items
  };
}
function readReturns() {
  var m = readChunks(RETURNS_SHEET) || {};
  return { list: m.list || {}, polledAt: m.polledAt || '', error: m.error || '' };
}
function returnsInfo() {
  var props = PropertiesService.getScriptProperties();
  var st = readReturns();
  var list = Object.keys(st.list).map(function (id) { return st.list[id]; })
    .sort(function (a, b) { return String(b.created).localeCompare(String(a.created)); });
  return { on: !!props.getProperty('returnsOn') && !!props.getProperty('marketToken'), polledAt: st.polledAt, error: st.error, list: list };
}

/* ---------- Возвраты и невыкупы Ozon ----------
   Входят в подключение Ozon: проверяются вместе с заказами, но не чаще раза в 10 минут. Хранятся на скрытом
   листе «_ozreturns»; приложение забирает их вместе с возвратами Маркета (action 'returns'), если на устройстве
   включены возвраты Ozon. Данные приложения скрипт не меняет: что делать с вернувшимся ПК, решает пользователь. */
function ozonReturnsPoll(cfg, force) {
  var props = PropertiesService.getScriptProperties();
  if (!force && Date.now() - +(props.getProperty('ozRetAt') || 0) < 9.5 * 60000) return 0;
  props.setProperty('ozRetAt', String(Date.now()));
  var store = readOzReturns(), now = new Date(), count = 0;
  var from = store.polledAt ? new Date(new Date(store.polledAt).getTime() - 86400000) : new Date(now.getTime() - 30 * 86400000);
  try {
    var lastId = 0, guard = 0;
    while (true) {
      var res = ozonFetch(cfg, '/v1/returns/list', { filter: { visual_status_change_moment: { time_from: from.toISOString(), time_to: now.toISOString() } }, limit: 500, last_id: lastId });
      var list = res.returns || (res.result && res.result.returns) || [];
      list.forEach(function (x) { var n = normOzReturn(x); if (n) { store.list[n.id] = n; count++; } });
      if (!res.has_next || !list.length || ++guard >= 20) break;
      lastId = list[list.length - 1].id;
    }
    store.polledAt = now.toISOString();
    store.error = '';
  } catch (err) { store.error = String(err && err.message || err); }
  var keep = now.getTime() - RETURNS_KEEP_DAYS * 86400000;
  Object.keys(store.list).forEach(function (id) { var x = store.list[id]; if (new Date(x.updated || x.created).getTime() < keep) delete store.list[id]; });
  writeChunks(OZ_RETURNS_SHEET, JSON.stringify(store));
  return count;
}
/* в том же виде, что возвраты Маркета; статус и его название Ozon присылает сам (visual.status) */
function normOzReturn(x) {
  if (!x || !x.id) return null;
  var st = (x.visual && x.visual.status) || {}, p = x.product || {}, pl = x.place || {}, lg = x.logistic || {};
  var price = p.price && +p.price.price || 0, q = +p.quantity || 1;
  return {
    id: 'oz-' + x.id, src: 'oz', orderId: String(x.posting_number || ''), type: /cancel|unredeem|невыкуп|отмен/i.test(String(x.type || '')) ? 'UNREDEEMED' : 'RETURN',
    created: localTime(lg.return_date || (x.visual && x.visual.change_moment)), updated: String((x.visual && x.visual.change_moment) || lg.return_date || ''),
    shipmentStatus: String(st.sys_name || ''), statusText: String(st.display_name || st.sys_name || ''), refundStatus: '',
    refundAmount: Math.round(price * q * 100) / 100, compensation: 0, fast: false, reason: String(x.return_reason_name || ''),
    product: String(p.name || p.offer_id || ''), pickup: [pl.name, pl.address].filter(function (v) { return v; }).join(' — '), items: []
  };
}
function readOzReturns() {
  var m = readChunks(OZ_RETURNS_SHEET) || {};
  return { list: m.list || {}, polledAt: m.polledAt || '', error: m.error || '' };
}
function ozonReturnsInfo() {
  var st = readOzReturns();
  var list = Object.keys(st.list).map(function (id) { return st.list[id]; })
    .sort(function (a, b) { return String(b.created).localeCompare(String(a.created)); });
  return { on: !!ozonCfg(), polledAt: st.polledAt, error: st.error, list: list };
}

/* ---------- Приложение сотрудника ----------
   Сотрудник входит по своему логину и паролю — их задаёт владелец в главном приложении (в данных лежит только
   «отпечаток» пароля). Ключ синхронизации сотруднику не выдаётся и не нужен: скрипт сам отдаёт ему только то,
   что нужно для работы (названия и количество деталей без цен, сборки к отправке без покупателей и сумм)
   и сам выполняет разрешённые ему действия — приёмку, сборку и отправку, — записывая их в данные. */
var W_TTL = 30 * 86400000, W_ITER = 500, WOPS_SHEET = '_wops';
function hexOf(bytes) { return bytes.map(function (b) { var v = (b + 256) % 256; return (v < 16 ? '0' : '') + v.toString(16); }).join(''); }
function wHash(salt, pass) {
  var dig = function (s) { return hexOf(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)); };
  var h = dig(salt + ':' + pass);
  for (var i = 1; i < W_ITER; i++) h = dig(salt + h);
  return h;
}
function workerApi(req) {
  if ((Math.floor(+req.build) || 0) < W_MIN_BUILD) return out({ ok: false, update: true, error: OLD_WORKER });
  var props = PropertiesService.getScriptProperties();
  // вход — под своей блокировкой: перебор паролей не должен тормозить синхронизацию, а счётчик попыток — сбиваться от одновременных запросов
  if (req.action === 'w-login') {
    var lk = LockService.getDocumentLock() || LockService.getScriptLock();
    if (!lk.tryLock(10000)) return out({ ok: false, error: 'busy' });
    try {
      var d0 = readData();
      return out(d0 ? wLogin(req, props, d0) : { ok: false, error: 'busy' });
    } catch (err) {
      return out({ ok: false, error: String(err && err.message || err) });
    } finally {
      lk.releaseLock();
    }
  }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return out({ ok: false, error: 'busy' });
  try {
    var data = readData();
    if (!data) return out({ ok: false, error: 'busy' }); // данные не прочитались — это не повод выкидывать сотрудника из приложения
    var now = wClock(req);
    var ses = wSession(req.token, props, data);
    if (!ses) return out({ ok: false, error: 'auth' });
    if (req.action === 'w-logout') { props.deleteProperty('wt_' + req.token); return out({ ok: true }); }
    if (req.action === 'w-state') return out({ ok: true, state: wState(data, ses, now) });
    if (req.action === 'w-photo-get' && ses.can.ship) {
      if (!wPhotoKnown(data, ses, String(req.photo || ''))) return out({ ok: false, error: 'Фото не найдено' });
      var wpg = photoGet(String(req.photo));
      return out(wpg ? { ok: true, data: wpg } : { ok: false, error: 'Фото уже удалено: хранятся последние ' + PHOTO_KEEP });
    }
    if (req.action === 'w-history' && ses.can.works) return out({ ok: true, history: wHistory(data, ses, req.month, now) });
    var op;
    if (req.action === 'w-receive' && ses.can.receive) op = wReceiveOp(data, ses, req.id);
    else if (req.action === 'w-accept' && ses.can.receive) op = wAcceptOps(data, ses, req);
    else if (req.action === 'w-fav' && ses.can.receive) op = wFavOp(data, req);
    else if (req.action === 'w-check' && ses.can.ship) op = wCheckOp(data, ses, req);
    else if (req.action === 'w-photo' && ses.can.ship) op = wPhotoOp(data, ses, req);
    else if (req.action === 'w-photo-del' && ses.can.ship) op = wPhotoDelOp(data, ses, req);
    else if (req.action === 'w-recv-fix' && ses.can.receive) op = wRecvFix(data, ses, req, now);
    else if (req.action === 'w-recv-undo' && ses.can.receive) op = wRecvUndo(data, ses, req, now);
    else if (req.action === 'w-build-undo' && ses.can.build) op = wBuildUndo(data, ses, req, now);
    else if (req.action === 'w-ship-undo' && ses.can.ship) op = wShipUndo(data, ses, req, now);
    else if (req.action === 'w-unsell' && ses.can.ship) op = wUnsell(data, ses, req, now);
    else if (req.action === 'w-work' && ses.can.works) op = wWorkOp(data, ses, req, now);
    else if (req.action === 'w-work-del' && ses.can.works) op = wWorkDelOp(data, ses, req, now);
    else if (req.action === 'w-build' && ses.can.build) {
      op = wBuildOp(data, ses, req, now);
      var autoWorks = op.error ? [] : wBuildWorks(data, ses, op);
      if (autoWorks.length) op = { list: [op].concat(autoWorks) }; // сборка сама попадает в «Мои записи»
    }
    else if (req.action === 'w-ship' && ses.can.ship) {
      var sb = (data.builds || []).filter(function (b) { return b.id === +req.id; })[0];
      if (!sb || sb.status !== 'В продаже' || !wMine(data, ses, sb)) return out({ ok: false, error: 'Сборка уже не ждёт отправки — обновите список' });
      if (wCheckMissing(data, sb)) return out({ ok: false, error: 'Сначала заполните чек-лист: ' + wCheckMissing(data, sb) });
      op = { t: 'ship', id: +req.id, sale: wPrice(req.sale) };
      var shipWorks = wShipWorks(data, ses, sb);
      if (shipWorks.length) op = { list: [op].concat(shipWorks) }; // пункты чек-листа сами попадают в «Мои записи»
    } else if (req.action === 'w-link' && ses.can.ship) op = wLinkOp(data, ses, req);
    else if (req.action === 'w-sell' && ses.can.ship) {
      op = wSellOp(data, ses, req);
      var sellWorks = op.error || !req.shipped ? [] : wShipWorks(data, ses, wFreeBuild(data, ses, req.id));
      if (sellWorks.length) op = { list: [op].concat(sellWorks) };
    }
    else return out({ ok: false, error: 'forbidden' });
    if (op.error) return out({ ok: false, error: op.error });
    // поступление — несколько действий сразу: либо применяются все, либо ни одно
    var ops = op.list || [op];
    for (var oi = 0; oi < ops.length; oi++) {
      ops[oi].staff = ses.staff.id; ops[oi].loc = ses.loc; ops[oi].at = now;
      var msg = applyWorkerOp(data, ops[oi]);
      if (msg) return out({ ok: false, error: msg });
    }
    writeData(JSON.stringify(data));
    var opRev = bumpAuto('Сотрудник: ' + ses.staff.name);
    var log = readChunks(WOPS_SHEET) || [];
    ops.forEach(function (o) { o.rev = opRev; log.push(o); });
    writeChunks(WOPS_SHEET, JSON.stringify(log.slice(-300)));
    return out({ ok: true, state: wState(data, ses, now) });
  } catch (err) {
    return out({ ok: false, error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}
/* время устройства сотрудника: часовой пояс проекта скрипта может отличаться от местного, и тогда товар,
   принятый только что, считался бы ещё не пришедшим. Сильно расходящееся время не принимаем */
function wClock(req) {
  var v = String(req.now || ''), srv = nowLocal();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return srv;
  return Math.abs(new Date(v + ':00Z').getTime() - new Date(srv + ':00Z').getTime()) <= 26 * 3600000 ? v : srv;
}
/* вход: после пяти неверных паролей подряд — пауза 15 минут. Счётчик ведём только для настоящих логинов:
   иначе перебор выдуманных имён засорил бы хранилище скрипта. Неизвестный логин проверяется так же долго */
function wLogin(req, props, data) {
  var login = String(req.login || '').trim().toLowerCase().slice(0, 40), pass = String(req.password || '').slice(0, 200);
  var st = (data.staff || []).filter(function (x) { return x.app && x.app.on && x.active !== false && String(x.app.login || '').toLowerCase() === login; })[0];
  var fk = 'wf_' + (st ? st.id : ''), f = st ? JSON.parse(props.getProperty(fk) || '{"n":0,"until":0}') : { n: 0, until: 0 };
  if (f.until > Date.now()) return { ok: false, error: 'locked', wait: Math.ceil((f.until - Date.now()) / 60000) };
  var good = wHash(st ? st.app.salt : 'x', pass) === (st ? st.app.hash : '');
  if (!login || !pass || !st || !good) {
    if (st) {
      f.n = (f.n || 0) + 1;
      if (f.n >= 5) { f.until = Date.now() + 15 * 60000; f.n = 0; }
      props.setProperty(fk, JSON.stringify(f));
    }
    return { ok: false, error: 'login' };
  }
  props.deleteProperty(fk);
  var token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  props.setProperty('wt_' + token, JSON.stringify({ s: st.id, r: +st.app.rev || 0, exp: Date.now() + W_TTL }));
  var all = props.getProperties(), now = Date.now(); // заодно убираем просроченные входы
  Object.keys(all).forEach(function (k) { if (k.indexOf('wt_') === 0) { try { if (JSON.parse(all[k]).exp < now) props.deleteProperty(k); } catch (e) { props.deleteProperty(k); } } });
  return { ok: true, token: token, state: wState(data, wSession(token, props, data), wClock(req)) };
}
/* вход действует, пока сотрудник работает, доступ включён и владелец не нажал «выйти на всех устройствах» */
function wSession(token, props, data) {
  if (!token) return null;
  var t = JSON.parse(props.getProperty('wt_' + token) || 'null');
  if (!t || t.exp < Date.now()) { if (t) props.deleteProperty('wt_' + token); return null; }
  var st = (data.staff || []).filter(function (x) { return x.id === t.s; })[0];
  if (!st || !st.app || !st.app.on || st.active === false || (+st.app.rev || 0) !== t.r) return null;
  var sec = st.app.sections || [], locs = data.locations || [];
  var loc = st.app.loc && locs.some(function (l) { return l.id === st.app.loc; }) ? st.app.loc : (locs[0] && locs[0].id) || 'loc_main';
  return { staff: st, loc: loc, can: { receive: sec.indexOf('receive') >= 0, build: sec.indexOf('build') >= 0, ship: sec.indexOf('ship') >= 0, works: sec.indexOf('works') >= 0 && wPayMode(st) === 'piece' } };
}
/* магазины: если торговых точек несколько, у каждой свои сборки — те же правила, что recShopIn в главном приложении.
   Сотрудник работает в своём магазине; привязанный к складу — в магазине из карточки, иначе в первом */
function wStores(data) { return (data.locations || []).filter(function (l) { return l && l.kind === 'store'; }); }
function wStoreOk(data, id) { return !!id && wStores(data).some(function (l) { return l.id === id; }); }
function wFirstShop(data) { var s = wStores(data)[0] || (data.locations || [])[0]; return s ? s.id : ''; }
function wStaffShop(data, st) {
  if (st && wStoreOk(data, st.shop)) return st.shop;
  if (st && st.app && wStoreOk(data, st.app.loc)) return st.app.loc;
  return wFirstShop(data);
}
function wBuildShop(data, b) {
  if (wStoreOk(data, b.shop)) return b.shop;
  if (b.builtBy) {
    var s = (data.staff || []).filter(function (v) { return v.id === b.builtBy; })[0];
    if (s && wStoreOk(data, s.shop)) return s.shop;
    if (s && s.app && wStoreOk(data, s.app.loc)) return s.app.loc;
  }
  return wFirstShop(data);
}
/* сборка магазина этого сотрудника; при одном магазине — любая */
function wMine(data, ses, b) {
  return !!b && (wStores(data).length < 2 || wBuildShop(data, b) === wStaffShop(data, ses.staff));
}
function wLocQty(x, loc, data) {
  if ((data.locations || []).length < 2) return +x.qty || 0;
  return (x.locs && +x.locs[loc]) || 0;
}
/* что видит сотрудник: только названия и количество, без цен, клиентов и денег */
function wState(data, ses, now) {
  var stock = data.stock || [], builds = data.builds || [], loc = ses.loc, today = now.slice(0, 10);
  var arrived = function (x) { return !!x.receivedAt && String(x.receivedAt) <= now; };
  var locName = ((data.locations || []).filter(function (l) { return l.id === loc; })[0] || {}).name || '';
  var tpl = (data.settings && data.settings.buildNameTemplate) || 'Сборка #{n}';
  var settings = data.settings || {};
  return {
    v: VERSION,
    checklist: ses.can.ship && wCheckCfg(data) ? { items: wCheckCfg(data).items, photo: wCheckCfg(data).photo, pay: wPayMode(ses.staff) === 'piece' ? wCheckPayView(data, ses) : {} } : null,
    works: ses.can.works ? wWorks(data, ses, now) : null,
    catInfo: (settings.categories || []).map(function (c) { return { name: c.name, icon: c.icon || '', single: !!c.single }; }),
    myParts: ses.can.receive ? (settings.myParts || []).map(function (p) { return { type: p.type, name: p.name, spec: p.spec || null, cat: p.cat || '' }; }) : [],
    favs: ses.can.receive ? (settings.favs || []) : [],
    platforms: ses.can.ship ? (settings.platforms || []).map(function (p) { return p.name; }) : [],
    orders: ses.can.ship || ses.can.build ? wOrders(data) : [],
    free: ses.can.ship ? builds.filter(function (b) { return b.status === 'Черновик' && b.kind !== 'parts' && (b.components || []).length && wMine(data, ses, b); }).map(function (b) { return { id: b.id, name: b.name, parts: b.components.length, comps: wComps(b) }; }) : [],
    me: { name: ses.staff.name, role: ses.staff.role }, company: (data.settings && data.settings.companyName) || 'OPEN Computers', accent: (data.settings && data.settings.accent) || '',
    loc: (data.locations || []).length > 1 ? locName : '', can: ses.can, nextName: tpl.replace('{n}', String(builds.length + 1)),
    cats: ((data.settings && data.settings.categories) || []).map(function (c) { return c.name; }),
    stock: ses.can.build || ses.can.receive ? stock.filter(function (x) { return arrived(x) && wLocQty(x, loc, data) > 0; })
      .map(function (x) { return { id: x.id, name: x.name, cat: x.cat, qty: wLocQty(x, loc, data) }; }) : [],
    waiting: ses.can.receive ? stock.filter(function (x) { return !arrived(x) && (+x.qty || 0) > 0 && ((data.locations || []).length < 2 || wLocQty(x, loc, data) > 0); })
      .map(function (x) { return { id: x.id, name: x.name, cat: x.cat, qty: (data.locations || []).length < 2 ? +x.qty : wLocQty(x, loc, data), bought: String(x.purchaseAt || '').slice(0, 10), expected: String(x.receivedAt || '').slice(0, 10) }; }) : [],
    ship: ses.can.ship ? builds.filter(function (b) { return b.status === 'В продаже' && wMine(data, ses, b); }).map(function (b) {
      var m = b.market || b.ozon || b.wb || b.avito || null;
      return { id: b.id, name: b.name, platform: b.platform || '', src: b.market ? 'market' : b.ozon ? 'ozon' : b.wb ? 'wb' : b.avito ? 'avito' : '', sale: +b.sale || 0, unsell: b.soldBy === ses.staff.id && String(b.soldAt || '').slice(0, 10) === today, order: m ? String(m.orderId || m.postingId || '') : '', shipBy: (m && m.shipBy) || '', parts: (b.components || []).length, comps: wComps(b), check: wCheckCfg(data) ? wCheckRow(data, b) : null, need: m && m.offerId ? wNeed(data, b.market ? 'market' : b.ozon ? 'ozon' : b.wb ? 'wb' : 'avito', m.offerId) : null };
    }) : [],
    mine: builds.filter(function (b) { return b.builtBy === ses.staff.id && String(b.builtAt || '').slice(0, 10) === today; }).map(function (b) { return { id: b.id, name: b.name, parts: (b.components || []).length, undo: !wBuildBlock(data, b) }; }),
    recv: ses.can.receive ? stock.filter(function (x) { return x.recvBy === ses.staff.id && String(x.recvAt || '').slice(0, 10) === today; }).map(function (x) { return wRecvRow(x); }) : [],
    shipped: ses.can.ship ? builds.filter(function (b) { return b.shippedBy === ses.staff.id && b.status === 'В доставке' && String(b.shipDate || '').slice(0, 10) === today; }).map(function (b) { return { id: b.id, name: b.name, platform: b.platform || '' }; }) : []
  };
}
/* заказы маркетплейсов, которые ещё не привязаны к сборке: те же правила, что и в главном приложении.
   Сотруднику уходят только номер, названия товаров, срок и цена — без данных покупателя */
var W_SRC = {
  market: { link: 'market', key: 'orderId', hidden: 'marketHidden', re: /маркет/i, plat: 'Яндекс Маркет', read: function () { return readMarket(); }, apply: function (b, o, s) { return applyOrder(b, o, s); } },
  ozon: { link: 'ozon', key: 'postingId', hidden: 'ozonHidden', re: /ozon|озон/i, plat: 'Ozon', read: function () { return readOzon(); }, apply: function (b, o, s) { return applyPosting(b, o, s); } },
  wb: { link: 'wb', key: 'orderId', hidden: 'wbHidden', re: /wildberries|вайлдберриз|\bwb\b/i, plat: 'Wildberries', read: function () { return readWb(); }, apply: function (b, o, s) { return applyWbOrder(b, o, s); } },
  avito: { link: 'avito', key: 'orderId', hidden: 'avHidden', re: /авито|avito/i, plat: 'Авито', read: function () { return readAvito(); }, apply: function (b, o, s) { return applyAvitoOrder(b, o, s); } }
};
var W_ACTIVE = {
  market: { PROCESSING: 1, PENDING: 1, DELIVERY: 1, PICKUP: 1 },
  ozon: { awaiting_registration: 1, acceptance_in_progress: 1, awaiting_approve: 1, awaiting_packaging: 1, awaiting_deliver: 1, awaiting_verification: 1 },
  avito: { on_confirmation: 1, ready_to_ship: 1 }
};
function wOrderActive(src, o) {
  if (src === 'wb') return (o.substatus === 'new' || o.substatus === 'confirm') && !WB_FINAL[o.status];
  return !!W_ACTIVE[src][o.status];
}
function wOrderLinked(data, src, id) {
  var cfg = W_SRC[src];
  return (data.builds || []).some(function (b) { return b[cfg.link] && String(b[cfg.link][cfg.key]) === String(id); });
}
/* что должно быть в компьютере по заказу. Маркетплейсы в заказе присылают только название и артикул, поэтому состав берём
   из шаблона с этим артикулом, а если шаблона нет — из того, что отправляли по этому артикулу в прошлый раз. Цены не передаём */
function wNorm(v) { return String(v || '').trim().toLowerCase().replace(/\s+/g, ' '); }
function wNeed(data, src, offer) {
  var off = wNorm(offer);
  if (!off) return null;
  var art = (data.articles || []).filter(function (a) { return a.src === src && wNorm(a.offer) === off; })[0];
  var t = art ? (data.templates || []).filter(function (x) { return x.id === art.tplId; })[0] : null;
  // данные, которые главное приложение ещё не перевело на «Артикулы»: артикулы Маркета лежат в самом шаблоне
  if (!t && !art && src === 'market') t = (data.templates || []).filter(function (x) { return String(x.offerId || '').split(/[,;]/).map(wNorm).indexOf(off) >= 0; })[0];
  if (t) return { src: 'tpl', name: t.name, parts: (t.parts || []).map(function (p) {
    return { name: p.name, cat: p.cat || '', qty: +p.qty || 1, analog: !!p.analog, alts: (p.alts || []).map(function (a) { return a.name; }) };
  }) };
  var prev = ((data.settings && data.settings.marketOffers) || {})[offer];
  if (!prev || !(prev.parts || []).length) return null;
  var count = {}, order = [];
  prev.parts.forEach(function (n) { if (!count[n]) order.push(n); count[n] = (count[n] || 0) + 1; });
  return { src: 'prev', name: prev.name || '', parts: order.map(function (n) { return { name: n, cat: '', qty: count[n], analog: false, alts: [] }; }) };
}
function wComps(b) {
  var count = {}, order = [];
  (b.components || []).forEach(function (c) { var n = c && c.name; if (!n) return; if (!count[n]) order.push(n); count[n] = (count[n] || 0) + 1; });
  return order.slice(0, 30).map(function (n) { return { name: n, qty: count[n] }; });
}
function wOrders(data) {
  var out = [], settings = data.settings || {};
  Object.keys(W_SRC).forEach(function (src) {
    var cfg = W_SRC[src], orders = cfg.read().orders || {}, hidden = settings[cfg.hidden] || [];
    Object.keys(orders).forEach(function (id) {
      var o = orders[id];
      if (!wOrderActive(src, o) || hidden.indexOf(o.id) >= 0 || wOrderLinked(data, src, o.id)) return;
      var first = (o.items || [])[0] || {};
      out.push({ src: src, id: o.id, title: (o.items || []).map(function (it) { return it.name + (it.count > 1 ? ' ×' + it.count : ''); }).join(', ').slice(0, 300), shipBy: o.shipDate || '', total: +o.total || 0, offer: first.offerId || '', count: +first.count || 1, need: wNeed(data, src, first.offerId) });
    });
  });
  return out;
}
function wPlatformFor(settings, src) {
  var p = ((settings && settings.platforms) || []).filter(function (x) { return W_SRC[src].re.test(x.name); })[0];
  return p ? p.name : W_SRC[src].plat;
}
/* налог считаем так же, как главное приложение; остальная отчётность заполняется уже там */
function wTax(settings, platform, sale) {
  if (!settings || settings.taxOn === false) return 0;
  var p = (settings.platforms || []).filter(function (x) { return x.name === platform; })[0];
  var rate = p && p.tax != null ? p.tax : settings.defaultTax;
  return Math.round(sale * (+rate || 0) / 100);
}
function wPrice(v) {
  var n = Math.round((+v || 0) * 100) / 100;
  return n > 0 && n <= 100000000 ? n : 0;
}
function wSpec(sp) {
  if (!sp || typeof sp !== 'object' || ['cpu', 'mb', 'gpu', 'ram', 'drive', 'psu', 'case'].indexOf(sp.type) < 0) return null;
  var res = {};
  Object.keys(sp).slice(0, 20).forEach(function (k) {
    var v = sp[k];
    if (typeof v === 'string') res[k] = v.slice(0, 80);
    else if (typeof v === 'number' || typeof v === 'boolean') res[k] = v;
  });
  return res;
}
/* чек-лист перед отгрузкой: включается в настройках главного приложения */
function wCheckPayView(data, ses) {
  var pay = wCheckPay(data, wPriceList(data, ses)), res = {};
  Object.keys(pay).forEach(function (p) { res[p] = { name: pay[p].name, price: pay[p].price }; });
  return res;
}
function wCheckCfg(data) {
  var s = data.settings || {};
  if (!s.checklistOn) return null;
  return { items: String(s.checkItems || '').split('\n').map(function (v) { return v.trim(); }).filter(Boolean).slice(0, 12), photo: s.checkPhoto !== false };
}
/* чего не хватает для отгрузки; пустая строка — можно отгружать */
function wCheckMissing(data, b) {
  var cfg = wCheckCfg(data);
  if (!cfg || !b || b.kind === 'parts') return '';
  var c = b.check || {}, ok = c.ok || [], left = cfg.items.filter(function (t) { return ok.indexOf(t) < 0; });
  if (cfg.photo && !(c.photos || []).length) left.push('фото готового ПК');
  return left.join(', ');
}
/* какие работы прайс-листа записываются по отмеченным пунктам чек-листа */
function wCheckPay(data, list) {
  var cfg = wCheckCfg(data), res = {};
  if (!cfg || !list) return res;
  (list.autoCheck || []).forEach(function (r) {
    var item = (list.items || []).filter(function (i) { return i.id === r.item && i.price > 0 && i.unit === 'pc'; })[0];
    if (item && cfg.items.indexOf(r.point) >= 0) res[r.point] = item;
  });
  return res;
}
/* записи при отгрузке: на того, кто отгрузил, и ждут подтверждения руководителя. За один компьютер
   одна работа записывается один раз, даже если отгрузку отменили и повторили */
function wShipWorks(data, ses, b) {
  if (!b || b.kind === 'parts' || wPayMode(ses.staff) !== 'piece') return [];
  var pay = wCheckPay(data, wPriceList(data, ses)), ok = (b.check && b.check.ok) || [], seen = {}, res = [], base = Date.now() * 1000;
  ok.forEach(function (point) {
    var item = pay.hasOwnProperty(point) ? pay[point] : null;
    if (!item || seen[item.id]) return;
    seen[item.id] = true;
    if ((data.workLog || []).some(function (w) { return w.ship === b.id && w.item === item.id; })) return;
    res.push({ t: 'work', entry: { id: base + res.length, item: item.id, name: item.name, group: item.group, unit: item.unit, price: item.price, qty: 1, amount: item.price, note: b.name, status: 'pending', auto: true, ship: b.id } });
  });
  return res;
}
function wCheckRow(data, b) {
  var c = b.check || {};
  return { done: !wCheckMissing(data, b), ok: c.ok || [], photos: (c.photos || []).map(function (p) { return { id: p.id }; }) };
}
function wCheckBuild(data, ses, id) {
  var b = (data.builds || []).filter(function (v) { return v.id === +id; })[0];
  return b && (b.status === 'В продаже' || b.status === 'Черновик') && wMine(data, ses, b) ? b : null;
}
function wCheckOp(data, ses, req) {
  var cfg = wCheckCfg(data), b = wCheckBuild(data, ses, req.id);
  if (!cfg) return { error: 'Чек-лист выключен' };
  if (!b) return { error: 'Сборка уже не ждёт отправки — обновите список' };
  var sent = Array.isArray(req.ok) ? req.ok.map(String) : [];
  return { t: 'check', id: b.id, ok: cfg.items.filter(function (v) { return sent.indexOf(v) >= 0; }) };
}
function wPhotoOp(data, ses, req) {
  var b = wCheckBuild(data, ses, req.id);
  if (!wCheckCfg(data)) return { error: 'Чек-лист выключен' };
  if (!b) return { error: 'Сборка уже не ждёт отправки — обновите список' };
  if (((b.check && b.check.photos) || []).length >= 6) return { error: 'К сборке можно добавить до 6 фото' };
  var ph = photoPut(req.data, b.id);
  return ph.error ? ph : { t: 'photo', id: b.id, photo: ph.id };
}
function wPhotoDelOp(data, ses, req) {
  var b = wCheckBuild(data, ses, req.id), id = String(req.photo || '');
  if (!b || !((b.check && b.check.photos) || []).some(function (p) { return p.id === id; })) return { error: 'Фото не найдено' };
  photoDel(id);
  return { t: 'photo-del', id: b.id, photo: id };
}
function wPhotoKnown(data, ses, id) {
  return (data.builds || []).some(function (b) { return wMine(data, ses, b) && ((b.check && b.check.photos) || []).some(function (p) { return p.id === id; }); });
}
/* фото хранятся в скрытом листе таблицы: новые разрешения Google не нужны. Строка — кусок фото,
   самые старые снимки удаляются, чтобы таблица не разрасталась */
var PHOTO_SHEET = '_photos', PHOTO_KEEP = 300, PHOTO_MAX = 400000;
function photoSheet() {
  var sh = sheet(PHOTO_SHEET);
  if (!sh.isSheetHidden()) sh.hideSheet();
  return sh;
}
function photoRows(sh) { return sh.getLastRow() ? sh.getRange(1, 1, sh.getLastRow(), 2).getValues() : []; }
function photoPut(dataUrl, build) {
  var v = String(dataUrl || '');
  if (!/^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(v)) return { error: 'Это не фото' };
  if (v.length > PHOTO_MAX) return { error: 'Фото слишком большое' };
  var sh = photoSheet(), id = 'p' + Date.now() + Math.floor(Math.random() * 1000);
  for (var i = 0; i < v.length; i += CHUNK) sh.appendRow([id, '~' + v.slice(i, i + CHUNK)]);
  var ids = [];
  photoRows(sh).forEach(function (r) { if (ids.indexOf(String(r[0])) < 0) ids.push(String(r[0])); });
  ids.slice(0, Math.max(0, ids.length - PHOTO_KEEP)).forEach(photoDel);
  return { id: id };
}
function photoGet(id) {
  var sh = book().getSheetByName(PHOTO_SHEET);
  if (!sh || !id) return '';
  return photoRows(sh).filter(function (r) { return String(r[0]) === id; }).map(function (r) { return String(r[1]).replace(/^~/, ''); }).join('');
}
function photoDel(id) {
  var sh = book().getSheetByName(PHOTO_SHEET);
  if (!sh || !id) return;
  var rows = photoRows(sh);
  for (var i = rows.length - 1; i >= 0; i--) if (String(rows[i][0]) === id) sh.deleteRow(i + 1);
}
/* исправить свою ошибку можно только в тот же день и пока этим не воспользовались дальше:
   потом это решает руководитель в главном приложении. Количество, цены и деньги считаются здесь */
function wRecvRow(x) {
  var batch = +x.batchQty || +x.qty || 0, used = Math.max(0, batch - (+x.qty || 0));
  return { id: x.id, name: x.name, cat: x.cat, qty: batch, used: used, kind: x.recvNew ? 'new' : 'wait', locked: x.recvNew ? !x.needCost : used > 0 };
}
function wMyRecv(data, ses, req, now) {
  var x = (data.stock || []).filter(function (s) { return s.id === +req.id; })[0];
  if (!x || x.recvBy !== ses.staff.id || String(x.recvAt || '').slice(0, 10) !== now.slice(0, 10)) return null;
  return x;
}
function wRecvFix(data, ses, req, now) {
  var x = wMyRecv(data, ses, req, now), qty = Math.floor(+req.qty || 0);
  if (!x || !x.recvNew || !x.needCost) return { error: 'Эту приёмку может исправить только руководитель' };
  if (!(qty >= 1 && qty <= 9999)) return { error: 'Укажите количество' };
  var row = wRecvRow(x);
  if (qty < row.used) return { error: 'Уже использовано в сборках: ' + row.used + ' шт.' };
  return { t: 'recv-fix', id: x.id, qty: qty };
}
function wRecvUndo(data, ses, req, now) {
  var x = wMyRecv(data, ses, req, now);
  if (!x) return { error: 'Эту приёмку может отменить только руководитель' };
  var row = wRecvRow(x);
  if (row.used > 0) return { error: 'Уже использовано в сборках: ' + row.used + ' шт.' };
  if (x.recvNew && !x.needCost) return { error: 'Цена уже указана: отменить может только руководитель' };
  return { t: 'recv-undo', id: x.id };
}
/* почему сборку уже нельзя отменить: пустая строка — можно */
function wBuildBlock(data, b) {
  if (b.status !== 'Черновик') return 'Сборка уже привязана к продаже';
  if ((data.workLog || []).some(function (w) { return w.build === b.id && w.status === 'ok'; })) return 'Работы по этой сборке уже подтверждены';
  return '';
}
function wBuildUndo(data, ses, req, now) {
  var b = (data.builds || []).filter(function (v) { return v.id === +req.id; })[0];
  if (!b || b.builtBy !== ses.staff.id || String(b.builtAt || '').slice(0, 10) !== now.slice(0, 10)) return { error: 'Эту сборку может отменить только руководитель' };
  var why = wBuildBlock(data, b);
  return why ? { error: why + ': отменить может только руководитель' } : { t: 'build-undo', id: b.id };
}
function wShipUndo(data, ses, req, now) {
  var b = (data.builds || []).filter(function (v) { return v.id === +req.id; })[0];
  if (!b || b.shippedBy !== ses.staff.id || b.status !== 'В доставке' || !wMine(data, ses, b) || String(b.shipDate || '').slice(0, 10) !== now.slice(0, 10)) return { error: 'Эту отгрузку может отменить только руководитель' };
  return { t: 'ship-undo', id: b.id };
}
function wUnsell(data, ses, req, now) {
  var b = (data.builds || []).filter(function (v) { return v.id === +req.id; })[0];
  if (!b || b.soldBy !== ses.staff.id || b.status !== 'В продаже' || !wMine(data, ses, b) || String(b.soldAt || '').slice(0, 10) !== now.slice(0, 10)) return { error: 'Эту продажу может отменить только руководитель' };
  return { t: 'unsell', id: b.id };
}
/* сдельные работы: прайс-лист назначает руководитель. Цена и сумма считаются здесь, а не в приложении сотрудника */
/* система оплаты сейчас: работы по прайс-листу есть только у тех, кто на сдельной оплате */
function wPayMode(st) {
  var h = st.payHist || [];
  return h.length ? h[h.length - 1].mode : st.priceList ? 'piece' : 'fixed';
}
function wPriceList(data, ses) { return (data.priceLists || []).filter(function (l) { return l.id === ses.staff.priceList; })[0] || null; }
function wWorks(data, ses, now) {
  var list = wPriceList(data, ses), day = now.slice(0, 10), month = now.slice(0, 7);
  var mine = (data.workLog || []).filter(function (w) { return w.staff === ses.staff.id; });
  var st = function (w) { return w.status === 'pending' || w.status === 'rejected' ? w.status : 'ok'; };
  var sum = function (arr) { return Math.round(arr.reduce(function (a, w) { return a + (+w.amount || 0); }, 0) * 100) / 100; };
  // сегодняшнее и всё, что ещё ждёт решения или отклонено в этом месяце: сотрудник видит, что с его работой
  var shown = mine.filter(function (w) { return String(w.at).slice(0, 10) === day || st(w) === 'pending' || (st(w) === 'rejected' && String(w.at).slice(0, 7) === month); });
  return {
    list: list ? list.name : '',
    items: list ? (list.items || []).filter(function (i) { return i.price > 0; }).map(function (i) { return { id: i.id, group: i.group, name: i.name, price: i.price, unit: i.unit, auto: !!(wAutoItem(list) && wAutoItem(list).id === i.id) || wAutoRules(list).some(function (r) { return r.item.id === i.id; }), autoShip: Object.keys(wCheckPay(data, list)).some(function (p) { return wCheckPay(data, list)[p].id === i.id; }) }; }) : [],
    today: shown.map(function (w) { return { id: w.id, name: w.name, unit: w.unit, price: w.price, qty: w.qty, amount: w.amount, note: w.note || '', status: st(w), auto: !!w.auto, ship: w.ship || 0, from: w.from || '', to: w.to || '', day: String(w.at).slice(0, 10), own: String(w.at).slice(0, 10) === day && st(w) === 'pending' }; }).reverse(),
    todaySum: sum(mine.filter(function (w) { return String(w.at).slice(0, 10) === day && st(w) !== 'rejected'; })),
    pendingSum: sum(mine.filter(function (w) { return st(w) === 'pending'; })),
    monthSum: sum(mine.filter(function (w) { return String(w.at).slice(0, 7) === month && st(w) === 'ok'; }))
  };
}
/* какая работа записывается сама при сборке: выбранная в прайс-листе, иначе первая штучная из группы «Сборка» */
function wAutoItem(list) {
  if (!list || list.autoBuild === -1) return null;
  var ok = function (i) { return i.price > 0 && i.unit === 'pc'; }, items = list.items || [];
  return items.filter(function (i) { return i.id === list.autoBuild && ok(i); })[0] || items.filter(function (i) { return i.group === 'Сборка' && ok(i); })[0] || null;
}
/* правила «за каждую деталь категории»: работа за штуку с ненулевой ценой */
function wAutoRules(list) {
  return ((list && list.autoParts) || []).map(function (r) {
    return { cat: r.cat, item: (list.items || []).filter(function (i) { return i.id === r.item && i.price > 0 && i.unit === 'pc'; })[0] };
  }).filter(function (r) { return r.item; });
}
function wBuildWorks(data, ses, op) {
  if (wPayMode(ses.staff) !== 'piece') return [];
  var list = wPriceList(data, ses), res = [], base = Date.now() * 1000;
  var add = function (item, qty) {
    res.push({ t: 'work', entry: { id: base + res.length, item: item.id, name: item.name, group: item.group, unit: item.unit, price: item.price, qty: qty, amount: Math.round(item.price * qty * 100) / 100, note: op.build.name, status: 'pending', auto: true, build: op.build.id } });
  };
  var main = wAutoItem(list);
  if (main) add(main, 1);
  wAutoRules(list).forEach(function (r) {
    var n = op.build.components.filter(function (c) { return c.cat === r.cat; }).length;
    if (n) add(r.item, n);
  });
  return res;
}
/* подробная история сотрудника за месяц: только его записи и состав его сборок, без себестоимости */
function wHistory(data, ses, month, now) {
  var m = /^\d{4}-\d{2}$/.test(String(month || '')) ? String(month) : now.slice(0, 7), day = now.slice(0, 10);
  var builds = {};
  (data.builds || []).forEach(function (b) { builds[b.id] = b; });
  var st = function (w) { return w.status === 'pending' || w.status === 'rejected' ? w.status : 'ok'; };
  var list = (data.workLog || []).filter(function (w) { return w.staff === ses.staff.id && String(w.at).slice(0, 7) === m; })
    .sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });
  return {
    month: m, today: day, since: String(ses.staff.at || '').slice(0, 7),
    entries: list.map(function (w) {
      var b = w.build || w.ship ? builds[w.build || w.ship] : null;
      return { id: w.id, at: w.at, name: w.name, group: w.group || '', unit: w.unit, price: w.price, qty: w.qty, amount: w.amount, note: w.note || '', status: st(w), auto: !!w.auto, ship: !!w.ship, from: w.from || '', to: w.to || '',
        own: String(w.at).slice(0, 10) === day && st(w) === 'pending', pc: b ? { name: b.name, comps: wComps(b) } : null };
    })
  };
}
/* работа по времени: с какого и до какого времени. Сумму считаем по этим отметкам; одно и то же время дважды не оплачивается */
function wWorkTime(data, ses, req, now) {
  var f = String(req.from || ''), t = String(req.to || ''), re = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
  if (!re.test(f) || !re.test(t)) return { error: 'Укажите время начала и окончания' };
  var ms = function (v) { return new Date(v + ':00Z').getTime(); }, fm = ms(f), tm = ms(t), nw = ms(now);
  if (!(tm > fm)) return { error: 'Окончание должно быть позже начала' };
  if (tm - fm > 86400000) return { error: 'За один раз можно записать до 24 часов' };
  if (tm > nw + 120000) return { error: 'Время окончания ещё не наступило' };
  if (fm < nw - 40 * 86400000) return { error: 'Такую давнюю работу может записать только руководитель' };
  var busy = (data.workLog || []).filter(function (w) {
    if (w.staff !== ses.staff.id || !w.from || !w.to || w.status === 'rejected') return false;
    return Math.min(tm, ms(w.to)) - Math.max(fm, ms(w.from)) > 60000; // округление секундомера до минуты конфликтом не считается
  })[0];
  if (busy) return { error: 'На это время уже записана работа: ' + busy.name + ', с ' + String(busy.from).slice(11, 16) + ' до ' + String(busy.to).slice(11, 16) };
  return { from: f, to: t, qty: (tm - fm) / 60000 };
}
function wWorkOp(data, ses, req, now) {
  var list = wPriceList(data, ses), item = list && (list.items || []).filter(function (i) { return i.id === +req.item && i.price > 0; })[0];
  if (!item) return { error: 'Этой работы уже нет в прайс-листе — обновите список' };
  var qty = +req.qty || 0, amount;
  var span = null;
  if (item.unit === 'hour') {
    span = wWorkTime(data, ses, req, now);
    if (span.error) return span;
    qty = span.qty; amount = item.price * qty / 60;
  }
  else if (item.unit === 'pct') { qty = Math.round(qty * 100) / 100; if (!(qty > 0 && qty <= 100000000)) return { error: 'Укажите сумму продажи' }; amount = qty * item.price / 100; }
  else { qty = Math.floor(qty); if (!(qty >= 1 && qty <= 999)) return { error: 'Укажите количество: от 1 до 999' }; amount = qty * item.price; }
  var entry = { id: Date.now() * 1000, item: item.id, name: item.name, group: item.group, unit: item.unit, price: item.price, qty: qty, amount: Math.round(amount * 100) / 100, note: String(req.note || '').trim().slice(0, 120), status: 'pending' };
  if (span) { entry.from = span.from; entry.to = span.to; entry.at = span.to; }
  return { t: 'work', entry: entry };
}
/* сотрудник может убрать только свою неразобранную запись за сегодня; остальное решает руководитель */
function wWorkDelOp(data, ses, req, now) {
  var w = (data.workLog || []).filter(function (v) { return v.id === +req.id; })[0];
  if (!w || w.staff !== ses.staff.id || String(w.at).slice(0, 10) !== now.slice(0, 10) || w.status !== 'pending') return { error: 'Эту запись может изменить только руководитель' };
  return { t: 'work-del', id: w.id };
}
/* избранное: модели — в «Моих моделях» главного приложения, бренды и разделы каталога — в settings.favs.
   Хранятся в общих настройках, поэтому видны на всех iPad и в главном приложении */
var W_FAV_LEVELS = { cpu: ['brand', 'socket', 'series'], mb: ['vendor', 'socket', 'chipset', 'brand'], gpu: ['vendor', 'series', 'chip', 'brand'], ram: ['ddr', 'kit', 'brand'], drive: ['kind', 'cap', 'brand'], psu: ['watt', 'brand'], 'case': ['ctype', 'brand'] };
function wFavOp(data, req) {
  var on = !!req.on;
  if (req.fav) {
    var f = req.fav, levels = W_FAV_LEVELS.hasOwnProperty(f.kind) ? W_FAV_LEVELS[f.kind] : null;
    if (!levels || levels.indexOf(f.level) < 0 || !String(f.value || '')) return { error: 'Неизвестный раздел каталога' };
    return { t: 'fav', on: on, fav: { kind: String(f.kind), level: String(f.level), value: String(f.value).slice(0, 80), label: String(f.label || f.value).slice(0, 80) } };
  }
  var p = req.part || {}, name = String(p.name || '').trim().slice(0, 120);
  if (!name) return { error: 'Нет названия модели' };
  if (p.type === 'other') {
    var cat = String(p.cat || '').slice(0, 40);
    if (!((data.settings && data.settings.categories) || []).some(function (c) { return c.name === cat; })) return { error: 'Такой категории нет — обновите список' };
    return { t: 'mine', on: on, part: { id: Date.now() * 1000, type: 'other', cat: cat, name: name, brand: '', note: '' } };
  }
  var spec = wSpec(p.spec);
  if (!spec || spec.type !== p.type) return { error: 'Нет характеристик модели' };
  return { t: 'mine', on: on, part: { id: Date.now() * 1000, type: spec.type, name: name, spec: spec } };
}
/* принять можно только то, что сотрудник видит в своём списке, а не любую позицию по номеру */
function wReceiveOp(data, ses, id) {
  var x = (data.stock || []).filter(function (s) { return s.id === +id; })[0];
  if (!x || !((+x.qty || 0) > 0) || ((data.locations || []).length > 1 && wLocQty(x, ses.loc, data) <= 0)) return { error: 'Позиция не найдена — обновите список' };
  return { t: 'receive', id: +id };
}
/* всё поступление разом: ожидаемые позиции и новый товар */
function wAcceptOps(data, ses, req) {
  var items = Array.isArray(req.items) ? req.items : [], list = [];
  if (!items.length) return { error: 'Выберите, что принимаете' };
  if (items.length > 50) return { error: 'За один раз можно принять до 50 позиций' };
  for (var i = 0; i < items.length; i++) {
    var o = items[i] && items[i].id ? wReceiveOp(data, ses, items[i].id) : wNewOp(data, items[i] || {}, i);
    if (o.error) return { error: o.error };
    list.push(o);
  }
  return { list: list };
}
/* новый товар от сотрудника: цену закупки он не знает и не видит, её укажет руководитель в главном приложении.
   n — номер в поступлении: номера позиций одного поступления не должны совпасть */
function wNewOp(data, req, n) {
  var qty = Math.floor(+req.qty || 0);
  if (!(qty >= 1 && qty <= 9999)) return { error: 'Укажите количество' };
  var name, cat, spec = null;
  if (req.from) {
    var src = (data.stock || []).filter(function (x) { return x.id === +req.from; })[0];
    if (!src) return { error: 'Позиция не найдена — обновите список' };
    name = src.name; cat = src.cat; spec = src.spec || null;
  } else {
    name = String(req.name || '').trim().slice(0, 120); cat = String(req.cat || '');
    if (!name) return { error: 'Укажите название товара' };
    var known = ((data.settings && data.settings.categories) || []).some(function (c) { return c.name === cat; }) || (data.stock || []).some(function (x) { return x.cat === cat; });
    if (!known) return { error: 'Такой категории нет — обновите список' };
    spec = wSpec(req.spec);
  }
  return { t: 'new', item: { id: Date.now() * 1000 + n, name: name, cat: cat, qty: qty, spec: spec } };
}
function wFreeBuild(data, ses, id) {
  var b = (data.builds || []).filter(function (v) { return v.id === +id; })[0];
  return b && b.status === 'Черновик' && b.kind !== 'parts' && wMine(data, ses, b) ? b : null;
}
function wLinkOp(data, ses, req) {
  var src = String(req.src || ''), cfg = W_SRC.hasOwnProperty(src) ? W_SRC[src] : null;
  if (!cfg) return { error: 'Неизвестная площадка' };
  var o = (cfg.read().orders || {})[String(req.order || '')];
  if (!o || !wOrderActive(src, o)) return { error: 'Заказ уже не активен — обновите список' };
  if (wOrderLinked(data, src, o.id)) return { error: 'Этот заказ уже привязан к другой сборке' };
  if (!wFreeBuild(data, ses, req.id)) return { error: 'Сборка уже занята — обновите список' };
  var first = (o.items || [])[0] || {};
  return { t: 'link', id: +req.id, src: src, order: { id: o.id, orderNo: o.orderNo || '', campaignId: o.campaignId || 0, rid: o.rid || '', offerId: first.offerId || '', firstName: first.name || '', total: +o.total || 0, created: o.created || '' } };
}
function wSellOp(data, ses, req) {
  var fb = wFreeBuild(data, ses, req.id);
  if (!fb) return { error: 'Сборка уже занята — обновите список' };
  var platform = String(req.platform || ''), sale = wPrice(req.sale);
  if (!((data.settings && data.settings.platforms) || []).some(function (p) { return p.name === platform; })) return { error: 'Выберите площадку' };
  if (!sale) return { error: 'Укажите цену продажи' };
  if (req.shipped && wCheckMissing(data, fb)) return { error: 'Сначала заполните чек-лист: ' + wCheckMissing(data, fb) };
  return { t: 'sell', id: +req.id, platform: platform, sale: sale, shipped: !!req.shipped };
}
function wBuildOp(data, ses, req, now) {
  var items = (Array.isArray(req.items) ? req.items : []).map(function (i) { return { id: +i.id, n: Math.floor(+i.n || 0) }; }).filter(function (i) { return i.id && i.n > 0; });
  if (!items.length) return { error: 'Выберите детали для сборки' };
  var comps = [];
  for (var k = 0; k < items.length; k++) {
    var x = (data.stock || []).filter(function (s) { return s.id === items[k].id; })[0];
    if (!x || !(x.receivedAt && String(x.receivedAt) <= now)) return { error: 'Деталь не найдена на складе — обновите список' };
    if (wLocQty(x, ses.loc, data) < items[k].n) return { error: 'Не хватает на складе: ' + x.name };
    for (var j = 0; j < items[k].n; j++) comps.push({ id: x.id, name: x.name, cat: x.cat, cost: +x.cost || 0, usedAt: now });
  }
  var tpl = (data.settings && data.settings.buildNameTemplate) || 'Сборка #{n}';
  var name = String(req.name || '').trim().slice(0, 80) || tpl.replace('{n}', String((data.builds || []).length + 1));
  return { t: 'build', build: { id: Date.now() * 1000 + Math.floor(Math.random() * 1000), name: name, components: comps, shop: wStores(data).length > 1 ? wStaffShop(data, ses.staff) : '' } };
}
/* действие сотрудника над данными. Повторное применение ничего не ломает — так его можно наложить
   заново на данные, которые прислало устройство владельца (см. push в doPost) */
function applyWorkerOp(data, op) {
  data.stock = data.stock || []; data.builds = data.builds || [];
  var find = function (id) { return data.stock.filter(function (s) { return s.id === id; })[0]; };
  if (op.t === 'receive') {
    var x = find(op.id);
    if (!x) return 'Позиция не найдена — обновите список';
    if (!(x.receivedAt && String(x.receivedAt) <= op.at)) { x.receivedAt = op.at; x.recvBy = op.staff; x.recvAt = op.at; }
    return '';
  }
  if (op.t === 'ship') {
    var b = data.builds.filter(function (v) { return v.id === op.id; })[0];
    if (!b) return 'Сборка не найдена — обновите список';
    if (b.status === 'В продаже') {
      b.status = 'В доставке';
      if (!b.shipDate) b.shipDate = op.at;
      if (op.sale && !(b.sale > 0)) { b.sale = op.sale; b.tax = wTax(data.settings, b.platform, op.sale); }
      if (!b.soldBy) b.soldBy = op.staff;
      b.shippedBy = op.staff;
    }
    return '';
  }
  if (op.t === 'work') {
    data.workLog = data.workLog || [];
    if (data.workLog.some(function (v) { return v.id === op.entry.id; })) return '';
    var entry = JSON.parse(JSON.stringify(op.entry));
    entry.staff = op.staff; entry.at = entry.at || op.at;
    data.workLog.push(entry);
    return '';
  }
  if (op.t === 'work-del') {
    data.workLog = (data.workLog || []).filter(function (v) { return v.id !== op.id; });
    return '';
  }
  if (op.t === 'fav' || op.t === 'mine') {
    var st = data.settings = data.settings || {};
    var key = op.t === 'fav' ? 'favs' : 'myParts', arr = st[key] = st[key] || [];
    var same = op.t === 'fav'
      ? function (v) { return v.kind === op.fav.kind && v.level === op.fav.level && v.value === op.fav.value; }
      : function (v) { return v.type === op.part.type && v.name === op.part.name && (v.type !== 'other' || v.cat === op.part.cat); };
    var has = arr.some(same);
    if (op.on && !has) arr.push(op.t === 'fav' ? op.fav : op.part);
    if (!op.on && has) st[key] = arr.filter(function (v) { return !same(v); });
    return '';
  }
  if (op.t === 'new') {
    if (find(op.item.id)) return '';
    var locs = {};
    if ((data.locations || []).length > 1 && op.loc) locs[op.loc] = op.item.qty;
    data.stock.push({ id: op.item.id, name: op.item.name, cat: op.item.cat, qty: op.item.qty, batchQty: op.item.qty, baseCost: 0, delivery: 0, cost: 0,
      purchaseAt: op.at, receivedAt: op.at, spec: op.item.spec || null, payAcc: 'later', locs: locs, needCost: true, recvBy: op.staff, recvNew: true, recvAt: op.at });
    return '';
  }
  if (op.t === 'check' || op.t === 'photo' || op.t === 'photo-del') {
    var cb = data.builds.filter(function (v) { return v.id === op.id; })[0];
    if (!cb) return '';
    var ck = cb.check = cb.check || { ok: [], photos: [] };
    ck.photos = ck.photos || []; ck.at = op.at; ck.by = op.staff;
    if (op.t === 'check') ck.ok = op.ok;
    if (op.t === 'photo' && !ck.photos.some(function (p) { return p.id === op.photo; })) ck.photos.push({ id: op.photo, at: op.at, by: op.staff });
    if (op.t === 'photo-del') ck.photos = ck.photos.filter(function (p) { return p.id !== op.photo; });
    return '';
  }
  if (op.t === 'recv-fix') {
    var fx = find(op.id);
    if (!fx) return '';
    var fxUsed = Math.max(0, (+fx.batchQty || +fx.qty || 0) - (+fx.qty || 0));
    if (op.qty < fxUsed) return 'Уже использовано в сборках: ' + fxUsed + ' шт.';
    var fxDelta = op.qty - fxUsed - (+fx.qty || 0);
    fx.batchQty = op.qty; fx.qty = op.qty - fxUsed;
    if (fx.locs && op.loc && (data.locations || []).length > 1) fx.locs[op.loc] = Math.max(0, (+fx.locs[op.loc] || 0) + fxDelta);
    return '';
  }
  if (op.t === 'recv-undo') {
    var ux = find(op.id);
    if (!ux) return '';
    if (ux.recvNew) data.stock = data.stock.filter(function (v) { return v !== ux; });
    else { ux.receivedAt = ''; ux.recvBy = 0; ux.recvAt = ''; }
    return '';
  }
  if (op.t === 'build-undo') {
    var ub = data.builds.filter(function (v) { return v.id === op.id; })[0];
    if (!ub) return '';
    var back = {};
    (ub.components || []).forEach(function (c) { back[c.id] = (back[c.id] || 0) + 1; });
    Object.keys(back).forEach(function (id) {
      var bs = find(+id);
      if (!bs) return;
      bs.qty = (+bs.qty || 0) + back[id];
      if (bs.locs && op.loc && (data.locations || []).length > 1) bs.locs[op.loc] = (+bs.locs[op.loc] || 0) + back[id];
    });
    data.builds = data.builds.filter(function (v) { return v !== ub; });
    data.workLog = (data.workLog || []).filter(function (w) { return w.build !== op.id; });
    return '';
  }
  if (op.t === 'ship-undo') {
    var sb2 = data.builds.filter(function (v) { return v.id === op.id; })[0];
    if (sb2 && sb2.status === 'В доставке') { sb2.status = 'В продаже'; sb2.shipDate = ''; sb2.shippedBy = 0; }
    // неподтверждённые записи за эту отгрузку исчезают, решение руководителя остаётся
    data.workLog = (data.workLog || []).filter(function (w) { return !(w.ship === op.id && w.status === 'pending'); });
    return '';
  }
  if (op.t === 'unsell') {
    var un = data.builds.filter(function (v) { return v.id === op.id; })[0];
    if (un && un.status === 'В продаже') {
      ['market', 'ozon', 'wb', 'avito'].forEach(function (k) { if (un[k]) un[k] = null; });
      un.status = 'Черновик'; un.platform = ''; un.sale = 0; un.tax = 0; un.orderDate = ''; un.soldBy = 0; un.soldAt = '';
    }
    return '';
  }
  if (op.t === 'link') {
    var lb = data.builds.filter(function (v) { return v.id === op.id; })[0], lc = W_SRC[op.src], lo = op.order;
    if (!lb) return 'Сборка не найдена — обновите список';
    if (lb[lc.link] && String(lb[lc.link][lc.key]) === lo.id) return ''; // уже привязан: повторное наложение ничего не меняет
    if (lb.status !== 'Черновик' || wOrderLinked(data, op.src, lo.id)) return 'Сборка или заказ уже заняты — обновите список';
    var plat = wPlatformFor(data.settings, op.src);
    if (op.src === 'market') lb.market = { orderId: lo.id, campaignId: lo.campaignId, offerId: lo.offerId, status: '', substatus: '', shipBy: '', estimated: false, askReturn: false };
    if (op.src === 'ozon') lb.ozon = { postingId: lo.id, orderNo: lo.orderNo, offerId: lo.offerId, status: '', substatus: '', shipBy: '', estimated: false, finAuto: false, askReturn: false, fin: null };
    if (op.src === 'wb') lb.wb = { orderId: lo.id, rid: lo.rid, offerId: lo.offerId, status: '', substatus: '', estimated: false, finAuto: false, askReturn: false, retDone: '', fin: null };
    if (op.src === 'avito') lb.avito = { orderId: lo.id, offerId: lo.offerId, status: '', returnStatus: '', shipBy: '', estimated: false, finAuto: false, askReturn: false, retDone: '', fin: null };
    lb.platform = plat; lb.sale = lo.total; lb.tax = wTax(data.settings, plat, lo.total); lb.orderDate = lo.created || lb.orderDate; lb.status = 'В продаже'; lb.soldBy = op.staff; lb.soldAt = op.at;
    var fresh = (lc.read().orders || {})[lo.id];
    if (fresh) lc.apply(lb, fresh, data.settings);
    if (lo.offerId && lb.components.length) {
      data.settings = data.settings || {}; data.settings.marketOffers = data.settings.marketOffers || {};
      data.settings.marketOffers[lo.offerId] = { name: lo.firstName, parts: lb.components.map(function (c) { return c.name; }) };
    }
    return '';
  }
  if (op.t === 'sell') {
    var sl = data.builds.filter(function (v) { return v.id === op.id; })[0];
    if (!sl) return 'Сборка не найдена — обновите список';
    if (sl.status !== 'Черновик') return ''; // уже продана или привязана: повторное наложение ничего не меняет
    sl.platform = op.platform; sl.sale = op.sale; sl.tax = wTax(data.settings, op.platform, op.sale); sl.orderDate = sl.orderDate || op.at; sl.soldBy = op.staff; sl.soldAt = op.at;
    sl.status = op.shipped ? 'В доставке' : 'В продаже';
    if (op.shipped) { if (!sl.shipDate) sl.shipDate = op.at; sl.shippedBy = op.staff; }
    return '';
  }
  if (op.t === 'build') {
    if (data.builds.some(function (v) { return v.id === op.build.id; })) return '';
    var need = {};
    op.build.components.forEach(function (c) { need[c.id] = (need[c.id] || 0) + 1; });
    Object.keys(need).forEach(function (id) {
      var s = find(+id);
      if (!s) return;
      s.qty = Math.max(0, (+s.qty || 0) - need[id]);
      if (s.locs && s.locs[op.loc]) s.locs[op.loc] = Math.max(0, s.locs[op.loc] - need[id]);
    });
    var cost = op.build.components.reduce(function (a, c) { return a + (+c.cost || 0); }, 0);
    data.builds.push({ id: op.build.id, name: op.build.name, components: op.build.components, cost: Math.round(cost * 100) / 100, platform: '', status: 'Черновик',
      sale: 0, received: 0, fee: 0, tax: 0, orderDate: '', shipDate: '', paidAt: '', returned: false, market: null, kind: 'pc', builtBy: op.staff, builtAt: op.at, shop: String(op.build.shop || '') });
    return '';
  }
  return 'Неизвестное действие';
}
/* устройство владельца прислало данные, не видевшие действий сотрудников, — накладываем их заново */
function replayWorkerOps(baseRev) {
  var log = (readChunks(WOPS_SHEET) || []).filter(function (op) { return op.rev > baseRev; });
  if (!log.length) return false;
  var data = readData();
  if (!data) return false;
  var before = JSON.stringify(data);
  log.forEach(function (op) { applyWorkerOp(data, op); });
  if (JSON.stringify(data) === before) return false;
  writeData(JSON.stringify(data));
  bumpAuto('Сотрудники');
  return true;
}

/* старый формат (первая версия приложения присылала только строки) */
function writeTables(tables) {
  Object.keys(tables).forEach(function (name) {
    var rows = tables[name];
    if (!rows || !rows.length) return;
    var width = rows.reduce(function (m, r) { return Math.max(m, r.length); }, 1);
    rows = rows.map(function (r) { var c = r.slice(); while (c.length < width) c.push(''); return c; });
    var sh = sheet(name);
    sh.clearContents();
    sh.getRange(1, 1, rows.length, width).setValues(rows);
    sh.getRange(1, 1, 1, width).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
  removeEmptyDefault();
}

/* пустой «Лист1», с которым создаётся новая таблица, больше не нужен */
function removeEmptyDefault() {
  var ss = book();
  ss.getSheets().forEach(function (sh) {
    if (/^(Лист1|Sheet1)$/.test(sh.getName()) && sh.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(sh);
  });
}
`;

/* Загрузчик: в таблицу вставляется он, а не код выше. Основной код (SHEETS_SCRIPT без строки с KEY) выпуск кладёт на сайт
   подписанным файлом script-code.json (папка «Выпуск обновлений», release.js); загрузчик скачивает его по кнопке
   «Обновить скрипт», проверяет подпись при каждом запуске и запускает. Адрес веб-приложения при обновлении не меняется.
   SHEETS_NEED_LOADER — какой загрузчик нужен нынешнему коду. Поднимать вместе с LOADER_V, когда коду понадобился
   новый сервис Google (упомянуть его в ldScopes_) или новая точка входа (таймер — через timer_ и onTimer). */
const SHEETS_LOADER_VERSION = 2; // 2 — знает о смене ключа из приложения (ldKeyNow_)
const SHEETS_NEED_LOADER = 1;
const SHEETS_LOADER = String.raw`/* OPEN Computers — загрузчик скрипта этой Google Таблицы. Ничего здесь не меняйте.
   Основной код загрузчик скачивает с сайта приложения и перед каждым запуском проверяет подпись разработчика:
   подменённый или повреждённый код не запустится. Обновить код: кнопка в приложении (Настройки → Синхронизация)
   или меню таблицы «OPEN Computers → Обновить скрипт». Ключ ниже должен совпадать с ключом в приложении. */
var KEY = '__KEY__';
var LOADER_V = 2;
var CODE_SHEET = '_code', CODE_PREV = '_code_prev';
var CODE_PUB = 'bd819b62cb75318b2959491c88e7b0b12ecaae2ee31561f5d94aa7ecfc57d14d48d3e26856a199b66cbf0c96308369bd621f88c3941779e5f84910525ba079c2c2d8d8dd722aff24f4defbf0f21236e80fc3d6d46f7543c24777b105d7acf483fada581cb9e515075680fd8a55cb2b90ce6289650ea7b51cd3f3fc59259935d73ce2ad782616342a4a32ad66501f2499a4e4e61470eec0432a06c1dbd54ebe929ac6386a108f14a74e87c7171cdb078901fb98197b72763288aa469686fe4d22c5f89505cd0941ffea81cc26c46347c39af11480bb7f2f002084446a0796b20587a16a8ebd774e9335e91c8dd4fc14fe855b40c63963009a502a425efb9a6e97';

/* точки входа: веб-приложение, меню и таймеры. Все они здесь, чтобы обновлению кода не нужно было вставлять загрузчик заново */
function doGet(e) { return ldRun_('doGet', [e]); }
function doPost(e) {
  var req = null;
  try { req = JSON.parse(e.postData.contents); } catch (err) {}
  if (req && req.action === 'script-update') {
    if (!ldKeyOk_(req.key)) return ldOut_({ ok: false, error: 'key' });
    ldSaveUrl_(req.codeUrl);
    return ldOut_(ldInstallLocked_());
  }
  if (req && req.codeUrl && !/^w-/.test(String(req.action || '')) && ldKeyOk_(req.key)) ldSaveUrl_(req.codeUrl);
  return ldRun_('doPost', [e]);
}
function onOpen(e) { ldRun_('onOpen', [e]); }
function marketPoll(e) { return ldRun_('marketPoll', [e]); }
function ozonPoll(e) { return ldRun_('ozonPoll', [e]); }
function wbPoll(e) { return ldRun_('wbPoll', [e]); }
function avitoPoll(e) { return ldRun_('avitoPoll', [e]); }
function returnsPoll(e) { return ldRun_('returnsPoll', [e]); }
function timer_(e) { return ldRun_('onTimer', [e]); }
function menu_1() { return ldRun_('menuRun', [1]); } function menu_2() { return ldRun_('menuRun', [2]); } function menu_3() { return ldRun_('menuRun', [3]); } function menu_4() { return ldRun_('menuRun', [4]); } function menu_5() { return ldRun_('menuRun', [5]); }
function menu_6() { return ldRun_('menuRun', [6]); } function menu_7() { return ldRun_('menuRun', [7]); } function menu_8() { return ldRun_('menuRun', [8]); } function menu_9() { return ldRun_('menuRun', [9]); } function menu_10() { return ldRun_('menuRun', [10]); }
function menu_11() { return ldRun_('menuRun', [11]); } function menu_12() { return ldRun_('menuRun', [12]); } function menu_13() { return ldRun_('menuRun', [13]); } function menu_14() { return ldRun_('menuRun', [14]); } function menu_15() { return ldRun_('menuRun', [15]); }
function menu_16() { return ldRun_('menuRun', [16]); } function menu_17() { return ldRun_('menuRun', [17]); } function menu_18() { return ldRun_('menuRun', [18]); } function menu_19() { return ldRun_('menuRun', [19]); } function menu_20() { return ldRun_('menuRun', [20]); }
function menu_21() { return ldRun_('menuRun', [21]); } function menu_22() { return ldRun_('menuRun', [22]); } function menu_23() { return ldRun_('menuRun', [23]); } function menu_24() { return ldRun_('menuRun', [24]); } function menu_25() { return ldRun_('menuRun', [25]); }
function menu_26() { return ldRun_('menuRun', [26]); } function menu_27() { return ldRun_('menuRun', [27]); } function menu_28() { return ldRun_('menuRun', [28]); } function menu_29() { return ldRun_('menuRun', [29]); } function menu_30() { return ldRun_('menuRun', [30]); }
function menu_31() { return ldRun_('menuRun', [31]); } function menu_32() { return ldRun_('menuRun', [32]); } function menu_33() { return ldRun_('menuRun', [33]); } function menu_34() { return ldRun_('menuRun', [34]); } function menu_35() { return ldRun_('menuRun', [35]); }
function menu_36() { return ldRun_('menuRun', [36]); } function menu_37() { return ldRun_('menuRun', [37]); } function menu_38() { return ldRun_('menuRun', [38]); } function menu_39() { return ldRun_('menuRun', [39]); } function menu_40() { return ldRun_('menuRun', [40]); }
function menu_41() { return ldRun_('menuRun', [41]); } function menu_42() { return ldRun_('menuRun', [42]); } function menu_43() { return ldRun_('menuRun', [43]); } function menu_44() { return ldRun_('menuRun', [44]); } function menu_45() { return ldRun_('menuRun', [45]); }
function menu_46() { return ldRun_('menuRun', [46]); } function menu_47() { return ldRun_('menuRun', [47]); } function menu_48() { return ldRun_('menuRun', [48]); } function menu_49() { return ldRun_('menuRun', [49]); } function menu_50() { return ldRun_('menuRun', [50]); }
function menu_51() { return ldRun_('menuRun', [51]); } function menu_52() { return ldRun_('menuRun', [52]); } function menu_53() { return ldRun_('menuRun', [53]); } function menu_54() { return ldRun_('menuRun', [54]); } function menu_55() { return ldRun_('menuRun', [55]); }
function menu_56() { return ldRun_('menuRun', [56]); } function menu_57() { return ldRun_('menuRun', [57]); } function menu_58() { return ldRun_('menuRun', [58]); } function menu_59() { return ldRun_('menuRun', [59]); } function menu_60() { return ldRun_('menuRun', [60]); }

function ldMenuUpdate() {
  var ui = SpreadsheetApp.getUi(), r = ldInstallLocked_();
  ui.alert(!r.ok ? 'Не удалось обновить скрипт: ' + r.error : r.same ? 'У вас последняя версия скрипта: ' + r.v + '.' : 'Скрипт обновлён до версии ' + r.v + '. Обновите страницу таблицы, чтобы обновилось и меню.');
}
/* откат — только вручную: загрузчик сам никогда не ставит версию старее установленной */
function ldMenuRollback() {
  var ui = SpreadsheetApp.getUi(), prev = ldParse_(ldReadText_(CODE_PREV)), cur = ldLoad_();
  if (!prev || ldCheck_(prev, true)) { ui.alert('Прошлой версии скрипта нет.'); return; }
  if (ui.alert('Вернуть прошлую версию скрипта?', 'Сейчас версия ' + (cur ? cur.v : '—') + ', прошлая — ' + prev.v + '. Делайте это, только если после обновления что-то перестало работать: потом обновите скрипт снова кнопкой в приложении.', ui.ButtonSet.OK_CANCEL) !== ui.Button.OK) return;
  var lk = LockService.getScriptLock();
  if (!lk.tryLock(25000)) { ui.alert('Таблица занята — повторите через минуту.'); return; }
  try {
    var txt = JSON.stringify(prev);
    ldWrite_(CODE_SHEET, txt);
    if (cur) ldWrite_(CODE_PREV, JSON.stringify(cur));
    PropertiesService.getScriptProperties().setProperty('codeFloor', String(+prev.v));
    ldCache_(txt);
  } finally { lk.releaseLock(); }
  ui.alert('Вернул версию ' + prev.v + '. Обновите страницу таблицы.');
}

/* запуск основного кода: подпись проверяется каждый раз — код в скрытом листе мог изменить любой редактор таблицы */
var LD_MOD = null;
function ldRun_(name, args) {
  var get;
  try { get = ldModule_(name === 'onOpen'); }
  catch (err) {
    var msg = 'Скрипт таблицы не запустился: ' + ldMsg_(err) + '. Откройте приложение → Настройки → Синхронизация → «Обновить скрипт таблицы».';
    if (name === 'doGet' || name === 'doPost') return ldOut_({ ok: false, error: msg });
    if (name === 'onOpen') { ldMenu_(); return; }
    if (/^menu/.test(name)) { try { SpreadsheetApp.getUi().alert(msg); } catch (e2) {} return; }
    throw err;
  }
  var fn = get(name);
  if (typeof fn !== 'function') {
    if (name === 'onOpen') { ldMenu_(); return; }
    throw new Error('в коде скрипта нет ' + name + ' — обновите скрипт');
  }
  return fn.apply(null, args || []);
}
function ldModule_(offline) {
  if (LD_MOD) return LD_MOD;
  var b = ldLoad_(), bad = ldCheck_(b, false);
  if (bad && !offline) { // нет кода, подменён или старее установленного — берём с сайта
    var r = ldInstall_();
    if (r.ok) { b = ldLoad_(); bad = ldCheck_(b, false); } else bad = bad + (r.error ? '; ' + r.error : '');
  }
  if (bad) throw new Error(bad);
  LD_MOD = ldCompile_(b);
  return LD_MOD;
}
function ldCompile_(b) {
  var items = [['Обновить скрипт', 'ldMenuUpdate'], ['Вернуть прошлую версию скрипта', 'ldMenuRollback']];
  return new Function('KEY', 'LOADER', b.code + '\n;return function (n) { try { return eval(n); } catch (e) { return null; } };')(KEY, { v: LOADER_V, code: +b.v, items: items });
}
function ldMenu_() {
  try { SpreadsheetApp.getUi().createMenu('OPEN Computers').addItem('Обновить скрипт', 'ldMenuUpdate').addItem('Вернуть прошлую версию скрипта', 'ldMenuRollback').addToUi(); } catch (e) {}
}

/* проверка: есть подпись разработчика, версия не старее установленной, загрузчик подходит */
function ldFloor_() { return +PropertiesService.getScriptProperties().getProperty('codeFloor') || 0; }
function ldCheck_(b, anyVersion) {
  if (!b || typeof b.code !== 'string' || !b.sig) return 'код скрипта ещё не загружен';
  if (!(+b.v > 0)) return 'у кода нет номера версии';
  if (!anyVersion && +b.v < ldFloor_()) return 'версия ' + b.v + ' старее установленной ' + ldFloor_();
  if (+b.needLoader > LOADER_V) return 'этой версии нужен новый загрузчик: один раз вставьте код скрипта из приложения заново (Настройки → Синхронизация → «Код скрипта для таблицы»)';
  if (!ldVerify_('OPEN-SCRIPT\n' + b.v + '\n' + b.needLoader + '\n' + b.code, b.sig)) return 'подпись кода не сошлась — код подменён или повреждён';
  return '';
}
function ldHex_(bytes) { return bytes.map(function (x) { var v = (x + 256) % 256; return (v < 16 ? '0' : '') + v.toString(16); }).join(''); }
/* RSA-подпись (PKCS#1 v1.5, SHA-256): s^65537 mod n должно дать дополненный отпечаток кода */
function ldVerify_(msg, sig) {
  var k2 = CODE_PUB.length, n = BigInt('0x' + CODE_PUB), s;
  try { s = BigInt('0x' + ldHex_(Utilities.base64Decode(String(sig)))); } catch (e) { return false; }
  if (s >= n) return false;
  var m = s;
  for (var i = 0; i < 16; i++) m = m * m % n;
  m = m * s % n;
  var em = m.toString(16);
  while (em.length < k2) em = '0' + em;
  var tail = '003031300d060960864801650304020105000420' + ldHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, msg, Utilities.Charset.UTF_8));
  var pad = '';
  while (pad.length < k2 - 4 - tail.length) pad += 'ff';
  return em === '0001' + pad + tail;
}

/* установка с сайта: только подписанный код и не старее установленного; прошлая версия остаётся для отката */
function ldInstallLocked_() {
  var lk = LockService.getScriptLock();
  if (!lk.tryLock(25000)) return { ok: false, error: 'busy' };
  try { return ldInstall_(); } catch (err) { return { ok: false, error: ldMsg_(err) }; } finally { lk.releaseLock(); }
}
function ldInstall_() {
  var url = PropertiesService.getScriptProperties().getProperty('codeUrl') || '';
  if (!url) return { ok: false, error: 'адрес сайта приложения пока неизвестен — откройте приложение и нажмите «Синхронизировать сейчас»' };
  var res;
  try { res = UrlFetchApp.fetch(url + (url.indexOf('?') < 0 ? '?' : '&') + 't=' + Date.now(), { muteHttpExceptions: true, followRedirects: true }); }
  catch (err) { return { ok: false, error: 'сайт приложения недоступен: ' + ldMsg_(err) }; }
  if (res.getResponseCode() !== 200) return { ok: false, error: 'сайт приложения ответил ' + res.getResponseCode() };
  var b = ldParse_(res.getContentText());
  if (!b) return { ok: false, error: 'по адресу на сайте не код скрипта' };
  var cur = ldLoad_(), bad = ldCheck_(b, false);
  if (bad) return { ok: false, error: 'обновление отклонено: ' + bad };
  if (cur && cur.sig === b.sig && !ldCheck_(cur, false)) return { ok: true, v: +b.v, same: true };
  try { ldCompile_(b); } catch (err) { return { ok: false, error: 'новый код не запускается: ' + ldMsg_(err) }; }
  var txt = JSON.stringify(b);
  if (cur && !ldCheck_(cur, true) && cur.sig !== b.sig) ldWrite_(CODE_PREV, JSON.stringify(cur));
  ldWrite_(CODE_SHEET, txt);
  PropertiesService.getScriptProperties().setProperty('codeFloor', String(Math.max(ldFloor_(), +b.v)));
  ldCache_(txt);
  LD_MOD = null;
  return { ok: true, v: +b.v, was: cur ? +cur.v || 0 : 0 };
}

/* хранение: скрытый лист (куски по 40 000 знаков) и быстрый кэш на 6 часов */
function ldReadText_(name) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh || sh.getLastRow() < 1) return '';
  return sh.getRange(1, 1, sh.getLastRow(), 1).getValues().map(function (r) { return String(r[0]).replace(/^~/, ''); }).join('');
}
function ldWrite_(name, text) {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), sh = ss.getSheetByName(name) || ss.insertSheet(name), rows = [];
  for (var i = 0; i < text.length; i += 40000) rows.push(['~' + text.slice(i, i + 40000)]);
  sh.clearContents();
  var range = sh.getRange(1, 1, rows.length, 1);
  range.setNumberFormat('@');
  range.setValues(rows);
  if (!sh.isSheetHidden()) sh.hideSheet();
}
function ldParse_(t) { try { return t ? JSON.parse(t) : null; } catch (e) { return null; } }
function ldLoad_() {
  var txt = '';
  try {
    var c = CacheService.getScriptCache(), n = +(c.get('ldc_n') || 0);
    if (n) {
      var keys = [];
      for (var i = 0; i < n; i++) keys.push('ldc_' + i);
      var got = c.getAll(keys);
      for (i = 0; i < n; i++) { if (got['ldc_' + i] == null) { txt = ''; break; } txt += got['ldc_' + i]; }
    }
  } catch (e) { txt = ''; }
  if (!txt) { txt = ldReadText_(CODE_SHEET); if (txt) ldCache_(txt); }
  return ldParse_(txt);
}
function ldCache_(txt) {
  try {
    var c = CacheService.getScriptCache(), m = {}, n = 0;
    for (var i = 0; i < txt.length; i += 30000) m['ldc_' + (n++)] = txt.slice(i, i + 30000);
    m.ldc_n = String(n);
    c.putAll(m, 21600);
  } catch (e) {}
}

function ldKeyOk_(k) {
  k = String(k || '');
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(k)) return false;
  var now = ldKeyNow_();
  return now ? k === now : true; // копия шаблона: ключ запомнит основной код при первом подключении
}
/* действующий ключ: вписанный выше или тот, на который его сменили из приложения (так же, как keyNow в основном коде) */
function ldKeyNow_() {
  var p = PropertiesService.getScriptProperties(), saved = p.getProperty('syncKey') || '';
  if (KEY === '__' + 'KEY__') return saved;
  return saved && p.getProperty('syncKeyFor') === KEY ? saved : KEY;
}
function ldSaveUrl_(u) {
  u = String(u || '');
  if (!/^https:\/\/[^\s"'<>]{8,300}$/.test(u)) return;
  var p = PropertiesService.getScriptProperties();
  if (p.getProperty('codeUrl') !== u) p.setProperty('codeUrl', u);
}
function ldMsg_(err) { return String(err && err.message || err); }
function ldOut_(obj) {
  obj.lv = LOADER_V;
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
/* не вызывается: по этим строкам Google спрашивает разрешения, которые нужны основному коду */
function ldScopes_() {
  SpreadsheetApp.getActiveSpreadsheet(); SpreadsheetApp.getUi(); PropertiesService.getScriptProperties(); CacheService.getScriptCache();
  LockService.getScriptLock(); LockService.getDocumentLock(); UrlFetchApp.fetch('https://example.com');
  ScriptApp.getProjectTriggers(); ScriptApp.newTrigger('timer_'); ContentService.createTextOutput('');
  Session.getScriptTimeZone(); Utilities.getUuid();
}
`;
