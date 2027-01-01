"use client";

import { MaterialsPanel } from "./MaterialsPanel";
import { GoalIcon, GoalMarker } from "./GoalMarker";
import {
  goalDraftDisplay,
  goalModes,
  goalPalette,
  isGoalExtension,
  type GoalMode,
} from "@/lib/goal-mode";
import mentionStyles from "./MessageMentions.module.css";
import React, {
  memo,
  useRef,
  useState,
  useCallback,
  useEffect,
  useLayoutEffect,
  useImperativeHandle,
  forwardRef,
  KeyboardEvent,
} from "react";
import type {
  BuiltinSlashCommandResult,
  CompactResultInfo,
  QueuedMessages,
  SlashCommandInfo,
} from "@/hooks/useAgentSession";
import type { SkillsResponse } from "@/lib/api-types";
import type { SessionInfo, UserMessage } from "@/lib/types";
import {
  clearDraft,
  getDraft,
  holdStoredDraft,
  mergeRestoredSubmissionDraft,
  mergeRestoredSubmissionText,
  rekeyDraft as rekeyStoredDraft,
  setDraft,
  type ChatDraftImage,
} from "@/lib/draft-store";
import {
  MAX_ATTACHED_IMAGE_BYTES,
  MAX_ATTACHED_IMAGES,
} from "@/lib/image-attachments";
import {
  buildEntriesFromFiles,
  buildAtInsertText,
  buildAtMentionText,
  buildAtMentionsText,
  buildBangInsertText,
  extractAtQuery,
  extractBangFileQuery,
  filterFileEntries,
  type AtQueryMatch,
  type FileIndexEntry,
} from "@/lib/file-fuzzy";
import {
  extractAtPluginQuery,
  extractHashQuery,
  extractSkillQuery,
  filterSessionEntries,
  HASH_RESULT_LIMIT,
  type HashQueryMatch,
} from "@/lib/session-fuzzy";
import {
  canAddSessionReference,
  referenceTitle,
  withSessionReferences,
  type SessionReferenceTarget,
} from "@/lib/session-reference-target";
import { formatShortRelativeTime } from "@/lib/i18n/format";
import { getMarkdownListContinuation } from "@/lib/markdown-list-continuation";
import { quoteSeparator } from "@/lib/quoted-selection";
import { formatCompactCount } from "@/lib/session-stats-format";
import { FolderIcon, getFileIcon } from "./FileIcons";
import { ImagePreview } from "./ImagePreview";
import { DismissButton } from "./DismissButton";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useEnterSendMode } from "@/hooks/useEnterSendMode";
import { useI18n } from "@/hooks/useI18n";
import { useChatAppearance } from "@/hooks/useChatAppearance";
import { useFontPreferences } from "@/hooks/useFontPreferences";
import { SelectorRow } from "./SelectorRow";
import { browserRequest, type BrowserGrant } from "@/lib/browser-panel-client";
import { ComputerSetup, computerRequest } from "./ComputerSetup";
import { ModelSelector, type ModelSelectorOption } from "./ModelSelector";
import {
  getVisibleVerticalBounds,
  subscribeUpwardMenuMaxHeight,
} from "@/lib/composer-menus";
import { composerKeyAction } from "@/lib/composer-keys";
import { pasteIntoComposer } from "@/lib/composer-paste";
import {
  builtinCommandFocusEffect,
  queueDraft,
  runLockedBuiltinCommand,
  sendDraft,
} from "@/lib/composer-send";
import { useTokenMenu } from "@/hooks/useTokenMenu";
import {
  argumentCompletionSnapshotKey,
  argumentCompletionSnapshotIsCurrent,
  argumentCompletionIsSuppressed,
  ownsArgumentCompletionRequest,
  argumentCompletionOwnsEscape,
  getArgumentCompletionTarget,
  replaceArgumentCompletion,
} from "@/lib/composer-argument-completion";
import {
  replaceTextareaRange,
  autoGrowTextarea,
  scrollTextareaCaretIntoView,
  COMPOSER_MAX_HEIGHT,
} from "@/lib/composer-textarea";
import {
  SlashCommandPaletteItem,
  BUILTIN_SLASH_COMMANDS,
  SLASH_SOURCE_GROUP_LABEL_KEYS,
  getSlashDescription,
  slashSelection,
  filterSlashCommands,
  isDormantSkillCommand,
  buildSlashCommandLayout,
} from "@/lib/composer-slash-commands";
import {
  attachPickedFiles,
  readImageFile,
  imageToDraftImage,
  draftImagesToAttachedImages,
  canRestoreUserMessage,
  getUserMessageText,
  getUserMessageDraftImages,
  revokeImagePreview,
} from "@/lib/composer-images";
import type { AttachedImage } from "@/lib/composer-images";
export type { AttachedImage };
export { filterModelOptions } from "./ModelSelector";

interface Props {
  ensureComputerSession?: () => Promise<string | null>;
  onLaunchPlugin?: (id: string) => void;
  onSend: (
    message: string,
    images?: AttachedImage[],
    computerTicket?: string,
    browser?: BrowserGrant,
  ) => void;
  onAbort: () => void;
  onSteer?: (message: string, images?: AttachedImage[]) => void;
  /** Sends the draft to a new side chat instead of the running agent. */
  onSideChat?: (message: string) => void;
  onFollowUp?: (message: string, images?: AttachedImage[]) => void;
  onPromptWithStreamingBehavior?: (
    message: string,
    behavior: "steer" | "followUp",
    images?: AttachedImage[],
  ) => void;
  isStreaming: boolean;
  planActive?: boolean;
  planContinuation?: boolean;
  onPlanSelection?: (selected: boolean) => void;
  /** Text-only composer without the session controls or outer spacing. */
  quick?: boolean;
  homeComposer?: boolean;
  compact?: boolean;
  /** Centered empty-state draft layout (UWork max-w-2xl). */
  centered?: boolean;
  /** Workspace / branch context bar embedded at the top of the draft card. */
  contextHeader?: React.ReactNode;
  model?: { provider: string; modelId: string } | null;
  isAutoModelSelection?: boolean;
  modelNames?: Record<string, string>;
  modelList?: {
    id: string;
    name: string;
    provider: string;
    providerName?: string;
    input?: string[];
  }[];
  modelError?: string | null;
  /** The session's folder, when it no longer exists (moved or renamed): said instead of a model error (#1422). */
  missingCwd?: string | null;
  /** Fork the session into another folder: offered while `missingCwd` is shown and the session can be forked. */
  onForkMissingCwd?: () => void;
  /** Diagnostics from resolving `enabledModels`, e.g. a pattern that matched nothing. */
  modelScopeWarnings?: string[];
  /** Every available model, once loaded for the selector's "all" scope. */
  allModelList?:
    | {
        id: string;
        name: string;
        provider: string;
        providerName?: string;
        input?: string[];
      }[]
    | null;
  /** Set only while `enabledModels` narrows the list: loads `allModelList`. */
  onLoadAllModels?: () => void;
  onOpenSettings?: (section: "models") => void;
  onModelChange?: (provider: string, modelId: string) => void;
  modelSwitching?: boolean;
  /** The model new sessions start with, starred in the model selector. */
  defaultModel?: { provider: string; modelId: string } | null;
  /** Saves a model as the default for new sessions and selects it here. */
  onSetDefaultModel?: (provider: string, modelId: string) => void;
  onCompact?: () => void;
  onAbortCompaction?: () => void;
  isCompacting?: boolean;
  contextUsage?: {
    tokens: number | null;
    contextWindow: number;
    percent: number | null;
  } | null;
  compactError?: string | null;
  onDismissCompactError?: () => void;
  compactResult?: CompactResultInfo | null;
  thinkingLevel?:
    "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
  onThinkingLevelChange?: (
    level: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max",
  ) => void;
  availableThinkingLevels?: string[] | null;
  thinkingLevelMap?: Record<string, string | null> | null;
  /** `defaultThinkingLevel` saved in settings, starred in the reasoning menu. */
  savedDefaultThinkingLevel?: string | null;
  /** Saves a reasoning level as the default for new sessions and selects it here. */
  onSetDefaultThinkingLevel?: (
    level: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max",
  ) => void;
  retryInfo?: {
    attempt: number;
    maxAttempts: number;
    errorMessage?: string;
  } | null;
  queuedMessages?: QueuedMessages | null;
  inputHistory?: string[];
  onRecallQueue?: () => void;
  onPromoteFollowUp?: (index: number, queueRevision: string) => void;
  slashCommands?: SlashCommandInfo[];
  slashCommandsLoading?: boolean;
  /**
   * An extension's dialog or panel is open over the chat. Its layer sits under the composer's
   * menus, so the history, `/` and `@` menus hide meanwhile and come back once it closes: typing
   * `/` in a fresh composer is what shows a dialog session_start asks (#1678).
   */
  extensionUiOpen?: boolean;
  /**
   * An extension's dialog, panel or claimed web card waits on the person. Esc does not stop the
   * run meanwhile: as in pi's TUI, where the extension's UI holds the keys, Esc is that UI's. A
   * waiting card sits in the transcript, so unlike `extensionUiOpen` it leaves the menus alone.
   */
  extensionUiWaiting?: boolean;
  onLoadSlashCommands?: () => Promise<SlashCommandInfo[]> | SlashCommandInfo[];
  onGetArgumentCompletions?: (
    name: string,
    prefix: string,
    signal: AbortSignal,
  ) => Promise<Array<{
    value: string;
    label: string;
    description?: string;
  }> | null>;
  onBuiltinCommand?: (message: string) => Promise<BuiltinSlashCommandResult>;
  soundEnabled?: boolean;
  onSoundToggle?: () => void;
  onAudioUnlock?: () => void;
  draftKey?: string;
  /** Session working directory — enables the @ file autocomplete menu */
  cwd?: string | null;
  /** Files picked with the attach button, handled like files dropped onto the chat. Without it the button takes images only. */
  onAttachFiles?: (files: File[]) => void;
  /** Uploads the composer's pending files when the message is sent; resolves to their @mentions, or null on failure. */
  onUploadFiles?: (files: File[]) => Promise<string | null>;
  /** Banner text shown inside the top of the composer while editing a past message. */
  editingMessageLabel?: string | null;
  onCancelEdit?: () => void;
}

export interface ChatInputHandle {
  insertText: (text: string) => void;
  /** Add a quoted session's chip: the sidebar's "Insert into chat", a dragged row, or the picker. */
  addSessionReference: (reference: SessionReferenceTarget) => void;
  /** Panel selections replace only the previous panel token and leave focus in the panel. */
  addPluginToken: (
    plugin: {
      id: string;
      name: string;
      displayName: string;
      icon?: string;
      skills: string[];
      commands: string[];
    },
    fromPanel?: boolean,
  ) => void;
  /** An extension's `setEditorText()`: the draft becomes `text`, as pi's editor `setText()` does (undoable). */
  setText: (text: string) => void;
  /** An extension's `pasteToEditor()`: `text` at the caret as typed, like a paste. */
  pasteText: (text: string) => void;
  /** Insert at the caret as a paragraph of its own: a blockquote must start a line. */
  insertQuote: (text: string) => void;
  insertIfEmpty: (text: string) => void;
  replaceMessage: (message: UserMessage, options?: { force?: boolean }) => void;
  clear: () => void;
  clearPlanMode?: () => void;
  prependText: (text: string) => void;
  addImages: (files: File[]) => void;
  addFiles: (files: File[]) => void;
  rekeyDraft: (previousKey: string, nextKey: string) => void;
  restoreSubmission: (
    text: string,
    images?: ChatDraftImage[],
    targetDraftKey?: string,
  ) => void;
  focus: () => void;
}

interface PendingFile {
  id: number;
  file: File;
}

const THINKING_LEVELS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;
const THINKING_LABELS = {
  off: "关闭",
  minimal: "极低",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "超高",
  max: "最高",
};

export function thinkingLabel(
  level: (typeof THINKING_LEVELS)[number],
  mapping?: Record<string, string | null> | null,
) {
  const mapped = mapping?.[level];
  if (mapped === "none") return THINKING_LABELS.off;
  return mapped && Object.hasOwn(THINKING_LABELS, mapped)
    ? THINKING_LABELS[mapped as keyof typeof THINKING_LABELS]
    : THINKING_LABELS[level];
}

export const RUN_END_CLICK_GUARD_MS = 600;

/**
 * When a run ends, Compact (and the tools button) take the place Stop held in
 * the controls row, so the second click of a double click on Stop, or a click
 * aimed at Stop just as the run ends, lands on them. Such a pointer click is
 * ignored; a keyboard one (Enter/Space, `detail` 0) never is.
 */
export function isRunEndStrayClick(
  detail: number,
  msSinceRunEnd: number,
): boolean {
  return detail > 0 && msSinceRunEnd < RUN_END_CLICK_GUARD_MS;
}

/**
 * Whether the composer box stacks its draft above its buttons instead of sitting
 * them side by side. A phone has no room for the steer and follow-up buttons next
 * to the draft: in one row the two of them take more than half the width and the
 * placeholder is cut to "立即引导 / 排队后...". So while a run streams they move to
 * their own right-aligned row below the draft. Quote mode (`compact`) stacks for
 * its own reason: it is a short excerpt, not a full composer.
 */
export function stacksComposerLayout(
  compact: boolean,
  isMobile: boolean,
  isStreaming: boolean,
): boolean {
  return compact || (isMobile && isStreaming);
}

function QueuedMessageRow({
  kind,
  text,
  onPromote,
}: {
  kind: "steer" | "follow-up";
  text: string;
  onPromote?: () => void;
}) {
  const { t } = useI18n();
  return (
    <div
      title={text}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "3px 10px",
        fontSize: 13,
        minWidth: 0,
      }}
    >
      <span
        style={{
          flex: 1,
          minWidth: 0,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {text || t("chat.queuedImage")}
      </span>
      {kind === "steer" ? (
        <span className="text-xs text-text-muted">
          {t("chat.steeringPending")}
        </span>
      ) : (
        onPromote && (
          <button
            type="button"
            className="cursor-pointer rounded-md px-2 py-1 text-xs text-text-muted hover:bg-bg-hover hover:text-text"
            onClick={onPromote}
            title={t("chat.steerHint")}
          >
            {t("chat.steer")}
          </button>
        )
      )}
    </div>
  );
}

function ModelNoticeBanner({
  tone,
  title,
  body,
  onClose,
  children,
}: {
  tone: "error" | "warning";
  title: string;
  body: string;
  onClose?: () => void;
  children?: React.ReactNode;
}) {
  const { t } = useI18n();
  const color = tone === "error" ? "239,68,68" : "234,179,8";
  const textColor = tone === "error" ? "var(--danger)" : "var(--warning)";
  return (
    <div
      role="alert"
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 8,
        maxHeight: 120,
        marginBottom: 8,
        padding: "7px 10px",
        overflowY: "auto",
        border: `1px solid rgba(${color},0.3)`,
        borderRadius: 6,
        background: `rgba(${color},0.07)`,
        color: textColor,
        fontSize: 11,
        lineHeight: 1.45,
      }}
    >
      <svg
        width="13"
        height="13"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ flexShrink: 0, marginTop: 1 }}
        aria-hidden="true"
      >
        <path d="M10.3 2.9 1.8 17a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 2.9a2 2 0 0 0-3.4 0Z" />
        <line x1="12" y1="9" x2="12" y2="13" />
        <line x1="12" y1="17" x2="12.01" y2="17" />
      </svg>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontWeight: 600 }}>{title}</div>
        <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {body}
        </div>
        {children}
      </div>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label={t("sidebar.dismiss")}
          style={{
            flexShrink: 0,
            background: "none",
            border: "none",
            padding: "0 2px",
            cursor: "pointer",
            color: "inherit",
            opacity: 0.7,
            fontSize: 13,
            lineHeight: 1,
          }}
        >
          ×
        </button>
      )}
    </div>
  );
}

/**
 * The session's folder no longer exists: nothing was sent, and no model was asked (#1422).
 * `onFork` offers pi's Fork (pi 1.5.2): the session copied into a folder that exists.
 */
export function MissingCwdBanner({
  cwd,
  onFork,
}: {
  cwd?: string | null;
  onFork?: () => void;
}) {
  const { t } = useI18n();
  if (!cwd) return null;
  return (
    <ModelNoticeBanner
      tone="error"
      title={t("chat.cwdMissingTitle")}
      body={t("chat.cwdMissingBody", { cwd })}
    >
      {onFork && (
        <button
          type="button"
          onClick={onFork}
          style={{
            display: "block",
            marginTop: 6,
            padding: "2px 8px",
            border: "1px solid currentColor",
            borderRadius: 5,
            background: "transparent",
            color: "inherit",
            cursor: "pointer",
            font: "inherit",
          }}
        >
          {t("chat.cwdMissingFork")}
        </button>
      )}
    </ModelNoticeBanner>
  );
}

export function ModelErrorBanner({ error }: { error?: string | null }) {
  const { t } = useI18n();
  if (!error) return null;
  return (
    <ModelNoticeBanner tone="error" title={t("chat.modelError")} body={error} />
  );
}

/** True when the selected model is known to accept image input (#584). Unknown modality info never blocks the user. */
export function modelSupportsImageInput(
  model: { provider: string; modelId: string } | null | undefined,
  modelList:
    | {
        id: string;
        name: string;
        provider: string;
        providerName?: string;
        input?: string[];
      }[]
    | undefined,
): boolean {
  if (!model) return true;
  const entry = modelList?.find(
    (m) => m.provider === model.provider && m.id === model.modelId,
  );
  if (!entry || !entry.input) return true;
  return entry.input.includes("image");
}

/** Surfaces `enabledModels` patterns that matched nothing, so a typo is visible (#307). */
export function ModelScopeWarningBanner({ warnings }: { warnings?: string[] }) {
  const { t } = useI18n();
  if (!warnings || warnings.length === 0) return null;
  return (
    <ModelNoticeBanner
      tone="warning"
      title={
        warnings.length > 1
          ? t("chat.modelScopeWarnings")
          : t("chat.modelScopeWarning")
      }
      body={warnings.join("\n")}
    />
  );
}

// Keep the slash and argument-completion palettes visually consistent.
function paletteShellStyle(maxHeight: string): React.CSSProperties {
  return {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: "calc(100% + 8px)",
    zIndex: 120,
    background: "var(--bg)",
    border: "1px solid var(--border)",
    borderRadius: 8,
    boxShadow: "0 -6px 20px rgba(0,0,0,0.12)",
    overflow: "hidden",
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "column",
    maxHeight,
  };
}

function paletteHeaderStyle(): React.CSSProperties {
  return {
    padding: "8px 10px",
    borderBottom: "1px solid var(--border)",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    fontSize: 11,
    color: "var(--text-dim)",
    flexShrink: 0,
  };
}

function paletteCardStyle(active: boolean): React.CSSProperties {
  return {
    width: "100%",
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: 4,
    justifyContent: "center",
    padding: "8px 10px",
    border: `1px solid ${active ? "var(--accent)" : "var(--border)"}`,
    borderRadius: 7,
    background: active ? "var(--bg-selected)" : "var(--bg-panel)",
    color: "var(--text)",
    cursor: "pointer",
    textAlign: "left",
    boxShadow: active
      ? "0 0 0 1px color-mix(in srgb, var(--accent) 28%, transparent)"
      : "none",
  };
}

