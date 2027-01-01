"use client";

import type { MessageKey } from "@/lib/i18n/types";
import { useState, useCallback, useRef, useEffect, useLayoutEffect, useMemo, useSyncExternalStore, type RefObject } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useGlobalKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import { OpenSessionContext } from "./open-session-context";
import { useSidebarPeek } from "@/hooks/useSidebarPeek";
import peekStyles from "./SidebarPeek.module.css";
import { SessionSidebar, type SelectSessionOptions, type SessionSidebarControl } from "./SessionSidebar";
import { FileExplorer } from "./FileExplorer";
import { BlocksIcon, FolderOpenIcon, MessageCirclePlusIcon, MessageIcon, MoreIcon, PlusIcon, TerminalIcon } from "./SidebarIcons";
import { QuickSettings } from "./AppearanceControls";
import { UnitLoginOverlay } from "./UnitLoginOverlay";
import type { UnitAccountStatus } from "./EnterpriseAccount";
import { ChatWindow } from "./ChatWindow";
import { MaterialsPanel } from "./MaterialsPanel";
import { AutomationsPanel } from "./AutomationsPanel";
import { PluginMarketPanel } from "./PluginMarketPanel";
import { HeaderHelpMenu } from "./HeaderHelpMenu";
import { SidePanePluginLauncher, SidePanePluginTabView, type SidePaneOpenedPlugin } from "./SidePanePluginLauncher";
import { EMPTY_CHAT_TOOLBAR_STATE, type ChatToolbarFeed } from "@/lib/chat-toolbar-feed";
import { NewSessionContextBar, prefetchNewSessionContext, type NewSessionContextControl } from "./NewSessionContextBar";
import { hasPrefetchedModels, prefetchModels } from "@/hooks/useSessionModels";
import type { ChatScrollPosition } from "@/lib/chat-scroll-position";
import { SessionOutput, SessionOutputButton } from "./SessionOutput";
import { outputAutoOpen, type OutputSeen, type SessionOutputData } from "./session-output";
import summaryStyles from "./SessionOutput.module.css";
import { PlanDetail } from "./PlanPreview";
import { FileViewer } from "./FileViewer";
import { TabBar, type Tab } from "./TabBar";
import { LongLivedUiTab } from "./LongLivedUiTab";
import { LONG_LIVED_UI_TAB_PREFIX, type LongLivedUiFeed, type LongLivedUiTab as LongLivedUiTabInfo } from "@/lib/long-lived-ui-feed";
import { movePanelTab, orderPanelTabs, panelTabAfterClosing } from "@/lib/panel-tab-order";
import { isAudioPath, isVideoPath } from "@/lib/file-types";
import { dropDeletedFileTabs, movedFilePath, openFileTab, retargetFileTabId, retargetFileTabs, saveFileViewerState, saveParkedFileViewerState, switchFileWorkspace, updateKeptFileTabIds, type ParkedFileWorkspace } from "./file-tab-state";
import { dropFileDrafts, endFileDraft, hasUnsavedFileDraft, moveFileDrafts } from "@/lib/file-drafts";
import { SettingsPanel, SettingsSectionIcon } from "./SettingsPanel";
import { ProjectTrustDialog, type ProjectTrustFailure } from "./ProjectTrustDialog";
import { BranchNavigator, hasSessionBranches } from "./BranchNavigator";
import { SystemPromptPanel } from "./SystemPromptPanel";
import { ToolDefinitionsPanel } from "./ToolDefinitionsPanel";
import { ContextInspector } from "./ContextInspector";
import { PanelErrorBoundary } from "./PanelErrorBoundary";
import { installClientDiagnostics } from "@/lib/client-diagnostics";
import { HoverTooltip } from "./HoverTooltip";
import { AgentMiniStrip } from "./AgentMiniStrip";
import { AgentSessionPanel } from "./AgentSessionPanel";
import { DebugPanel, DebugPanelBoundary } from "./DebugPanel";
import { SessionChatPanel } from "./SessionChatPanel";
import { BrowserPanel } from "./BrowserPanel";
import { closeBrowser, openBrowserManually, useBrowserPanels } from "@/lib/browser-panel-client";
import { QuickSessionOverlay, QuickSessionPage, QUICK_CWD } from "./QuickSessionOverlay";
import { TerminalPanel } from "./TerminalPanel";
import { newTerminalTab, nextTerminalNumber, restoreTerminalTabs, terminalTabLabel, TERMINAL_TABS_KEY, type TerminalTab } from "./terminal-tab-state";
import { appendSideTab, restoreSideTabs, sideTabsKey } from "./side-tab-state";
import { useTheme } from "@/hooks/useTheme";
import { useFontPreferences } from "@/hooks/useFontPreferences";
import { useI18n } from "@/hooks/useI18n";
import { useIsMobile, useIsNarrowMobile } from "@/hooks/useIsMobile";
import { useViewportHeight } from "@/hooks/useViewportHeight";
import { useResizablePanel } from "@/hooks/useResizablePanel";
import { useAudio } from "@/hooks/useAudio";
import { noteSessionNavigation } from "@/lib/session-view-prefetch";
import { copyText } from "@/lib/clipboard";
import { pluginOpenerFor } from "@/lib/plugin-file-openers";
import { refreshPluginVisuals, usePluginVisuals } from "./MentionChip";
import { getFileName, getRelativeFilePath, joinFilePath, normalizeFilePathSlashes } from "@/lib/file-paths";
import { buildAtMentionText, buildAtMentionsText, buildFileLineMentionText } from "@/lib/file-fuzzy";
import {
  claimExtensionAttentionNotification,
  shouldShowBrowserNotification,
  showBrowserNotification,
} from "@/lib/browser-notifications";
import { setupPushSubscription } from "@/lib/push-client";
import { startPageVisibilityTracking } from "@/lib/page-debug";
import type { DebugClientSession } from "@/lib/debug-types";
import { getInitialNavigation, linkedSessionId, withTabOpen } from "@/lib/initial-navigation";
import { sidebarOpenAtBreakpoint, toggleSidebarOpen } from "@/lib/sidebar-open";
import { forgetRequestedCwd } from "@/lib/forget-requested-cwd";
import { clearTabOpenSession, getTabOpen, setTabOpenNewSession, setTabOpenSession } from "@/lib/tab-session";
import { mergeCatalogRow } from "./session-catalog-helpers";
import { clearDraft, getDraft, parkedNewSessionDraftKey, rekeyDraft } from "@/lib/draft-store";
import {
  contextForCwd,
  type NewSessionContext,
  type NewSessionMove,
  type NewSessionOptions,
  type NewSessionTarget,
  type ProjectChoice,
} from "@/lib/new-session-context";
import {
  clearLastOpen,
  getLastOpenSession,
  setLastOpenSession,
  workspaceKeyOf,
} from "@/lib/workspace-memory";
import {
  getDefaultRightPanelWidth,
  getRightPanelMaxWidth,
  getSidebarMaxWidth,
  RIGHT_PANEL_FALLBACK_WIDTH,
  RIGHT_PANEL_MAX_WIDTH,
  RIGHT_PANEL_MIN_WIDTH,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SPLIT_PANEL_MIN_WIDTH,
} from "@/lib/panel-layout";
import type { BlockingExtensionUiRequest, SessionInfo } from "@/lib/types";
import type { McpErrorResponse, ProjectTrustStatus } from "@/lib/api-types";
import { panelKey, encodePanel, decodePanel } from "@/lib/panel-snapshot";
import { panelAction } from "@/lib/diagram-panel";
import type { McpAppOpenEvent } from "@/lib/agent-events";
import { makeMcpAppTabId, McpAppTab, RIGHT_PANEL_MCP_APP_TAB_PREFIX, type McpAppTabData } from "./McpAppTab";
import type { ChatInputHandle } from "./ChatInput";
import type { AgentEndInfo, NewSessionChoices } from "@/hooks/useAgentSession";
import { formatActiveDuration, formatCompactCount, formatCostShort } from "@/lib/session-stats-format";
import type { FileViewerState } from "@/lib/file-viewer-state";
import type { FileLinkTarget } from "@/lib/file-links";
import { PRESET_READ_ONLY } from "@/lib/tool-presets";
import { createSideChat, deleteFamilyMember } from "@/lib/side-chat-client";
import { sideChatHit } from "@/lib/session-search-hit";
import { sessionDisplayTitle } from "@/lib/session-display-title";
import { getAgentStripMembers, getAgentsBadge, getSessionFamily, isHiddenRelation, sideChatTitle } from "@/lib/session-family";
import { getLastSettingsSection, settingsSectionRequiresProject, type SettingsSection } from "@/lib/settings-navigation";
import { focusIfLost } from "@/lib/stacked-dialog";
import { loadAgentStripLocked, saveAgentStripLocked } from "@/lib/agent-strip-lock";
import { claimDoneChime } from "@/lib/done-chime";
import { readJsonOrThrow } from "@/lib/fetch-json";
import { errorMessage } from "@/lib/errors";
import { missingCwdFromBody } from "@/lib/missing-cwd";

type SessionCopyField = "file" | "id" | "projectDir" | "gitBranch" | "gitWorktree";
type AutoNameStatus =
  | { kind: "idle" }
  | { kind: "naming" }
  | { kind: "success" }
  | { kind: "error"; message: string };

// app/globals.css: 36px, 44px on a phone or touch screen.
const TOP_BAR_ICON_BUTTON_SIZE = "var(--top-bar-height)";
const AGENT_PANEL_WIDTH = 420;
// pi's built-in tools that never change a file; any other tool may (#1144).
const READ_ONLY_TOOL_NAMES = new Set(PRESET_READ_ONLY);
const TOOL_END_REFRESH_MS = 1000;

/** Panel tab id of the last sub-agent tab, or null when there is none. */
const NO_LONG_LIVED_UI_TABS: readonly LongLivedUiTabInfo[] = [];
const noLongLivedUiTabs = () => NO_LONG_LIVED_UI_TABS;
const subscribeNowhere = () => () => {};

/** No toolbar feed to watch (no chat shown, or another session's): its state is the empty one. */
const subscribeToNothing = () => () => {};

export function AppShell() {
  useEffect(() => installClientDiagnostics(), []);
  const searchParams = useSearchParams();
  return searchParams.get("quick") === "1" ? <QuickSessionPage /> : <Workspace />;
}

