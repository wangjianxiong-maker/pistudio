// Injected before the page's scripts. The window has no title bar (main.rs),
// so the page marks itself and its header rows drag the window (Tauri's
// data-tauri-drag-region): a press anywhere in such a row moves the window,
// except on a button or a field. The brand is a button, and pressing it is
// the natural place to drag from, so it is a drag region itself.
// `__OS__` is replaced with the OS name when the script is injected.
document.documentElement.setAttribute('data-pistudio', '__OS__');
const ROWS = '.uwork-sidebar-top, .uwork-workspace-header, .workspace-top-bar';
const BRAND = '.uwork-sidebar-brand-row .sidebar-brand';
const mark = () => {
  for (const el of document.querySelectorAll(ROWS)) {
    if (el.getAttribute('data-tauri-drag-region') !== 'deep') el.setAttribute('data-tauri-drag-region', 'deep');
  }
  for (const el of document.querySelectorAll(BRAND)) {
    if (!el.hasAttribute('data-tauri-drag-region')) el.setAttribute('data-tauri-drag-region', '');
  }
};
new MutationObserver(mark).observe(document.documentElement, { childList: true, subtree: true });
mark();
