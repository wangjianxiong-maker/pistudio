"use client";
import { WorkProgress } from "./GoalMarker";
import { PlanPreview, usePlanText } from "./PlanPreview";
import { displayPlanMessage, planHistory, workProgress } from "@/lib/goal-progress";
import type { Translate } from "@/lib/i18n/types";
import { registerAbortHandler } from "@/hooks/useKeyboardShortcuts";
import { isHiddenRelation, SIDE_BOUNDARY_MESSAGE_TYPE } from "@/lib/session-family";
import Image from "next/image";
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type {
  AgentMessage,
  AssistantContentBlock,
  AssistantMessage,
  BashExecutionMessage,
  BlockingExtensionUiRequest,
  ExtensionUiRequest,
  SessionInfo,
  SessionTreeNode,
  ToolCallContent,
  ToolResultMessage,
  UserMessage,
} from "@/lib/types";
import type { FileLinkTarget } from "@/lib/file-links";
import { normalizeCustomPanelLines, stripAnsi } from "@/lib/ansi";
import { splitNoticeLinks, splitNoticeText } from "@/lib/notice-text";
import { EXTENSION_DIALOG_BASE_WIDTH, fitExtensionDialogWidth } from "@/lib/extension-dialog-fit";
import { applyTerminalModifiers, terminalExtraKeySequence, type TerminalExtraKey } from "@/lib/terminal-extra-keys";
import {
  collapsesProcessDetails,
  countToolCallBlocks,
  getDisplayableAssistantBlocks,
  getTurnAnchors,
  hasAssistantAnswer,
  hasTurnRef,
  isHiddenCustomMessage,
  splitFinalAssistantBlocks,
  sumCost,
} from "@/lib/message-display";
import { checkAnswerFile, matchesTurn } from "./answer-files";
import { collectTurnDisplayFiles, type WrittenFile } from "@/lib/turn-written-files";
import { getFinalAnswerViews, keepWrittenFiles, type FinalAnswerViews } from "@/lib/turn-views";
import { formatTurnDuration, getTurnDurationMs, recordedMs } from "@/lib/turn-duration";
import type { DroppedItem } from "@/lib/file-upload-client";
import { attachFilesToChat, dropIntoChat, uploadPendingFiles, type ChatDropTarget } from "@/lib/chat-drop";
import type { SessionReferenceTarget } from "@/lib/session-reference-target";
import { CommandStatus, ProcessDisclosure, LiveProcessGroup, MessageView } from "./MessageView";
import { canGroupTool, processRuns, recoveredReads, splitAssistantBlockMessage } from "@/lib/process-steps";
import { MarkdownBody } from "./MarkdownBody";
import { WorkingLoader } from "./WorkingLoader";
import { ChatInput, type ChatInputHandle } from "./ChatInput";
import { PanelErrorBoundary } from "./PanelErrorBoundary";
import { getUserMessageDraftImages, getUserMessageText } from "@/lib/composer-images";
import { DirectoryPicker } from "./DirectoryPicker";
import { ChatMinimap, useMessageRefs } from "./ChatMinimap";
import { QuoteSelectionPopover } from "./QuoteSelectionPopover";
import { ExtensionStatusBar } from "./ExtensionStatusBar";
import { AnsiText } from "./AnsiText";
import { TerminalExtraKeys, useTerminalExtraKeysVisible, useTerminalModifiers } from "./TerminalExtraKeys";
import { CustomUiKeyInput } from "./CustomUiKeyInput";
import { createLongLivedUiFeed, type LongLivedUiFeed } from "@/lib/long-lived-ui-feed";
import { createChatToolbarFeed, type ChatToolbarFeed } from "@/lib/chat-toolbar-feed";
import { PluginUiCard, showsPluginUiCard } from "./PluginUiCard";
import { useI18n } from "@/hooks/useI18n";
import { phaseLabel } from "@/lib/chat-phase-label";
import { useAgentSession, type UseAgentSessionOptions, type AgentEndInfo, type NewSessionChoices } from "@/hooks/useAgentSession";
import { useTranscriptScroll, type TranscriptScroll } from "@/hooks/useTranscriptScroll";
import type { NoticeItem } from "@/lib/notice-queue";
import { selectHasStreamingContent, selectIsStreaming, selectStreamingMessage, useStreamingSelector } from "@/hooks/useStreamingSelector";
import type { StreamingStore } from "@/lib/streaming-message";
import { streamRateKey } from "@/lib/stream-token-rate";
import { useDragDrop } from "@/hooks/useDragDrop";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useScrollbarVisibility } from "@/hooks/useScrollbarVisibility";
import { TurnWindow } from "./TurnWindow";
import { OfficeSuggestions } from "./OfficeSuggestions";
import type { DebugClientSession } from "@/lib/debug-types";
import type { AppUpdateResponse } from "@/lib/api-types";
import type { ToolEntry } from "@/lib/tool-presets";
import type { SettingsSection } from "@/lib/settings-navigation";
import { getTranscriptNotices, summarizeCacheMisses, type CacheMissSummary } from "@/lib/transcript-notices";
import { cacheMissSummaryText, TRANSCRIPT_NOTICE_WARNING_COLOR, TranscriptNoticeLines } from "@/components/TranscriptNotices";
import { findChatScrollAnchor, type ChatScrollPosition } from "@/lib/chat-scroll-position";
import { claimDoneChime, DONE_CHIME_SAME_EVENT_MS } from "@/lib/done-chime";
import {
  captureScrollDistance,
  forgetRequestedCursor,
  getPromptAnchorSpacerHeight,
  isScrollAtTail,
  loadOlderHistoryPage,
  onHistorySentinel,
  restoreScrollTop,
} from "@/lib/chat-lazy-load";
import { errorMessage } from "@/lib/errors";
import { WebCardContext, type WebCardContextValue } from "@/components/web-card-context";
import { useWebCards } from "@/hooks/useWebCards";

interface Props {
  session: SessionInfo | null;
  searchTarget?: { sessionId: string; entryId: string; blockIndex?: number } | null;
  onSearchTargetHandled?: (target: { sessionId: string; entryId: string }) => void;
  initialScrollPosition?: ChatScrollPosition | null;
  onScrollPositionChange?: (sessionId: string, position: ChatScrollPosition) => void;
  sessionRunning?: boolean;
  newSessionCwd: string | null;
  newSessionDraftKey: string | null;
  /** Shown above the composer while a fresh composer is still empty: where its session starts. */
  newSessionContextBar?: ReactNode;
  agentStrip?: ReactNode;
  /** A fresh composer's model and reasoning picks, carried from the composer it replaces. */
  initialNewSessionChoices?: NewSessionChoices | null;
  onNewSessionChoicesChange?: (choices: NewSessionChoices) => void;
  onLaunchPlugin?: (id: string) => void;
  onOutputFiles?: (sid: string, paths: string[]) => void;
  onAgentEnd?: (end: AgentEndInfo) => void;
  onSessionEnded?: (sessionId: string) => void;
  onMcpAppOpen?: UseAgentSessionOptions["onMcpAppOpen"];
  getActivePanel?: UseAgentSessionOptions["getActivePanel"];
  getActiveDiagram?: UseAgentSessionOptions["getActiveDiagram"];
  onToolEnd?: (toolName: string) => void;
  onAttentionNeeded?: (request: BlockingExtensionUiRequest) => void;
  onSessionCreated?: (session: SessionInfo, sourceDraftKey: string) => void;
  onSessionForked?: (newSessionId: string, session?: SessionInfo) => void;
  /** A subagent's or side chat's tab beside the main chat: the page's global shortcuts stay with the main chat. */
  panel?: boolean;
  quick?: boolean;
  /** `/side`: a side chat was forked from this session; open its tab. */
  onSideSession?: (session: SessionInfo, prompt: string | null) => void;
  modelsRefreshKey?: number;
  chatInputRef?: React.RefObject<ChatInputHandle | null>;
  onComposerReady?: (input: ChatInputHandle, ensureSession: () => Promise<string | null>) => void;
  /**
   * The main chat's side of the page's toolbar (branches, system prompt and tools, session info
   * and usage, the debug panel's reader); null once this chat unmounts.
   */
  onToolbarFeed?: (feed: ChatToolbarFeed | null) => void;
  /**
   * The main chat's long-lived custom UIs (a game a command opened), for the right panel's tabs;
   * null once this chat unmounts. A panel chat keeps its own in the floating extension panel.
   */
  onLongLivedUiFeed?: (feed: LongLivedUiFeed | null) => void;
  onSessionStatsPanelOpen?: () => void;
  /** Opens Settings on a section: a bare `/mcp` that pi's built-in MCP extension owns opens Settings › MCP. */
  onOpenSettings?: (section: SettingsSection) => void;
  onOpenPlanDetail?: (file: string) => void;
  onOpenFile?: (filePath: string, target?: FileLinkTarget) => void;
  /** Files dropped onto the chat were written into the working directory. */
  onFilesUploaded?: () => void;
  onOpenSubagent?: (sessionId: string, label: string) => void;
  onOpenPluginByServer?: (serverName: string, filePath?: string) => void;
  quoteSelectionEnabled?: boolean;
  initialPrompt?: string;
  onInitialPromptConsumed?: () => void;
  /** Completion sound state + controls, owned by AppShell so tasks finishing in
   *  a non-active workspace can still ring. */
  soundEnabled?: boolean;
  onSoundToggle?: () => void;
  playDoneSound?: () => void;
  unlockAudio?: () => void;
  /** Keeps the completion sound's audio running until the returned release is called. */
  holdAudio?: () => () => void;
}
const CHAT_MINIMAP_WIDTH = 36;
const CHAT_COLUMN_PADDING = 16;

// One update check per page. Every fresh composer mounts the header again
// (each move of the new-session bar does), and a link that turned up late
// each time would lengthen the versions line under the reader's eyes; from
// the second header on it is there in the first paint.
let appUpdateCheck: Promise<AppUpdateResponse | null> | null = null;
let appUpdateFound: AppUpdateResponse | null = null;

function checkAppUpdate(): Promise<AppUpdateResponse | null> {
  appUpdateCheck ??= fetch("/api/app-update")
    .then(async (response) => {
      if (!response.ok) return null;
      const result = await response.json() as AppUpdateResponse;
      return result.updateAvailable && result.latestVersion && result.releaseUrl ? result : null;
    })
    .then((result) => {
      appUpdateFound = result;
      return result;
    })
    .catch(() => {
      // Update checks are best-effort and must not interrupt a new session;
      // a later header asks again.
      appUpdateCheck = null;
      return null;
    });
  return appUpdateCheck;
}

function NewSessionUpdateLink({
  label,
}: {
  label: (version: string) => string;
}) {
  const [update, setUpdate] = useState<AppUpdateResponse | null>(() => appUpdateFound);

  useEffect(() => {
    if (appUpdateFound) return;
    let cancelled = false;
    void checkAppUpdate().then((result) => {
      if (!cancelled && result) setUpdate(result);
    });
    return () => { cancelled = true; };
  }, []);

  if (!update) return null;
  const accessibleLabel = label(update.latestVersion);

  // In the versions line, after the version in use: "→ v<latest> ↗".
  return (
    <>
      <span className="new-session-meta-arrow" aria-hidden="true">→</span>
      <a
        className="new-session-update"
        href={update.releaseUrl}
        target="_blank"
        rel="noopener noreferrer"
        title={accessibleLabel}
        aria-label={accessibleLabel}
      >
        v{update.latestVersion}
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M7 17 17 7" />
          <path d="M7 7h10v10" />
        </svg>
      </a>
    </>
  );
}

function hasFinalAssistantAnswer(message: AgentMessage): boolean {
  if (message.role !== "assistant") return false;
  return splitFinalAssistantBlocks(message as AssistantMessage).answerBlocks.some((block) => (
    block.type === "image" || (block.type === "text" && block.text.trim().length > 0)
  ));
}

function findFinalAssistantIndex(messages: AgentMessage[], userIdx: number, endIdx: number): number {
  for (let candidateIdx = endIdx - 1; candidateIdx > userIdx; candidateIdx--) {
    if (hasFinalAssistantAnswer(messages[candidateIdx])) return candidateIdx;
  }
  for (let candidateIdx = endIdx - 1; candidateIdx > userIdx; candidateIdx--) {
    if (messages[candidateIdx]?.role === "assistant") return candidateIdx;
  }
  return -1;
}

function getUserInputText(message: AgentMessage): string | null {
  if (message.role !== "user") return null;
  if (typeof message.content === "string") {
    const text = message.content.trim();
    return text.length > 0 ? text : null;
  }
  const text = message.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n")
    .trim();
  return text.length > 0 ? text : null;
}

function formatProcessTime(ms: number) {
  const seconds = Math.max(1, Math.round(ms / 1000));
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return parts.map((n, i) => n ? `${n}${["h", "m", "s"][i]}` : "").filter(Boolean).join(" ");
}

function getFallbackTurnDurationMs(messages: AgentMessage[], userIdx: number, endIdx: number): number | undefined {
  let sumDuration = 0;
  let hasDuration = false;
  let lastTs: number | undefined;
  for (let i = userIdx + 1; i < endIdx; i++) {
    const m = messages[i];
    if (m.role === "assistant") {
      const d = recordedMs(m.durationMs);
      if (d !== undefined) {
        sumDuration += d;
        hasDuration = true;
      }
      const ts = recordedMs(m.timestamp);
      if (ts !== undefined) lastTs = Math.max(lastTs ?? ts, ts);
    } else if (m.role === "toolResult") {
      const ts = recordedMs(m.timestamp);
      if (ts !== undefined) lastTs = Math.max(lastTs ?? ts, ts);
    }
  }
  if (hasDuration) return sumDuration;
  const startTs = recordedMs(messages[userIdx]?.timestamp);
  if (startTs !== undefined && lastTs !== undefined && lastTs >= startTs) {
    return lastTs - startTs;
  }
  return undefined;
}