function Workspace() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [initialNavigation, setInitialNavigation] = useState(() => getInitialNavigation(searchParams));
  // Keep the system-theme subscription mounted for the lifetime of the app.
  useTheme();
  // Restore fonts even when Settings and the chat composer have not been opened.
  useFontPreferences();
  const { locale, t: translate } = useI18n();
  const isMobile = useIsMobile();
  const isNarrowMobile = useIsNarrowMobile();
  useViewportHeight();

  // Once the user has granted notification permission, register a Web Push
  // subscription so the server can notify backgrounded PWAs (notably iOS,
  // which suspends page JS and never receives the SSE completion event).
  useEffect(() => {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    if (Notification.permission !== "granted") return;
    void setupPushSubscription(locale);
  }, [locale]);
  // Audio ownership lives here (not in ChatWindow) so the completion tone can
  // also fire for tasks finishing in a non-active workspace whose ChatWindow
  // is not mounted. ChatWindow receives the audio callbacks as props.
  const { soundEnabled, onSoundToggle, playDoneSound, unlockAudio, holdAudio, soundEnabledRef } = useAudio();
  const [quoteSelectionEnabled, setQuoteSelectionEnabled] = useState(false);
  useEffect(() => {
    try {
      setQuoteSelectionEnabled(localStorage.getItem("pi-quote-selection-enabled") === "true");
    } catch {
      // Browser storage is best-effort.
    }
  }, []);
  const handleQuoteSelectionChange = useCallback((enabled: boolean) => {
    setQuoteSelectionEnabled(enabled);
    try {
      localStorage.setItem("pi-quote-selection-enabled", String(enabled));
    } catch {
      // Keep the current page usable when storage is unavailable.
    }
  }, []);
  const notifiedAttentionRequestIdsRef = useRef(new Set<string>());
  // Sessions that finished while the tab was out of sight (#1484): the browser
  // Notification fires for the selected session, which the sidebar's unread
  // markers exclude ("already looking" — false while hidden). The favicon keeps
  // their badge until the tab is opened again; never persisted, never dotted.
  const [hiddenFinishedSessionIds, setHiddenFinishedSessionIds] = useState<Set<string>>(new Set());
  // The page showing that session, or another page's sidebar, may have chimed
  // for the same completion already (#1688).
  const handleBackgroundTaskDone = useCallback((sessionIds: string[], since: number) => {
    if (soundEnabledRef.current && claimDoneChime(sessionIds, since)) playDoneSound();
  }, [playDoneSound, soundEnabledRef]);
  const [selectedSession, setSelectedSession] = useState<SessionInfo | null>(null);
  // Latest selection readable from async callbacks whose captured state is
  // stale (e.g. a delete that completes after the user navigated away).
  const selectedSessionRef = useRef(selectedSession);
  selectedSessionRef.current = selectedSession;
  const [sessionCatalog, setSessionCatalog] = useState<SessionInfo[]>([]);
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const handleSessionsChange = useCallback((sessions: SessionInfo[]) => {
    setSessionCatalog(sessions);
    setCatalogLoaded(true);
    // The sidebar hydrates metadata after the selected session has already
    // mounted. Merge that update into the active session without changing the
    // ChatWindow key or restarting its history load.
    setSelectedSession((current) => {
      if (!current) return current;
      const refreshed = sessions.find((session) => session.id === current.id);
      return refreshed ? mergeCatalogRow(current, refreshed) : current;
    });
  }, []);
  const sessionsWithSelection = useMemo(() => {
    if (!selectedSession) return sessionCatalog;
    return [
      ...sessionCatalog.filter((session) => session.id !== selectedSession.id),
      selectedSession,
    ];
  }, [selectedSession, sessionCatalog]);
  const activeSessionFamily = useMemo(
    () => getSessionFamily(sessionsWithSelection, selectedSession?.id),
    [selectedSession?.id, sessionsWithSelection],
  );
  const [runningSessionIds, setRunningSessionIds] = useState<Set<string>>(() => new Set());
  const handleRunningSessionIdsChange = useCallback((ids: Set<string>) => {
    setRunningSessionIds((previous) => {
      if (previous.size === ids.size && [...ids].every((id) => previous.has(id))) return previous;
      return ids;
    });
  }, []);
  const agentsBadge = activeSessionFamily ? getAgentsBadge(activeSessionFamily.subagents, runningSessionIds) : null;
  const agentsButtonLabel = agentsBadge?.running
    ? translate("agentSwitcher.titleRunning", { count: agentsBadge.count })
    : translate("agentSwitcher.title");
  // A subagent or side chat in the main chat gets the Agents strip above the composer (#1658).
  // It shows whenever the full switcher is closed, so the Agents button swaps the two there.
  // On the main agent it also appears during runs or while locked with the padlock;
  // otherwise the button opens and closes the switcher there as before.
  const [agentStripLocked, setAgentStripLocked] = useState(loadAgentStripLocked);
  const agentStripMembers = useMemo(
    () => getAgentStripMembers(activeSessionFamily, selectedSession?.id, agentStripLocked || Boolean(agentsBadge?.running)),
    [activeSessionFamily, selectedSession?.id, agentStripLocked, agentsBadge?.running],
  );
  // The Agents button on screen (one of its places at a time): focus goes back to it when the
  // switcher closes on a pick or the strip leaves under the keyboard.
  const agentsButtonRef = useRef<HTMLButtonElement | null>(null);
  const handleToggleAgentStripLock = useCallback(() => {
    const next = !agentStripLocked;
    setAgentStripLocked(next);
    saveAgentStripLocked(next);
    // Unlocked on the main agent, the strip and its padlock leave the page.
    if (!next) requestAnimationFrame(() => focusIfLost(document, agentsButtonRef.current));
  }, [agentStripLocked]);
  // The temporary id distinguishes consecutive fresh composers in one cwd.
  const initialRequestedCwd = initialNavigation.requestedCwd;
  const [newSessionCwd, setNewSessionCwd] = useState<string | null>(initialRequestedCwd);
  const [newSessionDraftId, setNewSessionDraftId] = useState(() => initialRequestedCwd ? `initial:${initialRequestedCwd}` : "initial");
  const activeNewSessionDraftKeyRef = useRef<string | null>(
    initialRequestedCwd ? `new:initial:${initialRequestedCwd}:${initialRequestedCwd}` : null,
  );
  // The bar above a fresh composer (NewSessionContextBar): the sidebar reports
  // what it shows and carries out its moves, which remount the composer. Its
  // model and reasoning picks, as it last reported them, go along with the
  // draft to the composer that replaces it, which takes them once.
  const sidebarControlRef = useRef<SessionSidebarControl | null>(null);
  const [sidebarNewSessionContext, setSidebarNewSessionContext] = useState<NewSessionContext | null>(null);
  // The bar's last move until the sidebar reports that cwd (a commit later),
  // so the bar of the new composer shows the target's project, and a worktree
  // it just created, from its first frame.
  const newSessionMoveRef = useRef<NewSessionMove | null>(null);
  const handleSidebarNewSessionContext = useCallback((context: NewSessionContext | null) => {
    if (context && context.cwd === newSessionMoveRef.current?.cwd) newSessionMoveRef.current = null;
    setSidebarNewSessionContext(context);
  }, []);
  const newSessionBarFocusRef = useRef<NewSessionContextControl | null>(null);
  const newSessionChoicesRef = useRef<NewSessionChoices | null>(null);
  const [carriedNewSessionChoices, setCarriedNewSessionChoices] = useState<NewSessionChoices | null>(null);
  const handleNewSessionChoicesChange = useCallback((choices: NewSessionChoices) => {
    newSessionChoicesRef.current = choices;
    setCarriedNewSessionChoices(null);
  }, []);
  const [initialCwdStatus, setInitialCwdStatus] = useState<"idle" | "validating" | "ready" | "error">(
    () => initialNavigation.sessionId ? "idle" : initialNavigation.requestedCwd ? "ready" : "validating",
  );
  // The home composer is visible immediately; models and plugin icons load
  // behind it instead of holding the first paint blank.
  const [homeDataReady, setHomeDataReady] = useState(() => Boolean(initialNavigation.sessionId || initialNavigation.requestedCwd));
  // Every fresh composer waits for its model list and plugin bar to be ready,
  // so entering it never flashes an empty model box or popping plugin icons.
  const prepareHomeDataFor = useCallback((draftKey: string | null, cwd: string, options?: { keepVisible?: boolean }) => {
    // The plugin bar loads behind the page; only the model list must be ready so
    // its selector never appears as an empty box first.
    void prefetchNewSessionContext(cwd);
    if (hasPrefetchedModels(cwd)) {
      setHomeDataReady(true);
      return;
    }
    if (options?.keepVisible) {
      // Moving the already-visible fresh composer (project switch / detach) must
      // keep ChatWindow mounted. Warm the new directory's data in the
      // background instead of blanking the page while it loads.
      void prefetchModels(cwd).then(() => {
        if (selectedSessionRef.current === null && activeNewSessionDraftKeyRef.current === draftKey) {
          setHomeDataReady(true);
        }
      });
      return;
    }
    setHomeDataReady(false);
    void prefetchModels(cwd).then(() => {
      if (selectedSessionRef.current === null && activeNewSessionDraftKeyRef.current === draftKey) {
        setHomeDataReady(true);
      }
    });
  }, []);
  const [initialCwdError, setInitialCwdError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [sessionKey, setSessionKey] = useState(0);
  const sessionScrollPositionsRef = useRef(new Map<string, ChatScrollPosition>());
  const handleSessionScrollPositionChange = useCallback((sessionId: string, position: ChatScrollPosition) => {
    sessionScrollPositionsRef.current.set(sessionId, position);
  }, []);
  const [searchTarget, setSearchTarget] = useState<{ sessionId: string; entryId: string; blockIndex?: number } | null>(null);
  const handleSearchTargetHandled = useCallback((target: { sessionId: string; entryId: string }) => {
    setSearchTarget((current) => current === target ? null : current);
  }, []);
  const [explorerRefreshKey, setExplorerRefreshKey] = useState(0);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  const [workspaceView, setWorkspaceView] = useState<"materials" | "automations" | "plugins" | null>(null);
  const automationsViewOpen = workspaceView === "automations";
  const pluginMarketViewOpen = workspaceView === "plugins";
  const materialsOpen = workspaceView === "materials";
  const [unitAccountStatus, setUnitAccountStatus] = useState<UnitAccountStatus | null>(null);
  const [unitLoginOpen, setUnitLoginOpen] = useState(false);
  const refreshUnitAccount = useCallback(async () => {
    try {
      const response = await fetch("/api/enterprise/identity", { cache: "no-store" });
      if (!response.ok) return;
      setUnitAccountStatus(await response.json() as UnitAccountStatus);
    } catch {
      // A status failure leaves the last shown account in place.
    }
  }, []);
  useEffect(() => { void refreshUnitAccount(); }, [refreshUnitAccount]);
  const logoutUnitAccount = useCallback(async () => {
    try {
      await fetch("/api/enterprise/identity", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "logout" }),
      });
    } catch {
      // The status refresh below reflects whatever the server kept.
    }
    await refreshUnitAccount();
    setSessionKey((key) => key + 1);
    setModelsRefreshKey((key) => key + 1);
  }, [refreshUnitAccount]);
  // The plain Settings button opens a phone's Settings on its list of sections; shortcuts open theirs.
  const [settingsOpenAtHome, setSettingsOpenAtHome] = useState(false);
  const [modelsRefreshKey, setModelsRefreshKey] = useState(0);
  const [projectTrust, setProjectTrust] = useState<ProjectTrustStatus | null>(null);
  const [projectTrustDialogOpen, setProjectTrustDialogOpen] = useState(false);
  const [projectTrustBusy, setProjectTrustBusy] = useState(false);
  const [projectTrustError, setProjectTrustError] = useState<ProjectTrustFailure | null>(null);
  const [sidebarPreferred, setSidebarOpen] = useState(() => !initialNavigation.sidebarCollapsed);
  const desktopSidebarOpenRef = useRef(!initialNavigation.sidebarCollapsed);
  const [rightPanelOpen, setRightPanelOpen] = useState(false);
  // Opening the work panel temporarily hides the desktop list. A manual
  // reveal lasts for this opening, without changing either preferred width.
  const [sidebarAlongside, setSidebarAlongside] = useState(false);
  const sidebarOpen = sidebarPreferred && (isMobile || !rightPanelOpen || sidebarAlongside);
  useLayoutEffect(() => {
    if (!rightPanelOpen) setSidebarAlongside(false);
  }, [rightPanelOpen]);
  const [rightPanelExpanded, setRightPanelExpanded] = useState(false);
  const hideRightPanelForView = workspaceView !== null;
  const effectiveRightPanelOpen = rightPanelOpen && !hideRightPanelForView;
  const rightPanelFullWidth = effectiveRightPanelOpen && rightPanelExpanded && !isMobile;
  useEffect(() => {
    if (!rightPanelOpen || isMobile) setRightPanelExpanded(false);
  }, [rightPanelOpen, isMobile]);
  const [mobileToolbarMoreOpen, setMobileToolbarMoreOpen] = useState(false);
  const moreControlsLabel = mobileToolbarMoreOpen ? translate("chat.close") : translate("chat.moreControls");
  const [mobileSidebarReady, setMobileSidebarReady] = useState(false);
  const sidebarOpenRef = useRef(sidebarOpen);
  sidebarOpenRef.current = sidebarOpen;
  const sidebarWidthRef = useRef(SIDEBAR_DEFAULT_WIDTH);
  const rightPanelWidthRef = useRef(RIGHT_PANEL_FALLBACK_WIDTH);
  const getResponsiveRightPanelWidth = useCallback(
    () => typeof window === "undefined"
      ? RIGHT_PANEL_FALLBACK_WIDTH
      : getDefaultRightPanelWidth(
        window.innerWidth,
        sidebarOpenRef.current ? sidebarWidthRef.current : 0,
      ),
    [],
  );
  const getResponsiveSidebarMaxWidth = useCallback(
    () => typeof window === "undefined"
      ? SIDEBAR_MAX_WIDTH
      : getSidebarMaxWidth({
        viewportWidth: window.innerWidth,
        rightPanelOpen: rightPanelOpen && sidebarOpen,
        rightPanelWidth: rightPanelWidthRef.current,
      }),
    [rightPanelOpen, sidebarOpen],
  );
  const getResponsiveRightPanelMaxWidth = useCallback(
    () => typeof window === "undefined"
      ? RIGHT_PANEL_MAX_WIDTH
      : getRightPanelMaxWidth({
        viewportWidth: window.innerWidth,
        sidebarOpen,
        sidebarWidth: sidebarWidthRef.current,
      }),
    [sidebarOpen],
  );
  const sidebarResizer = useResizablePanel({
    ariaLabel: translate("layout.resizeSidebar"),
    cssVariable: "--sidebar-width",
    defaultWidth: SIDEBAR_DEFAULT_WIDTH,
    getMaxWidth: getResponsiveSidebarMaxWidth,
    growthDirection: "right",
    maxWidth: SIDEBAR_MAX_WIDTH,
    minWidth: SIDEBAR_MIN_WIDTH,
    persistClamp: false,
    storageKey: "pi-sidebar-width",
    widthRef: sidebarWidthRef,
  });
  const rightPanelResizer = useResizablePanel({
    ariaLabel: translate("layout.resizeFilePanel"),
    cssVariable: "--right-panel-width",
    defaultWidth: RIGHT_PANEL_FALLBACK_WIDTH,
    getDefaultWidth: getResponsiveRightPanelWidth,
    getMaxWidth: getResponsiveRightPanelMaxWidth,
    growthDirection: "left",
    maxWidth: RIGHT_PANEL_MAX_WIDTH,
    minWidth: RIGHT_PANEL_MIN_WIDTH,
    persistClamp: false,
    storageKey: "pi-right-panel-width-v2",
    widthRef: rightPanelWidthRef,
  });
  // Keep the outgoing content in place until the drawer finishes sliding away.
  // A quick reopen cancels the pending cleanup, including on touch devices.
  const [lastDrawer, setLastDrawer] = useState<"split" | "full" | null>(null);
  const drawerVisible = effectiveRightPanelOpen || lastDrawer !== null;
  const drawerFullWidth = effectiveRightPanelOpen ? rightPanelFullWidth : lastDrawer === "full";
  const drawerRef = rightPanelResizer.panelRef;
  useLayoutEffect(() => {
    if (effectiveRightPanelOpen) {
      setLastDrawer(rightPanelFullWidth ? "full" : "split");
      return;
    }
    if (!lastDrawer) return;
    const motion = drawerRef.current?.getAnimations?.() ?? [];
    if (!motion.length) {
      setLastDrawer(null);
      return;
    }
    let cancelled = false;
    void Promise.allSettled(motion.map(animation => animation.finished)).then(() => {
      if (!cancelled) setLastDrawer(null);
    });
    return () => { cancelled = true; };
  }, [drawerRef, lastDrawer, effectiveRightPanelOpen, rightPanelFullWidth]);
  const reclampSidebarWidth = sidebarResizer.reclampWidth;
  const reclampRightPanelWidth = rightPanelResizer.reclampWidth;
  // A viewport resize can turn an already closed split into an offscreen
  // drawer. Apply its new geometry before paint without animating a close.
  const workspaceRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    let width = window.innerWidth;
    let frame = 0;
    const restoreMotion = () => workspace.style.removeProperty("--panel-motion");
    const onResize = () => {
      if (width === window.innerWidth) return;
      width = window.innerWidth;
      workspace.style.setProperty("--panel-motion", "0s");
      cancelAnimationFrame(frame);
      // Keep transitions off through the paint that applies the breakpoint.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(restoreMotion);
      });
    };
    window.addEventListener("resize", onResize, true);
    return () => {
      window.removeEventListener("resize", onResize, true);
      cancelAnimationFrame(frame);
      restoreMotion();
    };
  }, []);

  // On mobile the sidebar is an overlay drawer; hide it by default so the chat
  // is visible on load. Runs once the breakpoint resolves after hydration.
  // Mobile drawer actions must not change the remembered desktop preference.
  useLayoutEffect(() => {
    setSidebarOpen(sidebarOpenAtBreakpoint(isMobile, desktopSidebarOpenRef.current));
  }, [isMobile]);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setMobileSidebarReady(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    if (!rightPanelOpen) return;
    reclampSidebarWidth();
    reclampRightPanelWidth();
  }, [reclampRightPanelWidth, reclampSidebarWidth, rightPanelOpen]);
  const chatInputRef = useRef<ChatInputHandle | null>(null);
  // `/side <prompt>`: the text that seeds the side chat's composer, until its panel consumes it.
  const [sideChatPrompts, setSideChatPrompts] = useState<Record<string, string>>({});
  const topBarRef = useRef<HTMLDivElement>(null);
  const mobileToolbarRef = useRef<HTMLDivElement>(null);
  // The main chat's side of the toolbar (lib/chat-toolbar-feed.ts): branches, system prompt and
  // tools, session stats and context usage, and the chat's actions. Read only while it belongs
  // to the chat now shown: a session switch (a new sessionKey) shows an empty toolbar in the same
  // render, before the old chat's unmount withdraws its feed and the new one hands in its own.
  const [toolbarFeedEntry, setToolbarFeedEntry] = useState<{ sessionKey: number; feed: ChatToolbarFeed } | null>(null);
  const sessionKeyRef = useRef(sessionKey);
  sessionKeyRef.current = sessionKey;
  const handleToolbarFeed = useCallback((feed: ChatToolbarFeed | null) => {
    setToolbarFeedEntry(feed ? { sessionKey: sessionKeyRef.current, feed } : null);
  }, []);
  const toolbarFeed = toolbarFeedEntry?.sessionKey === sessionKey ? toolbarFeedEntry.feed : null;
  const toolbarFeedRef = useRef(toolbarFeed);
  toolbarFeedRef.current = toolbarFeed;
  const {
    branchTree, branchActiveLeafId, branchSwitchLocked,
    systemPrompt, systemTools, systemInfoLoading,
    sessionStats, contextUsage,
  } = useSyncExternalStore(
    toolbarFeed?.subscribe ?? subscribeToNothing,
    () => toolbarFeed?.getState() ?? EMPTY_CHAT_TOOLBAR_STATE,
    () => EMPTY_CHAT_TOOLBAR_STATE,
  );
  const sessionHasBranches = hasSessionBranches(branchTree);

  const handleBranchLeafChange = useCallback((leafId: string | null) => {
    toolbarFeedRef.current?.changeLeaf(leafId);
  }, []);

  // const systemBtnRef = useRef<HTMLButtonElement>(null);

  // The debug panel's reader of the chat's own state, read only by the open panel (DebugPanel),
  // never on AppShell's renders.
  const debugSnapshotReaderRef = useMemo<RefObject<(() => DebugClientSession) | null>>(() => ({
    get current() { return toolbarFeedRef.current?.debugSnapshotReader ?? null; },
  }), []);
  // The panel reports the page's visibility history from the first mount on, opened or not.
  useEffect(() => {
    startPageVisibilityTracking();
  }, []);

  const [autoNameStatus, setAutoNameStatus] = useState<AutoNameStatus>({ kind: "idle" });
  const autoNameTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeSessionIdRef = useRef<string | null>(selectedSession?.id ?? null);
  activeSessionIdRef.current = selectedSession?.id ?? null;
  const [copiedSessionField, setCopiedSessionField] = useState<SessionCopyField | null>(null);
  const sessionCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleCopySessionField = useCallback((field: SessionCopyField, value: string) => {
    // A refused copy is silent: no "Copied", and the rejection is handled
    // so it never surfaces as an unhandled one (lib/clipboard.ts).
    void copyText(value).then(() => {
      if (sessionCopyTimerRef.current) clearTimeout(sessionCopyTimerRef.current);
      setCopiedSessionField(field);
      sessionCopyTimerRef.current = setTimeout(() => setCopiedSessionField(null), 1400);
    }, () => {});
  }, []);

  useEffect(() => {
    return () => {
      if (sessionCopyTimerRef.current) clearTimeout(sessionCopyTimerRef.current);
      if (autoNameTimerRef.current) clearTimeout(autoNameTimerRef.current);
    };
  }, []);

  // Single active panel — only one dropdown open at a time
  const [activeTopPanel, setActiveTopPanel] = useState<"agents" | "branches" | "system" | "tools" | "session" | "context" | "debug" | null>(null);
  const [topPanelPos, setTopPanelPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const [outputSessionId, setOutputSessionId] = useState<string | null>(null);
  // Opening the file pane starts with the full chat width available. The
  // summary can still be toggled manually while the pane stays open.
  useLayoutEffect(() => {
    if (effectiveRightPanelOpen) setOutputSessionId(null);
  }, [effectiveRightPanelOpen, selectedSession?.id]);
  const outputSeenRef = useRef<{ sessionId: string; seen: OutputSeen; lastRunningAt: number } | null>(null);
  const outputVisible = !isMobile && !hideRightPanelForView &&
    !!selectedSession && outputSessionId === selectedSession.id;
  const [headerMoreMenuOpen, setHeaderMoreMenuOpen] = useState(false);
  const headerMoreMenuRef = useRef<HTMLDivElement>(null);
  const [explorerAvailable, setExplorerAvailable] = useState(false);
  const [clientOs, setClientOs] = useState<"mac" | "windows" | "linux">("mac");

  useEffect(() => {
    const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
    if (/Windows/i.test(ua)) setClientOs("windows");
    else if (/Macintosh|Mac OS X/i.test(ua)) setClientOs("mac");
    else setClientOs("linux");

    let cancelled = false;
    fetch("/api/open-in-explorer", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { supported?: boolean } | null) => {
        if (!cancelled && data?.supported) setExplorerAvailable(true);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const fileManagerLabel =
    clientOs === "mac"
      ? "在 Finder 中打开"
      : clientOs === "windows"
        ? "在资源管理器中打开"
        : "在文件管理器中打开";

  const handleOpenInExplorer = useCallback((cwd: string) => {
    void fetch("/api/open-in-explorer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cwd }),
    }).catch(() => {});
  }, []);

  const askAgentFromDiagnostic = useCallback((diagnostic: string) => {
    const input = chatInputRef.current;
    if (!input) return;
    input.setText(diagnostic);
    input.focus();
  }, []);

  useEffect(() => {
    if (!headerMoreMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (headerMoreMenuRef.current?.contains(event.target as Node)) return;
      setHeaderMoreMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setHeaderMoreMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [headerMoreMenuOpen]);

  useEffect(() => {
    if (activeTopPanel) setHeaderMoreMenuOpen(false);
  }, [activeTopPanel]);

  useEffect(() => {
    if (!sessionHasBranches) {
      setActiveTopPanel((panel) => panel === "branches" ? null : panel);
    }
  }, [sessionHasBranches]);

  useEffect(() => {
    if (!activeSessionFamily) {
      setActiveTopPanel((panel) => panel === "agents" ? null : panel);
    }
  }, [activeSessionFamily]);

  useEffect(() => {
    if (rightPanelFullWidth) setActiveTopPanel(null);
  }, [rightPanelFullWidth]);

  const toggleTopPanel = useCallback((
    panel: "agents" | "branches" | "system" | "tools" | "session" | "context" | "debug",
    keepMobileToolbarOpen = false,
  ) => {
    if (isMobile) setSidebarOpen(false);
    setActiveTopPanel((cur) => cur === panel ? null : panel);
    if (isMobile && isNarrowMobile && keepMobileToolbarOpen) setMobileToolbarMoreOpen(true);
  }, [isMobile, isNarrowMobile]);

  // The Debug button on screen (one of its three places at a time); Escape gives focus back to it.
  const debugButtonRef = useRef<HTMLButtonElement | null>(null);

  // Escape inside the debug panel; it never closes another panel that took its place. With focus
  // in the panel, that focus leaves the page with it: once the panel is gone (the next frame), the
  // Debug button gets it back, unless the user moved it meanwhile (focusIfLost).
  const closeDebugPanel = useCallback((restoreFocus: boolean) => {
    setActiveTopPanel((panel) => panel === "debug" ? null : panel);
    if (restoreFocus) requestAnimationFrame(() => focusIfLost(document, debugButtonRef.current));
  }, []);

  const handleSystemInfoToggle = useCallback((
    panel: "system" | "tools",
    keepMobileToolbarOpen = false,
  ) => {
    const opening = activeTopPanel !== panel;
    toggleTopPanel(panel, keepMobileToolbarOpen);
    if (!opening) return;
    toolbarFeedRef.current?.loadSystemInfo();
  }, [activeTopPanel, toggleTopPanel]);

  const openSessionStatsPanel = useCallback(() => {
    if (isMobile) setSidebarOpen(false);
    setMobileToolbarMoreOpen(false);
    setActiveTopPanel("session");
  }, [isMobile]);

  // The composer opens Settings too: a bare /mcp opens Settings › MCP (useAgentSession).
  const openSettingsSection = useCallback((section: SettingsSection) => {
    setSettingsOpenAtHome(false);
    setSettingsSection(section);
  }, []);

  const handleSidebarToggle = useCallback(() => {
    if (isMobile) {
      setActiveTopPanel(null);
      setMobileToolbarMoreOpen(false);
    }
    const next = toggleSidebarOpen({ open: sidebarOpen, desktopOpen: desktopSidebarOpenRef.current }, isMobile);
    desktopSidebarOpenRef.current = next.desktopOpen;
    if (!isMobile && rightPanelOpen) setSidebarAlongside(next.open);
    setSidebarOpen(next.open);
  }, [isMobile, rightPanelOpen, sidebarOpen]);

  const handleMobileToolbarMoreToggle = useCallback(() => {
    setSidebarOpen(false);
    setActiveTopPanel(null);
    setMobileToolbarMoreOpen((open) => !open);
  }, []);

  const pendingPanelConnect = useRef<AbortController | null>(null);
  const pendingFileOpen = useRef<AbortController | null>(null);
  // A plugin panel opens at once: a placeholder tab shows while the session or
  // the plugin's process is still starting, so the panel and the sidebar's
  // collapse never wait on that work. The real tab replaces it when ready.
  const OPENING_PANEL_TAB_ID = "__uwork_opening__";
  const [openingPanel, setOpeningPanel] = useState<{ label: string; icon?: string } | null>(null);
  const openingPanelRef = useRef(openingPanel);
  openingPanelRef.current = openingPanel;
  const beginPanelOpening = useCallback((panel: { label: string; icon?: string }) => {
    setOpeningPanel(panel);
    setActiveFileTabId(OPENING_PANEL_TAB_ID);
    setRightPanelOpen(true);
  }, []);
  const [panelError, setPanelError] = useState<{ controller: AbortController; text: string; retry: () => void } | null>(null);
  const reportPanelError = useCallback((controller: AbortController, error: unknown, retry: () => void) => {
    if (controller.signal.aborted) return;
    setPanelError({ controller, text: errorMessage(error), retry });
    controller.signal.addEventListener("abort", () => {
      setPanelError(current => current?.controller === controller ? null : current);
    }, { once: true });
  }, []);
  const openBuiltinBrowser = useCallback(async () => {
    const session = selectedSessionRef.current;
    if (!session) return;
    const controller = new AbortController();
    try {
      await openBrowserManually(session.id);
      setActiveFileTabId(`browser:${session.id}`);
      setRightPanelOpen(true);
      setSidebarAlongside(false);
      setRightPanelExpanded(false);
      if (isMobile) setSidebarOpen(false);
    } catch (error) {
      reportPanelError(controller, error, () => void openBuiltinBrowser());
    }
  }, [isMobile, reportPanelError]);

  const hidePanel = useCallback(() => {
    pendingPanelConnect.current?.abort();
    pendingFileOpen.current?.abort();
    setOpeningPanel(null);
    setRightPanelOpen(false);
  }, []);
  const handleRightPanelToggle = useCallback(() => {
    if (isMobile) {
      setSidebarOpen(false);
      setActiveTopPanel(null);
      setMobileToolbarMoreOpen(false);
    }
    if (rightPanelOpen) hidePanel();
    else setRightPanelOpen(true);
  }, [hidePanel, rightPanelOpen, isMobile]);

  const handleRightPanelExpandToggle = useCallback(() => {
    setActiveTopPanel(null);
    setRightPanelExpanded((expanded) => !expanded);
  }, []);

  useEffect(() => {
    if (!mobileToolbarMoreOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      const toolbar = mobileToolbarRef.current;
      if (toolbar && event.composedPath().includes(toolbar)) return;
      setMobileToolbarMoreOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setMobileToolbarMoreOpen(false);
    };

    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [mobileToolbarMoreOpen]);

  useEffect(() => {
    setMobileToolbarMoreOpen(false);
  }, [isMobile, isNarrowMobile, selectedSession?.id, newSessionDraftId]);

  useEffect(() => {
    if (!activeTopPanel || !topBarRef.current) return;
    const update = () => {
      const topBarRect = topBarRef.current!.getBoundingClientRect();
      if (activeTopPanel === "agents") {
        setTopPanelPos({
          top: topBarRect.bottom,
          left: topBarRect.left,
          width: Math.min(AGENT_PANEL_WIDTH, topBarRect.width),
        });
        return;
      }
      setTopPanelPos({ top: topBarRect.bottom, left: topBarRect.left, width: topBarRect.width });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(topBarRef.current);
    return () => ro.disconnect();
  }, [activeTopPanel, isMobile]);

  // Keep up to MAX_KEPT_FILE_TABS file viewers mounted (hidden when inactive)
  // for instant switching; an evicted tab remounts from its viewerState.
  // Audio and video unmount when left, as before: a hidden player would keep
  // playing with no control in sight.
  const [fileTabs, setFileTabs] = useState<Tab[]>([]);
  const [activeFileTabId, setActiveFileTabId] = useState<string | null>(null);
  const [keptFileTabIds, setKeptFileTabIds] = useState<string[]>([]);
  const effectiveKeptFileTabIds = useMemo(
    () => updateKeptFileTabIds(
      keptFileTabIds,
      fileTabs.filter((tab) => tab.id === activeFileTabId
        || !tab.filePath
        || (!isAudioPath(tab.filePath) && !isVideoPath(tab.filePath))),
      activeFileTabId,
    ),
    [activeFileTabId, fileTabs, keptFileTabIds],
  );
  useEffect(() => {
    if (effectiveKeptFileTabIds !== keptFileTabIds) {
      setKeptFileTabIds(effectiveKeptFileTabIds);
    }
  }, [effectiveKeptFileTabIds, keptFileTabIds]);
  const mountedFileTabs = useMemo(() => {
    const keptSet = new Set(effectiveKeptFileTabIds);
    // Render in stable `fileTabs` order so toggling tabs never reorders DOM
    // nodes (which would reload embedded HTML/PDF iframes).
    return fileTabs.filter((tab) => Boolean(tab.filePath) && keptSet.has(tab.id));
  }, [effectiveKeptFileTabIds, fileTabs]);
  const fileWorkspaceStatesRef = useRef(new Map<string, ParkedFileWorkspace>());
  // Bumped on every conversation switch. The active viewer reports its state as
  // it unmounts, tagged with the generation it rendered in, so the report of a
  // tab just parked goes to its workspace, not to a same-path tab restored.
  const [fileWorkspaceGeneration, setFileWorkspaceGeneration] = useState(0);
  const fileWorkspaceGenerationRef = useRef(0);
  const [terminalTabs, setTerminalTabs] = useState<TerminalTab[]>([]);
  const rightPanelOwner = selectedSession?.id ?? `new:${newSessionDraftId}`;
  const browserPanels = useBrowserPanels();
  const browserPanel = browserPanels.find(panel => panel.session === selectedSession?.id);
  const browserTabId = browserPanel && "browser:" + browserPanel.session;
  const lastBrowser = useRef(new WeakSet<object>());
  useEffect(() => {
    if (!browserPanel || !browserTabId || lastBrowser.current.has(browserPanel)) return;
    lastBrowser.current.add(browserPanel);
    setActiveFileTabId(browserTabId);
    setRightPanelOpen(true);
    setSidebarAlongside(false);
    setRightPanelExpanded(false);
    if (isMobile) setSidebarOpen(false);
  }, [browserPanel, browserTabId, isMobile]);
  const [pendingProjectFiles, setPendingProjectFiles] = useState<string | null>(null);
  const deletedPanel = useRef<string | null>(null);

  // Subagent tabs stay with the chat that opened them. Side chats follow their parent.
  const [agentTabs, setAgentTabs] = useState<{ sessionId: string; label: string; side?: boolean }[]>([]);
  const sideTabOwnerRef = useRef<string | null>(null);
  const sideTabsReadyRef = useRef(false);
  const sideTabsSavedOnWorkspaceSwitchRef = useRef(false);
  const [activeCwd, setActiveCwd] = useState<string | null>(null);
  const [quickSessionVisible, setQuickSessionVisible] = useState<boolean | null>(null);
  const [rightFilesTabOpen, setRightFilesTabOpen] = useState(false);
  const [pluginTabs, setPluginTabs] = useState<SidePaneOpenedPlugin[]>([]);
  // Keep the live iframe in a stable DOM position even while its chat is parked.
  const dismissedApps = useRef(new Set<string>());
  const lastPanelOpen = useRef(new Map<string, string>());
  const [allAppTabs, setMcpAppTabs] = useState<(McpAppTabData & { draftOwner?: string })[]>([]);
  const mcpAppTabs = useMemo(() => allAppTabs.filter(tab => tab.sessionId === rightPanelOwner
    || tab.draftOwner === rightPanelOwner), [allAppTabs, rightPanelOwner]);
  const panelPlugins = usePluginVisuals(true, selectedSession?.cwd ?? newSessionCwd ?? activeCwd ?? null);
  const finishRestore = useCallback((old: McpAppTabData, next: McpAppTabData) => {
    setMcpAppTabs(tabs => tabs.map(tab => tab === old ? next : tab));
  }, []);
  useEffect(() => {
    if (!effectiveRightPanelOpen || !mcpAppTabs.some(t => t.id === activeFileTabId && t.unread)) return;
    setMcpAppTabs(tabs => tabs.map(t => t.id === activeFileTabId ? { ...t, unread: false } : t));
  }, [effectiveRightPanelOpen, activeFileTabId, mcpAppTabs]);
  const activeDiagrams = useRef(new Map<string, string | null>());
  const onActiveDiagram = useCallback((tabId: string, id: string | null) => {
    activeDiagrams.current.set(tabId, id);
  }, []);
  const getActivePanel = useCallback((sessionId: string) => {
    if (!effectiveRightPanelOpen) return;
    const app = mcpAppTabs.find(t => t.id === activeFileTabId && t.sessionId === sessionId && !t.restore);
    if (!app) return;
    return { server: app.server, path: app.filePath ? getRelativeFilePath(app.filePath, selectedSessionRef.current?.cwd) : undefined };
  }, [activeFileTabId, effectiveRightPanelOpen, mcpAppTabs]);
  const getActiveDiagram = useCallback((sessionId: string) => {
    if (!activeFileTabId || !effectiveRightPanelOpen) return;
    const tab = mcpAppTabs.find(item => item.id === activeFileTabId && item.sessionId === sessionId);
    return tab ? activeDiagrams.current.get(tab.id) ?? undefined : undefined;
  }, [activeFileTabId, effectiveRightPanelOpen, mcpAppTabs]);
  const pendingPanelPlugin = useRef<{ key: number; plugin: SidePaneOpenedPlugin } | null>(null);
  // Opening a plugin from the plugin market starts a fresh task: the plugin
  // opens into that task's composer once it renders (draftId is filled in when
  // the sidebar's new session reaches the shell).
  const pendingNewSessionPlugin = useRef<{ plugin: SidePaneOpenedPlugin; draftId: string | null } | null>(null);
  const openSidePanePluginRef = useRef<((plugin: SidePaneOpenedPlugin) => void) | null>(null);
  const ensurePanelSession = useRef<(() => Promise<string | null>) | null>(null);
  const connectPanel = useCallback(async (
    server: string,
    ensureSession: () => Promise<string | null>,
    plugin?: { displayName?: string; name?: string; icon?: string },
  ) => {
    const key = sessionKeyRef.current;
    pendingPanelConnect.current?.abort();
    pendingFileOpen.current?.abort();
    const currentSessionId = selectedSessionRef.current?.id;
    const alreadyOpen = currentSessionId
      ? mcpAppTabs.find(tab => tab.sessionId === currentSessionId && tab.server === server)
      : undefined;
    if (!alreadyOpen) beginPanelOpening({ label: plugin?.displayName || plugin?.name || server, icon: plugin?.icon });
    const controller = new AbortController();
    pendingPanelConnect.current = controller;
    try {
      const sessionId = await ensureSession();
      if (controller.signal.aborted || key !== sessionKeyRef.current) return;
      if (!sessionId) throw new Error("请先选择工作区");
      const existing = mcpAppTabs.find(tab => tab.sessionId === sessionId && tab.server === server);
      if (existing) {
        setActiveFileTabId(existing.id);
        setRightPanelOpen(true);
        setOpeningPanel(null);
        return;
      }
      const response = await fetch(`/api/agent/${encodeURIComponent(sessionId)}/mcp-app`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method: "connect", server }), signal: controller.signal,
      });
      const { app, error } = await response.json();
      if (controller.signal.aborted || key !== sessionKeyRef.current) return;
      if (!response.ok || !app) throw new Error(error?.message ?? error ?? "插件连接失败");
      const id = makeMcpAppTabId(sessionId, app.server, app.resourceUri);
      // A create_diagram event can arrive while the launcher is connecting.
      setMcpAppTabs(tabs => tabs.some(tab => tab.id === id) ? tabs : [...tabs,
        { ...app, id, sessionId, draftOwner: rightPanelOwner.startsWith("new:") ? rightPanelOwner : undefined, cwd: selectedSessionRef.current?.cwd, inputRevision: 0, resultRevision: 0 }]);
      setActiveFileTabId(id);
      setRightPanelOpen(true);
      setOpeningPanel(null);
    } catch (error) {
      if (!controller.signal.aborted && key === sessionKeyRef.current) {
        setOpeningPanel(null);
        reportPanelError(controller, error, () => void connectPanel(server, ensureSession, plugin));
      }
    }
  }, [mcpAppTabs, rightPanelOwner, reportPanelError, beginPanelOpening]);
  const handleComposerReady = useCallback((input: ChatInputHandle, ensureSession: () => Promise<string | null>) => {
    ensurePanelSession.current = ensureSession;
    const pending = pendingPanelPlugin.current;
    pendingPanelPlugin.current = null;
    if (pending?.key === sessionKeyRef.current) {
      input.addPluginToken(pending.plugin, true);
      if (pending.plugin.mcpServers.length === 1) void connectPanel(pending.plugin.mcpServers[0], ensureSession, pending.plugin);
    }
    const pendingNew = pendingNewSessionPlugin.current;
    if (
      pendingNew?.draftId
      && selectedSessionRef.current === null
      && activeNewSessionDraftKeyRef.current?.startsWith(`new:${pendingNew.draftId}:`)
    ) {
      pendingNewSessionPlugin.current = null;
      if (pendingNew.plugin.hasUi) openSidePanePluginRef.current?.(pendingNew.plugin);
      else input.addPluginToken(pendingNew.plugin);
    }
  }, [connectPanel]);
  const selectComposerApp = useCallback((server: string) => {
    const plugin = panelPlugins.find(p => p.enabled !== false && p.mcpServers.includes(server));
    if (plugin) chatInputRef.current?.addPluginToken(plugin, true);
  }, [panelPlugins]);
  const launchComposerPlugin = useCallback((pluginId: string) => {
    const plugin = panelPlugins.find(item => item.id === pluginId && item.enabled !== false);
    if (plugin?.mcpServers.length === 1 && ensurePanelSession.current && plugin.mcpServers[0] !== "flint") {
      void connectPanel(plugin.mcpServers[0], ensurePanelSession.current, plugin);
    }
  }, [panelPlugins, connectPanel]);
  const panelView = useRef({ activeFileTabId, rightPanelOpen, mcpAppTabs });
  panelView.current = { activeFileTabId, rightPanelOpen, mcpAppTabs };
  const handleMcpAppOpen = useCallback((sessionId: string, event: McpAppOpenEvent, openedPath?: string) => {
    if (selectedSessionRef.current && selectedSessionRef.current.id !== sessionId) return;
    const action = openedPath ? "open" : panelAction(event.server, event.toolName);
    if (action === "ignore" || event.isError) return;
    const cwd = selectedSessionRef.current?.cwd;
    const input = event.toolInput as { path?: unknown; id?: unknown } | undefined;
    const path = typeof input?.path === "string" ? normalizeFilePathSlashes(input.path) : "";
    const filePath = openedPath ?? (cwd && pluginOpenerFor(path, event.server)
      ? (/^(?:\/|[A-Za-z]:\/)/.test(path) ? path : joinFilePath(cwd, path)) : undefined);
    const id = makeMcpAppTabId(sessionId, event.server, event.resourceUri);
    // Remounting ChatWindow on return replays the current run. Respect the tab
    // the user picked (or closed) after that original automatic open.
    if (action === "open" && !openedPath) {
      if (lastPanelOpen.current.get(id) === event.toolCallId) return;
      lastPanelOpen.current.set(id, event.toolCallId);
    }
    const view = panelView.current;
    const current = view.mcpAppTabs.find(tab => tab.id === id);
    if (openedPath) dismissedApps.current.delete(id);
    const focus = Boolean(openedPath) || (!dismissedApps.current.has(id) && !current && !view.activeFileTabId && !view.rightPanelOpen && !isMobile && document.visibilityState === "visible");
    // Do not replace a different file in the user's live editor.
    if (!openedPath && current?.filePath && filePath && current.filePath !== filePath) return;
    // The user may have switched diagrams while the agent was editing the previous one.
    if (action === "update" && activeDiagrams.current.has(id) && activeDiagrams.current.get(id) !== input?.id) return;
    setMcpAppTabs((tabs) => {
      const previous = tabs.find((tab) => tab.id === id);
      if (previous?.toolCallId === event.toolCallId) return tabs;
      if (action === "update" && !previous) return tabs;
      const next = {
        ...event, id, sessionId, cwd,
        draftOwner: rightPanelOwner.startsWith("new:") ? rightPanelOwner : undefined,
        filePath: filePath ?? previous?.filePath,
        unread: !focus && (!view.rightPanelOpen || view.activeFileTabId !== id),
        inputRevision: (previous?.inputRevision ?? 0) + 1,
        resultRevision: (previous?.resultRevision ?? 0) + 1,
      };
      return previous ? tabs.map((tab) => tab.id === id ? next : tab) : [...tabs, next];
    });
    if (action === "open" && focus) {
      setActiveFileTabId(id);
      setRightPanelOpen(true);
    }
  }, [rightPanelOwner, isMobile]);
  const RIGHT_PANEL_FILES_TAB_ID = "__uwork_files__";
  const RIGHT_PANEL_NEW_TAB_ID = "__uwork_new_tab__";
  const RIGHT_PANEL_PLUGIN_TAB_PREFIX = "plugin:";
  const [tabOverviewOpen, setTabOverviewOpen] = useState(false);
  const [tabOverviewQuery, setTabOverviewQuery] = useState("");
  const tabOverviewRef = useRef<HTMLDivElement>(null);
  const [recentClosedTabs, setRecentClosedTabs] = useState<Array<{
    id: string;
    label: string;
    kind: "file" | "files" | "terminal";
    filePath: string;
    closedAt: number;
  }>>([]);

  useEffect(() => {
    if (!tabOverviewOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (tabOverviewRef.current && !tabOverviewRef.current.contains(e.target as Node)) {
        setTabOverviewOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    return () => document.removeEventListener("mousedown", onDocDown);
  }, [tabOverviewOpen]);

  const recordClosedTab = useCallback((entry: { id: string; label: string; kind: "file" | "files" | "terminal"; filePath: string }) => {
    setRecentClosedTabs((prev) => [
      { ...entry, closedAt: Date.now() },
      ...prev.filter((item) => item.id !== entry.id),
    ].slice(0, 15));
  }, []);
  const lastRightContext = useRef<{ owner: string; sessionKey: number } | null>(null);
  const activeProjectKeyRef = useRef<string | null>(null);
  const [panelTabOrder, setPanelTabOrder] = useState<string[]>([]);
  const parkedPanels = useRef(new Map<string, {
    order: string[];
    files: boolean;
    expanded: boolean;
    plugins: typeof pluginTabs;
    agents: typeof agentTabs;
    recent: typeof recentClosedTabs;
    terminals: TerminalTab[];
  }>());
  // The main chat's long-lived extension UIs, one tab each while they are open (LongLivedUiTab).
  const [longLivedUiFeed, setLongLivedUiFeed] = useState<LongLivedUiFeed | null>(null);
  const longLivedTabs = useSyncExternalStore(
    longLivedUiFeed?.subscribe ?? subscribeNowhere,
    longLivedUiFeed?.getTabs ?? noLongLivedUiTabs,
    noLongLivedUiTabs,
  );
  const panelTabs: Tab[] = orderPanelTabs([
    ...(rightFilesTabOpen ? [{
      id: RIGHT_PANEL_FILES_TAB_ID,
      label: "文件浏览器",
      filePath: activeCwd ?? "",
      kind: "files" as const,
    }] : []),
    ...fileTabs,
    ...terminalTabs.map((tab) => ({
      id: tab.id,
      label: terminalTabLabel(tab, getFileName(tab.cwd) || tab.cwd),
      filePath: tab.cwd,
      kind: "terminal" as const,
      closing: Boolean(tab.closing),
    })),
    ...agentTabs.map((tab) => {
      const session = tab.side ? sessionCatalog.find((item) => item.id === tab.sessionId) : undefined;
      const label = session ? sideChatTitle(session, translate("agentSwitcher.sideChat"), activeSessionFamily?.subagents ?? []) : tab.label;
      return {
        id: `agent:${tab.sessionId}`,
        label,
        filePath: label,
        kind: (tab.side ? "side" : "agent") as "agent" | "side",
      };
    }),
    ...longLivedTabs.map((tab) => ({
      id: tab.id,
      label: tab.label || translate("chat.extensionPanel"),
      filePath: tab.label || translate("chat.extensionPanel"),
      kind: "extension" as const,
    })),
    ...mcpAppTabs.map((tab) => {
      const file = tab.filePath;
      const title = panelPlugins.find(plugin => plugin.mcpServers.includes(tab.server))?.displayName ?? tab.title;
      const shared = file && (fileTabs.some(item => item.filePath === file)
        || mcpAppTabs.some(other => other.id !== tab.id && other.filePath === file));
      return {
        id: tab.id,
        label: file ? `${shared ? `${title} · ` : ""}${getFileName(file)}` : title,
        unread: tab.unread,
        filePath: file ?? tab.title,
        kind: file ? undefined : "extension" as const,
      };
    }),
    ...(browserTabId ? [{ id: browserTabId, label: "浏览器", filePath: "浏览器", kind: "extension" as const }] : []),
    ...pluginTabs.map((plugin) => ({
      id: `${RIGHT_PANEL_PLUGIN_TAB_PREFIX}${plugin.id}`,
      label: plugin.displayName,
      filePath: plugin.description || plugin.displayName,
      kind: "extension" as const,
      iconUrl: plugin.icon,
    })),
    ...(openingPanel ? [{
      id: OPENING_PANEL_TAB_ID,
      label: openingPanel.label,
      filePath: openingPanel.label,
      kind: "extension" as const,
      iconUrl: openingPanel.icon,
    }] : []),
  ], panelTabOrder);
  const showNewTabPill = panelTabs.length === 0 || activeFileTabId === null || activeFileTabId === RIGHT_PANEL_NEW_TAB_ID;
  const displayPanelTabs: Tab[] = showNewTabPill
    ? [
        ...panelTabs,
        {
          id: RIGHT_PANEL_NEW_TAB_ID,
          label: "新建标签页",
          filePath: "",
          kind: "new-tab" as const,
        },
      ]
    : panelTabs;
  const effectiveActiveTabId =
    activeFileTabId && displayPanelTabs.some((t) => t.id === activeFileTabId)
      ? activeFileTabId
      : showNewTabPill
        ? RIGHT_PANEL_NEW_TAB_ID
        : (displayPanelTabs[0]?.id ?? "");

  // A closed tab leaves the saved order, so reopening it appends it like any new tab.
  // A key that changes only with the ids, in JSON: a file tab's id holds its path, and a
  // path may hold any character a separator could be.
  const panelTabIdsKey = JSON.stringify(panelTabs.map((tab) => tab.id));
  // The strip's tabs in the order it shows them: a closed shown tab gives way to the last one left.
  const panelStripIds = useMemo(() => JSON.parse(panelTabIdsKey) as string[], [panelTabIdsKey]);
  useLayoutEffect(() => {
    const open = new Set(panelStripIds);
    setPanelTabOrder((order) => order.every((id) => open.has(id)) ? order : order.filter((id) => open.has(id)));
  }, [panelStripIds]);

  const rememberSideTabs = useCallback((key: string) => {
    try {
      const tabs = agentTabs.filter((tab) => tab.side);
      // A session without side tabs keeps no entry: one per visited session otherwise.
      if (!tabs.length) {
        window.sessionStorage.removeItem(sideTabsKey(key));
        return;
      }
      window.sessionStorage.setItem(sideTabsKey(key), JSON.stringify({
        tabs,
        activeId: tabs.some((tab) => `agent:${tab.sessionId}` === activeFileTabId) ? activeFileTabId : null,
        open: rightPanelOpen,
      }));
    } catch { /* storage is optional */ }
  }, [agentTabs, activeFileTabId, rightPanelOpen]);

  const handleFileViewerStateChange = useCallback((
    generation: number,
    tabId: string,
    viewerRevision: number,
    viewerState: FileViewerState,
  ) => {
    if (generation !== fileWorkspaceGenerationRef.current) {
      saveParkedFileViewerState(fileWorkspaceStatesRef.current, generation, tabId, viewerRevision, viewerState);
      return;
    }
    setFileTabs((prev) => saveFileViewerState(prev, tabId, viewerRevision, viewerState));
  }, []);

  // Write only a settled panel. The render that selects another chat still has the old tabs.
  useLayoutEffect(() => {
    if (!selectedSession?.id || lastRightContext.current?.owner !== rightPanelOwner) return;
    const key = `${TERMINAL_TABS_KEY}:${rightPanelOwner}`;
    try {
      const tabs = terminalTabs.filter(tab => !tab.closing).map(({ id, cwd, n }) => ({ id, cwd, n }));
      if (tabs.length) sessionStorage.setItem(key, JSON.stringify({ tabs, activeId: activeFileTabId, open: rightPanelOpen }));
      else sessionStorage.removeItem(key);
    } catch { /* optional storage */ }
  }, [selectedSession?.id, rightPanelOwner, terminalTabs, activeFileTabId, rightPanelOpen]);

  useLayoutEffect(() => {
    if (!selectedSession?.id || lastRightContext.current?.owner !== rightPanelOwner) return;
    const save = () => {
      if (deletedPanel.current === rightPanelOwner) return;
      try {
        sessionStorage.setItem(panelKey(rightPanelOwner), encodePanel({
          tabs: fileTabs, apps: mcpAppTabs, order: panelTabOrder, files: rightFilesTabOpen,
          agents: agentTabs.filter(t => !t.side), recent: recentClosedTabs,
          active: activeFileTabId === OPENING_PANEL_TAB_ID ? null : activeFileTabId,
          open: rightPanelOpen, expanded: rightPanelExpanded, sidebar: desktopSidebarOpenRef.current,
          sidebarAlongside: rightPanelOpen && sidebarAlongside,
          leftWidth: sidebarResizer.preferredRef.current, rightWidth: rightPanelResizer.preferredRef.current,
        }));
      } catch { /* Private browsing or quota exceeded. */ }
    };
    save();
    window.addEventListener("pagehide", save);
    return () => window.removeEventListener("pagehide", save);
  }, [selectedSession?.id, rightPanelOwner, fileTabs, mcpAppTabs, panelTabOrder, rightFilesTabOpen, agentTabs,
    recentClosedTabs, activeFileTabId, rightPanelOpen, rightPanelExpanded, sidebarOpen, sidebarAlongside, sidebarResizer.width,
    rightPanelResizer.width, sidebarResizer.preferredRef, rightPanelResizer.preferredRef]);

  const restoreLeft = sidebarResizer.restoreWidth;
  const restoreRight = rightPanelResizer.restoreWidth;
  // Chat selection, initial restoration and workspace navigation all meet here.
  // Park before paint so a new chat never shows the previous chat's file list.
  useLayoutEffect(() => {
    const previous = lastRightContext.current;
    lastRightContext.current = { owner: rightPanelOwner, sessionKey };
    const showFiles = pendingProjectFiles !== null && pendingProjectFiles === activeCwd;
    if (showFiles) setPendingProjectFiles(null);
    if (previous?.owner === rightPanelOwner || (previous?.owner.startsWith("new:")
      && previous.sessionKey === sessionKey && selectedSession?.id)) {
      if (showFiles) {
        setRightFilesTabOpen(true);
        setActiveFileTabId(RIGHT_PANEL_FILES_TAB_ID);
        setRightPanelOpen(true);
      }
      return;
    }
    pendingFileOpen.current?.abort();
    pendingPanelConnect.current?.abort();
    pendingPanelPlugin.current = null;
    // A plugin opened from the plugin market is still opening in the fresh task
    // the sidebar just created: keep its placeholder tab on screen across the
    // switch. Any other owner switch drops it.
    const keepOpening = Boolean(openingPanelRef.current
      && pendingNewSessionPlugin.current?.draftId
      && rightPanelOwner === `new:${pendingNewSessionPlugin.current.draftId}`);
    if (!keepOpening) setOpeningPanel(null);
    const oldOwner = previous?.owner;
    const keep = oldOwner && !oldOwner.startsWith("new:") && oldOwner !== deletedPanel.current;
    deletedPanel.current = null;
    if (keep) {
      parkedPanels.current.set(oldOwner, {
        order: panelTabOrder, files: rightFilesTabOpen, expanded: rightPanelExpanded,
        plugins: pluginTabs, agents: agentTabs.filter(tab => !tab.side), recent: recentClosedTabs,
        terminals: terminalTabs.filter(tab => !tab.closing).map(tab => ({ ...tab, restored: true })),
      });
    } else if (oldOwner?.startsWith("new:")) {
      setMcpAppTabs(tabs => tabs.filter(tab => tab.draftOwner !== oldOwner));
    }
    let snapshot = null;
    try { if (selectedSession?.id) snapshot = decodePanel(sessionStorage.getItem(panelKey(rightPanelOwner)), rightPanelOwner, selectedSession.cwd); }
    catch { /* optional storage */ }
    setSidebarAlongside(Boolean(snapshot?.open && snapshot.sidebarAlongside));
    if (snapshot) {
      desktopSidebarOpenRef.current = snapshot.sidebar;
      if (!isMobile) setSidebarOpen(snapshot.sidebar);
      restoreLeft(snapshot.leftWidth);
      restoreRight(snapshot.rightWidth);
    }
    const parked = parkedPanels.current.get(rightPanelOwner);
    const disk = parked ? null : snapshot;
    if (disk?.apps.length) setMcpAppTabs(tabs => [...tabs, ...disk.apps.filter(a => !tabs.some(t => t.id === a.id))]);
    const saved = parked ?? (disk ? { ...disk, plugins: [], terminals: undefined } : undefined);
    parkedPanels.current.delete(rightPanelOwner);
    const activeForWorkspace = activeFileTabId === OPENING_PANEL_TAB_ID ? null : activeFileTabId;
    const next = switchFileWorkspace(fileWorkspaceStatesRef.current, keep ? oldOwner : null, rightPanelOwner,
      { tabs: fileTabs, activeTabId: activeForWorkspace, open: rightPanelOpen }, fileWorkspaceGenerationRef.current);
    fileWorkspaceGenerationRef.current += 1;
    setFileWorkspaceGeneration(fileWorkspaceGenerationRef.current);
    setFileTabs(disk?.tabs ?? next.tabs);
    setKeptFileTabIds([]);
    setPluginTabs(saved?.plugins ?? []);
    setRightFilesTabOpen(showFiles || Boolean(saved?.files));
    setRecentClosedTabs(saved?.recent ?? []);
    setPanelTabOrder(saved?.order ?? []);
    setTabOverviewOpen(false);
    setTabOverviewQuery("");
    if (sideTabsReadyRef.current && sideTabOwnerRef.current) {
      rememberSideTabs(sideTabOwnerRef.current);
      sideTabsSavedOnWorkspaceSwitchRef.current = true;
    }
    setAgentTabs(tabs => [...(saved?.agents ?? []), ...tabs.filter(tab => tab.side)]);
    let terminalState = restoreTerminalTabs(null);
    if (!parked && selectedSession?.id) {
      try { terminalState = restoreTerminalTabs(sessionStorage.getItem(`${TERMINAL_TABS_KEY}:${rightPanelOwner}`)); }
      catch { /* optional storage */ }
    }
    setTerminalTabs(saved?.terminals ?? terminalState.tabs);
    setActiveFileTabId(showFiles ? RIGHT_PANEL_FILES_TAB_ID : disk?.active ?? next.activeTabId ?? terminalState.activeId);
    const open = disk?.open ?? (next.open || Boolean(terminalState.activeId && terminalState.open));
    setRightPanelOpen(showFiles || (!isMobile && open));
    setRightPanelExpanded(!isMobile && Boolean(saved?.expanded && open));
    if (keepOpening) {
      setActiveFileTabId(OPENING_PANEL_TAB_ID);
      setRightPanelOpen(true);
      setSidebarAlongside(false);
    }
  }, [rightPanelOwner, sessionKey, activeCwd, pendingProjectFiles, selectedSession?.id, fileTabs, activeFileTabId, rightPanelOpen,
    rightPanelExpanded, rightFilesTabOpen, pluginTabs, recentClosedTabs, panelTabOrder, terminalTabs, agentTabs,
    rememberSideTabs, isMobile, restoreLeft, restoreRight, selectedSession?.cwd]);

  // Start each visible split at half the available workspace, after restoring
  // session state. Dragging the divider only changes the current split.
  const visibleSidebarWidth = sidebarOpen ? sidebarResizer.width : 0;
  useLayoutEffect(() => {
    if (!effectiveRightPanelOpen || rightPanelFullWidth) return;
    const splitEvenly = () => {
      if (window.innerWidth >= SPLIT_PANEL_MIN_WIDTH) {
        restoreRight(getDefaultRightPanelWidth(window.innerWidth, visibleSidebarWidth));
      }
    };
    splitEvenly();
    window.addEventListener("resize", splitEvenly);
    return () => window.removeEventListener("resize", splitEvenly);
  }, [effectiveRightPanelOpen, rightPanelFullWidth, rightPanelOwner, visibleSidebarWidth, restoreRight]);


  // Same @mention format as the chat input's @ autocomplete, so the agent's
  // read tool resolves it the same way (it strips the @ prefix).
  const handleAtMention = useCallback((relativePath: string, isDir: boolean) => {
    chatInputRef.current?.insertText(buildAtMentionText(relativePath, isDir));
    if (isMobile) { setRightPanelOpen(false); setSidebarOpen(false); }
  }, [isMobile]);

  // The row menu's "Insert into chat": the session becomes a chip in the open
  // composer and its token is written when that message is sent (#1716).
  const handleInsertSessionReference = useCallback((session: SessionInfo) => {
    chatInputRef.current?.addSessionReference({
      id: session.id,
      title: sessionDisplayTitle(session, translate),
      cwd: session.cwd,
      modified: session.modified,
    });
    if (isMobile) setSidebarOpen(false);
  }, [isMobile, translate]);

  // A quoted session's title in the transcript opens it here, as its sidebar
  // row does: the sidebar holds the list and the pick rules (side chats).
  const openSessionInPage = useCallback(
    (sessionId: string) => sidebarControlRef.current?.openSession(sessionId) ?? false,
    [],
  );

  const handleAtMentions = useCallback((entries: Array<{ path: string; isDir: boolean }>) => {
    const mentions = buildAtMentionsText(entries);
    if (mentions) chatInputRef.current?.insertText(mentions);
    if (isMobile) { setRightPanelOpen(false); setSidebarOpen(false); }
  }, [isMobile]);

  const handleFileLineMention = useCallback((relativePath: string, startLine: number, endLine: number) => {
    chatInputRef.current?.insertText(buildFileLineMentionText(relativePath, startLine, endLine));
    if (isMobile) { setRightPanelOpen(false); setSidebarOpen(false); }
  }, [isMobile]);

  const initialSessionId = initialNavigation.sessionId;
  const initialLinkedSessionId = linkedSessionId(initialNavigation);
  // True once the initial ?session= URL param has been resolved (or confirmed absent)
  const [initialSessionRestored, setInitialSessionRestored] = useState<boolean>(() => !initialSessionId);
  const sideTabOwner = activeSessionFamily?.root.id ?? null;
  useEffect(() => {
    if (!catalogLoaded || !initialSessionRestored) return;
    const previous = sideTabOwnerRef.current;
    if (!sideTabsReadyRef.current || previous !== sideTabOwner) {
      if (sideTabsReadyRef.current && previous && !sideTabsSavedOnWorkspaceSwitchRef.current) rememberSideTabs(previous);
      const switchedPanel = sideTabsSavedOnWorkspaceSwitchRef.current;
      sideTabsSavedOnWorkspaceSwitchRef.current = false;
      sideTabsReadyRef.current = true;
      sideTabOwnerRef.current = sideTabOwner;
      let restored = { tabs: [] as { sessionId: string; label: string; side: true }[], activeId: null as string | null, open: false };
      if (sideTabOwner) {
        try { restored = restoreSideTabs(window.sessionStorage.getItem(sideTabsKey(sideTabOwner)), sideTabOwner, sessionCatalog); }
        catch { /* storage is optional */ }
      }
      setAgentTabs((tabs) => [...tabs.filter((tab) => !tab.side), ...restored.tabs]);
      const nextId = restored.activeId === `agent:${selectedSession?.id}` ? null : restored.activeId;
      if (nextId || (!switchedPanel && previous && activeFileTabId?.startsWith("agent:"))) {
        setActiveFileTabId(nextId ?? fileTabs.at(-1)?.id ?? terminalTabs.at(-1)?.id ?? null);
        setRightPanelOpen(nextId ? restored.open : Boolean(fileTabs.length || terminalTabs.length) && rightPanelOpen);
      }
      return;
    }
    if (sideTabOwner) rememberSideTabs(sideTabOwner);
    sideTabsSavedOnWorkspaceSwitchRef.current = false;
  }, [activeFileTabId, catalogLoaded, fileTabs, initialSessionRestored, rememberSideTabs, rightPanelOpen, selectedSession?.id, sessionCatalog, sideTabOwner, terminalTabs]);
  // sessionStorage is empty during SSR. Read it only after mount.
  // A bare URL opens the same standalone composer as New task. Only a
  // remembered draft directory can resume here. Session links carry their id.
  const [startAtHome, setStartAtHome] = useState(() => !initialNavigation.requestedCwd && !initialSessionId);
  // Suppresses sessionKey bump in handleCwdChange during the initial URL restore
  const suppressCwdBumpRef = useRef(false);
  // Set when the session the URL linked to is gone: the project the sidebar
  // adopts next keeps a fresh composer instead of restoring its last session.
  const skipWorkspaceRestoreRef = useRef(false);
  // Guards the async workspace restore so a slow response from an earlier
  // switch cannot resurrect a session into a project the user already left.
  const workspaceRestoreTokenRef = useRef(0);

  const invalidateWorkspaceRestore = useCallback(() => {
    workspaceRestoreTokenRef.current += 1;
  }, []);

  useEffect(() => {
    if (!startAtHome) return;
    const remembered = getTabOpen();
    if (remembered?.kind === "new") {
      setInitialNavigation((navigation) => withTabOpen(navigation, remembered));
      setStartAtHome(false);
      return;
    }
    const token = workspaceRestoreTokenRef.current;
    const controller = new AbortController();
    const stale = () => controller.signal.aborted || workspaceRestoreTokenRef.current !== token;
    // Skip the discarded Strict Mode setup before creating a directory.
    queueMicrotask(async () => {
      if (stale()) return;
      try {
        const response = await fetch("/api/default-cwd", { method: "POST", signal: controller.signal });
        const { cwd, error } = await response.json() as { cwd?: string; error?: string };
        if (stale()) return;
        if (!response.ok || !cwd) throw new Error(error ?? `HTTP ${response.status}`);
        // Use the same validation and draft handling as a direct folder link.
        setInitialNavigation((navigation) => ({ ...navigation, requestedCwd: cwd }));
        setStartAtHome(false);
      } catch (error) {
        if (stale()) return;
        setInitialCwdError(errorMessage(error));
        setInitialCwdStatus("error");
      }
    });
    return () => controller.abort();
  }, [startAtHome]);

  // Persist every active-session transition, including new and forked sessions
  // that bypass the sidebar selection handler. Transient sessions do not yet
  // carry projectKey, so use the active project identity until hydration.
  // The workspace memory is shared by every tab; the tab memory keeps this
  // tab's own session so a reload does not follow another tab's last pick.
  // New session is a selection too: remember the composer cwd so reload stays
  // on that UI instead of resurrecting the previous chat.
  useEffect(() => {
    if (selectedSession) {
      const projectKey = selectedSession.projectKey
        ?? activeProjectKeyRef.current
        ?? workspaceKeyOf(selectedSession);
      setLastOpenSession(projectKey, selectedSession.id);
      setTabOpenSession(selectedSession.id);
      return;
    }
    if (newSessionCwd) setTabOpenNewSession(newSessionCwd);
  }, [newSessionCwd, selectedSession]);

  useEffect(() => {
    const requestedCwd = initialNavigation.requestedCwd;
    if (!requestedCwd) return;

    const token = workspaceRestoreTokenRef.current;
    const controller = new AbortController();
    setInitialCwdError(null);

    // Paint the home composer immediately with the requested folder. Directory
    // validation and model/plugin loading happen behind the visible page so the
    // first screen never waits on network round trips or git worktree lookups.
    const draftId = `initial:${requestedCwd}`;
    setNewSessionDraftId(draftId);
    activeNewSessionDraftKeyRef.current = `new:${draftId}:${requestedCwd}`;
    setNewSessionCwd(requestedCwd);
    setHomeDataReady(true);
    setInitialCwdStatus("ready");
    void prefetchNewSessionContext(requestedCwd);
    void prefetchModels(requestedCwd);

    // Only a definite "does not exist" forgets the folder: a server that is
    // restarting or a folder it could not read keeps it for the next reload.
    let missing = false;
    void fetch("/api/cwd/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cwd: requestedCwd }),
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await response.json().catch(() => ({})) as { cwd?: string; error?: string };
        if (controller.signal.aborted || token !== workspaceRestoreTokenRef.current) return;
        if (!response.ok || !data.cwd) {
          missing = missingCwdFromBody(data) !== null;
          throw new Error(data.error ?? `HTTP ${response.status}`);
        }
        if (data.cwd !== requestedCwd) {
          activeNewSessionDraftKeyRef.current = `new:${draftId}:${data.cwd}`;
          setNewSessionCwd(data.cwd);
          void prefetchNewSessionContext(data.cwd);
          void prefetchModels(data.cwd);
        }
        if (!new URLSearchParams(window.location.search).get("cwd")) {
          router.replace(`?cwd=${encodeURIComponent(data.cwd)}`, { scroll: false });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        // The folder is gone: name it once, and forget it.
        if (missing) forgetRequestedCwd(requestedCwd, router);
        setInitialCwdError(errorMessage(error));
        setNewSessionCwd(null);
        setHomeDataReady(false);
        setInitialCwdStatus("error");
      });

    return () => controller.abort();
  }, [initialNavigation, router]);

  // Restore the workspace's last open session after switching to it. Called
  // from handleCwdChange once the outgoing context has been reset. The session
  // is looked up against the live list so a deleted or drifted session falls
  // back to the default welcome page instead of erroring.
  const restoreWorkspaceContext = useCallback((projectKey: string, cwd: string) => {
    const token = ++workspaceRestoreTokenRef.current;
    const lastOpenSessionId = getLastOpenSession(projectKey);
    if (!lastOpenSessionId) return;
    const adopt = (d: { sessions: SessionInfo[] } | null) => {
      if (token !== workspaceRestoreTokenRef.current) return; // stale switch
      const s = d?.sessions.find((x) => x.id === lastOpenSessionId);
      if (!s) {
        // The list loaded but the remembered session is gone — forget it.
        // When the list itself failed (d === null) keep the memory so a
        // later switch retries the restore.
        if (d) clearLastOpen(projectKey);
        return;
      }
      if (workspaceKeyOf(s) !== projectKey) {
        // Defensive: the remembered session drifted out of this workspace.
        clearLastOpen(projectKey);
        return;
      }
      // Keep the temporary composer's draft in its cwd, even when the
      // remembered session belongs to another worktree of this project.
      const activeDraftKey = activeNewSessionDraftKeyRef.current;
      if (activeDraftKey) {
        rekeyDraft(activeDraftKey, parkedNewSessionDraftKey(cwd));
      }
      activeNewSessionDraftKeyRef.current = null;
      // Selecting the session must remount the chat with the session
      // present: useAgentSession loads content in a mount-only effect, so
      // the null-session welcome mount from the switch would never load
      // the restored session's messages.
      setSelectedSession(s);
      setSessionKey((k) => k + 1);
      if (new URLSearchParams(window.location.search).get("session") !== s.id) {
        router.replace(`?session=${encodeURIComponent(s.id)}`, { scroll: false });
      }
    };
    // Fast path: the sidebar already delivered the catalogue — restore
    // without waiting on a fresh /api/sessions round trip.
    if (sessionCatalog.length > 0) {
      adopt({ sessions: sessionCatalog });
      return;
    }
    void fetch("/api/sessions")
      .then((r) => (r.ok ? (r.json() as Promise<{ sessions: SessionInfo[] }>) : null))
      .then(adopt)
      .catch(() => {
        // Network hiccup: keep the remembered session for a later retry.
      });
  }, [router, sessionCatalog]);

  const handleCwdChange = useCallback((
    cwd: string | null,
    projectRoot?: string | null,
    projectKey?: string | null,
  ) => {
    invalidateWorkspaceRestore();
    const currentFreshCwd = newSessionCwd ?? activeCwd;
    setActiveCwd(cwd);
    // Skip if cwd is null (initial mount).
    if (!cwd) return;
    const skipWorkspaceRestore = skipWorkspaceRestoreRef.current;
    skipWorkspaceRestoreRef.current = false;
    const newProject = projectKey ?? projectRoot ?? cwd;
    const currentProject = activeProjectKeyRef.current
      ?? (selectedSession ? workspaceKeyOf(selectedSession) : null);
    activeProjectKeyRef.current = newProject;

    // Keep the project identity in sync during the initial URL restore without
    // remounting the just-created or restored chat.
    if (suppressCwdBumpRef.current) {
      suppressCwdBumpRef.current = false;
      return;
    }
    // The server may hydrate a normalized key after a custom cwd is already
    // active. Updating identity for the exact same cwd is not a user switch.
    if (currentFreshCwd === cwd && currentProject !== newProject) return;
    // Existing sessions stay open when the worktree selector moves within the
    // same project. A fresh composer must remount when its effective cwd moves,
    // otherwise its already-created runtime would keep sending to the old cwd.
    if (
      currentProject === newProject
      && (selectedSession !== null || currentFreshCwd === cwd)
    ) {
      return;
    }
    // Close any session that belongs to a different project — it no longer
    // matches the selected project directory.
    const previousDraftKey = activeNewSessionDraftKeyRef.current;
    if (previousDraftKey && currentFreshCwd) {
      rekeyDraft(previousDraftKey, parkedNewSessionDraftKey(currentFreshCwd));
    }
    const draftId = typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const draftKey = `new:${draftId}:${cwd}`;
    rekeyDraft(parkedNewSessionDraftKey(cwd), draftKey);
    setNewSessionDraftId(draftId);
    activeNewSessionDraftKeyRef.current = draftKey;
    setSelectedSession(null);
    setNewSessionCwd((prev) => {
      if (prev && prev !== cwd) return null;
      return prev;
    });
    prepareHomeDataFor(draftKey, cwd, { keepVisible: selectedSession === null });
    // Moving a fresh composer across cwd/project keeps the mounted chat.
    if (selectedSession !== null) setSessionKey((k) => k + 1);
    // The debug panel stays open across the switch: it follows whichever session is shown.
    setActiveTopPanel((panel) => panel === "debug" ? panel : null);
    if (currentProject !== newProject) {
      // Restore the workspace we switched to: its last open session, or keep
      // the default welcome page when none is remembered.
      if (!skipWorkspaceRestore) restoreWorkspaceContext(newProject, cwd);
    }
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [activeCwd, invalidateWorkspaceRestore, newSessionCwd, selectedSession, restoreWorkspaceContext]);

  const handleSelectSession = useCallback((session: SessionInfo, isRestore = false, entryId?: string, blockIndex?: number, options?: SelectSessionOptions) => {
    setWorkspaceView(null);
    pendingNewSessionPlugin.current = null;
    // A sidebar pick still waiting for its view yields to this one.
    noteSessionNavigation(session.id);
    setSearchTarget(entryId ? { sessionId: session.id, entryId, blockIndex } : null);
    invalidateWorkspaceRestore();
    const activeDraftKey = activeNewSessionDraftKeyRef.current;
    const activeDraftCwd = newSessionCwd ?? (selectedSession === null ? activeCwd : null);
    if (activeDraftKey && activeDraftCwd) {
      rekeyDraft(activeDraftKey, parkedNewSessionDraftKey(activeDraftCwd));
    }
    activeNewSessionDraftKeyRef.current = null;
    // Adopt an explicitly selected session before the sidebar reports its cwd.
    const projectKey = workspaceKeyOf(session);
    if (activeProjectKeyRef.current !== projectKey) {
      setActiveTopPanel((panel) => panel === "debug" ? panel : null);
    }
    activeProjectKeyRef.current = projectKey;
    // Re-clicking the already-open session must not remount the chat and
    // re-run the full load/positioning cycle. Only skip when the effective
    // cwd context already matches — otherwise a pending cwd move still needs
    // the full re-select flow.
    if (!isRestore && selectedSession) {
      const sameProject =
        workspaceKeyOf(selectedSession) === workspaceKeyOf(session);
      if (selectedSession.id === session.id && sameProject) {
        if (isMobile) setSidebarOpen(false);
        return;
      }
    }
    setNewSessionCwd(null);
    setSelectedSession(session);
    setSessionKey((k) => k + 1);
    setInitialSessionRestored(true);
    // On mobile, collapse the overlay drawer so the chat is revealed after pick
    // (unless the sidebar still has something to show: a fork's row and toast).
    if (isMobile && !isRestore && !options?.keepSidebarOpen) setSidebarOpen(false);
    if (isRestore) {
      // Suppress the redundant sessionKey bump that would come from the
      // onCwdChange effect firing after setSelectedCwd in the sidebar
      suppressCwdBumpRef.current = true;
    }
    // Session selection already updates the client. Keep the URL in sync
    // without starting a server component navigation on every click.
    // Tab-memory restore lands on `/` and must write `?session=` so reload
    // and copy-link keep this session.
    if (!isRestore || new URLSearchParams(window.location.search).get("session") !== session.id) {
      window.history.replaceState(null, "", `?session=${encodeURIComponent(session.id)}`);
    }
  }, [activeCwd, invalidateWorkspaceRestore, isMobile, newSessionCwd, selectedSession]);

  const handleNewSession = useCallback((sessionId: string, cwd: string, projectKey?: string | null, options?: NewSessionOptions) => {
    setWorkspaceView(null);
    noteSessionNavigation();
    invalidateWorkspaceRestore();
    const draftKey = `new:${sessionId}:${cwd}`;
    // Leaving a fresh composer for another cwd parks its draft there, as a
    // workspace switch does; New in the same cwd still starts empty. The bar
    // above the composer moves the composer instead: its draft (the live
    // text, as promoteNewSession takes it) and its model picks go along.
    const activeDraftKey = activeNewSessionDraftKeyRef.current;
    const activeDraftCwd = newSessionCwd ?? (selectedSession === null ? activeCwd : null);
    const carryingFreshComposer = Boolean(options?.carryComposer && selectedSession === null);
    if (carryingFreshComposer && activeDraftKey) {
      const input = chatInputRef.current;
      if (input) input.rekeyDraft(activeDraftKey, draftKey);
      else rekeyDraft(activeDraftKey, draftKey);
      setCarriedNewSessionChoices(newSessionChoicesRef.current);
    } else if (activeDraftKey && activeDraftCwd && activeDraftCwd !== cwd) {
      rekeyDraft(activeDraftKey, parkedNewSessionDraftKey(activeDraftCwd));
    }
    // Adopt the target project before the sidebar reports its cwd, as an
    // explicit session pick does. Without a key (Ctrl+Alt+N) the current cwd
    // keeps its project.
    const targetProject = projectKey ?? (cwd === activeCwd ? activeProjectKeyRef.current : null) ?? cwd;
    activeProjectKeyRef.current = targetProject;
    // A draft parked in this cwd comes back, unless one was carried here: it
    // stays parked for the next time, never merged into what was carried.
    if (!getDraft(draftKey)) rekeyDraft(parkedNewSessionDraftKey(cwd), draftKey);
    activeNewSessionDraftKeyRef.current = draftKey;
    setNewSessionDraftId(sessionId);
    const pendingNew = pendingNewSessionPlugin.current;
    if (pendingNew && pendingNew.draftId === null) pendingNew.draftId = sessionId;
    setSelectedSession(null);
    setNewSessionCwd(cwd);
    prepareHomeDataFor(draftKey, cwd, { keepVisible: carryingFreshComposer });
    // Moving the fresh composer to another project keeps the mounted chat
    // surface. Remounting it here caused a visible full-page flash on every
    // project switch.
    if (!carryingFreshComposer) setSessionKey((k) => k + 1);
    setActiveTopPanel((panel) => panel === "debug" ? panel : null);
    if (isMobile) setSidebarOpen(false);
    if (carryingFreshComposer && typeof window !== "undefined") {
      window.history.replaceState(null, "", `?cwd=${encodeURIComponent(cwd)}`);
    } else {
      router.replace(`?cwd=${encodeURIComponent(cwd)}`, { scroll: false });
    }
    // The fresh composer takes the caret once it renders (#1313), unless the
    // move came from the new-session bar, whose control keeps focus instead
    // (newSessionBarFocusRef), or a phone would raise the keyboard for it.
    // A dialog still open over the page (Ctrl+Alt+N under Settings) keeps it.
    if (!isMobile && !newSessionBarFocusRef.current) {
      requestAnimationFrame(() => {
        if (document.activeElement?.closest("[aria-modal='true']")) return;
        chatInputRef.current?.focus();
      });
    }
  }, [activeCwd, invalidateWorkspaceRestore, isMobile, newSessionCwd, router, selectedSession]);

  // Global keyboard shortcuts (handles Esc, Ctrl+Alt+N and Option+Space).
  useGlobalKeyboardShortcuts({
    onNewSession: () => { sidebarControlRef.current?.startNewSession(); },
    onToggleQuickSession: () => setQuickSessionVisible((visible) => !visible),
    activeCwd,
  });

  // Client-built transient SessionInfo (new session / fork) lacks the
  // server-computed projectKey, which the same-project check in
  // handleCwdChange relies on. Hydrate it from the session list so switching
  // worktrees right after creating a session doesn't close the chat.
  const hydrateSelectedSession = useCallback((sessionId: string) => {
    void fetch("/api/sessions", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<{ sessions: SessionInfo[] }>) : null))
      .then((d) => {
        const full = d?.sessions.find((s) => s.id === sessionId);
        if (!full) return;
        setSelectedSession((prev) => (
          prev?.id === sessionId
            ? { ...prev, ...full, transient: full.transient ?? false }
            : prev
        ));
      })
      .catch(() => {});
  }, []);

  // Called by ChatWindow when a new session gets its real id from pi
  const handleSessionCreated = useCallback((session: SessionInfo, sourceDraftKey: string) => {
    setRefreshKey((k) => k + 1);
    if (activeNewSessionDraftKeyRef.current !== sourceDraftKey) return;
    invalidateWorkspaceRestore();
    activeNewSessionDraftKeyRef.current = null;
    setNewSessionCwd(null);
    setSelectedSession(session);
    hydrateSelectedSession(session.id);
    router.replace(`?session=${encodeURIComponent(session.id)}`, { scroll: false });
  }, [invalidateWorkspaceRestore, router, hydrateSelectedSession]);

  const deliverSessionNotification = useCallback(({
    targetSession,
    title,
    body,
    tag,
  }: {
    targetSession: SessionInfo | null;
    title: string;
    body: string;
    tag?: string;
  }) => {
    if (!("Notification" in window)) return;

    const fire = () => {
      const sessionUrl = targetSession ? `/?session=${encodeURIComponent(targetSession.id)}` : "/";
      void showBrowserNotification({
        title,
        body,
        sessionUrl,
        tag,
        onClick: () => {
          window.focus();
          if (targetSession) handleSelectSession(targetSession);
        },
      });
    };

    if (Notification.permission === "granted") {
      fire();
      void setupPushSubscription(locale);
    } else if (Notification.permission === "default") {
      void Notification.requestPermission().then((p) => {
        if (p === "granted") {
          fire();
          void setupPushSubscription(locale);
        }
      });
    }
  }, [handleSelectSession, locale]);

  const handleAgentEnd = useCallback((end: AgentEndInfo) => {
    // The sidebar's reload merges the selected session's new row into it
    // (handleSessionsChange), so no list fetch of its own here.
    setRefreshKey((k) => k + 1);
    setExplorerRefreshKey((k) => k + 1);

    if (end.aborted || end.subagentsActive || isHiddenRelation(selectedSession?.relation)) return;
    if (!shouldShowBrowserNotification()) return;
    const targetSession = selectedSession;
    if (targetSession) {
      setHiddenFinishedSessionIds((prev) => {
        if (prev.has(targetSession.id)) return prev;
        const next = new Set(prev);
        next.add(targetSession.id);
        return next;
      });
    }
    deliverSessionNotification({
      targetSession,
      title: targetSession?.name ?? translate("i18n.sessionComplete"),
      body: translate("i18n.taskFinished"),
      tag: targetSession ? `pi-session-complete:${targetSession.id}` : "pi-session-complete",
    });
  }, [deliverSessionNotification, selectedSession, translate]);

  // The badge is for an unseen tab: opening it puts the finished chat on screen.
  useEffect(() => {
    const clearIfSeen = () => {
      if (document.visibilityState !== "visible" || !document.hasFocus()) return;
      setHiddenFinishedSessionIds((prev) => (prev.size === 0 ? prev : new Set()));
    };
    clearIfSeen();
    document.addEventListener("visibilitychange", clearIfSeen);
    window.addEventListener("focus", clearIfSeen);
    return () => {
      document.removeEventListener("visibilitychange", clearIfSeen);
      window.removeEventListener("focus", clearIfSeen);
    };
  }, []);

  const handleAttentionNeeded = useCallback((request: BlockingExtensionUiRequest) => {
    if (isHiddenRelation(selectedSession?.relation)) return;
    if (!shouldShowBrowserNotification()) return;
    if (!claimExtensionAttentionNotification(request, notifiedAttentionRequestIdsRef.current)) return;

    deliverSessionNotification({
      targetSession: selectedSession,
      title: translate("i18n.attentionNeeded"),
      body: request.method === "custom"
        ? translate("i18n.extensionInputNeeded")
        : request.title,
      tag: `pi-extension-ui:${request.id}`,
    });
  }, [deliverSessionNotification, selectedSession, translate]);

  const handleAutoName = useCallback(async () => {
    const sessionId = selectedSession?.id;
    if (!sessionId || autoNameStatus.kind === "naming") return;
    if (autoNameTimerRef.current) clearTimeout(autoNameTimerRef.current);
    setActiveTopPanel(null);
    setAutoNameStatus({ kind: "naming" });

    try {
      const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/auto-name`, {
        method: "POST",
      });
      const body = (await response.json().catch(() => ({}))) as { title?: string; error?: string };
      if (!response.ok || !body.title) {
        throw new Error(body.error || `HTTP ${response.status}`);
      }

      const title = body.title.trim();
      setRefreshKey((key) => key + 1);
      if (activeSessionIdRef.current !== sessionId) return;
      setSelectedSession((current) => current?.id === sessionId ? { ...current, name: title } : current);
      toolbarFeedRef.current?.renameSession(sessionId, title);
      setAutoNameStatus({ kind: "success" });
      autoNameTimerRef.current = setTimeout(() => setAutoNameStatus({ kind: "idle" }), 1800);
    } catch (error) {
      if (activeSessionIdRef.current !== sessionId) return;
      const message = errorMessage(error);
      setAutoNameStatus({ kind: "error", message });
      autoNameTimerRef.current = setTimeout(() => setAutoNameStatus({ kind: "idle" }), 5000);
    }
  }, [autoNameStatus.kind, selectedSession?.id]);

  useEffect(() => {
    if (autoNameTimerRef.current) clearTimeout(autoNameTimerRef.current);
    setAutoNameStatus({ kind: "idle" });
  }, [selectedSession?.id]);

  const handleExplorerRefresh = useCallback(() => {
    setExplorerRefreshKey((k) => k + 1);
  }, []);

  // A run's writes show in the file tree as they happen, not only when it ends
  // (#1144): at most one refresh a second, after any tool but the read-only ones.
  const toolEndRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleToolEnd = useCallback((toolName: string) => {
    if (READ_ONLY_TOOL_NAMES.has(toolName) || toolEndRefreshTimerRef.current) return;
    toolEndRefreshTimerRef.current = setTimeout(() => {
      toolEndRefreshTimerRef.current = null;
      setExplorerRefreshKey((k) => k + 1);
    }, TOOL_END_REFRESH_MS);
  }, []);
  useEffect(() => () => {
    if (toolEndRefreshTimerRef.current) clearTimeout(toolEndRefreshTimerRef.current);
  }, []);

  const handleSessionForked = useCallback((newSessionId: string, session?: SessionInfo) => {
    if (session) {
      // A fork into another folder is another project's session: opened as a
      // pick from the list, so the shell adopts its project before the sidebar
      // reports the new cwd (which would otherwise close it as stale).
      setRefreshKey((k) => k + 1);
      handleSelectSession(session);
      return;
    }
    invalidateWorkspaceRestore();
    activeNewSessionDraftKeyRef.current = null;
    setRefreshKey((k) => k + 1);
    setSessionKey((k) => k + 1);
    setNewSessionCwd(null);
    setSelectedSession((prev) => ({
      ...(prev ?? { path: "", cwd: "", created: "", modified: "", messageCount: 0, firstMessage: "" }),
      id: newSessionId,
      transient: false,
    }));
    hydrateSelectedSession(newSessionId);
    router.replace(`?session=${encodeURIComponent(newSessionId)}`, { scroll: false });
  }, [handleSelectSession, invalidateWorkspaceRestore, router, hydrateSelectedSession]);

  // The sidebar calls this when the initial session is not in its list.
  const handleInitialRestoreDone = useCallback(() => {
    setInitialSessionRestored(true);
    if (initialLinkedSessionId) skipWorkspaceRestoreRef.current = true;
  }, [initialLinkedSessionId]);

  const handleSessionDeleted = useCallback((sessionId: string) => {
    invalidateWorkspaceRestore();
    setRefreshKey((k) => k + 1);
    // The DELETE can outlive a session switch: this callback's captured
    // selectedSession is from the delete click. Read the latest selection
    // and only fall back to the empty composer when the user is still on
    // the deleted session at the moment removal completes.
    deletedPanel.current = sessionId;
    closeBrowser(sessionId);
    parkedPanels.current.delete(sessionId);
    fileWorkspaceStatesRef.current.delete(sessionId);
    for (const index of [activeDiagrams.current, lastPanelOpen.current]) {
      for (const id of index.keys()) {
        if (id.startsWith(`${RIGHT_PANEL_MCP_APP_TAB_PREFIX}${sessionId}:`)) index.delete(id);
      }
    }
    try { window.sessionStorage.removeItem(panelKey(sessionId)); window.sessionStorage.removeItem(`${TERMINAL_TABS_KEY}:${sessionId}`); } catch { /* optional storage */ }
    setMcpAppTabs(tabs => tabs.filter(tab => tab.sessionId !== sessionId));
    const active = selectedSessionRef.current;
    if (active?.id === sessionId) {
      clearTabOpenSession(sessionId);
      const cwd = active.cwd;
      const draftId = typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      setNewSessionDraftId(draftId);
      const draftKey = cwd ? `new:${draftId}:${cwd}` : null;
      activeNewSessionDraftKeyRef.current = draftKey;
      setSelectedSession(null);
      setNewSessionCwd(cwd ?? null);
      if (cwd) prepareHomeDataFor(draftKey, cwd);
      setSessionKey((k) => k + 1);
      setActiveTopPanel((panel) => panel === "debug" ? panel : null);
      router.replace(cwd ? `?cwd=${encodeURIComponent(cwd)}` : (typeof window !== "undefined" ? window.location.pathname : "/"), { scroll: false });
    }
  }, [invalidateWorkspaceRestore, router]);

  const requestPluginOpen = useCallback((sessionId: string, filePath: string, server?: string, page?: number) => {
    pendingPanelConnect.current?.abort();
    pendingFileOpen.current?.abort();
    const existing = mcpAppTabs.find(tab => tab.sessionId === sessionId && tab.filePath === filePath
      && tab.server === (server ?? pluginOpenerFor(filePath)?.server));
    if (existing && !page && existing.server !== "documents") {
      setActiveFileTabId(existing.id);
      setRightPanelOpen(true);
      if (isMobile) setSidebarOpen(false);
      return;
    }
    beginPanelOpening({ label: getFileName(filePath) });
    if (isMobile) setSidebarOpen(false);
    const controller = new AbortController();
    pendingFileOpen.current = controller;
    const selectedId = selectedSessionRef.current?.id;
    void fetch(`/api/agent/${encodeURIComponent(sessionId)}/mcp-app/open-file`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: filePath, server, page }), signal: controller.signal,
    }).then(async (response) => {
      const data = await response.json();
      if (controller.signal.aborted || selectedSessionRef.current?.id !== selectedId) return;
      if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
      if (data.activated) refreshPluginVisuals();
      handleMcpAppOpen(sessionId, data, filePath);
      setOpeningPanel(null);
      if (isMobile) setSidebarOpen(false);
    }).catch((error) => {
      if (!controller.signal.aborted && selectedSessionRef.current?.id === selectedId) {
        setOpeningPanel(null);
        reportPanelError(controller, error, () => requestPluginOpen(sessionId, filePath, server, page));
      }
    });
  }, [beginPanelOpening, handleMcpAppOpen, isMobile, mcpAppTabs, reportPanelError]);
  const handleOutputFiles = useCallback((sid: string, paths: string[]) => {
    const view = panelView.current;
    const app = view.mcpAppTabs.find(t => t.sessionId === sid && t.id === view.activeFileTabId);
    if (!app || !view.rightPanelOpen || app.filePath || app.restore || app.resultRevision) return;
    const matches = paths.filter(path => pluginOpenerFor(path, app.server)?.tool === "open_document");
    if (matches.length !== 1) return;
    const path = matches[0];
    void fetch(`/api/agent/${encodeURIComponent(sid)}/mcp-app/open-file`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path, server: app.server }),
    }).then(async response => {
      if (!response.ok) return;
      const data = await response.json();
      setMcpAppTabs(tabs => tabs.map(t => t !== app ? t : { ...t, ...data, filePath: path,
        cwd: selectedSessionRef.current?.id === sid ? selectedSessionRef.current.cwd : app.cwd,
        inputRevision: 1, resultRevision: 1, unread: panelView.current.activeFileTabId !== t.id }));
    }).catch(() => { /* The original file link remains available. */ });
  }, []);
  const handleOpenInPlugin = useCallback((filePath: string, server: string, sourceSessionId?: string | null) => {
    const sessionId = sourceSessionId ?? selectedSessionRef.current?.id;
    if (!sessionId) { window.alert("请先选择一个会话再使用插件打开"); return; }
    selectComposerApp(server);
    requestPluginOpen(sessionId, filePath, server);
  }, [requestPluginOpen, selectComposerApp]);
  const handleOpenFile = useCallback((
    openedPath: string,
    fileName: string,
    options?: { sourceSessionId?: string | null; modeHint?: "diff"; target?: FileLinkTarget },
  ) => {
    // One form per file, so every list opens the same tab and a tree move or
    // delete finds it: a Windows path with `/`, as the tree and chat links write
    // it. The changed files carry the server's `C:\p\a.ts` (path.join).
    const filePath = normalizeFilePathSlashes(openedPath);
    const sourceSessionId = options?.sourceSessionId;
    const modeHint = options?.modeHint;
    pendingPanelConnect.current?.abort();
    pendingFileOpen.current?.abort();
    const sessionId = sourceSessionId ?? selectedSessionRef.current?.id;
    if (sessionId && !modeHint && pluginOpenerFor(filePath)?.openByDefault) {
      requestPluginOpen(sessionId, filePath, undefined, options?.target?.page);
      return;
    }
    const tabId = `file:${filePath}`;
    setFileTabs((prev) => openFileTab(prev, {
      fileName,
      filePath,
      modeHint,
      page: options?.target?.page,
      lines: options?.target?.lines,
      sourceSessionId,
      tabId,
    }));
    setActiveFileTabId(tabId);
    setRightPanelOpen(true);
    // On mobile the file panel is full-screen; close the drawer so it shows.
    if (isMobile) setSidebarOpen(false);
  }, [isMobile, requestPluginOpen]);


  // The explorer moved, renamed or deleted an entry: open tabs of it (or of
  // anything below a folder) follow it or close, parked workspaces included.
  const handleFileEntryMoved = useCallback((from: string, to: string) => {
    moveFileDrafts((filePath) => movedFilePath(filePath, from, to));
    setFileTabs((prev) => retargetFileTabs(prev, from, to));
    setKeptFileTabIds((ids) => ids.map((id) => retargetFileTabId(id, from, to)));
    setActiveFileTabId((id) => (id ? retargetFileTabId(id, from, to) : id));
    setPanelTabOrder((order) => order.map((id) => retargetFileTabId(id, from, to)));
    for (const [key, workspace] of fileWorkspaceStatesRef.current) {
      fileWorkspaceStatesRef.current.set(key, {
        ...workspace,
        tabs: retargetFileTabs(workspace.tabs, from, to),
        activeTabId: workspace.activeTabId ? retargetFileTabId(workspace.activeTabId, from, to) : null,
      });
    }
  }, []);

  const handleFileEntryDeleted = useCallback((deleted: string) => {
    dropFileDrafts((filePath) => movedFilePath(filePath, deleted, deleted) !== null);
    const remaining = dropDeletedFileTabs(fileTabs, deleted);
    if (remaining !== fileTabs) {
      const closing = fileTabs.filter((tab) => !remaining.includes(tab)).map((tab) => tab.id);
      const next = panelTabAfterClosing(panelStripIds, closing);
      setFileTabs(remaining);
      setActiveFileTabId((id) => (id && closing.includes(id) ? next : id));
      if (!next) setRightPanelOpen(false);
    }
    for (const [key, workspace] of fileWorkspaceStatesRef.current) {
      const tabs = dropDeletedFileTabs(workspace.tabs, deleted);
      if (tabs === workspace.tabs) continue;
      const removedActive = workspace.tabs.some(tab => tab.id === workspace.activeTabId) && !tabs.some(tab => tab.id === workspace.activeTabId);
      const activeTabId = removedActive ? tabs.at(-1)?.id ?? null : workspace.activeTabId;
      fileWorkspaceStatesRef.current.set(key, { ...workspace, tabs, activeTabId, open: workspace.open && activeTabId !== null });
    }
  }, [fileTabs, panelStripIds]);

  const handleOpenPlanDetail = useCallback((path: string) => {
    const filePath = normalizeFilePathSlashes(path);
    const tabId = `plan-detail:${filePath}`;
    pendingPanelConnect.current?.abort();
    pendingFileOpen.current?.abort();
    setFileTabs(tabs => openFileTab(tabs, {
      fileName: "计划", filePath, tabId, sourceSessionId: selectedSessionRef.current?.id,
    }));
    setActiveFileTabId(tabId);
    setRightPanelOpen(true);
    if (isMobile) setSidebarOpen(false);
  }, [isMobile]);

  const handleOpenLinkedFile = useCallback((filePath: string, target?: FileLinkTarget) => {
    handleOpenFile(filePath, getFileName(filePath), { sourceSessionId: selectedSession?.id ?? null, target });
  }, [handleOpenFile, selectedSession?.id]);

  // A new plan or answer document can open beside the conversation.
  // Summary visibility belongs exclusively to the toolbar toggle.
  // The first read of a session is its baseline: old history never pops open.
  const handleSessionOutput = useCallback((id: string, data: SessionOutputData) => {
    if (id !== selectedSessionRef.current?.id) return;
    const entry = outputSeenRef.current?.sessionId === id ? outputSeenRef.current : null;
    const previous = entry?.seen ?? null;
    const next = outputAutoOpen(previous, data);
    const running = runningSessionIds.has(id);
    const lastRunningAt = running ? Date.now() : (entry?.lastRunningAt ?? 0);
    outputSeenRef.current = { sessionId: id, seen: next.seen, lastRunningAt };
    // Only a conversation that is running (or just finished: its last messages
    // land a moment after the stop) pops the panel and document open; browsing
    // an idle session or switching branches must not.
    const active = running || Date.now() - lastRunningAt < 60_000;
    if (!previous || !active || isMobile) return;
    if (next.plan) handleOpenPlanDetail(next.plan);
    else if (next.file) handleOpenLinkedFile(next.file);
  }, [handleOpenLinkedFile, handleOpenPlanDetail, isMobile, runningSessionIds]);

  const handleOpenTerminal = useCallback((cwd: string) => {
    const existing = terminalTabs.find((tab) => tab.cwd === cwd);
    const tab = existing ?? newTerminalTab(cwd);
    if (!existing) setTerminalTabs((tabs) => [...tabs, tab]);
    setActiveFileTabId(tab.id);
    setRightPanelOpen(true);
    if (isMobile) setSidebarOpen(false);
  }, [terminalTabs, isMobile]);

  // A terminal's + button: another shell in the same folder, in a tab of its own.
  const handleNewTerminal = useCallback((cwd: string) => {
    const tab = newTerminalTab(cwd);
    // Numbered from the tabs as the update finds them, so two quick clicks get different numbers.
    setTerminalTabs((tabs) => [...tabs, { ...tab, n: nextTerminalNumber(tabs, cwd) }]);
    setActiveFileTabId(tab.id);
  }, []);

  // Subagent work opens in a right-panel tab instead of hijacking the main chat.
  const handleOpenSubagentTab = useCallback((sessionId: string, label: string, side?: boolean) => {
    setAgentTabs((prev) => prev.some((tab) => tab.sessionId === sessionId)
      ? prev
      : [...prev, { sessionId, label, ...(side ? { side: true } : {}) }]);
    setActiveFileTabId(`agent:${sessionId}`);
    setRightPanelOpen(true);
    if (isMobile) setSidebarOpen(false);
  }, [isMobile]);

  // The agent switcher's side-panel button: opens a subagent's tab, or closes
  // it when the open panel already has it (the panel closes with its last tab).
  // The switcher stays open beside the panel, except on phones, where the
  // panel covers the chat.
  const openSubagentTabIds = useMemo(
    () => new Set(rightPanelOpen ? agentTabs.map((tab) => tab.sessionId) : []),
    [agentTabs, rightPanelOpen],
  );
  const handleToggleSubagentTab = (sessionId: string, label: string, side?: boolean) => {
    if (openSubagentTabIds.has(sessionId)) {
      handleCloseFileTab(`agent:${sessionId}`);
      return;
    }
    if (isMobile) setActiveTopPanel(null);
    handleOpenSubagentTab(sessionId, label, side);
  };

  // A side chat's tab belongs to its parent's panel: opened here while the main
  // chat shows that family, else saved with the parent, where the restore effect
  // above finds it as the parent arrives. False when it waits there.
  const openSideChatTab = useCallback((session: SessionInfo, label: string) => {
    const parentId = session.relation?.kind === "side" ? session.relation.parentSessionId : null;
    if (!parentId || parentId === sideTabOwnerRef.current) {
      handleOpenSubagentTab(session.id, label, true);
      return true;
    }
    try {
      const key = sideTabsKey(parentId);
      window.sessionStorage.setItem(key, appendSideTab(window.sessionStorage.getItem(key), session.id, label));
    } catch { /* storage is optional */ }
    return false;
  }, [handleOpenSubagentTab]);

  // A search hit in a side chat never picks it as the main chat (ADR 0007): its
  // parent opens with the side chat's tab, as the Agents switcher's tab button
  // shows it.
  const handleSelectSideChat = useCallback((session: SessionInfo) => {
    setWorkspaceView(null);
    const target = sideChatHit(session, sessionCatalog, translate("agentSwitcher.sideChat"));
    const parent = target ? sessionCatalog.find((item) => item.id === target.parentSessionId) : undefined;
    // The search can read a list newer than this page's, which the running poll
    // brings up to date: until then a parent it lacks cannot be opened.
    if (!target || !parent) return;
    // The side chat is listed at once: a tab restore keeps only listed sessions.
    setSessionCatalog((prev) => (prev.some((item) => item.id === session.id) ? prev : [session, ...prev]));
    if (!openSideChatTab(session, target.label)) handleSelectSession(parent);
  }, [handleSelectSession, openSideChatTab, sessionCatalog, translate]);

  // `/side` landed (hooks/useAgentSession): open the forked chat's tab, seed
  // its composer when the command carried a prompt, and refresh the list so
  // the family's badge folds the new member in. A fork that landed after the
  // main chat moved on leaves its tab with its own session.
  const handleSideSession = useCallback((session: SessionInfo, prompt: string | null) => {
    if (prompt) setSideChatPrompts((prev) => ({ ...prev, [session.id]: prompt }));
    setSessionCatalog((prev) => [session, ...prev.filter((item) => item.id !== session.id)]);
    openSideChatTab(session, translate("agentSwitcher.sideChat"));
    setRefreshKey((key) => key + 1);
  }, [openSideChatTab, translate]);

  // The switcher's New side chat, on the main agent's row, whichever family member the main chat shows.
  const handleNewSideChat = useCallback(async (rootSessionId: string) => {
    const result = await createSideChat(rootSessionId, translate);
    if ("error" in result) return result.error;
    if (isMobile) setActiveTopPanel(null);
    handleSideSession(result.session, null);
    return null;
  }, [handleSideSession, isMobile, translate]);

  // A side chat's first prompt names it: read the name when a run in an open tab starts or ends.
  const runningSideTabs = agentTabs.filter((tab) => tab.side && runningSessionIds.has(tab.sessionId)).map((tab) => tab.sessionId).join();
  useEffect(() => {
    if (runningSideTabs) setRefreshKey((key) => key + 1);
  }, [runningSideTabs]);

  const handleTerminalClosed = (tab: TerminalTab) => {
    const replacement = tab.closing === "restart" ? newTerminalTab(tab.cwd, tab.n) : null;
    const next = panelTabAfterClosing(panelStripIds, [tab.id], replacement?.id);
    setTerminalTabs((tabs) => tabs.flatMap((item) => item.id !== tab.id ? [item] : replacement ? [replacement] : []));
    setActiveFileTabId((current) => current !== tab.id ? current : next);
    if (!next) setRightPanelOpen(false);
  };

  // A long-lived UI opening shows its tab at once, as pi's TUI shows the component (a phone
  // swaps the chat for the panel, as opening a file does). One the page saw before, replayed
  // when the chat comes back to its session, only returns as a tab. A closed one's tab goes,
  // and the panel closes with its last tab.
  const seenLongLivedTabsRef = useRef(new Set<string>());
  const longLivedTabIds = longLivedTabs.map((tab) => tab.id).join("\n");
  const previousLongLivedTabIdsRef = useRef<readonly string[]>([]);
  useEffect(() => {
    const ids = longLivedTabIds ? longLivedTabIds.split("\n") : [];
    const previous = previousLongLivedTabIdsRef.current;
    previousLongLivedTabIdsRef.current = ids;
    const opened = ids.filter((id) => !seenLongLivedTabsRef.current.has(id));
    for (const id of opened) seenLongLivedTabsRef.current.add(id);
    const newest = opened.at(-1);
    if (newest) {
      setActiveFileTabId(newest);
      setRightPanelOpen(true);
      if (isMobile) {
        setSidebarOpen(false);
        setActiveTopPanel(null);
        setMobileToolbarMoreOpen(false);
      }
      return;
    }
    const closed = previous.filter((id) => !ids.includes(id));
    if (closed.length === 0) return;
    // The strip no longer has the closed UIs' tabs.
    const next = panelTabAfterClosing(panelStripIds, closed);
    setActiveFileTabId((current) => current && closed.includes(current) ? next : current);
    if (!next && activeFileTabId && closed.includes(activeFileTabId)) setRightPanelOpen(false);
  }, [activeFileTabId, longLivedTabIds, isMobile, panelStripIds]);

  const handleCloseFileTab = useCallback((tabId: string) => {
    if (tabId === RIGHT_PANEL_NEW_TAB_ID) {
      if (panelTabs.length > 0) {
        setActiveFileTabId(panelTabs[panelTabs.length - 1].id);
      } else {
        hidePanel();
      }
      return;
    }
    // Only an explicitly opened launcher counts as a remaining tab. The
    // placeholder rendered for an empty strip must not keep the panel open.
    const finishClose = () => {
      const next = panelTabAfterClosing(panelStripIds, [tabId]);
      setActiveFileTabId((current) => current === tabId ? next : current);
      if (!next && activeFileTabId !== RIGHT_PANEL_NEW_TAB_ID) hidePanel();
    };
    if (tabId.startsWith("browser:")) {
      closeBrowser(tabId.slice("browser:".length));
      finishClose();
      return;
    }
    if (tabId === RIGHT_PANEL_FILES_TAB_ID) {
      recordClosedTab({
        id: RIGHT_PANEL_FILES_TAB_ID,
        label: "文件浏览器",
        kind: "files",
        filePath: activeCwd ?? "",
      });
      setRightFilesTabOpen(false);
      finishClose();
      return;
    }
    // A long-lived UI closes itself: its card is cancelled, or its TUI gets Esc, and its tab
    // goes once the UI is gone.
    if (tabId.startsWith(RIGHT_PANEL_MCP_APP_TAB_PREFIX)) {
      dismissedApps.current.add(tabId);
      activeDiagrams.current.delete(tabId);
      setMcpAppTabs((tabs) => tabs.filter((tab) => tab.id !== tabId));
      finishClose();
      return;
    }
    if (tabId.startsWith(RIGHT_PANEL_PLUGIN_TAB_PREFIX)) {
      const pluginId = tabId.slice(RIGHT_PANEL_PLUGIN_TAB_PREFIX.length);
      setPluginTabs((prev) => prev.filter((p) => p.id !== pluginId));
      finishClose();
      return;
    }
    if (tabId.startsWith(LONG_LIVED_UI_TAB_PREFIX)) {
      longLivedUiFeed?.close(tabId.slice(LONG_LIVED_UI_TAB_PREFIX.length));
      return;
    }
    const closingTerminal = terminalTabs.find((tab) => tab.id === tabId);
    if (closingTerminal) {
      recordClosedTab({
        id: `terminal:${closingTerminal.cwd}`,
        label: terminalTabLabel(closingTerminal, getFileName(closingTerminal.cwd) || closingTerminal.cwd),
        kind: "terminal",
        filePath: closingTerminal.cwd,
      });
      setTerminalTabs((tabs) => tabs.map((tab) => tab.id === tabId && !tab.closing ? { ...tab, closing: "close" } : tab));
      return;
    }
    // A file with unsaved edits asks first; closing its tab ends the edit.
    const fileTab = fileTabs.find((tab) => tab.id === tabId);
    if (fileTab?.filePath) {
      if (
        !tabId.startsWith("plan-detail:") && hasUnsavedFileDraft(fileTab.filePath)
        && !window.confirm(translate("files.discardEdit", { file: fileTab.label }))
      ) return;
      if (!tabId.startsWith("plan-detail:")) endFileDraft(fileTab.filePath);
      recordClosedTab({
        id: fileTab.id,
        label: fileTab.label,
        kind: "file",
        filePath: fileTab.filePath,
      });
    }
    if (tabId.startsWith("agent:")) {
      setAgentTabs((tabs) => tabs.filter((tab) => `agent:${tab.sessionId}` !== tabId));
    } else {
      setFileTabs((tabs) => tabs.filter((tab) => tab.id !== tabId));
    }
    finishClose();
  }, [activeFileTabId, hidePanel, terminalTabs, longLivedUiFeed, panelStripIds, fileTabs, translate, panelTabs, recordClosedTab, activeCwd]);

  // An extension's ctx.shutdown() ended the session's runtime, as pi quits: leave it the
  // way a deleted session is left (the refreshed list shows whether its file remains).
  const handleSessionEnded = useCallback((sessionId: string) => {
    handleSessionDeleted(sessionId);
    handleCloseFileTab(`agent:${sessionId}`);
  }, [handleSessionDeleted, handleCloseFileTab]);

  // The Agents switcher's Delete on a side chat or a settled subagent: its tab
  // goes with it, and the main chat showing it goes back to the parent, as the
  // Main agent row does (`handleSessionDeleted` would leave the family for a
  // fresh composer).
  const handleDeleteFamilyMember = useCallback(async (sessionId: string, root: SessionInfo): Promise<string | null> => {
    const result = await deleteFamilyMember(sessionId);
    if (result) return result.error;
    clearDraft(sessionId);
    handleCloseFileTab(`agent:${sessionId}`);
    if (selectedSessionRef.current?.id === sessionId) {
      handleSelectSession(root);
      setRefreshKey((key) => key + 1);
    } else {
      handleSessionDeleted(sessionId);
    }
    return null;
  }, [handleCloseFileTab, handleSelectSession, handleSessionDeleted]);

  // One session, one chat: opening a subagent or side chat in the main chat closes its tab.
  const selectedSessionId = selectedSession?.id;
  useEffect(() => {
    if (agentTabs.some((tab) => tab.sessionId === selectedSessionId)) handleCloseFileTab(`agent:${selectedSessionId}`);
  }, [agentTabs, handleCloseFileTab, selectedSessionId]);

  const handleViewFullHistory = useCallback(() => {
    if (!selectedSession) return;
    window.open(
      `/api/sessions/${encodeURIComponent(selectedSession.id)}/export?inline=1`,
      "_blank",
      "noopener,noreferrer",
    );
  }, [selectedSession]);

  // Show chat area if a session is selected, or if we have a cwd to start a new session in
  const effectiveNewSessionCwd = newSessionCwd ?? (selectedSession === null && activeCwd ? activeCwd : null);
  const newSessionDraftKey = selectedSession === null && effectiveNewSessionCwd
    ? `new:${newSessionDraftId}:${effectiveNewSessionCwd}`
    : null;
  useLayoutEffect(() => {
    activeNewSessionDraftKeyRef.current = newSessionDraftKey;
  }, [newSessionDraftKey]);

  // The bar above a fresh composer. Only a fresh composer moves, and only
  // somewhere else: the folder in use would remount it for nothing. The
  // control the move came from takes focus in the bar of the new composer.
  const handlePickNewSessionContext = useCallback((target: NewSessionTarget, from: NewSessionContextControl) => {
    if (selectedSession !== null || !effectiveNewSessionCwd || target.cwd === effectiveNewSessionCwd) return;
    newSessionBarFocusRef.current = from;
    // A worktree just created already left its move, with the branch.
    if (target.projectKey && target.projectRoot && newSessionMoveRef.current?.cwd !== target.cwd) {
      newSessionMoveRef.current = { cwd: target.cwd, project: { key: target.projectKey, root: target.projectRoot }, branch: null };
    }
    sidebarControlRef.current?.startNewSessionIn({ ...target, carryComposer: true });
  }, [effectiveNewSessionCwd, selectedSession]);
  // The folder picker answers later: its pick runs the newest closure, guard included.
  const pickNewSessionContextRef = useRef(handlePickNewSessionContext);
  pickNewSessionContextRef.current = handlePickNewSessionContext;
  const handleOpenFolderForNewSession = useCallback((opener: HTMLElement | null) => {
    sidebarControlRef.current?.openFolderForNewSession((target) => pickNewSessionContextRef.current(target, "project"), opener);
  }, []);
  const handleDefaultDirectoryForNewSession = useCallback(() => {
    sidebarControlRef.current?.openDefaultDirectoryForNewSession((target) => pickNewSessionContextRef.current(target, "project"));
  }, []);
  const handleRefreshNewSessionWorktrees = useCallback(() => {
    sidebarControlRef.current?.refreshWorktrees();
  }, []);
  const handleCreateNewSessionWorktree = useCallback(async (project: ProjectChoice, branch: string) => {
    const control = sidebarControlRef.current;
    if (!control) throw new Error("The session sidebar is not mounted");
    const result = await control.createWorktree(project, branch);
    // The bar moves there next, before any report lists it.
    if ("path" in result) newSessionMoveRef.current = { cwd: result.path, project, branch };
    return result;
  }, []);
  const handleNewSessionBarFocusDone = useCallback(() => {
    newSessionBarFocusRef.current = null;
  }, []);
  const newSessionContextBar = selectedSession === null ? (
    <NewSessionContextBar
      context={effectiveNewSessionCwd
        ? contextForCwd(sidebarNewSessionContext, effectiveNewSessionCwd, newSessionMoveRef.current)
        : {
            cwd: "",
            project: { key: "", root: "" },
            worktrees: null,
            currentWorktreePath: null,
            projects: sidebarNewSessionContext?.projects ?? [],
          }}
      mobile={isMobile}
      initialFocus={newSessionBarFocusRef.current}
      onInitialFocusDone={handleNewSessionBarFocusDone}
      onPick={handlePickNewSessionContext}
      onUseDefaultDirectory={handleDefaultDirectoryForNewSession}
      onOpenFolder={handleOpenFolderForNewSession}
      onRefreshWorktrees={handleRefreshNewSessionWorktrees}
      onCreateWorktree={handleCreateNewSessionWorktree}
      onPickPlugin={(plugin) => {
        chatInputRef.current?.addPluginToken(plugin);
        if (plugin.mcpServers?.length === 1 && ensurePanelSession.current) {
          void connectPanel(plugin.mcpServers[0], ensurePanelSession.current, plugin);
        } else launchComposerPlugin(plugin.id);
      }}
      onBrowsePluginMarket={() => {
        setRightPanelExpanded(false);
        setWorkspaceView("plugins");
      }}
    />
  ) : null;
  const showChat = selectedSession !== null || effectiveNewSessionCwd !== null;
  const showHomePlaceholder = selectedSession === null && !initialSessionId && !initialCwdError;
  const showHomeHelp = (newSessionDraftKey !== null || showHomePlaceholder) && !hideRightPanelForView && !settingsSection && !effectiveRightPanelOpen;
  const openQuickSession = useCallback((session: SessionInfo) => {
    handleSelectSession(session);
    setRefreshKey(key => key + 1);
    setQuickSessionVisible(current => current === null ? null : false);
  }, [handleSelectSession]);

  useEffect(() => {
    if (!document.documentElement.hasAttribute("data-pistudio")) return;
    const channel = new BroadcastChannel("pistudio.quick.open");
    channel.onmessage = ({ data }) => {
      if (typeof data?.id === "string" && typeof data.cwd === "string") openQuickSession(data);
    };
    return () => channel.close();
  }, [openQuickSession]);

  const projectTrustCwd = selectedSession?.cwd ?? effectiveNewSessionCwd;
  useEffect(() => {
    if (!document.documentElement.hasAttribute("data-pistudio")) return;
    if (projectTrustCwd) localStorage.setItem(QUICK_CWD, projectTrustCwd);
    else localStorage.removeItem(QUICK_CWD);
  }, [projectTrustCwd]);
  // The Debug button shows with a chat only: without one, its panel would have nothing to close it.
  useEffect(() => {
    if (!showChat) setActiveTopPanel((panel) => panel === "debug" ? null : panel);
  }, [showChat]);

  useEffect(() => {
    setProjectTrust(null);
    setProjectTrustDialogOpen(false);
    setProjectTrustError(null);
    if (!projectTrustCwd) return;

    const controller = new AbortController();
    // The answer also lists the project's MCP servers (`mcpFile`, `mcpServers`), unused here: the
    // trust dialog fetches the listing again when it opens, since the file can change in between.
    fetch(`/api/project-trust?cwd=${encodeURIComponent(projectTrustCwd)}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await readJsonOrThrow<ProjectTrustStatus>(response);
        setProjectTrust(data);
      })
      .catch((error) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        console.error("Failed to load project trust:", error);
      });
    return () => controller.abort();
  }, [projectTrustCwd]);

  const handleTrustProject = useCallback(async () => {
    if (!projectTrustCwd || projectTrustBusy) return;
    setProjectTrustBusy(true);
    setProjectTrustError(null);
    try {
      const response = await fetch("/api/project-trust", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cwd: projectTrustCwd }),
      });
      const data = await response.json() as ProjectTrustStatus & Partial<McpErrorResponse>;
      if (!response.ok || data.error) {
        // The dialog translates the reason; the English error is only its diagnostic.
        setProjectTrustError({ error: data.error ?? `HTTP ${response.status}`, ...(data.reason ? { reason: data.reason } : {}) });
        return;
      }
      setProjectTrust(data);
      setProjectTrustDialogOpen(false);
      refreshPluginVisuals();
      setModelsRefreshKey((key) => key + 1);
      setSessionKey((key) => key + 1);
    } catch (error) {
      setProjectTrustError({ error: errorMessage(error) });
    } finally {
      setProjectTrustBusy(false);
    }
  }, [projectTrustBusy, projectTrustCwd]);

  // The restricted-mode banner and Settings › MCP's trust notice open the same dialog.
  const openProjectTrustDialog = useCallback(() => {
    setProjectTrustError(null);
    setProjectTrustDialogOpen(true);
  }, []);

  // Settings › MCP added a project server: `.pi/mcp.json` alone makes a folder require trust, and a
  // fresh folder was trusted in the same step. Every mounted section reloads in place on the new
  // status (projectTrustReloadKey); nothing was rebuilt, so the chat needs no new session key.
  const handleProjectTrustChanged = useCallback((cwd: string, status: ProjectTrustStatus) => {
    if (cwd === projectTrustCwd) {
      setProjectTrust(status);
      refreshPluginVisuals();
    }
  }, [projectTrustCwd]);

  const activeFileTab = fileTabs.find((tab) => tab.id === activeFileTabId) ?? null;
  // Subagent work tabs: like files, only the active one is mounted.
  const activeAgentTab = agentTabs.find((tab) => `agent:${tab.sessionId}` === activeFileTabId) ?? null;
  const activeLongLivedTab = longLivedTabs.find((tab) => tab.id === activeFileTabId) ?? null;
  const activePluginTab = activeFileTabId?.startsWith(RIGHT_PANEL_PLUGIN_TAB_PREFIX)
    ? pluginTabs.find((p) => `${RIGHT_PANEL_PLUGIN_TAB_PREFIX}${p.id}` === activeFileTabId) ?? null
    : null;
  const handleOpenSidePanePlugin = useCallback((plugin: SidePaneOpenedPlugin) => {
    if (chatInputRef.current) chatInputRef.current.addPluginToken(plugin, true);
    else pendingPanelPlugin.current = { key: sessionKeyRef.current, plugin };
    if (plugin.mcpServers.length === 1) {
      if (chatInputRef.current && ensurePanelSession.current) void connectPanel(plugin.mcpServers[0], ensurePanelSession.current, plugin);
      return;
    }
    const tabId = `${RIGHT_PANEL_PLUGIN_TAB_PREFIX}${plugin.id}`;
    setPluginTabs((prev) => {
      const exists = prev.some((p) => p.id === plugin.id);
      return exists ? prev.map((p) => (p.id === plugin.id ? plugin : p)) : [...prev, plugin];
    });
    setActiveFileTabId(tabId);
    setRightPanelOpen(true);
    setOpeningPanel(null);
  }, [connectPanel]);
  openSidePanePluginRef.current = handleOpenSidePanePlugin;
  const selectPanelTab = (id: string) => {
    pendingPanelConnect.current?.abort();
    pendingFileOpen.current?.abort();
    setActiveFileTabId(id);
    const app = mcpAppTabs.find(tab => tab.id === id);
    if (app && app.sessionId === selectedSessionRef.current?.id) selectComposerApp(app.server);
    const plugin = pluginTabs.find(item => `${RIGHT_PANEL_PLUGIN_TAB_PREFIX}${item.id}` === id);
    if (plugin) chatInputRef.current?.addPluginToken(plugin, true);
  };
  const handleOpenPluginByServer = useCallback((serverName: string, filePath?: string) => {
    const needle = serverName.trim().toLowerCase();
    if (!needle) {
      if (filePath) handleOpenLinkedFile(filePath);
      return;
    }
    if (filePath && pluginOpenerFor(filePath, needle)) {
      handleOpenInPlugin(filePath, needle);
      return;
    }
    const existing = pluginTabs.find((p) =>
      p.id.toLowerCase() === needle
      || p.name.toLowerCase() === needle
      || p.mcpServers.some((s) => s.toLowerCase() === needle || s.toLowerCase().endsWith(`:${needle}`)),
    );
    if (existing) {
      handleOpenSidePanePlugin(existing);
      return;
    }
    const pluginUrl = projectTrustCwd
      ? `/api/claude-plugins?chat=1&cwd=${encodeURIComponent(projectTrustCwd)}`
      : "/api/claude-plugins?chat=1";
    void fetch(pluginUrl, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: {
        installed?: Array<{
          id: string;
          name: string;
          displayName: string;
          description: string;
          icon?: string;
          version?: string;
          author?: string;
          homepage?: string;
          enabled?: boolean;
          resources?: { skills?: string[]; commands?: string[]; mcpServers?: string[]; hasUi?: boolean };
        }>;
        marketplace?: Array<{
          id: string;
          displayName?: string;
          description?: string;
          icon?: string;
          componentTypes?: string[];
        }>;
      } | null) => {
        const installed = (data?.installed ?? []).filter((p) => p.enabled !== false);
        const marketById = new Map((data?.marketplace ?? []).map((m) => [m.id, m]));
        const matched = installed.find((p) =>
          p.id.toLowerCase() === needle
          || p.name.toLowerCase() === needle
          || (p.resources?.mcpServers ?? []).some((s) => s.toLowerCase() === needle || s.toLowerCase().endsWith(`:${needle}`)),
        );
        if (matched) {
          const market = marketById.get(matched.id);
          const hasUi = Boolean(matched.resources?.hasUi || market?.componentTypes?.includes("ui"));
          if (hasUi) {
            handleOpenSidePanePlugin({
              id: matched.id,
              name: matched.name,
              displayName: market?.displayName || matched.displayName || matched.name,
              description: market?.description || matched.description || "",
              icon: market?.icon || matched.icon,
              version: matched.version,
              author: matched.author,
              homepage: matched.homepage,
              hasUi: true,
              skills: matched.resources?.skills ?? [],
              commands: matched.resources?.commands ?? [],
              mcpServers: matched.resources?.mcpServers ?? [],
            });
            return;
          }
        }
        if (filePath) handleOpenLinkedFile(filePath);
      })
      .catch(() => {
        if (filePath) handleOpenLinkedFile(filePath);
      });
  }, [pluginTabs, handleOpenSidePanePlugin, handleOpenLinkedFile, handleOpenInPlugin, projectTrustCwd]);
  const openClaudePluginById = useCallback(async (pluginId: string) => {
    try {
      const url = projectTrustCwd
        ? `/api/claude-plugins?chat=1&cwd=${encodeURIComponent(projectTrustCwd)}`
        : "/api/claude-plugins?chat=1";
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json() as {
        installed?: Array<{
          id: string;
          name: string;
          displayName?: string;
          description?: string;
          icon?: string;
          version?: string;
          author?: string;
          homepage?: string;
          enabled?: boolean;
          resources?: { hasUi?: boolean; skills?: string[]; commands?: string[]; mcpServers?: string[] };
        }>;
      } | null;
      const plugin = (data?.installed ?? []).find((item) => item.id === pluginId && item.enabled !== false);
      if (!plugin) return;
      setSettingsSection(null);
      if (plugin.resources?.hasUi) {
        handleOpenSidePanePlugin({
          id: plugin.id,
          name: plugin.name,
          displayName: plugin.displayName || plugin.name,
          description: plugin.description || "",
          icon: plugin.icon,
          version: plugin.version,
          author: plugin.author,
          homepage: plugin.homepage,
          hasUi: true,
          skills: plugin.resources.skills ?? [],
          commands: plugin.resources.commands ?? [],
          mcpServers: plugin.resources.mcpServers ?? [],
        });
        return;
      }
      const commands = plugin.resources?.commands ?? [];
      const skills = plugin.resources?.skills ?? [];
      if (plugin.id === "computer-use" || plugin.id === "browser-use") {
        // Creating the default directory is asynchronous. Deliver the selection
        // only when the composer for that new draft has mounted.
        pendingNewSessionPlugin.current = {
          plugin: { ...plugin, displayName: plugin.displayName || plugin.name,
            description: plugin.description || "", hasUi: false, skills, commands, mcpServers: [] },
          draftId: null,
        };
        if (!sidebarControlRef.current?.startNewSession()) pendingNewSessionPlugin.current = null;
        return;
      }
      const prompt = commands.length > 0
        ? `/${commands[0]} `
        : skills.length > 0
          ? `/skill:${skills[0]} `
          : `请使用插件「${plugin.displayName || plugin.name}」协助我完成任务，先介绍可用能力并询问我的需求。`;
      setWorkspaceView(null);
      sidebarControlRef.current?.startNewSession();
      window.setTimeout(() => {
        chatInputRef.current?.setText(prompt);
        chatInputRef.current?.focus();
      }, 120);
    } catch {
      // The plugin list could not be read; the button stays without effect.
    }
  }, [projectTrustCwd, handleOpenSidePanePlugin]);
  const activeCwdName = activeCwd ? getFileName(activeCwd) || activeCwd : null;
  const selectedTitle = selectedSession ? sessionDisplayTitle(selectedSession, translate) : null;
  const pageTitleSuffix = settingsSection
    ? "设置"
    : materialsOpen ? "资料空间"
    : pluginMarketViewOpen
      ? "插件市场"
      : automationsViewOpen
        ? "定时任务"
        : selectedTitle;
  const windowTitle = pageTitleSuffix ? `PiStudio - ${pageTitleSuffix}` : "PiStudio";

  useEffect(() => {
    const syncWindowTitle = () => {
      if (document.title !== windowTitle) document.title = windowTitle;
    };

    syncWindowTitle();
    const observer = new MutationObserver(syncWindowTitle);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [windowTitle]);

  const canPeek = !isMobile && !sidebarOpen && !rightPanelFullWidth && mobileSidebarReady && !settingsSection && !projectTrustDialogOpen;
  const peek = useSidebarPeek(canPeek);
  const sidebarContent = (
    <>
      <SessionSidebar
        selectedSessionId={selectedSession?.id ?? null}
        onSelectSession={handleSelectSession}
        onSelectSideChat={handleSelectSideChat}
        onNewSession={handleNewSession}
        controlRef={sidebarControlRef}
        onNewSessionContextChange={handleSidebarNewSessionContext}
        initialSessionId={initialSessionId}
        initialSessionLinked={initialLinkedSessionId !== null}
        skipInitialProjectSelection={initialNavigation.requestedCwd !== null || startAtHome}
        onInitialRestoreDone={handleInitialRestoreDone}
        refreshKey={refreshKey}
        onSessionDeleted={handleSessionDeleted}
        selectedCwd={selectedSession?.cwd ?? newSessionCwd ?? null}
        onCwdChange={handleCwdChange}
        onOpenFile={handleOpenFile}
        onFileEntryMoved={handleFileEntryMoved}
        onFileEntryDeleted={handleFileEntryDeleted}
        onOpenTerminal={handleOpenTerminal}
        explorerRefreshKey={explorerRefreshKey}
        onExplorerRefresh={handleExplorerRefresh}
        onAtMention={handleAtMention}
        onAtMentions={handleAtMentions}
        onInsertSessionReference={handleInsertSessionReference}
        onBackgroundTaskDone={handleBackgroundTaskDone}
        hiddenFinishedSessionIds={hiddenFinishedSessionIds}
        onRunningSessionIdsChange={handleRunningSessionIdsChange}
        onSessionsChange={handleSessionsChange}
        materialsActive={materialsOpen}
        onOpenMaterials={() => {
          setWorkspaceView("materials");
          if (isMobile) setSidebarOpen(false);
        }}
        onOpenPlugins={() => {
          setWorkspaceView("plugins");
          if (isMobile) setSidebarOpen(false);
        }}
        pluginsActive={pluginMarketViewOpen}
        onOpenAutomations={() => {
          setWorkspaceView("automations");
          if (isMobile) setSidebarOpen(false);
        }}
        automationsActive={automationsViewOpen}
        onOpenProjectFiles={(cwd) => {
          setPendingProjectFiles(cwd);
        }}
        floating={peek.visible}
        onToggleSidebar={handleSidebarToggle}
      />
      <QuickSettings
        onOpen={() => {
          setSettingsOpenAtHome(true);
          setSettingsSection(getLastSettingsSection(projectTrustCwd));
        }}
        onOpenUserInfo={() => {
          setSettingsOpenAtHome(true);
          setSettingsSection("userInfo");
        }}
        unitUser={unitAccountStatus?.authenticated ? unitAccountStatus.user : undefined}
        onUnitLogin={() => setUnitLoginOpen(true)}
        onUnitLogout={() => void logoutUnitAccount()}
      />
    </>
  );

  const renderProjectTrustWarning = (mobileBanner: boolean) => {
    if (!showChat || !projectTrust?.requiresTrust || projectTrust.trusted) return null;
    return (
      <button
        type="button"
        onClick={openProjectTrustDialog}
        title={translate("trust.resourcesNotLoaded")}
        aria-label={translate("trust.resourcesNotLoaded")}
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: mobileBanner ? "flex-start" : "center",
          gap: 6,
          width: mobileBanner ? "100%" : undefined,
          minHeight: mobileBanner ? 32 : undefined,
          height: mobileBanner ? undefined : "100%",
          padding: mobileBanner ? "6px 12px" : "0 12px",
          background: mobileBanner ? "color-mix(in srgb, #d97706 8%, var(--bg-panel))" : "none",
          border: "none",
          borderRight: mobileBanner ? "none" : "1px solid var(--border)",
          borderBottom: mobileBanner ? "1px solid var(--border)" : "none",
          color: "var(--warning)",
          cursor: "pointer",
          flexShrink: 0,
          fontSize: 11,
          lineHeight: 1.35,
          textAlign: "left",
        }}
        data-mobile-trust-banner={mobileBanner ? "true" : undefined}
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
          aria-hidden="true"
          style={{ flexShrink: 0 }}
        >
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
          <path d="M12 8v4" />
          <path d="M12 16h.01" />
        </svg>
        <span>{translate("trust.resourcesNotLoaded")}</span>
      </button>
    );
  };

  // While subagents run: their count, ringed by a spinner; otherwise all of them.
  const renderAgentsBadge = (badge: { count: number; running: boolean }, mobile: boolean) => (
    <span
      aria-hidden="true"
      style={{
        position: "relative",
        minWidth: 15, height: 15, padding: "0 4px", display: "grid", placeItems: "center",
        borderRadius: 7,
        background: badge.running ? "color-mix(in srgb, var(--accent) 22%, var(--bg-panel))" : "var(--bg-selected)",
        color: "var(--accent)",
        fontSize: 10, lineHeight: 1, fontVariantNumeric: "tabular-nums",
        fontWeight: badge.running ? 600 : undefined,
        ...(mobile ? { position: "absolute", top: 3, right: 3, minWidth: 13, height: 13, padding: "0 3px", fontSize: 9 } : {}),
      }}
    >
      {badge.running && (
        <svg
          className="animate-spin motion-reduce:animate-none"
          viewBox="0 0 24 24" fill="none" aria-hidden="true"
          style={{ position: "absolute", top: -3, left: -3, width: "calc(100% + 6px)", height: "calc(100% + 6px)", pointerEvents: "none" }}
        >
          <circle cx="12" cy="12" r="11" stroke="currentColor" strokeWidth="2" opacity="0.2" />
          <path d="M23 12a11 11 0 0 0-11-11" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      )}
      {badge.count}
    </span>
  );

  // The Agents switcher's button. A narrow phone shows it left of the More button instead of
  // folding it into that menu: the bar has the room, and the badge stays in sight.
  const renderAgentsButton = (mobile: boolean) => (
    <button
      ref={agentsButtonRef}
      type="button"
      // On a narrow phone it sits outside the More menu, so it leaves that menu as it is.
      onClick={() => toggleTopPanel("agents", mobile && !isNarrowMobile)}
      disabled={!activeSessionFamily}
      title={agentsButtonLabel}
      aria-label={agentsButtonLabel}
      aria-pressed={activeTopPanel === "agents"}
      style={{
        position: "relative",
        display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
        width: mobile ? TOP_BAR_ICON_BUTTON_SIZE : undefined,
        height: "100%", padding: mobile ? 0 : "0 12px",
        background: activeTopPanel === "agents" ? "var(--bg-selected)" : "none",
        border: "none",
        borderTop: activeTopPanel === "agents" ? "2px solid var(--accent)" : "2px solid transparent",
        borderRight: "1px solid var(--border)",
        color: activeTopPanel === "agents" ? "var(--text)" : activeSessionFamily ? "var(--text-muted)" : "var(--text-dim)",
        cursor: activeSessionFamily ? "pointer" : "not-allowed", opacity: activeSessionFamily ? 1 : 0.45,
        flexShrink: 0, fontSize: 11, whiteSpace: "nowrap",
      }}
      data-mobile-toolbar-action={mobile ? "agents" : undefined}
    >
      <svg width={mobile ? 16 : 13} height={mobile ? 16 : 13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="5" y="7" width="14" height="11" rx="2" /><path d="M9 11h.01M15 11h.01M9 15h6M12 7V4M10 4h4" />
      </svg>
      {!mobile && <span>{translate("agentSwitcher.title")}</span>}
      {agentsBadge && agentsBadge.count > 0 && renderAgentsBadge(agentsBadge, mobile)}
    </button>
  );

  const renderChatToolbarActions = (mobile: boolean) => {
    if (!mobile && !showChat) return null;
    return (
      <div style={{ display: "flex", alignItems: "stretch", height: "100%" }}>
        <button
          type="button"
          onClick={() => {
            handleViewFullHistory();
            if (mobile && isNarrowMobile) setMobileToolbarMoreOpen(true);
          }}
          disabled={!selectedSession}
          title={selectedSession ? translate("history.full") : translate("history.unsaved")}
          aria-label={translate("history.full")}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            width: mobile ? TOP_BAR_ICON_BUTTON_SIZE : undefined,
            height: "100%",
            padding: mobile ? 0 : "0 12px",
            background: "none",
            border: "none",
            borderTop: "2px solid transparent",
            borderRight: "1px solid var(--border)",
            color: selectedSession ? "var(--text-muted)" : "var(--text-dim)",
            cursor: selectedSession ? "pointer" : "not-allowed",
            opacity: selectedSession ? 1 : 0.45,
            flexShrink: 0,
            fontSize: 11,
            whiteSpace: "nowrap",
          }}
          onMouseEnter={(event) => {
            if (!selectedSession) return;
            event.currentTarget.style.color = "var(--text)";
            event.currentTarget.style.background = "var(--bg-hover)";
          }}
          onMouseLeave={(event) => {
            event.currentTarget.style.color = selectedSession ? "var(--text-muted)" : "var(--text-dim)";
            event.currentTarget.style.background = "none";
          }}
          data-mobile-toolbar-action={mobile ? "history" : undefined}
        >
          <svg
            width={mobile ? 16 : 12}
            height={mobile ? 16 : 12}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{
              color: selectedSession ? "var(--text-muted)" : "var(--text-dim)",
              flexShrink: 0,
            }}
            aria-hidden="true"
          >
            <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
            <path d="M3 3v5h5" />
            <path d="M12 7v5l3 2" />
          </svg>
          {!mobile && <span>{translate("history.label")}</span>}
        </button>
        {(() => {
          // 上下文压缩后当前消息可能不再包含 user 消息，需同时参考会话文件的消息总数。
          const hasMessages = Boolean(
            selectedSession
            && ((sessionStats?.userMessages ?? 0) > 0 || selectedSession.messageCount > 0),
          );
          const disabled = !selectedSession || selectedSession.transient || !hasMessages || autoNameStatus.kind === "naming";
          const isSuccess = autoNameStatus.kind === "success";
          const isError = autoNameStatus.kind === "error";
          const label = autoNameStatus.kind === "naming"
            ? translate("title.generating")
            : isSuccess
              ? translate("title.updated")
              : isError
                ? translate("title.failed")
                : translate("title.generate");
          const title = !selectedSession || selectedSession.transient
            ? translate("title.unsaved")
            : !hasMessages
              ? translate("title.noMessages")
              : isError
                ? autoNameStatus.message
                : translate("title.generateSession");

          return (
            <button
              type="button"
              onClick={() => {
                void handleAutoName();
                if (mobile && isNarrowMobile) setMobileToolbarMoreOpen(true);
              }}
              disabled={disabled}
              title={title}
              aria-label={label}
              style={{
                display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
                width: mobile ? TOP_BAR_ICON_BUTTON_SIZE : undefined,
                height: "100%", padding: mobile ? 0 : "0 12px",
                background: "none", border: "none",
                borderTop: "2px solid transparent",
                borderRight: "1px solid var(--border)",
                color: isError ? "var(--danger)" : isSuccess ? "var(--accent)" : disabled ? "var(--text-dim)" : "var(--text-muted)",
                cursor: disabled ? "not-allowed" : "pointer",
                opacity: disabled && autoNameStatus.kind !== "naming" ? 0.45 : 1,
                flexShrink: 0, fontSize: 11, whiteSpace: "nowrap",
              }}
              onMouseEnter={(event) => {
                if (disabled) return;
                event.currentTarget.style.color = isError ? "var(--danger)" : "var(--text)";
                event.currentTarget.style.background = "var(--bg-hover)";
              }}
              onMouseLeave={(event) => {
                event.currentTarget.style.color = isError ? "var(--danger)" : isSuccess ? "var(--accent)" : disabled ? "var(--text-dim)" : "var(--text-muted)";
                event.currentTarget.style.background = "none";
              }}
              data-mobile-toolbar-action={mobile ? "name" : undefined}
            >
              {autoNameStatus.kind === "naming" ? (
                <svg className="animate-spin" width={mobile ? 16 : 13} height={mobile ? 16 : 13} viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" opacity="0.25" />
                  <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
              ) : isSuccess ? (
                <svg width={mobile ? 16 : 13} height={mobile ? 16 : 13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              ) : (
                <svg width={mobile ? 16 : 13} height={mobile ? 16 : 13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m15 4 5 5L7 22l-5-5Z" />
                  <path d="m14 5 5 5" />
                  <path d="M6 4V2M5 3H3M19 19v3M17.5 20.5h3" />
                </svg>
              )}
              {!mobile && <span>{label}</span>}
            </button>
          );
        })()}
        {!(mobile && isNarrowMobile) && renderAgentsButton(mobile)}
        {sessionHasBranches && (mobile ? (
          <button
            type="button"
            onClick={() => toggleTopPanel("branches", true)}
            title={translate("i18n.branches")}
            aria-label={translate("i18n.branches")}
            aria-pressed={activeTopPanel === "branches"}
            style={{
              display: "flex", alignItems: "center", justifyContent: "center",
              width: TOP_BAR_ICON_BUTTON_SIZE, height: "100%", padding: 0,
              background: activeTopPanel === "branches" ? "var(--bg-selected)" : "none",
              border: "none",
              borderTop: activeTopPanel === "branches" ? "2px solid var(--accent)" : "2px solid transparent",
              borderRight: "1px solid var(--border)",
              color: activeTopPanel === "branches" ? "var(--text)" : "var(--text-muted)",
              cursor: "pointer", flexShrink: 0,
            }}
            data-mobile-toolbar-action="branches"
          >
            <svg width={mobile ? 16 : 12} height={mobile ? 16 : 12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: branchTree.length > 0 ? "var(--accent)" : "var(--text-dim)" }} aria-hidden="true">
              <line x1="6" y1="3" x2="6" y2="15" />
              <circle cx="18" cy="6" r="3" />
              <circle cx="6" cy="18" r="3" />
              <path d="M18 9a9 9 0 0 1-9 9" />
            </svg>
          </button>
        ) : (
          <BranchNavigator
            tree={branchTree}
            activeLeafId={branchActiveLeafId}
            onLeafChange={handleBranchLeafChange}
            locked={branchSwitchLocked}
            inline
            containerRef={topBarRef}
            open={activeTopPanel === "branches"}
            onToggle={() => toggleTopPanel("branches")}
            hasSession
          />
        ))}
        {/* System prompt configuration lives in Pi's SYSTEM.md and APPEND_SYSTEM.md.
        <button
          ref={systemBtnRef}
          type="button"
          onClick={() => handleSystemInfoToggle("system", mobile)}
          disabled={mobile && !showChat}
          title={translate("system.prompt")}
          aria-label={translate("system.prompt")}
          aria-pressed={activeTopPanel === "system"}
          style={{
            display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
            width: mobile ? TOP_BAR_ICON_BUTTON_SIZE : undefined,
            height: "100%", padding: mobile ? 0 : "0 12px",
            background: activeTopPanel === "system" ? "var(--bg-selected)" : "none",
            border: "none",
            borderTop: activeTopPanel === "system" ? "2px solid var(--accent)" : "2px solid transparent",
            borderRight: "1px solid var(--border)",
            cursor: mobile && !showChat ? "not-allowed" : "pointer",
            color: activeTopPanel === "system" ? "var(--text)" : "var(--text-muted)",
            opacity: mobile && !showChat ? 0.45 : 1,
            fontSize: 11, whiteSpace: "nowrap",
          }}
          onMouseEnter={(event) => {
            if (mobile && !showChat) return;
            event.currentTarget.style.color = "var(--text)";
          }}
          onMouseLeave={(event) => {
            event.currentTarget.style.color = activeTopPanel === "system" ? "var(--text)" : "var(--text-muted)";
          }}
          data-mobile-toolbar-action={mobile ? "system" : undefined}
        >
          <svg width={mobile ? 16 : 12} height={mobile ? 16 : 12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: systemPrompt ? "var(--accent)" : "var(--text-dim)", flexShrink: 0 }} aria-hidden="true">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <line x1="8" y1="13" x2="16" y2="13" />
            <line x1="8" y1="17" x2="13" y2="17" />
          </svg>
          {!mobile && <span>{translate("system.label")}</span>}
        </button>
        */}
        <button
          type="button"
          onClick={() => handleSystemInfoToggle("tools", mobile)}
          disabled={mobile && !showChat}
          title={translate("tools.title")}
          aria-label={translate("tools.title")}
          aria-pressed={activeTopPanel === "tools"}
          style={{
            display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
            width: mobile ? TOP_BAR_ICON_BUTTON_SIZE : undefined,
            height: "100%", padding: mobile ? 0 : "0 12px",
            background: activeTopPanel === "tools" ? "var(--bg-selected)" : "none",
            border: "none",
            borderTop: activeTopPanel === "tools" ? "2px solid var(--accent)" : "2px solid transparent",
            borderRight: "1px solid var(--border)",
            cursor: mobile && !showChat ? "not-allowed" : "pointer",
            color: activeTopPanel === "tools" ? "var(--text)" : "var(--text-muted)",
            opacity: mobile && !showChat ? 0.45 : 1,
            fontSize: 11, whiteSpace: "nowrap",
          }}
          onMouseEnter={(event) => {
            if (mobile && !showChat) return;
            event.currentTarget.style.color = "var(--text)";
          }}
          onMouseLeave={(event) => {
            event.currentTarget.style.color = activeTopPanel === "tools" ? "var(--text)" : "var(--text-muted)";
          }}
          data-mobile-toolbar-action={mobile ? "tools" : undefined}
        >
          <svg width={mobile ? 16 : 12} height={mobile ? 16 : 12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: systemTools?.some((tool) => tool.active) ? "var(--accent)" : "var(--text-dim)", flexShrink: 0 }} aria-hidden="true">
            <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z" />
          </svg>
          {!mobile && <span>{translate("tools.label")}</span>}
        </button>
      </div>
    );
  };

  const renderSessionStatsButton = (mobile: boolean) => {
    if (!mobile && (!showChat || (!sessionStats && !contextUsage))) return null;

    const tokens = sessionStats?.tokens;
    const cost = sessionStats?.cost ?? 0;
    const costText = formatCostShort(cost);

    let contextColor = "var(--text-muted)";
    let desktopContextText: string | null = null;
    let mobileContextText: string | null = null;
    if (contextUsage?.contextWindow) {
      const percent = contextUsage.percent;
      if (percent !== null && percent > 90) contextColor = "var(--danger)";
      else if (percent !== null && percent > 70) contextColor = "var(--warning)";
      desktopContextText = percent !== null
        ? `${percent.toFixed(0)}% / ${formatCompactCount(contextUsage.contextWindow)}`
        : `? / ${formatCompactCount(contextUsage.contextWindow)}`;
      mobileContextText = percent !== null ? `${percent.toFixed(0)}%` : null;
    }

    const tooltipParts: string[] = [];
    if (tokens) {
      tooltipParts.push(`${translate("session.input")}: ${tokens.input.toLocaleString(locale)}`);
      tooltipParts.push(`${translate("session.output")}: ${tokens.output.toLocaleString(locale)}`);
      tooltipParts.push(`${translate("session.cacheRead")}: ${tokens.cacheRead.toLocaleString(locale)}`);
      tooltipParts.push(`${translate("session.cacheWrite")}: ${tokens.cacheWrite.toLocaleString(locale)}`);
      if (cost > 0) tooltipParts.push(`${translate("session.cost")}: $${cost.toFixed(4)}`);
    }
    if (contextUsage?.contextWindow) {
      const percent = contextUsage.percent;
      tooltipParts.push(`${translate("session.context")}: ${percent !== null ? `${percent.toFixed(1)}%` : "?"} / ${contextUsage.contextWindow.toLocaleString(locale)}`);
    }
    const tooltip = tooltipParts.join("  |  ");
    const covered = mobile && isNarrowMobile && mobileToolbarMoreOpen;
    const hasMobileValues = Boolean(
      (tokens && (tokens.input > 0 || tokens.output > 0))
      || costText
      || mobileContextText,
    );

    return (
      <button
        type="button"
        onClick={() => toggleTopPanel("session")}
        disabled={!showChat || covered}
        tabIndex={covered ? -1 : undefined}
        title={tooltip || translate("session.title")}
        aria-label={translate("session.title")}
        aria-pressed={activeTopPanel === "session"}
        aria-hidden={covered ? true : undefined}
        className={mobile ? "mobile-session-stats" : undefined}
        data-mobile-toolbar-stats={mobile ? "true" : undefined}
        style={{
          marginLeft: 0,
          display: "flex", alignItems: "center", justifyContent: "flex-end",
          flex: mobile ? 1 : undefined,
          minWidth: 0,
          gap: mobile ? 7 : 10,
          paddingLeft: mobile ? 6 : 12,
          paddingRight: mobile ? 6 : 12,
          height: "100%",
          overflow: "hidden",
          visibility: covered ? "hidden" : "visible",
          pointerEvents: covered ? "none" : "auto",
          background: activeTopPanel === "session" ? "var(--bg-selected)" : "none",
          border: "none",
          borderTop: activeTopPanel === "session" ? "2px solid var(--accent)" : "2px solid transparent",
          fontSize: 11, color: "var(--text-muted)",
          whiteSpace: "nowrap", cursor: showChat ? "pointer" : "default",
          fontVariantNumeric: "tabular-nums",
        }}
        onMouseEnter={(event) => {
          if (showChat && !covered) event.currentTarget.style.color = "var(--text)";
        }}
        onMouseLeave={(event) => {
          event.currentTarget.style.color = activeTopPanel === "session" ? "var(--text)" : "var(--text-muted)";
        }}
      >
        {mobile ? (
          <>
            {tokens && tokens.input > 0 && (
              <span className="mobile-session-stat-io" style={{ display: "flex", alignItems: "center", gap: 2, flexShrink: 0 }}>
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <line x1="5" y1="8.5" x2="5" y2="1.5" /><polyline points="2 4 5 1.5 8 4" />
                </svg>
                {formatCompactCount(tokens.input)}
              </span>
            )}
            {tokens && tokens.output > 0 && (
              <span className="mobile-session-stat-io" style={{ display: "flex", alignItems: "center", gap: 2, flexShrink: 0 }}>
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <line x1="5" y1="1.5" x2="5" y2="8.5" /><polyline points="2 6 5 8.5 8 6" />
                </svg>
                {formatCompactCount(tokens.output)}
              </span>
            )}
            {costText && (
              <span className="mobile-session-stat-cost" style={{ color: "var(--text)", fontWeight: 500, flexShrink: 0 }}>
                {costText}
              </span>
            )}
            {mobileContextText && (
              <span style={{ color: contextColor, flexShrink: 0 }}>
                {mobileContextText}
              </span>
            )}
            {!hasMobileValues && showChat && (
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", color: "var(--text-dim)" }}>
                {translate("session.title")}
              </span>
            )}
          </>
        ) : (
          <>
            {tokens && tokens.input > 0 && (
              <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <svg width="12" height="12" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <line x1="5" y1="8.5" x2="5" y2="1.5" /><polyline points="2 4 5 1.5 8 4" />
                </svg>
                {formatCompactCount(tokens.input)}
              </span>
            )}
            {tokens && tokens.output > 0 && (
              <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <svg width="12" height="12" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <line x1="5" y1="1.5" x2="5" y2="8.5" /><polyline points="2 6 5 8.5 8 6" />
                </svg>
                {formatCompactCount(tokens.output)}
              </span>
            )}
            {tokens && tokens.cacheRead > 0 && (
              <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <svg width="12" height="12" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M8.5 5a3.5 3.5 0 1 1-1-2.45" /><polyline points="6.5 1.5 8.5 2.5 7.5 4.5" />
                </svg>
                {formatCompactCount(tokens.cacheRead)}
              </span>
            )}
            {costText && (
              <span style={{ display: "flex", alignItems: "center", color: "var(--text)", fontWeight: 500 }}>
                {costText}
              </span>
            )}
            {desktopContextText && (
              <span style={{ display: "flex", alignItems: "center", gap: 4, color: contextColor }}>
                <svg width="12" height="12" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M1 9 L1 5 Q1 1 5 1 Q9 1 9 5 L9 9" /><line x1="1" y1="9" x2="9" y2="9" />
                </svg>
                {desktopContextText}
              </span>
            )}
          </>
        )}
      </button>
    );
  };

  /* Debug toolbar entry temporarily disabled on desktop and mobile.
  // Icon only, right of the chat's actions; on a desktop it takes the bar's free space, so it
  // sits left of the session stats. It only opens or closes its panel: nothing is loaded here.
  const renderDebugButton = (mobile: boolean) => {
    if (!showChat) return null;
    const open = activeTopPanel === "debug";
    return (
      <button
        ref={debugButtonRef}
        type="button"
        onClick={() => toggleTopPanel("debug", mobile)}
        title={translate("debug.title")}
        aria-label={translate("debug.title")}
        aria-pressed={open}
        style={{
          marginLeft: mobile ? 0 : "auto",
          display: "flex", alignItems: "center", justifyContent: "center",
          width: TOP_BAR_ICON_BUTTON_SIZE, height: "100%", padding: 0,
          background: open ? "var(--bg-selected)" : "none",
          border: "none",
          borderTop: open ? "2px solid var(--accent)" : "2px solid transparent",
          ...(mobile ? { borderRight: "1px solid var(--border)" } : { borderLeft: "1px solid var(--border)" }),
          color: open ? "var(--text)" : "var(--text-muted)",
          cursor: "pointer", flexShrink: 0,
        }}
        onMouseEnter={(event) => {
          event.currentTarget.style.color = "var(--text)";
        }}
        onMouseLeave={(event) => {
          event.currentTarget.style.color = open ? "var(--text)" : "var(--text-muted)";
        }}
        data-mobile-toolbar-action={mobile ? "debug" : undefined}
      >
        <svg width={mobile ? 16 : 13} height={mobile ? 16 : 13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: open ? "var(--accent)" : "var(--text-dim)", flexShrink: 0 }} aria-hidden="true">
          <path d="M8 2l1.9 1.9M16 2l-1.9 1.9M9 7.1v-1a3 3 0 0 1 6 0v1" />
          <path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6zM12 20v-9" />
          <path d="M6.5 9C4.6 8.8 3 7.1 3 5M6 13H2M3 21c0-2.1 1.7-3.9 3.8-4M21 5c0 2.1-1.6 3.8-3.5 4M22 13h-4M17.2 17c2.1.1 3.8 1.9 3.8 4" />
        </svg>
      </button>
    );
  };
  */

  const renderMainFileToggle = (mobile: boolean) => {
    if (!mobile || hideRightPanelForView) return null;
    const covered = mobile && isNarrowMobile && mobileToolbarMoreOpen;
    return (
      <button
        type="button"
        className="uwork-icon-btn uwork-header-icon-btn"
        onClick={handleRightPanelToggle}
        disabled={covered}
        tabIndex={covered ? -1 : undefined}
        aria-controls="file-panel"
        aria-expanded={rightPanelOpen}
        aria-hidden={covered ? true : undefined}
        title={rightPanelOpen ? translate("files.hidePanel") : translate("files.showPanel")}
        aria-label={rightPanelOpen ? translate("files.hidePanel") : translate("files.showPanel")}
        data-mobile-toolbar-file={mobile ? "true" : undefined}
        style={{
          visibility: covered ? "hidden" : "visible",
          pointerEvents: covered ? "none" : "auto",
          flexShrink: 0,
          ...(mobile ? {} : { position: "absolute", right: 12, top: "50%", transform: "translateY(-50%)" }),
        }}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="2" /><line x1="15" y1="3" x2="15" y2="21" />
        </svg>
      </button>
    );
  };

  return (
    <OpenSessionContext.Provider value={openSessionInPage}>
    <div
      ref={workspaceRef}
      className="app-shell-root"
      style={{
        display: "flex",
        width: "100%",
        height: "var(--app-viewport-height, 100dvh)",
        paddingLeft: "env(safe-area-inset-left)",
        paddingRight: "env(safe-area-inset-right)",
        overflow: "hidden",
      }}
    >
      {/* Mobile overlay backdrop */}
      <div
        className={`sidebar-overlay-backdrop${mobileSidebarReady ? "" : " sidebar-mobile-pending"}`}
        onClick={() => setSidebarOpen(false)}
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 199,
          background: "rgba(0,0,0,0.4)",
          opacity: sidebarOpen ? 1 : 0,
          pointerEvents: sidebarOpen ? "auto" : "none",
          transition: "opacity var(--panel-motion)",
        }}
      />

      {canPeek && <div aria-hidden="true" className={peekStyles.edge}
        onPointerEnter={peek.enter} onPointerLeave={peek.leave} />}
      {/* Left sidebar */}
      <div
        ref={sidebarResizer.panelRef}
        id="session-sidebar"
        inert={rightPanelFullWidth || (!sidebarOpen && !peek.visible)}
        className={`sidebar-container${sidebarOpen ? " sidebar-open" : " sidebar-closed"}${mobileSidebarReady ? "" : " sidebar-mobile-pending"}${sidebarResizer.isResizing ? " sidebar-resizing" : ""}`}
        style={{
          ...(mobileSidebarReady ? { "--sidebar-width": `${sidebarResizer.width}px` } : {}),
          background: "var(--workspace-shell-bg)",
          display: "flex",
          flexDirection: "column",
          flexShrink: 0,
          paddingTop: "env(safe-area-inset-top)",
          paddingBottom: "env(safe-area-inset-bottom)",
          zIndex: 200,
        } as React.CSSProperties}
      >
        <div ref={peek.panel} className={`${peekStyles.content}${peek.visible ? ` ${peekStyles.floating}` : ""}`}
          onPointerEnter={peek.cancel} onPointerLeave={peek.leave} onBlur={peek.leave}>
          {sidebarContent}
        </div>
      </div>
      {sidebarOpen && (
        <div
          {...sidebarResizer.separatorProps}
          inert={rightPanelFullWidth}
          aria-controls="session-sidebar"
          className={`panel-resize-handle sidebar-resize-handle ${peekStyles.divider}${sidebarResizer.isResizing ? " is-resizing" : ""}`}
          data-resize-handle="sidebar"
          title={`${translate("layout.resizeSidebar")}: ${translate("layout.resizeHint")}`}
        />
      )}

      {/* Right workspace stage: chat card + optional right preview card */}
      <div
        className={`workspace-stage${sidebarOpen ? "" : " workspace-stage-sidebar-closed"}`}
        style={{ flex: 1, display: "flex", minWidth: 0, minHeight: 0, overflow: "hidden" }}
      >
      {/* Center: chat */}
      <div
        inert={rightPanelFullWidth}
        className="workspace-chat-frame"
        style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", minWidth: 0 }}
      >
        {/* Top bar: UWork-style title + more (...) menu + collapsed sidebar controls */}
        <div ref={topBarRef} className="workspace-top-bar" style={{ flexShrink: 0, background: "transparent" }}>
        <div className="uwork-workspace-header" style={{ display: "flex", alignItems: "center", position: "relative", borderBottom: "none", height: "calc(var(--top-bar-height) + env(safe-area-inset-top))", paddingTop: "env(safe-area-inset-top)", background: "transparent" }}>
          {(isMobile || !sidebarOpen) && (
            <div className="uwork-header-collapsed-controls">
              <button
                type="button"
                className="uwork-icon-btn uwork-header-icon-btn"
                onClick={handleSidebarToggle}
                title={sidebarOpen ? translate("sidebar.hide") : translate("sidebar.show")}
                aria-label={sidebarOpen ? translate("sidebar.hide") : translate("sidebar.show")}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="3" width="18" height="18" rx="2" /><line x1="9" y1="3" x2="9" y2="21" />
                </svg>
              </button>
              {!isMobile && !sidebarOpen && (
                <button
                  type="button"
                  className="uwork-icon-btn uwork-header-icon-btn"
                  onClick={() => sidebarControlRef.current?.startNewSession()}
                  title="新建任务"
                  aria-label="新建任务"
                >
                  <MessageCirclePlusIcon size={16} />
                </button>
              )}
            </div>
          )}
          {isMobile && (
            <div
              ref={mobileToolbarRef}
              data-mobile-toolbar="true"
              style={{
                position: "relative",
                display: "flex",
                alignItems: "stretch",
                flex: 1,
                minWidth: 0,
                height: "100%",
              }}
            >
              {isNarrowMobile && renderAgentsButton(true)}
              {isNarrowMobile && (
                <button
                  type="button"
                  onClick={handleMobileToolbarMoreToggle}
                  title={moreControlsLabel}
                  aria-label={moreControlsLabel}
                  aria-controls="mobile-toolbar-actions"
                  aria-expanded={mobileToolbarMoreOpen}
                  data-mobile-toolbar-more="true"
                  style={{
                    position: "relative",
                    zIndex: mobileToolbarMoreOpen ? 21 : undefined,
                    display: "flex", alignItems: "center", justifyContent: "center",
                    width: TOP_BAR_ICON_BUTTON_SIZE, height: TOP_BAR_ICON_BUTTON_SIZE, padding: 0,
                    background: mobileToolbarMoreOpen ? "var(--bg-selected)" : "none",
                    border: "none", borderRight: "1px solid var(--border)",
                    color: mobileToolbarMoreOpen ? "var(--text)" : "var(--text-muted)",
                    cursor: "pointer", flexShrink: 0,
                  }}
                >
                  {mobileToolbarMoreOpen ? (
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                      <line x1="5" y1="5" x2="19" y2="19" /><line x1="19" y1="5" x2="5" y2="19" />
                    </svg>
                  ) : (
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <circle cx="5" cy="12" r="1.5" /><circle cx="12" cy="12" r="1.5" /><circle cx="19" cy="12" r="1.5" />
                    </svg>
                  )}
                </button>
              )}
              {/* History, tags, agents and tools are intentionally omitted from the web home toolbar. */}
              {/* !isNarrowMobile && renderDebugButton(true) */}
              {isNarrowMobile && mobileToolbarMoreOpen && (
                <div
                  id="mobile-toolbar-actions"
                  role="toolbar"
                  aria-label={translate("chat.moreControls")}
                  data-mobile-toolbar-actions="true"
                  style={{
                    position: "absolute",
                    top: 0,
                    right: 0,
                    bottom: 0,
                    // Right of the Agents and More buttons, which stay in place.
                    left: `calc(2 * ${TOP_BAR_ICON_BUTTON_SIZE})`,
                    zIndex: 20,
                    display: "flex",
                    alignItems: "stretch",
                    // Keep all actions reachable on narrow screens.
                    overflowX: "auto",
                    overflowY: "hidden",
                    scrollbarWidth: "none",
                    background: "color-mix(in srgb, var(--bg-panel) 94%, var(--bg))",
                    boxShadow: "4px 0 18px rgba(0,0,0,0.12)",
                    backdropFilter: "blur(10px)",
                  }}
                >
                  {/* Web home toolbar actions intentionally omitted. */}
                  {/* renderDebugButton(true) */}
                </div>
              )}
            </div>
          )}
          {!isMobile && (
            <div className="uwork-header-main">
              <div className="uwork-header-title-wrap">
                {!hideRightPanelForView && selectedSession && (
                  <>
                    {activeCwd && (
                      <button
                        type="button"
                        className="uwork-icon-btn uwork-header-icon-btn"
                        aria-label={activeCwdName || activeCwd}
                        onClick={() => {
                          setRightFilesTabOpen(true);
                          setActiveFileTabId(RIGHT_PANEL_FILES_TAB_ID);
                          setRightPanelOpen(true);
                        }}
                      >
                        {selectedSession.isWorktree ? (
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M9 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v5" />
                            <circle cx="13" cy="12" r="2" /><path d="M18 19c-2.8 0-5-2.2-5-5v8" /><circle cx="20" cy="19" r="2" />
                          </svg>
                        ) : (
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
                          </svg>
                        )}
                      </button>
                    )}
                    <span className="uwork-header-title">
                      {selectedTitle}
                    </span>
                    <div ref={headerMoreMenuRef} className="uwork-header-more-wrap">
                      <button
                        type="button"
                        className={`uwork-icon-btn uwork-header-icon-btn${headerMoreMenuOpen ? " is-active" : ""}`}
                        onClick={() => { setActiveTopPanel(null); setHeaderMoreMenuOpen((open) => !open); }}
                        title={moreControlsLabel}
                        aria-label={moreControlsLabel}
                        aria-haspopup="menu"
                        aria-expanded={headerMoreMenuOpen}
                      >
                        <MoreIcon size={16} />
                      </button>
                      {headerMoreMenuOpen && (() => {
                        const sessionEntries = sidebarControlRef.current?.getSessionMenuEntries(selectedSession.id) ?? [];
                        return (
                          <div className="uwork-header-more-popover motion-open-down" role="menu">
                            {sessionEntries.length > 0 && (
                              <>
                                {sessionEntries.map((entry) =>
                                  entry.type === "separator" ? (
                                    <div key={entry.id} style={{ height: 1, margin: "4px 6px", background: "var(--border)" }} />
                                  ) : (
                                    <button
                                      key={entry.id}
                                      type="button"
                                      role="menuitem"
                                      disabled={entry.disabled}
                                      title={entry.disabledReason}
                                      onClick={(event) => {
                                        let keep = false;
                                        entry.onSelect({
                                          shiftKey: event.shiftKey,
                                          keepOpen: () => { keep = true; },
                                        });
                                        if (!keep) setHeaderMoreMenuOpen(false);
                                      }}
                                      style={{
                                        display: "flex",
                                        alignItems: "center",
                                        justifyContent: "space-between",
                                        width: "100%",
                                        padding: "6px 10px",
                                        border: 0,
                                        borderRadius: 6,
                                        background: "transparent",
                                        color: entry.danger ? "var(--danger)" : "var(--text)",
                                        fontSize: 13,
                                        textAlign: "left",
                                        cursor: entry.disabled ? "not-allowed" : "pointer",
                                        opacity: entry.disabled ? 0.5 : 1,
                                      }}
                                      onMouseEnter={(e) => { if (!entry.disabled) e.currentTarget.style.background = "var(--bg-hover)"; }}
                                      onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}
                                    >
                                      <span>{entry.label}</span>
                                    </button>
                                  ),
                                )}
                                <div style={{ height: 1, margin: "4px 6px", background: "var(--border)" }} />
                              </>
                            )}
                            {explorerAvailable && activeCwd && (
                              <button
                                type="button"
                                role="menuitem"
                                className="uwork-header-more-item"
                                onClick={() => {
                                  setHeaderMoreMenuOpen(false);
                                  handleOpenInExplorer(activeCwd);
                                }}
                              >
                                <FolderOpenIcon size={14} />
                                <span>{fileManagerLabel}</span>
                              </button>
                            )}
                            {activeCwd && (
                              <button
                                type="button"
                                role="menuitem"
                                className="uwork-header-more-item"
                                onClick={() => {
                                  setHeaderMoreMenuOpen(false);
                                  handleOpenTerminal(activeCwd);
                                }}
                              >
                                <TerminalIcon size={14} />
                                <span>打开终端</span>
                              </button>
                            )}
                            {activeCwd && (
                              <>
                                {selectedSession && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className="uwork-header-more-item"
                                    onClick={() => {
                                      setHeaderMoreMenuOpen(false);
                                      void openBuiltinBrowser();
                                    }}
                                  >
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                      <circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9S14.5 19.5 12 21M12 3c-2.5 2.5-3.8 5.5-3.8 9S9.5 19.5 12 21" />
                                    </svg>
                                    <span>内置浏览器</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  role="menuitem"
                                  className="uwork-header-more-item"
                                  onClick={() => {
                                    setHeaderMoreMenuOpen(false);
                                    setActiveTopPanel("context");
                                  }}
                                >
                                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                    <path d="M4 6h16M4 12h16M4 18h16" /><circle cx="8" cy="6" r="2" fill="var(--bg-panel)" /><circle cx="15" cy="12" r="2" fill="var(--bg-panel)" /><circle cx="10" cy="18" r="2" fill="var(--bg-panel)" />
                                  </svg>
                                  <span>检查生效配置</span>
                                </button>
                                {showChat && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className="uwork-header-more-item"
                                    onClick={() => {
                                      setHeaderMoreMenuOpen(false);
                                      setActiveTopPanel("debug");
                                    }}
                                  >
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                      <circle cx="12" cy="12" r="9" /><path d="M12 8v4M12 16h.01" />
                                    </svg>
                                    <span>页面诊断</span>
                                  </button>
                                )}
                              </>
                            )}
                            {renderProjectTrustWarning(false)}
                            {/* Desktop chat toolbar actions are removed from the home layout. */}
                            {/* renderDebugButton(false) */}
                          </div>
                        );
                      })()}
                    </div>
                  </>
                )}
              </div>
              <div className="uwork-header-right">
                {!hideRightPanelForView && selectedSession && (
                  <SessionOutputButton open={outputVisible}
                    onToggle={() => setOutputSessionId(outputVisible ? null : selectedSession.id)} />
                )}
                {showHomeHelp && <HeaderHelpMenu
                  onOpenPluginMarket={() => {
                    setRightPanelExpanded(false);
                    setWorkspaceView("plugins");
                  }}
                  onOpenAutomations={() => {
                    setRightPanelExpanded(false);
                    setWorkspaceView("automations");
                  }}
                />}
                {!hideRightPanelForView && !rightPanelOpen && (
                  <button
                    type="button"
                    className="uwork-icon-btn uwork-header-icon-btn uwork-web-file-toggle"
                    onClick={handleRightPanelToggle}
                    aria-controls="file-panel"
                    aria-expanded={rightPanelOpen}
                    title={translate("files.showPanel")}
                    aria-label={translate("files.showPanel")}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <rect x="3" y="3" width="18" height="18" rx="2" /><line x1="15" y1="3" x2="15" y2="21" />
                    </svg>
                  </button>
                )}
              </div>
            </div>
          )}
          {isMobile && sessionHasBranches && (
            <BranchNavigator
              tree={branchTree}
              activeLeafId={branchActiveLeafId}
              onLeafChange={handleBranchLeafChange}
              locked={branchSwitchLocked}
              inline
              compact
              containerRef={topBarRef}
              open={activeTopPanel === "branches"}
              onToggle={() => toggleTopPanel("branches")}
              hasSession={showChat}
              hideInlineButton
            />
          )}
          {/* Top panel dropdown — shared, only one active at a time */}
          {activeTopPanel && topPanelPos && (
            <div key={activeTopPanel} className="motion-open-down" style={{
              position: "fixed",
              top: topPanelPos.top,
              left: topPanelPos.left,
              width: topPanelPos.width,
              maxHeight: `calc(100dvh - ${topPanelPos.top}px)`,
              overflowY: "auto",
              zIndex: 500,
            }}>
              {activeTopPanel === "agents" && activeSessionFamily && selectedSession && (
                <AgentSessionPanel
                  rootSession={activeSessionFamily.root}
                  subagents={activeSessionFamily.subagents}
                  selectedSessionId={selectedSession.id}
                  runningSessionIds={runningSessionIds}
                  // A pick closes the switcher, so the strip (where it shows) takes over at once.
                  onSelectSession={(session) => {
                    setActiveTopPanel(null);
                    handleSelectSession(session);
                    requestAnimationFrame(() => focusIfLost(document, agentsButtonRef.current));
                  }}
                  openSubagentTabIds={openSubagentTabIds}
                  onToggleSubagentTab={handleToggleSubagentTab}
                  onNewSideChat={() => handleNewSideChat(activeSessionFamily.root.id)}
                  onDeleteSession={(sessionId) => handleDeleteFamilyMember(sessionId, activeSessionFamily.root)}
                />
              )}
              {activeTopPanel === "system" && (
                <SystemPromptPanel
                  loading={systemInfoLoading}
                  prompt={systemPrompt}
                  translate={translate}
                />
              )}
              {activeTopPanel === "tools" && (
                <ToolDefinitionsPanel
                  loading={systemInfoLoading}
                  tools={systemTools}
                  translate={translate}
                  onOpenContext={() => setActiveTopPanel("context")}
                />
              )}
              {activeTopPanel === "session" && (
                <div className="session-info-popover" style={{
                  background: "var(--sidebar-container-bg, var(--bg-panel))",
                  borderBottom: "1px solid var(--border)",
                  boxShadow: "0 10px 28px rgba(0,0,0,0.10)",
                  padding: "12px 16px",
                }}>
                  {sessionStats ? (() => {
                    const totalActiveMs = sessionStats.totalActiveMs ?? 0;
                    const ws = selectedSession;
                    const sessionRows = [
                       ...(sessionStats.sessionName ? [{ label: translate("session.name"), value: sessionStats.sessionName, copyField: null }] : []),
                       { label: translate("session.file"), value: sessionStats.sessionFile ?? translate("session.inMemory"), copyField: "file" as const },
                       { label: translate("session.id"), value: sessionStats.sessionId, copyField: "id" as const },
                       ...(totalActiveMs > 0 ? [{ label: translate("session.totalActive"), value: formatActiveDuration(totalActiveMs), copyField: null }] : []),
                    ];
                    const projectRows = [
                      ...(ws ? [{ label: translate("session.projectDir"), value: ws.projectRoot ?? ws.cwd, copyField: "projectDir" as const }] : []),
                      ...(ws?.branch ? [{ label: translate("session.gitBranch"), value: ws.branch, copyField: "gitBranch" as const }] : []),
                      ...(ws?.isWorktree ? [{ label: translate("session.gitWorktree"), value: ws.cwd, copyField: "gitWorktree" as const }] : []),
                    ];
                    const messageRows = [
                       [translate("session.user"), sessionStats.userMessages.toLocaleString(locale)],
                       [translate("session.assistant"), sessionStats.assistantMessages.toLocaleString(locale)],
                       [translate("session.toolCalls"), sessionStats.toolCalls.toLocaleString(locale)],
                       [translate("session.toolResults"), sessionStats.toolResults.toLocaleString(locale)],
                       [translate("session.total"), sessionStats.totalMessages.toLocaleString(locale)],
                    ];
                    const tokenRows = [
                       [translate("session.input"), sessionStats.tokens.input.toLocaleString(locale)],
                       [translate("session.output"), sessionStats.tokens.output.toLocaleString(locale)],
                       ...(sessionStats.tokens.cacheRead > 0 ? [[translate("session.cacheRead"), sessionStats.tokens.cacheRead.toLocaleString(locale)]] : []),
                       ...(sessionStats.tokens.cacheWrite > 0 ? [[translate("session.cacheWrite"), sessionStats.tokens.cacheWrite.toLocaleString(locale)]] : []),
                       [translate("session.total"), sessionStats.tokens.total.toLocaleString(locale)],
                    ];
                    const ctx = contextUsage ?? sessionStats.contextUsage;
                    const extraTokenRows = [
                       ...(sessionStats.cost > 0 ? [[translate("session.cost"), `$${sessionStats.cost.toFixed(4)}`]] : []),
                       ...(ctx?.contextWindow ? [[translate("session.context"), `${ctx.percent !== null ? `${ctx.percent.toFixed(1)}%` : "?"} / ${formatCompactCount(ctx.contextWindow)}`]] : []),
                       // Cache hit rate = cache reads / (input + cache writes + cache reads) — the denominator covers all input-class tokens.
                       ...(sessionStats.tokens.cacheRead + sessionStats.tokens.cacheWrite > 0 && sessionStats.tokens.cacheRead + sessionStats.tokens.cacheWrite + sessionStats.tokens.input > 0
                         ? [[translate("session.cacheHitRate"), `${(sessionStats.tokens.cacheRead / (sessionStats.tokens.cacheRead + sessionStats.tokens.cacheWrite + sessionStats.tokens.input) * 100).toFixed(1)}%`]]
                         : []),
                    ];
                    const section = (
                      title: string,
                      sectionRows: string[][],
                      valueAlign: "left" | "right" = "left",
                      compact = false,
                    ) => (
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text)", marginBottom: 6 }}>{title}</div>
                          <div style={{
                            display: "grid",
                            gridTemplateColumns: compact ? "max-content max-content" : "auto minmax(0, 1fr)",
                            columnGap: compact ? 14 : 12,
                            rowGap: 4,
                            justifyContent: compact ? "start" : undefined,
                          }}>
                            {sectionRows.map(([label, value]) => (
                              <div key={`${title}:${label}`} style={{ display: "contents" }}>
                                <div style={{ color: "var(--text-dim)", whiteSpace: "nowrap" }}>{label}</div>
                                <div style={{
                                  color: "var(--text-muted)",
                                  minWidth: 0,
                                  overflowWrap: compact ? "normal" : "anywhere",
                                  textAlign: valueAlign,
                                  whiteSpace: valueAlign === "right" ? "nowrap" : "normal",
                                }}>{value}</div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    const copyTitleKey: Record<SessionCopyField, MessageKey> = {
                      file: "session.copyFile",
                      id: "session.copyId",
                      projectDir: "session.copyProjectDir",
                      gitBranch: "session.copyGitBranch",
                      gitWorktree: "session.copyGitWorktree",
                    };
                    const copyButton = (field: SessionCopyField, value: string) => {
                      const copied = copiedSessionField === field;
                      return (
                        <button
                          type="button"
                          title={copied ? translate("session.copied") : translate(copyTitleKey[field])}
                          onClick={() => handleCopySessionField(field, value)}
                          style={{
                            alignSelf: "start",
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            width: 22,
                            height: 22,
                            marginTop: -2,
                            color: copied ? "var(--accent)" : "var(--text-dim)",
                            background: "transparent",
                            border: "1px solid var(--border)",
                            borderRadius: 4,
                            cursor: "pointer",
                            flex: "0 0 auto",
                          }}
                          onMouseEnter={(e) => {
                            e.currentTarget.style.color = "var(--accent)";
                            e.currentTarget.style.borderColor = "var(--accent)";
                            e.currentTarget.style.background = "var(--bg-hover)";
                          }}
                          onMouseLeave={(e) => {
                            e.currentTarget.style.color = copied ? "var(--accent)" : "var(--text-dim)";
                            e.currentTarget.style.borderColor = "var(--border)";
                            e.currentTarget.style.background = "transparent";
                          }}
                        >
                          {copied ? (
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                          ) : (
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                            </svg>
                          )}
                        </button>
                      );
                    };
                    const sessionInfoSection = (
                      <div style={{ minWidth: 0 }}>
                         <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text)", marginBottom: 6 }}>{translate("session.infoSection")}</div>
                        <div style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr) auto", columnGap: 12, rowGap: 8, alignItems: "start" }}>
                          {sessionRows.map((row) => (
                            <div key={`session-info:${row.label}`} style={{ display: "contents" }}>
                              <div style={{ color: "var(--text-dim)", whiteSpace: "nowrap" }}>{row.label}</div>
                              <div style={{
                                color: "var(--text-muted)",
                                minWidth: 0,
                                overflowWrap: "anywhere",
                                wordBreak: "break-word",
                                whiteSpace: "normal",
                              }}>{row.value}</div>
                              <div>{row.copyField ? copyButton(row.copyField, row.value) : null}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                    const projectInfoSection = projectRows.length > 0 ? (
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text)", marginBottom: 6 }}>{translate("session.projectSection")}</div>
                        <div style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr) auto", columnGap: 12, rowGap: 8, alignItems: "start" }}>
                          {projectRows.map((row) => (
                            <div key={`project-info:${row.label}`} style={{ display: "contents" }}>
                              <div style={{ color: "var(--text-dim)", whiteSpace: "nowrap" }}>{row.label}</div>
                              <div style={{
                                color: "var(--text-muted)",
                                minWidth: 0,
                                overflowWrap: "anywhere",
                                wordBreak: "break-word",
                                whiteSpace: "normal",
                              }}>{row.value}</div>
                              <div>{row.copyField ? copyButton(row.copyField, row.value) : null}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null;

                    return (
                      <div style={{
                        display: "grid",
                        gridTemplateColumns: isMobile
                          ? "1fr"
                          : "minmax(360px, 1.7fr) minmax(140px, 0.55fr) minmax(190px, 0.75fr)",
                        gap: isMobile ? 16 : 24,
                        fontSize: 12,
                        lineHeight: 1.5,
                        fontFamily: "var(--font-mono)",
                      }}>
                        <div style={{ display: "flex", flexDirection: "column", gap: isMobile ? 16 : 20 }}>
                          {sessionInfoSection}
                          {projectInfoSection}
                        </div>
                         {section(translate("session.messages"), messageRows)}
                         {section(translate("session.tokens"), [...tokenRows, ...extraTokenRows], "right", true)}
                      </div>
                    );
                  })() : (
                    <div style={{ fontSize: 12, color: "var(--text-muted)", fontStyle: "italic" }}>
                       {translate("session.load")}
                    </div>
                  )}
                </div>
              )}
              {activeTopPanel === "context" && (
                <PanelErrorBoundary area="context-inspector" label="生效配置">
                  <ContextInspector
                    cwd={selectedSession?.cwd ?? newSessionCwd ?? activeCwd}
                    sessionId={selectedSession?.id}
                    onClose={() => setActiveTopPanel(null)}
                  />
                </PanelErrorBoundary>
              )}
              {activeTopPanel === "debug" && (
                <DebugPanelBoundary fallback={translate("debug.failed")}>
                  <DebugPanel
                    readerRef={debugSnapshotReaderRef}
                    selectedSessionId={selectedSession?.id ?? null}
                    sessions={sessionsWithSelection}
                    onClose={closeDebugPanel}
                  />
                </DebugPanelBoundary>
              )}
            </div>
          )}

        </div>
        {isMobile && renderProjectTrustWarning(true)}
        </div>

        {/* A workspace page replaces the chat without losing its session. */}
        <div className={!isMobile && !hideRightPanelForView && selectedSession ? summaryStyles.layout : undefined}
          data-preview-open={effectiveRightPanelOpen} style={{ display: "flex", flex: 1, minHeight: 0, minWidth: 0 }}>
          <div style={{ flex: 1, minWidth: 0, overflow: "hidden", position: "relative" }}>
          {materialsOpen ? (
            <MaterialsPanel
              catalogVersion={`${refreshKey}:${sessionCatalog.length}:${sessionCatalog[0]?.modified}:${runningSessionIds.size}`}
              onNewTask={() => sidebarControlRef.current?.startNewSession()}
              onSource={openSessionInPage}
            />
          ) : pluginMarketViewOpen ? (
            <PluginMarketPanel
              onSelectComposerPlugin={openClaudePluginById}
              cwd={projectTrustCwd}
              projects={(sidebarNewSessionContext?.projects ?? []).map((p) => ({
                cwd: p.root,
                label: p.alias || p.root.replace(/\\/g, "/").split("/").filter(Boolean).pop() || p.root,
              }))}
              onOpenNativePlugins={() => openSettingsSection("plugins")}
              onOpenUiPlugin={(plugin) => {
                setWorkspaceView(null);
                // Open the panel at once: the task starts and the plugin connects behind this.
                beginPanelOpening({ label: plugin.displayName, icon: plugin.icon });
                setSidebarAlongside(false);
                if (isMobile) setSidebarOpen(false);
                const control = sidebarControlRef.current;
                if (!control) {
                  handleOpenSidePanePlugin(plugin);
                  return;
                }
                pendingNewSessionPlugin.current = { plugin, draftId: null };
                control.startNewSession();
              }}
              onCreatePluginByChat={(prompt) => {
                setWorkspaceView(null);
                sidebarControlRef.current?.startNewSession();
                window.setTimeout(() => {
                  chatInputRef.current?.setText(prompt);
                  chatInputRef.current?.focus();
                }, 120);
              }}
            />
          ) : automationsViewOpen ? (
            <AutomationsPanel
              projects={(sidebarNewSessionContext?.projects ?? []).map((p) => ({
                cwd: p.root,
                label: p.alias || p.root.replace(/\\/g, "/").split("/").filter(Boolean).pop() || p.root,
              }))}
              onSessionsMutated={() => setRefreshKey((k) => k + 1)}
              onOpenSession={(sessionId) => {
                setWorkspaceView(null);
                setRefreshKey((k) => k + 1);
                if (!openSessionInPage(sessionId)) {
                  window.setTimeout(() => {
                    sidebarControlRef.current?.openSession(sessionId);
                  }, 450);
                }
              }}
            />
          ) : (showChat && (selectedSession !== null || homeDataReady)) || showHomePlaceholder ? (
            <PanelErrorBoundary area="chat" label="对话" sessionId={selectedSession?.id} resetKey={sessionKey}>
            <ChatWindow
              key={sessionKey}
              session={selectedSession}
              searchTarget={searchTarget?.sessionId === selectedSession?.id ? searchTarget : null}
              onSearchTargetHandled={handleSearchTargetHandled}
              initialScrollPosition={selectedSession ? sessionScrollPositionsRef.current.get(selectedSession.id) ?? null : null}
              onScrollPositionChange={handleSessionScrollPositionChange}
              sessionRunning={Boolean(selectedSession && runningSessionIds.has(selectedSession.id))}
              newSessionCwd={effectiveNewSessionCwd ?? (showHomePlaceholder ? "" : null)}
              newSessionDraftKey={newSessionDraftKey}
              newSessionContextBar={newSessionContextBar}
              agentStrip={agentStripMembers && activeSessionFamily && selectedSession && activeTopPanel !== "agents" && (
                <AgentMiniStrip
                  rootSession={activeSessionFamily.root}
                  members={agentStripMembers}
                  selectedSessionId={selectedSession.id}
                  runningSessionIds={runningSessionIds}
                  onSelectSession={handleSelectSession}
                  locked={agentStripLocked}
                  onToggleLock={handleToggleAgentStripLock}
                />
              )}
              initialNewSessionChoices={selectedSession === null ? carriedNewSessionChoices : null}
              onNewSessionChoicesChange={handleNewSessionChoicesChange}
              onAgentEnd={handleAgentEnd}
              onSessionEnded={handleSessionEnded}
              onToolEnd={handleToolEnd}
              onAttentionNeeded={handleAttentionNeeded}
              onSessionCreated={handleSessionCreated}
              onSessionForked={handleSessionForked}
              onSideSession={handleSideSession}
              modelsRefreshKey={modelsRefreshKey}
              chatInputRef={chatInputRef}
              onComposerReady={handleComposerReady}
              onToolbarFeed={handleToolbarFeed}
              onLongLivedUiFeed={setLongLivedUiFeed}
              onSessionStatsPanelOpen={openSessionStatsPanel}
              onOpenSettings={openSettingsSection}
              onOpenPlanDetail={handleOpenPlanDetail}
              onOpenFile={handleOpenLinkedFile}
              onFilesUploaded={handleExplorerRefresh}
              onOpenSubagent={handleOpenSubagentTab}
              onMcpAppOpen={handleMcpAppOpen}
              getActivePanel={getActivePanel}
              getActiveDiagram={getActiveDiagram}
              onLaunchPlugin={launchComposerPlugin}
              onOutputFiles={handleOutputFiles}
              onOpenPluginByServer={handleOpenPluginByServer}
              quoteSelectionEnabled={quoteSelectionEnabled}
              soundEnabled={soundEnabled}
              onSoundToggle={onSoundToggle}
              playDoneSound={playDoneSound}
              unlockAudio={unlockAudio}
              holdAudio={holdAudio}
            />
            </PanelErrorBoundary>
          ) : initialCwdStatus === "validating" || (showChat && selectedSession === null && !homeDataReady) ? (
            <div aria-hidden="true" style={{ height: "100%" }} />
          ) : initialCwdStatus === "error" ? (
            <div
              role="alert"
              style={{ height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 8, padding: 24, color: "var(--text-muted)", textAlign: "center" }}
            >
               <div style={{ fontSize: 14, color: "var(--danger)" }}>{translate("workspace.unable")}</div>
              <div style={{ maxWidth: "min(720px, 100%)", overflowWrap: "anywhere", fontFamily: "var(--font-mono)", fontSize: 12 }}>
                {initialNavigation.requestedCwd}
              </div>
              <div style={{ maxWidth: 720, fontSize: 12 }}>{initialCwdError}</div>
              {/* A way out without the sidebar (closed at phone width): as
                  for a linked session that is gone, the project the sidebar
                  adopts next opens a fresh composer (#1879). */}
              <button
                type="button"
                onClick={() => {
                  if (startAtHome) {
                    sidebarControlRef.current?.startNewSession();
                    return;
                  }
                  if (initialNavigation.requestedCwd) forgetRequestedCwd(initialNavigation.requestedCwd, router);
                  skipWorkspaceRestoreRef.current = true;
                  setInitialNavigation((navigation) => ({ ...navigation, requestedCwd: null }));
                  setInitialCwdError(null);
                  setInitialCwdStatus("idle");
                }}
                style={{
                  marginTop: 4,
                  padding: "6px 12px",
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  background: "transparent",
                  color: "var(--text)",
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                {translate("workspace.startNewSession")}
              </button>
            </div>
          ) : null}
          </div>
          {!isMobile && !hideRightPanelForView && selectedSession && (
            <SessionOutput open={outputVisible} key={selectedSession.id} id={selectedSession.id} cwd={selectedSession.cwd}
              leaf={branchActiveLeafId} running={runningSessionIds.has(selectedSession.id)}
              onPlan={handleOpenPlanDetail}
              onFile={handleOpenLinkedFile}
              onOutput={handleSessionOutput} />
          )}
        </div>
      </div>

      {panelError && <div role="status" style={{ position: "fixed", top: 54, right: 12, zIndex: 100, maxWidth: "min(420px, 92vw)", display: "flex", alignItems: "center", gap: 12, padding: "10px 14px", fontSize: 13, borderRadius: 10, background: "var(--bg-panel)", border: "1px solid var(--border)" }}>
        <span style={{ overflowWrap: "anywhere" }}>{panelError.text}</span>
        <button style={{ whiteSpace: "nowrap", color: "var(--accent)" }} onClick={panelError.retry}>重试</button>
        <button style={{ whiteSpace: "nowrap" }} onClick={() => panelError.controller.abort()}>关闭</button>
      </div>}
      <div
        aria-hidden="true"
        className={`right-panel-overlay-backdrop${effectiveRightPanelOpen ? " is-open" : ""}`}
        onClick={hidePanel}
      />
      {effectiveRightPanelOpen && (
        <div
          {...rightPanelResizer.separatorProps}
          inert={rightPanelFullWidth}
          aria-controls="file-panel"
          className={`panel-resize-handle right-panel-resize-handle${rightPanelResizer.isResizing ? " is-resizing" : ""}`}
          data-resize-handle="right-panel"
          title={`${translate("layout.resizeFilePanel")}: ${translate("layout.resizeHint")}`}
        />
      )}

      {/* Right panel: file viewer — always mounted, width animated via CSS */}
      <div
        ref={rightPanelResizer.panelRef}
        id="file-panel"
        inert={!effectiveRightPanelOpen}
        className={`right-panel-container${effectiveRightPanelOpen ? " right-panel-open" : " right-panel-closed"}${drawerFullWidth ? " right-panel-full-width" : ""}${rightPanelResizer.isResizing ? " right-panel-resizing" : ""}`}
        style={{
          "--right-panel-width": `${rightPanelResizer.width}px`,
          display: "flex",
          flexDirection: "column",
          background: "var(--bg)",
        } as React.CSSProperties}
      >
        {/* Right panel tab bar (iWork style: ChevronsDown overview/history + pill tabs + '+' + maximize/close) */}
        <div className="workspace-top-bar uwork-right-tabbar">
          <div ref={tabOverviewRef} className="uwork-tab-overview-wrap">
            <button
              type="button"
              className={`uwork-icon-btn uwork-header-icon-btn${tabOverviewOpen ? " is-active" : ""}`}
              title="查看已打开和历史标签页"
              aria-label="查看已打开和历史标签页"
              aria-haspopup="menu"
              aria-expanded={tabOverviewOpen}
              onClick={() => {
                setTabOverviewOpen((v) => !v);
                setTabOverviewQuery("");
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m7 6 5 5 5-5" />
                <path d="m7 13 5 5 5-5" />
              </svg>
            </button>
            {tabOverviewOpen && (() => {
              const q = tabOverviewQuery.trim().toLowerCase();
              const filteredOpen = displayPanelTabs.filter(
                (t) => !q || t.label.toLowerCase().includes(q) || t.filePath.toLowerCase().includes(q),
              );
              const filteredClosed = recentClosedTabs.filter(
                (t) => !q || t.label.toLowerCase().includes(q) || t.filePath.toLowerCase().includes(q),
              );
              const formatClosedAge = (ts: number) => {
                const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
                if (diffMin < 1) return "刚刚";
                if (diffMin < 60) return `${diffMin}分钟前`;
                return `${Math.floor(diffMin / 60)}小时前`;
              };
              const reopenClosed = (item: (typeof recentClosedTabs)[number]) => {
                setTabOverviewOpen(false);
                setRecentClosedTabs((prev) => prev.filter((x) => x.id !== item.id));
                if (item.kind === "files") {
                  setRightFilesTabOpen(true);
                  setActiveFileTabId(RIGHT_PANEL_FILES_TAB_ID);
                  setRightPanelOpen(true);
                } else if (item.kind === "terminal") {
                  handleOpenTerminal(item.filePath || activeCwd || "");
                } else if (item.filePath) {
                  if (item.id.startsWith("plan-detail:")) handleOpenPlanDetail(item.filePath);
                  else handleOpenFile(item.filePath, item.label);
                }
              };
              return (
                <div className="uwork-tab-overview-popover motion-open-down" role="dialog" aria-label="标签页总览">
                  <div className="uwork-tab-overview-search">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ color: "var(--text-dim)", flexShrink: 0 }} aria-hidden="true">
                      <circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" />
                    </svg>
                    <input
                      type="text"
                      value={tabOverviewQuery}
                      onChange={(e) => setTabOverviewQuery(e.target.value)}
                      placeholder="搜索标签页…"
                      autoFocus
                    />
                  </div>
                  <div className="uwork-tab-overview-list scrollbar-subtle">
                    {filteredOpen.length === 0 && filteredClosed.length === 0 ? (
                      <div className="uwork-tab-overview-empty">没有匹配的标签页</div>
                    ) : (
                      <>
                        {filteredOpen.length > 0 && (
                          <>
                            <div className="uwork-tab-overview-heading">已打开 ({filteredOpen.length})</div>
                            {filteredOpen.map((tab) => {
                              const active = tab.id === effectiveActiveTabId;
                              return (
                                <div
                                  key={tab.id}
                                  role="button"
                                  tabIndex={0}
                                  className={`uwork-tab-overview-row${active ? " is-active" : ""}`}
                                  onClick={() => {
                                    selectPanelTab(tab.id);
                                    setTabOverviewOpen(false);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" || e.key === " ") {
                                      e.preventDefault();
                                      selectPanelTab(tab.id);
                                      setTabOverviewOpen(false);
                                    }
                                  }}
                                >
                                  <span className="uwork-tab-overview-label" title={tab.filePath || tab.label}>
                                    {tab.label}
                                  </span>
                                  {active && <span className="uwork-tab-overview-meta">当前</span>}
                                  <button
                                    type="button"
                                    className="uwork-side-tab-close"
                                    title={`关闭 ${tab.label}`}
                                    aria-label={`关闭 ${tab.label}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleCloseFileTab(tab.id);
                                    }}
                                  >
                                    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                                      <line x1="2" y1="2" x2="8" y2="8" /><line x1="8" y1="2" x2="2" y2="8" />
                                    </svg>
                                  </button>
                                </div>
                              );
                            })}
                          </>
                        )}
                        {filteredClosed.length > 0 && (
                          <>
                            <div className="uwork-tab-overview-heading">最近关闭 ({filteredClosed.length})</div>
                            {filteredClosed.map((item) => (
                              <button
                                key={`${item.id}-${item.closedAt}`}
                                type="button"
                                className="uwork-tab-overview-row"
                                onClick={() => reopenClosed(item)}
                              >
                                <span className="uwork-tab-overview-label" title={item.filePath || item.label}>
                                  {item.label}
                                </span>
                                <span className="uwork-tab-overview-meta">{formatClosedAge(item.closedAt)}</span>
                              </button>
                            ))}
                          </>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })()}
          </div>

          <div style={{ flex: 1, overflow: "hidden", display: "flex", alignItems: "center", minWidth: 0, height: "100%" }}>
            <div style={{ flex: "0 1 auto", overflow: "hidden", minWidth: 0, height: "100%" }}>
              <TabBar
                tabs={displayPanelTabs}
                activeTabId={effectiveActiveTabId}
                onSelectTab={selectPanelTab}
                onCloseTab={handleCloseFileTab}
                onReorderTab={(source, target, after) => {
                  if (source === RIGHT_PANEL_NEW_TAB_ID || target === RIGHT_PANEL_NEW_TAB_ID) return;
                  setPanelTabOrder(movePanelTab(panelTabs.map((tab) => tab.id), source, target, after));
                }}
              />
            </div>
            <button
              type="button"
              className="uwork-icon-btn uwork-right-new-tab-btn"
              onClick={() => setActiveFileTabId(RIGHT_PANEL_NEW_TAB_ID)}
              title="新建标签页"
              aria-label="新建标签页"
            >
              <PlusIcon size={15} />
            </button>
          </div>
          <div className="uwork-right-header-actions">
            <button
              type="button"
              className="uwork-icon-btn uwork-header-icon-btn uwork-right-pane-tool-btn"
              onClick={handleRightPanelExpandToggle}
              aria-controls="file-panel"
              aria-pressed={rightPanelFullWidth}
              title={rightPanelFullWidth ? "退出完整视图" : "进入完整视图"}
              aria-label={rightPanelFullWidth ? "退出完整视图" : "进入完整视图"}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {rightPanelFullWidth ? (
                  <>
                    <path d="M18 11h-5V6" />
                    <path d="M6 13h5v5" />
                  </>
                ) : (
                  <>
                    <path d="M13 6h5v5" />
                    <path d="M11 18H6v-5" />
                  </>
                )}
              </svg>
            </button>
            <button
              type="button"
              className="uwork-icon-btn uwork-header-icon-btn uwork-right-pane-tool-btn"
              onClick={hidePanel}
              aria-controls="file-panel"
              aria-expanded={rightPanelOpen}
              title={translate("files.hidePanel")}
              aria-label={translate("files.hidePanel")}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="3" width="18" height="18" rx="2" /><line x1="15" y1="3" x2="15" y2="21" />
              </svg>
            </button>
          </div>
        </div>

        {/* Keep up to 3 recent file viewers mounted (hidden when inactive) so switching
            tabs is instant and preserves iframe state; inactive tabs disable file watches
            and global selection/keyboard listeners. */}
        <div style={{ flex: 1, minHeight: 0, overflow: "hidden", paddingBottom: "env(safe-area-inset-bottom)" }}>
          <PanelErrorBoundary area="right-panel" label="右侧面板" sessionId={selectedSession?.id}
            resetKey={`${selectedSession?.id ?? "new"}:${effectiveActiveTabId}`} onAskAgent={askAgentFromDiagnostic}>
          {mountedFileTabs.map((tab) => {
            const isActive = tab.id === activeFileTabId;
            const activeAndOpen = rightPanelOpen && isActive;
            const tabRevision = tab.viewerRevision ?? 0;
            return (
              <div
                key={`${fileWorkspaceGeneration}:${tab.id}:${tabRevision}`}
                hidden={!isActive}
                style={{ width: "100%", height: "100%" }}
              >
                {tab.id.startsWith("plan-detail:") ? <PlanDetail
                  file={tab.filePath}
                  sessionId={tab.sourceSessionId ?? undefined}
                  active={activeAndOpen}
                  onOpenFile={handleOpenLinkedFile}
                  initialTop={tab.viewerState?.scrollTop}
                  onScrollTop={scrollTop => handleFileViewerStateChange(fileWorkspaceGeneration, tab.id, tabRevision,
                    { displayMode: "preview", scrollTop, scrollLeft: 0 })}
                /> : <FileViewer
                  filePath={tab.filePath!}
                  cwd={activeCwd ?? undefined}
                  sourceSessionId={tab.sourceSessionId}
                  gitRefreshKey={explorerRefreshKey}
                  initialDisplayMode={tab.initialDisplayMode}
                  initialPage={tab.page}
                  initialLines={tab.lines}
                  initialState={tab.viewerState}
                  watchEnabled={activeAndOpen}
                  onStateChange={(viewerState) => handleFileViewerStateChange(
                    fileWorkspaceGeneration,
                    tab.id,
                    tabRevision,
                    viewerState,
                  )}
                  onOpenInPlugin={(p, server) => handleOpenInPlugin(p, server, tab.sourceSessionId)}
                  onMentionLines={activeAndOpen ? handleFileLineMention : undefined}
                  onAtMention={handleAtMention}
                  onOpenFile={(filePath, target) => handleOpenFile(
                    filePath,
                    getFileName(filePath),
                    { sourceSessionId: tab.sourceSessionId, target },
                  )}
                />}
              </div>
            );
          })}
          {browserPanels.map(panel => {
            const id = "browser:" + panel.session;
            const active = effectiveRightPanelOpen && activeFileTabId === id;
            return (
              <div key={panel.session} style={{ display: active ? "block" : "none", width: "100%", height: "100%" }} aria-hidden={!active}>
                <BrowserPanel panel={panel} active={active} />
              </div>
            );
          })}
          {rightFilesTabOpen && activeCwd && (
            <div style={{ display: effectiveRightPanelOpen && activeFileTabId === RIGHT_PANEL_FILES_TAB_ID ? "block" : "none", width: "100%", height: "100%" }}>
              <div className="uwork-right-files-view">
                <div className="uwork-right-files-bar">
                  <span className="uwork-right-files-path" title={activeCwd}>{activeCwd}</span>
                </div>
                <div className="uwork-right-files-body scrollbar-subtle">
                  <FileExplorer
                    cwd={activeCwd}
                    onOpenFile={handleOpenFile}
                    refreshKey={explorerRefreshKey}
                    changesCollapsed={true}
                    onAtMention={handleAtMention}
                    onAtMentions={handleAtMentions}
                    onEntryMoved={handleFileEntryMoved}
                    onEntryDeleted={handleFileEntryDeleted}
                  />
                </div>
              </div>
            </div>
          )}
          {allAppTabs.map((tab) => (
            <McpAppTab key={tab.id} tab={tab} onRestore={finishRestore} visible={drawerVisible && tab.id === activeFileTabId && mcpAppTabs.includes(tab)}
              onActiveDiagram={onActiveDiagram}
              onOpenInPlugin={(path, server) => handleOpenInPlugin(path, server, tab.sessionId)}
              onReference={(path, selection) => {
                handleAtMention(getRelativeFilePath(path, activeCwd ?? undefined), false);
                if (selection) chatInputRef.current?.insertText(selection);
              }}
            />
          ))}
          {activePluginTab && (
            <SidePanePluginTabView
              key={`${activePluginTab.id}:${activeCwd ?? ""}`}
              plugin={activePluginTab}
              cwd={activeCwd ?? ""}
              onRunPrompt={(prompt) => {
                setRightPanelExpanded(false);
                setWorkspaceView(null);
                chatInputRef.current?.setText(prompt);
                chatInputRef.current?.focus();
              }}
              onOpenMarket={() => {
                setRightPanelExpanded(false);
                setWorkspaceView("plugins");
              }}
            />
          )}
          {drawerVisible && !activeFileTabId?.startsWith("browser:") && activeFileTabId !== RIGHT_PANEL_FILES_TAB_ID && activeFileTabId !== OPENING_PANEL_TAB_ID && !activeFileTab?.filePath && !terminalTabs.some((tab) => tab.id === activeFileTabId) && !activeAgentTab && !activeLongLivedTab && !activePluginTab && !activeFileTabId?.startsWith(RIGHT_PANEL_MCP_APP_TAB_PREFIX) && (
            <div className="uwork-side-launcher scrollbar-subtle">
              <div className="uwork-side-launcher-inner">
                <h2 className="uwork-side-launcher-title">打开新标签页</h2>
                <div className="uwork-side-launcher-grid">
                  <button
                    type="button"
                    className="uwork-side-launcher-row"
                    disabled={!activeCwd}
                    onClick={() => {
                      if (!activeCwd) return;
                      setRightFilesTabOpen(true);
                      setActiveFileTabId(RIGHT_PANEL_FILES_TAB_ID);
                    }}
                  >
                    <span className="uwork-side-launcher-icon">
                      <FolderOpenIcon size={18} />
                    </span>
                    <span className="uwork-side-launcher-text">
                      <span className="uwork-side-launcher-label">文件浏览器</span>
                      <span className="uwork-side-launcher-desc">浏览并打开当前工作区的文件与目录</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="uwork-side-launcher-row"
                    disabled={!activeCwd}
                    onClick={() => {
                      if (activeCwd) handleNewTerminal(activeCwd);
                    }}
                  >
                    <span className="uwork-side-launcher-icon">
                      <TerminalIcon size={18} />
                    </span>
                    <span className="uwork-side-launcher-text">
                      <span className="uwork-side-launcher-label">终端</span>
                      <span className="uwork-side-launcher-desc">在当前项目目录打开交互式终端</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="uwork-side-launcher-row"
                    disabled={!activeSessionFamily}
                    onClick={() => {
                      if (activeSessionFamily) handleNewSideChat(activeSessionFamily.root.id);
                    }}
                  >
                    <span className="uwork-side-launcher-icon">
                      <MessageIcon size={18} />
                    </span>
                    <span className="uwork-side-launcher-text">
                      <span className="uwork-side-launcher-label">侧边对话</span>
                      <span className="uwork-side-launcher-desc">在不打断主对话的情况下开启支线问答</span>
                    </span>
                  </button>
                </div>
                <button
                  type="button"
                  className="uwork-side-launcher-row"
                  disabled={!selectedSession}
                  onClick={() => void openBuiltinBrowser()}
                >
                  <span className="uwork-side-launcher-icon">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9S14.5 19.5 12 21M12 3c-2.5 2.5-3.8 5.5-3.8 9S9.5 19.5 12 21" />
                    </svg>
                  </span>
                  <span className="uwork-side-launcher-text">
                    <span className="uwork-side-launcher-label">内置浏览器</span>
                    <span className="uwork-side-launcher-desc">直接打开内置浏览器，手动浏览网页</span>
                  </span>
                </button>
                <SidePanePluginLauncher
                  cwd={projectTrustCwd}
                  onOpenPlugin={handleOpenSidePanePlugin}
                  onViewAllPlugins={() => {
                    setRightPanelExpanded(false);
                    setWorkspaceView("plugins");
                  }}
                />
              </div>
            </div>
          )}
          {terminalTabs.map((tab) => (
            <div key={tab.id} hidden={tab.id !== activeFileTabId} style={{ width: "100%", height: "100%" }}>
              <TerminalPanel
                tab={tab}
                active={rightPanelOpen && tab.id === activeFileTabId}
                onNew={() => handleNewTerminal(tab.cwd)}
                onRestart={() => setTerminalTabs((tabs) => tabs.map((item) => item.id === tab.id ? { ...item, closing: "restart" } : item))}
                onClosed={() => handleTerminalClosed(tab)}
                onCloseError={() => setTerminalTabs((tabs) => tabs.map((item) => item.id === tab.id ? { ...item, closing: undefined } : item))}
              />
            </div>
          ))}
          {activeLongLivedTab && longLivedUiFeed && (
            <LongLivedUiTab key={activeLongLivedTab.id} feed={longLivedUiFeed} requestId={activeLongLivedTab.requestId} />
          )}
          {activeAgentTab && (
            <SessionChatPanel
              key={activeAgentTab.sessionId}
              sessionId={activeAgentTab.sessionId}
              onSessionEnded={handleSessionEnded}
              running={runningSessionIds.has(activeAgentTab.sessionId)}
              initialPrompt={sideChatPrompts[activeAgentTab.sessionId]}
              onInitialPromptConsumed={() => setSideChatPrompts((prev) => {
                if (!(activeAgentTab.sessionId in prev)) return prev;
                const next = { ...prev };
                delete next[activeAgentTab.sessionId];
                return next;
              })}
              modelsRefreshKey={modelsRefreshKey}
              quoteSelectionEnabled={quoteSelectionEnabled}
              onOpenPlanDetail={handleOpenPlanDetail}
              onOpenFile={handleOpenLinkedFile}
              onOpenSubagent={handleOpenSubagentTab}
              onSessionForked={(newSessionId, session) => {
                if (isMobile) setRightPanelOpen(false);
                handleSessionForked(newSessionId, session);
              }}
              onOpenSettings={openSettingsSection}
              onToolEnd={handleToolEnd}
              onFilesUploaded={handleExplorerRefresh}
              soundEnabled={soundEnabled}
              onSoundToggle={onSoundToggle}
              playDoneSound={playDoneSound}
              unlockAudio={unlockAudio}
              holdAudio={holdAudio}
            />
          )}
          </PanelErrorBoundary>
        </div>
      </div>
      </div>
    </div>
    {quickSessionVisible !== null && <QuickSessionOverlay
      visible={quickSessionVisible}
      onOpenMain={openQuickSession}
      onDismiss={() => setQuickSessionVisible(false)}
      cwd={projectTrustCwd}
      runningIds={runningSessionIds}
      modelsRefreshKey={modelsRefreshKey}
      quoteSelectionEnabled={quoteSelectionEnabled}
      onOpenPlanDetail={handleOpenPlanDetail}
      onOpenFile={handleOpenLinkedFile}
      onOpenSubagent={handleOpenSubagentTab}
      onOpenSettings={openSettingsSection}
      onToolEnd={handleToolEnd}
      onFilesUploaded={handleExplorerRefresh}
      onMcpAppOpen={handleMcpAppOpen}
      onAttentionNeeded={handleAttentionNeeded}
      soundEnabled={soundEnabled}
      onSoundToggle={onSoundToggle}
      playDoneSound={playDoneSound}
      unlockAudio={unlockAudio}
      holdAudio={holdAudio}
    />}
    {settingsSection && (
      <SettingsPanel
        cwd={projectTrustCwd}
        projects={(sidebarNewSessionContext?.projects ?? []).map((p) => ({
          cwd: p.root,
          label: p.alias || p.root.replace(/\\/g, "/").split("/").filter(Boolean).pop() || p.root,
        }))}
        sessionId={selectedSession?.id ?? null}
        initialSection={settingsSection}
        openAtHome={settingsOpenAtHome}
        quoteSelectionEnabled={quoteSelectionEnabled}
        onQuoteSelectionChange={handleQuoteSelectionChange}
        onClose={() => {
          setSettingsSection(null);
          setModelsRefreshKey((key) => key + 1);
        }}
        onOpenSession={(targetSessionId) => {
          setSettingsSection(null);
          openSessionInPage(targetSessionId);
        }}
        onSessionsChanged={() => setRefreshKey((key) => key + 1)}
        onSessionReloaded={() => setSessionKey((key) => key + 1)}
        projectTrust={projectTrust}
        onOpenTrustDialog={openProjectTrustDialog}
        onProjectTrustChanged={handleProjectTrustChanged}
        onOpenPlugin={(pluginId) => void openClaudePluginById(pluginId)}
        onOpenUnitLogin={() => setUnitLoginOpen(true)}
        unitAccount={unitAccountStatus}
        onUnitAccountChanged={() => void refreshUnitAccount()}
      />
    )}
    {unitLoginOpen && (
      <UnitLoginOverlay
        adminOrigin={unitAccountStatus?.adminOrigin || "http://127.0.0.1:5174"}
        onClose={() => setUnitLoginOpen(false)}
        onLoggedIn={() => {
          setUnitLoginOpen(false);
          void refreshUnitAccount();
          setSessionKey((key) => key + 1);
          setModelsRefreshKey((key) => key + 1);
        }}
      />
    )}
    {/* After Settings, so it opens above it (z-index 1100 over 1000) when Settings › MCP asks for it. */}
    {projectTrustDialogOpen && projectTrustCwd && (
      <ProjectTrustDialog
        cwd={projectTrustCwd}
        busy={projectTrustBusy}
        error={projectTrustError}
        onCancel={() => {
          if (!projectTrustBusy) setProjectTrustDialogOpen(false);
        }}
        onConfirm={() => void handleTrustProject()}
        onStatus={setProjectTrust}
      />
    )}
    <HoverTooltip />
    </OpenSessionContext.Provider>
  );
}
