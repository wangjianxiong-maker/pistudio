// Tauri's default drag handler targets the hidden host window on macOS.
if (window === window.top) {
  window.addEventListener('mousedown', event => {
    if (!event.isTrusted || event.button !== 0 || !event.target.matches?.('[data-tauri-drag-region]')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void window.__TAURI_INTERNALS__.invoke('drag_quick');
  }, true);
  window.addEventListener('mouseup', event => {
    if (event.detail === 2 && event.target.matches?.('[data-tauri-drag-region]')) event.stopImmediatePropagation();
  }, true);
}
