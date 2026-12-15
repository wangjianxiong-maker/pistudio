// Smoke test only (PISTUDIO_SMOKE=1). Reports the page's state to a local
// listener on port 30199: the UI up, and a press on the brand and on the
// header reaching the window's drag command (a refusal is an unhandled
// rejection).
const tell = (tag) => {
  fetch('http://127.0.0.1:30199/', { method: 'POST', mode: 'no-cors', body: tag }).catch(() => {});
};
tell('start ' + location.href);
window.addEventListener('load', () => tell('load'));
const timer = setInterval(() => {
  const brand = document.querySelector('.uwork-sidebar-brand-row .sidebar-brand');
  if (!brand || !document.querySelector('.chat-input-textarea')) return;
  clearInterval(timer);
  const r = brand.getBoundingClientRect();
  tell(`ready x${Math.round(r.left)} y${Math.round(r.top)} win${innerWidth}x${innerHeight}`);
  const presses = [];
  window.addEventListener('unhandledrejection', (e) => presses.push(String(e.reason).slice(0, 80)));
  for (const el of [brand, document.querySelector('.uwork-workspace-header')]) {
    for (const type of ['mousedown', 'mouseup']) el.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, detail: 1 }));
  }
  setTimeout(() => tell(`presses rejections${presses.length} ${presses.join('|')}`), 800);
}, 100);
setTimeout(() => { clearInterval(timer); tell('timeout readyState' + document.readyState); }, 30000);