function ProcessDetailsGroup({
  live,
  hasThinking = false,
  messageCount,
  toolCallCount,
  durationMs,
  cost,
  cacheMisses,
  expansion,
  expansionKey,
  defaultExpanded = false,
  reveal = false,
  children,
  t,
}: {
  live?: ReactNode;
  hasThinking?: boolean;
  messageCount: number;
  toolCallCount: number;
  durationMs?: number;
  cost?: number;
  cacheMisses?: CacheMissSummary;
  expansion?: Map<string, boolean>;
  expansionKey?: string;
  defaultExpanded?: boolean;
  reveal?: boolean;
  children?: ReactNode | ((limit: number) => ReactNode);
  t: Translate;
}) {
  const [expanded, setExpanded] = useState(() => expansion?.get(expansionKey ?? "") ?? defaultExpanded);
  const [stepsShown, setStepsShown] = useState(40);
  // Replace the live stream in place. Never remount the entire timeline
  // for a closing animation when the final answer arrives.
  useLayoutEffect(() => {
    if (reveal) setExpanded(true);
  }, [reveal]);
  if (live) return live;
  // The chevron already says this folds; the words stay in the accessible name.
  const parts = [`${messageCount} ${t(messageCount === 1 ? "chat.message" : "chat.messages")}`];
  if (toolCallCount > 0) parts.push(`${toolCallCount} ${t(toolCallCount === 1 ? "chat.toolCall" : "chat.toolCalls")}`);
  if (durationMs !== undefined) parts.push(t("chat.turnDuration", { time: formatTurnDuration(durationMs) }));
  // Folded, the cost of the steps inside is added up here (#1768); open, each shows under its step.
  if (cost !== undefined && !(expanded || reveal)) parts.push(`$${cost.toFixed(4)}`);
  const isOpen = expanded || reveal;
  const workedIcon = (
    <svg className="uwork-turn-worked-icon" width="16" height="16" viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M12 1v8M2.5 6.5l6.9 4M2.5 17.5l19-11M12 12l9.5 5.5" />
    </svg>
  );
  const workedLabel = durationMs !== undefined
    ? `${hasThinking ? "思考了" : "用时"} ${formatProcessTime(durationMs)}`
    : "查看过程";
  // Folded, the cache misses inside are added up here (#1265); open, each shows under its step.
  const cacheMissText = cacheMisses && !isOpen ? cacheMissSummaryText(t, cacheMisses) : undefined;
  // A duration alone has nothing to open.
  if (!children) {
    if (durationMs === undefined && !cacheMissText && cost === undefined) return null;
    return (
      <div className="uwork-turn-worked-block flex items-center gap-1.5 text-xs text-text-muted" title={parts.join(" · ")}>
        {durationMs !== undefined && workedIcon}
        {durationMs !== undefined && workedLabel}
        {cacheMissText && <span style={{ color: TRANSCRIPT_NOTICE_WARNING_COLOR }}>{durationMs !== undefined && " · "}{cacheMissText}</span>}
        {durationMs === undefined && !cacheMissText && cost !== undefined && `$${cost.toFixed(4)}`}
      </div>
    );
  }

  return (
    <div className="uwork-turn-worked-block">
      <div className="uwork-turn-worked-wrap">
        <button
          type="button"
          className="uwork-turn-worked-btn"
          aria-expanded={isOpen}
          aria-label={[t("chat.processDetails"), ...parts, ...(cacheMissText ? [cacheMissText] : [])].join(" · ")}
          onClick={() => {
            if (expansionKey) expansion?.set(expansionKey, !expanded);
            setExpanded(!expanded);
          }}
          title={expanded ? t("chat.collapseProcess") : t("chat.expandProcess")}
        >
          {workedIcon}
          <span>{workedLabel}</span>
          {cacheMissText && <span style={{ color: TRANSCRIPT_NOTICE_WARNING_COLOR }}>{` · ${cacheMissText}`}</span>}
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{
              flexShrink: 0,
              transform: isOpen ? "rotate(0deg)" : "rotate(-90deg)",
              transition: "transform 200ms cubic-bezier(.25, .1, .22, 1)",
              opacity: 0.72,
            }}
            aria-hidden="true"
          >
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </button>
      </div>
      {children && <ProcessDisclosure open={isOpen}>
        {isOpen && <div className="uwork-process-timeline uwork-process-timeline-root">
          {typeof children === "function" && messageCount > stepsShown && !reveal && (
            <button type="button" className="text-xs text-text-muted py-2" onClick={() => setStepsShown(n => n + 40)}>显示更早的步骤</button>
          )}
          {typeof children === "function" ? children(reveal ? Infinity : stepsShown) : children}
        </div>}
      </ProcessDisclosure>}
    </div>
  );
}

/** Whether this page has already put the caret in the main composer once (#1973). */
let composerFocusedOnPageLoad = false;

