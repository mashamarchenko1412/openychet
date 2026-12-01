/* Аварийный выход: если приложение не запустилось за несколько секунд (ошибка или
   испорченный кэш), показываем экран с кнопкой сброса кэша. Данные при этом не удаляются.
   Отдельным файлом, а не внутри index.html: политика безопасности страницы запрещает встроенные скрипты. */
window.__bootErrors = [];
window.addEventListener('error', function (e) { window.__bootErrors.push((e.message || 'ошибка') + (e.filename ? ' (' + e.filename.split('/').pop().split('?')[0] + ':' + e.lineno + ')' : '')); });
window.__resetApp = function () {
  var done = function () { location.replace(location.pathname + '?r=' + Date.now()); };
  var jobs = [];
  try { if (navigator.serviceWorker) jobs.push(navigator.serviceWorker.getRegistrations().then(function (rs) { return Promise.all(rs.map(function (r) { return r.unregister(); })); })); } catch (e) {}
  try { if (window.caches) jobs.push(caches.keys().then(function (ks) { return Promise.all(ks.map(function (k) { return caches.delete(k); })); })); } catch (e) {}
  Promise.all(jobs).then(done, done);
};
window.addEventListener('load', function () {
  setTimeout(function () {
    if (window.__appReady) return;
    var box = document.createElement('div');
    box.setAttribute('style', 'position:fixed;inset:0;z-index:9999;background:#f6f8fc;color:#172133;font:15px/1.45 -apple-system,system-ui,sans-serif;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center');
    box.innerHTML = '<div style="max-width:420px"><div style="font-size:20px;font-weight:700;margin-bottom:10px">Приложение не запустилось</div>'
      + '<div style="color:#566277;margin-bottom:18px">Скорее всего, испортился сохранённый кэш. Сброс кэша скачает приложение заново — ваши склад, сборки и продажи останутся на месте.</div>'
      + (window.__bootErrors.length ? '<div style="font-size:12px;color:#d66b72;margin-bottom:18px;word-break:break-word">' + window.__bootErrors.slice(0, 3).join('<br>').replace(/</g, '&lt;').replace(/&lt;br>/g, '<br>') + '</div>' : '')
      + '<button id="bootReset" style="display:block;width:100%;padding:14px;border:0;border-radius:12px;background:#4969e9;color:#fff;font-weight:700;font-size:15px;margin-bottom:10px">Сбросить кэш и перезапустить</button>'
      + '<button id="bootReload" style="display:block;width:100%;padding:14px;border:0;border-radius:12px;background:#e9edf4;color:#172133;font-weight:700;font-size:15px">Просто перезапустить</button></div>';
    document.body.appendChild(box);
    document.getElementById('bootReset').onclick = window.__resetApp;
    document.getElementById('bootReload').onclick = function () { location.reload(); };
  }, 5000);
});
  
