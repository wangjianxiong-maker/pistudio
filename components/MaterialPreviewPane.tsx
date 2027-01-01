"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Maximize2, Minimize2, PanelRightClose } from "lucide-react";
import { useResizablePanel } from "@/hooks/useResizablePanel";
import { RIGHT_PANEL_FALLBACK_WIDTH, RIGHT_PANEL_MAX_WIDTH, RIGHT_PANEL_MIN_WIDTH } from "@/lib/panel-layout";
import { pluginOpenerFor } from "@/lib/plugin-file-openers";
import type { Material } from "@/lib/materials";
import { TabBar } from "./TabBar";
import { FileViewer } from "./FileViewer";
import { McpAppTab, type McpAppTabData } from "./McpAppTab";

const ignoreDiagram = () => {};

function MaterialViewer({ file, visible }: { file: Material; visible: boolean }) {
  // Use only the file's existing source workspace. Uploads have no session.
  const sessionId = file.sources[0]?.id;
  const preferred = pluginOpenerFor(file.path);
  const [server, setServer] = useState(sessionId && preferred?.openByDefault ? preferred.server : undefined);
  const [app, setApp] = useState<McpAppTabData | null>(null);
  const [failure, setFailure] = useState("");
  const restore = useCallback((old: McpAppTabData, next: McpAppTabData) => {
    setApp((current) => (current === old ? next : current));
  }, []);
  const openPlugin = useCallback((_path: string, next: string) => {
    setFailure("");
    setServer(next);
  }, []);
  useEffect(() => {
    if (!visible || !server || !sessionId || app?.server === server) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function open(id: string) {
      const response = await fetch(`/api/agent/${encodeURIComponent(id)}/mcp-app/open-file`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: file.path, server }),
        signal,
      });
      const data = await response.json();
      if (!response.ok || data.isError || !data.resourceUri) throw new Error(data.error || "插件无法打开此文件");
      if (!signal.aborted)
        setApp({
          ...data,
          id: `material:${file.id}:${server}`,
          sessionId: id,
          cwd: file.cwd,
          filePath: file.path,
          inputRevision: 1,
          resultRevision: 1,
        });
    }
    void open(sessionId).catch((error) => {
      if (signal.aborted) return;
      setFailure(error.message);
      setServer(app?.server);
    });
    return () => controller.abort();
  }, [app, file, server, sessionId, visible]);

  return (
    <div hidden={!visible} className="mat-viewer-body">
      {failure && (
        <div className="mat-viewer-warning" role="status">
          {failure}
          <button onClick={() => setFailure("")}>关闭</button>
        </div>
      )}
      {server && server !== app?.server && (
        <div className="mat-progress" role="status" aria-label="正在打开资料" />
      )}
      {app ? (
        <McpAppTab
          tab={app}
          visible={visible}
          onRestore={restore}
          onActiveDiagram={ignoreDiagram}
          onOpenInPlugin={openPlugin}
        />
      ) : (
        !server && (
          <FileViewer
            filePath={file.path}
            cwd={file.cwd}
            sourceSessionId={sessionId}
            watchEnabled={visible}
            onOpenInPlugin={sessionId ? openPlugin : undefined}
          />
        )
      )}
    </div>
  );
}

export function MaterialPreviewPane({
  files,
  active,
  select,
  close,
}: {
  files: Material[];
  active: string;
  select: (id: string) => void;
  close: (id?: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const width = useRef(RIGHT_PANEL_FALLBACK_WIDTH);
  const maxWidth = useCallback(() => Math.max(RIGHT_PANEL_MIN_WIDTH, window.innerWidth - 340), []);
  const resizer = useResizablePanel({
    ariaLabel: "调整资料预览宽度",
    cssVariable: "--material-width",
    defaultWidth: RIGHT_PANEL_FALLBACK_WIDTH,
    getMaxWidth: maxWidth,
    growthDirection: "left",
    minWidth: RIGHT_PANEL_MIN_WIDTH,
    maxWidth: RIGHT_PANEL_MAX_WIDTH,
    storageKey: "pi-material-preview-width",
    widthRef: width,
    persistClamp: false,
  });
  const [visited, setVisited] = useState<Set<string>>(() => new Set([active]));
  useEffect(() => {
    setVisited((prev) => new Set([...files.filter((f) => prev.has(f.id)).map((f) => f.id), active]));
  }, [active, files]);
  return (
    <>
      {!expanded && (
        <div
          {...resizer.separatorProps}
          className={`panel-resize-handle mat-resizer${resizer.isResizing ? " is-resizing" : ""}`}
        />
      )}
      <div
        ref={resizer.panelRef}
        className="mat-preview-pane"
        data-expanded={expanded}
        style={{ "--material-width": `${resizer.width}px` } as CSSProperties}
      >
        <div className="workspace-top-bar uwork-right-tabbar">
          <div className="mat-tabstrip">
            <TabBar
              tabs={files.map((f) => ({ id: f.id, label: f.name, filePath: f.path }))}
              activeTabId={active}
              onSelectTab={select}
              onCloseTab={close}
            />
          </div>
          <button
            className="uwork-icon-btn mat-expand"
            aria-label={expanded ? "退出完整视图" : "进入完整视图"}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
          <button className="uwork-icon-btn" aria-label="关闭资料预览" onClick={() => close()}>
            <PanelRightClose size={16} />
          </button>
        </div>
        {files.map(
          (file) =>
            (file.id === active || visited.has(file.id)) && (
              <MaterialViewer key={file.id} file={file} visible={file.id === active} />
            ),
        )}
      </div>
    </>
  );
}