export function ChatWindow({ agentStrip, onLaunchPlugin, onOutputFiles, session, searchTarget, onSearchTargetHandled, initialScrollPosition, onScrollPositionChange, sessionRunning, newSessionCwd, newSessionDraftKey, newSessionContextBar, initialNewSessionChoices, onNewSessionChoicesChange, onAgentEnd, onSessionEnded, onToolEnd, onMcpAppOpen, getActivePanel, getActiveDiagram, onAttentionNeeded, onSessionCreated, onSessionForked, panel = false, quick = false, onSideSession, modelsRefreshKey, chatInputRef, onToolbarFeed, onLongLivedUiFeed, onSessionStatsPanelOpen, onOpenSettings, onOpenPlanDetail, onOpenFile, onFilesUploaded, onOpenSubagent, onOpenPluginByServer, quoteSelectionEnabled = false, initialPrompt, onInitialPromptConsumed, soundEnabled = true, onSoundToggle, playDoneSound = () => {}, unlockAudio, holdAudio, onComposerReady }: Props) {
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const completionNotificationsEnabled = !isHiddenRelation(session?.relation);

  // A page load puts the caret in the main composer once it renders, as pi's TUI editor has
  // the keys from the start (#1973). Once per page: a session opened later from the sidebar
  // leaves focus where it was, and a new session focuses its own composer (#1313). Not on a
  // phone or tablet, whose keyboard would cover the page, nor over focus already moved.
  useEffect(() => {
    if (panel || composerFocusedOnPageLoad || !chatInputRef?.current) return;
    composerFocusedOnPageLoad = true;
    if (isMobile || window.matchMedia?.("(pointer: coarse)").matches) return;
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active && active !== document.body) return;
      chatInputRef.current?.focus();
    });
  });

  // Wrap onAgentEnd to play the completion sound. This is more reliable than
  // wrapping handleAgentEventRef because useAgentSession overwrites that ref
  // on every render (it syncs the latest callback), which would blow away an
  // externally-installed wrapper after the first re-render.
  const playDoneSoundRef = useRef(playDoneSound);
  playDoneSoundRef.current = playDoneSound;
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;
  const extensionDialogShownRef = useRef(false);
  const finishedOutput = useRef(false);
  const wrappedOnAgentEnd = useCallback((end: AgentEndInfo) => {
    // A run someone stopped did not finish anything, and one whose subagents still work did not finish the task.
    if (completionNotificationsEnabled && soundEnabledRef.current && !end.aborted && !end.subagentsActive) {
      // Another page showing this session got the same agent_end (#1688).
      const sid = sessionIdRef.current ?? session?.id;
      if (!sid || claimDoneChime([sid], Date.now() - DONE_CHIME_SAME_EVENT_MS)) playDoneSoundRef.current();
    }
    finishedOutput.current = !end.aborted && !end.subagentsActive;
    onAgentEnd?.(end);
  // sessionIdRef is useAgentSession's ref, declared below: a dependency would read it before then.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [completionNotificationsEnabled, onAgentEnd, session?.id]);

  const initialScrollPositionRef = useRef(searchTarget ? null : initialScrollPosition ?? null);
  const [pendingScrollRestore, setPendingScrollRestore] = useState<Extract<ChatScrollPosition, { atBottom: false }> | null>(() => {
    const position = initialScrollPositionRef.current;
    return position && !position.atBottom ? position : null;
  });
  const [restoreAnchorReady, setRestoreAnchorReady] = useState(false);
  // The session hook runs before the transcript's scroll (which reads its messages), so it
  // reaches the scroll through this ref: both calls come from events, after the first commit.
  const transcriptScrollRef = useRef<TranscriptScroll | null>(null);
  const anchorSentPrompt = useCallback(() => transcriptScrollRef.current?.anchorPrompt(), []);
  const followStreamOutput = useCallback(() => transcriptScrollRef.current?.followLiveOutput(), []);
  // The page's toolbar reads this chat through one feed (lib/chat-toolbar-feed.ts): the session
  // hook's reports go into it, and AppShell subscribes to it.
  const [toolbarFeed] = useState(createChatToolbarFeed);
  const [toolbarReports] = useState(() => ({
    onBranchDataChange: (tree: SessionTreeNode[], activeLeafId: string | null, onLeafChange: (leafId: string | null) => void, locked: boolean) => {
      toolbarFeed.setActions({ changeLeaf: onLeafChange });
      toolbarFeed.set({ branchTree: tree, branchActiveLeafId: activeLeafId, branchSwitchLocked: locked });
    },
    onSystemPromptChange: (prompt: string | null) => toolbarFeed.set({ systemPrompt: prompt }),
    onSystemToolsChange: (tools: ToolEntry[] | null) => toolbarFeed.set({ systemTools: tools }),
    onSystemInfoLoaderChange: (loader: (() => Promise<void>) | null) => toolbarFeed.setActions({ loadSystemInfo: loader ?? undefined }),
    onDebugSnapshotReaderChange: (reader: (() => DebugClientSession) | null) => toolbarFeed.setActions({ readDebugSnapshot: reader ?? undefined }),
  }));
  useEffect(() => {
    if (!onToolbarFeed) return;
    onToolbarFeed(toolbarFeed);
    return () => onToolbarFeed(null);
  }, [toolbarFeed, onToolbarFeed]);

  const {
    loading, error, messages: rawMessages, activeToolResults, toolClocks, entryIds, messageKeys, liveUserEntryIds, historyCursor, hasEarlierMessages, hasNewerMessages, earlierTurnCount, streamingStore,
    agentRunning, bashRunning, pendingBash, modelNames, modelList, modelError, missingCwd, canForkMissingCwd, modelScopeWarnings, isModelScopeActive, allModelList, modelThinkingLevels, modelThinkingLevelMaps, thinkingLevel,
    retryInfo, contextUsage, forkingEntryId,
    isCompacting, compactError, compactResult, displayModel: displayModelValue, modelSwitching, sessionStats,
    slashCommands, slashCommandsLoading, queuedMessages,
    notices, extensionDialog, waitingExtensionDialogCount, waitingCustomUis, longLivedCustomUis, extensionStatuses, extensionWidgets, respondToExtensionUi, sendExtensionCustomInput, setNoticePaused, addNotice,
    webCardWaits, webCardFallbacks, webCardsRevision, answerWebCard, messageWebCard, fallBackWebCard, commandSessionId,
    isAutoModelSelection,
    defaultModel,
    savedDefaultThinkingLevel,
    agentPhase,
    isNew,
    editEntryId,
    sessionIdRef, agentRunningRef, ensureNewSession,
    handleSend, handleAbort, startSideChat, handleFork, forkIntoCwd, handleEditContent, cancelEdit, handleModelChange,
    handleCompact, handleSteer, handleFollowUp, handlePromptWithStreamingBehavior, handleAbortCompaction,
    dismissCompactError,
    handleRecallQueue, handlePromoteFollowUp,
    handleBuiltinSlashCommand,
    handleThinkingLevelChange, handleSetDefaultModel, handleSetDefaultThinkingLevel, loadSlashCommands, requestArgumentCompletions, loadAllModels,
    loadContext, loadContextAround, loadLatestContext, activeLeafId,
  } = useAgentSession({
    session, sessionRunning, newSessionCwd, newSessionDraftKey, initialNewSessionChoices, onNewSessionChoicesChange, onAgentEnd: wrappedOnAgentEnd, onSessionEnded, onToolEnd, onMcpAppOpen, getActivePanel, getActiveDiagram, onAttentionNeeded, onSessionCreated, onSessionForked, onSideSession,
    modelsRefreshKey, chatInputRef, onSessionStatsPanelOpen, onOpenSettings, t,
    ...toolbarReports,
    onPromptSent: anchorSentPrompt,
    onStreamOutput: followStreamOutput,
  });
  const messages = useMemo(() => rawMessages.map(displayPlanMessage), [rawMessages]);
  const transcriptScroll = useTranscriptScroll({
    messageCount: messages.length,
    loading,
    agentRunning,
    agentRunningRef,
    deferInitialScroll: Boolean(pendingScrollRestore),
  });
  const {
    scrollContainerRef, lastUserMsgRef, showScrollToBottom, promptAnchorActive,
    scrollToBottom, scrollToLatest, scrollToMessage, scrollUserMsgToTop,
  } = transcriptScroll;
  useLayoutEffect(() => {
    transcriptScrollRef.current = transcriptScroll;
  });
  // Only whether a reply is streaming and has content yet: the chunks themselves
  // re-render StreamingReply alone.
  const isStreaming = useStreamingSelector(streamingStore, selectIsStreaming);
  const hasStreamingContent = useStreamingSelector(streamingStore, selectHasStreamingContent);
  const getStreamingMessage = useCallback(() => streamingStore.getState().streamingMessage, [streamingStore]);
  const sessionBusy = agentRunning || bashRunning;
  // An extension's dialog, panel or claimed web card waits on the person. In pi's TUI it holds the
  // keys meanwhile, so Esc is its own (cancel, or a long-lived component's own use) and never
  // reaches the editor's interrupt. Esc outside it here stops nothing; Stop still does.
  // A long-lived UI opens in a right-panel tab beside the main chat; a panel chat has no
  // panel of its own, so it shows them in the floating extension panel after the waiting ones.
  const floatingCustomUis = useMemo(
    () => panel ? [...waitingCustomUis, ...longLivedCustomUis] : waitingCustomUis,
    [panel, waitingCustomUis, longLivedCustomUis],
  );
  const extensionCustomUi = floatingCustomUis[0] ?? null;
  const waitingExtensionCustomUiCount = Math.max(0, floatingCustomUis.length - 1);
  const customUiHandlersRef = useRef({ input: sendExtensionCustomInput, answer: answerWebCard, message: messageWebCard, fallBack: fallBackWebCard });
  customUiHandlersRef.current = { input: sendExtensionCustomInput, answer: answerWebCard, message: messageWebCard, fallBack: fallBackWebCard };
  const [longLivedUiFeed] = useState(() => createLongLivedUiFeed({
    input: (request, data) => customUiHandlersRef.current.input(request, data),
    answer: (requestId, value) => customUiHandlersRef.current.answer(requestId, value),
    message: (requestId, message) => customUiHandlersRef.current.message(requestId, message),
    fallBack: (requestId) => customUiHandlersRef.current.fallBack(requestId),
  }));
  useEffect(() => {
    if (!panel) longLivedUiFeed.set(longLivedCustomUis);
  }, [panel, longLivedUiFeed, longLivedCustomUis]);
  useEffect(() => {
    if (!panel) longLivedUiFeed.setCards({ sessionId: commandSessionId, fallbacks: webCardFallbacks });
  }, [panel, longLivedUiFeed, commandSessionId, webCardFallbacks]);
  useEffect(() => {
    if (panel || !onLongLivedUiFeed) return;
    onLongLivedUiFeed(longLivedUiFeed);
    return () => onLongLivedUiFeed(null);
  }, [panel, longLivedUiFeed, onLongLivedUiFeed]);
  const extensionUiWaiting = Boolean(extensionDialog || extensionCustomUi || webCardWaits.size > 0);
  // The new session starts with the forked message in its composer, ready to send again or change.
  const forkFromMessage = useCallback((entryId: string, message?: UserMessage) => {
    if (message) {
      void handleFork(entryId, { value: getUserMessageText(message), images: getUserMessageDraftImages(message) });
    } else {
      void handleFork(entryId);
    }
  }, [handleFork]);
  // While this session's run is under way its chime may come with the phone
  // locked, where a suspended context cannot start again (#1157).
  useEffect(() => {
    if (!agentRunning || !holdAudio) return;
    return holdAudio();
  }, [agentRunning, holdAudio]);
  // The folder picker of the missing-folder banner's Fork, and its refusal.
  const [forkPickerOpen, setForkPickerOpen] = useState(false);
  const [forkPickerBusy, setForkPickerBusy] = useState(false);
  const [forkPickerError, setForkPickerError] = useState<string | null>(null);
  const openForkPicker = useCallback(() => {
    setForkPickerError(null);
    setForkPickerOpen(true);
  }, []);
  const handleForkPick = useCallback(async (cwd: string) => {
    setForkPickerError(null);
    setForkPickerBusy(true);
    const error = await forkIntoCwd(cwd);
    setForkPickerBusy(false);
    if (error) setForkPickerError(error);
    else setForkPickerOpen(false);
  }, [forkIntoCwd]);

  // The composer's Side chat button: its draft goes back on a refusal, as a failed send's does.
  const askInSideChat = useCallback(async (message: string) => {
    let refusal: string | null;
    try {
      refusal = await startSideChat(message);
    } catch (error) {
      refusal = errorMessage(error);
    }
    if (!refusal) return;
    chatInputRef?.current?.restoreSubmission(message);
    addNotice({ type: "error", message: refusal });
  }, [addNotice, chatInputRef, startSideChat]);

  const initialPromptSentRef = useRef(false);
  useEffect(() => {
    if (loading || error || !initialPrompt || initialPromptSentRef.current) return;
    initialPromptSentRef.current = true;
    onInitialPromptConsumed?.();
    void handleSend(initialPrompt);
  }, [initialPrompt, loading, error, handleSend, onInitialPromptConsumed]);

  // One sound when a dialog appears with none on screen. A dialog queued behind
  // another one surfaces the moment the user answers that one, so it stays quiet.
  useEffect(() => {
    const surfaced = Boolean(extensionDialog) && !extensionDialogShownRef.current;
    extensionDialogShownRef.current = Boolean(extensionDialog);
    if (!completionNotificationsEnabled || !surfaced) return;
    playDoneSoundRef.current();
  }, [completionNotificationsEnabled, extensionDialog]);

  // Register the abort handler for the global Esc shortcut
  useEffect(() => {
    if (!panel) registerAbortHandler(sessionBusy && !extensionUiWaiting ? handleAbort : null);
  }, [panel, sessionBusy, extensionUiWaiting, handleAbort]);

  // --- Lazy-load historical messages ---
  // Only render the last N messages initially. When the user scrolls to the
  // top, load another page while keeping the scroll position stable.
  const [minimapTarget, setMinimapTarget] = useState(-1);
  const processExpansion = useMemo(() => new Map<string, boolean>(), []);
  // State, not a ref: the sentinel can appear with nothing else changing (a
  // finished turn regrouped into more rows), and must get an observer then.
  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null);
  const [olderError, setOlderError] = useState<{ sessionId: string; cursor: string } | null>(null);
  useEffect(() => { setOlderError(null); }, [session?.id]);
  const messageContentRef = useRef<HTMLDivElement | null>(null);
  const transcriptRowsRef = useRef<HTMLDivElement>(null);
  const prevScrollDistanceRef = useRef<number | null>(null);
  const loadingOlderRef = useRef(false);
  const restoreStartedRef = useRef(false);
  const pendingScrollRestoreRef = useRef(pendingScrollRestore);
  pendingScrollRestoreRef.current = pendingScrollRestore;
  const [pendingSearchScroll, setPendingSearchScroll] = useState<Props["searchTarget"]>(null);

  const searchMessage = messages[entryIds.indexOf(pendingSearchScroll?.entryId ?? "")];
  const searchBlock = searchMessage?.role === "assistant"
    ? (pendingSearchScroll?.blockIndex === undefined
      ? searchMessage.content.find((block) => block.type === "text")
      : searchMessage.content[pendingSearchScroll.blockIndex])
    : undefined;
  const searchHistoryRef = useRef({ entryIds, historyCursor, hasEarlierMessages });
  searchHistoryRef.current = { entryIds, historyCursor, hasEarlierMessages };
  // The cursor of the older page asked for last, kept until the next cursor
  // renders (loadOlderHistoryPage() in lib/chat-lazy-load.ts).
  const requestedCursorRef = useRef<string | null>(null);
  const loadOlderPage = useCallback((sid: string, before: string, options?: { tail?: number; signal?: AbortSignal }) => (
    loadOlderHistoryPage(requestedCursorRef, before, () => loadContext(sid, activeLeafId, before, options))
  ), [activeLeafId, loadContext]);
  useEffect(() => {
    forgetRequestedCursor(requestedCursorRef, historyCursor);
  }, [historyCursor]);

  useLayoutEffect(() => {
    const sessionId = session?.id;
    const container = scrollContainerRef.current;
    const rows = transcriptRowsRef.current;
    if (!sessionId || !onScrollPositionChange || !container || !rows) return;
    return () => {
      if (pendingScrollRestoreRef.current) return;
      if (isScrollAtTail(container.scrollTop, container.clientHeight, container.scrollHeight)) {
        onScrollPositionChange(sessionId, { atBottom: true });
        return;
      }
      const viewportTop = container.getBoundingClientRect().top;
      const candidates = Array.from(rows.querySelectorAll("[data-entry-id]")).flatMap((element) => {
        if (!(element instanceof HTMLElement) || !element.dataset.entryId) return [];
        const rect = element.getBoundingClientRect();
        return [{ entryId: element.dataset.entryId, top: rect.top, bottom: rect.bottom }];
      });
      const anchor = findChatScrollAnchor(candidates, viewportTop);
      if (!anchor) return;
      onScrollPositionChange(sessionId, {
        atBottom: false,
        ...anchor,
        oldestEntryId: searchHistoryRef.current.historyCursor,
      });
    };
  }, [loading, onScrollPositionChange, scrollContainerRef, session?.id]);

  useEffect(() => {
    if (searchTarget) setPendingScrollRestore(null);
  }, [searchTarget]);

  useEffect(() => {
    const position = pendingScrollRestore;
    const sessionId = session?.id;
    if (!position || !sessionId || loading || searchTarget || restoreStartedRef.current) return;
    restoreStartedRef.current = true;
    const controller = new AbortController();

    const locate = async () => {
      const initialHistory = searchHistoryRef.current;
      if (initialHistory.entryIds.includes(position.anchorEntryId)) {
        setRestoreAnchorReady(true);
        return;
      }

      loadingOlderRef.current = true;
      try {
        const context = await loadContextAround(sessionId, activeLeafId, position.anchorEntryId, {
          tail: 50, signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (context?.entryIds.includes(position.anchorEntryId)) {
          setRestoreAnchorReady(true);
          return;
        }
        scrollToBottom("instant");
        setPendingScrollRestore(null);
        addNotice({ type: "warning", message: t("chat.scrollAnchorMissing") });
      } finally {
        loadingOlderRef.current = false;
      }
    };

    void locate();
    return () => {
      controller.abort();
      // A branch change cancels restoration and must reveal the new context.
      setPendingScrollRestore(null);
    };
  }, [activeLeafId, addNotice, loadContextAround, loading, pendingScrollRestore, scrollToBottom, searchTarget, session?.id, t]);

  useLayoutEffect(() => {
    const position = pendingScrollRestore;
    const rows = transcriptRowsRef.current;
    if (!position || !rows || searchTarget) return;
    const element = Array.from(rows.querySelectorAll("[data-entry-id]")).find((candidate) => (
      candidate instanceof HTMLElement && candidate.dataset.entryId === position.anchorEntryId
    ));
    if (element instanceof HTMLElement) {
      scrollToMessage(element, position.anchorOffset);
      setPendingScrollRestore(null);
      return;
    }
    if (restoreAnchorReady) {
      scrollToBottom("instant");
      setPendingScrollRestore(null);
    }
  }, [entryIds, pendingScrollRestore, restoreAnchorReady, scrollToBottom, scrollToMessage, searchTarget]);

  useEffect(() => {
    if (!searchTarget || loading) return;
    const controller = new AbortController();
    const locate = async () => {
      const history = searchHistoryRef.current;
      let found = history.entryIds.includes(searchTarget.entryId);
      if (!found && !sessionBusy && history.hasEarlierMessages && history.historyCursor && !loadingOlderRef.current) {
        loadingOlderRef.current = true;
        const container = scrollContainerRef.current;
        if (container) prevScrollDistanceRef.current = captureScrollDistance(container.scrollHeight, container.scrollTop);
        // ponytail: one extra page of 200 entries; deeper or other-branch hits just open the session.
        const context = await loadOlderPage(searchTarget.sessionId, history.historyCursor, { tail: 200, signal: controller.signal });
        loadingOlderRef.current = false;
        found = Boolean(context?.entryIds.includes(searchTarget.entryId));
      }
      if (controller.signal.aborted) return;
      if (found) {
        prevScrollDistanceRef.current = null;
        setPendingSearchScroll(searchTarget);
      } else {
        onSearchTargetHandled?.(searchTarget);
      }
    };
    void locate();
    return () => controller.abort();
  }, [searchTarget, loading, sessionBusy, loadOlderPage, onSearchTargetHandled, scrollContainerRef]);

  useLayoutEffect(() => {
    if (!pendingSearchScroll || pendingSearchScroll !== searchTarget) return;
    const selector = `[data-entry-id="${CSS.escape(pendingSearchScroll.entryId)}"]`;
    const element = scrollContainerRef.current?.querySelector<HTMLElement>(searchMessage?.role === "user" ? selector : `${selector} [data-search-target]`);
    if (element) {
      scrollToMessage(element);
      element.animate([
        { backgroundColor: "var(--bg-selected)" },
        { backgroundColor: "transparent" },
      ], { duration: 2500 });
    }
    setPendingSearchScroll(null);
    onSearchTargetHandled?.(pendingSearchScroll);
  }, [pendingSearchScroll, searchTarget, searchMessage, scrollContainerRef, scrollToMessage, onSearchTargetHandled]);

  // IntersectionObserver on the sentinel div at the top of the message list.
  // When it becomes visible, load the next page of older messages.
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!sentinel || !container) return;
    const observer = new IntersectionObserver(
      (entries) => {
        // An observer report can arrive after the mount has scrolled to the tail.
        if (container.scrollTop > sentinel.offsetHeight + 40 || !sentinel.isConnected) return;
        if (olderError) return;
        onHistorySentinel(entries, {
          container,
          loadingOlderRef,
          prevScrollDistanceRef,
          requestedCursorRef,
          hasEarlierMessages,
          historyCursor,
          sessionId: () => session?.id ?? sessionIdRef.current,
          loadOlderPage: async (sid, before) => {
            try {
              const context = await loadOlderPage(sid, before, { tail: 20 });
              if (!context) {
                setOlderError({ sessionId: sid, cursor: before });
                requestedCursorRef.current = null;
              } else setOlderError(null);
              return context;
            } catch {
              requestedCursorRef.current = null;
              setOlderError({ sessionId: sid, cursor: before });
              return null;
            }
          },
        });
      },
      { root: container, threshold: 0 }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [sentinel, historyCursor, hasEarlierMessages, olderError, session, loadOlderPage, sessionIdRef, scrollContainerRef]);

  const retryOlderHistory = useCallback(async () => {
    if (!olderError || loadingOlderRef.current) return;
    const { sessionId, cursor } = olderError;
    const container = scrollContainerRef.current;
    if (container) prevScrollDistanceRef.current = captureScrollDistance(container.scrollHeight, container.scrollTop);
    loadingOlderRef.current = true;
    try {
      const context = await loadOlderPage(sessionId, cursor, { tail: 20 });
      if (context) setOlderError(null);
    } catch {
      // Keep the inline Retry control and the current scroll position.
    } finally {
      loadingOlderRef.current = false;
    }
  }, [olderError, loadOlderPage, scrollContainerRef]);

  // Preserve the viewport before paint when older history lands.
  useLayoutEffect(() => {
    if (prevScrollDistanceRef.current == null) return;
    const container = scrollContainerRef.current;
    if (!container) return;
    container.scrollTop = restoreScrollTop(container.scrollHeight, prevScrollDistanceRef.current);
    prevScrollDistanceRef.current = null;
  }, [historyCursor, scrollContainerRef]);
  // Session stats for the toolbar's usage and Session info.
  // Compare scalar fields to avoid loops from new object identity each render.
  const statsKey = sessionStats
    ? [
      sessionStats.sessionId,
      sessionStats.sessionFile ?? "",
      sessionStats.sessionName ?? "",
      sessionStats.userMessages,
      sessionStats.assistantMessages,
      sessionStats.toolCalls,
      sessionStats.toolResults,
      sessionStats.totalMessages,
      sessionStats.tokens.input,
      sessionStats.tokens.output,
      sessionStats.tokens.cacheRead,
      sessionStats.tokens.cacheWrite,
      sessionStats.tokens.total,
      sessionStats.cost ?? 0,
      sessionStats.totalActiveMs ?? 0,
    ].join("|")
    : null;
  const sessionStatsRef = useRef(sessionStats);
  sessionStatsRef.current = sessionStats;
  useEffect(() => {
    toolbarFeed.set({ sessionStats: sessionStatsRef.current });
  }, [statsKey, toolbarFeed]);

  // Context usage, for the toolbar as well.
  const ctxKey = contextUsage
    ? `${contextUsage.percent ?? "null"}|${contextUsage.contextWindow}|${contextUsage.tokens ?? "null"}`
    : null;
  const contextUsageRef = useRef(contextUsage);
  contextUsageRef.current = contextUsage;
  useEffect(() => {
    toolbarFeed.set({ contextUsage: contextUsageRef.current });
  }, [ctxKey, toolbarFeed]);

  // Images attach to the prompt; other files and folders are uploaded into the
  // working directory and mentioned (lib/chat-drop.ts). The composer's attach
  // button takes the same path, for phones that cannot drop files.
  const dropTarget = useMemo<ChatDropTarget>(() => ({
    cwd: session?.cwd ?? newSessionCwd,
    composerRef: chatInputRef,
    addNotice,
    t,
    onFilesUploaded,
  }), [addNotice, chatInputRef, newSessionCwd, onFilesUploaded, session?.cwd, t]);

  const onDrop = useCallback((items: DroppedItem[], session?: SessionReferenceTarget, mention?: string) => {
    dropIntoChat(items, dropTarget, session, mention);
  }, [dropTarget]);

  const onAttachFiles = useCallback((files: File[]) => {
    attachFilesToChat(files, dropTarget);
  }, [dropTarget]);

  const onUploadFiles = useCallback((files: File[]) => uploadPendingFiles(files, dropTarget), [dropTarget]);

  const { isDragOver, handleDragEnter, handleDragOver, handleDragLeave, handleDrop } = useDragDrop(onDrop);

  // While a run goes, an extension message that opened it anchors its turn before the reply lands.
  const openTail = agentRunning || isStreaming;
  const turnAnchors = useMemo(() => getTurnAnchors(messages, { openTail }), [messages, openTail]);
  const visibleRefIndexByMessage = useMemo(() => {
    const indices = new Map<number, number>();
    messages.forEach((message, idx) => {
      if (hasTurnRef(message, turnAnchors[idx])) indices.set(idx, indices.size);
    });
    return indices;
  }, [messages, turnAnchors]);
  // Stable Map identity: `messages` doesn't change during streaming updates
  // (the streaming message lives in streamingStore), so memoized MessageViews
  // skip re-rendering on every message_update event. An inline `new Map()`
  // here used to defeat MessageView's memo() on each streamed chunk.
  const toolResultsMap = useMemo(() => {
    const map = new Map(activeToolResults);
    for (const msg of messages) {
      if (msg.role === "toolResult") {
        map.set((msg as ToolResultMessage).toolCallId, msg as ToolResultMessage);
      }
    }
    return map;
  }, [activeToolResults, messages]);
  // Same idea for the copies a grouped turn passes MessageView (see getFinalAnswerViews).
  const finalAnswerViewCache = useMemo(() => new WeakMap<AssistantMessage, FinalAnswerViews>(), []);
  const inputHistory = useMemo(() => {
    const seen = new Set<string>();
    const history: string[] = [];
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const text = getUserInputText(messages[i]);
      if (!text || seen.has(text)) continue;
      seen.add(text);
      history.push(text);
      if (history.length >= 50) break;
    }
    return history.reverse();
  }, [messages]);
  const messageRefs = useMessageRefs(visibleRefIndexByMessage.size);
  const revealHistoryForMinimap = useCallback((index: number) => setMinimapTarget(index), []);

  const isEmptyNew = isNew && messages.length === 0 && !isStreaming && !sessionBusy;
  useScrollbarVisibility(scrollContainerRef, Boolean(session?.id) || !isEmptyNew);
  // The transcript reserves its scrollbar's room on the right (scrollbar-gutter:
  // stable), so its column centres in a box that much narrower than the
  // composer's. Its width depends on the browser (Chromium's styled 10px, 6px
  // on a coarse pointer, Firefox's native one, which zoom resizes, none for an
  // overlay scrollbar), so it is measured into --chat-scrollbar for the
  // composer and the scroll-to-bottom button to centre on the same box (#1991).
  // The container has no side padding or border: its border box less its
  // content box is the gutter, fractional where zoom makes it so.
  const chatRootRef = useRef<HTMLDivElement | null>(null);
  const transcriptShown = !loading && !error && !isEmptyNew;
  useLayoutEffect(() => {
    const root = chatRootRef.current;
    const container = scrollContainerRef.current;
    if (!transcriptShown || !root || !container || typeof ResizeObserver === "undefined") return;
    let width: string | null = null;
    const observer = new ResizeObserver(([entry]) => {
      const border = entry?.borderBoxSize?.[0]?.inlineSize;
      const content = entry?.contentBoxSize?.[0]?.inlineSize;
      // A hidden tab has no box to measure; keep the last width.
      if (!border || content === undefined) return;
      const next = `${Math.max(0, border - content)}px`;
      if (next === width) return;
      width = next;
      root.style.setProperty("--chat-scrollbar", next);
    });
    observer.observe(container);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--chat-scrollbar");
    };
  }, [scrollContainerRef, transcriptShown]);
  const plans = useMemo(() => planHistory(rawMessages), [rawMessages]);
  const messageCwd = session?.cwd ?? newSessionCwd ?? undefined;
  useEffect(() => {
    if (!finishedOutput.current || agentRunning || isStreaming || !session?.id || !onOutputFiles) return;
    finishedOutput.current = false;
    const last = messages.at(-1);
    if (last?.role !== "assistant" || last.stopReason === "error" || last.stopReason === "aborted") return;
    const text = last.content.filter(b => b.type === "text").map(b => b.text).join("\n");
    const blocks: AssistantContentBlock[] = [];
    for (let i = messages.length - 1; i >= 0 && messages[i].role !== "user"; i--) {
      if (plans.executionStarts.has(i)) break;
      if (plans.submissions.has(i)) return;
      const m = messages[i];
      if (m.role === "assistant") blocks.push(...m.content);
    }
    const files = collectTurnDisplayFiles(blocks, toolResultsMap, text, messageCwd, {
      start: messages.findLast(m => m.role === "user")?.timestamp, end: last.timestamp,
    }).filter(f => !plans.documents.has(f.filePath));
    if (!files.length) return;
    const sid = session.id;
    void Promise.all(files.map(async file => {
      const meta = await checkAnswerFile(file.filePath, messageCwd);
      return meta && matchesTurn(file, meta) ? file.filePath : null;
    })).then(paths => {
      if (sessionIdRef.current === sid && paths.some(Boolean)) onOutputFiles(sid, paths.filter(path => path !== null));
    });
  }, [agentRunning, isStreaming, session?.id, messages, plans, toolResultsMap, messageCwd, onOutputFiles, sessionIdRef]);
  const webCardSessionId = session?.id;
  const webCards = useWebCards(webCardSessionId, messageCwd, webCardsRevision);
  const webCardContext = useMemo<WebCardContextValue | null>(() => (
    webCardSessionId && messageCwd && webCards.size > 0
      ? { sessionId: webCardSessionId, cwd: messageCwd, cards: webCards, waits: webCardWaits, answer: answerWebCard, fallBack: fallBackWebCard }
      : null
  ), [answerWebCard, fallBackWebCard, messageCwd, webCardSessionId, webCardWaits, webCards]);
  const promptAnchorSpacerRef = useRef<HTMLDivElement | null>(null);
  const promptAnchorSpacerHeightRef = useRef(0);
  const promptAnchorMeasureFrameRef = useRef<number | null>(null);
  const promptAnchorAdjustmentDoneRef = useRef(false);
  const promptAnchorUpdateRef = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    const spacer = promptAnchorSpacerRef.current;
    if (!agentRunning || !promptAnchorActive) {
      promptAnchorUpdateRef.current = null;
      promptAnchorSpacerHeightRef.current = 0;
      promptAnchorAdjustmentDoneRef.current = false;
      if (spacer) spacer.style.height = "";
      return;
    }

    const container = scrollContainerRef.current;
    const messageContent = messageContentRef.current;
    const userMessage = lastUserMsgRef.current;
    if (!container || !messageContent || !userMessage || !spacer) return;

    let disposed = false;
    const updatePromptAnchorSpacer = () => {
      if (
        disposed
        || scrollContainerRef.current !== container
        || messageContentRef.current !== messageContent
        || lastUserMsgRef.current !== userMessage
        || promptAnchorSpacerRef.current !== spacer
      ) return;

      const containerTop = container.getBoundingClientRect().top;
      const userMessageTop = userMessage.getBoundingClientRect().top
        - containerTop
        + container.scrollTop;
      const targetTop = Math.max(0, userMessageTop - 16);
      const contentEnd = spacer.getBoundingClientRect().top
        - containerTop
        + container.scrollTop;
      const nextPromptAnchorSpacerHeight = getPromptAnchorSpacerHeight(
        targetTop,
        contentEnd,
        container.clientHeight,
      );

      const isInitialMeasurement = !promptAnchorAdjustmentDoneRef.current;
      const needsInitialAdjustment = isInitialMeasurement
        && nextPromptAnchorSpacerHeight > 0;
      if (isInitialMeasurement) promptAnchorAdjustmentDoneRef.current = true;
      if (nextPromptAnchorSpacerHeight === promptAnchorSpacerHeightRef.current) return;

      promptAnchorSpacerHeightRef.current = nextPromptAnchorSpacerHeight;
      spacer.style.height = nextPromptAnchorSpacerHeight > 0
        ? `${nextPromptAnchorSpacerHeight}px`
        : "";
      if (needsInitialAdjustment) scrollUserMsgToTop();
    };

    promptAnchorUpdateRef.current = updatePromptAnchorSpacer;
    const schedulePromptAnchorMeasure = () => {
      if (disposed || promptAnchorMeasureFrameRef.current !== null) return;
      promptAnchorMeasureFrameRef.current = requestAnimationFrame(() => {
        promptAnchorMeasureFrameRef.current = null;
        updatePromptAnchorSpacer();
      });
    };

    updatePromptAnchorSpacer();
    const observer = typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(schedulePromptAnchorMeasure);
    observer?.observe(container);
    observer?.observe(messageContent);
    observer?.observe(userMessage);
    return () => {
      disposed = true;
      if (promptAnchorUpdateRef.current === updatePromptAnchorSpacer) {
        promptAnchorUpdateRef.current = null;
      }
      observer?.disconnect();
      if (promptAnchorMeasureFrameRef.current !== null) {
        cancelAnimationFrame(promptAnchorMeasureFrameRef.current);
        promptAnchorMeasureFrameRef.current = null;
      }
    };
  }, [
    agentRunning,
    lastUserMsgRef,
    messages.length,
    promptAnchorActive,
    scrollContainerRef,
    scrollUserMsgToTop,
  ]);

  // Each streamed chunk StreamingReply commits, and the bubble coming and going.
  const updatePromptAnchor = useCallback(() => {
    promptAnchorUpdateRef.current?.();
  }, []);
  useLayoutEffect(updatePromptAnchor, [isStreaming, hasStreamingContent, updatePromptAnchor]);

  const availableThinkingLevels = displayModelValue
    ? (modelThinkingLevels[`${displayModelValue.provider}:${displayModelValue.modelId}`] ?? null)
    : null;

  const currentThinkingLevelMap = displayModelValue
    ? (modelThinkingLevelMaps[`${displayModelValue.provider}:${displayModelValue.modelId}`] ?? null)
    : null;

  const editingMessageLabel = useMemo(() => {
    if (!editEntryId) return null;
    let lastUserEntryId: string | null = null;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "user" && entryIds[i]) {
        lastUserEntryId = entryIds[i];
        break;
      }
    }
    return editEntryId === lastUserEntryId ? "正在编辑上一条消息" : "正在编辑此条消息";
  }, [editEntryId, entryIds, messages]);

  useEffect(() => {
    if (!loading && !error && chatInputRef?.current) onComposerReady?.(chatInputRef.current, ensureNewSession);
  }, [loading, error, chatInputRef, onComposerReady, ensureNewSession]);

  const [planSelected, setPlanSelected] = useState(false);
  const progress = useMemo(() => panel || isEmptyNew ? null : workProgress(rawMessages, extensionWidgets, extensionStatuses, plans, sessionBusy, planSelected),
    [panel, isEmptyNew, rawMessages, extensionWidgets, extensionStatuses, plans, sessionBusy, planSelected]);
  const visiblePlan = plans.current ?? (planSelected ? plans.previous : undefined);
  const planFile = visiblePlan?.files.find(path => path.endsWith("/plan.md")) ?? visiblePlan?.files[0] ?? "";
  const planText = usePlanText(planFile, session?.id, plans.current?.revision, progress?.mode === "plan");
  // The file, the review controls and the transcript arrive independently.
  // Keep the bottom visible across those resizes only while still following it.
  const followPlan = transcriptScroll.followLiveOutput;
  const reviewingDocument = plans.current?.state === "review";
  useLayoutEffect(() => {
    const viewport = scrollContainerRef.current;
    const rows = messageContentRef.current;
    if (!viewport || !rows || pendingScrollRestore || searchTarget || !reviewingDocument) return;
    const observer = new ResizeObserver(followPlan);
    observer.observe(viewport);
    observer.observe(rows);
    return () => observer.disconnect();
  }, [followPlan, scrollContainerRef, reviewingDocument, pendingScrollRestore, searchTarget, loading]);
  const pauseAfterStop = useRef<string | null>(null);
  useEffect(() => {
    if (!pauseAfterStop.current || sessionBusy) return;
    const key = pauseAfterStop.current;
    pauseAfterStop.current = null;
    if (progress?.mode === "goal" && progress.key === key && progress.state === "active" && !editEntryId) {
      void handleSend("/goal pause");
    }
  }, [sessionBusy, progress, editEntryId, handleSend]);
  const progressAction = !progress || editEntryId || extensionUiWaiting || bashRunning || isCompacting ? undefined
    : progress.mode === "plan" ? (!sessionBusy && (progress.state === "planning" || progress.state === "review") ? () => {
      chatInputRef?.current?.clearPlanMode?.();
      void handleSend("/plan abort");
    } : undefined)
    : progress.state === "paused" || progress.state === "blocked" ? (!sessionBusy ? () => handleSend("/goal resume") : undefined)
    : progress.state === "active" ? () => {
      if (!agentRunning) return void handleSend("/goal pause");
      pauseAfterStop.current = progress.key;
      void handleAbort();
    } : undefined;
  const keepDisplay = (item: { key: string }) => {
    if (item.key === "goal" && plans.linkedGoal) return false;
    if (!progress) return true;
    if (item.key === "goal") return progress.mode !== "goal" && progress.state !== "executing";
    return item.key !== "plan-mode" || progress.mode !== "plan";
  };
  const planning = progress?.mode === "plan" && (progress.state === "planning" || progress.state === "review");
  const progressView = progress && <WorkProgress
    key={progress.key}
    progress={progress}
    content={progress.mode === "plan" ? planText : undefined}
    onAction={progressAction}
    onOpenPlanDetail={onOpenPlanDetail}
  />;
  const composerHeader = isEmptyNew ? newSessionContextBar : planning ? <>{progressView}{agentStrip}</> : agentStrip;
  const chatInputElement = (
    <ChatInput
      ref={chatInputRef}
      quick={quick}
      homeComposer={isNew && !quick}
      onPlanSelection={setPlanSelected}
      planActive={planning}
      planContinuation={!!planFile && !planning && plans.current?.state !== "planning" && plans.current?.state !== "review"}
      editingMessageLabel={editingMessageLabel}
      onCancelEdit={cancelEdit}
      onLaunchPlugin={onLaunchPlugin}
      ensureComputerSession={ensureNewSession}
      onSend={handleSend}
      onAbort={handleAbort}
      onSideChat={onSideSession && !isHiddenRelation(session?.relation) ? askInSideChat : undefined}
      onSteer={agentRunning ? handleSteer : undefined}
      onFollowUp={agentRunning ? handleFollowUp : undefined}
      onPromptWithStreamingBehavior={agentRunning ? handlePromptWithStreamingBehavior : undefined}
      isStreaming={sessionBusy}
      model={displayModelValue}
      isAutoModelSelection={isAutoModelSelection}
      modelNames={modelNames}
      modelList={modelList}
      modelError={modelError}
      missingCwd={missingCwd}
      onForkMissingCwd={canForkMissingCwd ? openForkPicker : undefined}
      modelScopeWarnings={modelScopeWarnings}
      allModelList={allModelList}
      onLoadAllModels={isModelScopeActive ? loadAllModels : undefined}
      onModelChange={handleModelChange}
      onOpenSettings={onOpenSettings}
      modelSwitching={modelSwitching}
      defaultModel={defaultModel}
      onSetDefaultModel={handleSetDefaultModel}
      onCompact={session || isNew ? handleCompact : undefined}
      onAbortCompaction={handleAbortCompaction}
      isCompacting={isCompacting}
      contextUsage={contextUsage}
      compactError={compactError}
      onDismissCompactError={dismissCompactError}
      compactResult={compactResult}
      thinkingLevel={thinkingLevel}
      onThinkingLevelChange={session || isNew ? handleThinkingLevelChange : undefined}
      availableThinkingLevels={availableThinkingLevels}
      thinkingLevelMap={currentThinkingLevelMap}
      savedDefaultThinkingLevel={savedDefaultThinkingLevel}
      onSetDefaultThinkingLevel={session || isNew ? handleSetDefaultThinkingLevel : undefined}
      retryInfo={retryInfo}
      queuedMessages={queuedMessages}
      inputHistory={inputHistory}
      onRecallQueue={handleRecallQueue}
      onPromoteFollowUp={handlePromoteFollowUp}
      slashCommands={slashCommands}
      slashCommandsLoading={slashCommandsLoading}
      onLoadSlashCommands={quick && isNew ? undefined : loadSlashCommands}
      onGetArgumentCompletions={requestArgumentCompletions}
      extensionUiOpen={Boolean(extensionDialog || extensionCustomUi)}
      extensionUiWaiting={extensionUiWaiting}
      onBuiltinCommand={handleBuiltinSlashCommand}
      soundEnabled={soundEnabled}
      onSoundToggle={onSoundToggle}
      onAudioUnlock={unlockAudio}
      draftKey={session?.id ?? newSessionDraftKey ?? undefined}
      cwd={session?.cwd ?? newSessionCwd}
      onAttachFiles={onAttachFiles}
      onUploadFiles={onUploadFiles}
      centered={isEmptyNew}
      contextHeader={composerHeader}
    />
  );

  if (loading) {
    return <div aria-hidden="true" className="h-full" />;
  }

  if (error) {
    return (
      <div className="flex h-full items-center justify-center text-red-400">
        {error}
      </div>
    );
  }

  return (
    <WebCardContext.Provider value={webCardContext}>
    <div
      ref={chatRootRef}
      className="chat-content relative flex h-full min-w-0 flex-col overflow-hidden"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDragOver && (
        <div className="pointer-events-none absolute inset-0 z-50 flex animate-[drop-zone-in_0.15s_ease_both] items-center justify-center bg-[rgba(37,99,235,0.06)] backdrop-blur-[1px]">
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            {[0, 0.8, 1.6].map((delay) => (
              <div
                key={delay}
                className="absolute h-[720px] w-[720px] rounded-full border-[1.5px] border-solid border-[rgba(37,99,235,0.5)] animate-[drop-ripple_2.4s_ease-out_infinite_backwards]"
                style={{ transformOrigin: "center", animationDelay: `${delay}s` }}
              />
            ))}
          </div>
          <svg
            width="280" height="280" viewBox="0 0 140 140" fill="none" xmlns="http://www.w3.org/2000/svg"
            className="drop-shadow-[0_6px_18px_rgba(37,99,235,0.18)]"
          >
            <rect x="28" y="44" width="84" height="60" rx="8" fill="rgba(37,99,235,0.08)" stroke="rgba(37,99,235,0.50)" strokeWidth="1.8"/>
            <path d="M36 100 L54 72 L68 88 L80 74 L104 100Z" fill="rgba(37,99,235,0.16)" stroke="rgba(37,99,235,0.40)" strokeWidth="1.4" strokeLinejoin="round"/>
            <circle cx="96" cy="58" r="8" fill="rgba(37,99,235,0.22)" stroke="rgba(37,99,235,0.55)" strokeWidth="1.6"/>
            <g stroke="rgba(37,99,235,0.45)" strokeWidth="1.4" strokeLinecap="round">
              <line x1="96" y1="46" x2="96" y2="43"/>
              <line x1="96" y1="70" x2="96" y2="73"/>
              <line x1="84" y1="58" x2="81" y2="58"/>
              <line x1="108" y1="58" x2="111" y2="58"/>
              <line x1="87.5" y1="49.5" x2="85.4" y2="47.4"/>
              <line x1="104.5" y1="66.5" x2="106.6" y2="68.6"/>
              <line x1="104.5" y1="49.5" x2="106.6" y2="47.4"/>
              <line x1="87.5" y1="66.5" x2="85.4" y2="68.6"/>
            </g>
          </svg>
        </div>
      )}

      <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
        {/* Inside the transcript's box, not the whole column: the shelf ends
            above the composer and scrolls there instead of covering it (#1780). */}
        <div
          style={{
            position: "absolute",
            top: 12,
            bottom: 12,
            left: 0,
            right: isMobile ? 0 : CHAT_MINIMAP_WIDTH,
            zIndex: 40,
            display: "flex",
            // Toasts live in the top-right corner
            justifyContent: "flex-end",
            alignItems: "flex-start",
            padding: `0 ${CHAT_COLUMN_PADDING}px`,
            pointerEvents: "none",
          }}
        >
          <NoticeShelf notices={notices} floating onPauseChange={setNoticePaused} />
        </div>
        {extensionDialog && (
          <ExtensionDialog key={extensionDialog.id} request={extensionDialog} waitingCount={waitingExtensionDialogCount} onRespond={respondToExtensionUi} />
        )}
        {extensionCustomUi && (
          <ExtensionCustomPanel
            key={extensionCustomUi.id}
            request={extensionCustomUi}
            waitingCount={waitingExtensionCustomUiCount}
            onInput={sendExtensionCustomInput}
            card={commandSessionId && showsPluginUiCard(extensionCustomUi, webCardFallbacks)
              ? { sessionId: commandSessionId, onAnswer: answerWebCard, onMessage: messageWebCard, onFallBack: fallBackWebCard }
              : null}
          />
        )}
        {!isEmptyNew && <>
        <div
          ref={scrollContainerRef}
          // The message list scrolls without a scrollbar (chat-transcript-scroll):
          // turns are reached from the history on the left, and a hidden bar
          // leaves the centred column the full width of the composer's.
          className="chat-transcript-scroll min-w-0 flex-1 overflow-x-hidden overflow-y-auto pt-7 sm:pt-8"
          style={{ overflowAnchor: "none", visibility: pendingScrollRestore ? "hidden" : undefined }}
        >
          <div style={{
            minWidth: 0,
            paddingInline: isMobile ? CHAT_COLUMN_PADDING : "var(--conversation-gutter, 48px)",
            transition: "padding-inline var(--summary-motion, 0s)",
          }}>
            <div ref={messageContentRef} style={{ width: "100%", minWidth: 0, maxWidth: "var(--chat-content-max-width, 1040px)", margin: "0 auto" }}>
            {(() => {
              let lastUserIdx = -1;
              for (let i = messages.length - 1; i >= 0; i--) {
                if (messages[i].role === "user") { lastUserIdx = i; break; }
              }
              let lastAssistantIdx = -1;
              for (let i = messages.length - 1; i >= 0; i--) {
                if (messages[i].role === "assistant") { lastAssistantIdx = i; break; }
              }
              // Anchor for live-tail detection. A compaction summary or subagent
              // completion can sit after the last user message and own the
              // still-streaming segment. lastUserIdx stays the scroll target.
              let lastAnchorIdx = -1;
              for (let i = messages.length - 1; i >= 0; i--) {
                if (turnAnchors[i]) { lastAnchorIdx = i; break; }
              }

              const attachVisibleRef = (idx: number, refIndex: number) => (el: HTMLDivElement | null) => {
                messageRefs.current[refIndex] = el;
                if (idx === lastUserIdx) { (lastUserMsgRef as { current: HTMLDivElement | null }).current = el; }
              };

              const renderMessage = (idx: number, options: { attachRef?: boolean; blockOffset?: number; keyPrefix?: string; messageOverride?: AgentMessage; showTimestamp?: boolean; writtenFiles?: WrittenFile[]; recoverTruncation?: boolean; turnDurationMs?: number; withNotices?: boolean; processMode?: "live" | "folded" } = {}): ReactNode => {
                const msg = options.messageOverride ?? messages[idx];
                if (msg.role === "custom" && msg.customType === SIDE_BOUNDARY_MESSAGE_TYPE) return <SideChatDivider key="side-chat-divider" />;
                if (isHiddenCustomMessage(msg)) return null;
                // pi's notices.* (#1265): read from the stored message, not a turn view's copy.
                const notices = options.withNotices === false ? [] : getTranscriptNotices(messages[idx]);
                const isVisible = hasTurnRef(msg, turnAnchors[idx]);
                const currentRefIdx = visibleRefIndexByMessage.get(idx);
                const keyPrefix = options.keyPrefix ?? "message";
                // Not the entry id alone: a message sent or streamed in this run
                // gets its id only when the file is read again (#1184).
                const messageKey = messageKeys[idx];
                let showTimestamp = false;
                if (options.showTimestamp === undefined && msg.role === "assistant") {
                  showTimestamp = true;
                  for (let j = idx + 1; j < messages.length; j++) {
                    if (turnAnchors[j]) break;
                    if (messages[j].role === "assistant") { showTimestamp = false; break; }
                  }
                  // Hide on the currently-streaming tail (the streaming bubble owns the live timestamp)
                  if (showTimestamp && isStreaming && idx === messages.length - 1) {
                    showTimestamp = false;
                  }
                }
                if (options.showTimestamp !== undefined) showTimestamp = options.showTimestamp;
                // A prompt sent during the run: its entry id, for New session only (#1746).
                const liveEntryId = entryIds[idx] === undefined ? liveUserEntryIds.get(messages[idx]) : undefined;
                const view = (
                  <MessageView
                    key={`${keyPrefix}-view-${messageKey}`}
                    message={msg}
                    toolResults={toolResultsMap}
                    toolClocks={toolClocks}
                    modelNames={modelNames}
                    cwd={messageCwd}
                    onOpenFile={onOpenFile}
                    onOpenSubagent={onOpenSubagent}
                    onOpenPluginByServer={onOpenPluginByServer}
                    entryId={entryIds[idx]}
                    searchBlock={entryIds[idx] === pendingSearchScroll?.entryId ? searchBlock : undefined}
                    onFork={bashRunning || isNew ? undefined : forkFromMessage}
                    forkEntryId={liveEntryId}
                    forking={forkingEntryId === (entryIds[idx] ?? liveEntryId)}
                    onEditContent={sessionBusy || rawMessages[idx]?.role === "custom" ? undefined : handleEditContent}
                    onCancelEdit={cancelEdit}
                    isEditing={editEntryId === entryIds[idx]}
                    showTimestamp={showTimestamp}
                    processMode={options.processMode}
                    blockOffset={options.blockOffset}
                    isLastAssistant={idx === lastAssistantIdx && !isStreaming}
                    prevTimestamp={idx > 0 ? (messages[idx - 1] as AgentMessage & { timestamp?: number }).timestamp : undefined}
                    sessionId={session?.id ?? sessionIdRef.current ?? undefined}
                    writtenFiles={options.writtenFiles}
                    turnDurationMs={options.turnDurationMs}
                    onCompact={options.recoverTruncation ? handleCompact : undefined}
                    isCompacting={options.recoverTruncation ? isCompacting : undefined}
                    compactError={options.recoverTruncation ? compactError : undefined}
                  />
                );
                const noticeLines = notices.length > 0 ? <TranscriptNoticeLines key={`${keyPrefix}-notices-${messageKey}`} notices={notices} /> : null;
                // One shape with or without notices, so lines arriving on a reload do not remount the view.
                if (!isVisible || currentRefIdx === undefined) return <Fragment key={`${keyPrefix}-${messageKey}`}>{view}{noticeLines}</Fragment>;
                return (
                  <div key={`${keyPrefix}-${messageKey}`} data-entry-id={entryIds[idx]} ref={options.attachRef === false ? undefined : attachVisibleRef(idx, currentRefIdx)}>
                    {view}
                    {noticeLines}
                  </div>
                );
              };

              const targetId = pendingSearchScroll?.entryId ?? pendingScrollRestore?.anchorEntryId;
              return <>
                {hasNewerMessages && (
                  <div className="py-2 text-center text-xs text-text-muted">
                    <button type="button" className="uwork-history-retry" onClick={() => {
                      void loadLatestContext().then((context) => {
                        if (context) requestAnimationFrame(() => scrollToBottom("instant"));
                      });
                    }}>{t("chat.backToLatest")}</button>
                  </div>
                )}
                {hasEarlierMessages && (
                  <div ref={setSentinel} className="py-3 text-center text-xs text-text-muted">
                    {olderError ? (
                      <button type="button" className="uwork-history-retry" onClick={() => void retryOlderHistory()}>
                        {t("chat.historyLoadError")} · {t("chat.retry")}
                      </button>
                    ) : t("chat.loadEarlier")}
                  </div>
                )}
                <div ref={transcriptRowsRef}>
                  <TurnWindow scroller={scrollContainerRef} anchors={turnAnchors} keys={messageKeys}
                    target={targetId ? entryIds.indexOf(targetId) : minimapTarget}
                    renderTurn={(idx, endIdx) => {
                      const rendered: ReactNode[] = [];
                      const appendPlanCards = (index: number, target: Array<ReactNode | ((rows: ProcessRow[]) => void)> = rendered, records?: ReactNode[]) => {
                        const files = plans.cards.get(index);
                        files?.forEach((file, pos) => {
                          target.push(<PlanPreview key={`plan-${messageKeys[index]}-${file}`} file={file} sessionId={session?.id}
                            records={pos === 0 ? records : undefined} live={file === planFile} content={planText}
                            onOpenPlanDetail={onOpenPlanDetail} onOpenFile={onOpenFile} />);
                        });
                      };
                      const hasAnchor = turnAnchors[idx];
                      // The first history page starts at a fixed entry count, so a turn
                      // longer than that page begins without its anchor. Group the
                      // leading segment anyway instead of flattening the whole turn.
                      const userIdx = hasAnchor ? idx : -1;
                      const groupStartIdx = hasAnchor ? idx : 0;

                      const finalAssistantIdx = findFinalAssistantIndex(messages, userIdx, endIdx);

                      const last = messages[endIdx - 1];
                      const committedAnswer = last?.role === "assistant" && last.stopReason === "stop" && hasFinalAssistantAnswer(last);
                      const isLiveTail = openTail && endIdx === messages.length && userIdx === lastAnchorIdx &&
                        !(committedAnswer && !isStreaming);
                      if (finalAssistantIdx === -1 && !isLiveTail) {
                        for (let renderIdx = groupStartIdx; renderIdx < endIdx; renderIdx++) {
                          rendered.push(renderMessage(renderIdx));
                          appendPlanCards(renderIdx);
                        }
                        return rendered;
                      }

                      // Keep the plan at its submission point. Successful bookkeeping
                      // calls stay accessible from that card; prose, errors and search
                      // hits always remain in the timeline at their original positions.
                      const recordRows = new Map<number, ReactNode[]>();
                      const grouped = new Set<number>();
                      let executionStart = -1;
                      for (let i = groupStartIdx; i < endIdx; i++) {
                        if (plans.executionStarts.has(i)) executionStart = i;
                        if (!plans.cards.has(i) || pendingSearchScroll) continue;
                        const rows: ReactNode[] = [];
                        for (const resultIndex of plans.records.get(i) ?? []) {
                          const callIndex = resultIndex - 1;
                          const call = messages[callIndex];
                          const result = messages[resultIndex];
                          if (callIndex <= userIdx || resultIndex >= endIdx || call.role !== "assistant" || result.role !== "toolResult"
                            || call.content.length !== 1 || call.content[0].type !== "toolCall" || call.content[0].toolCallId !== result.toolCallId
                            || getTranscriptNotices(call).length || call.stopReason === "error" || call.stopReason === "aborted") continue;
                          rows.push(renderMessage(callIndex, { attachRef: false, keyPrefix: "plan-record", processMode: "folded", showTimestamp: false }));
                          grouped.add(callIndex);
                        }
                        recordRows.set(i, rows);
                      }

                      if (hasAnchor) rendered.push(renderMessage(userIdx));
                      const processKey = `process-group-${messageKeys[groupStartIdx]}`;
                      if (isLiveTail) {
                        // Build stable runs once per committed message. The streaming subscriber
                        // extends the final run before the first tool result arrives.
                        const rows: ProcessRow[] = [];
                        for (let i = userIdx + 1; i < endIdx; i++) {
                          if (grouped.has(i)) continue;
                          const m = messages[i];
                          const special = plans.cards.has(i) || getTranscriptNotices(m).length ||
                            (pendingSearchScroll && entryIds[i] === pendingSearchScroll.entryId);
                          if (!special && (m.role === "toolResult" || isHiddenCustomMessage(m))) continue;
                          if (!special && m.role === "assistant" && !["aborted", "error", "length"].includes(m.stopReason ?? "")) {
                            appendProcessRows(rows, m, toolResultsMap, (part, offset) => renderMessage(i, {
                              messageOverride: part, blockOffset: offset, keyPrefix: `part-${offset}`, showTimestamp: false,
                              processMode: "live", attachRef: offset === 0,
                            }), false, true);
                          } else {
                            const cards: ReactNode[] = [];
                            appendPlanCards(i, cards, recordRows.get(i));
                            rows.push({ render: () => <>{renderMessage(i, { processMode: "live" })}{cards}</> });
                          }
                        }
                        rendered.push(
                          <div key={processKey}>
                            <ProcessDetailsGroup key="answered" messageCount={0} toolCallCount={0} t={t}
                              live={<StreamingReply store={streamingStore} onCommit={updatePromptAnchor} rows={rows} waiting={!isCompacting && !extensionUiWaiting}
                                toolResults={toolResultsMap} toolClocks={toolClocks} modelNames={modelNames} cwd={messageCwd}
                                onOpenFile={onOpenFile} onOpenSubagent={onOpenSubagent} onOpenPluginByServer={onOpenPluginByServer} />}
                            />
                          </div>,
                        );
                        return rendered;
                      }


                      // Prefer pi's authoritative turn duration, falling back to recorded
                      // assistant durationMs or timestamp span so every finished turn —
                      // including plain text answers — shows how long it thought/worked.
                      const turnDurationMs = hasAnchor
                        ? (entryIds[userIdx] ? getTurnDurationMs(messages, userIdx, endIdx) : undefined)
                          ?? getFallbackTurnDurationMs(messages, userIdx, endIdx)
                        : undefined;

                      const finalViews = getFinalAnswerViews(finalAnswerViewCache, messages[finalAssistantIdx] as AssistantMessage);
                      const finalAnswerMessage = finalViews.answer;

                      const processViews: Array<ReactNode | ((rows: ProcessRow[]) => void)> = [];
                      const renderSteps = (limit = Infinity) => {
                        const rows: ProcessRow[] = [];
                        for (const step of processViews.slice(-limit)) {
                          if (typeof step === "function") step(rows);
                          else rows.push({ render: () => step });
                        }
                        return renderProcessRows(rows, toolResultsMap, toolClocks, false);
                      };
                      // processViews also holds the notice lines of steps that show nothing else.
                      let processMessageCount = 0;
                      let hasThinking = false;
                      let processToolCount = grouped.size;
                      let processRefIdx: number | undefined;
                      let revealProcess = false;

                      for (let processIdx = userIdx + 1; processIdx <= finalAssistantIdx; processIdx++) {
                        if (plans.cards.has(processIdx)) {
                          appendPlanCards(processIdx, processViews, recordRows.get(processIdx));
                          processMessageCount++;
                        }
                        if (grouped.has(processIdx)) continue;
                        const processMessage = messages[processIdx];
                        if (processMessage.role === "custom") {
                          // Not counted either: a turn whose only extra is a hidden message has no process details.
                          if (isHiddenCustomMessage(processMessage)) continue;
                          revealProcess ||= Boolean(pendingSearchScroll && pendingSearchScroll.entryId === entryIds[processIdx]);
                          processMessageCount += 1;
                          processViews.push(rows => rows.push({ render: () => renderMessage(processIdx, { attachRef: false, keyPrefix: "process" }) }));
                          continue;
                        }
                        if (processMessage.role !== "assistant") continue;
                        const message = processIdx === finalAssistantIdx ? finalViews.process : processMessage;
                        // The final message's notices go under its answer when it has one.
                        const withNotices = processIdx !== finalAssistantIdx || !finalAnswerMessage;
                        const blocks = getDisplayableAssistantBlocks(message);
                        if (blocks.length === 0) {
                          const notices = withNotices ? getTranscriptNotices(processMessage) : [];
                          if (notices.length > 0) processViews.push(<TranscriptNoticeLines key={`process-notices-${messageKeys[processIdx]}`} notices={notices} />);
                          continue;
                        }
                        processRefIdx ??= visibleRefIndexByMessage.get(processIdx);
                        hasThinking ||= blocks.some(block => block.type === "thinking");
                        processToolCount += countToolCallBlocks(blocks);
                        processMessageCount += 1;
                        const searchHit = Boolean(pendingSearchScroll && entryIds[processIdx] === pendingSearchScroll.entryId && (!searchBlock || blocks.includes(searchBlock)));
                        revealProcess ||= searchHit;
                        processViews.push(rows => {
                          const render = (part: AssistantMessage, offset: number) => renderMessage(processIdx, {
                            attachRef: false, keyPrefix: `process-${offset}`, messageOverride: part, blockOffset: offset,
                            showTimestamp: false, withNotices, processMode: "folded",
                          });
                          if (searchHit || (withNotices && getTranscriptNotices(processMessage).length) ||
                              ["error", "aborted", "length"].includes(message.stopReason ?? "")) {
                            rows.push({ render: () => render(message, 0) });
                          } else appendProcessRows(rows, message, toolResultsMap, render);
                        });
                      }

                      // A tool result may be the last entry of an interrupted turn.
                      for (let i = finalAssistantIdx + 1; i < endIdx; i++) {
                        if (!plans.cards.has(i)) continue;
                        appendPlanCards(i, processViews, recordRows.get(i));
                        processMessageCount++;
                      }
                      if (processMessageCount === 0) {
                        rendered.push(...renderSteps());
                        if (finalAnswerMessage && hasAnchor) {
                          rendered.push(
                            <div key={`process-duration-${messageKeys[groupStartIdx]}`}>
                              <ProcessDetailsGroup
                                messageCount={0}
                                toolCallCount={0}
                                durationMs={turnDurationMs}
                                t={t}
                              />
                            </div>,
                          );
                        }
                      } else if (processViews.length > 0) {
                        const answered = collapsesProcessDetails(finalAnswerMessage);
                        // The steps inside the fold: the final message's own notices and usage go under its answer.
                        const foldedMessages = messages.slice(userIdx + 1, finalAnswerMessage ? finalAssistantIdx : finalAssistantIdx + 1);
                        rendered.push(
                          <div
                            key={processKey}
                            ref={processRefIdx === undefined ? undefined : (el) => { messageRefs.current[processRefIdx] = el; }}
                          >
                            {/* Re-key on answer availability: useState reads defaultExpanded only
                                on mount, so a turn first rendered without an answer (expanded)
                                would otherwise stay open once its answer shows up, e.g. when
                                switching between an answered and an unanswered leaf of the same
                                turn. Manual toggles survive every other re-render. */}
                            <ProcessDetailsGroup hasThinking={hasThinking} expansion={processExpansion} expansionKey={`${messageKeys[groupStartIdx]}-${answered}`} key={answered ? "answered" : "unanswered"} messageCount={processMessageCount} toolCallCount={processToolCount} durationMs={turnDurationMs} cost={sumCost(foldedMessages)} cacheMisses={summarizeCacheMisses(foldedMessages)} defaultExpanded={!answered} reveal={revealProcess} t={t}>
                              {renderSteps}
                            </ProcessDetailsGroup>
                          </div>,
                        );
                      }

                      if (finalAnswerMessage) {
                        // Each tool call is stored as its own assistant entry, so the
                        // final answer alone carries no record of what the turn wrote.
                        // Gather the turn's assistant blocks and derive the file list
                        // from the write/edit calls among them.
                        const turnContent: AssistantContentBlock[] = [];
                        for (let i = Math.max(userIdx, executionStart) + 1; i <= finalAssistantIdx; i++) {
                          const m = messages[i];
                          if (m?.role === "assistant") {
                            for (const b of (m as AssistantMessage).content ?? []) turnContent.push(b);
                          }
                        }
                        const answerText = (finalAnswerMessage.content ?? [])
                          .filter((b): b is { type: "text"; text: string } => b.type === "text")
                          .map((b) => b.text)
                          .join("\n");
                        const submittedPlan = [...plans.submissions].some(i => i >= groupStartIdx && i > executionStart && i < endIdx);
                        const writtenFiles = submittedPlan ? undefined : keepWrittenFiles(
                          finalViews,
                          collectTurnDisplayFiles(turnContent, toolResultsMap, answerText, messageCwd, {
                            start: messages[groupStartIdx]?.timestamp, end: finalAnswerMessage.timestamp,
                          }).filter(f => !plans.documents.has(f.filePath)),
                        );
                        if (processMessageCount > 0 || (hasAnchor && turnDurationMs !== undefined)) {
                          rendered.push(<div key={`answer-divider-${messageKeys[groupStartIdx]}`} className="uwork-answer-divider" aria-hidden="true" />);
                        }
                        rendered.push(renderMessage(finalAssistantIdx, {
                          messageOverride: finalAnswerMessage,
                          writtenFiles,
                          // Duration is now shown consistently on the ZCode worked/thought divider above.
                          turnDurationMs: undefined,
                          recoverTruncation: endIdx === messages.length && !isStreaming && !hasAssistantAnswer(finalAnswerMessage),
                        }));
                      }
                      for (let renderIdx = finalAssistantIdx + 1; renderIdx < endIdx; renderIdx++) {
                        if (!grouped.has(renderIdx)) rendered.push(renderMessage(renderIdx));
                      }
                      return rendered;
                  }} />
                </div>
              </>;
            })()}
            {messages.length === 0 && isStreaming && hasStreamingContent && (
              <StreamingReply store={streamingStore} onCommit={updatePromptAnchor} toolResults={toolResultsMap} modelNames={modelNames} cwd={messageCwd} onOpenFile={onOpenFile} onOpenSubagent={onOpenSubagent} onOpenPluginByServer={onOpenPluginByServer} />
            )}

            {isCompacting && (
              <div className="uwork-live-status break-words py-2 text-[13.5px]">
                <WorkingLoader size={18} />
                <span className="uwork-shimmer-text">{phaseLabel(agentPhase, t, true, (queuedMessages?.steering.length ?? 0) + (queuedMessages?.followUp.length ?? 0))}</span>
              </div>
            )}

            {agentRunning && !isCompacting && messages.length === 0 && !hasStreamingContent && (
              <div className="process-activity uwork-shimmer-text" role="status">正在处理</div>
            )}

            {bashRunning && !pendingBash && (
              <div className="uwork-live-status py-2 text-[13px]">
                <span className="uwork-live-status-orb" aria-hidden="true">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" className="uwork-process-spinner">
                    <circle cx="12" cy="12" r="8.5" strokeOpacity="0.22" />
                    <path d="M20.5 12a8.5 8.5 0 0 0-8.5-8.5" />
                  </svg>
                </span>
                <span className="uwork-shimmer-text">{t("chat.runningCommand")}</span>
              </div>
            )}

            {pendingBash && !pendingBash.result && (
              <CommandStatus key={pendingBash.startedAt} id={`bash-${pendingBash.startedAt}`} label="执行命令" running
                command={pendingBash.command} output={pendingBash.liveOutput} />
            )}
            {pendingBash?.result && (
              <MessageView
                message={{
                  role: "bashExecution",
                  command: pendingBash.command,
                  ...pendingBash.result,
                  excludeFromContext: pendingBash.excludeFromContext,
                  timestamp: pendingBash.startedAt,
                } as BashExecutionMessage}
                sessionId={session?.id ?? sessionIdRef.current ?? undefined}
                onOpenSubagent={onOpenSubagent}
              />
            )}

            <div ref={promptAnchorSpacerRef} aria-hidden="true" />
            </div>
          </div>
        </div>
        {/* UWork-style left turn navigator rail */}
        {!quick && !isMobile && !pendingScrollRestore && (
          <div className="uwork-turn-navigator-host">
            <ChatMinimap
              messages={messages}
              getStreamingMessage={getStreamingMessage}
              scrollContainer={scrollContainerRef}
              messageRefs={messageRefs}
              onRevealHistory={revealHistoryForMinimap}
              turnsBefore={earlierTurnCount}
              turnAnchors={turnAnchors}
            />
          </div>
        )}
        </>}
      </div>

      {quoteSelectionEnabled && (
        <QuoteSelectionPopover
          rootRef={messageContentRef}
          chatInputRef={chatInputRef}
          startSideChat={onSideSession && !isHiddenRelation(session?.relation) ? startSideChat : undefined}
        />
      )}

      <div className={`relative flex min-h-0 flex-col${isEmptyNew ? " office-home" : ""}`}>
        {!isEmptyNew && (
          <div
            style={{
              position: "absolute",
              bottom: "100%",
              left: 0,
              // Centred over the transcript's column: the minimap and the scrollbar's gutter stay out.
              right: `calc(${isMobile ? 0 : CHAT_MINIMAP_WIDTH}px + var(--chat-scrollbar, 0px))`,
              display: "flex",
              justifyContent: "center",
              paddingBottom: 10,
              pointerEvents: "none",
              zIndex: 20,
            }}
          >
            <button
              type="button"
              className={`chat-scroll-to-bottom${showScrollToBottom && !pendingScrollRestore ? " is-visible" : ""}`}
              title={t("chat.scrollToLatest")}
              aria-label={t("chat.scrollToLatest")}
              onClick={scrollToLatest}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 5v14M5 12l7 7 7-7" />
              </svg>
            </button>
          </div>
        )}
        {/* The brand (the logo, "PiStudio" and its versions line), then the
            project/worktree row right above the composer, all on the
            composer's left edge (.new-session-brand, .new-session-meta and
            .new-session-context in app/globals.css; the side padding and
            width are inline here). */}
        {isEmptyNew && !quick && <UWorkDraftEmptyState />}
        {chatInputElement}
        {isEmptyNew && !panel && <OfficeSuggestions mobile={isMobile} onPick={prompt => {
          const input = chatInputRef?.current;
          input?.focus();
          input?.setText(prompt);
        }} />}
        <ExtensionStatusBar
          statuses={extensionStatuses.filter(keepDisplay)}
          widgets={extensionWidgets.filter(keepDisplay)}
          onCommand={handleSend}
          commandsDisabled={sessionBusy}
        />
      </div>
      {isEmptyNew && <div className="min-h-0 flex-1" />}
      {forkPickerOpen && (
        <DirectoryPicker
          busy={forkPickerBusy}
          error={forkPickerError}
          onCancel={() => {
            setForkPickerOpen(false);
            setForkPickerError(null);
          }}
          onSelect={(path) => void handleForkPick(path)}
        />
      )}
    </div>
    </WebCardContext.Provider>
  );
}

