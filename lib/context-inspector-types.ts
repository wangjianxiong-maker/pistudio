/** Client-safe shape of the read-only session context inspection. */
export type ContextItemKind =
  "instruction" | "skill" | "prompt" | "plugin" | "mcp" | "tool" | "model";
export type ContextItemState =
  "active" | "disabled" | "overridden" | "inherited" | "error" | "unknown";
export type ContextItemScope = "global" | "project" | "session" | "builtin";

export interface ContextItem {
  id: string;
  kind: ContextItemKind;
  name: string;
  scope: ContextItemScope;
  state: ContextItemState;
  source?: string;
  detail?: string;
  reason?: string;
}

export interface ContextInspection {
  generatedAt: number;
  cwd: string;
  sessionId?: string;
  projectTrusted: boolean;
  items: ContextItem[];
  diagnostics: Array<{ kind: ContextItemKind; message: string; path?: string }>;
  notices: string[];
  systemPromptSource?: string;
}
