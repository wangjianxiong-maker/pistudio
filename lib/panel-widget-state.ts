// Panel navigation state (e.g. Excalidraw's recent document IDs), scoped to this browser tab.
export function readWidgetState(key: string): unknown {
  try {
    return JSON.parse(sessionStorage.getItem(`pi:widget:${key}`) ?? "null");
  } catch {
    return null;
  }
}

export function saveWidgetState(key: string, state: unknown) {
  const value = JSON.stringify(state ?? null);
  if (value.length > 65536) throw new Error("面板状态过大");
  sessionStorage.setItem(`pi:widget:${key}`, value);
}