// The reply being streamed: the one part of the chat a chunk re-renders.
function SideChatDivider() {
  const { t } = useI18n();
  return (
    // Bottom margin only: the row above keeps its own gap (useSkipOffscreenRows).
    <div role="separator" className="mb-4 flex items-center gap-3 text-xs" style={{ color: "var(--text-dim)" }}>
      <span className="h-px flex-1" style={{ background: "var(--border)" }} />
      <span>{t("sideChat.divider")}</span>
      <span className="h-px flex-1" style={{ background: "var(--border)" }} />
    </div>
  );
}

type ProcessRow = { call?: ToolCallContent; tool?: ToolCallContent; thought?: boolean; render: () => ReactNode };

// Keep each original block available when the user opens a summary.
function appendProcessRows(rows: ProcessRow[], message: AssistantMessage, results: Map<string, ToolResultMessage>,
  render: (part: AssistantMessage, offset: number) => ReactNode, streaming = false, liveStage = streaming) {
  const { content } = message;
  for (let offset = 0; offset < content.length; offset++) {
    const block = content[offset];
    if (!block || (block.type === "text" && !block.text.trim()) ||
        (block.type === "thinking" && !streaming && !block.deferred && !block.thinking.trim())) continue;
    const tool = block.type === "toolCall" && canGroupTool(block, results, liveStage) ? block : undefined;
    const part = splitAssistantBlockMessage(message, offset);
    rows.push({
      call: block.type === "toolCall" ? block : undefined, tool, thought: block.type === "thinking",
      render: () => render(part, offset),
    });
  }
}

