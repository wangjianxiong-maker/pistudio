/** All Excalidraw tools advertise the same surface, even reads and exports. */
export function diagramPanelAction(tool: string) {
  switch (tool) {
    case "create_diagram":
    case "open_diagram": return "open";
    case "apply_operations": return "update";
    default: return "ignore";
  }
}

/** A UI resource describes a surface, not a request to select its tab. */
export function panelAction(server: string, tool: string) {
  if (server === 'excalidraw') return diagramPanelAction(tool);
  if (/^(?:read|list|get|save|export|search|inspect|check|close|detach|poll)_/.test(tool) || tool.startsWith('_')) return 'ignore';
  if (/^(?:open|show|create|view|render|new|display)(?:_|$)/.test(tool) || tool === 'set_main') return 'open';
  return /^(?:edit|update|apply|modify|execute)_/.test(tool) ? 'update' : 'ignore';
}
