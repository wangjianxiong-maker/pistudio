"use client";

import { Fragment, memo, useCallback, useState, useRef, useEffect, useLayoutEffect, useMemo, type ReactNode, type CSSProperties } from "react";
import ReactMarkdown from "react-markdown";
import { MarkdownBody } from "./MarkdownBody";
import { AnswerFiles } from "./answer-files";
import { SessionReferenceBlock } from "./SessionReferenceBlock";
import { EXPANDABLE_TITLE_STYLE, ExpandableBlock } from "./ExpandableBlock";
import { splitSessionReferences } from "@/lib/session-reference-block";
import { ImagePreview } from "./ImagePreview";
import { getFileIcon } from "./FileIcons";
import { stripImagePromptHints } from "@/lib/image-prompt-hints";
import { ThinkingIcon } from "./ThinkingIcon";
import { copyText } from "@/lib/clipboard";
import { useI18n } from "@/hooks/useI18n";
import { useIsMobile } from "@/hooks/useIsMobile";
import { parseCompactionSummary } from "@/lib/compaction-summary";
import { getAssistantErrorMessage, hasAssistantAnswer, isAssistantAborted, isAssistantTruncated, isEmptyThinkingBlock, splitThinkingPieces } from "@/lib/message-display";
import { imageSrc } from "@/lib/image-content";
import { stripAnsi } from "@/lib/ansi";
import { formatTurnDuration, recordedMs } from "@/lib/turn-duration";
import { toolClockMs, type ToolClock, type ToolClocks } from "@/lib/tool-clock";
import { diffGapLabel, parseUnifiedPatch, unifiedDiffLines, type SplitDiffCell, type SplitDiffFile, type SplitDiffGap, type UnifiedDiffLine } from "@/lib/patch";
import { editPreviewFile } from "@/lib/edit-preview";
import { applyPatchPreviewToFiles, applyPatchResultHasFailures, extractApplyPatchPaths, getApplyPatchInputText, parseApplyPatchInput } from "@/lib/apply-patch";
import { isApplyPatchToolName, isEditToolName, isWriteToolName } from "@/lib/tool-names";
import { isToolCallExpanded, setToolCallExpanded } from "@/lib/tool-call-expansion";
import { isThinkingExpandedByDefault, THINKING_EXPANDED_EVENT } from "@/lib/thinking-expansion-preference";
import { TurnWrittenFiles } from "./TurnWrittenFiles";
import { extractTurnWrittenFiles, type WrittenFile } from "@/lib/turn-written-files";
import { getFileName } from "@/lib/file-paths";
import { resolveLocalFilePath, type FileLinkTarget } from "@/lib/file-links";
import { GoalIcon, GoalMarker } from "./GoalMarker";
import { goalDraftDisplay, goalModes } from "@/lib/goal-mode";
import { parseSkillExpansion, skillExpansionToCommand } from "@/lib/slash-display";
import { parseLeadingUserMentions, pluginInvocationDisplay } from "@/lib/user-message-mentions";
import mentionStyles from "./MessageMentions.module.css";
import { findPluginVisualByName, MessageMentionChip, usePluginVisuals } from "./MentionChip";
import { ZCodeMcpAppIcon } from "./ZCodeFileIcon";
import type { SubagentToolDetails } from "@/lib/subagent-extension";
import { toolActivity } from "@/lib/tool-activity";
import { CODEMODE_TOOL_NAME, codemodeCalls, codemodeScript } from "@/lib/codemode-view";
import { PluginToolCard } from "./PluginToolCard";
import { PanelErrorBoundary } from "./PanelErrorBoundary";
import { useWebCardForCall } from "./web-card-context";
import type { WebCardTool } from "@/lib/web-card-shell";
import { toolFieldsOfInput, toolInputPreview, type ToolField } from "@/lib/tool-fields";
import { parseStreamingJson } from "@earendil-works/pi-ai/utils/json-parse";
import { mcpToolLabel, prettyMcpResultText } from "@/lib/mcp-tool-display";
import { streamRateKey, streamRateStart, streamTokensPerSecond, type StreamRateStart } from "@/lib/stream-token-rate";
import { formatNoticeTokens, getTranscriptNotices } from "@/lib/transcript-notices";
import { TRANSCRIPT_NOTICE_WARNING_COLOR, transcriptNoticeText } from "@/components/TranscriptNotices";
import type {
  AgentMessage,
  UserMessage,
  AssistantMessage,
  CustomMessage,
  ToolResultMessage,
  BashExecutionMessage,
  AssistantContentBlock,
  TextContent,
  ImageContent,
  ToolCallContent,
  ThinkingContent,
} from "@/lib/types";
import { isRecord } from "@/lib/is-record";
import { errorMessage } from "@/lib/errors";
import { canGroupTool, classifyZCodeTool, isMcpSidePanelCall, toolRunSummary, type ZCodeToolCategory } from "@/lib/process-steps";
export { canGroupTool };

// CJK chars ~1 token each (GLM/DeepSeek/GPT-o200k); other chars ~4 chars/token.
const CJK_PATTERN = /[\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff\u{20000}-\u{2fa1f}\uac00-\ud7af]/u;
function estimateTokens(text: string): number {
  let cjk = 0;
  let rest = 0;
  for (const ch of text) {
    if (CJK_PATTERN.test(ch)) cjk++;
    else rest++;
  }
  return cjk + rest / 4;
}

interface TokenEstimateCacheEntry {
  text: string;
  tokens: number;
}

export function getTokenEstimateText(block: AssistantContentBlock): string | null {
  if (block.type === "text") return block.text;
  if (block.type === "thinking") return block.thinking;
  if (block.type === "toolCall") return block.rawInput ?? JSON.stringify(block.input ?? {}) ?? "";
  return null;
}

function isHighSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xd800 && codeUnit <= 0xdbff;
}

function isLowSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xdc00 && codeUnit <= 0xdfff;
}

function estimateUpdatedTokens(previous: TokenEstimateCacheEntry | undefined, text: string): number {
  if (!previous || !text.startsWith(previous.text)) return estimateTokens(text);

  let baseTokens = previous.tokens;
  let suffixStart = previous.text.length;
  // A streamed delta can complete a surrogate pair that was counted as two
  // non-CJK code points in the previous update.
  if (
    suffixStart > 0
    && suffixStart < text.length
    && isHighSurrogate(previous.text.charCodeAt(suffixStart - 1))
    && isLowSurrogate(text.charCodeAt(suffixStart))
  ) {
    baseTokens -= 1 / 4;
    suffixStart--;
  }
  return baseTokens + estimateTokens(text.slice(suffixStart));
}

const MAX_THINKING_CACHE_ENTRIES = 100;
const thinkingContentCache = new Map<string, Promise<string>>();

// Messages larger than this skip markdown rendering entirely. react-markdown +
// KaTeX + syntax highlighting on multi-hundred-KB payloads (e.g. pasted HAR or
// log dumps) freezes the browser main thread.
const MAX_MARKDOWN_CHARS = 100_000;

