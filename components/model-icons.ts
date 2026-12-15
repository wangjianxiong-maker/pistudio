import type { ModelsConfigDraft } from "./models-config-helpers";

// Keep existing provider keys intact. A tuple also distinguishes ids containing slashes.
export function modelIconKey(providerId: string, modelId: string): string {
  return `model:${JSON.stringify([providerId, modelId])}`;
}

export function resolveCustomIcon(icons: Record<string, string>, providerId: string, modelId?: string) {
  return (modelId && icons[modelIconKey(providerId, modelId)])
    || icons[providerId] || icons[providerId.toLowerCase()];
}

// Resolve all destinations from the same snapshot so swapping two ids preserves both icons.
export function modelIconChanges(
  saved: ModelsConfigDraft | null, draft: ModelsConfigDraft, icons: Record<string, string>,
  source: (provider: string, index: number, id: string) => { providerId: string; modelId: string },
) {
  const changes = new Map<string, string | null>();
  for (const [provider, entry] of Object.entries(saved?.providers ?? {})) {
    for (const model of entry.models ?? []) {
      const key = modelIconKey(provider, model.id);
      if (icons[key]) changes.set(key, null);
    }
  }
  for (const [provider, entry] of Object.entries(draft.providers ?? {})) {
    entry.models?.forEach(({ id }, index) => {
      const before = source(provider, index, id);
      const icon = icons[modelIconKey(before.providerId, before.modelId)] ?? null;
      const key = modelIconKey(provider, id);
      if (icon === (icons[key] ?? null)) changes.delete(key);
      else changes.set(key, icon);
    });
  }
  return changes;
}