const StreamingReply = memo(function StreamingReply({ store, onCommit, rows = [], waiting, toolClocks, toolResults, modelNames, cwd, onOpenFile, onOpenSubagent, onOpenPluginByServer }: {
  store: StreamingStore;
  rows?: ProcessRow[];
  waiting?: boolean;
  toolClocks?: import("@/lib/tool-clock").ToolClocks;
  /** Runs after each chunk is in the DOM. */
  onCommit: () => void;
  toolResults: Map<string, ToolResultMessage>;
  modelNames: Record<string, string>;
  cwd?: string;
  onOpenFile?: (filePath: string, target?: FileLinkTarget) => void;
  onOpenSubagent?: (sessionId: string, label: string) => void;
  onOpenPluginByServer?: (serverName: string, filePath?: string) => void;
}) {
  const message = useStreamingSelector(store, selectStreamingMessage);
  useLayoutEffect(onCommit, [message, onCommit]);
  const live = [...rows];
  if (message) appendProcessRows(live, message, toolResults, (part, offset) => (
    <Fragment key={offset}>
      <MessageView key={streamRateKey(message)} message={part} blockOffset={offset} toolResults={toolResults} processMode="live"
        toolClocks={toolClocks} isStreaming modelNames={modelNames} cwd={cwd} onOpenFile={onOpenFile}
        onOpenSubagent={onOpenSubagent} onOpenPluginByServer={onOpenPluginByServer} />
    </Fragment>
  ), true);
  return <div className="process-live">
    {renderProcessRows(live, toolResults, toolClocks, true)}
    {!live.length && waiting && <div className="process-activity uwork-shimmer-text" role="status">正在处理</div>}
  </div>;
});

