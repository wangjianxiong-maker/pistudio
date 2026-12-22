if ('__OS__' === 'macos' && window === window.top) {
  window.piChooseProject = () => window.__TAURI_INTERNALS__.invoke('choose_project');
}
