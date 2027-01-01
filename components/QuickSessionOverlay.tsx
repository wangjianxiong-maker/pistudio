"use client";

import "./quick-session.css";
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { useRouter } from "next/navigation";
import { BrowserPanel } from "./BrowserPanel";
import browserStyles from "./BrowserPanel.module.css";
import { closeBrowser, useBrowserPanel } from "@/lib/browser-panel-client";
import { Globe2, MessageSquare, MessageSquarePlus } from "lucide-react";
import { useGlobalKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import { useTheme } from "@/hooks/useTheme";
import { useFontPreferences } from "@/hooks/useFontPreferences";
import { ChatWindow } from "./ChatWindow";
import { PanelErrorBoundary } from "./PanelErrorBoundary";
import type { ChatInputHandle } from "./ChatInput";
import type { SessionInfo } from "@/lib/types";

type ChatProps = ComponentProps<typeof ChatWindow>;

type Props = Pick<ChatProps,
  | "modelsRefreshKey"
  | "onOpenPlanDetail"
  | "onOpenFile"
  | "onOpenSubagent"
  | "onToolEnd"
  | "onFilesUploaded"
  | "onOpenSettings"
  | "onMcpAppOpen"
  | "onAttentionNeeded"
  | "quoteSelectionEnabled"
  | "soundEnabled"
  | "onSoundToggle"
  | "playDoneSound"
  | "unlockAudio"
  | "holdAudio"
> & {
  cwd: string | null;
  visible: boolean;
  runningIds?: ReadonlySet<string>;
  standalone?: boolean;
  onDismiss?: () => void;
  onOpenMain: (session: SessionInfo) => void;
};

export const QUICK_CWD = "pistudio.quick.cwd";

export function QuickSessionPage() {
  const router = useRouter();
  useTheme();
  useFontPreferences();
  const [cwd, setCwd] = useState<string | null>();
  const [visible, setVisible] = useState(true);
  useGlobalKeyboardShortcuts({ onToggleQuickSession: () => {
    if (!("__PI_QUICK__" in window)) setVisible(current => !current);
  } });
  useEffect(() => {
    const sync = () => setCwd(localStorage.getItem(QUICK_CWD));
    sync();
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  if (cwd === undefined) return null;
  return <QuickSessionOverlay standalone cwd={cwd} visible={visible} onDismiss={() => {
    if ("__PI_QUICK__" in window) document.title = "PiStudio Quick Hide";
    else setVisible(false);
  }} onOpenMain={session => {
    if ("__PI_QUICK__" in window) {
      const channel = new BroadcastChannel("pistudio.quick.open");
      channel.postMessage(session);
      channel.close();
      document.title = "PiStudio Quick Main";
    } else {
      router.push(`/?session=${encodeURIComponent(session.id)}`);
    }
  }} />;
}

export function QuickSessionOverlay({ cwd, visible, standalone, runningIds, onDismiss, onOpenMain, ...chatProps }: Props) {
  const [generation, setGeneration] = useState(0);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const input = useRef<ChatInputHandle | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const [draftId] = useState(() => crypto.getRandomValues(new Uint32Array(4)).join("-"));
  const ready = Boolean(session || cwd);
  const panel = useBrowserPanel(session?.id);
  const [hiddenPanel, setHiddenPanel] = useState<typeof panel>();
  const showing = panel && panel !== hiddenPanel;
  const reset = () => {
    if (session) closeBrowser(session.id);
    setSession(null);
    setGeneration(n => n + 1);
  };

  useLayoutEffect(() => {
    if (!visible) return;
    const previous = document.activeElement;
    const focus = () => input.current?.focus();
    const frame = requestAnimationFrame(focus);
    if (standalone) window.addEventListener("focus", focus);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("focus", focus);
      if (!standalone && previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [visible, standalone, generation, ready]);

  useLayoutEffect(() => {
    if (!standalone || !("__PI_QUICK__" in window)) return;
    // Menu visibility never changes the native frame or its stacking level.
    const sync = () => {
      document.title = session ? "PiStudio Quick Chat" : "PiStudio Quick Draft";
    };
    sync();
    window.addEventListener("focus", sync);
    return () => window.removeEventListener("focus", sync);
  }, [standalone, session]);

  useEffect(() => {
    if (!visible || session || !onDismiss) return;
    const dismiss = () => {
      if (!root.current?.querySelector(".chat-transcript-scroll, [role=dialog]")) onDismiss();
    };
    const outside = (event: PointerEvent) => {
      if (root.current && !event.composedPath().includes(root.current)) dismiss();
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("blur", dismiss);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("blur", dismiss);
    };
  }, [visible, session, onDismiss]);

  return (
    <div ref={root} role="region" aria-label="临时会话" hidden={!visible}
      className={`app-shell-root quick-session${standalone ? " standalone" : ""}${session ? " expanded" : ""}`}
      >
      {session && <header data-tauri-drag-region="">
        <strong data-tauri-drag-region="">PiStudio</strong>
        <div className="quick-actions">
          {panel && <button type="button" aria-label={showing ? "返回对话" : "查看网页"} onClick={() => setHiddenPanel(showing ? panel : undefined)}>{showing ? <MessageSquare size={18}/> : <Globe2 size={18}/>}</button>}
          <button type="button" aria-label="新建临时会话" data-tip="新对话" onClick={reset}><MessageSquarePlus size={18} /></button>
          <button type="button" aria-label="在主窗口打开" onClick={() => onOpenMain(session)}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
            <rect x="3" y="11" width="10" height="10" rx="2" />
            <path d="M5 7V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-2M13 7h4v4" />
          </svg></button>
        </div>
      </header>}
      {panel && <div className={browserStyles.quick} style={{ display: showing && visible ? undefined : "none" }}><BrowserPanel panel={panel} key={panel.session} active={Boolean(showing && visible)}/></div>}
      {session || cwd ? (
        <PanelErrorBoundary area="quick-chat" label="快捷对话" sessionId={session?.id} resetKey={generation}>
          <ChatWindow key={generation} {...chatProps} panel quick session={session}
            sessionRunning={session ? runningIds?.has(session.id) : undefined}
            newSessionCwd={session ? null : cwd}
            newSessionDraftKey={session ? null : `quick-session:${draftId}:${generation}`}
            chatInputRef={input} onSessionCreated={setSession} onSessionEnded={reset} />
        </PanelErrorBoundary>
      ) : <div className="quick-no-project" role="status">请先在主窗口选择工作目录</div>}
    </div>
  );
}
