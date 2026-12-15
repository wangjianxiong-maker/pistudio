"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PreinstalledToolCategory, PreinstalledToolStatus } from "@/lib/preinstalled-tools";
import styles from "./HeaderHelpMenu.module.css";

interface HeaderHelpMenuProps {
  onOpenPluginMarket?: () => void;
  onOpenAutomations?: () => void;
}

const CATEGORY_ORDER: Array<{ id: PreinstalledToolCategory; label: string }> = [
  { id: "runtime", label: "基础运行时" },
  { id: "docs", label: "文档与媒体渲染" },
  { id: "dev", label: "检索与效率工具" },
];

export function HeaderHelpMenu({
  onOpenPluginMarket,
  onOpenAutomations,
}: HeaderHelpMenuProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tools, setTools] = useState<PreinstalledToolStatus[]>([]);
  const [installingIds, setInstallingIds] = useState<Set<string>>(() => new Set());
  const [batchInstalling, setBatchInstalling] = useState(false);
  const [toolErrors, setToolErrors] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [updateStatus, setUpdateStatus] = useState<string | null>(null);
  const [versionInfo, setVersionInfo] = useState<{ current?: string; latest?: string } | null>(null);

  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!toolsOpen && !aboutOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !batchInstalling && installingIds.size === 0) {
        setToolsOpen(false);
        setAboutOpen(false);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [toolsOpen, aboutOpen, batchInstalling, installingIds.size]);

  const loadTools = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch("/api/preinstalled-tools", { cache: "no-store" });
      const data = await res.json().catch(() => ({})) as {
        tools?: PreinstalledToolStatus[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "检测工具状态失败");
      setTools(Array.isArray(data.tools) ? data.tools : []);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "检测工具状态失败");
    } finally {
      setLoading(false);
    }
  }, []);

  const openPreinstalledTools = useCallback(() => {
    setMenuOpen(false);
    setToolsOpen(true);
    void loadTools();
  }, [loadTools]);

  const installOne = useCallback(async (id: string) => {
    setInstallingIds((prev) => new Set(prev).add(id));
    setToolErrors((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    try {
      const res = await fetch("/api/preinstalled-tools", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const data = await res.json().catch(() => ({})) as {
        ok?: boolean;
        output?: string;
        status?: PreinstalledToolStatus | null;
        error?: string;
      };
      if (data.status) {
        setTools((prev) => prev.map((t) => (t.id === id ? data.status! : t)));
      }
      if (!res.ok || !data.ok) {
        setToolErrors((prev) => ({
          ...prev,
          [id]: data.output || data.error || "安装失败，请在终端手动安装",
        }));
      }
    } catch (err) {
      setToolErrors((prev) => ({
        ...prev,
        [id]: err instanceof Error ? err.message : "安装请求失败",
      }));
    } finally {
      setInstallingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  }, []);

  const missingInstallable = useMemo(
    () => tools.filter((t) => !t.installed && t.canInstall),
    [tools],
  );

  const installAllMissing = useCallback(async () => {
    if (missingInstallable.length === 0) return;
    setBatchInstalling(true);
    try {
      for (const tool of missingInstallable) {
        await installOne(tool.id);
      }
    } finally {
      setBatchInstalling(false);
    }
  }, [missingInstallable, installOne]);

  const handleCopyCommand = useCallback((tool: PreinstalledToolStatus) => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(tool.installHint).then(() => {
      setCopiedId(tool.id);
      window.setTimeout(() => setCopiedId((cur) => (cur === tool.id ? null : cur)), 1600);
    }).catch(() => {});
  }, []);

  const handleCheckUpdate = useCallback(async () => {
    setUpdateStatus("检查中…");
    try {
      const res = await fetch("/api/app-update", { cache: "no-store" });
      const data = await res.json().catch(() => ({})) as {
        currentVersion?: string;
        latestVersion?: string;
        updateAvailable?: boolean;
      };
      setVersionInfo({ current: data.currentVersion, latest: data.latestVersion });
      if (data.updateAvailable && data.latestVersion) {
        setUpdateStatus(`有新版本 ${data.latestVersion}`);
      } else {
        setUpdateStatus("已是最新");
      }
    } catch {
      setUpdateStatus("检查失败");
    }
  }, []);

  const handleOpenAbout = useCallback(() => {
    setMenuOpen(false);
    setAboutOpen(true);
    if (!versionInfo) {
      void fetch("/api/app-update", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { currentVersion?: string; latestVersion?: string } | null) => {
          if (data) setVersionInfo({ current: data.currentVersion, latest: data.latestVersion });
        })
        .catch(() => {});
    }
  }, [versionInfo]);

  const installedCount = useMemo(() => tools.filter((t) => t.installed).length, [tools]);

  return (
    <>
      <div ref={wrapRef} className={styles.wrap}>
        <button
          type="button"
          className={`${styles.helpBtn}${menuOpen ? ` ${styles.helpBtnActive}` : ""}`}
          title="帮助与预装工具"
          aria-label="帮助与预装工具"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((v) => !v)}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9.5" />
            <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
            <line x1="12" x2="12.01" y1="17" y2="17" />
          </svg>
        </button>

        {menuOpen && (
          <div className={`${styles.menu} motion-open-down`} role="menu">
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              onClick={openPreinstalledTools}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" x2="12" y1="15" y2="3" />
              </svg>
              <span>预装工具</span>
            </button>

            {onOpenPluginMarket && (
              <button
                type="button"
                role="menuitem"
                className={styles.menuItem}
                onClick={() => {
                  setMenuOpen(false);
                  onOpenPluginMarket();
                }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect width="7" height="7" x="14" y="3" rx="1" />
                  <path d="M10 21V8a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5a1 1 0 0 0-1-1H3" />
                </svg>
                <span>插件市场</span>
              </button>
            )}

            {onOpenAutomations && (
              <button
                type="button"
                role="menuitem"
                className={styles.menuItem}
                onClick={() => {
                  setMenuOpen(false);
                  onOpenAutomations();
                }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" />
                  <polyline points="12 7 12 12 15 14" />
                </svg>
                <span>自动化任务</span>
              </button>
            )}

            <div className={styles.menuDivider} role="separator" />

            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              onClick={() => void handleCheckUpdate()}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                <path d="M3 3v5h5" />
                <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
                <path d="M16 16h5v5" />
              </svg>
              <span>检查更新</span>
              {updateStatus && <span className={styles.menuItemMeta}>{updateStatus}</span>}
            </button>

            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              onClick={handleOpenAbout}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="9.5" />
                <line x1="12" x2="12" y1="16" y2="12" />
                <line x1="12" x2="12.01" y1="8" y2="8" />
              </svg>
              <span>关于 PiStudio</span>
            </button>
          </div>
        )}
      </div>

      {toolsOpen && (
        <div
          className={styles.backdrop}
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !batchInstalling && installingIds.size === 0) {
              setToolsOpen(false);
            }
          }}
        >
          <div className={styles.dialog} role="dialog" aria-modal="true" aria-label="预装工具">
            <div className={styles.dialogHeader}>
              <div className={styles.dialogTitleGroup}>
                <h2 className={styles.dialogTitle}>预装工具</h2>
                {!loading && tools.length > 0 && (
                  <span className={styles.summaryBadge}>
                    已安装 {installedCount} / {tools.length}
                  </span>
                )}
              </div>

              <div className={styles.dialogHeaderActions}>
                <button
                  type="button"
                  className={styles.ghostBtn}
                  disabled={loading || batchInstalling}
                  onClick={() => void loadTools()}
                >
                  <span>{loading ? "检测中…" : "重新检测"}</span>
                </button>
                {missingInstallable.length > 0 && (
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    disabled={loading || batchInstalling || installingIds.size > 0}
                    onClick={() => void installAllMissing()}
                  >
                    <span>{batchInstalling ? "安装中…" : `一键安装缺失项 (${missingInstallable.length})`}</span>
                  </button>
                )}
                <button
                  type="button"
                  className={styles.closeBtn}
                  aria-label="关闭"
                  onClick={() => {
                    if (!batchInstalling && installingIds.size === 0) setToolsOpen(false);
                  }}
                >
                  ×
                </button>
              </div>
            </div>

            <div className={`${styles.dialogBody} scrollbar-subtle`}>
              <p className={styles.dialogSubtitle}>
                检测并预装 Agent 与文档技能所需的本机命令行和运行环境。点击「安装」将在本机安全执行对应包管理器命令。
              </p>

              {loadError && <div className={styles.toolError} role="alert">{loadError}</div>}

              {loading && tools.length === 0 ? (
                <div className={styles.loading}>正在检测本机工具环境…</div>
              ) : (
                CATEGORY_ORDER.map((cat) => {
                  const groupTools = tools.filter((t) => t.category === cat.id);
                  if (groupTools.length === 0) return null;
                  return (
                    <section key={cat.id} className={styles.group}>
                      <div className={styles.groupTitle}>{cat.label}</div>
                      <div className={styles.groupList}>
                        {groupTools.map((tool) => {
                          const isInstalling = installingIds.has(tool.id);
                          const err = toolErrors[tool.id];
                          return (
                            <div key={tool.id} className={styles.toolRow}>
                              <div className={styles.toolRowMain}>
                                <div className={styles.toolInfo}>
                                  <div className={styles.toolNameRow}>
                                    <span className={styles.toolName}>{tool.name}</span>
                                    {tool.version && <span className={styles.toolVersion}>{tool.version}</span>}
                                  </div>
                                  <div className={styles.toolDesc}>{tool.description}</div>
                                  {tool.location && (
                                    <div className={styles.toolPath} title={tool.location}>{tool.location}</div>
                                  )}
                                </div>

                                <div className={styles.toolRight}>
                                  {tool.installed ? (
                                    <span className={styles.installedBadge}>
                                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                        <polyline points="20 6 9 17 4 12" />
                                      </svg>
                                      <span>已安装</span>
                                    </span>
                                  ) : (
                                    <>
                                      <button
                                        type="button"
                                        className={styles.copyCmdBtn}
                                        title={copiedId === tool.id ? "已复制安装命令" : `复制命令：${tool.installHint}`}
                                        aria-label={`复制安装命令：${tool.installHint}`}
                                        onClick={() => handleCopyCommand(tool)}
                                      >
                                        {copiedId === tool.id ? (
                                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                            <polyline points="20 6 9 17 4 12" />
                                          </svg>
                                        ) : (
                                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                            <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                                            <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
                                          </svg>
                                        )}
                                      </button>
                                      <button
                                        type="button"
                                        className={styles.installBtn}
                                        disabled={!tool.canInstall || isInstalling || batchInstalling}
                                        title={tool.canInstall ? tool.installHint : `缺少自动安装器，请手动执行：${tool.installHint}`}
                                        onClick={() => void installOne(tool.id)}
                                      >
                                        {isInstalling ? (
                                          <>
                                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className={styles.spinner} aria-hidden="true">
                                              <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                                            </svg>
                                            <span>安装中…</span>
                                          </>
                                        ) : (
                                          <span>安装</span>
                                        )}
                                      </button>
                                    </>
                                  )}
                                </div>
                              </div>
                              {err && <div className={styles.toolError}>{err}</div>}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {aboutOpen && (
        <div
          className={styles.backdrop}
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setAboutOpen(false);
          }}
        >
          <div className={styles.aboutCard} role="dialog" aria-modal="true" aria-label="关于 PiStudio">
            <div className={styles.aboutTitleRow}>
              <h2 className={styles.dialogTitle}>关于 PiStudio</h2>
              <button
                type="button"
                className={styles.closeBtn}
                aria-label="关闭"
                onClick={() => setAboutOpen(false)}
              >
                ×
              </button>
            </div>
            <div className={styles.aboutMeta}>
              <div>基于 pi-coding-agent 的轻量化 Web 工作台。</div>
              {versionInfo?.current && <div>当前版本：v{versionInfo.current}</div>}
              {versionInfo?.latest && versionInfo.latest !== versionInfo.current && (
                <div>最新版本：v{versionInfo.latest}</div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