// Memoized: its props hold still while a reply streams or a tool runs, and the
// chat around it re-renders through both.
export const ChatInput = memo(
  forwardRef<ChatInputHandle, Props>(function ChatInput(
    {
      planActive = false,
      planContinuation = false,
      onPlanSelection,
      onLaunchPlugin,
      ensureComputerSession,
      onSend,
      onAbort,
      onSteer,
      onSideChat,
      onFollowUp,
      isStreaming,
      model,
      isAutoModelSelection,
      modelNames,
      modelList,
      modelError,
      missingCwd,
      onForkMissingCwd,
      modelScopeWarnings,
      allModelList,
      onLoadAllModels,
      onOpenSettings,
      onModelChange,
      modelSwitching,
      defaultModel,
      onSetDefaultModel,
      onCompact,
      onAbortCompaction,
      isCompacting,
      contextUsage,
      compactError,
      onDismissCompactError,
      compactResult,
      thinkingLevel,
      onThinkingLevelChange,
      availableThinkingLevels,
      thinkingLevelMap,
      savedDefaultThinkingLevel,
      onSetDefaultThinkingLevel,
      retryInfo,
      queuedMessages,
      inputHistory = [],
      onRecallQueue,
      onPromoteFollowUp,
      slashCommands,
      slashCommandsLoading,
      onLoadSlashCommands,
      onGetArgumentCompletions,
      extensionUiOpen = false,
      extensionUiWaiting = false,
      onBuiltinCommand,
      soundEnabled,
      onSoundToggle,
      onAudioUnlock,
      onPromptWithStreamingBehavior,
      draftKey,
      cwd,
      onAttachFiles,
      onUploadFiles,
      editingMessageLabel,
      onCancelEdit,
      quick = false,
      homeComposer = false,
      compact = false,
      centered = false,
      contextHeader,
    }: Props,
    ref,
  ) {
    const { t, locale } = useI18n();
    const { fontSize } = useChatAppearance();
    const { ui: uiFontFamily, uiWeight } = useFontPreferences();
    const isMobile = useIsMobile();
    const enterSendMode = useEnterSendMode(
      quick && typeof window !== "undefined" && "__PI_QUICK__" in window,
    );
    const [value, setValue] = useState(() =>
      draftKey ? (getDraft(draftKey)?.value ?? "") : "",
    );
    const [goalMode, setGoalMode] = useState<GoalMode | undefined>(() =>
      draftKey ? getDraft(draftKey)?.goalMode : undefined,
    );
    useEffect(() => {
      onPlanSelection?.(goalMode === "plan");
    }, [goalMode, onPlanSelection]);
    const [modeError, setModeError] = useState("");
    const [thinkingDropdownOpen, setThinkingDropdownOpen] = useState(false);
    const [materialsOpen, setMaterialsOpen] = useState(false);
    const [plusMenuOpen, setPlusMenuOpen] = useState(false);
    const [plusMenuPlacement, setPlusMenuPlacement] = useState<{
      style: React.CSSProperties;
      listMaxHeight: number;
    } | null>(null);
    const [plusPlugins, setPlusPlugins] = useState<
      Array<{
        id: string;
        name: string;
        displayName: string;
        description: string;
        icon?: string;
        skills: string[];
        commands: string[];
      }>
    >([]);
    const [plusPluginsLoading, setPlusPluginsLoading] = useState(false);
    const [pluginQuery, setPluginQuery] = useState<HashQueryMatch | null>(null);
    const [pluginMenuActiveIndex, setPluginMenuActiveIndex] = useState(0);
    const [skillQuery, setSkillQuery] = useState<HashQueryMatch | null>(null);
    const [skillMenuActiveIndex, setSkillMenuActiveIndex] = useState(0);
    const [inlineTokens, setInlineTokens] = useState<
      Array<{
        id: string;
        kind: "plugin" | "skill" | "command" | "file";
        label: string;
        sendText: string;
        fromPanel?: boolean;
        icon?: string;
        filePath?: string;
      }>
    >([]);
    const [tokensSelected, setTokensSelected] = useState(false);
    const pluginChipsRef = useRef<HTMLDivElement>(null);
    const dragSelectionCleanupRef = useRef<(() => void) | null>(null);
    const [dragSelectedTokenIds, setDragSelectedTokenIds] = useState<
      ReadonlySet<string>
    >(() => new Set());
    const [pluginChipsIndent, setPluginChipsIndent] = useState<{
      indent: number;
      topOffset: number;
    }>({ indent: 0, topOffset: 0 });
    useEffect(
      () => () => {
        dragSelectionCleanupRef.current?.();
        dragSelectionCleanupRef.current = null;
      },
      [],
    );

    // Copying a bridged selection must work even when the drag started on a chip
    // or in the gap between chips, where focus may not be in the textarea.
    useEffect(() => {
      if (dragSelectedTokenIds.size === 0) return;
      const onCopy = (e: ClipboardEvent) => {
        const selectedLabels = inlineTokens
          .filter((tok) => dragSelectedTokenIds.has(tok.id))
          .map((tok) => tok.label);
        if (selectedLabels.length === 0) return;
        const ta = textareaRef.current;
        const selectedText = ta
          ? ta.value.slice(ta.selectionStart, ta.selectionEnd)
          : "";
        const combined = [...selectedLabels, selectedText]
          .filter(Boolean)
          .join(" ");
        if (e.clipboardData) {
          e.preventDefault();
          e.clipboardData.setData("text/plain", combined);
        }
      };
      document.addEventListener("copy", onCopy);
      return () => document.removeEventListener("copy", onCopy);
    }, [dragSelectedTokenIds, inlineTokens]);

    const handleInlineWrapMouseDown = useCallback(
      (e: React.MouseEvent<HTMLDivElement>) => {
        // The plugin chips sit over the textarea instead of inside its text flow.
        // Bridge a right-to-left drag from anywhere in the composer (textarea, chip
        // gap, or a later chip) into the chips it crosses.
        dragSelectionCleanupRef.current?.();
        dragSelectionCleanupRef.current = null;
        if (dragSelectedTokenIds.size > 0) setDragSelectedTokenIds(new Set());
        const chips = pluginChipsRef.current;
        if (!chips || inlineTokens.length === 0) return;
        const startX = e.clientX;
        let movedLeft = false;
        const onMove = (moveEvent: MouseEvent) => {
          if (moveEvent.clientX < startX - 2) movedLeft = true;
          if (!movedLeft) return;
          const next = new Set<string>();
          for (const child of Array.from(chips.children)) {
            const el = child as HTMLElement;
            const id = el.dataset.tokenId;
            if (!id) continue;
            const rect = el.getBoundingClientRect();
            if (moveEvent.clientX <= rect.right + 2) next.add(id);
          }
          setDragSelectedTokenIds((prev) => {
            if (
              prev.size === next.size &&
              [...next].every((id) => prev.has(id))
            )
              return prev;
            return next;
          });
        };
        const cleanup = () => {
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
        };
        const onUp = () => {
          cleanup();
          if (dragSelectionCleanupRef.current === cleanup)
            dragSelectionCleanupRef.current = null;
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
        dragSelectionCleanupRef.current = cleanup;
      },
      [dragSelectedTokenIds, inlineTokens],
    );

    const hasPluginQuery = pluginQuery !== null;
    const loadMenuPlugins =
      quick || homeComposer || plusMenuOpen || hasPluginQuery;
    const [pluginsReady, setPluginsReady] = useState(false);
    const [commandsReady, setCommandsReady] = useState(false);
    // Opening a new session just to prefetch commands would run its extensions.
    // Fetch on demand and position the home menu only once its rows are known.
    const showPlusMenu =
      plusMenuOpen &&
      (!homeComposer ||
        (pluginsReady &&
          (commandsReady || !onLoadSlashCommands || !!slashCommands?.length)));
    useEffect(() => {
      setPlusPlugins([]);
      setPluginsReady(false);
      setCommandsReady(false);
    }, [cwd]);

    useEffect(() => {
      if (!loadMenuPlugins) return;
      let cancelled = false;
      setPlusPluginsLoading(true);
      const url = cwd
        ? `/api/claude-plugins?chat=1&cwd=${encodeURIComponent(cwd)}`
        : "/api/claude-plugins?chat=1";
      fetch(url, { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then(
          (
            data: {
              installed?: Array<{
                id: string;
                name: string;
                displayName: string;
                description: string;
                icon?: string;
                enabled: boolean;
                resources?: { skills?: string[]; commands?: string[] };
              }>;
              marketplace?: Array<{
                id: string;
                displayName?: string;
                description?: string;
                icon?: string;
              }>;
            } | null,
          ) => {
            if (cancelled || !data) return;
            const marketById = new Map(
              (data.marketplace ?? []).map((m) => [m.id, m]),
            );
            const enabled = (data.installed ?? [])
              .filter((p) => p.enabled)
              .map((p) => {
                const m = marketById.get(p.id);
                return {
                  id: p.id,
                  name: p.name,
                  displayName: m?.displayName || p.displayName || p.name,
                  description: m?.description || p.description || "",
                  icon: m?.icon || p.icon,
                  skills: p.resources?.skills ?? [],
                  commands: p.resources?.commands ?? [],
                };
              });
            setPlusPlugins(enabled);
          },
        )
        .catch(() => {})
        .finally(() => {
          if (cancelled) return;
          setPlusPluginsLoading(false);
          setPluginsReady(true);
        });
      return () => {
        cancelled = true;
      };
    }, [loadMenuPlugins, cwd]);
    const [controlsMenuOpen, setControlsMenuOpen] = useState(false);
    const [attachedImages, setAttachedImages] = useState<AttachedImage[]>(() =>
      draftKey ? draftImagesToAttachedImages(getDraft(draftKey)?.images) : [],
    );
    const [attachedFiles, setAttachedFiles] = useState<PendingFile[]>([]);
    const [uploadingFiles, setUploadingFiles] = useState(false);
    // Quoted sessions show as chips beside the images; their `[title](#session:id)`
    // tokens are written into the message only when it is sent (#1716).
    const [attachedReferences, setAttachedReferences] = useState<
      SessionReferenceTarget[]
    >(() => (draftKey ? (getDraft(draftKey)?.references ?? []) : []));
    const totalInlineTokenCount =
      inlineTokens.length + attachedReferences.length + (goalMode ? 1 : 0);

    useLayoutEffect(() => {
      const el = pluginChipsRef.current;
      if (!el || totalInlineTokenCount === 0) {
        setPluginChipsIndent({ indent: 0, topOffset: 0 });
        return;
      }
      const measure = () => {
        const last = el.lastElementChild as HTMLElement | null;
        if (!last) {
          setPluginChipsIndent({ indent: 0, topOffset: 0 });
          return;
        }
        const nextTop = Math.round(last.offsetTop);
        // Leave breathing room between the last chip and typed text.
        const nextIndent = Math.ceil(last.offsetLeft + last.offsetWidth) + 8;
        setPluginChipsIndent((prev) =>
          prev.indent === nextIndent && prev.topOffset === nextTop
            ? prev
            : { indent: nextIndent, topOffset: nextTop },
        );
      };
      measure();
      if (typeof ResizeObserver !== "undefined") {
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
      }
    }, [inlineTokens, attachedReferences, goalMode, totalInlineTokenCount]);
    const bashMode = false;
    const bashExcluded = false;
    const [argumentCompletions, setArgumentCompletions] = useState<
      Array<{ value: string; label: string; description?: string }>
    >([]);
    const [argumentCompletionIndex, setArgumentCompletionIndex] = useState(0);
    const [argumentCompletionMaxHeight, setArgumentCompletionMaxHeight] =
      useState<number | null>(null);
    const [argumentCaretRevision, setArgumentCaretRevision] = useState(0);
    const [slashMenuMaxHeight, setSlashMenuMaxHeight] = useState<number | null>(
      null,
    );
    const [atQuery, setAtQuery] = useState<AtQueryMatch | null>(null);
    const [atMenuMaxHeight, setAtMenuMaxHeight] = useState<number | null>(null);
    // # session autocomplete: like @ for files, but the completion inserts a
    // reference token whose transcript the server quotes at send time
    // (lib/session-reference.ts).
    const [hashQuery, setHashQuery] = useState<HashQueryMatch | null>(null);
    const [hashMenuMaxHeight, setHashMenuMaxHeight] = useState<number | null>(
      null,
    );
    const [hashSessions, setHashSessions] = useState<SessionInfo[] | null>(
      null,
    );
    const [hashLoading, setHashLoading] = useState(false);
    const [imageWarningDismissed, setImageWarningDismissed] = useState(false);
    const [historyMenuOpen, setHistoryMenuOpen] = useState(false);
    const [historyActiveIndex, setHistoryActiveIndex] = useState(0);
    const [builtinCommandPending, setBuiltinCommandPending] = useState(false);
    const builtinCommandPendingRef = useRef(false);
    const builtinCommandFocusRef = useRef<HTMLTextAreaElement | null>(null);
    const [fileIndex, setFileIndex] = useState<{
      cwd: string;
      entries: FileIndexEntry[];
      truncated: boolean;
    } | null>(null);
    const [fileIndexLoading, setFileIndexLoading] = useState(false);
    const [atServerResult, setAtServerResult] = useState<{
      cwd: string;
      query: string;
      matches: FileIndexEntry[];
    } | null>(null);
    const [skillDormancyState, setSkillDormancyState] = useState<{
      cwd: string;
      values: Record<string, boolean>;
    } | null>(null);
    const skillDormancy =
      cwd && skillDormancyState?.cwd === cwd ? skillDormancyState.values : {};

    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const thinkingDropdownRef = useRef<HTMLDivElement>(null);
    const plusMenuRef = useRef<HTMLDivElement>(null);
    const plusMenuElRef = useRef<HTMLDivElement>(null);
    const composerCardRef = useRef<HTMLDivElement>(null);
    const controlsMenuRef = useRef<HTMLDivElement>(null);
    const historyMenuRef = useRef<HTMLDivElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const isComposingRef = useRef(false);
    const lastCompositionEndAtRef = useRef(0);
    const pendingPasteRef = useRef<object | null>(null);
    const slashCommandsRequest = useRef<Promise<SlashCommandInfo[]> | null>(
      null,
    );
    const argumentCompletionRequestRef = useRef(0);
    const argumentCompletionAbortRef = useRef<AbortController | null>(null);
    const argumentCompletionSnapshotRef = useRef<string | null>(null);
    const argumentCompletionRequestSnapshotRef = useRef<string | null>(null);
    const argumentCompletionSuppressedRef = useRef<string | null>(null);
    const slashMenuRef = useRef<HTMLDivElement>(null);
    const slashItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const argumentCompletionItemRefs = useRef<Array<HTMLButtonElement | null>>(
      [],
    );
    const argumentCompletionMenuRef = useRef<HTMLDivElement>(null);
    const atMenuRef = useRef<HTMLDivElement>(null);
    const atItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const hashMenuRef = useRef<HTMLDivElement>(null);
    const hashItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const hashFetchingRef = useRef(false);
    const historyItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const fileIndexMetaRef = useRef<{ cwd: string; fetchedAt: number } | null>(
      null,
    );
    const fileIndexFetchingRef = useRef<string | null>(null);
    const draftKeyRef = useRef(draftKey);
    const valueRef = useRef(value);
    const attachedImagesRef = useRef(attachedImages);
    const attachedReferencesRef = useRef(attachedReferences);
    const attachedFilesRef = useRef(attachedFiles);
    const pendingImageCountRef = useRef(0);
    const pendingFileIdRef = useRef(0);
    const uploadingFilesRef = useRef(false);
    valueRef.current = value;
    attachedImagesRef.current = attachedImages;
    attachedReferencesRef.current = attachedReferences;
    attachedFilesRef.current = attachedFiles;
    const argumentCompletionVisible =
      !extensionUiOpen &&
      !isComposingRef.current &&
      argumentCompletions.length > 0 &&
      argumentCompletionSnapshotIsCurrent(
        argumentCompletionSnapshotRef.current,
        argumentCompletionSnapshotKey(
          textareaRef.current?.value ?? value,
          textareaRef.current?.selectionStart ?? 0,
          textareaRef.current?.selectionEnd ?? 0,
          draftKey,
        ),
      );

    // A referenced session joins the composer as a chip: its text never enters the
    // textarea, so the draft stays the user's own words and the token is built
    // when the message is sent (lib/session-reference-target.ts).
    const addSessionReference = useCallback(
      (reference: SessionReferenceTarget) => {
        const current = attachedReferencesRef.current;
        const next = canAddSessionReference(current, reference.id)
          ? [...current, reference]
          : current;
        if (next !== current) {
          attachedReferencesRef.current = next;
          setAttachedReferences(next);
        }
        setHashQuery(null);
        requestAnimationFrame(() => {
          const ta = textareaRef.current;
          if (!ta) return;
          ta.focus();
          autoGrowTextarea(ta);
        });
      },
      [],
    );

    const addFiles = useCallback(
      (files: File[]) => {
        if (compact) return;
        const picked = files.filter((file) => !file.type.startsWith("image/"));
        if (picked.length === 0) return;
        setAttachedFiles((prev) => {
          const next = [
            ...prev,
            ...picked.map((file) => ({ id: ++pendingFileIdRef.current, file })),
          ];
          attachedFilesRef.current = next;
          return next;
        });
      },
      [compact],
    );

    const removeFile = useCallback((id: number) => {
      if (uploadingFilesRef.current) return;
      setAttachedFiles((prev) => {
        const next = prev.filter((item) => item.id !== id);
        attachedFilesRef.current = next;
        return next;
      });
    }, []);

    const clearFiles = useCallback(() => {
      attachedFilesRef.current = [];
      setAttachedFiles([]);
    }, []);

    const [computerPlugin, setComputerPlugin] =
      useState<Parameters<ChatInputHandle["addPluginToken"]>[0]>();
    const computerRemote = useRef(false);
    const computerRequestRef = useRef<AbortController | null>(null);
    const hasBrowser = inlineTokens.some(t => t.id === "plugin:browser-use");
    const hasComputer = inlineTokens.some(
      (t) => t.id === "plugin:computer-use",
    );
    useEffect(
      () => () => {
        computerRequestRef.current?.abort();
        computerRequestRef.current = null;
      },
      [hasComputer, hasBrowser, draftKey],
    );
    const computerPluginRef =
      useRef<Parameters<ChatInputHandle["addPluginToken"]>[0] | undefined>(undefined);
    const addComposerPlugin = useCallback(
      (
        plugin: Parameters<ChatInputHandle["addPluginToken"]>[0],
        fromPanel = false,
        approved = false,
      ) => {
        const id = `plugin:${plugin.id}`;
        const label = plugin.displayName || plugin.name;
        // Craft editors share /open. A named marker keeps the intended editor unambiguous.
        const command = plugin.commands[0];
        const sendText =
          plugin.id === "computer-use"
            ? "[使用插件：电脑控制]"
            : plugin.id === "browser-use" ? "[使用插件：浏览器操作]"
            : command && command !== "open"
              ? `/${command}`
              : plugin.skills[0]
                ? `/skill:${plugin.skills[0]}`
                : `[使用插件：${label}]`;
        setInlineTokens((prev) => {
          const retained = fromPanel
            ? prev.filter((token) => !token.fromPanel)
            : prev;
          if (retained.some((token) => token.id === id)) return retained;
          const token = {
            id,
            kind: "plugin" as const,
            label,
            sendText,
            icon: plugin.icon,
            fromPanel,
          };
          return approved || plugin.id === "computer-use" || plugin.id === "browser-use" ? [token, ...retained] : [...retained, token];
        });
        setTokensSelected(false);
        if (plugin.id === "computer-use" && !approved) {
          computerPluginRef.current = plugin;
          // Add the marker immediately. Only missing permissions or a missing helper
          // open the setup panel; a ready Mac never interrupts the user.
          void (async () => {
            try {
              let status = await computerRequest("status", false);
              if (status.backend === "cua") return;
              if (status.local && (!status.online || !status.compatible)) {
                status = await computerRequest("start", false);
              }
              if (
                !status.local ||
                !status.online ||
                !status.compatible ||
                !status.ax ||
                !status.screen ||
                status.busy
              ) {
                setComputerPlugin(plugin);
              }
            } catch {
              setComputerPlugin(plugin);
            }
          })();
        }
      },
      [],
    );

    useImperativeHandle(ref, () => ({
      addSessionReference,
      addPluginToken(plugin, fromPanel = false) {
        addComposerPlugin(plugin, fromPanel);
        if (!fromPanel)
          requestAnimationFrame(() => textareaRef.current?.focus());
      },
      setText(text: string) {
        const ta = textareaRef.current;
        if (!ta) {
          valueRef.current = text;
          setValue(text);
          return;
        }
        // Selected whole, the draft goes in one undoable insert; a collapsed caret
        // would delete it character by character.
        ta.setSelectionRange(0, ta.value.length);
        replaceTextareaRange(ta, 0, ta.value.length, text);
        setAtQuery(null);
        setHashQuery(null);
        requestAnimationFrame(() => autoGrowTextarea(ta));
      },
      pasteText(text: string) {
        // An empty paste inserts nothing, as in the TUI; over a selection it would delete it.
        if (!text) return;
        const ta = textareaRef.current;
        if (!ta) {
          setValue((v) => v + text);
          return;
        }
        replaceTextareaRange(
          ta,
          ta.selectionStart ?? ta.value.length,
          ta.selectionEnd ?? ta.value.length,
          text,
        );
        setAtQuery(null);
        setHashQuery(null);
        requestAnimationFrame(() => autoGrowTextarea(ta));
      },
      insertIfEmpty(text: string) {
        const ta = textareaRef.current;
        const current = ta ? ta.value : value;
        if (current.trim()) return;
        valueRef.current = text;
        setValue(text);
        setAtQuery(null);
        setHashQuery(null);
        requestAnimationFrame(() => {
          if (!ta) return;
          ta.focus();
          autoGrowTextarea(ta);
          scrollTextareaCaretIntoView(ta);
        });
      },
      replaceMessage(message: UserMessage, options?: { force?: boolean }) {
        const ta = textareaRef.current;
        const current = ta ? ta.value : value;
        if (
          !options?.force &&
          !canRestoreUserMessage(
            current,
            attachedImagesRef.current.length + attachedFilesRef.current.length,
            pendingImageCountRef.current,
          )
        )
          return;

        const original = getUserMessageText(message);
        const match = goalDraftDisplay(original);
        setGoalMode(match?.mode);
        const restoredText = match?.topic ?? original;
        const restoredImages = draftImagesToAttachedImages(
          getUserMessageDraftImages(message),
        );
        valueRef.current = restoredText;
        attachedImagesRef.current = restoredImages;
        attachedFilesRef.current = [];
        setAttachedFiles([]);
        attachedReferencesRef.current = [];
        setAttachedReferences([]);
        setInlineTokens([]);
        setTokensSelected(false);
        setValue(restoredText);
        setAtQuery(null);
        setHashQuery(null);
        setPluginQuery(null);
        setSkillQuery(null);
        setHistoryMenuOpen(false);
        setAttachedImages((prev) => {
          prev.forEach(revokeImagePreview);
          return restoredImages;
        });
        requestAnimationFrame(() => {
          if (!ta) return;
          ta.focus();
          ta.setSelectionRange(restoredText.length, restoredText.length);
          autoGrowTextarea(ta);
          scrollTextareaCaretIntoView(ta);
        });
      },
      clearPlanMode() {
        if (goalMode === "plan") {
          selectionRevision.current++;
          setGoalMode(undefined);
        }
      },
      clear() {
        clearInput();
      },
      prependText(text: string) {
        if (!text.trim()) return;
        const ta = textareaRef.current;
        const current = ta ? ta.value : value;
        // Mirrors the TUI's queue restore: queued text first, then whatever
        // the user already typed, separated by a blank line.
        const combined = [text, current].filter((t) => t.trim()).join("\n\n");
        valueRef.current = combined;
        setValue(combined);
        setAtQuery(null);
        setHashQuery(null);
        requestAnimationFrame(() => {
          if (!ta) return;
          ta.focus();
          ta.setSelectionRange(combined.length, combined.length);
          autoGrowTextarea(ta);
          scrollTextareaCaretIntoView(ta);
        });
      },
      rekeyDraft(previousKey: string, nextKey: string) {
        if (previousKey === nextKey) return;
        if (draftKeyRef.current !== previousKey) {
          rekeyStoredDraft(previousKey, nextKey);
          return;
        }

        const currentDraft = {
          goalMode,
          value: valueRef.current,
          images: attachedImagesRef.current.map(imageToDraftImage),
        };
        const moved = rekeyStoredDraft(previousKey, nextKey, currentDraft) ?? {
          value: "",
          images: [],
        };
        const unchanged =
          moved.goalMode === currentDraft.goalMode &&
          moved.value === currentDraft.value &&
          moved.images.length === currentDraft.images.length &&
          moved.images.every(
            (image, index) =>
              image.data === currentDraft.images[index]?.data &&
              image.mimeType === currentDraft.images[index]?.mimeType,
          );
        draftKeyRef.current = nextKey;
        if (unchanged) return;

        const movedImages = draftImagesToAttachedImages(moved.images);
        valueRef.current = moved.value;
        attachedImagesRef.current = movedImages;
        setGoalMode(moved.goalMode);
        setValue(moved.value);
        setAttachedImages((current) => {
          current.forEach(revokeImagePreview);
          return movedImages;
        });
        setAtQuery(null);
        setHashQuery(null);
        setHistoryMenuOpen(false);
      },
      restoreSubmission(
        text: string,
        images?: ChatDraftImage[],
        targetDraftKey?: string,
      ) {
        if (!text.trim() && !images?.length) return;

        // clearInput is queued before the submission handler runs. Compose with
        // that queued state so a fast rejection cannot observe stale DOM text and
        // then get overwritten by the clear.
        const currentDraftKey = draftKeyRef.current;
        const destinationDraftKey = targetDraftKey ?? currentDraftKey;
        const targetsCurrentComposer = destinationDraftKey === currentDraftKey;
        const storedDraft =
          !targetsCurrentComposer && destinationDraftKey
            ? getDraft(destinationDraftKey)
            : null;
        const submittedMode = goalDraftDisplay(text);
        if (submittedMode) text = submittedMode.topic;
        const restoredDraft = mergeRestoredSubmissionDraft(
          text,
          images,
          targetsCurrentComposer
            ? valueRef.current
            : (storedDraft?.value ?? ""),
          targetsCurrentComposer
            ? attachedImagesRef.current.map(imageToDraftImage)
            : (storedDraft?.images ?? []),
        );
        if (submittedMode) restoredDraft.goalMode = submittedMode.mode;
        else if (
          (targetsCurrentComposer ? goalMode : storedDraft?.goalMode) === "plan"
        )
          restoredDraft.goalMode = "plan";
        // The first optimistic message switches ChatWindow out of its empty-state
        // layout and remounts this component. Persist synchronously so recovery is
        // not lost if this instance is the one being unmounted.
        if (destinationDraftKey) setDraft(destinationDraftKey, restoredDraft);
        if (!targetsCurrentComposer) return;
        if (submittedMode) setGoalMode(restoredDraft.goalMode);
        const restoredImages = images?.length
          ? [
              ...draftImagesToAttachedImages(images).slice(
                0,
                Math.max(
                  0,
                  MAX_ATTACHED_IMAGES - attachedImagesRef.current.length,
                ),
              ),
              ...attachedImagesRef.current,
            ].slice(0, MAX_ATTACHED_IMAGES)
          : attachedImagesRef.current;
        // Session promotion can rekey this composer before React flushes the
        // functional updates below, so update the imperative snapshot first.
        valueRef.current = restoredDraft.value;
        attachedImagesRef.current = restoredImages;
        setValue((current) => {
          const restored = mergeRestoredSubmissionText(text, current);
          valueRef.current = restored;
          return restored;
        });
        setAtQuery(null);
        setHashQuery(null);
        setHistoryMenuOpen(false);
        if (images?.length) {
          setAttachedImages((current) => {
            const available = Math.max(0, MAX_ATTACHED_IMAGES - current.length);
            const restored = draftImagesToAttachedImages(images).slice(
              0,
              available,
            );
            const next =
              restored.length > 0 ? [...restored, ...current] : current;
            attachedImagesRef.current = next;
            return next;
          });
        }
        requestAnimationFrame(() => {
          const ta = textareaRef.current;
          if (!ta) return;
          ta.focus();
          ta.setSelectionRange(ta.value.length, ta.value.length);
          autoGrowTextarea(ta);
          scrollTextareaCaretIntoView(ta);
        });
      },
      // The caret goes after a draft that came back, so typing continues it.
      focus() {
        const ta = textareaRef.current;
        if (!ta) return;
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      },
      insertText(text: string) {
        const ta = textareaRef.current;
        if (!ta) {
          setValue((v) => v + (v ? " " : "") + text);
          return;
        }
        const start = ta.selectionStart ?? ta.value.length;
        const end = ta.selectionEnd ?? ta.value.length;
        const before = ta.value.slice(0, start);
        const sep = before.length > 0 && !before.endsWith(" ") ? " " : "";
        replaceTextareaRange(ta, start, end, sep + text);
        setAtQuery(null);
        setHashQuery(null);
      },
      insertQuote(text: string) {
        const ta = textareaRef.current;
        if (!ta) {
          setValue((v) => v + quoteSeparator(v) + text);
          return;
        }
        const start = ta.selectionStart ?? ta.value.length;
        const end = ta.selectionEnd ?? ta.value.length;
        replaceTextareaRange(
          ta,
          start,
          end,
          quoteSeparator(ta.value.slice(0, start)) + text,
        );
        setAtQuery(null);
        setHashQuery(null);
      },
      addImages(files: File[]) {
        processImageFiles(files);
      },
      addFiles(files: File[]) {
        addFiles(files);
      },
    }));

    const processImageFiles = useCallback(
      async (files: File[]) => {
        if (compact) return;
        const remaining = Math.max(
          0,
          MAX_ATTACHED_IMAGES -
            attachedImagesRef.current.length -
            pendingImageCountRef.current,
        );
        const imageFiles = files
          .filter(
            (f) =>
              f.type.startsWith("image/") && f.size <= MAX_ATTACHED_IMAGE_BYTES,
          )
          .slice(0, remaining);
        if (!imageFiles.length) return;
        pendingImageCountRef.current += imageFiles.length;
        try {
          const newImages = await Promise.all(
            imageFiles.map(async (file) => ({
              ...(await readImageFile(file, file.type)),
              previewUrl: URL.createObjectURL(file),
            })),
          );
          setAttachedImages((prev) => {
            const accepted = newImages.slice(
              0,
              Math.max(0, MAX_ATTACHED_IMAGES - prev.length),
            );
            newImages.slice(accepted.length).forEach(revokeImagePreview);
            const next = [...prev, ...accepted];
            attachedImagesRef.current = next;
            return next;
          });
        } finally {
          pendingImageCountRef.current -= imageFiles.length;
        }
      },
      [compact],
    );

    const handleFilePick = useCallback(
      (e: React.ChangeEvent<HTMLInputElement>) => {
        attachPickedFiles(e.target, onAttachFiles, processImageFiles);
      },
      [onAttachFiles, processImageFiles],
    );

    const removeImage = useCallback((index: number) => {
      setAttachedImages((prev) => {
        const next = [...prev];
        const [removed] = next.splice(index, 1);
        if (removed) revokeImagePreview(removed);
        attachedImagesRef.current = next;
        return next;
      });
    }, []);

    const removeSessionReference = useCallback((id: string) => {
      setAttachedReferences((prev) => {
        const next = prev.filter((reference) => reference.id !== id);
        attachedReferencesRef.current = next;
        return next;
      });
    }, []);

    // A chip's tooltip: the project folder and when the session last changed,
    // the two facts a title alone does not tell.
    const referenceTooltip = useCallback(
      (reference: SessionReferenceTarget) => {
        const project = reference.cwd
          ? (reference.cwd.split(/[\\/]/).pop() ?? "")
          : "";
        const updated = reference.modified
          ? formatShortRelativeTime(reference.modified, locale, new Date())
          : "";
        return (
          [project, updated].filter(Boolean).join(" · ") ||
          referenceTitle(reference)
        );
      },
      [locale],
    );

    const clearImages = useCallback(() => {
      attachedImagesRef.current = [];
      setAttachedImages((prev) => {
        prev.forEach(revokeImagePreview);
        return [];
      });
    }, []);

    const clearInput = useCallback(
      (keepPlan = goalMode === "plan") => {
        argumentCompletionRequestRef.current += 1;
        argumentCompletionAbortRef.current?.abort();
        argumentCompletionAbortRef.current = null;
        argumentCompletionRequestSnapshotRef.current = null;
        argumentCompletionSnapshotRef.current = null;
        argumentCompletionSuppressedRef.current = null;
        setArgumentCompletions([]);
        valueRef.current = "";
        setValue("");
        setGoalMode(keepPlan ? "plan" : undefined);
        setModeError("");
        setAtQuery(null);
        setHashQuery(null);
        setHistoryMenuOpen(false);
        // The first send can immediately remount the editor or promote its draft.
        // Write the empty selection synchronously, before notifying the parent.
        const key = draftKeyRef.current ?? draftKey;
        if (key && keepPlan)
          setDraft(key, { value: "", images: [], goalMode: "plan" });
        else if (key) clearDraft(key);
        clearImages();
        clearFiles();
        attachedReferencesRef.current = [];
        setAttachedReferences([]);
        setInlineTokens([]);
        setPluginQuery(null);
        if (textareaRef.current) {
          textareaRef.current.style.height = "auto";
        }
      },
      [clearFiles, clearImages, draftKey, goalMode],
    );

    useEffect(() => {
      if (!draftKey || draftKeyRef.current !== draftKey) return;
      setDraft(draftKey, {
        goalMode,
        value,
        images: attachedImages.map(imageToDraftImage),
        references: attachedReferences,
      });
    }, [attachedImages, attachedReferences, draftKey, goalMode, value]);

    useEffect(() => {
      const previousDraftKey = draftKeyRef.current;
      if (previousDraftKey === draftKey) return;

      if (previousDraftKey) {
        setDraft(previousDraftKey, {
          goalMode,
          value: valueRef.current,
          images: attachedImagesRef.current.map(imageToDraftImage),
        });
      }

      const draft = draftKey ? getDraft(draftKey) : null;
      draftKeyRef.current = draftKey;
      argumentCompletionRequestRef.current += 1;
      argumentCompletionAbortRef.current?.abort();
      argumentCompletionAbortRef.current = null;
      argumentCompletionRequestSnapshotRef.current = null;
      argumentCompletionSnapshotRef.current = null;
      argumentCompletionSuppressedRef.current = null;
      setArgumentCompletions([]);
      const nextValue = draft?.value ?? "";
      const nextImages = draftImagesToAttachedImages(draft?.images);
      const nextReferences = draft?.references ?? [];
      valueRef.current = nextValue;
      attachedImagesRef.current = nextImages;
      attachedReferencesRef.current = nextReferences;
      setGoalMode(draft?.goalMode);
      setModeError("");
      setValue(nextValue);
      setAttachedReferences(nextReferences);
      setAtQuery(null);
      setHashQuery(null);
      setHistoryMenuOpen(false);
      setAttachedImages((prev) => {
        prev.forEach(revokeImagePreview);
        return nextImages;
      });
      attachedFilesRef.current = [];
      setAttachedFiles([]);
    }, [draftKey, goalMode]);

    const resizeTextarea = useCallback(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      if (ta.value) autoGrowTextarea(ta);
      else {
        ta.style.height = "auto";
        ta.style.overflowY = "hidden";
      }
    }, []);

    useLayoutEffect(resizeTextarea, [
      value,
      fontSize,
      uiFontFamily,
      uiWeight,
      resizeTextarea,
    ]);

    useEffect(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      let previousWidth = -1;
      const observer = new ResizeObserver(([entry]) => {
        // Height updates also notify the observer; remeasure on width changes,
        // and when a lower cap (a shorter viewport, a phone keyboard) clipped
        // text the last fit had shown without a scrollbar.
        const clipped =
          Boolean(ta.value) &&
          ta.style.overflowY === "hidden" &&
          ta.scrollHeight > ta.clientHeight;
        if (entry.contentRect.width === previousWidth && !clipped) return;
        previousWidth = entry.contentRect.width;
        resizeTextarea();
      });
      observer.observe(ta);
      // The cap follows the viewport's height, so a taller window lets a capped
      // draft grow again.
      window.addEventListener("resize", resizeTextarea);
      return () => {
        observer.disconnect();
        window.removeEventListener("resize", resizeTextarea);
      };
    }, [resizeTextarea]);

    useEffect(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      // Shift+Enter on desktop, Enter on mobile keyboards: every newline the
      // textarea inserts arrives here, while IME confirmations and sends do not.
      const continueList = (event: InputEvent) => {
        if (event.inputType !== "insertLineBreak" || event.isComposing) return;
        const edit = getMarkdownListContinuation(
          ta.value,
          ta.selectionStart,
          ta.selectionEnd,
        );
        if (!edit) return;
        event.preventDefault();
        ta.setSelectionRange(edit.start, edit.end);
        // insertText keeps the edit on the native undo stack and fires the input
        // event that updates the controlled value.
        document.execCommand(
          edit.text ? "insertText" : "delete",
          false,
          edit.text,
        );
      };
      ta.addEventListener("beforeinput", continueList);
      return () => ta.removeEventListener("beforeinput", continueList);
    }, []);

    useEffect(() => {
      return () => {
        attachedImagesRef.current.forEach(revokeImagePreview);
      };
    }, []);

    useLayoutEffect(
      () =>
        builtinCommandFocusEffect(
          builtinCommandPending,
          builtinCommandFocusRef,
        ),
      [builtinCommandPending],
    );

    const runBuiltinCommand = useCallback(
      (msg: string): Promise<boolean> =>
        runLockedBuiltinCommand(msg, {
          attachedImageCount: attachedImages.length + attachedFiles.length,
          onBuiltinCommand,
          builtinCommandPendingRef,
          setBuiltinCommandPending,
          builtinCommandFocusRef,
          textareaRef,
          draftKeyRef,
          valueRef,
          attachedImagesRef,
          clearInput,
          holdStoredDraft,
        }),
      [
        attachedImages.length,
        attachedFiles.length,
        clearInput,
        onBuiltinCommand,
      ],
    );

    const selectionRevision = useRef(0);
    const selectMode = useCallback(
      (mode?: GoalMode) => {
        selectionRevision.current++;
        if (
          goalMode === "plan" &&
          mode !== "plan" &&
          planActive &&
          !isStreaming
        )
          onSend("/plan abort");
        setGoalMode(mode);
        setModeError("");
        setPlusMenuOpen(false);
        requestAnimationFrame(() => textareaRef.current?.focus());
      },
      [goalMode, planActive, isStreaming, onSend],
    );

    const checkingMode = useRef(false);
    const handleSend = useCallback(async () => {
      if (
        !value.trim() &&
        !attachedImages.length &&
        !attachedFiles.length &&
        !inlineTokens.length &&
        !attachedReferencesRef.current.length
      )
        return;
      const typed =
        !compact && !isStreaming && /^\/(plan|goal)(?:\s+|$)/.exec(value);
      // A persistent plan is a default for ordinary turns, never a prefix for
      // control commands. Clarifications already have the plugin's plan context.
      const planControl = /^\/plan\s+(status|abort)\s*$/.exec(value)?.[1];
      let mode =
        planControl ||
        (goalMode === "plan" && (/^\/\S/.test(value) || planActive))
          ? undefined
          : goalMode;
      let body = value;
      if (mode || (typed && !planControl)) {
        if (checkingMode.current || isStreaming) return;
        const key = draftKeyRef.current;
        const selection = selectionRevision.current;
        checkingMode.current = true;
        let commands = slashCommands ?? [];
        try {
          if (!commands.length && onLoadSlashCommands)
            commands = await onLoadSlashCommands();
        } finally {
          checkingMode.current = false;
        }
        if (
          !textareaRef.current ||
          key !== draftKeyRef.current ||
          valueRef.current !== value ||
          selection !== selectionRevision.current ||
          attachedImagesRef.current !== attachedImages
        )
          return;
        if (
          typed &&
          (/^\/goal\s+(?:status|resume|pause|clear|update|history)(?:\s|$)/.test(
            value,
          ) ||
            commands.some((c) => c.name === typed[1] && !isGoalExtension(c)))
        ) {
          mode = undefined;
        } else if (typed) {
          mode = typed[1] === "goal" ? "goal" : "plan";
          body = value.slice(typed[0].length);
        }
        if (
          mode &&
          !commands.some((c) => isGoalExtension(c) && c.name === mode)
        ) {
          setModeError(`当前会话未加载 pi-${mode}，请使用 /reload。`);
          return;
        }
        if (
          mode === "plan" &&
          attachedImages.length &&
          !planActive &&
          !planContinuation
        ) {
          setModeError("请先进入计划模式，再发送图片。");
          return;
        }
        if (
          mode === "goal" &&
          !body.trim() &&
          !inlineTokens.length &&
          !attachedFiles.length
        ) {
          setValue("");
          selectMode(mode);
          return;
        }
      }
      let fileMentions = "";
      if (attachedFiles.length > 0) {
        if (isStreaming || uploadingFilesRef.current || !onUploadFiles) return;
        uploadingFilesRef.current = true;
        setUploadingFiles(true);
        try {
          const mentions = await onUploadFiles(
            attachedFiles.map((item) => item.file),
          );
          if (mentions === null) return;
          fileMentions = mentions.trim();
        } catch {
          return;
        } finally {
          uploadingFilesRef.current = false;
          setUploadingFiles(false);
        }
      }
      let browser: BrowserGrant | undefined;
      if (hasBrowser) {
        if (hasComputer || mode || isStreaming || !ensureComputerSession || !value.trim()) {
          setModeError(!value.trim() ? "请输入浏览器任务" : "请在空闲的普通会话单独使用浏览器操作");
          return;
        }
        if (computerRequestRef.current) return;
        const controller = new AbortController();
        computerRequestRef.current = controller;
        try {
          const session = await ensureComputerSession();
          if (!session) throw new Error("当前会话无法使用浏览器");
          const result = await browserRequest({ action: "issue", session }, controller.signal);
          if (controller.signal.aborted || valueRef.current !== value) return;
          browser = { session, key: result.key, ticket: result.ticket };
          setModeError("");
        } catch (error) {
          if (!controller.signal.aborted) setModeError((error as Error).message);
          return;
        } finally {
          if (computerRequestRef.current === controller) computerRequestRef.current = null;
        }
      }
      let ticket: string | undefined;
      if (hasComputer) {
        if (isStreaming || computerRequestRef.current || !ensureComputerSession)
          return;
        if (mode || !value.trim()) {
          setModeError(
            mode ? "请退出计划或目标模式后使用电脑控制" : "请输入要操作的任务",
          );
          return;
        }
        const controller = new AbortController();
        computerRequestRef.current = controller;
        const remote = computerRemote.current;
        setModeError(remote ? "请在目标 Mac 上确认本轮控制" : "");
        try {
          const session = await ensureComputerSession();
          if (controller.signal.aborted) return;
          if (!session) throw new Error("当前会话无法使用电脑控制");
          if (!remote) {
            let ready = await computerRequest("status", false, session, undefined, controller.signal);
            if (ready.backend !== "cua" && ready.local && (!ready.online || !ready.compatible)) {
              ready = await computerRequest("start", false, session, undefined, controller.signal);
            }
            if (ready.backend !== "cua" && (!ready.ax || !ready.screen)) {
              if (computerPluginRef.current) setComputerPlugin(computerPluginRef.current);
              throw new Error("请在打开的窗口中完成系统权限授权");
            }
            if (ready.backend !== "cua" && (!ready.online || !ready.compatible || ready.busy))
              throw new Error(ready.busy ? "其他会话正在使用电脑控制" : "电脑控制助手未就绪");
          }
          const result = await computerRequest(
            "authorize",
            remote,
            session,
            undefined,
            controller.signal,
          );
          if (!result.ticket) throw new Error("请更新电脑控制助手");
          if (controller.signal.aborted || valueRef.current !== value) {
            void computerRequest("stop", remote, session).catch(() => {});
            return;
          }
          ticket = result.ticket;
        } catch (error) {
          if (!controller.signal.aborted)
            setModeError((error as Error).message);
          return;
        } finally {
          if (computerRequestRef.current === controller)
            computerRequestRef.current = null;
        }
      }
      const tokenPrefixes = inlineTokens.map((tok) => tok.sendText);
      if (mode && !(mode === "plan" && planActive && body.trim())) {
        const update =
          mode === "plan" &&
          planContinuation &&
          (body.trim() ||
            inlineTokens.length ||
            attachedImages.length ||
            attachedFiles.length ||
            attachedReferencesRef.current.length) &&
          !/(?:^|\s)--(?:skills|template)\b/.test(body);
        tokenPrefixes.unshift(update ? "【计划】" : goalModes[mode].marker);
      }
      if (fileMentions) tokenPrefixes.push(fileMentions);
      const keepPlan =
        mode === "plan" ||
        (goalMode === "plan" && mode !== "goal" && planControl !== "abort");
      const effectiveValue =
        tokenPrefixes.length > 0
          ? `${tokenPrefixes.join(" ")}${body.trim() ? ` ${body}` : ""}`
          : body;
      return sendDraft({
        value: effectiveValue,
        attachedImages,
        attachedReferencesRef,
        onAudioUnlock,
        isStreaming,
        runBuiltinCommand,
        clearInput: () => clearInput(keepPlan),
        onSend: ticket || browser
          ? (message, images) => onSend(message, images, ticket, browser)
          : onSend,
      });
    }, [
      compact,
      hasComputer,
      hasBrowser,
      ensureComputerSession,
      goalMode,
      planActive,
      planContinuation,
      selectMode,
      slashCommands,
      onLoadSlashCommands,
      value,
      inlineTokens,
      attachedImages,
      attachedFiles,
      isStreaming,
      onUploadFiles,
      runBuiltinCommand,
      onSend,
      clearInput,
      onAudioUnlock,
    ]);

    const slashQuery =
      !compact && value.startsWith("/") && !/\s/.test(value.slice(1))
        ? value.slice(1).toLowerCase()
        : null;

    const filteredSlashCommands = (() => {
      if (slashQuery === null) return [];
      const builtinCommands = isStreaming
        ? BUILTIN_SLASH_COMMANDS.filter(
            (command) => command.availableWhileStreaming,
          )
        : BUILTIN_SLASH_COMMANDS;
      // `/` only lists commands/capabilities; skills are triggered via `$` / `¥`
      const nonSkillCommands = (slashCommands ?? []).filter(
        (command) =>
          command.source !== "skill" &&
          !command.name.startsWith("skill:") &&
          (!isStreaming || slashSelection(command) === "builtin"),
      );
      const commands = [...builtinCommands, ...goalPalette(nonSkillCommands)];
      return filterSlashCommands(commands, slashQuery, t);
    })();

    const { commands: displayedSlashCommands, groups: groupedSlashCommands } =
      buildSlashCommandLayout(
        filteredSlashCommands,
        skillDormancy,
        slashQuery ?? "",
      );
    const {
      open: slashMenuOpen,
      index: slashActiveIndex,
      select: setSlashActiveIndex,
      close: closeSlashMenu,
    } = useTokenMenu(slashQuery, displayedSlashCommands.length);

    const slashCommandCountLabel =
      filteredSlashCommands.length === 1
        ? t(slashQuery ? "chat.match" : "chat.command")
        : t(slashQuery ? "chat.matches" : "chat.commands", {
            count: filteredSlashCommands.length,
          });
    const hasInputText = Boolean(value.trim());
    const canQueueStreamingMessage =
      hasInputText ||
      attachedImages.length > 0 ||
      attachedFiles.length > 0 ||
      attachedReferences.length > 0 ||
      inlineTokens.length > 0;
    const stackedComposer = stacksComposerLayout(
      compact,
      isMobile,
      isStreaming,
    );
    // Warn when images are attached but the selected model is known not to accept
    // image input (#584), including a resolved default. Unknown models stay silent.
    const showImageUnsupportedWarning =
      attachedImages.length > 0 &&
      !modelSupportsImageInput(model, modelList) &&
      !imageWarningDismissed;
    useEffect(() => {
      if (attachedImages.length === 0) setImageWarningDismissed(false);
    }, [attachedImages.length]);

    // ── ! file autocomplete ──────────────────────────────────────────────────
    // Recomputed from the text before the caret on every change/caret move.
    // Disabled entirely when there is no cwd (new session without a directory).
    const updateAtQuery = useCallback(
      (text: string, cursor: number | null) => {
        if (!cwd) {
          setAtQuery(null);
          return;
        }
        const pos = cursor ?? text.length;
        setAtQuery(extractBangFileQuery(text.slice(0, pos)));
      },
      [cwd],
    );

    const updateHashQuery = useCallback(
      (text: string, cursor: number | null) => {
        const pos = cursor ?? text.length;
        const before = text.slice(0, pos);
        // # triggers session context picker; @ triggers plugin picker; $/¥ triggers skills picker
        setHashQuery(extractHashQuery(before));
        const nextPluginQ = extractAtPluginQuery(before);
        setPluginQuery(nextPluginQ);
        if (nextPluginQ) setPluginMenuActiveIndex(0);
        const nextSkillQ = extractSkillQuery(before);
        setSkillQuery(nextSkillQ);
        if (nextSkillQ) setSkillMenuActiveIndex(0);
      },
      [],
    );

    const skillMenuMatches = React.useMemo(() => {
      if (skillQuery === null) return [];
      const skills = (slashCommands ?? []).filter(
        (c) => c.source === "skill" || c.name.startsWith("skill:"),
      );
      const q = skillQuery.query.trim().toLowerCase();
      if (!q) return skills;
      return skills.filter((c) => {
        const cleanName = c.name.replace(/^skill:/, "").toLowerCase();
        const desc = (c.description ?? "").toLowerCase();
        return (
          cleanName.includes(q) ||
          c.name.toLowerCase().includes(q) ||
          desc.includes(q)
        );
      });
    }, [skillQuery, slashCommands]);

    const applySkillSelection = useCallback(
      (command: SlashCommandPaletteItem) => {
        const cleanLabel = command.name.replace(/^skill:/, "");
        const tokenId = `skill:${command.name}`;
        setInlineTokens((prev) =>
          prev.some((t) => t.id === tokenId)
            ? prev
            : [
                ...prev,
                {
                  id: tokenId,
                  kind: "skill",
                  label: cleanLabel,
                  sendText: `/${command.name}`,
                },
              ],
        );
        if (skillQuery !== null) {
          const ta = textareaRef.current;
          const cur = ta?.value ?? valueRef.current;
          const cursor = ta?.selectionStart ?? cur.length;
          const nextVal = cur.slice(0, skillQuery.start) + cur.slice(cursor);
          valueRef.current = nextVal;
          setValue(nextVal);
          setSkillQuery(null);
          requestAnimationFrame(() => {
            if (ta) {
              ta.focus();
              ta.setSelectionRange(skillQuery.start, skillQuery.start);
              autoGrowTextarea(ta);
            }
          });
        } else {
          setSkillQuery(null);
          requestAnimationFrame(() => {
            textareaRef.current?.focus();
          });
        }
      },
      [skillQuery],
    );

    const pluginMenuMatches = React.useMemo(() => {
      if (pluginQuery === null) return [];
      const q = pluginQuery.query.trim().toLowerCase();
      if (!q) return plusPlugins;
      return plusPlugins.filter((p) =>
        `${p.name} ${p.displayName} ${p.description}`.toLowerCase().includes(q),
      );
    }, [pluginQuery, plusPlugins]);

    const applyPluginSelection = useCallback(
      (plugin: (typeof plusPlugins)[number], stripHashToken: boolean) => {
        addComposerPlugin(plugin);
        onLaunchPlugin?.(plugin.id);
        if (stripHashToken && pluginQuery !== null) {
          const ta = textareaRef.current;
          const cur = ta?.value ?? valueRef.current;
          const cursor = ta?.selectionStart ?? cur.length;
          const nextVal = cur.slice(0, pluginQuery.start) + cur.slice(cursor);
          valueRef.current = nextVal;
          setValue(nextVal);
          setPluginQuery(null);
          requestAnimationFrame(() => {
            if (ta) {
              ta.focus();
              ta.setSelectionRange(pluginQuery.start, pluginQuery.start);
              autoGrowTextarea(ta);
            }
          });
        } else {
          setPluginQuery(null);
          requestAnimationFrame(() => {
            textareaRef.current?.focus();
          });
        }
      },
      [addComposerPlugin, pluginQuery, onLaunchPlugin],
    );

    const atQueryText = atQuery?.query ?? null;
    const atLocalMatches: FileIndexEntry[] = React.useMemo(
      () =>
        atQueryText !== null && fileIndex && fileIndex.cwd === cwd
          ? filterFileEntries(fileIndex.entries, atQueryText)
          : [],
      [atQueryText, fileIndex, cwd],
    );

    // When the client index is truncated (repo larger than the index cap),
    // local filtering cannot see deep files, so queries are also ranked
    // server-side against the full listing. Local matches render immediately
    // and are replaced when the (debounced) server result for the current
    // query arrives; stale responses are ignored via the query/cwd tag.
    const needsServerSearch = Boolean(
      atQueryText && fileIndex?.truncated && fileIndex.cwd === cwd,
    );
    useEffect(() => {
      if (!needsServerSearch || !cwd || !atQueryText) return;
      const fetchCwd = cwd;
      const query = atQueryText;
      const timer = setTimeout(() => {
        fetch(
          `/api/file-index?cwd=${encodeURIComponent(fetchCwd)}&q=${encodeURIComponent(query)}`,
        )
          .then((res) => {
            if (!res.ok) throw new Error(`file search failed: ${res.status}`);
            return res.json() as Promise<{ matches?: FileIndexEntry[] }>;
          })
          .then((data) =>
            setAtServerResult({
              cwd: fetchCwd,
              query,
              matches: data.matches ?? [],
            }),
          )
          .catch(() => {
            // Keep showing local matches; the next keystroke retries.
          });
      }, 150);
      return () => clearTimeout(timer);
    }, [needsServerSearch, atQueryText, cwd]);

    const serverResultInUse =
      needsServerSearch &&
      atServerResult !== null &&
      atServerResult.cwd === cwd &&
      atServerResult.query === atQueryText;
    const atMatches: FileIndexEntry[] = serverResultInUse
      ? atServerResult.matches
      : atLocalMatches;

    // Open/reset the menu whenever the @token appears or changes (as the slash
    // menu does: Escape closes it, the next keystroke re-opens it).
    const atTokenKey =
      atQuery === null
        ? null
        : `${atQuery.start}:${atQuery.quoted ? 1 : 0}:${atQuery.query}`;
    const {
      open: atMenuOpen,
      index: atActiveIndex,
      select: setAtActiveIndex,
      close: closeAtMenu,
    } = useTokenMenu(atTokenKey, atMatches.length);

    // Fetch the file index when the menu opens. The server caches per cwd for
    // ~10s, so re-opening refreshes cheaply; while typing nothing refetches.
    const atTokenActive = atQuery !== null;
    useEffect(() => {
      if (!atTokenActive || !cwd) return;
      const meta = fileIndexMetaRef.current;
      if (meta && meta.cwd === cwd && Date.now() - meta.fetchedAt < 10_000)
        return;
      if (fileIndexFetchingRef.current === cwd) return;
      fileIndexFetchingRef.current = cwd;
      const fetchCwd = cwd;
      setFileIndexLoading(true);
      fetch(`/api/file-index?cwd=${encodeURIComponent(fetchCwd)}`)
        .then((res) => {
          if (!res.ok) throw new Error(`file index failed: ${res.status}`);
          return res.json() as Promise<{
            files?: string[];
            truncated?: boolean;
          }>;
        })
        .then((data) => {
          setFileIndex({
            cwd: fetchCwd,
            entries: buildEntriesFromFiles(data.files ?? []),
            truncated: !!data.truncated,
          });
          fileIndexMetaRef.current = { cwd: fetchCwd, fetchedAt: Date.now() };
        })
        .catch(() => {
          // Leave any previous index in place; next open retries.
          fileIndexMetaRef.current = null;
        })
        .finally(() => {
          fileIndexFetchingRef.current = null;
          setFileIndexLoading(false);
        });
    }, [atTokenActive, cwd]);

    // ── # session autocomplete ──────────────────────────────────────────────
    // The composer's project root (from the catalogue) ranks that project's
    // sessions first, as OpenCode ranks its @ session search.
    const currentProjectRoot = React.useMemo(() => {
      if (!cwd || !hashSessions) return undefined;
      return hashSessions.find((s) => s.cwd === cwd)?.projectRoot ?? undefined;
    }, [cwd, hashSessions]);

    const hashMatches: SessionInfo[] = React.useMemo(
      () =>
        hashQuery !== null && hashSessions
          ? filterSessionEntries(
              hashSessions,
              hashQuery.query,
              HASH_RESULT_LIMIT,
              currentProjectRoot,
            )
          : [],
      [hashQuery, hashSessions, currentProjectRoot],
    );

    // A query of several words that matches nothing is prose after a `#tag`, not
    // a search: the menu closes rather than stay up (taking the arrow keys) for
    // the rest of the line.
    const hashGaveUp =
      hashQuery !== null &&
      hashSessions !== null &&
      hashMatches.length === 0 &&
      /\s/.test(hashQuery.query);
    const hashTokenKey =
      hashQuery === null || hashGaveUp
        ? null
        : `${hashQuery.start}:${hashQuery.query}`;
    const {
      open: hashMenuOpen,
      index: hashActiveIndex,
      select: setHashActiveIndex,
      close: closeHashMenu,
    } = useTokenMenu(hashTokenKey, hashMatches.length);

    // Fetch the session catalogue when the menu opens, once per component
    // instance; the server caches its own scan.
    useEffect(() => {
      if (!hashMenuOpen || hashSessions !== null || hashFetchingRef.current)
        return;
      hashFetchingRef.current = true;
      setHashLoading(true);
      fetch("/api/sessions")
        .then((res) => {
          if (!res.ok) throw new Error(`sessions fetch failed: ${res.status}`);
          return res.json() as Promise<{ sessions?: SessionInfo[] }>;
        })
        .then((data) => setHashSessions(data.sessions ?? []))
        .catch(() => {
          // Leave the menu empty; the next open retries.
        })
        .finally(() => {
          hashFetchingRef.current = false;
          setHashLoading(false);
        });
    }, [hashMenuOpen, hashSessions]);

    const applyHashCompletion = useCallback(
      (session: SessionInfo) => {
        if (!hashQuery) return;
        const ta = textareaRef.current;
        const caret = ta?.selectionStart ?? value.length;
        // The query leaves the draft by state, not by typing it out: the chip takes
        // its place, and a native edit here raced the controlled value (the text
        // came back on the next render).
        const next = `${value.slice(0, hashQuery.start)}${value.slice(caret)}`;
        valueRef.current = next;
        setValue(next);
        if (ta) {
          ta.value = next;
          ta.setSelectionRange(hashQuery.start, hashQuery.start);
        }
        closeHashMenu();
        addSessionReference({
          id: session.id,
          title: session.name || session.firstMessage || session.id,
          cwd: session.cwd,
          modified: session.modified,
        });
      },
      [hashQuery, addSessionReference, value, closeHashMenu],
    );

    useEffect(() => {
      hashItemRefs.current.length = hashMatches.length;
    }, [hashMatches.length]);

    useEffect(() => {
      if (!hashMenuOpen || extensionUiOpen) return;
      hashItemRefs.current[hashActiveIndex]?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
    }, [hashActiveIndex, hashMenuOpen, extensionUiOpen]);

    useLayoutEffect(() => {
      if (!hashMenuOpen || hashQuery === null || extensionUiOpen) {
        setHashMenuMaxHeight(null);
        return;
      }
      const menu = hashMenuRef.current;
      if (!menu) return;
      return subscribeUpwardMenuMaxHeight(menu, (nextHeight) => {
        setHashMenuMaxHeight((current) =>
          current === nextHeight ? current : nextHeight,
        );
      });
    }, [hashMenuOpen, hashQuery, extensionUiOpen]);

    const applyAtCompletion = useCallback(
      (entry: FileIndexEntry) => {
        if (!atQuery) return;
        const ta = textareaRef.current;
        if (!ta) return;
        const cursor = ta.selectionStart ?? ta.value.length;
        const replaceEnd =
          cursor + (atQuery.quoted && ta.value[cursor] === '"' ? 1 : 0);
        if (entry.isDir) {
          // Directories stay in `!dir/` drill-down mode so the user can pick a file inside.
          const insert = buildBangInsertText(entry.path, true, atQuery.quoted);
          const newPos = atQuery.start + insert.cursorOffset;
          replaceTextareaRange(
            ta,
            atQuery.start,
            replaceEnd,
            insert.text,
            insert.cursorOffset,
          );
          setAtQuery(extractBangFileQuery(ta.value.slice(0, newPos)));
          return;
        }
        // Files render as ZCode-style inline mention tokens fused in the composer.
        const fileName = entry.path.split("/").pop() ?? entry.path;
        const tokenId = `file:${entry.path}`;
        const sendText = buildAtMentionText(entry.path, false).trim();
        setInlineTokens((prev) =>
          prev.some((item) => item.id === tokenId)
            ? prev
            : [
                ...prev,
                {
                  id: tokenId,
                  kind: "file",
                  label: fileName,
                  filePath: entry.path,
                  sendText,
                },
              ],
        );
        const cur = ta.value;
        const nextVal = cur.slice(0, atQuery.start) + cur.slice(replaceEnd);
        valueRef.current = nextVal;
        setValue(nextVal);
        setAtQuery(null);
        requestAnimationFrame(() => {
          ta.focus();
          ta.setSelectionRange(atQuery.start, atQuery.start);
          autoGrowTextarea(ta);
        });
      },
      [atQuery],
    );

    useEffect(() => {
      atItemRefs.current.length = atMatches.length;
    }, [atMatches.length]);

    useLayoutEffect(() => {
      if (!argumentCompletionVisible || extensionUiOpen) {
        setArgumentCompletionMaxHeight(null);
        return;
      }
      const menu = argumentCompletionMenuRef.current;
      if (!menu) return;
      return subscribeUpwardMenuMaxHeight(menu, (height) =>
        setArgumentCompletionMaxHeight((current) =>
          current === height ? current : height,
        ),
      );
    }, [argumentCompletionVisible, extensionUiOpen]);

    useEffect(() => {
      if (argumentCompletionVisible)
        argumentCompletionItemRefs.current[
          argumentCompletionIndex
        ]?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }, [argumentCompletionIndex, argumentCompletionVisible]);

    useEffect(() => {
      if (!atMenuOpen) return;
      atItemRefs.current[atActiveIndex]?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
    }, [atActiveIndex, atMenuOpen]);

    useEffect(() => {
      if (historyActiveIndex >= inputHistory.length) {
        setHistoryActiveIndex(Math.max(0, inputHistory.length - 1));
      }
    }, [inputHistory.length, historyActiveIndex]);

    useEffect(() => {
      historyItemRefs.current.length = inputHistory.length;
    }, [inputHistory.length]);

    useEffect(() => {
      if (!historyMenuOpen || extensionUiOpen) return;
      historyItemRefs.current[historyActiveIndex]?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
    }, [historyActiveIndex, historyMenuOpen, extensionUiOpen]);

    const invalidateArgumentCompletion = useCallback(() => {
      argumentCompletionRequestRef.current += 1;
      argumentCompletionAbortRef.current?.abort();
      argumentCompletionAbortRef.current = null;
      argumentCompletionRequestSnapshotRef.current = null;
      argumentCompletionSnapshotRef.current = null;
      setArgumentCompletions([]);
      setArgumentCaretRevision((revision) => revision + 1);
    }, []);

    useEffect(() => {
      const textarea = textareaRef.current;
      setArgumentCompletions([]);
      argumentCompletionSnapshotRef.current = null;
      argumentCompletionAbortRef.current?.abort();
      argumentCompletionAbortRef.current = null;
      argumentCompletionRequestSnapshotRef.current = null;
      if (
        !onGetArgumentCompletions ||
        !draftKey ||
        extensionUiOpen ||
        isComposingRef.current ||
        !textarea
      )
        return;
      const snapshot = argumentCompletionSnapshotKey(
        value,
        textarea.selectionStart,
        textarea.selectionEnd,
        draftKey,
      );
      if (
        argumentCompletionIsSuppressed(
          snapshot,
          argumentCompletionSuppressedRef.current,
        ) ||
        textarea.selectionStart !== textarea.selectionEnd
      )
        return;
      const target = getArgumentCompletionTarget(
        value,
        textarea.selectionStart,
      );
      if (
        !target ||
        !slashCommands?.some(
          (command) =>
            command.name === target.commandName &&
            command.source === "extension",
        )
      )
        return;
      const requestId = ++argumentCompletionRequestRef.current;
      const controller = new AbortController();
      argumentCompletionAbortRef.current = controller;
      argumentCompletionRequestSnapshotRef.current = snapshot;
      const timer = window.setTimeout(() => {
        onGetArgumentCompletions(
          target.commandName,
          target.prefix,
          controller.signal,
        )
          .then((items) => {
            const current = textareaRef.current;
            const currentSnapshot =
              current &&
              argumentCompletionSnapshotKey(
                current.value,
                current.selectionStart,
                current.selectionEnd,
                draftKeyRef.current,
              );
            const isCurrentRequest = ownsArgumentCompletionRequest(
              requestId,
              argumentCompletionRequestRef.current,
              controller,
              argumentCompletionAbortRef.current,
            );
            if (isCurrentRequest) {
              argumentCompletionRequestSnapshotRef.current = null;
              argumentCompletionAbortRef.current = null;
            }
            if (
              !isCurrentRequest ||
              controller.signal.aborted ||
              isComposingRef.current ||
              currentSnapshot !== snapshot
            )
              return;
            argumentCompletionSnapshotRef.current = snapshot;
            setArgumentCompletions(items ?? []);
            setArgumentCompletionIndex(0);
          })
          .catch(() => {
            const isCurrentRequest = ownsArgumentCompletionRequest(
              requestId,
              argumentCompletionRequestRef.current,
              controller,
              argumentCompletionAbortRef.current,
            );
            if (isCurrentRequest) {
              argumentCompletionRequestSnapshotRef.current = null;
              argumentCompletionAbortRef.current = null;
            }
            if (isCurrentRequest && !controller.signal.aborted)
              setArgumentCompletions([]);
          });
      }, 100);
      return () => {
        window.clearTimeout(timer);
        controller.abort();
        if (argumentCompletionAbortRef.current === controller) {
          argumentCompletionAbortRef.current = null;
          argumentCompletionRequestSnapshotRef.current = null;
        }
      };
    }, [
      value,
      draftKey,
      slashCommands,
      onGetArgumentCompletions,
      extensionUiOpen,
      argumentCaretRevision,
    ]);

    const applyArgumentCompletion = useCallback(
      (item: { value: string; label: string; description?: string }) => {
        const textarea = textareaRef.current;
        if (!textarea) return;
        const caret = textarea.selectionStart;
        const snapshot = argumentCompletionSnapshotKey(
          textarea.value,
          caret,
          textarea.selectionEnd,
          draftKeyRef.current,
        );
        if (
          argumentCompletionSnapshotRef.current !== snapshot ||
          caret !== textarea.selectionEnd
        )
          return;
        const target = getArgumentCompletionTarget(textarea.value, caret);
        if (!target) return;
        replaceArgumentCompletion(
          textarea,
          target,
          item.value,
          draftKeyRef.current,
          (snapshot) => {
            argumentCompletionSuppressedRef.current = snapshot;
          },
        );
        setValue(textarea.value);
        setArgumentCompletions([]);
        requestAnimationFrame(() => {
          textarea.focus();
          autoGrowTextarea(textarea);
        });
      },
      [],
    );

    const applyHistoryInput = useCallback((text: string) => {
      setValue(text);
      setHistoryMenuOpen(false);
      setHistoryActiveIndex(0);
      setAtQuery(null);
      setHashQuery(null);
      requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (!ta) return;
        ta.focus();
        ta.setSelectionRange(text.length, text.length);
        autoGrowTextarea(ta);
        scrollTextareaCaretIntoView(ta);
      });
    }, []);

    const applySlashCommand = useCallback(
      (command: SlashCommandPaletteItem, completeOnly = false) => {
        const action = slashSelection(command, completeOnly);
        const text = `/${command.name}`;
        closeSlashMenu();
        const next = action === "arguments" ? `${text} ` : "";
        valueRef.current = next;
        setValue(next);
        setModeError("");
        if (action === "mode") {
          selectMode(command.name === "goal" ? "goal" : "plan");
          return;
        }
        if (action === "arguments") {
          if (goalMode !== "plan") selectMode();
          requestAnimationFrame(() => {
            const ta = textareaRef.current;
            if (ta) ta.setSelectionRange(next.length, next.length);
          });
          return;
        }
        // Invoke the command alone. Never attach chips, references or images to it.
        if (action === "builtin") {
          void onBuiltinCommand?.(text);
        } else if (!isStreaming) {
          onSend(text);
        }
      },
      [
        closeSlashMenu,
        goalMode,
        selectMode,
        onBuiltinCommand,
        isStreaming,
        onSend,
      ],
    );

    const sendToSideChat = useCallback(() => {
      const text = value.trim();
      if (!text || attachedImages.length || attachedFiles.length || !onSideChat)
        return;
      clearInput();
      onSideChat(withSessionReferences(text, attachedReferencesRef.current));
    }, [value, attachedImages, attachedFiles, onSideChat, clearInput]);

    const sendQueued = useCallback(
      async (mode: "steer" | "followup") => {
        if (hasComputer || hasBrowser) {
          setModeError("请等待当前任务结束后发送操作任务");
          return;
        }
        if (uploadingFilesRef.current) return;
        let fileMentions = "";
        if (attachedFiles.length > 0) {
          if (!onUploadFiles) return;
          uploadingFilesRef.current = true;
          setUploadingFiles(true);
          try {
            const mentions = await onUploadFiles(
              attachedFiles.map((item) => item.file),
            );
            if (mentions === null) return;
            fileMentions = mentions.trim();
          } catch {
            return;
          } finally {
            uploadingFilesRef.current = false;
            setUploadingFiles(false);
          }
        }
        queueDraft(mode, {
          value: [
            goalMode === "plan" &&
            !/^\s*[!/]/.test(value) &&
            (value.trim() ||
              inlineTokens.length ||
              attachedImages.length ||
              attachedFiles.length ||
              attachedReferencesRef.current.length)
              ? "【计划】"
              : "",
            ...inlineTokens.map((token) => token.sendText),
            fileMentions,
            value,
          ]
            .filter(Boolean)
            .join(" "),
          attachedImages,
          attachedReferencesRef,
          onAudioUnlock,
          runBuiltinCommand,
          clearInput,
          handleSend,
          onBuiltinCommand,
          onPromptWithStreamingBehavior,
          onSteer,
          onFollowUp,
        });
      },
      [
        hasComputer, hasBrowser,
        value,
        goalMode,
        inlineTokens,
        attachedImages,
        attachedFiles,
        onUploadFiles,
        onBuiltinCommand,
        onPromptWithStreamingBehavior,
        onSteer,
        onFollowUp,
        clearInput,
        onAudioUnlock,
        runBuiltinCommand,
        handleSend,
      ],
    );

    const stopButton = isStreaming && (
      <button
        type="button"
        onClick={onAbort}
        title={t("chat.stopAgent")}
        aria-label={t("chat.stopAgent")}
        className="uwork-stop-btn"
      >
        <svg
          width="10"
          height="10"
          viewBox="0 0 10 10"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="1.5"
            y="1.5"
            width="7"
            height="7"
            rx="1.5"
            fill="currentColor"
          />
        </svg>
      </button>
    );

    const queueButton = canQueueStreamingMessage && (onFollowUp || onSteer) && (
      <button
        type="button"
        className="uwork-send-btn is-ready"
        title={t("chat.followUpHint")}
        aria-label={t("chat.send")}
        onClick={() => void sendQueued(onFollowUp ? "followup" : "steer")}
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m5 12 7-7 7 7M12 19V5" />
        </svg>
      </button>
    );

    const getNextSlashIndex = useCallback(
      (direction: "up" | "down" | "left" | "right") => {
        const lastIndex = displayedSlashCommands.length - 1;
        if (lastIndex < 0) return 0;

        if (direction === "left") return Math.max(0, slashActiveIndex - 1);
        if (direction === "right")
          return Math.min(lastIndex, slashActiveIndex + 1);

        const currentNode = slashItemRefs.current[slashActiveIndex];
        if (!currentNode) {
          return direction === "down"
            ? Math.min(lastIndex, slashActiveIndex + 1)
            : Math.max(0, slashActiveIndex - 1);
        }

        const currentRect = currentNode.getBoundingClientRect();
        const currentX = currentRect.left + currentRect.width / 2;
        const currentY = currentRect.top + currentRect.height / 2;
        let bestIndex = -1;
        let bestScore = Number.POSITIVE_INFINITY;

        for (let index = 0; index <= lastIndex; index += 1) {
          if (index === slashActiveIndex) continue;
          const node = slashItemRefs.current[index];
          if (!node) continue;
          const rect = node.getBoundingClientRect();
          const candidateY = rect.top + rect.height / 2;
          const verticalDelta = candidateY - currentY;
          if (direction === "down" ? verticalDelta <= 4 : verticalDelta >= -4)
            continue;

          const candidateX = rect.left + rect.width / 2;
          const score =
            Math.abs(verticalDelta) * 1000 + Math.abs(candidateX - currentX);
          if (score < bestScore) {
            bestIndex = index;
            bestScore = score;
          }
        }

        if (bestIndex >= 0) return bestIndex;
        return direction === "down"
          ? Math.min(lastIndex, slashActiveIndex + 1)
          : Math.max(0, slashActiveIndex - 1);
      },
      [displayedSlashCommands.length, slashActiveIndex],
    );

    const handleKeyDown = useCallback(
      (e: KeyboardEvent<HTMLTextAreaElement>) => {
        const nativeEvent = e.nativeEvent;
        const textarea = textareaRef.current;
        // The argument completion's snapshot of the draft and caret: whether the results shown
        // are for where the caret is now, and what Esc suppresses.
        const argumentSnapshot = () =>
          textarea &&
          argumentCompletionSnapshotKey(
            textarea.value,
            textarea.selectionStart,
            textarea.selectionEnd,
            draftKeyRef.current,
          );
        const currentArgumentSnapshot = argumentSnapshot();
        const action = composerKeyAction(
          {
            key: e.key,
            shiftKey: e.shiftKey,
            altKey: e.altKey,
            ctrlKey: e.ctrlKey,
            metaKey: e.metaKey,
            isComposing:
              isComposingRef.current ||
              nativeEvent.isComposing ||
              nativeEvent.keyCode === 229,
          },
          {
            now: Date.now(),
            lastCompositionEndAt: lastCompositionEndAtRef.current,
            isMobile,
            enterSendMode,
            isStreaming,
            extensionUiOpen,
            extensionUiWaiting,
            canSteer: Boolean(onSteer),
            canFollowUp: Boolean(onFollowUp),
            canAbort: Boolean(onAbort),
            argumentCompletionOwnsEscape: () => {
              const target =
                textarea &&
                getArgumentCompletionTarget(
                  textarea.value,
                  textarea.selectionStart,
                );
              const commandHasCompleter =
                target &&
                onGetArgumentCompletions &&
                slashCommands?.some(
                  (command) =>
                    command.name === target.commandName &&
                    command.source === "extension",
                );
              const snapshot = currentArgumentSnapshot;
              return argumentCompletionOwnsEscape({
                visibleResults: Boolean(
                  snapshot &&
                  argumentCompletionSnapshotRef.current === snapshot &&
                  argumentCompletions.length > 0,
                ),
                pendingRequest: Boolean(
                  commandHasCompleter &&
                  argumentCompletionRequestSnapshotRef.current === snapshot &&
                  argumentCompletionAbortRef.current,
                ),
                snapshot,
                suppressedSnapshot: argumentCompletionSuppressedRef.current,
              });
            },
            argumentCompletions: {
              open: true,
              index: argumentCompletionIndex,
              items:
                currentArgumentSnapshot &&
                argumentCompletionSnapshotRef.current ===
                  currentArgumentSnapshot
                  ? argumentCompletions
                  : [],
            },
            history: {
              open: historyMenuOpen,
              index: historyActiveIndex,
              items: inputHistory,
            },
            slash: {
              open: slashMenuOpen && slashQuery !== null,
              selected: displayedSlashCommands[slashActiveIndex],
            },
            at: {
              open: atMenuOpen && atQuery !== null,
              index: atActiveIndex,
              items: atMatches,
            },
            hash: {
              open: hashMenuOpen && hashQuery !== null,
              index: hashActiveIndex,
              items: hashMatches,
            },
            value,
          },
        );
        if (action.type === "native") return;
        e.preventDefault();
        switch (action.type) {
          case "prevent":
            return;
          case "dismissArgumentCompletion":
            if (currentArgumentSnapshot)
              argumentCompletionSuppressedRef.current = currentArgumentSnapshot;
            invalidateArgumentCompletion();
            return;
          case "selectArgumentCompletion":
            setArgumentCompletionIndex(action.index);
            return;
          case "applyArgumentCompletion":
            applyArgumentCompletion(argumentCompletions[action.index]);
            return;
          case "selectHistory":
            setHistoryActiveIndex(action.index);
            return;
          case "closeHistory":
            setHistoryMenuOpen(false);
            return;
          case "applyHistory":
            applyHistoryInput(inputHistory[action.index]);
            return;
          case "openHistory":
            closeSlashMenu();
            closeAtMenu();
            closeHashMenu();
            setHistoryActiveIndex(inputHistory.length - 1);
            setHistoryMenuOpen(true);
            return;
          case "moveSlash":
            setSlashActiveIndex(getNextSlashIndex(action.direction));
            return;
          case "closeSlash":
            closeSlashMenu();
            return;
          case "applySlash":
            applySlashCommand(
              displayedSlashCommands[slashActiveIndex],
              e.key === "Tab",
            );
            return;
          case "sendSlash":
            if (
              value.trim() === "/plan" &&
              isGoalExtension(displayedSlashCommands[slashActiveIndex])
            ) {
              closeSlashMenu();
              void handleSend();
            } else {
              applySlashCommand(displayedSlashCommands[slashActiveIndex]);
            }
            return;
          case "selectAt":
            setAtActiveIndex(action.index);
            return;
          case "closeAt":
            closeAtMenu();
            return;
          case "applyAt":
            applyAtCompletion(atMatches[action.index]);
            return;
          case "selectHash":
            setHashActiveIndex(action.index);
            return;
          case "closeHash":
            closeHashMenu();
            return;
          case "applyHash":
            void applyHashCompletion(hashMatches[action.index]);
            return;
          case "abort":
            onAbort?.();
            return;
          case "queue":
            void sendQueued(action.mode);
            return;
          case "send":
            void handleSend();
            return;
        }
      },
      [
        isMobile,
        enterSendMode,
        isStreaming,
        onSteer,
        onFollowUp,
        onAbort,
        extensionUiOpen,
        extensionUiWaiting,
        argumentCompletions,
        argumentCompletionIndex,
        applyArgumentCompletion,
        onGetArgumentCompletions,
        slashCommands,
        invalidateArgumentCompletion,
        slashMenuOpen,
        slashQuery,
        displayedSlashCommands,
        slashActiveIndex,
        applySlashCommand,
        sendQueued,
        handleSend,
        getNextSlashIndex,
        atMenuOpen,
        atQuery,
        atMatches,
        atActiveIndex,
        applyAtCompletion,
        hashMenuOpen,
        hashQuery,
        hashMatches,
        hashActiveIndex,
        applyHashCompletion,
        historyMenuOpen,
        inputHistory,
        historyActiveIndex,
        applyHistoryInput,
        value,
        closeSlashMenu,
        closeAtMenu,
        closeHashMenu,
        setSlashActiveIndex,
        setAtActiveIndex,
        setHashActiveIndex,
      ],
    );

    const handleInput = useCallback(() => {
      pendingPasteRef.current = null;
      const ta = textareaRef.current;
      if (!ta) return;
      autoGrowTextarea(ta);
    }, []);

    const handlePaste = useCallback(
      (e: React.ClipboardEvent<HTMLTextAreaElement>) =>
        pasteIntoComposer(e, {
          compact,
          processImageFiles,
          pendingPasteRef,
          valueRef,
          setValue,
          setHistoryMenuOpen,
          updateAtQuery,
          updateHashQuery,
        }),
      [compact, processImageFiles, updateAtQuery, updateHashQuery],
    );

    const availableGoalModes: GoalMode[] = !onLoadSlashCommands
      ? []
      : (["goal", "plan"] as const).filter((mode) =>
          (slashCommands ?? []).some(
            (c) => isGoalExtension(c) && c.name === mode,
          ),
        );

    useEffect(() => {
      if (
        !onLoadSlashCommands ||
        (slashQuery === null && skillQuery === null && !plusMenuOpen)
      ) {
        slashCommandsRequest.current = null;
        return;
      }
      const request = (slashCommandsRequest.current ??= Promise.resolve(
        onLoadSlashCommands(),
      ));
      let active = true;
      const settle = () => {
        if (active) setCommandsReady(true);
      };
      request.then(settle, settle);
      return () => {
        active = false;
      };
    }, [slashQuery, skillQuery, plusMenuOpen, onLoadSlashCommands]);

    // Lazy-load skill dormancy (disable-model-invocation) each time the slash
    // palette opens, so toggles made in the skills panel are reflected on the
    // next open. Failures degrade silently to the unannotated palette.
    useEffect(() => {
      if (!slashMenuOpen || !cwd) return;
      const requestCwd = cwd;
      let cancelled = false;
      setSkillDormancyState({ cwd: requestCwd, values: {} });
      fetch(`/api/skills?cwd=${encodeURIComponent(requestCwd)}`)
        .then((res) => {
          if (!res.ok) throw new Error(`skills fetch failed: ${res.status}`);
          return res.json() as Promise<Partial<SkillsResponse>>;
        })
        .then((data) => {
          if (cancelled) return;
          const dormancy: Record<string, boolean> = {};
          for (const skill of data.skills ?? [])
            dormancy[skill.name] = skill.disableModelInvocation;
          setSkillDormancyState({ cwd: requestCwd, values: dormancy });
        })
        .catch(() => {
          if (!cancelled)
            setSkillDormancyState({ cwd: requestCwd, values: {} });
        });
      return () => {
        cancelled = true;
      };
    }, [slashMenuOpen, cwd]);

    useEffect(() => {
      slashItemRefs.current.length = displayedSlashCommands.length;
    }, [displayedSlashCommands.length]);

    useEffect(() => {
      if (!slashMenuOpen || extensionUiOpen) return;
      slashItemRefs.current[slashActiveIndex]?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
    }, [slashActiveIndex, slashMenuOpen, extensionUiOpen]);

    // extensionUiOpen too: the menu mounts again once an extension's dialog closes.
    useLayoutEffect(() => {
      if (!slashMenuOpen || slashQuery === null || extensionUiOpen) {
        setSlashMenuMaxHeight(null);
        return;
      }
      const menu = slashMenuRef.current;
      if (!menu) return;
      return subscribeUpwardMenuMaxHeight(menu, (nextHeight) => {
        setSlashMenuMaxHeight((current) =>
          current === nextHeight ? current : nextHeight,
        );
      });
    }, [slashMenuOpen, slashQuery, extensionUiOpen]);

    useLayoutEffect(() => {
      if (!atMenuOpen || atQuery === null || extensionUiOpen) {
        setAtMenuMaxHeight(null);
        return;
      }
      const menu = atMenuRef.current;
      if (!menu) return;
      return subscribeUpwardMenuMaxHeight(menu, (nextHeight) => {
        setAtMenuMaxHeight((current) =>
          current === nextHeight ? current : nextHeight,
        );
      });
    }, [atMenuOpen, atQuery, extensionUiOpen]);

    // Build model options: prefer modelList (has provider info), fallback to modelNames
    const modelOptions: ModelSelectorOption[] = (() => {
      if (modelList && modelList.length > 0) {
        return modelList.map((m) => ({
          provider: m.provider,
          providerName: m.providerName,
          modelId: m.id,
          name: m.name,
          supportsVision: m.input?.includes("image") ?? false,
        }));
      }
      return Object.entries(modelNames ?? {}).map(([modelId, name]) => ({
        provider: model?.provider ?? "unknown",
        modelId,
        name,
      }));
    })();

    const compactSavedTokens = compactResult
      ? Math.max(
          0,
          compactResult.tokensBefore - compactResult.estimatedTokensAfter,
        )
      : 0;
    const compactResultText = compactResult
      ? `${compactResult.reason && compactResult.reason !== "manual" ? `${compactResult.reason[0].toUpperCase()}${compactResult.reason.slice(1)} ` : t("chat.compacted")} ${formatCompactCount(compactResult.tokensBefore)} -> ${formatCompactCount(compactResult.estimatedTokensAfter)} tokens (${t("chat.tokensSaved", { saved: formatCompactCount(compactSavedTokens) })})`
      : null;
    const resolvedThinkingLevel = thinkingLevel ?? null;
    const thinkingDisplayLabel = thinkingLabel(
      resolvedThinkingLevel ?? "off",
      thinkingLevelMap,
    );
    // Close dropdowns on outside click
    useEffect(() => {
      const handler = (e: MouseEvent) => {
        if (
          thinkingDropdownRef.current &&
          !thinkingDropdownRef.current.contains(e.target as Node)
        ) {
          setThinkingDropdownOpen(false);
        }
        if (
          plusMenuRef.current &&
          !plusMenuRef.current.contains(e.target as Node)
        ) {
          setPlusMenuOpen(false);
        }
        if (
          controlsMenuRef.current &&
          !controlsMenuRef.current.contains(e.target as Node)
        ) {
          setControlsMenuOpen(false);
        }
        if (
          historyMenuRef.current &&
          !historyMenuRef.current.contains(e.target as Node) &&
          !textareaRef.current?.contains(e.target as Node)
        ) {
          setHistoryMenuOpen(false);
        }
      };
      // A neighbouring trigger opens on click. Close the old menu in that same event.
      const event = quick ? "click" : "mousedown";
      document.addEventListener(event, handler);
      return () => document.removeEventListener(event, handler);
    }, [quick]);

    useEffect(() => {
      if (!isMobile) setControlsMenuOpen(false);
    }, [isMobile]);

    // Like iWork's composer popover, the + menu spans the composer card and sits
    // above (or below, if the window is short) the whole card, never over the
    // text field, and is capped to the visible workspace area.
    useLayoutEffect(() => {
      if (!showPlusMenu) {
        setPlusMenuPlacement(null);
        return;
      }
      const update = () => {
        const surface = composerCardRef.current;
        const card =
          surface?.querySelector<HTMLElement>(".uwork-composer-card") ??
          surface;
        const menu = plusMenuElRef.current;
        if (!card || !menu) return;
        const rect = card.getBoundingClientRect();
        const bounds = getVisibleVerticalBounds(card);
        const pad = 8;
        // Keep the menu entirely above the composer card. Its bottom edge sits
        // just above the input surface, so opening it never covers the text field.
        const gap = 6;
        const available = Math.max(0, rect.top - gap - (bounds.top + pad));
        const width = Math.min(
          rect.width,
          Math.max(0, window.innerWidth - pad * 2),
        );
        const left = Math.min(
          Math.max(pad, rect.left),
          Math.max(pad, window.innerWidth - pad - width),
        );
        setPlusMenuPlacement({
          style: {
            position: "fixed",
            left,
            width,
            bottom: "auto",
            top: rect.top - gap,
            transform: "translateY(-100%)",
            maxHeight: available,
            visibility: "visible",
          },
          listMaxHeight: available,
        });
      };
      update();
      let frame = 0;
      const schedule = () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(update);
      };
      const viewport = window.visualViewport;
      const resizeObserver =
        typeof ResizeObserver === "undefined" || !composerCardRef.current
          ? null
          : new ResizeObserver(schedule);
      if (resizeObserver && composerCardRef.current)
        resizeObserver.observe(composerCardRef.current);
      window.addEventListener("resize", schedule);
      window.addEventListener("scroll", schedule, true);
      viewport?.addEventListener("resize", schedule);
      viewport?.addEventListener("scroll", schedule);
      return () => {
        cancelAnimationFrame(frame);
        resizeObserver?.disconnect();
        window.removeEventListener("resize", schedule);
        window.removeEventListener("scroll", schedule, true);
        viewport?.removeEventListener("resize", schedule);
        viewport?.removeEventListener("scroll", schedule);
      };
    }, [showPlusMenu]);

    return (
      <fieldset
        disabled={builtinCommandPending}
        aria-busy={builtinCommandPending}
        className={compact ? undefined : "chat-input-shell"}
        style={{
          // Never taller than the chat: a short window shrinks the queue first (#1428).
          ...(compact
            ? { flexShrink: 0 }
            : { display: "flex", flexDirection: "column", minHeight: 0 }),
          minWidth: 0,
          margin: 0,
          border: 0,
          background: "transparent",
          padding: compact ? 0 : "0 0 8px",
          paddingLeft: compact
            ? 0
            : isMobile
              ? 16
              : "var(--conversation-gutter, 48px)",
          paddingRight: compact
            ? 0
            : `calc(${isMobile ? "16px" : "var(--conversation-gutter, 48px)"} + var(--chat-scrollbar, 0px))`,
          opacity: builtinCommandPending ? 0.5 : 1,
          transition:
            "opacity 0.15s, padding-left var(--summary-motion, 0s), padding-right var(--summary-motion, 0s)",
        }}
      >
        {computerPlugin && ensureComputerSession && (
          <ComputerSetup
            key={draftKey}
            onClose={() => {
              setComputerPlugin(undefined);
              setInlineTokens(prev => prev.filter(token => token.id !== "plugin:computer-use"));
            }}
            onReady={(remote) => {
              computerRemote.current = remote;
              setComputerPlugin(undefined);
            }}
          />
        )}
        {materialsOpen && (
          <MaterialsPanel
            onClose={() => setMaterialsOpen(false)}
            onUse={paths => {
              const text = buildAtMentionsText(paths.map(path => ({ path, isDir: false })));
              const ta = textareaRef.current;
              if (ta) {
                const at = ta.selectionEnd;
                replaceTextareaRange(ta, at, at, (at && ta.value[at - 1] !== " " ? " " : "") + text);
                ta.focus();
              } else setValue(v => v + (v ? " " : "") + text);
              setMaterialsOpen(false);
            }}
          />
        )}
        {/* Hidden file input. No `capture`: phones still offer the photo library and camera. */}
        {!compact && (
          <input
            ref={fileInputRef}
            type="file"
            accept={onAttachFiles ? undefined : "image/*"}
            multiple
            style={{ display: "none" }}
            onChange={handleFilePick}
          />
        )}
        <div
          style={{
            ...(compact
              ? undefined
              : {
                  display: "flex",
                  flexDirection: "column",
                  minHeight: 0,
                  width: "100%",
                }),
            maxWidth:
              !compact && centered
                ? 760
                : "var(--chat-content-max-width, 1040px)",
            margin: "0 auto",
          }}
        >
          <MissingCwdBanner cwd={missingCwd} onFork={onForkMissingCwd} />
          <ModelErrorBanner error={modelError} />
          <ModelScopeWarningBanner warnings={modelScopeWarnings} />
          {showImageUnsupportedWarning &&
            (() => {
              const entry = modelList?.find(
                (m) =>
                  m.provider === model?.provider && m.id === model?.modelId,
              );
              return (
                <ModelNoticeBanner
                  tone="warning"
                  title={t("chat.imageNotSupportedTitle")}
                  body={t("chat.imageNotSupportedBody", {
                    model: entry?.name || model?.modelId || "",
                  })}
                  onClose={() => setImageWarningDismissed(true)}
                />
              );
            })()}
          {/* Queued steering / follow-up messages (delivered by pi on upcoming turns) */}
          {(queuedMessages?.steering.length ?? 0) +
            (queuedMessages?.followUp.length ?? 0) >
            0 && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                minHeight: 72, // the header and one whole row
                marginBottom: 8,
                border: "1px solid var(--border)",
                borderRadius: 6,
                background: "var(--bg-panel)",
                padding: "5px 0",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  padding: "2px 8px 4px 10px",
                }}
              >
                <span
                  style={{
                    fontSize: 10,
                    fontFamily: "var(--font-mono)",
                    color: "var(--text-dim)",
                    textTransform: "uppercase",
                    letterSpacing: 0.4,
                  }}
                >
                  {t("chat.queued", {
                    count:
                      (queuedMessages?.steering.length ?? 0) +
                      (queuedMessages?.followUp.length ?? 0),
                  })}
                </span>
                {onRecallQueue && (
                  <button
                    onClick={onRecallQueue}
                    title={t("chat.recallTitle")}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      padding: "4px 12px",
                      fontSize: 12,
                      color: "var(--text)",
                      background: "transparent",
                      border: "1px solid var(--border)",
                      borderRadius: 7,
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.background = "var(--bg-hover)";
                      e.currentTarget.style.borderColor =
                        "color-mix(in srgb, var(--accent) 45%, var(--border))";
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background = "transparent";
                      e.currentTarget.style.borderColor = "var(--border)";
                    }}
                  >
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <polyline points="9 14 4 9 9 4" />
                      <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
                    </svg>
                    {t("chat.recall")}
                  </button>
                )}
              </div>
              {/* Only the rows scroll: a long queue must not push the input and its buttons off screen (#1428). */}
              <div
                style={{
                  maxHeight:
                    "min(180px, calc(var(--app-viewport-height, 100dvh) * 0.25))",
                  overflowY: "auto",
                  overscrollBehavior: "contain",
                }}
              >
                {queuedMessages?.steering.map((text, i) => (
                  <QueuedMessageRow
                    key={`steer-${i}`}
                    kind="steer"
                    text={text}
                  />
                ))}
                {queuedMessages?.followUp.map((text, i) => (
                  <QueuedMessageRow
                    key={`followup-${i}`}
                    kind="follow-up"
                    text={text}
                    onPromote={
                      queuedMessages.queueRevision && onPromoteFollowUp
                        ? () =>
                            onPromoteFollowUp(i, queuedMessages.queueRevision!)
                        : undefined
                    }
                  />
                ))}
              </div>
            </div>
          )}
          {/* Retry banner */}
          {retryInfo && (
            <div
              style={{
                marginBottom: 8,
                padding: "5px 10px",
                background: "rgba(234,179,8,0.08)",
                border: "1px solid rgba(234,179,8,0.25)",
                borderRadius: 6,
                fontSize: 12,
                color: "rgba(180,130,0,0.9)",
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{ flexShrink: 0 }}
              >
                <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                <path d="M3 3v5h5" />
              </svg>
              {t("chat.retrying", {
                attempt: retryInfo.attempt,
                max: retryInfo.maxAttempts,
              })}
              {retryInfo.errorMessage && (
                <span style={{ opacity: 0.7, marginLeft: 4 }}>
                  — {retryInfo.errorMessage}
                </span>
              )}
            </div>
          )}
          {compactResultText && (
            <div
              style={{
                marginBottom: 8,
                padding: "5px 10px",
                background: "rgba(16,185,129,0.08)",
                border: "1px solid rgba(16,185,129,0.24)",
                borderRadius: 6,
                fontSize: 12,
                color: "rgba(5,150,105,0.95)",
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{ flexShrink: 0 }}
              >
                <polyline points="20 6 9 17 4 12" />
              </svg>
              {compactResultText}
            </div>
          )}
          {compactError && (
            <div
              role="alert"
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 6,
                marginBottom: 8,
                padding: onDismissCompactError
                  ? "3px 3px 3px 10px"
                  : "7px 10px",
                background: "rgba(239,68,68,0.07)",
                border: "1px solid rgba(239,68,68,0.3)",
                borderRadius: 6,
                color: "var(--danger)",
                fontFamily: "var(--font-mono)",
                fontSize: 12,
                lineHeight: 1.5,
              }}
            >
              <span
                style={{
                  minWidth: 0,
                  flex: 1,
                  padding: onDismissCompactError ? "4px 0" : 0,
                  whiteSpace: "pre-wrap",
                  overflowWrap: "anywhere",
                }}
              >
                {compactError}
              </span>
              {onDismissCompactError && (
                <DismissButton
                  onClick={onDismissCompactError}
                  title={t("chat.dismissCompactError")}
                />
              )}
            </div>
          )}
          {/* Quoted sessions are rendered inline inside the composer (ZCode style), not above it */}
          {/* Main input */}
          <div style={{ position: "relative", minWidth: 0 }}>
            {historyMenuOpen && !extensionUiOpen && inputHistory.length > 0 && (
              <div
                ref={historyMenuRef}
                style={{
                  position: "absolute",
                  left: 0,
                  right: 0,
                  bottom: "calc(100% + 8px)",
                  zIndex: 120,
                  background: "var(--bg)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  boxShadow: "0 -6px 20px rgba(0,0,0,0.12)",
                  overflow: "hidden",
                  maxHeight: "min(44vh, 360px)",
                }}
              >
                <div
                  title={t("chat.inputHistory")}
                  style={{
                    height: 30,
                    padding: "0 10px",
                    borderBottom: "1px solid var(--border)",
                    display: "flex",
                    alignItems: "center",
                    color: "var(--text-dim)",
                  }}
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M3 12a9 9 0 1 0 3-6.7" />
                    <path d="M3 4v5h5" />
                    <path d="M12 7v5l3 2" />
                  </svg>
                </div>
                <div
                  style={{
                    maxHeight: "calc(min(44vh, 360px) - 31px)",
                    overflowY: "auto",
                    padding: 4,
                  }}
                >
                  {inputHistory.map((item, index) => {
                    const active = index === historyActiveIndex;
                    return (
                      <button
                        key={`${index}:${item}`}
                        ref={(node) => {
                          historyItemRefs.current[index] = node;
                        }}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          applyHistoryInput(item);
                        }}
                        onMouseEnter={() => setHistoryActiveIndex(index)}
                        style={{
                          width: "100%",
                          display: "flex",
                          alignItems: "flex-start",
                          gap: 8,
                          padding: "7px 8px",
                          border: "none",
                          borderRadius: 6,
                          background: active ? "var(--bg-selected)" : "none",
                          color: "var(--text)",
                          cursor: "pointer",
                          textAlign: "left",
                          fontSize: 12.5,
                          lineHeight: 1.45,
                        }}
                      >
                        <span
                          style={{
                            flexShrink: 0,
                            fontFamily: "var(--font-mono)",
                            fontSize: 11,
                            color: "var(--text-dim)",
                            paddingTop: 1,
                          }}
                        >
                          {index + 1}
                        </span>
                        <span
                          style={{
                            minWidth: 0,
                            display: "-webkit-box",
                            WebkitBoxOrient: "vertical",
                            WebkitLineClamp: 2,
                            overflow: "hidden",
                            overflowWrap: "anywhere",
                          }}
                        >
                          {item}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {argumentCompletionVisible && !extensionUiOpen && (
              <div
                ref={argumentCompletionMenuRef}
                role="listbox"
                aria-label={t("chat.slashCommands", {
                  label: slashCommandCountLabel,
                })}
                style={{
                  ...paletteShellStyle(
                    argumentCompletionMaxHeight === null
                      ? "min(48vh, 360px)"
                      : `min(48vh, 360px, ${argumentCompletionMaxHeight}px)`,
                  ),
                  zIndex: 121,
                }}
              >
                <div style={paletteHeaderStyle()}>
                  <span>
                    {t("chat.slashCommands", {
                      label:
                        argumentCompletions.length === 1
                          ? t("chat.match")
                          : t("chat.matches", {
                              count: argumentCompletions.length,
                            }),
                    })}
                  </span>
                  <span style={{ fontFamily: "var(--font-mono)" }}>
                    {t("chat.tabEnter")}
                  </span>
                </div>
                <div
                  style={{
                    flex: "1 1 auto",
                    minHeight: 0,
                    overflowY: "auto",
                    padding: 8,
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                  }}
                >
                  {argumentCompletions.map((item, index) => (
                    <button
                      key={`${item.value}:${index}`}
                      ref={(node) => {
                        argumentCompletionItemRefs.current[index] = node;
                      }}
                      type="button"
                      role="option"
                      aria-selected={index === argumentCompletionIndex}
                      onMouseDown={(event) => {
                        event.preventDefault();
                        applyArgumentCompletion(item);
                      }}
                      onMouseEnter={() => setArgumentCompletionIndex(index)}
                      style={paletteCardStyle(
                        index === argumentCompletionIndex,
                      )}
                    >
                      <span
                        style={{
                          fontSize: 13,
                          overflowWrap: "anywhere",
                          wordBreak: "break-word",
                        }}
                      >
                        {item.label}
                      </span>
                      {item.description && (
                        <span
                          style={{
                            color: "var(--text-dim)",
                            fontSize: 11,
                            lineHeight: 1.35,
                          }}
                        >
                          {item.description}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {slashMenuOpen && slashQuery !== null && !extensionUiOpen && (
              <div
                ref={slashMenuRef}
                className="uwork-trigger-menu motion-open-up"
                role="listbox"
                aria-label="选择命令"
                style={{
                  maxHeight:
                    slashMenuMaxHeight === null
                      ? "min(52vh, 420px)"
                      : `min(52vh, 420px, ${slashMenuMaxHeight}px)`,
                }}
              >
                <div className="uwork-trigger-menu-heading">
                  命令{slashQuery ? ` · /${slashQuery}` : ""}
                </div>
                <div className="uwork-trigger-menu-scroll scrollbar-subtle">
                  {slashCommandsLoading &&
                  filteredSlashCommands.length === 0 ? (
                    <div className="uwork-plus-menu-empty">
                      {t("chat.loadingCommands")}
                    </div>
                  ) : filteredSlashCommands.length === 0 ? (
                    <div className="uwork-plus-menu-empty">
                      {t("chat.noCommands")}
                    </div>
                  ) : (
                    groupedSlashCommands.map((group) => (
                      <React.Fragment key={group.source}>
                        {groupedSlashCommands.length > 1 && (
                          <div className="uwork-trigger-menu-group-heading">
                            {t(SLASH_SOURCE_GROUP_LABEL_KEYS[group.source])}
                          </div>
                        )}
                        {group.items.map(({ command, index }) => {
                          const active = index === slashActiveIndex;
                          const isCompact = command.name === "compact";
                          return (
                            <button
                              key={`${command.source}:${command.name}`}
                              ref={(node) => {
                                slashItemRefs.current[index] = node;
                              }}
                              type="button"
                              role="option"
                              aria-selected={active}
                              className={`uwork-plus-menu-item${active ? " is-active" : ""}`}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => applySlashCommand(command)}
                              onMouseEnter={() => setSlashActiveIndex(index)}
                            >
                              <span
                                className="uwork-trigger-menu-icon is-command"
                                aria-hidden="true"
                              >
                                {isGoalExtension(command) ? (
                                  <GoalIcon
                                    mode={
                                      command.name === "goal" ? "goal" : "plan"
                                    }
                                  />
                                ) : isCompact ? (
                                  <svg
                                    width="16"
                                    height="16"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="1.9"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                  >
                                    <path d="M15 12h-5" />
                                    <path d="M15 8h-5" />
                                    <path d="M19 17V5a2 2 0 0 0-2-2H4" />
                                    <path d="M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3" />
                                  </svg>
                                ) : (
                                  <svg
                                    width="16"
                                    height="16"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="1.9"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                  >
                                    <rect
                                      width="18"
                                      height="18"
                                      x="3"
                                      y="3"
                                      rx="2"
                                    />
                                    <line x1="9" x2="15" y1="15" y2="9" />
                                  </svg>
                                )}
                              </span>
                              <span className="uwork-plus-menu-name">
                                /{command.name}
                              </span>
                              {command.description && (
                                <span className="uwork-plus-menu-desc">
                                  {getSlashDescription(command, t)}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </React.Fragment>
                    ))
                  )}
                </div>
                <div className="uwork-trigger-menu-footer">
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="12" r="10" />
                    <path d="M12 16v-4" />
                    <path d="M12 8h.01" />
                  </svg>
                  <span>输入内容以搜索命令</span>
                </div>
              </div>
            )}
            {atMenuOpen &&
              atQuery !== null &&
              !extensionUiOpen &&
              (() => {
                const indexLoading =
                  fileIndexLoading && (!fileIndex || fileIndex.cwd !== cwd);
                return (
                  <div
                    ref={atMenuRef}
                    className="uwork-trigger-menu motion-open-up"
                    role="listbox"
                    aria-label="选择文件"
                    style={{
                      maxHeight:
                        atMenuMaxHeight === null
                          ? "min(48vh, 400px)"
                          : `min(48vh, 400px, ${atMenuMaxHeight}px)`,
                    }}
                  >
                    <div className="uwork-trigger-menu-heading">
                      文件{atQuery.query ? ` · ${atQuery.query}` : ""}
                    </div>
                    <div className="uwork-trigger-menu-scroll scrollbar-subtle">
                      {indexLoading ? (
                        <div className="uwork-plus-menu-empty">
                          {t("chat.loadingFiles")}
                        </div>
                      ) : atMatches.length === 0 ? (
                        <div className="uwork-plus-menu-empty">
                          {needsServerSearch && !serverResultInUse
                            ? t("chat.searching")
                            : t("chat.noMatchingFiles")}
                        </div>
                      ) : (
                        atMatches.map((entry, index) => {
                          const active = index === atActiveIndex;
                          const name =
                            entry.path.split("/").pop() ?? entry.path;
                          const dirPrefix = entry.path.slice(
                            0,
                            entry.path.length - name.length,
                          );
                          return (
                            <button
                              key={`${entry.isDir ? "d" : "f"}:${entry.path}`}
                              ref={(node) => {
                                atItemRefs.current[index] = node;
                              }}
                              type="button"
                              role="option"
                              aria-selected={active}
                              className={`uwork-plus-menu-item${active ? " is-active" : ""}`}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                applyAtCompletion(entry);
                              }}
                              onMouseEnter={() => setAtActiveIndex(index)}
                            >
                              <span
                                className="uwork-trigger-menu-icon"
                                aria-hidden="true"
                              >
                                {entry.isDir ? (
                                  <FolderIcon size={16} />
                                ) : (
                                  getFileIcon(name, 16)
                                )}
                              </span>
                              <span className="uwork-plus-menu-name">
                                {name}
                                {entry.isDir ? "/" : ""}
                              </span>
                              {dirPrefix && (
                                <span
                                  className="uwork-plus-menu-desc"
                                  style={{ fontFamily: "var(--font-mono)" }}
                                >
                                  {dirPrefix.replace(/\/$/, "")}
                                </span>
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                    <div className="uwork-trigger-menu-footer">
                      <svg
                        width="15"
                        height="15"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <circle cx="12" cy="12" r="10" />
                        <path d="M12 16v-4" />
                        <path d="M12 8h.01" />
                      </svg>
                      <span>输入内容以搜索工作区文件</span>
                    </div>
                  </div>
                );
              })()}
            {pluginQuery !== null && !extensionUiOpen && (
              <div
                className="uwork-trigger-menu motion-open-up"
                role="listbox"
                aria-label="选择插件"
                style={{ maxHeight: "min(48vh, 400px)" }}
              >
                <div className="uwork-trigger-menu-heading">
                  插件{pluginQuery.query ? ` · ${pluginQuery.query}` : ""}
                </div>
                <div className="uwork-trigger-menu-scroll scrollbar-subtle">
                  {plusPluginsLoading && plusPlugins.length === 0 ? (
                    <div className="uwork-plus-menu-empty">
                      正在加载已启用插件…
                    </div>
                  ) : pluginMenuMatches.length === 0 ? (
                    <div className="uwork-plus-menu-empty">
                      未找到匹配的已启用插件
                    </div>
                  ) : (
                    pluginMenuMatches.map((plugin, idx) => (
                      <button
                        key={plugin.id}
                        type="button"
                        role="option"
                        aria-selected={idx === pluginMenuActiveIndex}
                        className={`uwork-plus-menu-item uwork-plus-plugin-item${idx === pluginMenuActiveIndex ? " is-active" : ""}`}
                        onMouseEnter={() => setPluginMenuActiveIndex(idx)}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          applyPluginSelection(plugin, true);
                        }}
                      >
                        <span
                          className="uwork-plus-plugin-icon"
                          aria-hidden="true"
                        >
                          {plugin.icon ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={plugin.icon}
                              alt=""
                              width={18}
                              height={18}
                              referrerPolicy="no-referrer"
                              style={{
                                borderRadius: 4,
                                objectFit: "cover",
                                display: "block",
                              }}
                            />
                          ) : (
                            <svg
                              width="16"
                              height="16"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.8"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              <path d="M12 22v-5" />
                              <path d="M9 8V2" />
                              <path d="M15 8V2" />
                              <path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />
                            </svg>
                          )}
                        </span>
                        <span className="uwork-plus-menu-name">
                          {plugin.displayName}
                        </span>
                        {plugin.description && (
                          <span className="uwork-plus-menu-desc">
                            {plugin.description}
                          </span>
                        )}
                      </button>
                    ))
                  )}
                </div>
                <div className="uwork-trigger-menu-footer">
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="12" r="10" />
                    <path d="M12 16v-4" />
                    <path d="M12 8h.01" />
                  </svg>
                  <span>输入内容以搜索已启用插件</span>
                </div>
              </div>
            )}
            {skillQuery !== null && !extensionUiOpen && (
              <div
                className="uwork-trigger-menu motion-open-up"
                role="listbox"
                aria-label="选择技能"
                style={{ maxHeight: "min(48vh, 400px)" }}
              >
                <div className="uwork-trigger-menu-heading">
                  技能{skillQuery.query ? ` · ${skillQuery.query}` : ""}
                </div>
                <div className="uwork-trigger-menu-scroll scrollbar-subtle">
                  {slashCommandsLoading && skillMenuMatches.length === 0 ? (
                    <div className="uwork-plus-menu-empty">正在加载技能…</div>
                  ) : skillMenuMatches.length === 0 ? (
                    <div className="uwork-plus-menu-empty">
                      未找到匹配的技能
                    </div>
                  ) : (
                    skillMenuMatches.map((skill, idx) => {
                      const cleanName = skill.name.replace(/^skill:/, "");
                      const active = idx === skillMenuActiveIndex;
                      return (
                        <button
                          key={`${skill.source}:${skill.name}`}
                          type="button"
                          role="option"
                          aria-selected={active}
                          className={`uwork-plus-menu-item${active ? " is-active" : ""}`}
                          onMouseEnter={() => setSkillMenuActiveIndex(idx)}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            applySkillSelection(skill);
                          }}
                        >
                          <span
                            className="uwork-trigger-menu-icon is-skill"
                            aria-hidden="true"
                          >
                            <svg
                              width="16"
                              height="16"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.9"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              <path d="m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72" />
                              <path d="m14 7 3 3" />
                              <path d="M5 6v4" />
                              <path d="M19 14v4" />
                              <path d="M10 2v2" />
                              <path d="M7 8H3" />
                              <path d="M21 16h-4" />
                              <path d="M11 3H9" />
                            </svg>
                          </span>
                          <span className="uwork-plus-menu-name">
                            {cleanName}
                          </span>
                          {skill.description && (
                            <span className="uwork-plus-menu-desc">
                              {getSlashDescription(skill, t)}
                            </span>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
                <div className="uwork-trigger-menu-footer">
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="12" r="10" />
                    <path d="M12 16v-4" />
                    <path d="M12 8h.01" />
                  </svg>
                  <span>输入内容以搜索技能</span>
                </div>
              </div>
            )}
            {hashMenuOpen &&
              hashQuery !== null &&
              !extensionUiOpen &&
              (() => {
                const loading = hashLoading && hashSessions === null;
                return (
                  <div
                    ref={hashMenuRef}
                    className="uwork-trigger-menu motion-open-up"
                    role="listbox"
                    aria-label="引用近期会话"
                    style={{
                      maxHeight:
                        hashMenuMaxHeight === null
                          ? "min(48vh, 400px)"
                          : `min(48vh, 400px, ${hashMenuMaxHeight}px)`,
                    }}
                  >
                    <div className="uwork-trigger-menu-heading">
                      任务{hashQuery.query ? ` · ${hashQuery.query}` : ""}
                    </div>
                    <div className="uwork-trigger-menu-scroll scrollbar-subtle">
                      {loading ? (
                        <div className="uwork-plus-menu-empty">
                          {t("chat.loadingSessions")}
                        </div>
                      ) : hashMatches.length === 0 ? (
                        <div className="uwork-plus-menu-empty">
                          {t("chat.noMatchingSessions")}
                        </div>
                      ) : (
                        hashMatches.map((session, index) => {
                          const active = index === hashActiveIndex;
                          const title =
                            session.name || session.firstMessage || session.id;
                          const cwdBase =
                            session.cwd.split(/[\\/]/).pop() || session.cwd;
                          return (
                            <button
                              key={session.id}
                              ref={(node) => {
                                hashItemRefs.current[index] = node;
                              }}
                              type="button"
                              role="option"
                              aria-selected={active}
                              className={`uwork-plus-menu-item${active ? " is-active" : ""}`}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                void applyHashCompletion(session);
                              }}
                              onMouseEnter={() => setHashActiveIndex(index)}
                            >
                              <span
                                className="uwork-trigger-menu-icon"
                                aria-hidden="true"
                              >
                                <svg
                                  width="16"
                                  height="16"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="1.8"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                >
                                  <path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z" />
                                  <path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1" />
                                </svg>
                              </span>
                              <span className="uwork-plus-menu-name">
                                {title}
                              </span>
                              <span className="uwork-plus-menu-desc">
                                {cwdBase} ·{" "}
                                {formatShortRelativeTime(
                                  session.modified,
                                  locale,
                                )}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                    <div className="uwork-trigger-menu-footer">
                      <svg
                        width="15"
                        height="15"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <circle cx="12" cy="12" r="10" />
                        <path d="M12 16v-4" />
                        <path d="M12 8h.01" />
                      </svg>
                      <span>输入内容以搜索近期会话</span>
                    </div>
                  </div>
                );
              })()}
            <div
              ref={composerCardRef}
              className={
                !compact && contextHeader ? "uwork-composer-surface" : undefined
              }
            >
              {!compact && contextHeader && (
                <div className="uwork-composer-context-header">
                  {contextHeader}
                </div>
              )}
              <div
                className={
                  compact
                    ? stackedComposer
                      ? undefined
                      : "chat-composer-row"
                    : "uwork-composer-card"
                }
                style={
                  {
                    minWidth: 0,
                    display: "flex",
                    flexDirection: !compact
                      ? "column"
                      : stackedComposer
                        ? "column"
                        : "row",
                    gap: !compact ? 8 : 8,
                    alignItems: !compact
                      ? "stretch"
                      : stackedComposer
                        ? "stretch"
                        : "center",
                    background: "var(--input-bg, var(--bg))",
                    borderRadius: compact ? 0 : 16,
                    padding: compact
                      ? 0
                      : isMobile
                        ? "10px 10px 8px"
                        : "12px 12px 8px",
                    transition: "border-color 0.15s",
                  } as React.CSSProperties
                }
              >
                {!compact && editingMessageLabel && (
                  <div className="uwork-composer-edit-banner" role="status">
                    <span className="uwork-composer-edit-banner-left">
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
                        <path d="m15 5 4 4" />
                      </svg>
                      <span>{editingMessageLabel}</span>
                    </span>
                    {onCancelEdit && (
                      <button
                        type="button"
                        className="uwork-composer-edit-banner-cancel"
                        onClick={onCancelEdit}
                      >
                        取消
                      </button>
                    )}
                  </div>
                )}
                {(attachedImages.length > 0 || attachedFiles.length > 0) && (
                  <div
                    className={`composer-attachments${uploadingFiles ? " is-uploading" : ""}`}
                    role="list"
                    aria-label="附件"
                    aria-busy={uploadingFiles || undefined}
                  >
                    {attachedImages.map((img, i) => (
                      <div
                        key={img.previewUrl}
                        className="composer-attachment composer-attachment-image"
                        role="listitem"
                      >
                        <ImagePreview
                          className="composer-attachment-image-button"
                          src={img.previewUrl}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={img.previewUrl} alt="" />
                        </ImagePreview>
                        <button
                          type="button"
                          className="composer-attachment-remove"
                          onClick={() => removeImage(i)}
                          disabled={uploadingFiles}
                          aria-label={t("i18n.remove")}
                        >
                          <svg
                            width="10"
                            height="10"
                            viewBox="0 0 10 10"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.8"
                            strokeLinecap="round"
                          >
                            <line x1="2" y1="2" x2="8" y2="8" />
                            <line x1="8" y1="2" x2="2" y2="8" />
                          </svg>
                        </button>
                      </div>
                    ))}
                    {attachedFiles.map(({ id, file }) => (
                      <div
                        key={id}
                        className="composer-attachment composer-attachment-file"
                        role="listitem"
                      >
                        <span aria-hidden="true">
                          {getFileIcon(file.name, 48, true)}
                        </span>
                        <span className="composer-attachment-name" dir="auto">
                          {file.name}
                        </span>
                        <button
                          type="button"
                          className="composer-attachment-remove"
                          onClick={() => removeFile(id)}
                          disabled={uploadingFiles}
                          aria-label={`${t("i18n.remove")} ${file.name}`}
                        >
                          <svg
                            width="10"
                            height="10"
                            viewBox="0 0 10 10"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.8"
                            strokeLinecap="round"
                          >
                            <line x1="2" y1="2" x2="8" y2="8" />
                            <line x1="8" y1="2" x2="2" y2="8" />
                          </svg>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <div
                  className="uwork-composer-inline-wrap"
                  onMouseDown={handleInlineWrapMouseDown}
                >
                  {totalInlineTokenCount > 0 && (
                    <div
                      ref={pluginChipsRef}
                      className="uwork-composer-plugin-chips"
                      role="list"
                      aria-label="已选上下文与能力"
                    >
                      {attachedReferences.map((reference) => {
                        const title = referenceTitle(reference);
                        return (
                          <span
                            key={`session:${reference.id}`}
                            role="listitem"
                            title={referenceTooltip(reference)}
                            className={`uwork-composer-plugin-chip is-session${tokensSelected ? " is-selected" : ""}`}
                          >
                            <span
                              className="uwork-composer-plugin-chip-icon"
                              aria-hidden="true"
                            >
                              {/* ZCode MessagesSquare icon for session mentions */}
                              <svg
                                width="15"
                                height="15"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.9"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              >
                                <path d="M14 9a2 2 0 0 1-2 2H6l-4 4V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z" />
                                <path d="M18 9h2a2 2 0 0 1 2 2v10l-4-4h-6a2 2 0 0 1-2-2v-1" />
                              </svg>
                            </span>
                            <span className="uwork-composer-plugin-chip-name">
                              {title}
                            </span>
                            <button
                              type="button"
                              className="uwork-composer-plugin-chip-remove"
                              title={t("chat.removeReference")}
                              aria-label={t("chat.removeReference")}
                              onClick={() => {
                                removeSessionReference(reference.id);
                                setTokensSelected(false);
                                textareaRef.current?.focus();
                              }}
                            >
                              ×
                            </button>
                          </span>
                        );
                      })}
                      {goalMode && (
                        <GoalMarker
                          mode={goalMode}
                          selected={tokensSelected}
                          onRemove={() => {
                            setTokensSelected(false);
                            selectMode();
                          }}
                        />
                      )}
                      {inlineTokens.map((tok) => (
                        <span
                          key={tok.id}
                          role="listitem"
                          data-token-id={tok.id}
                          title={
                            tok.kind === "plugin" || tok.kind === "file"
                              ? undefined
                              : tok.label
                          }
                          className={`uwork-composer-plugin-chip is-${tok.kind}${tok.kind === "plugin" && !tokensSelected ? ` ${mentionStyles.pluginChip}` : ""}${tokensSelected || dragSelectedTokenIds.has(tok.id) ? " is-selected" : ""}${dragSelectedTokenIds.has(tok.id) ? " is-text-selected" : ""}`}
                        >
                          <span
                            className="uwork-composer-plugin-chip-icon"
                            aria-hidden="true"
                          >
                            {tok.kind === "file" ? (
                              getFileIcon(tok.label, 15)
                            ) : tok.kind === "plugin" && tok.icon ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={tok.icon}
                                alt=""
                                width={16}
                                height={16}
                                referrerPolicy="no-referrer"
                                style={{
                                  borderRadius: 4,
                                  objectFit: "cover",
                                  display: "block",
                                }}
                              />
                            ) : tok.kind === "skill" ? (
                              /* ZCode WandSparkles icon for skill mentions */
                              <svg
                                width="15"
                                height="15"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.9"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              >
                                <path d="m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.21 1.21 0 0 0 1.72 0L21.64 5.36a1.21 1.21 0 0 0 0-1.72" />
                                <path d="m14 7 3 3" />
                                <path d="M5 6v4" />
                                <path d="M19 14v4" />
                                <path d="M10 2v2" />
                                <path d="M7 8H3" />
                                <path d="M21 16h-4" />
                                <path d="M11 3H9" />
                              </svg>
                            ) : tok.kind === "command" ? (
                              tok.label.toLowerCase() === "compact" ? (
                                /* ZCode ScrollText icon for /compact */
                                <svg
                                  width="15"
                                  height="15"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="1.9"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                >
                                  <path d="M15 12h-5" />
                                  <path d="M15 8h-5" />
                                  <path d="M19 17V5a2 2 0 0 0-2-2H4" />
                                  <path d="M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3" />
                                </svg>
                              ) : (
                                /* ZCode SquareSlash icon for command mentions */
                                <svg
                                  width="15"
                                  height="15"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="1.9"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                >
                                  <path d="M21 5v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z" />
                                  <path d="m9 15 6-6" />
                                </svg>
                              )
                            ) : (
                              <svg
                                width="14"
                                height="14"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.8"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              >
                                <path d="M12 22v-5" />
                                <path d="M9 8V2" />
                                <path d="M15 8V2" />
                                <path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />
                              </svg>
                            )}
                          </span>
                          <span className="uwork-composer-plugin-chip-name">
                            {tok.label}
                          </span>
                          {tok.kind !== "plugin" && (
                            <button
                              type="button"
                              className="uwork-composer-plugin-chip-remove"
                              title={`移除 ${tok.label}`}
                              aria-label={`移除 ${tok.label}`}
                              onClick={() => {
                                setInlineTokens((prev) =>
                                  prev.filter((item) => item.id !== tok.id),
                                );
                                setTokensSelected(false);
                                textareaRef.current?.focus();
                              }}
                            >
                              ×
                            </button>
                          )}
                        </span>
                      ))}
                    </div>
                  )}
                  <textarea
                    ref={textareaRef}
                    className="chat-input-textarea"
                    dir="auto"
                    aria-label={compact ? t("chat.askInSideChat") : undefined}
                    value={value}
                    onChange={(e) => {
                      if (tokensSelected) {
                        setInlineTokens([]);
                        setGoalMode(undefined);
                        attachedReferencesRef.current = [];
                        setAttachedReferences([]);
                        setTokensSelected(false);
                      }
                      if (modeError) setModeError("");
                      valueRef.current = e.target.value;
                      argumentCompletionSuppressedRef.current = null;
                      invalidateArgumentCompletion();
                      setValue(e.target.value);
                      setHistoryMenuOpen(false);
                      updateAtQuery(e.target.value, e.target.selectionStart);
                      updateHashQuery(e.target.value, e.target.selectionStart);
                    }}
                    onSelect={(e) => {
                      const el = e.currentTarget;
                      if (
                        tokensSelected &&
                        el.value.length > 0 &&
                        !(
                          el.selectionStart === 0 &&
                          el.selectionEnd === el.value.length
                        )
                      ) {
                        setTokensSelected(false);
                      }
                      invalidateArgumentCompletion();
                      updateAtQuery(el.value, el.selectionStart);
                      updateHashQuery(el.value, el.selectionStart);
                    }}
                    onBlur={() => {
                      if (tokensSelected) setTokensSelected(false);
                      if (dragSelectedTokenIds.size > 0)
                        setDragSelectedTokenIds(new Set());
                    }}
                    onKeyDown={(e) => {
                      // Cmd+A / Ctrl+A selects all inline mention tokens together with textarea text
                      if (
                        (e.metaKey || e.ctrlKey) &&
                        !e.altKey &&
                        e.key.toLowerCase() === "a" &&
                        totalInlineTokenCount > 0
                      ) {
                        setTokensSelected(true);
                        if (!e.currentTarget.value) {
                          e.preventDefault();
                        }
                        return;
                      }
                      if (
                        e.key === "ArrowLeft" &&
                        e.shiftKey &&
                        !tokensSelected &&
                        totalInlineTokenCount > 0 &&
                        e.currentTarget.selectionStart === 0 &&
                        e.currentTarget.selectionEnd === 0
                      ) {
                        e.preventDefault();
                        setTokensSelected(true);
                        return;
                      }
                      if (tokensSelected && totalInlineTokenCount > 0) {
                        const mod = e.metaKey || e.ctrlKey;
                        const keyLower = e.key.toLowerCase();
                        if (e.key === "Backspace" || e.key === "Delete") {
                          e.preventDefault();
                          setInlineTokens([]);
                          setGoalMode(undefined);
                          attachedReferencesRef.current = [];
                          setAttachedReferences([]);
                          valueRef.current = "";
                          setValue("");
                          setTokensSelected(false);
                          requestAnimationFrame(() => {
                            if (textareaRef.current)
                              autoGrowTextarea(textareaRef.current);
                          });
                          return;
                        }
                        if (
                          mod &&
                          !e.altKey &&
                          (keyLower === "c" || keyLower === "x")
                        ) {
                          const parts = [
                            ...attachedReferences.map((r) => referenceTitle(r)),
                            ...(goalMode ? [`/${goalMode}`] : []),
                            ...inlineTokens.map((tok) => tok.sendText),
                            ...(value ? [value] : []),
                          ];
                          const copied = parts.join(" ").trim();
                          if (copied && navigator.clipboard?.writeText) {
                            void navigator.clipboard
                              .writeText(copied)
                              .catch(() => {});
                          }
                          if (keyLower === "x") {
                            e.preventDefault();
                            setInlineTokens([]);
                            setGoalMode(undefined);
                            attachedReferencesRef.current = [];
                            setAttachedReferences([]);
                            valueRef.current = "";
                            setValue("");
                            setTokensSelected(false);
                            requestAnimationFrame(() => {
                              if (textareaRef.current)
                                autoGrowTextarea(textareaRef.current);
                            });
                          }
                          return;
                        }
                        if (
                          e.key === "Escape" ||
                          e.key === "ArrowLeft" ||
                          e.key === "ArrowRight" ||
                          e.key === "ArrowUp" ||
                          e.key === "ArrowDown"
                        ) {
                          setTokensSelected(false);
                        } else if (!mod && !e.altKey && e.key.length === 1) {
                          // Typing directly replaces the selected tokens + text
                          setInlineTokens([]);
                          setGoalMode(undefined);
                          attachedReferencesRef.current = [];
                          setAttachedReferences([]);
                          setTokensSelected(false);
                        }
                      }
                      if (skillQuery !== null && !extensionUiOpen) {
                        if (e.key === "Escape") {
                          e.preventDefault();
                          setSkillQuery(null);
                          return;
                        }
                        if (skillMenuMatches.length > 0) {
                          if (e.key === "ArrowDown") {
                            e.preventDefault();
                            setSkillMenuActiveIndex(
                              (i) => (i + 1) % skillMenuMatches.length,
                            );
                            return;
                          }
                          if (e.key === "ArrowUp") {
                            e.preventDefault();
                            setSkillMenuActiveIndex(
                              (i) =>
                                (i - 1 + skillMenuMatches.length) %
                                skillMenuMatches.length,
                            );
                            return;
                          }
                          if (e.key === "Enter" || e.key === "Tab") {
                            e.preventDefault();
                            const picked =
                              skillMenuMatches[skillMenuActiveIndex] ??
                              skillMenuMatches[0];
                            if (picked) applySkillSelection(picked);
                            return;
                          }
                        }
                      }
                      if (pluginQuery !== null && !extensionUiOpen) {
                        if (e.key === "Escape") {
                          e.preventDefault();
                          setPluginQuery(null);
                          return;
                        }
                        if (pluginMenuMatches.length > 0) {
                          if (e.key === "ArrowDown") {
                            e.preventDefault();
                            setPluginMenuActiveIndex(
                              (i) => (i + 1) % pluginMenuMatches.length,
                            );
                            return;
                          }
                          if (e.key === "ArrowUp") {
                            e.preventDefault();
                            setPluginMenuActiveIndex(
                              (i) =>
                                (i - 1 + pluginMenuMatches.length) %
                                pluginMenuMatches.length,
                            );
                            return;
                          }
                          if (e.key === "Enter" || e.key === "Tab") {
                            e.preventDefault();
                            const picked =
                              pluginMenuMatches[pluginMenuActiveIndex] ??
                              pluginMenuMatches[0];
                            if (picked) applyPluginSelection(picked, true);
                            return;
                          }
                        }
                      }
                      if (
                        e.key === "Backspace" &&
                        totalInlineTokenCount > 0 &&
                        e.currentTarget.selectionStart === 0 &&
                        e.currentTarget.selectionEnd === 0
                      ) {
                        e.preventDefault();
                        if (inlineTokens.length > 0) {
                          setInlineTokens((prev) => prev.slice(0, -1));
                        } else if (goalMode) {
                          selectMode();
                        } else if (attachedReferences.length > 0) {
                          const lastRef =
                            attachedReferences[attachedReferences.length - 1];
                          if (lastRef) removeSessionReference(lastRef.id);
                        }
                        return;
                      }
                      handleKeyDown(e);
                    }}
                    onCompositionStart={() => {
                      if (tokensSelected) {
                        setInlineTokens([]);
                        setGoalMode(undefined);
                        attachedReferencesRef.current = [];
                        setAttachedReferences([]);
                        setTokensSelected(false);
                      }
                      isComposingRef.current = true;
                      invalidateArgumentCompletion();
                    }}
                    onCompositionEnd={(e) => {
                      isComposingRef.current = false;
                      argumentCompletionSuppressedRef.current = null;
                      lastCompositionEndAtRef.current = Date.now();
                      const el = e.currentTarget;
                      setValue(el.value);
                      invalidateArgumentCompletion();
                      updateAtQuery(el.value, el.selectionStart);
                      updateHashQuery(el.value, el.selectionStart);
                    }}
                    onInput={handleInput}
                    onPaste={(e) => {
                      if (tokensSelected) {
                        setInlineTokens([]);
                        setGoalMode(undefined);
                        attachedReferencesRef.current = [];
                        setAttachedReferences([]);
                        setTokensSelected(false);
                      }
                      handlePaste(e);
                    }}
                    placeholder={
                      totalInlineTokenCount > 0
                        ? ""
                        : isCompacting
                          ? t("chat.compactingPlaceholder")
                          : isStreaming && (onSteer || onFollowUp)
                            ? t("chat.steerPlaceholder")
                            : isStreaming
                              ? t("chat.agentPlaceholder")
                              : goalMode
                                ? goalModes[goalMode].placeholder
                                : quick
                                  ? "向 PiStudio 提问"
                                  : t("chat.messagePlaceholder")
                    }
                    rows={1}
                    style={{
                      flex: stackedComposer ? "none" : 1,
                      minWidth: 0,
                      width: "100%",
                      display: "block",
                      background: "none",
                      border: "none",
                      outline: "none",
                      resize: "none",
                      color: "var(--text)",
                      fontSize: "var(--chat-content-font-size, 14px)",
                      lineHeight: 1.6,
                      fontFamily: "inherit",
                      paddingTop:
                        pluginChipsIndent.topOffset > 0
                          ? pluginChipsIndent.topOffset
                          : undefined,
                      textIndent:
                        pluginChipsIndent.indent > 0
                          ? pluginChipsIndent.indent
                          : undefined,
                      minHeight: compact ? 96 : centered ? 52 : 28,
                      maxHeight: COMPOSER_MAX_HEIGHT,
                      overflow: "auto",
                    }}
                  />
                </div>

                {compact &&
                  (isStreaming && !bashMode ? (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "stretch",
                        gap: 6,
                        flexShrink: 0,
                        alignSelf: "flex-end",
                      }}
                    >
                      {onSideChat && (
                        <button
                          type="button"
                          onClick={sendToSideChat}
                          disabled={
                            !value.trim() ||
                            attachedImages.length > 0 ||
                            attachedFiles.length > 0 ||
                            uploadingFiles
                          }
                          title={t("chat.sideChatHint")}
                          aria-label={t("chat.sideChat")}
                          className={`bg-transparent ${value.trim() && !attachedImages.length && !attachedFiles.length && !uploadingFiles ? "cursor-pointer text-text-muted hover:bg-bg-hover hover:text-text" : "cursor-not-allowed text-text-dim"}`}
                          style={{
                            width: 38,
                            display: "grid",
                            placeItems: "center",
                            padding: 0,
                            border: "1px solid var(--border)",
                            borderRadius: 8,
                          }}
                        >
                          <svg
                            width="17"
                            height="17"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.8"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d="M21 12a8 8 0 0 1-8 8H5.5a2 2 0 0 1-1.4-3.4A8 8 0 1 1 21 12z" />
                            <path d="M13 8.5v7M9.5 12h7" />
                          </svg>
                        </button>
                      )}
                      {stopButton}
                      {queueButton}
                    </div>
                  ) : (
                    <button
                      onClick={handleSend}
                      disabled={
                        uploadingFiles ||
                        (!value.trim() &&
                          !attachedImages.length &&
                          !attachedFiles.length &&
                          inlineTokens.length === 0)
                      }
                      title={t("chat.send")}
                      aria-label={t("chat.send")}
                      style={{
                        flexShrink: 0,
                        alignSelf: "flex-end",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 6,
                        ...(isMobile
                          ? { width: 36, height: 36, padding: 0 }
                          : { padding: "7px 14px" }),
                        background:
                          value.trim() || attachedImages.length
                            ? "var(--accent)"
                            : "var(--bg-panel)",
                        border: "none",
                        borderRadius: 8,
                        color:
                          value.trim() || attachedImages.length
                            ? "var(--accent-contrast)"
                            : "var(--text-dim)",
                        cursor:
                          value.trim() || attachedImages.length
                            ? "pointer"
                            : "not-allowed",
                        fontSize: 13,
                        fontWeight: 600,
                        letterSpacing: "-0.01em",
                        boxShadow:
                          value.trim() ||
                          attachedImages.length ||
                          attachedFiles.length
                            ? "0 1px 3px color-mix(in srgb, var(--accent) 25%, transparent)"
                            : "none",
                        transition: "background 0.15s, box-shadow 0.15s",
                      }}
                    >
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 14 14"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <line x1="2" y1="7" x2="11" y2="7" />
                        <polyline points="7.5 3 12 7 7.5 11" />
                      </svg>
                      {!isMobile && t("chat.send")}
                    </button>
                  ))}

                {modeError && (
                  <div
                    role="alert"
                    style={{ color: "var(--warning)", fontSize: 12 }}
                  >
                    {modeError}
                  </div>
                )}
                {/* Bottom bar inside the UWork composer card: left (+) | right (model+thinking & circular send) */}
                {!compact && (
                  <div
                    className="chat-input-controls"
                    style={{
                      marginTop: 0,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    {/* LEFT: + menu (attach, compact, sound) */}
                    <div
                      style={{
                        flex: "0 1 auto",
                        minWidth: 0,
                        display: "flex",
                        alignItems: "center",
                        gap: 4,
                      }}
                    >
                      <div
                        ref={plusMenuRef}
                        style={{ position: "relative", flexShrink: 0 }}
                      >
                        <button
                          type="button"
                          className={`uwork-composer-plus-btn${plusMenuOpen ? " is-open" : ""}`}
                          onClick={() => setPlusMenuOpen((open) => !open)}
                          aria-label={t("chat.attachFiles")}
                          aria-haspopup="menu"
                          aria-expanded={showPlusMenu}
                          aria-busy={plusMenuOpen && !showPlusMenu}
                        >
                          <svg
                            width="16"
                            height="16"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d="M12 5v14M5 12h14" />
                          </svg>
                        </button>
                        {showPlusMenu && (
                          <div
                            ref={plusMenuElRef}
                            className="uwork-plus-menu motion-open-up"
                            role="menu"
                            style={
                              plusMenuPlacement?.style ?? {
                                position: "fixed",
                                left: 0,
                                top: 0,
                                bottom: "auto",
                                visibility: "hidden",
                              }
                            }
                          >
                            <div
                              className="uwork-plus-menu-scroll scrollbar-subtle"
                              style={
                                plusMenuPlacement
                                  ? {
                                      maxHeight:
                                        plusMenuPlacement.listMaxHeight,
                                    }
                                  : undefined
                              }
                            >
                              <div className="uwork-plus-menu-heading">
                                添加
                              </div>
                              <button
                                type="button"
                                role="menuitem"
                                className="uwork-plus-menu-item"
                                onClick={() => {
                                  setPlusMenuOpen(false);
                                  fileInputRef.current?.click();
                                }}
                              >
                                <svg
                                  width="15"
                                  height="15"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="1.8"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  aria-hidden="true"
                                >
                                  <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                                </svg>
                                <span className="uwork-plus-menu-name">
                                  附件
                                </span>
                              </button>

                              {onAttachFiles && (
                                <button type="button" role="menuitem" className="uwork-plus-menu-item"
                                  onClick={() => { setPlusMenuOpen(false); setMaterialsOpen(true); }}>
                                  <FolderIcon size={15} />
                                  <span className="uwork-plus-menu-name">从资料空间选择</span>
                                </button>
                              )}

                              {!isStreaming &&
                                availableGoalModes.map((mode) => (
                                  <button
                                    key={mode}
                                    type="button"
                                    role="menuitemradio"
                                    aria-checked={goalMode === mode}
                                    className="uwork-plus-menu-item"
                                    onClick={() =>
                                      selectMode(
                                        goalMode === mode ? undefined : mode,
                                      )
                                    }
                                  >
                                    <GoalIcon mode={mode} />
                                    <span className="uwork-plus-menu-name">
                                      {goalModes[mode].label}
                                    </span>
                                    {goalMode === mode && (
                                      <span
                                        aria-hidden
                                        style={{ marginLeft: "auto" }}
                                      >
                                        ✓
                                      </span>
                                    )}
                                  </button>
                                ))}
                              <div className="uwork-plus-menu-heading">
                                插件
                              </div>
                              {plusPluginsLoading &&
                              plusPlugins.length === 0 ? (
                                <div className="uwork-plus-menu-empty">
                                  正在加载已启用插件…
                                </div>
                              ) : plusPlugins.length === 0 ? (
                                <div className="uwork-plus-menu-empty">
                                  暂无已启用的插件，前往左侧「插件市场」安装后即可在此选择
                                </div>
                              ) : (
                                plusPlugins.map((plugin) => (
                                  <button
                                    key={plugin.id}
                                    type="button"
                                    role="menuitem"
                                    className="uwork-plus-menu-item uwork-plus-plugin-item"
                                    onClick={() => {
                                      setPlusMenuOpen(false);
                                      applyPluginSelection(plugin, false);
                                    }}
                                  >
                                    <span
                                      className="uwork-plus-plugin-icon"
                                      aria-hidden="true"
                                    >
                                      {plugin.icon ? (
                                        // eslint-disable-next-line @next/next/no-img-element
                                        <img
                                          src={plugin.icon}
                                          alt=""
                                          width={18}
                                          height={18}
                                          referrerPolicy="no-referrer"
                                          style={{
                                            borderRadius: 4,
                                            objectFit: "cover",
                                            display: "block",
                                          }}
                                        />
                                      ) : (
                                        <svg
                                          width="15"
                                          height="15"
                                          viewBox="0 0 24 24"
                                          fill="none"
                                          stroke="currentColor"
                                          strokeWidth="1.8"
                                          strokeLinecap="round"
                                          strokeLinejoin="round"
                                        >
                                          <path d="M12 22v-5" />
                                          <path d="M9 8V2" />
                                          <path d="M15 8V2" />
                                          <path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />
                                        </svg>
                                      )}
                                    </span>
                                    <span className="uwork-plus-menu-name">
                                      {plugin.displayName}
                                    </span>
                                    {plugin.description && (
                                      <span className="uwork-plus-menu-desc">
                                        {plugin.description}
                                      </span>
                                    )}
                                  </button>
                                ))
                              )}

                              {((!isStreaming || isCompacting) && onCompact) ||
                              onSoundToggle !== undefined ? (
                                <>
                                  <div className="uwork-plus-menu-heading">
                                    工具
                                  </div>
                                  {(!isStreaming || isCompacting) &&
                                    onCompact && (
                                      <button
                                        type="button"
                                        role="menuitem"
                                        className="uwork-plus-menu-item"
                                        onClick={() => {
                                          setPlusMenuOpen(false);
                                          if (isCompacting)
                                            onAbortCompaction?.();
                                          else onCompact();
                                        }}
                                      >
                                        <svg
                                          width="15"
                                          height="15"
                                          viewBox="0 0 24 24"
                                          fill="none"
                                          stroke="currentColor"
                                          strokeWidth="1.8"
                                          strokeLinecap="round"
                                          strokeLinejoin="round"
                                          aria-hidden="true"
                                        >
                                          <polyline points="4 14 10 14 10 20" />
                                          <polyline points="20 10 14 10 14 4" />
                                          <line
                                            x1="10"
                                            y1="14"
                                            x2="3"
                                            y2="21"
                                          />
                                          <line
                                            x1="21"
                                            y1="3"
                                            x2="14"
                                            y2="10"
                                          />
                                        </svg>
                                        <span className="uwork-plus-menu-name">
                                          {isCompacting
                                            ? t("chat.stopCompaction")
                                            : t("chat.compactContext")}
                                        </span>
                                      </button>
                                    )}
                                  {onSoundToggle !== undefined && (
                                    <button
                                      type="button"
                                      role="menuitem"
                                      className="uwork-plus-menu-item"
                                      onClick={() => {
                                        setPlusMenuOpen(false);
                                        onSoundToggle();
                                      }}
                                    >
                                      <svg
                                        width="15"
                                        height="15"
                                        viewBox="0 0 24 24"
                                        fill="none"
                                        stroke="currentColor"
                                        strokeWidth="1.8"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        aria-hidden="true"
                                      >
                                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                                        {soundEnabled ? (
                                          <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                                        ) : (
                                          <>
                                            <line
                                              x1="23"
                                              y1="9"
                                              x2="17"
                                              y2="15"
                                            />
                                            <line
                                              x1="17"
                                              y1="9"
                                              x2="23"
                                              y2="15"
                                            />
                                          </>
                                        )}
                                      </svg>
                                      <span className="uwork-plus-menu-name">
                                        {soundEnabled
                                          ? t("chat.disableSound")
                                          : t("chat.enableSound")}
                                      </span>
                                    </button>
                                  )}
                                </>
                              ) : null}
                            </div>

                            <div
                              className="uwork-plus-menu-footer"
                              aria-hidden="true"
                            >
                              <span className="uwork-plus-hint">
                                <kbd>@</kbd> 选择插件
                              </span>
                              <span className="uwork-plus-hint">
                                <kbd>#</kbd> 引用会话
                              </span>
                              <span className="uwork-plus-hint">
                                <kbd>$</kbd> 选择技能
                              </span>
                              <span className="uwork-plus-hint">
                                <kbd>/</kbd> 选择命令
                              </span>
                              <span className="uwork-plus-hint">
                                <kbd>!</kbd> 选择文件
                              </span>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* RIGHT: Context ring + merged Model + Thinking selector + square Send / Stop (like iWork) */}
                    <div
                      ref={controlsMenuRef}
                      style={{
                        flex: "0 1 auto",
                        minWidth: 0,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "flex-end",
                        gap: 6,
                        position: "relative",
                      }}
                    >
                      {contextUsage &&
                        contextUsage.contextWindow > 0 &&
                        (() => {
                          const pct =
                            contextUsage.percent !== null
                              ? Math.min(Math.max(contextUsage.percent, 0), 100)
                              : 0;
                          const radius = 10;
                          const circumference = 2 * Math.PI * radius;
                          const dashOffset = circumference * (1 - pct / 100);
                          const toneClass =
                            pct > 90
                              ? " is-danger"
                              : pct > 70
                                ? " is-warning"
                                : "";
                          const formatTok = (n: number) =>
                            n >= 1_000_000
                              ? `${(n / 1_000_000).toFixed(1)}M`
                              : n >= 1_000
                                ? `${Math.round(n / 1_000)}K`
                                : String(n);
                          const usedText =
                            contextUsage.tokens !== null
                              ? formatTok(contextUsage.tokens)
                              : "?";
                          const maxText = formatTok(contextUsage.contextWindow);
                          const pctText =
                            contextUsage.percent !== null
                              ? `${contextUsage.percent.toFixed(1)}%`
                              : "?";
                          return (
                            <div
                              className={`uwork-context-ring-wrap${toneClass}`}
                            >
                              <button
                                type="button"
                                className="uwork-context-ring-btn"
                                aria-label={`上下文容量 ${pctText} (${usedText} / ${maxText})`}
                                title={`上下文容量 ${pctText} (${usedText} / ${maxText})`}
                                onClick={() =>
                                  onCompact && !isCompacting && onCompact()
                                }
                              >
                                <svg
                                  width="14"
                                  height="14"
                                  viewBox="0 0 24 24"
                                  aria-hidden="true"
                                >
                                  <circle
                                    cx="12"
                                    cy="12"
                                    r={radius}
                                    fill="none"
                                    opacity="0.24"
                                    stroke="currentColor"
                                    strokeWidth="4"
                                  />
                                  <circle
                                    cx="12"
                                    cy="12"
                                    r={radius}
                                    fill="none"
                                    opacity="0.85"
                                    stroke="currentColor"
                                    strokeWidth="4"
                                    strokeLinecap="round"
                                    strokeDasharray={`${circumference} ${circumference}`}
                                    strokeDashoffset={dashOffset}
                                    style={{
                                      transform: "rotate(-90deg)",
                                      transformOrigin: "center",
                                    }}
                                  />
                                </svg>
                              </button>
                              <div
                                className="uwork-context-popover"
                                role="tooltip"
                              >
                                <div className="uwork-context-popover-row">
                                  <span className="uwork-context-popover-label">
                                    上下文容量
                                  </span>
                                  <span className="uwork-context-popover-val">
                                    {pctText}
                                  </span>
                                </div>
                                <div className="uwork-context-popover-bar">
                                  <div
                                    className="uwork-context-popover-fill"
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                                <div className="uwork-context-popover-sub">
                                  <span>
                                    {usedText} / {maxText} tokens
                                  </span>
                                  {onCompact && <span>点击可压缩</span>}
                                </div>
                              </div>
                            </div>
                          );
                        })()}
                      <div
                        className="uwork-model-thinking-group"
                        style={{ minHeight: isMobile ? 44 : 32 }}
                      >
                        {(modelOptions.length > 0 || model || modelError) &&
                          onModelChange && (
                            <ModelSelector
                              options={modelOptions}
                              value={model}
                              onChange={onModelChange}
                              onManageModels={
                                onOpenSettings &&
                                (() => onOpenSettings("models"))
                              }
                              onReselect={onModelChange}
                              busy={modelSwitching}
                              isAutoSelection={isAutoModelSelection}
                              defaultValue={defaultModel}
                              onSetDefault={onSetDefaultModel}
                              allOptions={allModelList?.map((m) => ({
                                provider: m.provider,
                                providerName: m.providerName,
                                modelId: m.id,
                                name: m.name,
                                supportsVision:
                                  m.input?.includes("image") ?? false,
                              }))}
                              onShowAll={onLoadAllModels}
                              thinking={
                                onThinkingLevelChange
                                  ? {
                                      levels: THINKING_LEVELS.filter(
                                        (lvl) =>
                                          !availableThinkingLevels ||
                                          availableThinkingLevels.includes(lvl),
                                      ).map((lvl) => ({
                                        value: lvl,
                                        label: thinkingLabel(
                                          lvl,
                                          thinkingLevelMap,
                                        ),
                                        isOff: lvl === "off",
                                      })),
                                      value: resolvedThinkingLevel ?? "off",
                                      displayLabel: thinkingDisplayLabel,
                                      onChange: (lvl) => {
                                        onThinkingLevelChange(
                                          lvl as (typeof THINKING_LEVELS)[number],
                                        );
                                      },
                                    }
                                  : undefined
                              }
                            />
                          )}
                      </div>

                      {stopButton}

                      {isStreaming && !bashMode ? (
                        queueButton
                      ) : (
                        <button
                          type="button"
                          className={`uwork-send-btn${value.trim() || attachedImages.length || attachedFiles.length || inlineTokens.length > 0 ? " is-ready" : ""}`}
                          onClick={() => void handleSend()}
                          disabled={
                            uploadingFiles ||
                            (!value.trim() &&
                              !attachedImages.length &&
                              !attachedFiles.length &&
                              inlineTokens.length === 0)
                          }
                          title={t("chat.send")}
                          aria-label={t("chat.send")}
                        >
                          <svg
                            width="15"
                            height="15"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.4"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d="m5 12 7-7 7 7" />
                            <path d="M12 19V5" />
                          </svg>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Bash mode status label */}
          {bashMode && (
            <div
              className="text-xs px-2 py-1"
              style={{
                color: bashExcluded ? "var(--text-muted)" : "var(--accent)",
                marginTop: 4,
              }}
            >
              {t("chat.shell")} ·{" "}
              {bashExcluded ? t("chat.outputLocal") : t("chat.outputModel")}
            </div>
          )}
        </div>
      </fieldset>
    );
  }),
);