function renderProcessRows(live: ProcessRow[], toolResults: Map<string, ToolResultMessage>,
  toolClocks?: import("@/lib/tool-clock").ToolClocks, active = false) {
  const views: ReactNode[] = [];
  const recovered = recoveredReads(live, toolResults);
  for (const { start, rows: run, tools } of processRuns(live)) {
    const id = run[0].call?.toolCallId;
    if (id && recovered.has(id)) {
      views.push(<details key={id} className="text-xs text-text-muted">
        <summary className="cursor-pointer">已重新读取文件</summary>
        {run[0].render()}
      </details>);
      continue;
    }
    const current = active && start + run.length === live.length;
    if (active && !tools.length && run[0].thought) {
      if (current) views.push(<div key={`thought-${start}`} className="process-activity uwork-shimmer-text" role="status">正在思考</div>);
      continue;
    }
    if (!tools.length || (!active && run.length === 1)) {
      run.forEach((row, index) => views.push(<Fragment key={`body-${start + index}`}>{row.render()}</Fragment>));
      continue;
    }
    views.push(
      <LiveProcessGroup key={tools[0].toolCallId || `live-${start}`} tools={tools} results={toolResults} clocks={toolClocks} active={active} current={current}>
        {() => run.map((row, index) => <Fragment key={index}>{row.render()}</Fragment>)}
      </LiveProcessGroup>,
    );
  }
  return views;
}