function formatMessageBytes(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)} MB`;
  if (n >= 1_000) return `${Math.round(n / 1_000)} KB`;
  return `${n} B`;
}

/**
 * MarkdownBody with an oversized-content guard: huge messages render as a
 * click-to-reveal plain-text <pre> instead of running the markdown pipeline.
 * `maxHeight` caps whichever of the two renders, scrolling inside it, so a
 * caller that caps its text never wraps a second scroll area around the
 * revealed <pre>'s own.
 */
function SafeMarkdownBody({ children, className, maxHeight, ...props }: React.ComponentProps<typeof MarkdownBody> & { maxHeight?: number }) {
  const { t } = useI18n();
  const [showRaw, setShowRaw] = useState(false);

  if (children.length <= MAX_MARKDOWN_CHARS) {
    const body = <MarkdownBody className={className} {...props}>{children}</MarkdownBody>;
    return maxHeight === undefined ? body : <div style={{ maxHeight, overflowY: "auto", minWidth: 0 }}>{body}</div>;
  }
  if (!showRaw) {
    return (
      <button
        onClick={() => setShowRaw(true)}
        style={{
          display: "block",
          width: "100%",
          margin: "4px 0",
          padding: "7px 10px",
          border: "1px solid var(--border)",
          borderRadius: 6,
          background: "var(--bg-panel)",
          color: "var(--text-muted)",
          cursor: "pointer",
          fontSize: 12,
          textAlign: "left",
        }}
      >
        ⚠ {t("i18n.largeMessageReveal", { size: formatMessageBytes(children.length) })}
      </button>
    );
  }
  return (
    <div className={className} style={{ maxHeight: maxHeight ?? 420, overflow: "auto", fontSize: "calc(12px + var(--chat-font-size-offset, 0px))", lineHeight: 1.5 }}>
      <pre
        style={{
          margin: 0,
          padding: "8px 10px",
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
          fontFamily: "var(--font-mono)",
          color: "var(--text-muted)",
        }}
      >
        {children}
      </pre>
    </div>
  );
}

// Cap the user's text so an abnormally long message does not push the
// conversation off screen (#419); overflow scrolls inside that text. The cap
// sits on each piece of text, not the bubble: a quoted session and an expanded
// skill cap themselves, and one scroll area inside another left two scrollbars.
const USER_TEXT_MAX_HEIGHT = 300;

function loadThinkingContent(sessionId: string, entryId: string, blockIndex: number): Promise<string> {
  const key = `${sessionId}:${entryId}:${blockIndex}`;
  const cached = thinkingContentCache.get(key);
  if (cached) {
    thinkingContentCache.delete(key);
    thinkingContentCache.set(key, cached);
    return cached;
  }

  const request = fetch(
    `/api/sessions/${encodeURIComponent(sessionId)}/entries/${encodeURIComponent(entryId)}/thinking?blockIndex=${blockIndex}`,
  ).then(async (response) => {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json() as { thinking?: unknown };
    if (typeof data.thinking !== "string") throw new Error("Invalid thinking response");
    return data.thinking;
  }).catch((error) => {
    thinkingContentCache.delete(key);
    throw error;
  });

  thinkingContentCache.set(key, request);
  if (thinkingContentCache.size > MAX_THINKING_CACHE_ENTRIES) {
    const oldestKey = thinkingContentCache.keys().next().value;
    if (oldestKey) thinkingContentCache.delete(oldestKey);
  }
  return request;
}

interface Props {
  message: AgentMessage;
  isStreaming?: boolean;
  toolResults?: Map<string, ToolResultMessage>;
  modelNames?: Record<string, string>;
  cwd?: string;
  onOpenFile?: (filePath: string, target?: FileLinkTarget) => void;
  onOpenSubagent?: (sessionId: string, label: string) => void;
  onOpenPluginByServer?: (serverName: string, filePath?: string) => void;
  entryId?: string;
  searchBlock?: AssistantContentBlock;
  /** `message` as the composer takes it back: pi's /fork puts the forked message in the editor. */
  onFork?: (entryId: string, message?: UserMessage) => void;
  /** The entry "New session" forks from while `entryId` is unknown: a user message sent during the run (#1746). */
  forkEntryId?: string;
  forking?: boolean;
  onEditContent?: (message: UserMessage, entryId: string) => void;
  onCancelEdit?: () => void;
  isEditing?: boolean;
  showTimestamp?: boolean;
  /** Both live and folded steps omit reply controls. Only folded steps use timeline styling. */
  processMode?: "live" | "folded";
  blockOffset?: number;
  isLastAssistant?: boolean;
  prevTimestamp?: number;
  sessionId?: string;
  /**
   * Files this turn wrote, derived by the caller from the whole turn's
   * successful write/edit tool calls. ChatWindow computes this because the
   * saved-message path splits tool calls into their own entries, leaving the
   * final answer text-only.
   */
  writtenFiles?: WrittenFile[];
  /** The whole turn's time, for a final answer with no process details to show it. */
  turnDurationMs?: number;
  /** Running tool calls' clocks, for the cards still waiting for their result message. */
  toolClocks?: ToolClocks;
  onCompact?: () => void;
  isCompacting?: boolean;
  compactError?: string | null;
}

export function getModelDisplayName(
  provider: string,
  responseModel: string,
  modelNames?: Record<string, string>,
): string {
  const normalizedProvider = provider.toLowerCase();
  const normalizedResponse = responseModel.toLowerCase();
  const configured = Object.entries(modelNames ?? {}).flatMap(([key, name]) => {
    const separator = key.indexOf(":");
    return separator > 0 && key.slice(0, separator).toLowerCase() === normalizedProvider
      ? [{ id: key.slice(separator + 1).toLowerCase(), name }]
      : [];
  });
  return configured.find((model) => model.id === normalizedResponse)?.name
    ?? configured.find((model) => normalizedResponse.endsWith(`/${model.id}`))?.name
    ?? Object.entries(modelNames ?? {}).find(([key]) => key.toLowerCase() === normalizedResponse)?.[1]
    ?? `${provider}/${responseModel}`;
}

function formatTime(ts?: number): string | null {
  if (!ts) return null;
  const d = new Date(ts);
  const now = new Date();
  const isToday = d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (isToday) return time;
  const date = d.toLocaleDateString([], { month: "short", day: "numeric", year: d.getFullYear() !== now.getFullYear() ? "numeric" : undefined });
  return `${date} ${time}`;
}

const MESSAGE_ACTION_STYLE: React.CSSProperties = {
  display: "flex", alignItems: "center", gap: 4,
  padding: "3px 8px", height: 22,
  background: "none", border: "none",
  borderRadius: 5,
  color: "var(--text-dim)",
  cursor: "pointer",
  fontSize: 11, fontWeight: 400,
  whiteSpace: "nowrap",
};

/** A message's Copy action, the same on user, assistant and extension messages. */
function MessageCopyButton({ text, visible = true }: { text: string; visible?: boolean }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const copy = () => {
    // A refused copy is silent: no "Copied", and the rejection is handled
    // so it never surfaces as an unhandled one (lib/clipboard.ts).
    copyText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }, () => {});
  };
  return (
    <button
      type="button"
      className={`uwork-msg-icon-btn${copied ? " is-active" : ""}`}
      onClick={copy}
      title={copied ? t("i18n.copied") : t("i18n.copyMessage")}
      aria-label={copied ? t("i18n.copied") : t("i18n.copyMessage")}
      style={{
        opacity: visible ? 1 : 0,
        pointerEvents: visible ? "auto" : "none",
      }}
    >
      {copied ? (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="20 6 9 17 4 12" />
        </svg>
      ) : (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
      )}
    </button>
  );
}

export function replaceUserMessageText(message: UserMessage, text: string): UserMessage {
  if (typeof message.content === "string") return { ...message, content: text };

  const content: Array<TextContent | ImageContent> = [];
  let replaced = false;
  for (const block of message.content) {
    if (block.type !== "text") {
      content.push(block);
      continue;
    }
    if (!replaced) {
      content.push({ ...block, text });
      replaced = true;
    }
  }
  if (!replaced) content.unshift({ type: "text", text });
  return { ...message, content };
}

function haveSameRelevantToolEntries<T>(
  message: AgentMessage,
  previous: ReadonlyMap<string, T> | undefined,
  next: ReadonlyMap<string, T> | undefined,
): boolean {
  if (previous === next || message.role !== "assistant") return true;
  for (const block of (message as AssistantMessage).content ?? []) {
    if (block.type === "toolCall" && previous?.get(block.toolCallId) !== next?.get(block.toolCallId)) {
      return false;
    }
  }
  return true;
}

export const MessageView = memo(function MessageView({ message, isStreaming, toolResults, toolClocks, modelNames, cwd, onOpenFile, onOpenSubagent, onOpenPluginByServer, entryId, searchBlock, onFork, forkEntryId, forking, onEditContent, onCancelEdit, isEditing, showTimestamp, processMode, blockOffset, isLastAssistant, prevTimestamp, sessionId, writtenFiles, turnDurationMs, onCompact, isCompacting, compactError }: Props) {
  if (message.role === "user") {
    return <UserMessageView message={message as UserMessage} cwd={cwd} onOpenFile={onOpenFile} entryId={entryId} onFork={onFork} forkEntryId={entryId ?? forkEntryId} forking={forking} onEditContent={onEditContent} onCancelEdit={onCancelEdit} isEditing={isEditing} />;
  }
  if (message.role === "assistant") {
    return <AssistantMessageView message={message as AssistantMessage} isStreaming={isStreaming} toolResults={toolResults} toolClocks={toolClocks} modelNames={modelNames} cwd={cwd} onOpenFile={onOpenFile} onOpenSubagent={onOpenSubagent} onOpenPluginByServer={onOpenPluginByServer} showTimestamp={showTimestamp} processMode={processMode} blockOffset={blockOffset} isLastAssistant={isLastAssistant} prevTimestamp={prevTimestamp} sessionId={sessionId} entryId={entryId} searchBlock={searchBlock} writtenFiles={writtenFiles} turnDurationMs={turnDurationMs} onCompact={onCompact} isCompacting={isCompacting} compactError={compactError} onFork={onFork} forkEntryId={entryId ?? forkEntryId} forking={forking} />;
  }
  if (message.role === "toolResult") {
    // Rendered inline under its toolCall — skip standalone rendering if paired
    return null;
  }
  if (message.role === "custom") {
    if ((message as CustomMessage).customType === "compaction") {
      return <CompactionMessageView message={message as CustomMessage} />;
    }
    return <CustomMessageView message={message as CustomMessage} cwd={cwd} onOpenFile={onOpenFile} />;
  }
  if (message.role === "bashExecution") {
    return <BashExecutionView message={message as BashExecutionMessage} />;
  }
  return null;
}, (prev, next) => {
  return prev.message === next.message
    && prev.isStreaming === next.isStreaming
    && haveSameRelevantToolEntries(prev.message, prev.toolResults, next.toolResults)
    && haveSameRelevantToolEntries(prev.message, prev.toolClocks, next.toolClocks)
    && prev.modelNames === next.modelNames
    && prev.cwd === next.cwd
    && prev.onOpenFile === next.onOpenFile
    && prev.onOpenSubagent === next.onOpenSubagent
    && prev.onOpenPluginByServer === next.onOpenPluginByServer
    && prev.entryId === next.entryId
    && prev.searchBlock === next.searchBlock
    && prev.onFork === next.onFork
    && prev.forkEntryId === next.forkEntryId
    && prev.forking === next.forking
    && prev.onEditContent === next.onEditContent
    && prev.onCancelEdit === next.onCancelEdit
    && prev.isEditing === next.isEditing
    && prev.showTimestamp === next.showTimestamp
    && prev.processMode === next.processMode
    && prev.blockOffset === next.blockOffset
    && prev.isLastAssistant === next.isLastAssistant
    && prev.prevTimestamp === next.prevTimestamp
    && prev.writtenFiles === next.writtenFiles
    && prev.turnDurationMs === next.turnDurationMs
    && prev.sessionId === next.sessionId
    && prev.onCompact === next.onCompact
    && prev.isCompacting === next.isCompacting
    && prev.compactError === next.compactError;
});

function UserMessageView({ message, cwd, onOpenFile, entryId, onFork, forkEntryId, forking, onEditContent, onCancelEdit, isEditing }: {
  message: UserMessage;
  cwd?: string;
  onOpenFile?: (filePath: string, target?: FileLinkTarget) => void;
  entryId?: string;
  onFork?: (entryId: string, message?: UserMessage) => void;
  forkEntryId?: string;
  forking?: boolean;
  onEditContent?: (message: UserMessage, entryId: string) => void;
  onCancelEdit?: () => void;
  isEditing?: boolean;
}) {
  const { t } = useI18n();
  const [hovered, setHovered] = useState(false);
  const [skillExpanded, setSkillExpanded] = useState(false);

  // Session files can hold `\r\n` or lone `\r` line endings (#680). Chrome renders
  // a lone `\r` as a space even in the pre-wrap raw-text view.
  // Copy uses this text too; the session file keeps the original endings.
  const content = stripImagePromptHints(
    (
      typeof message.content === "string"
        ? message.content
        : message.content
            .filter((b): b is TextContent => b.type === "text")
            .map((b) => b.text)
            .join("\n")
    ).replace(/\r\n?/g, "\n"),
  );

  // An invoked skill shows as the same ZCode mention chip as in the composer
  // (click to expand its full instructions); the arguments after it are the
  // user's own text, which may also start with plugin/skill/command/file tokens.

  // Copy and edit take it back as the command the user typed.
  const pluginVisuals = usePluginVisuals(true, cwd);
  const plugin = useMemo(() => pluginInvocationDisplay(content, pluginVisuals), [content, pluginVisuals]);
  const skill = useMemo(() => plugin ? null : parseSkillExpansion(content), [content, plugin]);
  const goal = goalDraftDisplay(content);
  const commandText = goal ? `/${goalModes[goal.mode].command} ${goal.topic}` : plugin ? `/${plugin.command}${plugin.args ? ` ${plugin.args}` : ""}`
    : skill ? skillExpansionToCommand(content) : null;
  const rawAfterSkill = goal?.topic ?? skill?.args ?? plugin?.args ?? content;
  const parsedMentions = useMemo(() => parseLeadingUserMentions(rawAfterSkill), [rawAfterSkill]);
  // A message that quoted other sessions carries their transcripts as
  // `<session-reference>` blocks (lib/session-reference.ts): each shows as one
  // collapsed line, so the conversation around it stays readable (#1716).
  const text = parsedMentions.rest;
  const segments = useMemo(() => splitSessionReferences(text), [text]);
  // Uploaded files were written as leading @mentions; they read as attachment
  // cards above the bubble instead of inline mention chips.
  const fileTokens = parsedMentions.tokens.filter((tok) => tok.kind === "file");
  const otherMentionTokens = parsedMentions.tokens.filter((tok) => tok.kind !== "file");
  const hasLeadingChips = Boolean(goal || skill || plugin || otherMentionTokens.length > 0);

  const imageBlocks: ImageContent[] =
    typeof message.content === "string"
      ? []
      : message.content.filter((b): b is ImageContent => b.type === "image");

  const time = formatTime(message.timestamp);
  const canFork = !!forkEntryId && !!onFork;
  const copyTarget = commandText ?? content;
  const editTarget = commandText ? replaceUserMessageText(message, commandText) : message;

  // Only images sit above the bubble. File mentions remain inline document
  // links inside it, as the Word/PDF icon and blue filename the user expects.
  const sentAttachmentsNode = imageBlocks.length > 0 && (
    <div className="sent-attachments">
      <div className="sent-attachment-images">
        {imageBlocks.map((img, i) => {
          const src = imageSrc(img);
          if (!src) return null;
          return (
            <ImagePreview key={i} src={src} className="sent-attachment-image-button">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt="" />
            </ImagePreview>
          );
        })}
      </div>
    </div>
  );
  const fileLinksNode = fileTokens.length > 0 && (
    <div className="uwork-user-file-links">
      {fileTokens.map((tok, index) => {
        const resolvedFile = tok.filePath && onOpenFile ? resolveLocalFilePath(tok.filePath, cwd) : null;
        const inner = (
          <>
            <span className="uwork-user-file-link-icon" aria-hidden="true">{getFileIcon(tok.label, 18)}</span>
            <span className="uwork-user-file-link-name">{tok.label}</span>
          </>
        );
        return resolvedFile && onOpenFile ? (
          <button
            key={`${tok.raw}-${index}`}
            type="button"
            className="uwork-user-file-link"
            onClick={() => onOpenFile(resolvedFile)}
          >
            {inner}
          </button>
        ) : (
          <span key={`${tok.raw}-${index}`} className="uwork-user-file-link">
            {inner}
          </span>
        );
      })}
    </div>
  );
  const inlineMentions = hasLeadingChips && !skillExpanded && !text.startsWith("\n")
    && segments[0]?.kind === "text" && segments[0].text.length <= MAX_MARKDOWN_CHARS;
  const mentionChips = hasLeadingChips && (
    <div className={`uwork-user-mention-chips${inlineMentions ? ` ${mentionStyles.inlineChips}` : ""}`} role="list" aria-label="已选上下文与能力">
      {goal && <GoalMarker mode={goal.mode} />}
      {plugin && (
        <span role="listitem" style={{ display: "inline-flex" }}>
          <MessageMentionChip kind="plugin" label={plugin.label} title={`/${plugin.command}`}
            icon={findPluginVisualByName(pluginVisuals, plugin.label)?.icon} />
        </span>
      )}
      {skill && (
        <span role="listitem" style={{ display: "inline-flex" }}>
          <MessageMentionChip
            kind="skill"
            label={skill.name}
            title={`${t("chat.skillBlock")}: ${skill.name}（点击展开/收起说明）`}
            expanded={skillExpanded}
            onClick={() => setSkillExpanded((v) => !v)}
          />
        </span>
      )}
      {otherMentionTokens.map((tok, index) => {
        const pluginVisual = tok.kind === "plugin" ? findPluginVisualByName(pluginVisuals, tok.label) : undefined;
        const resolvedFile = tok.kind === "file" && tok.filePath && onOpenFile
          ? resolveLocalFilePath(tok.filePath, cwd)
          : null;
        return (
          <span key={`${tok.kind}-${tok.raw}-${index}`} role="listitem" style={{ display: "inline-flex" }}>
            <MessageMentionChip
              kind={tok.kind}
              label={tok.label}
              title={tok.filePath ?? tok.raw}
              icon={pluginVisual?.icon}
              onClick={resolvedFile && onOpenFile ? () => onOpenFile(resolvedFile) : undefined}
            />
          </span>
        );
      })}
    </div>
  );
  const canEdit = !!entryId && !!onEditContent;
  const canCancelEdit = !!isEditing && !!onCancelEdit;

  const hasBubbleContent = Boolean(
    fileTokens.length > 0
    || mentionChips
    || skillExpanded
    || segments.some((segment) => segment.kind === "reference" || segment.text),
  );

  return (
    <div
      style={{ marginBottom: 16, display: "flex", flexDirection: "column", alignItems: "flex-end" }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {sentAttachmentsNode}
      {hasBubbleContent && (
      <div className="chat-user-message" style={{ display: "flex", alignItems: "flex-end", gap: 6 }}>
        <div
          style={{
            flex: 1,
            minWidth: 0,
            background: isEditing ? "color-mix(in srgb, var(--accent) 12%, var(--user-bubble-bg))" : "var(--user-bubble-bg)",
            border: isEditing ? "1px solid color-mix(in srgb, var(--accent) 62%, transparent)" : "1px solid transparent",
            boxShadow: isEditing ? "0 0 0 2px color-mix(in srgb, var(--accent) 16%, transparent)" : undefined,
            borderRadius: 22,
            padding: "9px 15px",
            fontSize: "calc(14px + var(--chat-font-size-offset, 0px))",
            lineHeight: 1.6,
            color: "var(--text)",
            wordBreak: "break-word",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
            {fileLinksNode}
            {!inlineMentions && mentionChips}
            {skill && skillExpanded && (
              <div className="uwork-user-skill-drawer">
                <MarkdownBody className="markdown-user-message" keepLineBreaks cwd={cwd} onOpenFile={onOpenFile}>{skill.content}</MarkdownBody>
              </div>
            )}
            {segments.map((segment, index) => (
              segment.kind === "reference"
                ? <SessionReferenceBlock key={`reference-${index}`} reference={segment} />
                : segment.text
                  ? <SafeMarkdownBody key={`text-${index}`} leadingContent={inlineMentions && index === 0 ? mentionChips : undefined} className="markdown-user-message" maxHeight={USER_TEXT_MAX_HEIGHT} keepLineBreaks cwd={cwd} onOpenFile={onOpenFile}>{segment.text}</SafeMarkdownBody>
                  : null
            ))}
          </div>
        </div>

      </div>
      )}

      {/* Bottom row: icon-only action buttons (Copy + Edit), no timestamp on user prompt */}
      <div style={{
        display: "flex", alignItems: "center", justifyContent: "flex-end",
        gap: 4, marginTop: 4,
      }}>
        <MessageCopyButton text={copyTarget} visible={hovered} />
        {(canEdit || canCancelEdit) && (
          <div style={{
            display: "flex", gap: 2,
            opacity: (hovered || canCancelEdit) ? 1 : 0,
            pointerEvents: (hovered || canCancelEdit) ? "auto" : "none",
            transition: "opacity 0.12s",
          }}>
            {canEdit && !canCancelEdit && (
              <button
                type="button"
                className="uwork-msg-icon-btn"
                onClick={() => onEditContent!(editTarget, entryId!)}
                title={t("i18n.editFromHereTitle")}
                aria-label={t("i18n.editFromHere")}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
                  <path d="m15 5 4 4" />
                </svg>
              </button>
            )}
            {canCancelEdit && (
              <button
                type="button"
                className="uwork-msg-icon-btn is-active"
                onClick={onCancelEdit}
                title={t("i18n.cancel")}
                aria-label={t("i18n.cancel")}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function AssistantMessageHeader({ modelName, estimatedTokens = 0, tps = null }: {
  modelName?: string;
  estimatedTokens?: number;
  tps?: number | null;
}) {
  const { t } = useI18n();
  const bg = tps !== null ? (tps >= 50 ? "#53b3cb" : tps >= 30 ? "#9bc53d" : tps >= 15 ? "#f9c22e" : "#e01a4f") : undefined;
  return (
    <div style={{ fontSize: 11, lineHeight: 1.5, minHeight: "calc(1.5em + 2px)", color: "var(--text-dim)", marginBottom: 4, display: "flex", alignItems: "center", gap: 6, fontVariantNumeric: "tabular-nums" }}>
      {modelName && <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{modelName}</span>}
      {estimatedTokens > 0 && (
        <span style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0, whiteSpace: "nowrap", color: "var(--text)" }} title={t("i18n.estimatedTokens")}>
          <span style={{ display: "flex", alignItems: "center", gap: 2, fontSize: 11, fontWeight: 400 }}>
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="5" y1="1.5" x2="5" y2="8.5" /><polyline points="2 6 5 8.5 8 6" />
            </svg>
            <span>{estimatedTokens}</span>
          </span>
          {tps !== null && (
            // Room for `99.9 t/s` plus a pixel of glyph rounding; a faster rate widens it.
            <span style={{ marginLeft: 6, padding: "1px 6px", minWidth: "calc(8ch + 1px)", boxSizing: "content-box", textAlign: "center", borderRadius: 4, background: bg, color: "#fff", fontSize: 11, fontWeight: 400 }}>
              {tps.toFixed(1)} t/s
            </span>
          )}
        </span>
      )}
    </div>
  );
}

function AssistantMessageView({
  message,
  isStreaming,
  toolResults,
  toolClocks,
  modelNames,
  cwd,
  onOpenFile,
  onOpenSubagent,
  onOpenPluginByServer,
  showTimestamp,
  processMode,
  blockOffset = 0,
  isLastAssistant,
  prevTimestamp,
  sessionId,
  entryId,
  searchBlock,
  writtenFiles,
  turnDurationMs,
  onCompact,
  isCompacting,
  compactError,
  onFork,
  forkEntryId,
  forking,
}: {
  message: AssistantMessage;
  isStreaming?: boolean;
  toolResults?: Map<string, ToolResultMessage>;
  toolClocks?: ToolClocks;
  modelNames?: Record<string, string>;
  cwd?: string;
  onOpenFile?: (filePath: string, target?: FileLinkTarget) => void;
  onOpenSubagent?: (sessionId: string, label: string) => void;
  onOpenPluginByServer?: (serverName: string, filePath?: string) => void;
  showTimestamp?: boolean;
  processMode?: "live" | "folded";
  blockOffset?: number;
  isLastAssistant?: boolean;
  prevTimestamp?: number;
  sessionId?: string;
  entryId?: string;
  searchBlock?: AssistantContentBlock;
  writtenFiles?: WrittenFile[];
  turnDurationMs?: number;
  onCompact?: () => void;
  isCompacting?: boolean;
  compactError?: string | null;
  onFork?: (entryId: string, message?: UserMessage) => void;
  forkEntryId?: string;
  forking?: boolean;
}) {
  const { t } = useI18n();
  const [feedback, setFeedback] = useState<"like" | "dislike" | null>(null);
  const canFork = Boolean(onFork && (entryId || forkEntryId));
  const forkTargetId = entryId ?? forkEntryId;
  const time = showTimestamp ? formatTime(message.timestamp) : null;
  const blockItems = useMemo(() => (message.content ?? [])
    .map((block, index) => ({ block, originalIndex: blockOffset + index }))
    .filter(({ block }) => !isEmptyThinkingBlock(block, { isStreaming })), [message.content, isStreaming, blockOffset]);
  const blocks = useMemo(() => blockItems.map(({ block }) => block), [blockItems]);
  const providerError = getAssistantErrorMessage(message, { isStreaming });
  const aborted = isAssistantAborted(message, { isStreaming });
  const truncated = isAssistantTruncated(message, { isStreaming });
  const unansweredTruncation = truncated && !hasAssistantAnswer(message);
  const [hovered, setHovered] = useState(false);
  const streamStartRef = useRef<StreamRateStart | null>(null);
  const rateKey = streamRateKey(message);
  const streamRateKeyRef = useRef(rateKey);
  streamRateKeyRef.current = rateKey;
  const [tps, setTps] = useState<number | null>(null);
  const blockItemsRef = useRef(blockItems);
  blockItemsRef.current = blockItems;
  const tokenEstimateCacheRef = useRef<Map<number, TokenEstimateCacheEntry>>(new Map());
  const estimatedTokens = useMemo(() => {
    if (!isStreaming) {
      tokenEstimateCacheRef.current = new Map();
      return 0;
    }
    const nextCache = new Map<number, TokenEstimateCacheEntry>();
    let total = 0;
    for (const { block, originalIndex } of blockItems) {
      const text = getTokenEstimateText(block);
      if (text === null) continue;
      const tokens = estimateUpdatedTokens(tokenEstimateCacheRef.current.get(originalIndex), text);
      nextCache.set(originalIndex, { text, tokens });
      total += tokens;
    }
    tokenEstimateCacheRef.current = nextCache;
    return total;
  }, [blockItems, isStreaming]);
  const estimatedTokensRef = useRef(estimatedTokens);
  estimatedTokensRef.current = estimatedTokens;

  // Streaming-based timing for thinking blocks
  const blockStartTimesRef = useRef<Map<number, number>>(new Map());
  const [streamingDurations, setStreamingDurations] = useState<Map<number, number>>(new Map());

  // Thinking duration of a completed message: the whole response's generation time, which pi
  // records since 1.1 (`durationMs`, from the request's start). Older messages only have
  // timestamps: the time since the previous message.
  const messageDurationMs = message.role === "assistant" ? recordedMs(message.durationMs) : undefined;
  const thinkingDurationFromFile = useMemo<number | undefined>(() => {
    const ms = messageDurationMs ?? (message.timestamp && prevTimestamp ? message.timestamp - prevTimestamp : undefined);
    if (ms === undefined || ms <= 0) return undefined;
    return Math.max(1, Math.round(ms / 1000));
  }, [messageDurationMs, message.timestamp, prevTimestamp]);

  // Tool call durations in milliseconds: the execution time pi records on each result since 1.1,
  // as the pi CLI's "Took" shows it. An older result only has timestamps, the result's minus this
  // message's (when its request started), which counts the model's generation too.
  const toolCallDurations = useMemo<Map<string, number>>(() => {
    const map = new Map<string, number>();
    if (!toolResults) return map;
    for (const block of blocks) {
      if (block.type !== "toolCall") continue;
      const callId = block.toolCallId;
      const result = toolResults.get(callId);
      if (!result) continue;
      const ms = recordedMs(result.durationMs)
        ?? (result.timestamp && message.timestamp ? result.timestamp - message.timestamp : undefined);
      if (ms !== undefined && ms >= TOOL_DURATION_MIN_MS) map.set(callId, ms);
    }
    return map;
  }, [blocks, toolResults, message.timestamp]);

  const textContent = blocks
    .filter((b): b is TextContent => b.type === "text")
    .map((b) => b.text)
    .join("\n");

  const stats: StatPart[] = [];
  if (aborted) stats.push({ text: t("chat.operationAborted") });

  useEffect(() => {
    if (!isStreaming) {
      // Finalise any un-finished thinking block durations on stream end
      const now = new Date().getTime();
      setStreamingDurations((prev: Map<number, number>) => {
        const next = new Map(prev);
        for (const [idx, start] of blockStartTimesRef.current) {
          if (!next.has(idx)) next.set(idx, Math.round((now - start) / 1000));
        }
        return next;
      });
      streamStartRef.current = null;
      setTps(null);
      return;
    }
    const tick = () => {
      const items = blockItemsRef.current;
      const now = Date.now();

      // Record start time for each block the first time we see it
      items.forEach(({ originalIndex }) => {
        if (!blockStartTimesRef.current.has(originalIndex)) blockStartTimesRef.current.set(originalIndex, now);
      });

      // When a non-last block has a successor already started, finalise its duration
      setStreamingDurations((prev: Map<number, number>) => {
        let changed = false;
        const next = new Map(prev);
        for (let i = 0; i < items.length - 1; i++) {
          const originalIndex = items[i].originalIndex;
          const nextOriginalIndex = items[i + 1].originalIndex;
          if (!next.has(originalIndex) && blockStartTimesRef.current.has(originalIndex)) {
            const start = blockStartTimesRef.current.get(originalIndex)!;
            const nextStart = blockStartTimesRef.current.get(nextOriginalIndex) ?? now;
            next.set(originalIndex, Math.round((nextStart - start) / 1000));
            changed = true;
          }
        }
        return changed ? next : prev;
      });

      const tokens = estimatedTokensRef.current;
      if (tokens === 0) return;
      streamStartRef.current ??= streamRateStart(streamRateKeyRef.current, tokens, now);
      const rate = streamTokensPerSecond(streamStartRef.current, tokens, now);
      if (rate !== null) setTps(rate);
    };
    tick();
    const id = setInterval(tick, 300);
    return () => clearInterval(id);
  }, [isStreaming]);

  const answerFiles = useMemo(() => ({ cwd, outputs: writtenFiles?.length ? new Set(writtenFiles.map(f => f.filePath)) : undefined }), [cwd, writtenFiles]);
  if (blocks.length === 0 && !isStreaming && !providerError && !truncated && !aborted) return null;

  // Process steps (inside the collapsible timeline, or tool/thinking steps without
  // answer text) never mount the reply action row so they stay tightly spaced with
  // zero vertical holes between consecutive steps.
  const folded = processMode === "folded";
  const progressText = processMode === "live" && blocks.at(-1)?.type === "text" && textContent.trim().length > 0;
  const hasActionRow = !isStreaming && !processMode && (textContent.trim().length > 0 || stats.length > 0);

  return (
    <div
      data-message-role="assistant"
      data-entry-id={entryId}
      className={folded ? "uwork-process-step-msg" : processMode === "live" || isStreaming ? "uwork-process-live-msg" : undefined}
      style={{ marginBottom: folded ? 0 : hasActionRow ? 16 : progressText ? "var(--chat-stage-gap, 8px)" : 2 }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <AnswerFiles.Provider value={answerFiles}>
      <div style={{ display: "flex", flexDirection: "column", gap: folded ? 4 : 10 }}>
        {/* Group consecutive toolCall blocks (>=2) into a single ZCode-style summary row,
            keeping MCP side-panel opener cards ungrouped so their card stays visible. */}
        {(() => {
          type RenderSegment =
            | { kind: "single"; item: (typeof blockItems)[number] }
            | { kind: "toolGroup"; items: Array<(typeof blockItems)[number]> };
          const lastOriginalIndex = blockItems[blockItems.length - 1]?.originalIndex;
          const isGroupableTool = (block: AssistantContentBlock): boolean => {
            if (block.type !== "toolCall") return false;
            const tc = block as ToolCallContent;
            // Keep file links and one-line activities outside expandable groups.
            const mcp = mcpToolLabel(tc.toolName, toolResults?.get(tc.toolCallId)?.details);
            const category = classifyZCodeTool(tc.toolName, Boolean(mcp));
            if (category === "command" || category === "browse" || category === "search") return false;
            if (onOpenFile && (category === "edit" || category === "write" || category === "inspect")) return false;
            return !isMcpSidePanelCall(mcp);
          };
          const segments: RenderSegment[] = [];
          for (const item of blockItems) {
            if (isGroupableTool(item.block)) {
              const prev = segments[segments.length - 1];
              if (prev && prev.kind === "toolGroup") {
                prev.items.push(item);
              } else if (prev && prev.kind === "single" && isGroupableTool(prev.item.block)) {
                segments[segments.length - 1] = { kind: "toolGroup", items: [prev.item, item] };
              } else {
                segments.push({ kind: "single", item });
              }
            } else {
              segments.push({ kind: "single", item });
            }
          }
          return segments.map((seg) => {
            if (seg.kind === "single") {
              const { block, originalIndex } = seg.item;
              return (
                <BlockView
                  key={originalIndex}
                  block={block}
                  searchTarget={block === searchBlock}
                  toolResults={toolResults}
                  toolsNotRun={aborted || providerError !== null}
                  isStreaming={isStreaming}
                  isThinkingActive={Boolean(isStreaming && block.type === "thinking" && !block.finished && originalIndex === lastOriginalIndex)}
                  streamingDuration={streamingDurations.get(originalIndex) ?? (block.type === "thinking" ? thinkingDurationFromFile : undefined)}
                  streamingDurationEstimated={block.type === "thinking" && !streamingDurations.has(originalIndex) && thinkingDurationFromFile !== undefined}
                  toolCallDurations={toolCallDurations}
                  toolClocks={toolClocks}
                  cwd={cwd}
                  onOpenFile={onOpenFile}
                  onOpenSubagent={onOpenSubagent}
                  onOpenPluginByServer={onOpenPluginByServer}
                  sessionId={sessionId}
                  entryId={entryId}
                  blockIndex={originalIndex}
                />
              );
            }
            const firstIdx = seg.items[0].originalIndex;
            const hasSearchTarget = seg.items.some((i) => i.block === searchBlock);
            return (
              <ToolCallGroupView
                key={`tg-${firstIdx}`}
                items={seg.items}
                searchBlock={searchBlock}
                defaultExpanded={hasSearchTarget}
                toolResults={toolResults}
                toolsNotRun={aborted || providerError !== null}
                isStreaming={isStreaming}
                toolCallDurations={toolCallDurations}
                toolClocks={toolClocks}
                cwd={cwd}
                onOpenFile={onOpenFile}
                onOpenSubagent={onOpenSubagent}
                onOpenPluginByServer={onOpenPluginByServer}
                sessionId={sessionId}
                entryId={entryId}
              />
            );
          });
        })()}
      </div>
      </AnswerFiles.Provider>

      {providerError && (
        <div
          role="alert"
          style={{
            marginTop: blocks.length > 0 ? 8 : 0,
            padding: "7px 10px",
            border: "1px solid rgba(239,68,68,0.3)",
            borderRadius: 6,
            background: "rgba(239,68,68,0.07)",
            color: "var(--danger)",
            fontFamily: "var(--font-mono)",
            fontSize: 12,
            lineHeight: 1.5,
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
          }}
        >
          Error: {providerError}
        </div>
      )}

      {truncated && (
        <div
          role="alert"
          style={{
            marginTop: blocks.length > 0 || providerError ? 8 : 0,
            padding: "7px 10px",
            border: "1px solid rgba(234,179,8,0.3)",
            borderRadius: 6,
            background: "rgba(234,179,8,0.07)",
            color: "var(--warning)",
            fontFamily: "var(--font-mono)",
            fontSize: 12,
            lineHeight: 1.5,
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
          }}
        >
          {t(unansweredTruncation ? "chat.truncatedWithoutAnswer" : "chat.truncatedByOutputLimit")}
          {unansweredTruncation && onCompact && (
            <button
              type="button"
              onClick={() => onCompact()}
              disabled={isCompacting}
              style={{
                display: "block",
                marginTop: 8,
                padding: "3px 8px",
                border: "1px solid currentColor",
                borderRadius: 5,
                background: "transparent",
                color: "inherit",
                cursor: isCompacting ? "default" : "pointer",
                font: "inherit",
              }}
            >
              {t(isCompacting ? "chat.compacting" : "chat.compactContext")}
            </button>
          )}
          {unansweredTruncation && compactError && (
            <div style={{ marginTop: 8, color: "var(--danger)", whiteSpace: "pre-wrap" }}>{compactError}</div>
          )}
        </div>
      )}

      {writtenFiles && writtenFiles.length > 0 && (
        <TurnWrittenFiles cwd={cwd} files={writtenFiles} onOpenFile={onOpenFile} />
      )}

      {/* ZCode-style assistant bottom action row: hidden by default, shown on hover, always visible on the last reply */}
      {hasActionRow && (() => {
        const actionsVisible = Boolean(isLastAssistant || hovered || feedback !== null || forking);
        return (
          <div style={{
            display: "flex",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 4,
            marginTop: 14,
            minHeight: 26,
            opacity: actionsVisible ? 1 : 0,
            pointerEvents: actionsVisible ? "auto" : "none",
            transition: "opacity 0.14s ease",
          }}>
            {textContent && (
              <MessageCopyButton text={stripAnsi(textContent)} visible={actionsVisible} />
            )}
            {textContent && (
              <>
                <button
                  type="button"
                  className={`uwork-msg-icon-btn${feedback === "like" ? " is-liked" : ""}`}
                  aria-label="赞"
                  aria-pressed={feedback === "like"}
                  title="赞"
                  onClick={() => setFeedback((cur) => (cur === "like" ? null : "like"))}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M7 10v12" />
                    <path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z" />
                  </svg>
                </button>
                <button
                  type="button"
                  className={`uwork-msg-icon-btn${feedback === "dislike" ? " is-disliked" : ""}`}
                  aria-label="踩"
                  aria-pressed={feedback === "dislike"}
                  title="踩"
                  onClick={() => setFeedback((cur) => (cur === "dislike" ? null : "dislike"))}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M17 14V2" />
                    <path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z" />
                  </svg>
                </button>
              </>
            )}
            {canFork && forkTargetId && (
              <button
                type="button"
                className={`uwork-msg-icon-btn${forking ? " is-active" : ""}`}
                disabled={forking}
                aria-label={forking ? t("i18n.creating") : "从此处分叉"}
                title={forking ? t("i18n.creatingSession") : "从此处分叉"}
                style={{ cursor: forking ? "not-allowed" : "pointer" }}
                onClick={() => onFork?.(forkTargetId)}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M14.828 14.828 21 21" />
                  <path d="M21 16v5h-5" />
                  <path d="m21 3-9 9-4-4-6 6" />
                  <path d="M21 8V3h-5" />
                </svg>
              </button>
            )}
            {time && (
              <span style={{ fontSize: 12, color: "var(--text-dim)", marginLeft: 4, whiteSpace: "nowrap", userSelect: "none" }}>
                {time}
              </span>
            )}
            {stats.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", columnGap: 7, marginLeft: "auto", fontSize: 11, color: "var(--text-dim)", fontVariantNumeric: "tabular-nums" }}>
                {stats.map((part, index) => (
                  <Fragment key={index}>{index > 0 && " "}<UsagePart part={part} /></Fragment>
                ))}
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}

function BlockView({ block, searchTarget, toolResults, toolsNotRun, isStreaming, isThinkingActive, streamingDuration, streamingDurationEstimated, toolCallDurations, toolClocks, cwd, onOpenFile, onOpenSubagent, onOpenPluginByServer, sessionId, entryId, blockIndex }: { block: AssistantContentBlock; searchTarget?: boolean; toolResults?: Map<string, ToolResultMessage>; toolsNotRun?: boolean; isStreaming?: boolean; isThinkingActive?: boolean; streamingDuration?: number; streamingDurationEstimated?: boolean; toolCallDurations?: Map<string, number>; toolClocks?: ToolClocks; cwd?: string; onOpenFile?: (filePath: string, target?: FileLinkTarget) => void; onOpenSubagent?: (sessionId: string, label: string) => void; onOpenPluginByServer?: (serverName: string, filePath?: string) => void; sessionId?: string; entryId?: string; blockIndex: number }) {
  if (block.type === "text") {
    return <div data-message-text data-search-target={searchTarget || undefined}><TextBlock block={block as TextContent} isStreaming={isStreaming} cwd={cwd} onOpenFile={onOpenFile} /></div>;
  }
  if (block.type === "thinking") {
    return <ThinkingBlock block={block as ThinkingContent} duration={streamingDuration} durationEstimated={streamingDurationEstimated} isActive={isThinkingActive} sessionId={sessionId} entryId={entryId} blockIndex={blockIndex} />;
  }
  if (block.type === "toolCall") {
    const tc = block as ToolCallContent;
    const result = toolResults?.get(tc.toolCallId);
    const clockForCall = toolClocks?.get(tc.toolCallId);
    if (classifyZCodeTool(tc.toolName, Boolean(mcpToolLabel(tc.toolName, result?.details))) === "command") {
      const script = tc.toolName === CODEMODE_TOOL_NAME ? codemodeScript(tc.input) : null;
      const label = script ? toolActivity(codemodeCalls(result?.details).calls, script) : commandSummary(tc.input);
      const clock = toolClocks?.get(tc.toolCallId);
      const running = !toolsNotRun && !result?.isError && (clock ? "startedAt" in clock : !result || (script !== null && !result.content.length));
      return <CommandStatus label={label} running={running} codemode={tc.toolName === CODEMODE_TOOL_NAME}
        call={tc} result={result} failed={result?.isError} skipped={toolsNotRun && !result} clock={clockForCall} />;
    }
    return <ToolCallBlock block={tc} result={result} notRun={toolsNotRun} clock={toolClocks?.get(tc.toolCallId)} cwd={cwd} onOpenFile={onOpenFile} onOpenSubagent={onOpenSubagent} onOpenPluginByServer={onOpenPluginByServer} />;
  }
  return null;
}

function TextBlock({ block, isStreaming, cwd, onOpenFile }: { block: TextContent; isStreaming?: boolean; cwd?: string; onOpenFile?: (filePath: string, target?: FileLinkTarget) => void }) {
  // pi's TUI hands the text to the terminal, which draws a model's escape sequences as styling;
  // a browser would show them as raw "[38;5;5m" (#1753).
  return <SafeMarkdownBody isStreaming={isStreaming} cwd={cwd} onOpenFile={onOpenFile}>{stripAnsi(block.text)}</SafeMarkdownBody>;
}

// A model looping in its thinking can write megabytes. As one text node, every
// streamed chunk laid all of it out again (the prompt anchor reads layout after
// each commit). As pieces, only the last one changes. Thinking that fits one
// piece stays one text node.
function ThinkingText({ text: rawText }: { text: string }) {
  // Escape sequences dropped, as in TextBlock (#1753).
  const text = useMemo(() => stripAnsi(rawText).replace(/\r\n?/g, "\n").replace(/\n(?:[ \t]*\n)+/g, "\n"), [rawText]);
  const pieces = useMemo(() => splitThinkingPieces(text), [text]);
  if (pieces.length === 1) return text;
  // No memo: React already skips a div whose text is unchanged, and a memo
  // bailout keeps the old props, each a slice pinning the whole thinking of
  // its chunk (995 MB retained streaming 2M Chinese characters).
  return pieces.map((piece, index) => <div key={index}>{piece.text}</div>);
}

// Keep the last rendered details through the exit transition, including when
// the caller stops deriving output as soon as its button is collapsed.
const ProcessContent = memo(function ProcessContent({ children }: { open: boolean; children: ReactNode }) {
  return <div style={{ minHeight: 0, overflow: "hidden" }}>{children}</div>;
}, (_, next) => !next.open);

export function ProcessDisclosure({ open, children }: { open: boolean; children: ReactNode }) {
  const [mounted, setMounted] = useState(open);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    // Wait for the actual transition (including a reversal). A timeout can
    // remove the content mid-frame on slow devices or after a long layout.
    const transitions = box.current?.getAnimations() ?? [];
    if (!transitions.length) {
      setMounted(false);
      return;
    }
    let cancelled = false;
    void Promise.allSettled(transitions.map(animation => animation.finished)).then(() => {
      if (!cancelled) setMounted(false);
    });
    return () => { cancelled = true; };
  }, [open, mounted]);
  return (
    <div ref={box} className="uwork-process-disclosure" data-open={open} inert={!open}>
      {(open || mounted) && <ProcessContent open={open}>{children}</ProcessContent>}
    </div>
  );
}

const processBodyStyle: CSSProperties = {
  marginTop: 6,
  marginLeft: 24,
  fontSize: "calc(12.5px + var(--chat-font-size-offset, 0px))",
  lineHeight: 1.6,
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
};

function ProcessChevron({ expanded }: { expanded: boolean }) {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
      className="uwork-process-chevron" style={{ transform: expanded ? "rotate(90deg)" : "none" }}>
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}

export function getThinkingPreview(raw: string): string {
  // Only scan the newest slice: reasoning can grow to megabytes, while the
  // collapsed row shows one line of what is currently being thought.
  const tail = raw.length > 2048 ? raw.slice(-2048) : raw;
  const text = stripAnsi(tail).replace(/\s+/g, " ").trim();
  return text.length > 120 ? `…${text.slice(-120)}` : text;
}

function formatThinkingDuration(seconds: number, locale: string): string {
  const total = Math.max(1, Math.round(seconds));
  if (total < 60) return locale === "en" ? `${total}s` : locale === "ko" ? `${total}초` : `${total}秒`;
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  if (locale === "en") return rest ? `${minutes}m ${rest}s` : `${minutes}m`;
  if (locale === "ko") return rest ? `${minutes}분 ${rest}초` : `${minutes}분`;
  return rest ? `${minutes}分${rest}秒` : `${minutes}分钟`;
}

export function ThinkingBlock({ block, duration, durationEstimated, isActive, sessionId, entryId, blockIndex }: {
  block: ThinkingContent;
  duration?: number;
  durationEstimated?: boolean;
  isActive?: boolean;
  sessionId?: string;
  entryId?: string;
  blockIndex: number;
}) {
  const { t, locale } = useI18n();
  const [expanded, setExpanded] = useState(isThinkingExpandedByDefault);
  const [content, setContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The block outlives a change of entry id (a message of this run gets its id
  // when the file is read again, #1184): what was loaded for another entry goes.
  const loadKey = `${sessionId}:${entryId}:${blockIndex}`;
  const [loadedKey, setLoadedKey] = useState(loadKey);
  if (loadedKey !== loadKey) {
    setLoadedKey(loadKey);
    setContent(null);
    setLoading(false);
    setError(null);
  }
  const tRef = useRef(t);
  tRef.current = t;

  // Keep already-mounted blocks in sync when the preference changes.
  useEffect(() => {
    const onChange = () => setExpanded(isThinkingExpandedByDefault());
    window.addEventListener(THINKING_EXPANDED_EVENT, onChange);
    return () => window.removeEventListener(THINKING_EXPANDED_EVENT, onChange);
  }, []);

  // Load deferred history content whenever the block is expanded.
  // loadThinkingContent() memoizes in-flight promises and drops failed ones
  // from its cache, so re-running this effect is cheap and a failed load can
  // be retried by collapsing and expanding the block again.
  useEffect(() => {
    if (!expanded || !block.deferred || content !== null) return;
    if (!sessionId || !entryId) {
      setError(tRef.current("i18n.thinkingUnavailable"));
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    loadThinkingContent(sessionId, entryId, blockIndex)
      .then((value) => {
        if (!cancelled) {
          setContent(value);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(errorMessage(err));
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [expanded, block.deferred, content, sessionId, entryId, blockIndex]);

  const rawThinkingRef = useRef(block.thinking ?? "");
  rawThinkingRef.current = block.thinking ?? "";
  const [preview, setPreview] = useState(() => isActive ? getThinkingPreview(rawThinkingRef.current) : "");
  useEffect(() => {
    if (!isActive) {
      setPreview("");
      return;
    }
    const update = () => {
      const next = getThinkingPreview(rawThinkingRef.current);
      setPreview(prev => prev === next ? prev : next);
    };
    update();
    const timer = window.setInterval(update, 100);
    return () => window.clearInterval(timer);
  }, [isActive]);
  const durationSeconds = duration !== undefined && Number.isFinite(duration)
    ? Math.max(1, Math.round(duration))
    : undefined;

  return (
    <div className="uwork-process-step-enter" style={{ minWidth: 0 }}>
      <button
        type="button"
        className={`uwork-process-row uwork-thinking-row${isActive ? " is-running" : ""}`}
        aria-busy={expanded && loading}
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
      >
        <span className={`uwork-process-icon${isActive ? " is-thinking-pulse" : ""}`} aria-hidden="true">
          <ThinkingIcon size={16} />
        </span>
        <span className="uwork-process-label whitespace-nowrap">
          {t("i18n.thinking")}
        </span>
        {isActive && preview && <span className="uwork-thinking-preview">{preview}</span>}
        {!isActive && durationSeconds !== undefined && (
          <span className="uwork-thinking-duration">
            {t(durationEstimated ? "i18n.thinkingDurationApprox" : "i18n.thinkingDuration", {
              duration: formatThinkingDuration(durationSeconds, locale),
            })}
          </span>
        )}
        <ProcessChevron expanded={expanded} />
      </button>
      <ProcessDisclosure open={expanded && (!block.deferred || content !== null || !!error)}>
        <div
          className="uwork-process-expanded-body"
          style={{ ...processBodyStyle, marginLeft: 7, borderLeft: "1px solid var(--border)", paddingLeft: 15, marginBlock: "3px 5px", color: error ? "var(--danger)" : "var(--text-muted)" }}
        >
          {error ?? <ThinkingText text={(block.deferred ? content : block.thinking) ?? ""} />}
        </div>
      </ProcessDisclosure>
    </div>
  );
}

function simplifyProcessPath(raw: string, cwd?: string): string {
  let text = raw.trim();
  if (!text) return text;
  if (cwd) {
    const normCwd = cwd.replace(/[\\/]+$/, "");
    if (text === normCwd) return ".";
    if (text.startsWith(`${normCwd}/`) || text.startsWith(`${normCwd}\\`)) {
      text = text.slice(normCwd.length + 1);
    }
  }
  const parts = text.split(/[\\/]+/).filter(Boolean);
  if (parts.length > 2) {
    return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
  }
  return text;
}

function commandSummary(input: ToolCallContent["input"]): string {
  for (const key of ["displaySummary", "description", "toolSummary"]) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) return value.trim().split(/\r?\n/, 1)[0];
  }
  return "执行命令";
}

function toolFilePath(block: ToolCallContent, cwd?: string, patchPath?: string | null): string | null {
  if (block.rawInput !== undefined) return null;
  const category = classifyZCodeTool(block.toolName);
  if (category !== "write" && category !== "edit" && !/^(read|read_file)$/i.test(block.toolName) && !patchPath) return null;
  const path = block.input.path ?? block.input.file_path ?? block.input.filePath ?? patchPath;
  if (typeof path !== "string" || !path.trim() || /^~[\\/]|^\w+:\/\//.test(path)) return null;
  return resolveLocalFilePath(path, cwd);
}

function extractMcpToolFilePath(input: Record<string, unknown> | undefined, cwd?: string): string | undefined {
  if (!input) return undefined;
  for (const key of ["path", "filePath", "file_path", "outputPath", "output_path", "file", "documentPath", "document_path"]) {
    const val = input[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return resolveLocalFilePath(val.trim(), cwd) ?? val.trim();
    }
  }
  return undefined;
}

function ProcessSpinnerIcon({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      className="uwork-process-spinner"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="8.5" strokeOpacity="0.22" />
      <path d="M20.5 12a8.5 8.5 0 0 0-8.5-8.5" />
    </svg>
  );
}

function ZCodeToolIcon({ category, running }: { category: ZCodeToolCategory | "codemode"; running?: boolean }) {
  if (category === "codemode") {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="m6.5 7-5 5 5 5M17.5 7l5 5-5 5M14.5 4l-5 16" />
      </svg>
    );
  }
  if (running) return <ProcessSpinnerIcon size={15} />;
  const color = "currentColor";
  if (category === "command") {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <rect width="18" height="18" x="3" y="3" rx="2" />
        <path d="m7 9 3 3-3 3" /><path d="M13 15h4" />
      </svg>
    );
  }
  if (category === "write") {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
        <path d="M14 2v4a2 2 0 0 0 2 2h4" />
        <path d="M12 18v-6" /><path d="M9 15h6" />
      </svg>
    );
  }
  if (category === "edit") {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
      </svg>
    );
  }
  if (category === "search") {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
    );
  }
  if (category === "browse") {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
      </svg>
    );
  }
  if (category === "skill") {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.21 1.21 0 0 0 1.72 0L21.64 5.36a1.21 1.21 0 0 0 0-1.72" />
        <path d="m14 7 3 3" /><path d="M5 6v4" /><path d="M19 14v4" /><path d="M10 2v2" /><path d="M7 8H3" />
      </svg>
    );
  }
  if (category === "subagent") {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <rect x="4" y="7" width="16" height="12" rx="3" />
        <path d="M9 12h.01M15 12h.01M9 16h6M12 7V4M10 4h4" />
      </svg>
    );
  }
  if (category === "inspect") {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
        <path d="M14 2v4a2 2 0 0 0 2 2h4" /><path d="M10 13H8" /><path d="M16 17H8" /><path d="M16 13h-2" />
      </svg>
    );
  }
  // MCP and generic tools: ZCode plug icon
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 22v-5" /><path d="M9 8V2" /><path d="M15 8V2" /><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />
    </svg>
  );
}

function summarizeToolGroup(
  items: Array<{ block: AssistantContentBlock; originalIndex: number }>,
  running = false,
): {
  label: string;
  icon: ZCodeToolCategory;
} {
  let inspectCount = 0;
  let searchCount = 0;
  let commandCount = 0;
  let thinkingCount = 0;
  let editCount = 0;
  let otherCount = 0;
  for (const item of items) {
    if (item.block.type === "thinking") thinkingCount++;
    if (item.block.type !== "toolCall") continue;
    const cat = classifyZCodeTool((item.block as ToolCallContent).toolName);
    if (cat === "inspect" || cat === "browse") inspectCount += 1;
    else if (cat === "search") searchCount += 1;
    else if (cat === "command") commandCount += 1;
    else if (cat === "edit" || cat === "write") editCount += 1;
    else otherCount += 1;
  }
  const verb = running ? "正在" : "";
  const parts: string[] = [];
  if (inspectCount > 0) parts.push(`${verb}查阅 ${inspectCount} 项`);
  if (searchCount > 0) parts.push(`${verb}搜索 ${searchCount} 项`);
  if (commandCount > 0) parts.push(`${verb}执行 ${commandCount} 条命令`);
  if (editCount > 0) parts.push(`${verb}修改 ${editCount} 文件`);
  if (otherCount > 0) parts.push(`${verb}调用 ${otherCount} 工具`);
  if (!parts.length && thinkingCount) parts.push(`思考 ${thinkingCount} 次`);
  const icon: ZCodeToolCategory =
    editCount > 0
      ? "edit"
      : commandCount > 0 ? "command"
      : searchCount > 0
        ? "search"
        : inspectCount > 0
          ? "inspect"
          : "other";
  return { label: parts.join("，") || `${verb}执行 ${items.length} 项操作`, icon };
}

function liveToolCaption(tool: ToolCallContent, result?: ToolResultMessage) {
  const category = classifyZCodeTool(tool.toolName);
  const input = tool.rawInput ? parseStreamingJson<Record<string, unknown>>(tool.rawInput) : tool.input;
  const summary = typeof input?.displaySummary === "string" ? input.displaySummary.trim().split("\n")[0] : "";
  if (summary) return summary;
  if (tool.toolName === CODEMODE_TOOL_NAME) {
    const script = codemodeScript(input);
    return script ? toolActivity(codemodeCalls(result?.details).calls, script) : "正在运行代码";
  }
  if (category === "command") return "正在执行命令";
  if (category === "search") return "正在搜索";
  if (category === "browse") return "正在查看目录";
  if (category === "inspect" || category === "write" || category === "edit") {
    const name = typeof input?.path === "string" ? input.path.split(/[\\/]/).pop() : null;
    const verb = category === "inspect" ? "读取" : category === "write" ? "写入" : "修改";
    return name ? `${verb} ${name}` : `正在${verb}文件`;
  }
  return toolActivity([{ name: tool.toolName }]);
}

export function LiveProcessGroup({ tools, results, clocks, active, current, children }: {
  tools: ToolCallContent[];
  results: Map<string, ToolResultMessage>;
  clocks?: ToolClocks;
  active?: boolean;
  current?: boolean;
  children: () => ReactNode;
}) {
  const groupExpansionKey = tools[0]?.toolCallId ? `group:${tools[0].toolCallId}` : undefined;
  const [expanded, setExpanded] = useState(() => Boolean(groupExpansionKey && isToolCallExpanded(groupExpansionKey)) || tools.some(tool => isToolCallExpanded(tool.toolCallId)));
  const call = active && tools.findLast(tool => {
    const clock = clocks?.get(tool.toolCallId);
    return clock ? "startedAt" in clock : !results.has(tool.toolCallId);
  });
  const latest = call || tools[tools.length - 1];
  const toolName = (current ? latest : tools[0]).toolName;
  const icon = classifyZCodeTool(toolName);
  const summary = tools.length === 1 && icon === "command" && toolName !== CODEMODE_TOOL_NAME
    ? commandSummary(tools[0].input) : "";
  const caption = summary && summary !== "执行命令" ? summary : toolRunSummary(tools);
  const [action] = caption.split(" ", 1);
  const activity = current ? liveToolCaption(latest, results.get(latest.toolCallId)) : "已" + toolRunSummary(tools);
  return (
    <div className="uwork-live-process-group" data-stage={active ? current ? "current" : "done" : undefined}>
      <button type="button" className="uwork-process-row" aria-expanded={expanded} onClick={() => {
        const next = !expanded;
        if (groupExpansionKey) setToolCallExpanded(groupExpansionKey, next);
        setExpanded(next);
      }}>
        <span className="uwork-process-icon" aria-hidden="true">
          <ZCodeToolIcon category={toolName === CODEMODE_TOOL_NAME ? "codemode" : icon} />
        </span>
        {active ? (
          <span key={current ? latest.toolCallId : "done"} className={`process-activity truncate${current ? " uwork-shimmer-text" : ""}`}>{activity}</span>
        ) : icon === "command"
          ? <CommandCaption codemode={toolName === CODEMODE_TOOL_NAME} running={!!call} label={caption} />
          : <>
            <span className={`uwork-process-label whitespace-nowrap${call ? " uwork-shimmer-text" : ""}`}>{action}</span>
            <span className="min-w-0 truncate">{caption.slice(action.length).trimStart()}</span>
          </>}
        <ProcessChevron expanded={expanded} />
      </button>
      <ProcessDisclosure open={expanded}>
        {expanded && <div className="uwork-process-timeline">{children()}</div>}
      </ProcessDisclosure>
    </div>
  );
}

function ToolCallGroupView({
  items,
  searchBlock,
  defaultExpanded,
  toolResults,
  toolsNotRun,
  isStreaming,
  toolCallDurations,
  toolClocks,
  cwd,
  onOpenFile,
  onOpenSubagent,
  onOpenPluginByServer,
  sessionId,
  entryId,
}: {
  items: Array<{ block: AssistantContentBlock; originalIndex: number }>;
  searchBlock?: AssistantContentBlock;
  defaultExpanded?: boolean;
  toolResults?: Map<string, ToolResultMessage>;
  toolsNotRun?: boolean;
  isStreaming?: boolean;
  toolCallDurations?: Map<string, number>;
  toolClocks?: ToolClocks;
  cwd?: string;
  onOpenFile?: (filePath: string, target?: FileLinkTarget) => void;
  onOpenSubagent?: (sessionId: string, label: string) => void;
  onOpenPluginByServer?: (serverName: string, filePath?: string) => void;
  sessionId?: string;
  entryId?: string;
}) {
  const [expanded, setExpanded] = useState(Boolean(defaultExpanded));
  const anyRunning = !toolsNotRun && items.some((i) => {
    if (i.block.type !== "toolCall") return false;
    const tc = i.block as ToolCallContent;
    return !toolResults?.has(tc.toolCallId);
  });
  const { label, icon } = summarizeToolGroup(items, anyRunning);
  const hasError = items.some((i) => {
    if (i.block.type !== "toolCall") return false;
    const res = toolResults?.get((i.block as ToolCallContent).toolCallId);
    return Boolean(res?.isError);
  });

  return (
    <div className="uwork-process-step-enter" style={{ minWidth: 0 }}>
      <button
        type="button"
        className={`uwork-process-row${anyRunning ? " is-running" : ""}`}
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
      >
        <span className="uwork-process-icon" aria-hidden="true">
          <ZCodeToolIcon category={icon} running={anyRunning} />
        </span>
        <span
          className={`uwork-process-label${anyRunning ? " uwork-shimmer-text" : ""}`}
          style={hasError ? { color: "var(--danger)" } : undefined}
        >
          {label}
        </span>
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="uwork-process-chevron"
          style={{
            transform: expanded ? "rotate(90deg)" : "none",
          }}
          aria-hidden="true"
        >
          <polyline points="9 18 15 12 9 6" />
        </svg>
      </button>
      <ProcessDisclosure open={expanded}>
        {expanded && <div className="uwork-process-timeline">
          {items.map(({ block, originalIndex }) => (
            <BlockView
              key={originalIndex}
              block={block}
              searchTarget={block === searchBlock}
              toolResults={toolResults}
              toolsNotRun={toolsNotRun}
              isStreaming={isStreaming}
              toolCallDurations={toolCallDurations}
              toolClocks={toolClocks}
              cwd={cwd}
              onOpenFile={onOpenFile}
              onOpenSubagent={onOpenSubagent}
              onOpenPluginByServer={onOpenPluginByServer}
              sessionId={sessionId}
              entryId={entryId}
              blockIndex={originalIndex}
            />
          ))}
        </div>}
      </ProcessDisclosure>
    </div>
  );
}

function isSubagentToolDetails(value: unknown): value is SubagentToolDetails {
  if (!value || typeof value !== "object") return false;
  const details = value as Partial<SubagentToolDetails>;
  return details.kind === "pistudio-subagent" && typeof details.sessionId === "string";
}

/** Below this a tool card shows no time: it would read 0.0s on every quick read or search. */
const TOOL_DURATION_MIN_MS = 100;

/** A tool's run time as the pi CLI's "Took" writes it: 2.4s, then 3m 5s, then 1h 2m 5s. */
export function formatToolDuration(ms: number): string {
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const totalSeconds = Math.floor(seconds);
  const minutes = Math.floor(totalSeconds / 60);
  const remainder = totalSeconds % 60;
  if (minutes < 60) return `${minutes}m ${remainder}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m ${remainder}s`;
}

/**
 * A card's time before its result message: the run so far, redrawn each second as pi's TUI
 * redraws its `Elapsed`, then pi's measured time once the call ends. Its own state, so a tick
 * re-renders only this span.
 */
function ToolClockTime({ clock }: { clock: ToolClock }) {
  const running = "startedAt" in clock;
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(performance.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  const ms = toolClockMs(clock, now);
  if (ms < TOOL_DURATION_MIN_MS) return null;
  return <span style={{ fontSize: 11, color: "var(--text-dim)", flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>{formatToolDuration(ms)}</span>;
}

function CommandCaption({ label, running, codemode }: { label: string; running: boolean; codemode?: boolean }) {
  if (running) return <span className="uwork-process-label whitespace-nowrap uwork-shimmer-text">{codemode ? "正在运行代码" : "正在执行命令"}</span>;
  const detail = codemode
    ? label.replace(/^(?:运行|执行)命令(?=、|等|$)/, "运行代码")
    : label.replace(/^执行(?=命令|\s)\s*/, "");
  return <>
    <span className="uwork-process-label whitespace-nowrap">{codemode ? "代码" : "执行"}</span>
    {detail && <span className="min-w-0 truncate">{detail}</span>}
  </>;
}

const COMMAND_DETAIL_RENDER_LIMIT = 20_000;

function CommandDetails({ call, result, command, output, failed }: {
  call?: ToolCallContent; result?: ToolResultMessage; command?: string; output?: string; failed?: boolean;
}) {
  const { t } = useI18n();
  const [showAll, setShowAll] = useState(false);
  const input = call?.rawInput ? parseStreamingJson<Record<string, unknown>>(call.rawInput) : call?.input;
  const rawSource = command ?? codemodeScript(input) ?? (typeof input?.command === "string" ? input.command : "");
  const rawText = output ?? result?.content.filter(b => b.type === "text").map(b => b.text).join("\n") ?? "";
  const source = stripAnsi(rawSource);
  const text = stripAnsi(rawText).trimEnd();
  const clipped = !showAll && (source.length > COMMAND_DETAIL_RENDER_LIMIT || text.length > COMMAND_DETAIL_RENDER_LIMIT);
  const images = getMessageImages(result?.content ?? []);
  if (!source && !text && !images.length) return null;
  return (
    <div className="uwork-command-details">
      {clipped && (
        <button type="button" className="uwork-detail-more" onClick={() => setShowAll(true)}>
          {t("i18n.showAll")}
        </button>
      )}
      {source && <pre>{clipped && source.length > COMMAND_DETAIL_RENDER_LIMIT ? `${source.slice(0, COMMAND_DETAIL_RENDER_LIMIT)}…` : source}</pre>}
      {text && <pre style={{ color: failed ? "var(--danger)" : "var(--text-muted)" }}>{clipped && text.length > COMMAND_DETAIL_RENDER_LIMIT ? `${text.slice(0, COMMAND_DETAIL_RENDER_LIMIT)}…` : text}</pre>}
      {images.length > 0 && <ResultImages images={images} isError={!!failed} />}
    </div>
  );
}

export function CommandStatus({ label, running, codemode, failed, skipped, call, result, command, output, id, clock }: {
  label: string; running: boolean; codemode?: boolean; failed?: boolean; skipped?: boolean;
  call?: ToolCallContent; result?: ToolResultMessage; command?: string; output?: string; id?: string;
  clock?: ToolClock;
}) {
  const key = call?.toolCallId || id;
  const [expanded, setExpanded] = useState(() => isToolCallExpanded(key));
  return (
    <div className="uwork-process-step-enter">
      <button type="button" className="uwork-process-row uwork-command-status" aria-expanded={expanded}
        onClick={() => {
          setToolCallExpanded(key, !expanded);
          setExpanded(!expanded);
        }}>
        <span className={`uwork-process-icon${running ? " is-thinking-pulse" : ""}`} aria-hidden="true">
          <ZCodeToolIcon category={codemode ? "codemode" : "command"} running={running} />
        </span>
        <CommandCaption label={label} running={running} codemode={codemode} />
        {clock && "startedAt" in clock && <ToolClockTime clock={clock} />}
        {failed && <span className="shrink-0" style={{ color: "var(--danger)" }}>失败</span>}
        {skipped && <span>未执行</span>}
        <ProcessChevron expanded={expanded} />
      </button>
      <ProcessDisclosure open={expanded}>
        <CommandDetails call={call} result={result} command={command} output={output} failed={failed} />
      </ProcessDisclosure>
    </div>
  );
}

// `notRun`: the message ended aborted or in an error, so pi ran none of its
// calls and no result will come (pi-agent-core's agent loop).
function ToolCallBlock({ block, result, notRun, clock, cwd, onOpenFile, onOpenSubagent, onOpenPluginByServer }: { block: ToolCallContent; result?: ToolResultMessage; notRun?: boolean; clock?: ToolClock; cwd?: string; onOpenFile?: (filePath: string, target?: FileLinkTarget) => void; onOpenSubagent?: (sessionId: string, label: string) => void; onOpenPluginByServer?: (serverName: string, filePath?: string) => void }) {
  const { t } = useI18n();
  // A web plugin's card (ADR 0008) takes the body's place; the header stays this card's.
  const webCard = useWebCardForCall(block.toolName, block.toolCallId);
  const [webCardFailed, setWebCardFailed] = useState(false);
  const onWebCardFailed = useCallback(() => setWebCardFailed(true), []);
  const webCardStatus: WebCardTool["status"] = result ? (result.isError ? "error" : "done") : notRun ? "error" : "running";
  const webCardTool = useMemo<WebCardTool>(() => ({
    toolCallId: block.toolCallId,
    name: block.toolName,
    args: block.input,
    status: webCardStatus,
    ...(result ? { result: { content: result.content, details: result.details } } : {}),
  }), [block.toolCallId, block.toolName, block.input, webCardStatus, result]);
  const resultDiff = result && !result.isError ? getResultDiff(result) : null;
  // A call that names no file (an anchor-addressed edit) is labelled with the
  // one file its result's patch changed, the path its TUI renderer shows.
  const resultDiffText = resultDiff?.text;
  const resultPatchPath = useMemo(() => singlePatchPath(resultDiffText), [resultDiffText]);
  const isPatch = isApplyPatchToolName(block.toolName);
  const isError = Boolean(result?.isError || (isPatch && applyPatchResultHasFailures(result?.details)));
  const linkFiles = Boolean(onOpenFile && !webCard && !notRun && !isError);
  const patchedFiles = useMemo(() => {
    if (!linkFiles || !isPatch || !result) return [];
    return extractTurnWrittenFiles([block], new Map([[block.toolCallId, result]]), cwd);
  }, [linkFiles, isPatch, block, result, cwd]);
  const fileLinkPath = linkFiles && !isPatch ? toolFilePath(block, cwd, resultPatchPath) : null;
  const [detailsOpen, setExpanded] = useState(() => isToolCallExpanded(block.toolCallId));
  const expanded = !fileLinkPath && !patchedFiles.length && detailsOpen;
  const patchFiles = expanded ? getApplyPatchFiles(block, result) : null;
  const toggleExpanded = () => {
    const next = !expanded;
    setToolCallExpanded(block.toolCallId, next);
    setExpanded(next);
  };
  const writtenFileText = expanded ? getWrittenFileText(block) : null;
  const inputStr = expanded ? writtenFileText ?? getToolCallInputText(block) : null;
  const isStreamingInput = block.rawInput !== undefined;
  const isEditTool = isEditToolName(block.toolName);
  // An edit whose arguments are complete and whose result has not arrived yet:
  // the diff its edits make, until the result's own diff replaces it (#1625).
  // A call that will never run (its message aborted or failed) gets none: pi's
  // TUI gives it an error result instead of a preview.
  const editPreviewInput = expanded && isEditTool && !isStreamingInput && !result && !notRun ? block.input : null;
  const editPreview = useMemo(() => {
    const file = editPreviewInput === null ? null : editPreviewFile(editPreviewInput);
    return file ? [file] : null;
  }, [editPreviewInput]);
  const patchLabel = isPatch && !patchedFiles.length
    ? summarizeApplyPatchInput(block)
    : null;
  const toolFields =
    expanded && writtenFileText === null && patchFiles === null
      ? toolFieldsOfInput(isStreamingInput ? parseStreamingJson(block.rawInput) : block.input)
      : null;

  // `server/tool` instead of the registered `mcp__server__tool`, as pi's TUI shows it.
  const mcpLabel = mcpToolLabel(block.toolName, result?.details);

  // Result display
  const resultContent = result?.content ?? [];
  const joinedResultText = expanded && result
    ? resultContent.filter((b): b is { type: "text"; text: string } => b.type === "text").map((b) => b.text).join("\n")
    : null;
  const resultText = mcpLabel && joinedResultText !== null ? prettyMcpResultText(joinedResultText) : joinedResultText;
  const toolCategory = classifyZCodeTool(block.toolName, Boolean(mcpLabel));
  const resultImages = fileLinkPath ? [] : getMessageImages(resultContent);
  const resultIsEmpty = resultText === null ? false : (resultText.trim() === "(no output)" || resultText.trim() === "");
  const subagent = isSubagentToolDetails(result?.details) ? result.details : null;
  const imageUnsupportedBy = readImageUnsupportedModel(block.toolName, result?.details);
  const showWebCard = webCard !== null && !webCardFailed && !isStreamingInput;

  const isToolRunning = !result && !notRun;
  const clockForCall = clock && "startedAt" in clock ? clock : undefined;
  const mcpSidePanel = isMcpSidePanelCall(mcpLabel) && !isError && !notRun;
  const mcpFilePath = mcpSidePanel ? extractMcpToolFilePath(block.input, cwd) : undefined;
  const cardOpen = showWebCard && (expanded || webCard.requestId !== null);
  const planAction = block.input.action === "submit-review" ? "核对计划"
    : block.input.action === "register-doc" ? "保存计划记录"
    : block.input.action === "complete" ? "开始执行计划"
    : block.input.action === "abort" ? "退出计划" : "更新计划";
  const summary = block.toolName === "plan" ? planAction
    : block.toolName === "goal_control" && block.input.action === "complete" ? "核验完成情况"
    : block.toolName === "read" && typeof block.input.path === "string" && /(?:^|\/)\.tmp\/plans\/[^/]+\/[^/]+\.md$/.test(block.input.path) ? "查看计划内容"
    : block.toolName === "goal_control" ? (block.input.action === "create" ? "设定目标" : "核对目标")
    : mcpLabel || block.toolName.startsWith("mcp__") ? toolActivity([{
      name: mcpLabel ? `mcp__${mcpLabel.server}__${mcpLabel.tool}` : block.toolName,
    }]) : null;
  const rawPreviewText = summary || mcpSidePanel ? ""
    : fileLinkPath ? getFileName(fileLinkPath)
    : isStreamingInput ? t("chat.generatingToolInput")
    : patchLabel ?? toolInputPreview(block.input, resultPatchPath, block.toolName);
  const previewText = !isStreamingInput && ["inspect", "edit", "write", "browse"].includes(toolCategory)
    ? simplifyProcessPath(rawPreviewText, cwd) : rawPreviewText;
  const useMonoPreview = !fileLinkPath && (toolCategory === "edit" || toolCategory === "write");
  const actionVerb = summary ? `${isToolRunning && !summary.startsWith("正在") ? "正在" : ""}${summary}` : toolCategory === "inspect"
        ? (isToolRunning ? "正在查阅" : "查阅")
        : toolCategory === "search"
          ? (isToolRunning ? "正在搜索" : "搜索")
          : toolCategory === "browse"
            ? (isToolRunning ? "正在浏览" : "浏览")
            : toolCategory === "write"
              ? (isToolRunning ? "正在写入" : "写入")
              : toolCategory === "edit"
                ? (isToolRunning ? "正在修改" : "修改")
                : toolCategory === "skill"
                  ? "技能"
                  : toolCategory === "subagent"
                    ? (isToolRunning ? "正在运行子代理" : "子代理")
                    : block.toolName;

  if (patchedFiles.length && onOpenFile) {
    return (
      <div className="uwork-process-step-enter" style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", minWidth: 0 }}>
        {patchedFiles.map(({ filePath }) => (
          <button key={filePath} type="button" className="uwork-process-row" aria-description={filePath} onClick={() => onOpenFile(filePath)}>
            <span className="uwork-process-icon" aria-hidden="true"><ZCodeToolIcon category="edit" /></span>
            <span className="uwork-process-label">修改</span>
            <span className="uwork-process-meta uwork-process-file">{getFileName(filePath)}</span>
          </button>
        ))}
      </div>
    );
  }

  if (!webCard && (toolCategory === "browse" || toolCategory === "search")) {
    const browsing = toolCategory === "browse";
    const { path, pattern, query, queries, glob } = block.input;
    const folder = typeof path === "string" && path.trim() ? simplifyProcessPath(path, cwd) : ".";
    const scope = folder === "." || folder === "./" ? "当前目录" : folder;
    const term = toolInputPreview({ pattern, query, queries, glob });
    const first = result?.content[0];
    const output = first?.type === "text" ? first.text : "";
    const empty = browsing ? output === "(empty directory)" : output === "No matches found" || output === "No files found matching pattern";
    const emptyText = browsing ? "空目录" : "无匹配";
    const status = isError ? "失败" : notRun && !result ? "未执行" : empty ? emptyText : "";
    const body = !expanded ? null : empty ? emptyText : resultText && !resultIsEmpty ? stripAnsi(resultText)
      : isToolRunning ? (browsing ? "正在读取目录…" : "正在搜索…")
      : status || (resultImages.length ? null : t("i18n.noOutput"));
    return (
      <div className="uwork-process-step-enter" style={{ minWidth: 0 }}>
        <button type="button" className="uwork-process-row uwork-query-status" aria-expanded={expanded} onClick={toggleExpanded}>
          <span className="uwork-process-icon" aria-hidden="true">
            <ZCodeToolIcon category={toolCategory} running={isToolRunning} />
          </span>
          <span className={`uwork-process-label${isToolRunning ? " uwork-shimmer-text" : ""}`}>
            {isToolRunning ? "正在" : ""}{browsing ? "浏览" : "搜索"}
          </span>
          <span className="uwork-process-meta" title={browsing && typeof path === "string" ? path : term || undefined}>
            {browsing ? scope : term}
          </span>
          {!browsing && folder !== "." && folder !== "./" && <span className="uwork-process-meta" title={String(path)}>在 {scope} 中</span>}
          {status && <span className="uwork-process-label" style={isError ? { color: "var(--danger)" } : undefined}>{status}</span>}
          {clockForCall && <ToolClockTime clock={clockForCall} />}
          <ProcessChevron expanded={expanded} />
        </button>
        <ProcessDisclosure open={expanded}>
          <div className="uwork-process-expanded-body uwork-query-results" style={{
            ...processBodyStyle,
            color: isError ? "var(--danger)" : "var(--text-muted)",
            fontFamily: "var(--font-mono)",
            maxHeight: "min(360px, 45vh)",
            overflow: "auto",
          }}>
            {body}
            {resultImages.length > 0 && <ResultImages images={resultImages} isError={isError} />}
          </div>
        </ProcessDisclosure>
      </div>
    );
  }

  const handleOpenMcpSideCard = () => {
    if (!mcpLabel) return;
    if (onOpenPluginByServer) {
      onOpenPluginByServer(mcpLabel.server, mcpFilePath);
    } else if (mcpFilePath && onOpenFile) {
      onOpenFile(mcpFilePath);
    }
  };

  return (
    <div className="uwork-process-step-enter" style={{ minWidth: 0 }}>
    <div
      style={cardOpen ? {
        borderRadius: 10,
        overflow: "hidden",
        fontSize: 12.5,
        border: isError ? "1px solid color-mix(in srgb, var(--danger) 45%, var(--border))" : "1px solid var(--border)",
        background: "var(--bg)",
      } : {
        minWidth: 0,
      }}
    >
      {/* ── Tool call header: borderless ZCode process row when collapsed ── */}
      <div style={{ display: "flex", alignItems: "center", minWidth: 0 }}>
        <button
          type="button"
          className={cardOpen ? undefined : `uwork-process-row${isToolRunning ? " is-running" : ""}`}
          onClick={fileLinkPath && onOpenFile ? () => {
            const line = toolCategory === "inspect" ? block.input.offset
              : toolCategory === "edit" && isRecord(result?.details) ? result.details.firstChangedLine : undefined;
            const target = typeof line === "number" && Number.isSafeInteger(line) && line > 0
              ? { lines: { start: line, end: line } } : undefined;
            onOpenFile(fileLinkPath, target);
          } : toggleExpanded}
          aria-description={fileLinkPath && !summary ? fileLinkPath : undefined}
          aria-expanded={fileLinkPath ? undefined : expanded || cardOpen}
          style={cardOpen ? {
            display: "flex",
            alignItems: "center",
            gap: 8,
            flex: 1,
            minWidth: 0,
            padding: "8px 12px",
            background: "color-mix(in srgb, var(--text) 2.5%, transparent)",
            border: "none",
            color: "var(--text)",
            cursor: "pointer",
            fontSize: 13,
            textAlign: "left",
          } : undefined}
        >
          <span className="uwork-process-icon" aria-hidden="true">
            {block.toolName === "plan" && !isError && !isToolRunning ? <GoalIcon mode="plan"/>
              : <ZCodeToolIcon category={toolCategory} running={isToolRunning} />}
          </span>
          <span
            title={mcpLabel ? block.toolName : undefined}
            className={`uwork-process-label${isToolRunning ? " uwork-shimmer-text" : ""}`}
            style={{ ...(isError ? { color: "var(--danger)" } : {}),
              ...(summary ? { flexShrink: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } : {}) }}
          >
            {actionVerb}
          </span>
          {previewText && (
            <span
              title={!fileLinkPath && rawPreviewText && rawPreviewText !== previewText ? rawPreviewText : undefined}
              className={`uwork-process-meta${useMonoPreview ? " is-mono" : ""}${fileLinkPath ? " uwork-process-file" : ""}`}
            >
              {previewText}
            </span>
          )}
          {clockForCall && <ToolClockTime clock={clockForCall} />}
          {!mcpSidePanel && !fileLinkPath && (
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="uwork-process-chevron"
              style={{
                transform: expanded ? "rotate(90deg)" : "none",
              }}
              aria-hidden="true"
            >
              <polyline points="9 18 15 12 9 6" />
            </svg>
          )}
        </button>
        {subagent && onOpenSubagent && (
          <button
            type="button"
            onClick={() => onOpenSubagent(subagent.sessionId, subagent.description || subagent.profile)}
            title={t("subagent.openTab")}
            aria-label={t("subagent.openTab")}
            style={{ width: 32, display: "grid", placeItems: "center", border: "none", borderLeft: "1px solid var(--border)", background: "none", color: "var(--text-muted)", cursor: "pointer", flexShrink: 0 }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="7" width="14" height="11" rx="2" /><path d="M9 11h.01M15 11h.01M9 15h6M12 7V4M10 4h4" /></svg>
          </button>
        )}
      </div>

      {/* ── A web plugin's card: shown expanded, and always while it waits on an answer ── */}
      {showWebCard && (expanded || webCard.requestId !== null) && (
        <div style={{ borderTop: isError ? "1px solid rgba(248,113,113,0.25)" : "1px solid rgba(34,197,94,0.2)", background: "var(--bg)" }}>
          <PanelErrorBoundary area="plugin-tool-card" label="插件卡片">
            <PluginToolCard
              sessionId={webCard.sessionId}
              cwd={webCard.cwd}
              tool={webCardTool}
              requestId={webCard.requestId}
              onAnswer={webCard.answer}
              onFallBack={webCard.fallBack}
              onFailed={onWebCardFailed}
            />
          </PanelErrorBoundary>
        </div>
      )}

      {!showWebCard && (<>
      <ProcessDisclosure open={expanded}>
      {/* ── Expanded: input args (only when no richer view exists) ── */}
      {expanded && (isStreamingInput || !isEditTool || (!result && !notRun && !editPreview)) && !patchFiles && (
        toolFields ? (
          <div
            style={{
              padding: "6px 10px 8px",
              background: "var(--bg-subtle)",
              borderTop: isError ? "1px solid rgba(248,113,113,0.25)" : "1px solid rgba(34,197,94,0.2)",
            }}
          >
            <ToolFieldRows fields={toolFields} />
          </div>
        ) : (
          <pre
            style={{
              margin: 0,
              padding: "8px 10px",
              color: "var(--text-muted)",
              fontSize: "calc(12px + var(--chat-font-size-offset, 0px))",
              lineHeight: 1.5,
              overflow: "auto",
              background: "var(--bg-subtle)",
              borderTop: isError ? "1px solid rgba(248,113,113,0.25)" : "1px solid rgba(34,197,94,0.2)",
              whiteSpace: "pre-wrap",
              wordBreak: "break-all",
            }}
          >
            {inputStr}
          </pre>
        )
      )}

      </ProcessDisclosure>
      {/* ── Result images — always visible, independent of the collapsed details ── */}
      {resultImages.length > 0 && <ResultImages images={resultImages} isError={isError} />}

      {/* ── The model saw a placeholder for the image above: shown collapsed too, as pi's TUI does ── */}
      {imageUnsupportedBy && (
        <div
          data-image-unsupported-notice
          style={{
            padding: "6px 10px",
            color: TRANSCRIPT_NOTICE_WARNING_COLOR,
            fontSize: "calc(12px + var(--chat-font-size-offset, 0px))",
            lineHeight: 1.5,
            background: "var(--bg)",
            borderTop: "1px solid rgba(34,197,94,0.15)",
          }}
        >
          {t("chat.readImageUnsupported", { model: imageUnsupportedBy })}
        </div>
      )}

      <ProcessDisclosure open={expanded}>
      {/* ── Expanded: a pending edit's diff, from its arguments ── */}
      {editPreview && (
        <div style={{ borderTop: "1px solid rgba(34,197,94,0.15)", background: "var(--bg)" }}>
          <SplitFilesView files={editPreview} />
        </div>
      )}

      {/* ── Expanded: applied-patch split diff ── */}
      {expanded && patchFiles && (
        <div style={{ borderTop: "1px solid rgba(34,197,94,0.15)", background: "var(--bg)" }}>
          <SplitFilesView files={patchFiles} />
        </div>
      )}

      {/* ── Paired result — only shown when expanded ── */}
      {expanded && result && patchFiles && isError && (
        <PairedResult
          text={resultText ?? ""}
          isEmpty={resultIsEmpty}
          isError={isError}
        />
      )}
      {expanded && result && !patchFiles && (
        resultDiff ? (
          <PairedDiffResult
            diff={resultDiff}
          />
        ) : (!resultIsEmpty || resultImages.length === 0) && (
          <PairedResult
            text={resultText ?? ""}
            isEmpty={resultIsEmpty}
            isError={isError}
          />
        )
      )}
      </ProcessDisclosure>
      </>)}
    </div>
    {mcpSidePanel && mcpLabel && (
      <div className="uwork-mcp-sidecard">
        <div className="uwork-mcp-sidecard-left">
          <ZCodeMcpAppIcon serverName={mcpLabel.server} size={38} />
          <div className="uwork-mcp-sidecard-info">
            <div className="uwork-mcp-sidecard-title">{mcpLabel.server}</div>
          </div>
        </div>
        {(onOpenPluginByServer || (mcpFilePath && onOpenFile)) && (
          <button
            type="button"
            className="uwork-mcp-sidecard-btn"
            onClick={handleOpenMcpSideCard}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect width="18" height="18" x="3" y="3" rx="2" />
              <path d="M9 3v18" />
              <path d="m16 15-3-3 3-3" />
            </svg>
            <span>打开</span>
          </button>
        )}
      </div>
    )}
    </div>
  );
}

interface ResultDiff {
  text: string;
}

function PairedDiffResult({ diff }: {
  diff: ResultDiff;
}) {
  return (
    <div
      style={{
        borderTop: "1px solid rgba(34,197,94,0.15)",
        background: "var(--bg)",
      }}
    >
      <SplitPatchView text={diff.text} />
    </div>
  );
}

function SplitPatchView({ text }: { text: string }) {
  const files = useMemo(() => parseUnifiedPatch(text), [text]);
  if (!files) return <PatchTextView text={text} />;
  return <SplitFilesView files={files} />;
}

/** Two code columns side by side, or one column of patch lines. */
export type PatchDiffLayout = "split" | "stacked";

/**
 * The patch as the viewport can show it. Two columns need two code columns side
 * by side, which a phone does not have: there the same rows read as one column
 * — a removed line above the line that replaces it, each with its own number —
 * the way the file viewer's diff has always been drawn. See `unifiedDiffLines()`.
 */
function SplitFilesView({ files }: { files: SplitDiffFile[] }) {
  const layout: PatchDiffLayout = useIsMobile() ? "stacked" : "split";
  return <PatchDiffFiles files={files} layout={layout} />;
}

export function PatchDiffFiles({ files, layout }: { files: SplitDiffFile[]; layout: PatchDiffLayout }) {
  const { t } = useI18n();
  const showFileHeaders = files.length > 1;

  return (
    <div style={{ maxHeight: 560, overflowY: "auto", overflowX: "hidden", background: "var(--bg)" }}>
      {files.map((file, fileIndex) => (
        <div
          key={fileIndex}
          style={{
            minWidth: 0,
            borderTop: fileIndex === 0 ? "none" : "1px solid var(--border)",
            fontFamily: "var(--font-mono)",
            fontWeight: "var(--font-mono-weight)",
            fontSize: "calc(12px + var(--chat-font-size-offset, 0px))",
            lineHeight: 1.55,
          }}
        >
          {showFileHeaders && layout === "split" && (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
                position: "sticky",
                top: 0,
                zIndex: 1,
                background: "var(--bg-panel)",
                borderBottom: "1px solid var(--border)",
              }}
            >
               <SplitDiffHeader title={file.oldPath || t("i18n.before")} side="left" />
               <SplitDiffHeader title={file.newPath || t("i18n.after")} side="right" />
            </div>
          )}

          {showFileHeaders && layout === "stacked" && stackedFilePath(file) && (
            <div
              title={stackedFilePath(file)}
              style={{
                position: "sticky",
                top: 0,
                zIndex: 1,
                padding: "5px 10px",
                color: "var(--text-dim)",
                background: "var(--bg-panel)",
                borderBottom: "1px solid var(--border)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {stackedFilePath(file)}
            </div>
          )}

          {layout === "split" && (
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)" }}>
            {file.rows.map((row, rowIndex) => {
              if (row.type === "hunk") {
                return null;
              }
              if (row.type === "gap") {
                return <DiffGapRow key={rowIndex} gap={row} />;
              }

              return (
                <div key={rowIndex} style={{ display: "contents" }}>
                  <SplitDiffCellView cell={row.left} side="left" />
                  <SplitDiffCellView cell={row.right} side="right" />
                </div>
              );
            })}
          </div>
          )}

          {layout === "stacked" && unifiedDiffLines(file).map((line, lineIndex) => (
            line.type === "gap"
              ? <DiffGapRow key={lineIndex} gap={line} />
              : <StackedDiffLineView key={lineIndex} line={line} />
          ))}
        </div>
      ))}
    </div>
  );
}

/** Unchanged lines the patch leaves out between two hunks, across the whole width. */
function DiffGapRow({ gap }: { gap: SplitDiffGap }) {
  const { t } = useI18n();
  return (
    <div
      style={{
        gridColumn: "1 / -1",
        padding: "0 10px",
        color: "var(--text-dim)",
        background: "var(--bg-panel)",
        borderTop: "1px solid var(--border)",
        borderBottom: "1px solid var(--border)",
        userSelect: "none",
      }}
    >
      {gap.count === null ? "⋯" : `⋯ ${diffGapLabel(gap.count, t)}`}
    </div>
  );
}

/** The file a stacked section is named for: the new path, the one that survives, unless the file was deleted. */
function stackedFilePath(file: SplitDiffFile): string {
  if (file.newPath && file.newPath !== "/dev/null") return file.newPath;
  return file.oldPath || file.newPath || "";
}

function StackedDiffLineView({ line }: { line: UnifiedDiffLine }) {
  return (
    <SplitDiffCellView
      side="right"
      cell={{
        // One gutter, so a removed line keeps the old number and everything else the new one.
        lineNo: line.type === "removed" ? line.oldLineNo : line.newLineNo,
        text: line.text,
        type: line.type,
      }}
    />
  );
}

function SplitDiffHeader({ title, side }: { title: string; side: "left" | "right" }) {
  return (
    <div
      title={title}
      style={{
        padding: "5px 10px",
        color: "var(--text-dim)",
        borderRight: side === "left" ? "1px solid var(--border)" : "none",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
      }}
    >
      {title}
    </div>
  );
}

function SplitDiffCellView({ cell, side }: { cell: SplitDiffCell; side: "left" | "right" }) {
  const bg =
    cell.type === "added"
      ? "var(--diff-added-bg)"
      : cell.type === "removed"
      ? "var(--diff-removed-bg)"
      : cell.type === "empty"
      ? "var(--bg-subtle)"
      : "transparent";
  const marker =
    cell.type === "added" ? "+" : cell.type === "removed" ? "-" : " ";
  const markerColor =
    cell.type === "added" ? "var(--success)" : cell.type === "removed" ? "var(--danger)" : "var(--text-dim)";

  return (
    <div
      style={{
        display: "flex",
        minWidth: 0,
        background: bg,
        borderRight: side === "left" ? "1px solid var(--border)" : "none",
      }}
    >
      <span
        style={{
          width: 42,
          padding: "0 6px",
          textAlign: "right",
          color: "var(--text-dim)",
          userSelect: "none",
          background: "var(--bg-panel)",
          borderRight: "1px solid var(--border)",
          flexShrink: 0,
        }}
      >
        {cell.lineNo ?? ""}
      </span>
      <span
        style={{
          width: 18,
          padding: "0 5px",
          color: markerColor,
          userSelect: "none",
          fontWeight: cell.type === "context" || cell.type === "empty" ? 400 : 700,
          flexShrink: 0,
        }}
      >
        {marker}
      </span>
      <span
        style={{
          flex: 1,
          minWidth: 0,
          padding: "0 10px 0 0",
          color: cell.type === "empty" ? "var(--text-dim)" : "var(--text)",
          whiteSpace: "pre-wrap",
          overflowWrap: "anywhere",
        }}
      >
        {cell.text || "\u00a0"}
      </span>
    </div>
  );
}

function PatchTextView({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);

  return (
    <div style={{ maxHeight: 520, overflowY: "auto", overflowX: "hidden", fontFamily: "var(--font-mono)", fontWeight: "var(--font-mono-weight)", fontSize: "calc(12px + var(--chat-font-size-offset, 0px))", lineHeight: 1.55, minWidth: 0 }}>
      {lines.map((line, i) => {
        const kind =
          line.startsWith("@@") ? "hunk" :
          line.startsWith("+") && !line.startsWith("+++") ? "added" :
          line.startsWith("-") && !line.startsWith("---") ? "removed" :
          "context";
        const bg =
          kind === "added" ? "var(--diff-added-bg)" :
          kind === "removed" ? "var(--diff-removed-bg)" :
          kind === "hunk" ? "rgba(96,165,250,0.12)" :
          "transparent";
        const color =
          kind === "added" ? "var(--success)" :
          kind === "removed" ? "var(--danger)" :
          kind === "hunk" ? "var(--accent)" :
          "var(--text)";

        return (
          <div
            key={i}
            style={{
              display: "flex",
              background: bg,
              borderLeft: kind === "added"
                ? "3px solid var(--success)"
                : kind === "removed"
                ? "3px solid var(--danger)"
                : kind === "hunk"
                ? "3px solid var(--accent)"
                : "3px solid transparent",
            }}
          >
            <span
              style={{
                width: 48,
                padding: "0 8px",
                color: "var(--text-dim)",
                background: "var(--bg-panel)",
                borderRight: "1px solid var(--border)",
                textAlign: "right",
                userSelect: "none",
                flexShrink: 0,
              }}
            >
              {i + 1}
            </span>
            <span style={{ padding: "0 10px", whiteSpace: "pre-wrap", overflowWrap: "anywhere", color }}>
              {line || "\u00a0"}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Split diff rows for an apply_patch-style tool call.
 *
 * Prefers parsing the V4A patch document from the call input. The extension's
 * applied result preview contains the complete old/new file with unchanged
 * lines, so it is only used as a fallback when the call input is unavailable.
 * A single call may contain several file operations — each becomes its own
 * file section.
 */
function getApplyPatchFiles(block: ToolCallContent, result?: ToolResultMessage): SplitDiffFile[] | null {
  if (!isApplyPatchToolName(block.toolName)) return null;

  const fromInput = parseApplyPatchInput(getApplyPatchInputText(block.input, block.rawInput));
  if (fromInput) return fromInput;

  const details = result && !result.isError ? (result as ToolResultMessage & { details?: unknown }).details : undefined;
  if (isRecord(details)) {
    const fromPreview = applyPatchPreviewToFiles(details.preview);
    if (fromPreview) return fromPreview;
  }

  return null;
}

/** Header label listing the files targeted by an apply_patch call. */
function summarizeApplyPatchInput(block: ToolCallContent): string | null {
  const paths = extractApplyPatchPaths(getApplyPatchInputText(block.input, block.rawInput));
  if (paths.length === 0) return null;
  return paths.join(", ").slice(0, 120);
}

function getResultDiff(result: ToolResultMessage): ResultDiff | null {
  const details = (result as ToolResultMessage & { details?: unknown }).details;
  if (!isRecord(details)) return null;

  const patch = typeof details.patch === "string" ? details.patch : null;
  if (patch) return { text: patch };

  const diff = typeof details.diff === "string" ? details.diff : null;
  if (diff) return { text: diff };

  return null;
}

/** The file a result's patch changed, when it changed exactly one. */
function singlePatchPath(text: string | undefined): string | null {
  if (!text) return null;
  const files = parseUnifiedPatch(text);
  return files?.length === 1 ? stackedFilePath(files[0]) || null : null;
}

/**
 * The model a `read` result says saw a placeholder instead of its image. pi 1.6 keeps this out of the
 * content the model gets and records it in `details.imageUnsupportedByModel` (#12131); its TUI read
 * renderer draws it under the card, collapsed or not.
 */
export function readImageUnsupportedModel(toolName: string, details: unknown): string | null {
  if (toolName !== "read" || !isRecord(details)) return null;
  const model = details.imageUnsupportedByModel;
  return typeof model === "string" && model !== "" ? model : null;
}

function ResultImages({ images, isError }: { images: ImageContent[]; isError: boolean }) {
  return (
    <div
      style={{
        display: "flex",
        gap: 8,
        flexWrap: "wrap",
        padding: "10px",
        background: "var(--bg)",
        borderTop: `1px solid ${isError ? "rgba(248,113,113,0.3)" : "rgba(34,197,94,0.15)"}`,
      }}
    >
      {images.map((image, index) => {
        const src = imageSrc(image);
        if (!src) return null;
        return (
          <ImagePreview
            key={`${src}-${index}`}
            src={src}
            style={{ maxWidth: "100%" }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src}
              alt=""
              loading="lazy"
              style={{
                display: "block",
                maxWidth: "min(100%, 720px)",
                maxHeight: 520,
                borderRadius: 6,
                objectFit: "contain",
                border: "1px solid var(--border)",
              }}
            />
          </ImagePreview>
        );
      })}
    </div>
  );
}

function PairedResult({ text, isEmpty, isError }: {
  text: string;
  isEmpty: boolean;
  isError: boolean;
}) {
  const { t } = useI18n();
  return (
    <div
      style={{
        borderTop: `1px solid ${isError ? "rgba(248,113,113,0.3)" : "rgba(34,197,94,0.15)"}`,
        background: isError ? "rgba(248,113,113,0.04)" : "var(--bg-subtle)",
      }}
    >
      <pre
        style={{
          margin: 0,
          padding: "8px 10px",
          color: isError ? "var(--danger)" : (isEmpty ? "var(--text-dim)" : "var(--text-muted)"),
          fontSize: "calc(12px + var(--chat-font-size-offset, 0px))",
          lineHeight: 1.5,
          overflow: "auto",
          maxHeight: 400,
          background: "var(--bg)",
          whiteSpace: "pre-wrap",
          wordBreak: "break-all",
          fontStyle: isEmpty ? "italic" : "normal",
          opacity: isEmpty ? 0.6 : 1,
        }}
      >
        {isEmpty ? t("i18n.noOutput") : text}
      </pre>
    </div>
  );
}

function CompactionMessageView({ message }: { message: CustomMessage }) {
  const { t } = useI18n();
  // Collapsed by default, as in pi's TUI: a summary can run to pages.
  const [expanded, setExpanded] = useState(false);
  const summary = getMessageText(message.content);
  const time = formatTime(message.timestamp);
  const tokensBefore = (message.details as { tokensBefore?: unknown } | undefined)?.tokensBefore;
  const costNotice = getTranscriptNotices(message).find((notice) => notice.kind === "summary_cost" && notice.source === "compaction");

  return (
    <div className="compaction-message">
      <button
        type="button"
        aria-expanded={expanded}
        title={expanded ? t("i18n.collapse") : t("i18n.expand")}
        className="compaction-toggle"
        onClick={() => setExpanded((v) => !v)}
      >
        <ProcessChevron expanded={expanded} />
        <span className="compaction-labels">
          <span>{t("i18n.conversationCompacted")}</span>
          {typeof tokensBefore === "number" && Number.isFinite(tokensBefore) && (
            <span className="compaction-count">
              {t("i18n.compactedFromTokens", { tokens: tokensBefore.toLocaleString() })}
            </span>
          )}
          {costNotice && (
            <span style={{ color: TRANSCRIPT_NOTICE_WARNING_COLOR }}>{transcriptNoticeText(t, costNotice)}</span>
          )}
        </span>
        <span className="compaction-rule" aria-hidden="true" />
        {time && <span className="compaction-time">{time}</span>}
      </button>
      <ProcessDisclosure open={expanded}>
        <CompactionSummaryDetails summary={summary} />
      </ProcessDisclosure>
    </div>
  );
}

export function CompactionSummaryDetails({ summary }: { summary: string }) {
  const { t } = useI18n();
  const parsedSummary = useMemo(() => parseCompactionSummary(summary), [summary]);

  return (
    <div className="compaction-summary">
      {parsedSummary.body ? (
        <MarkdownBody className="markdown-compaction-message">{parsedSummary.body}</MarkdownBody>
      ) : (
         <span style={{ color: "var(--text-dim)", fontSize: 12 }}>{t("i18n.noSummary")}</span>
      )}
      <CompactionFileMetadata readFiles={parsedSummary.readFiles} modifiedFiles={parsedSummary.modifiedFiles} />
    </div>
  );
}

function CompactionFileMetadata({ readFiles, modifiedFiles }: { readFiles: string[]; modifiedFiles: string[] }) {
  const { t } = useI18n();
  const total = readFiles.length + modifiedFiles.length;
  if (total === 0) return null;

  const parts = [];
  if (readFiles.length > 0) parts.push(`${readFiles.length} read`);
  if (modifiedFiles.length > 0) parts.push(`${modifiedFiles.length} modified`);

  return (
    <details className="compaction-file-details">
       <summary>{t("i18n.fileContext", { details: parts.join(", ") })}</summary>
       {modifiedFiles.length > 0 && <CompactionFileList title={t("i18n.modifiedFiles")} files={modifiedFiles} />}
       {readFiles.length > 0 && <CompactionFileList title={t("i18n.readFiles")} files={readFiles} />}
    </details>
  );
}

function CompactionFileList({ title, files }: { title: string; files: string[] }) {
  return (
    <div className="compaction-file-section">
      <div className="compaction-file-title">{title}</div>
      <ul className="compaction-file-list">
        {files.map((file) => (
          <li key={file}>{file}</li>
        ))}
      </ul>
    </div>
  );
}

function CustomMessageView({ message, cwd, onOpenFile }: { message: CustomMessage; cwd?: string; onOpenFile?: (filePath: string, target?: FileLinkTarget) => void }) {
  const { t } = useI18n();
  // Expanded by default: pi's TUI always draws a displayed custom message in full.
  const [contentExpanded, setContentExpanded] = useState(true);
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const [hovered, setHovered] = useState(false);
  const text = getMessageText(message.content);
  const images = getMessageImages(message.content);
  const hasDetails = message.details !== undefined;
  const detailsText = hasDetails ? safeJson(message.details) : "";
  const title = formatCustomType(message.customType);
  const time = formatTime(message.timestamp);
  const copyTarget = text || detailsText;

  return (
    <div
      style={{ marginBottom: 16 }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div
        style={{
          border: "1px solid var(--border)",
          borderRadius: 8,
          overflow: "hidden",
          background: "var(--bg)",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "7px 10px",
            borderBottom: contentExpanded ? "1px solid var(--border)" : "none",
            background: "var(--bg-panel)",
            color: "var(--text-muted)",
            fontSize: 12,
          }}
        >
          <button
            type="button"
            onClick={() => setContentExpanded((v) => !v)}
            aria-expanded={contentExpanded}
            title={contentExpanded ? t("i18n.collapse") : t("i18n.expand")}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              minWidth: 0,
              flex: 1,
              padding: 0,
              border: "none",
              background: "none",
              color: "inherit",
              cursor: "pointer",
              fontSize: "inherit",
              textAlign: "left",
            }}
          >
            <span style={{ color: "var(--text-muted)", fontFamily: "var(--font-mono)", fontSize: 11, fontWeight: 650, flexShrink: 0 }}>
              {title}
            </span>
            {!contentExpanded && text && (
              <span style={{ color: "var(--text-dim)", fontSize: 11, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>
                {text.slice(0, 300).replace(/\s+/g, " ").trim()}
              </span>
            )}
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="var(--text-dim)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0, marginLeft: "auto", transform: contentExpanded ? "rotate(180deg)" : "none", transition: "transform 0.15s" }}>
              <polyline points="2 3.5 5 6.5 8 3.5" />
            </svg>
          </button>
        </div>

        {contentExpanded && (
          <>
            <div style={{ padding: "6px 9px" }}>
              {images.length > 0 && (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: text ? 8 : 0 }}>
                  {images.map((img, i) => {
                    const src = imageSrc(img);
                    if (!src) return null;
                    return (
                      <ImagePreview key={i} src={src}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={src}
                          alt=""
                          style={{ maxWidth: 240, maxHeight: 240, borderRadius: 6, objectFit: "contain", display: "block", border: "1px solid var(--border)" }}
                        />
                      </ImagePreview>
                    );
                  })}
                </div>
              )}
              {text ? <MarkdownBody className="markdown-custom-message" keepTextLayout cwd={cwd} onOpenFile={onOpenFile}>{text}</MarkdownBody> : <span style={{ color: "var(--text-dim)", fontSize: 12 }}>{t("i18n.noMessage")}</span>}
            </div>

            {hasDetails && detailsExpanded && (
              <pre
                style={{
                  margin: 0,
                  padding: "9px 10px",
                  borderTop: "1px solid var(--border)",
                  background: "var(--bg)",
                  color: "var(--text-muted)",
                  fontSize: "calc(12px + var(--chat-font-size-offset, 0px))",
                  lineHeight: 1.5,
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                  maxHeight: 360,
                  overflow: "auto",
                  fontFamily: "var(--font-mono)",
                }}
              >
                {detailsText}
              </pre>
            )}
          </>
        )}
      </div>

      {/* The row under an assistant reply: Copy on hover, the time at the end. */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4 }}>
        {copyTarget && <MessageCopyButton text={copyTarget} visible={hovered} />}
        {hasDetails && contentExpanded && (
          <button
            type="button"
            onClick={() => setDetailsExpanded((v) => !v)}
            aria-expanded={detailsExpanded}
            style={MESSAGE_ACTION_STYLE}
            onMouseEnter={(e) => { e.currentTarget.style.color = "var(--accent)"; }}
            onMouseLeave={(e) => { e.currentTarget.style.color = "var(--text-dim)"; }}
          >
            {detailsExpanded ? t("i18n.hideDetails") : t("i18n.showDetails")}
          </button>
        )}
        {time && <span style={{ fontSize: 10, color: "var(--text-dim)", marginLeft: "auto", whiteSpace: "nowrap" }}>{time}</span>}
      </div>
    </div>
  );
}

function getMessageText(content: CustomMessage["content"] | UserMessage["content"]): string {
  if (typeof content === "string") return content;
  return content
    .filter((b): b is TextContent => b.type === "text")
    .map((b) => b.text)
    .join("\n");
}

function getMessageImages(content: CustomMessage["content"] | UserMessage["content"]): ImageContent[] {
  if (typeof content === "string") return [];
  return content.filter((b): b is ImageContent => b.type === "image");
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function getToolCallInputText(block: ToolCallContent): string {
  return block.rawInput ?? JSON.stringify(block.input, null, 2);
}

const WRITE_VIEW_KEYS = new Set(["path", "file_path", "content"]);

// A write's file text in place of its JSON: the header already shows the path.
// Streamed input is still incomplete JSON, and any other argument (a mode, a
// title) would vanish from this view, so those calls, and an empty file, keep
// the generic view.
function getWrittenFileText(block: ToolCallContent): string | null {
  if (block.rawInput !== undefined || !isWriteToolName(block.toolName)) return null;
  const { content } = block.input;
  if (typeof content !== "string" || content === "") return null;
  return Object.keys(block.input).every((key) => WRITE_VIEW_KEYS.has(key)) ? content : null;
}

const TOOL_FIELD_LABEL: CSSProperties = {
  padding: "4px 12px 4px 0",
  color: "var(--text-dim)",
  fontSize: "calc(11px + var(--chat-font-size-offset, 0px))",
  whiteSpace: "nowrap",
  verticalAlign: "top",
};

const TOOL_FIELD_VALUE: CSSProperties = {
  padding: "4px 0",
  color: "var(--text-muted)",
  fontSize: "calc(12px + var(--chat-font-size-offset, 0px))",
  fontFamily: "var(--font-mono)",
  overflowWrap: "anywhere",
};

// A value with newlines of its own keeps them, scrolled in place.
const TOOL_FIELD_BLOCK: CSSProperties = {
  margin: 0,
  padding: "8px 10px",
  maxHeight: 260,
  overflow: "auto",
  border: "1px solid var(--border)",
  borderRadius: 6,
  background: "var(--bg)",
  font: "inherit",
  lineHeight: 1.5,
  whiteSpace: "pre-wrap",
};

function ToolFieldRows({ fields }: { fields: ToolField[] }) {
  return (
    <table style={{ borderCollapse: "collapse" }}>
      <tbody>
        {fields.map((field) => (
          <tr key={field.key}>
            <td style={TOOL_FIELD_LABEL}>{field.key}</td>
            <td style={TOOL_FIELD_VALUE}>
              {field.multiline ? <pre style={TOOL_FIELD_BLOCK}>{field.value}</pre> : field.value}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function formatCustomType(type: string): string {
  return type || "extension";
}


function formatUsage(usage: {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: { total: number };
}): StatPart[] {
  // pi's TUI footer: ↑1.2k ↓567 R8.9k W12, with its formatTokens().
  const parts: StatPart[] = [];
  if (usage.input) parts.push({ icon: "up", before: "↑", text: formatNoticeTokens(usage.input) });
  if (usage.output) parts.push({ icon: "down", before: "↓", text: formatNoticeTokens(usage.output) });
  if (usage.cacheRead) parts.push({ text: `R${formatNoticeTokens(usage.cacheRead)}` });
  if (usage.cacheWrite) parts.push({ text: `W${formatNoticeTokens(usage.cacheWrite)}` });
  if (usage.cost?.total) parts.push({ text: `$${usage.cost.total.toFixed(4)}` });
  return parts;
}

// "took 12s" as a clock and "12s": the words around the time stay as hidden
// text, wherever the language puts them.
function formatDurationPart(label: string, time: string): StatPart {
  const index = label.indexOf(time);
  if (index < 0) return { text: label };
  return { icon: "clock", before: label.slice(0, index), text: time, after: label.slice(index + time.length) };
}

/** One count of the stats line; `before`/`after` are copied and read aloud, not shown. */
interface StatPart {
  text: string;
  icon?: "up" | "down" | "clock";
  before?: string;
  after?: string;
}

const STAT_ICON_PATHS = {
  up: "M6 10.5V1.5M2.5 5 6 1.5 9.5 5",
  down: "M6 1.5v9M2.5 7 6 10.5 9.5 7",
  clock: "M6 1.25a4.75 4.75 0 1 0 0 9.5 4.75 4.75 0 1 0 0-9.5M6 3.5V6l1.75 1",
};

// Unseen but still text: font-size 0 stays in a copied selection, where a
// zero-width overflow box drops it and sr-only's absolute box adds a line break.
const HIDDEN_STAT_TEXT: CSSProperties = { fontSize: 0 };

// ↑ and ↓ come from whatever font has them: Segoe UI or a CJK fallback on
// Windows draws them small, heavy or off the baseline. The icons are drawn
// here instead; their text stays, zero-width, for copying and screen readers.
// Everything stays inline: a block or flex box would copy as a line break
// between the icon and its count.
function UsagePart({ part }: { part: StatPart }) {
  if (!part.icon) return <span>{part.text}</span>;
  return (
    <span>
      {part.before && <span style={HIDDEN_STAT_TEXT}>{part.before}</span>}
      <svg
        width={part.icon === "clock" ? 10 : 9}
        height={part.icon === "clock" ? 10 : 9}
        viewBox="0 0 12 12"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
        style={{ display: "inline", verticalAlign: part.icon === "clock" ? "-0.1em" : "-0.05em", marginRight: part.icon === "clock" ? 3 : 1 }}
      >
        <path d={STAT_ICON_PATHS[part.icon]} />
      </svg>
      {part.text}
      {part.after && <span style={HIDDEN_STAT_TEXT}>{part.after}</span>}
    </span>
  );
}

function BashExecutionView({ message }: { message: BashExecutionMessage }) {
  const running = message.exitCode === undefined && !message.cancelled && !message.output;
  return (
    <div style={{ marginBottom: 6 }}>
      <CommandStatus command={message.command} output={message.output} id={message.timestamp ? `bash-${message.timestamp}` : undefined}
        label={message.cancelled ? "已取消命令" : "执行命令"} running={running}
        failed={!message.cancelled && message.exitCode !== undefined && message.exitCode !== 0} />
    </div>
  );
}
