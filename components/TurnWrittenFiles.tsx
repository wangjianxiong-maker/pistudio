"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { encodeFilePathForApi, getFileName } from "@/lib/file-paths";
import type { WrittenFile } from "@/lib/turn-written-files";
import { getFileTypeMeta, ZCodeFileBadgeIcon } from "./ZCodeFileIcon";

function WrittenFileCard({
  filePath,
  onOpenFile,
}: {
  filePath: string;
  onOpenFile?: (filePath: string) => void;
}) {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const name = getFileName(filePath);
  const { categoryLabel, extLabel } = getFileTypeMeta(name);
  const subtitle = `${categoryLabel} · ${extLabel}`;

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  const handleRevealInExplorer = () => {
    setMenuOpen(false);
    void fetch("/api/open-in-explorer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reveal: filePath }),
    }).catch(() => {});
  };

  const handleDownload = () => {
    setMenuOpen(false);
    const url = `/api/files/${encodeFilePathForApi(filePath)}?type=download`;
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleCopyPath = () => {
    setMenuOpen(false);
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(filePath).then(() => {
        setCopiedPath(true);
        window.setTimeout(() => setCopiedPath(false), 1600);
      }).catch(() => {});
    }
  };

  return (
    <div className="uwork-file-card" title={filePath}>
      <button
        type="button"
        className="uwork-file-card-main"
        aria-label={t("chat.openWrittenFile", { name })}
        onClick={() => onOpenFile?.(filePath)}
      >
        <span className="uwork-file-card-icon-box" aria-hidden="true">
          <ZCodeFileBadgeIcon fileName={name} size={24} colored />
        </span>
        <span className="uwork-file-card-info">
          <span className="uwork-file-card-name">{name}</span>
          <span className="uwork-file-card-meta">{subtitle}</span>
        </span>
      </button>

      <div ref={wrapRef} className="uwork-file-card-action-wrap">
        <div className="uwork-file-card-open-group">
          <button
            type="button"
            className="uwork-file-card-open-btn"
            onClick={() => onOpenFile?.(filePath)}
          >
            <span>打开</span>
          </button>
          <button
            type="button"
            className={`uwork-file-card-chevron-btn${menuOpen ? " is-open" : ""}`}
            aria-label="更多打开选项"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>
        </div>

        {menuOpen && (
          <div className="uwork-file-card-menu motion-open-down" role="menu">
            <button
              type="button"
              role="menuitem"
              className="uwork-file-card-menu-item"
              onClick={() => {
                setMenuOpen(false);
                onOpenFile?.(filePath);
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect width="18" height="18" x="3" y="3" rx="2" />
                <path d="M15 3v18" />
                <path d="m10 15-3-3 3-3" />
              </svg>
              <span>在侧栏打开预览</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="uwork-file-card-menu-item"
              onClick={handleRevealInExplorer}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
              </svg>
              <span>在文件管理器中显示</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="uwork-file-card-menu-item"
              onClick={handleDownload}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" x2="12" y1="15" y2="3" />
              </svg>
              <span>下载文件</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="uwork-file-card-menu-item"
              onClick={handleCopyPath}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
              </svg>
              <span>{copiedPath ? "已复制路径" : "复制文件路径"}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Renders files produced or opened during a turn as ZCode-style file cards
 * with colored file-type badges, category metadata, and an "打开 v" action button.
 */
export function TurnWrittenFiles({ files, onOpenFile }: {
  files: WrittenFile[];
  onOpenFile?: (filePath: string) => void;
}) {
  const { t } = useI18n();
  if (files.length === 0) return null;

  return (
    <div className="uwork-file-cards" aria-label={t("chat.filesWritten")}>
      {files.map(({ filePath }) => (
        <WrittenFileCard key={filePath} filePath={filePath} onOpenFile={onOpenFile} />
      ))}
    </div>
  );
}