// A one-line notice is exactly as tall as its entrance animation pins it, and
// its line sits dead centre: the two 1px borders, a 21px line box (14px at
// line-height 1.5) and this padding twice add up to 60px. Letting the card's
// min-height take the leftover instead leaves the top-aligned text 4.5px above
// the centre, since the rest of the leftover stays under it.
const NOTICE_MIN_HEIGHT_PX = 60;
const NOTICE_LINE_BOX_PX = 21;
const NOTICE_TEXT_PADDING_Y_PX = (NOTICE_MIN_HEIGHT_PX - 2 - NOTICE_LINE_BOX_PX) / 2;
// Toast 整体高度上限；文本区高度上限 = 整体上限 - 上下边框（全局 box-sizing: border-box，
// 文本区的 max-height 已包含它自己的上下 padding，不能再减一次）
const NOTICE_MAX_HEIGHT_PX = 500;
const NOTICE_TEXT_MAX_HEIGHT_PX = NOTICE_MAX_HEIGHT_PX - 2;

function NoticeShelf({ notices, floating = false, onPauseChange }: { notices: NoticeItem[]; floating?: boolean; onPauseChange?: (id: string | null) => void }) {
  if (notices.length === 0) return null;
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        // Right-anchored: every toast's right edge aligns here, widths extend leftward
        alignItems: "flex-end",
        marginBottom: floating ? 0 : 10,
        // Never taller than the box it floats in, the transcript's above the
        // composer: a stack that does not fit scrolls there (#1780). The scroll
        // box clips, so its padding keeps the cards' shadows inside it.
        ...(floating ? {
          maxHeight: "100%",
          overflowY: "auto",
          overscrollBehavior: "contain",
          scrollbarWidth: "thin",
          padding: "4px 12px 24px",
          marginTop: -4,
          marginLeft: -12,
          marginRight: -12,
        } as const : {}),
      }}
    >
      {notices.map((notice, index) => {
        const color = notice.type === "error"
          ? "var(--danger)"
          : notice.type === "warning"
            ? "var(--warning)"
            : notice.type === "success"
              ? "var(--success)"
              : "var(--accent)";
        return (
          <div
            key={notice.id}
            className="notice-shelf-item"
            onMouseEnter={() => onPauseChange?.(notice.id)}
            onMouseLeave={(event) => {
              if (!event.currentTarget.contains(document.activeElement)) onPauseChange?.(null);
            }}
            onFocus={() => onPauseChange?.(notice.id)}
            onBlur={(event) => {
              if (!event.currentTarget.matches(":hover")) onPauseChange?.(null);
            }}
            style={{
              display: "flex",
              // Top-align children so the type dot sits by the first line on multi-line toasts
              alignItems: "flex-start",
              gap: 10,
              minHeight: NOTICE_MIN_HEIGHT_PX,
              height: "auto",
              // 整体高度上限：超出后由文本区内部滚动承担（见下方 span 的 overflowY），
              // 容器自身保持 hidden，小圆点固定在顶部不随文本滚动
              maxHeight: NOTICE_MAX_HEIGHT_PX,
              // The floating wrapper is pointerEvents:"none" (click-through by design),
              // so the toast itself must opt back into interactivity or hover events never reach it
              pointerEvents: "auto",
              marginBottom: index === notices.length - 1 ? 0 : 6,
              // Each card keeps its height; the shelf scrolls instead of squeezing them
              flexShrink: 0,
              overflow: "hidden",
              borderRadius: 14,
              border: "1px solid color-mix(in srgb, var(--border) 70%, transparent)",
              background: "var(--bg)",
              color: "var(--text-muted)",
              width: "fit-content",
              maxWidth: "min(100%, 620px)",
              boxShadow: floating
                ? "0 1px 2px rgba(15,23,42,0.05), 0 10px 28px -14px rgba(15,23,42,0.24)"
                : "0 1px 2px rgba(15,23,42,0.04), 0 8px 24px -12px rgba(15,23,42,0.10)",
              fontSize: 14,
              lineHeight: 1.5,
              transformOrigin: "top right",
              // Use backwards fill for the entrance animation so height styles return to
              // inline styles once it finishes; otherwise the keyframe's fixed 60px would
              // stick around in fill mode and permanently clamp the expanded toast
              animation: notice.exiting
                ? "notice-shelf-out 0.18s ease-in forwards"
                : "notice-shelf-in 0.18s ease-out backwards",
              padding: "0 12px",
            }}
          >
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: "50%",
                background: color,
                flexShrink: 0,
                // Align with the optical center of the first text line: the text's
                // vertical padding + (21px line box - 7px dot) / 2
                marginTop: NOTICE_TEXT_PADDING_Y_PX + 7,
              }}
            />
            {/* Full text by default: pre-line preserves \n (nowrap/normal collapse
                newlines into spaces) and long lines wrap instead of truncating;
                content taller than the cap scrolls inside the text area */}
            <span
              tabIndex={0}
              style={{ padding: `${NOTICE_TEXT_PADDING_Y_PX}px 0`, minWidth: 0, maxWidth: "100%", maxHeight: NOTICE_TEXT_MAX_HEIGHT_PX, overflowY: "auto", scrollbarWidth: "thin", whiteSpace: "pre-line", wordBreak: "break-word" }}
            >
              {splitNoticeText(notice.message).map((part, partIndex) => part.kind === "art" ? (
                // A terminal QR code or bar (#755): every space kept, rows touching, and a
                // font stack whose first font has the blocks too (the bundled Noto subset
                // has none, so spaces and blocks would come from fonts of different widths).
                <span
                  key={partIndex}
                  style={{
                    display: "inline-block",
                    verticalAlign: "top",
                    maxWidth: "100%",
                    overflowX: "auto",
                    whiteSpace: "pre",
                    fontFamily: "Menlo, Consolas, 'DejaVu Sans Mono', monospace",
                    lineHeight: 1,
                    color: "var(--text)",
                  }}
                >
                  {part.text}
                </span>
              ) : <Fragment key={partIndex}>{splitNoticeLinks(part.text).map((piece, pieceIndex) => piece.kind === "link" ? (
                <a
                  key={`${partIndex}-${pieceIndex}`}
                  href={piece.text}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: "var(--accent)", textDecoration: "underline", textUnderlineOffset: 2, wordBreak: "break-all" }}
                >
                  {piece.text}
                </a>
              ) : piece.text)}</Fragment>)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

type ExtensionDialogRequest = Extract<ExtensionUiRequest, { method: "select" | "confirm" | "input" | "editor" }>;

function getExtensionDialogSummary(request: ExtensionDialogRequest): string | undefined {
  if (request.method === "select" && request.options.length > 0) return stripAnsi(request.options[0]);
  if (request.method === "confirm") {
    const firstLine = stripAnsi(request.message).split("\n").find((line) => line.trim());
    return firstLine?.trim();
  }
  return undefined;
}

/** "+N more": requests of the same kind queued behind the one on screen, each shown once that one closes. */
function ExtensionWaitingCount({ count }: { count: number }) {
  const { t } = useI18n();
  if (count <= 0) return null;
  return (
    <span style={{ fontSize: 11, fontWeight: 650, color: "var(--accent)", whiteSpace: "nowrap", flexShrink: 0 }}>
      {t("chat.extensionMoreWaiting", { count })}
    </span>
  );
}

/** Corner brackets pointing outward; when expanded they point inward (restore). */
function ExtensionSizeIcon({ expanded }: { expanded: boolean }) {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {expanded
        ? <path d="M3.5 1v2.5H1M6.5 1v2.5H9M6.5 9v-2.5H9M3.5 9v-2.5H1" />
        : <path d="M1 3.5V1h2.5M6.5 1H9v2.5M9 6.5V9H6.5M3.5 9H1V6.5" />}
    </svg>
  );
}

