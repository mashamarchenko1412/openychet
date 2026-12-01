/* Запускается до app.js: отмечает, что это телефонное приложение (app.js тогда не рисует компьютерный экран),
   и сразу ставит тему и цвет оформления, чтобы при открытии не мигал чужой цвет. */
window.OC_MOBILE = true;
/* «Назад» телефона: слушаем раньше app.js (он подключается позже) и не пускаем событие к нему —
   экраны и окна телефонного приложения закрывает mobile.js (window.__mPop) */
window.addEventListener('popstate', function (e) {
  if (typeof window.__mPop === 'function') { e.stopImmediatePropagation(); window.__mPop(e); }
}, true);
(function () {
  try {
    var s = (JSON.parse(localStorage.getItem('buildflow') || '{}') || {}).settings || {};
    var dark = s.theme === 'dark' || (s.theme !== 'light' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
    var r = document.documentElement;
    r.dataset.theme = dark ? 'dark' : 'light';
    if (/^#[0-9a-f]{6}$/i.test(s.accent || '')) r.style.setProperty('--m-accent', s.accent);
  } catch (e) {}
})();