function ExtensionDialog({
  request,
  waitingCount,
  onRespond,
}: {
  request: ExtensionDialogRequest;
  /** Further dialogs queued behind this one; each opens after this one is answered. */
  waitingCount: number;
  onRespond: (request: ExtensionDialogRequest, response: { value: string } | { confirmed: boolean } | { cancelled: true }) => void;
}) {
  const { t } = useI18n();
  const [value, setValue] = useState(request.method === "editor" ? request.prefill ?? "" : "");
  const [collapsed, setCollapsed] = useState(false);
  // Dialogs open at the historical width and grow only when their own content cannot
  // fit (a code block or table that would scroll sideways), so no extension has to ask
  // for room. The maximize button is the user's own override for this dialog (#947).
  const dialogRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [fitWidth, setFitWidth] = useState<number | null>(null);
  const [full, setFull] = useState(false);
  const toggleFull = useCallback(() => setFull((prev) => !prev), []);
  const [now, setNow] = useState(() => Date.now());
  const focusFirstOption = useCallback((element: HTMLDivElement | null) => element?.focus(), []);
  const summary = getExtensionDialogSummary(request);
  const remainingSeconds = request.expiresAt === undefined
    ? null
    : Math.max(0, Math.ceil((request.expiresAt - now) / 1000));

  useLayoutEffect(() => {
    if (collapsed) return;
    const dialog = dialogRef.current;
    const body = bodyRef.current;
    if (!dialog || !body) return;
    let disposed = false;
    const fit = () => {
      if (disposed) return;
      const blocks = body.querySelectorAll<HTMLElement>("pre, .markdown-table-wrap");
      if (blocks.length === 0) return;
      // Code fences wrap their long lines; measured unwrapped, they still widen
      // the dialog as far as the screen allows and wrap only past that. The
      // class is an attribute change, which the observer below does not watch.
      body.classList.add("extension-dialog-measuring");
      const overflows = Array.from(blocks, (block) => block.scrollWidth - block.clientWidth);
      body.classList.remove("extension-dialog-measuring");
      const needed = fitExtensionDialogWidth(dialog.offsetWidth, overflows);
      // Only ever grow: shrinking again would make the dialog jump while it is read.
      if (needed !== null) setFitWidth((prev) => (prev !== null && prev >= needed ? prev : needed));
    };
    fit();
    // Highlighted code replaces its plain fallback after the first paint, and a web
    // font can change glyph widths once it arrives.
    const mutations = new MutationObserver(fit);
    mutations.observe(body, { childList: true, subtree: true, characterData: true });
    void document.fonts?.ready.then(fit);
    return () => {
      disposed = true;
      mutations.disconnect();
    };
  }, [collapsed]);

  useEffect(() => {
    if (request.expiresAt === undefined) return;
    // The server closes expired requests via extension_ui_closed.
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [request.expiresAt]);

  const countdown = remainingSeconds !== null && (
    <span style={{ fontSize: 11, color: "var(--text-dim)", whiteSpace: "nowrap", flexShrink: 0 }}>
      {t("chat.extensionExpiresIn", { seconds: remainingSeconds })}
    </span>
  );

  const submitValue = () => {
    if (request.method === "confirm") {
      onRespond(request, { confirmed: true });
    } else {
      onRespond(request, { value });
    }
  };

  return (
    <div
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        event.preventDefault();
        event.stopPropagation();
        onRespond(request, { cancelled: true });
      }}
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 90,
        display: "flex",
        alignItems: collapsed ? "flex-start" : "center",
        justifyContent: "center",
        padding: 20,
        pointerEvents: "none",
      }}
    >
      {collapsed ? (
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          aria-expanded={false}
          style={{
            pointerEvents: "auto",
            display: "flex",
            alignItems: "center",
            gap: 10,
            maxWidth: "min(560px, 100%)",
            width: "100%",
            padding: "10px 12px",
            border: "1px solid var(--border)",
            borderRadius: 8,
            background: "var(--bg)",
            boxShadow: "0 12px 32px rgba(0,0,0,0.18)",
            color: "var(--text)",
            cursor: "pointer",
            textAlign: "left",
          }}
        >
          <span style={{ fontSize: 11, fontWeight: 650, color: "var(--accent)", flexShrink: 0 }}>
            {t("chat.extensionPending")}
          </span>
          <span style={{ fontSize: 13, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1, minWidth: 0 }}>
            {stripAnsi(request.title)}
          </span>
          {summary && (
            <span style={{ fontSize: 12, color: "var(--text-dim)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "34%", flexShrink: 1 }}>
              {summary}
            </span>
          )}
          <ExtensionWaitingCount count={waitingCount} />
          {countdown}
          <span style={{ fontSize: 12, color: "var(--text-muted)", flexShrink: 0 }}>
            {t("chat.extensionExpand")}
          </span>
        </button>
      ) : (
      <div
        ref={dialogRef}
        role="dialog"
        className="motion-open-dialog"
        aria-label={stripAnsi(request.title)}
        style={{
          pointerEvents: "auto",
          // "Full" fills the content region above the composer: the overlay is inset:0 with
          // 20px padding, so 100% keeps that breathing room without covering the input.
          width: full ? "100%" : `min(${fitWidth ?? EXTENSION_DIALOG_BASE_WIDTH}px, 100%)`,
          maxHeight: full ? "100%" : "min(760px, 100%)",
          display: "flex",
          flexDirection: "column",
          border: "1px solid var(--border)",
          borderRadius: 8,
          background: "var(--bg)",
          boxShadow: "0 20px 60px rgba(0,0,0,0.28)",
          overflow: "hidden",
        }}
      >
        <div style={{ flexShrink: 1, minHeight: 0, display: "flex", alignItems: "flex-start", gap: 8, padding: "12px 14px", borderBottom: "1px solid var(--border)", maxHeight: "50vh", overflowY: "auto" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            {/* Pi's TUI shows the title verbatim, newlines included; select/input have no
                separate message field, so extensions put multi-line text here. */}
            <div style={{ color: "var(--text)", fontSize: 14, fontWeight: 650, lineHeight: 1.45, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{stripAnsi(request.title)}</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 3, color: "var(--text-dim)", fontSize: 11, fontFamily: "var(--font-mono)" }}>
              <span>{t("chat.extensionRequest")}</span>
              <ExtensionWaitingCount count={waitingCount} />
              {countdown}
            </div>
          </div>
          <button
            type="button"
            onClick={toggleFull}
            title={full ? t("chat.extensionRestoreSize") : t("chat.extensionMaximize")}
            aria-label={full ? t("chat.extensionRestoreSize") : t("chat.extensionMaximize")}
            style={{
              display: "grid",
              placeItems: "center",
              width: 28,
              height: 28,
              borderRadius: 6,
              border: "1px solid var(--border)",
              background: "var(--bg-panel)",
              color: "var(--text-muted)",
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            <ExtensionSizeIcon expanded={full} />
          </button>
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            aria-expanded={true}
            title={t("chat.extensionCollapse")}
            aria-label={t("chat.extensionCollapse")}
            style={{
              display: "grid",
              placeItems: "center",
              width: 28,
              height: 28,
              borderRadius: 6,
              border: "1px solid var(--border)",
              background: "var(--bg-panel)",
              color: "var(--text-muted)",
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="2 3.5 5 6.5 8 3.5" />
            </svg>
          </button>
        </div>

        <div
          ref={bodyRef}
          style={{
            padding: 14,
            flex: "1 1 auto", minHeight: 0, overflowY: "auto",
          }}
        >
          {request.method === "confirm" && (
            <MarkdownBody>{stripAnsi(request.message)}</MarkdownBody>
          )}
          {request.method === "select" && (
            <div
              onKeyDown={(event) => {
                if (!["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft", "Home", "End"].includes(event.key)) return;
                const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-extension-option]"));
                const index = buttons.indexOf(event.target as HTMLElement);
                if (index < 0) return;
                event.preventDefault();
                const next = event.key === "Home" ? 0
                  : event.key === "End" ? buttons.length - 1
                  : (index + (event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
                buttons[next].focus({ preventScroll: true });
                buttons[next].scrollIntoView({ block: "nearest" });
              }}
              style={{ display: "grid", gap: 8 }}
            >
              {request.options.map((option, index) => (
                <div
                  key={option}
                  role="button"
                  tabIndex={0}
                  data-extension-option
                  aria-label={stripAnsi(option)}
                  ref={index === 0 ? focusFirstOption : undefined}
                  onClick={() => onRespond(request, { value: option })}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    onRespond(request, { value: option });
                  }}
                  style={{
                    width: "100%",
                    padding: "9px 10px",
                    borderRadius: 7,
                    border: "1px solid var(--border)",
                    background: "var(--bg-panel)",
                    color: "var(--text)",
                    cursor: "pointer",
                    textAlign: "left",
                    fontSize: 13,
                    overflowWrap: "anywhere",
                    // Match the scroller's padding so keyboard navigation never parks the
                    // option flush against the edge, where whole-pixel scroll snapping and
                    // overflow clipping cut off its focus ring.
                    scrollMargin: 14,
                  }}
                >
                  <div inert>
                    <MarkdownBody>{stripAnsi(option)}</MarkdownBody>
                  </div>
                </div>
              ))}
            </div>
          )}
          {request.method === "input" && (
            <input
              autoFocus
              value={value}
              placeholder={request.placeholder}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) submitValue();
              }}
              style={{
                width: "100%",
                padding: "9px 10px",
                borderRadius: 7,
                border: "1px solid var(--border)",
                background: "var(--bg-panel)",
                color: "var(--text)",
                outline: "none",
                fontSize: 13,
              }}
            />
          )}
          {request.method === "editor" && (
            <textarea
              autoFocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) submitValue();
              }}
              style={{
                width: "100%",
                minHeight: 220,
                padding: 10,
                borderRadius: 7,
                border: "1px solid var(--border)",
                background: "var(--bg-panel)",
                color: "var(--text)",
                outline: "none",
                resize: "vertical",
                fontSize: 13,
                lineHeight: 1.55,
                fontFamily: "var(--font-mono)",
              }}
            />
          )}
        </div>

        <div style={{ flexShrink: 0, display: "flex", justifyContent: "flex-end", gap: 8, padding: "10px 14px", borderTop: "1px solid var(--border)", background: "var(--bg-panel)" }}>
          <button
            autoFocus={request.method === "confirm" || (request.method === "select" && request.options.length === 0)}
            onClick={() => onRespond(request, { cancelled: true })}
            style={{
              padding: "6px 10px",
              borderRadius: 6,
              border: "1px solid var(--border)",
              background: "var(--bg)",
              color: "var(--text-muted)",
              cursor: "pointer",
            }}
          >
             {t("chat.cancel")}
          </button>
          {request.method === "confirm" ? (
            <button
              onClick={submitValue}
              style={{
                padding: "6px 10px",
                borderRadius: 6,
                border: "1px solid var(--accent)",
                background: "var(--accent)",
                color: "var(--accent-contrast)",
                cursor: "pointer",
              }}
            >
               {t("chat.confirm")}
            </button>
          ) : request.method !== "select" ? (
            <button
              onClick={submitValue}
              style={{
                padding: "6px 10px",
                borderRadius: 6,
                border: "1px solid var(--accent)",
                background: "var(--accent)",
                color: "var(--accent-contrast)",
                cursor: "pointer",
              }}
            >
               {t("chat.submit")}
            </button>
          ) : null}
        </div>
      </div>
      )}
    </div>
  );
}

type ExtensionCustomRequest = Extract<ExtensionUiRequest, { method: "custom" }>;

function ExtensionCustomPanel({
  request,
  waitingCount,
  onInput,
  card,
}: {
  request: ExtensionCustomRequest;
  /** Further custom panels queued behind this one; each opens after this one closes. */
  waitingCount: number;
  onInput: (request: ExtensionCustomRequest, data: string) => void;
  /** The command's web card draws the request instead of its TUI lines (ADR 0008). */
  card: {
    sessionId: string;
    onAnswer: (requestId: string, value: unknown) => void;
    onMessage: (requestId: string, message: unknown) => void;
    onFallBack: (requestId: string) => void;
  } | null;
}) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const displayLines = normalizeCustomPanelLines(request.lines);
  const summary = displayLines.map(stripAnsi).find((line) => line.trim())?.trim();
  // A phone's soft keyboard has no arrows or Esc, which most panels navigate with.
  // The panel is keyed by its request, so a pending CTRL or ALT ends with it.
  const showExtraKeys = useTerminalExtraKeysVisible();
  const { modifiers, consumeModifiers, toggleModifier } = useTerminalModifiers();
  const sendTyped = (data: string) => onInput(request, applyTerminalModifiers(data, consumeModifiers()));
  // pi's TUI never turns on application cursor mode, so the terminal it runs in sends
  // CSI arrows (`ESC [ A`), as a hardware arrow key does here (toTerminalKeyData).
  const sendExtraKey = (key: TerminalExtraKey) => onInput(request, terminalExtraKeySequence(key, consumeModifiers(), false));

  useEffect(() => {
    if (!collapsed && !card) inputRef.current?.focus();
  }, [card, collapsed]);

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 95,
        display: "flex",
        alignItems: collapsed ? "flex-start" : "center",
        justifyContent: "center",
        padding: 20,
        pointerEvents: "none",
      }}
    >
      {collapsed ? (
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          aria-expanded={false}
          style={{
            pointerEvents: "auto",
            display: "flex",
            alignItems: "center",
            gap: 10,
            maxWidth: "min(920px, 100%)",
            width: "100%",
            padding: "10px 12px",
            border: "1px solid var(--border)",
            borderRadius: 8,
            background: "var(--bg)",
            boxShadow: "0 12px 32px rgba(0,0,0,0.18)",
            color: "var(--text)",
            cursor: "pointer",
            textAlign: "left",
          }}
        >
          <span style={{ fontSize: 11, fontWeight: 650, color: "var(--accent)", flexShrink: 0 }}>
            {t("chat.extensionPending")}
          </span>
          <span style={{ fontSize: 13, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1, minWidth: 0 }}>
            {t("chat.extensionPanel")}
          </span>
          {summary && (
            <span style={{ fontSize: 12, color: "var(--text-dim)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "34%", flexShrink: 1 }}>
              {summary}
            </span>
          )}
          <ExtensionWaitingCount count={waitingCount} />
          <span style={{ fontSize: 12, color: "var(--text-muted)", flexShrink: 0 }}>
            {t("chat.extensionExpand")}
          </span>
        </button>
      ) : (
      <div
        role="dialog"
        className="extension-custom-panel motion-open-dialog"
        onClick={(event) => {
          if (!card && !(event.target as HTMLElement).closest("button")) inputRef.current?.focus();
        }}
        style={{
          pointerEvents: "auto",
          position: "relative",
          // The extension already wrapped its lines to the width it asked for; show them
          // whole when that is wider than the usual 920px instead of scrolling sideways.
          // A card lays itself out in the usual width.
          width: card ? "min(920px, 100%)" : "max-content",
          minWidth: "min(920px, 100%)",
          maxWidth: "100%",
          maxHeight: "min(760px, 100%)",
          display: "flex",
          flexDirection: "column",
          border: "1px solid var(--border)",
          borderRadius: 8,
          background: "var(--bg)",
          boxShadow: "0 20px 60px rgba(0,0,0,0.28)",
          overflow: "hidden",
          outline: "none",
        }}
      >
        {!card && <CustomUiKeyInput ref={inputRef} onData={sendTyped} />}
        <div style={{ flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "10px 12px", borderBottom: "1px solid var(--border)" }}>
           <div style={{ color: "var(--text)", fontSize: 13, fontWeight: 650 }}>{t("chat.extensionPanel")}</div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <ExtensionWaitingCount count={waitingCount} />
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              aria-expanded={true}
              title={t("chat.extensionCollapse")}
              aria-label={t("chat.extensionCollapse")}
              style={{
                display: "grid",
                placeItems: "center",
                width: 28,
                height: 28,
                borderRadius: 6,
                border: "1px solid var(--border)",
                background: "var(--bg-panel)",
                color: "var(--text-muted)",
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="2 3.5 5 6.5 8 3.5" />
              </svg>
            </button>
            <button
              // A card closes as its own cancel() would. A TUI component gets Esc: pi's cancel key,
              // the one extensions listen for (pi-system-prompt closes on Esc or q, not Ctrl+C).
              // One that ignores it stays open, so its keys go back to it.
              onClick={() => {
                if (card) {
                  card.onAnswer(request.id, undefined);
                  return;
                }
                onInput(request, "\x1b");
                inputRef.current?.focus();
              }}
              style={{
                padding: "5px 9px",
                borderRadius: 6,
                border: "1px solid var(--border)",
                background: "var(--bg-panel)",
                color: "var(--text-muted)",
                cursor: "pointer",
                fontSize: 12,
              }}
            >
               {t("chat.close")}
            </button>
          </div>
        </div>
        {card ? (
          <div style={{ minHeight: 0, overflow: "auto" }}>
            <PanelErrorBoundary area="plugin-card" label="插件卡片">
              <PluginUiCard
                sessionId={card.sessionId}
                request={request}
                title={summary || t("chat.extensionPanel")}
                onAnswer={card.onAnswer}
                onMessage={card.onMessage}
                onFallBack={card.onFallBack}
              />
            </PanelErrorBoundary>
          </div>
        ) : (
          <pre
            style={{
              margin: 0,
              padding: 14,
              minHeight: 0,
              overflow: "auto",
              background: "var(--bg-panel)",
              color: "var(--text)",
              fontFamily: "var(--font-mono)",
              fontSize: 13,
              lineHeight: 1.45,
              whiteSpace: "pre",
            }}
          >
            <AnsiText text={displayLines.join("\n")} />
          </pre>
        )}
        {!card && showExtraKeys && <TerminalExtraKeys modifiers={modifiers} onKey={sendExtraKey} onToggleModifier={toggleModifier} />}
      </div>
      )}
    </div>
  );
}

function getUWorkTimeGreeting(date: Date): string {
  const hour = date.getHours();
  if (hour >= 5 && hour < 9) return "早上好呀，新的一天开始啦";
  if (hour >= 9 && hour < 12) return "上午好呀，有什么想让我帮忙的吗";
  if (hour >= 12 && hour < 14) return "中午好呀，要不要先休息一下";
  if (hour >= 14 && hour < 18) return "下午好呀，接下来交给我吧";
  if (hour >= 18 && hour < 23) return "晚上好呀，今天辛苦啦";
  return "夜深啦，别忘了照顾好自己哦";
}

function UWorkDraftEmptyState() {
  const [greeting, setGreeting] = useState("今天有什么工作，交给我吧");

  useEffect(() => {
    setGreeting(getUWorkTimeGreeting(new Date()));
  }, []);

  return (
    <div className="uwork-draft-empty-state">
      <p className="uwork-draft-greeting">{greeting}</p>
    </div>
  );
}
