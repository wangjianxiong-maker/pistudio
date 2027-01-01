"use client";

import { useEffect, useRef, useState } from "react";
import { formatRelativeTime } from "@/lib/i18n/format";
import { matchesTurn, useAnswerFile, type AnswerFileMeta } from "./answer-files";
import { ImagePreview } from "./ImagePreview";
import { useI18n } from "@/hooks/useI18n";
import { encodeFilePathForApi, getFileName } from "@/lib/file-paths";
import type { WrittenFile } from "@/lib/turn-written-files";
import { getFileTypeMeta, ZCodeFileBadgeIcon } from "./ZCodeFileIcon";

function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const unit = Math.min(3, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${Number((bytes / 1024 ** unit).toFixed(1))} ${["B", "KB", "MB", "GB"][unit]}`;
}

export function WrittenFileCard({
  filePath,
  meta,
  onOpenFile,
}: {
  filePath: string;
  meta: AnswerFileMeta;
  onOpenFile?: (filePath: string) => void;
}) {
  const { t, locale } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const [openAbove, setOpenAbove] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const name = getFileName(filePath);
  const { categoryLabel, extLabel, badgeKind } = getFileTypeMeta(name);
  const [imageFailed, setImageFailed] = useState(false);
  const base = `/api/files/${encodeFilePathForApi(filePath)}`;
  const image = badgeKind === "image" && !imageFailed;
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

  const info = <>
    <span className="uwork-file-card-icon-box" aria-hidden="true">
      <span className="uwork-file-card-sheet">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`${base}?type=read`} alt="" loading="lazy" onError={() => setImageFailed(true)} />
        ) : <ZCodeFileBadgeIcon fileName={name} size={20} colored />}
      </span>
    </span>
    <span className="uwork-file-card-info">
      <span className="uwork-file-card-name">{name}</span>
      <span className="uwork-file-card-meta">
        <span className="uwork-file-card-type">{extLabel}</span>
        <span className="truncate">{meta ? `更新于 ${formatRelativeTime(meta.mtime, locale)}` : categoryLabel}</span>
        {meta && <span className="shrink-0">· {fileSize(meta.size)}</span>}
      </span>
    </span>
  </>;
  const imageDialog = image && !onOpenFile;
  return (
    <div className="uwork-file-card">
      {imageDialog ? <ImagePreview src={`${base}?type=read`} alt={name} className="uwork-file-card-main" style={{ display: "flex" }}>{info}</ImagePreview> : (
        <button type="button" className="uwork-file-card-main" aria-label={t("chat.openWrittenFile", { name })}
          onClick={() => onOpenFile ? onOpenFile(filePath) : handleDownload()}>{info}</button>
      )}
      <div ref={wrapRef} className="uwork-file-card-action-wrap">
        <div className="uwork-file-card-open-group">
          {imageDialog ? <ImagePreview src={`${base}?type=read`} alt={name} className="uwork-file-card-open-btn" style={{ display: "inline-flex", padding: "0 10px 0 12px" }}>预览</ImagePreview> : (
            <button type="button" className="uwork-file-card-open-btn"
              onClick={() => onOpenFile ? onOpenFile(filePath) : handleDownload()}>{onOpenFile ? "预览" : "下载"}</button>
          )}
          <button
            type="button"
            className={`uwork-file-card-chevron-btn${menuOpen ? " is-open" : ""}`}
            aria-label="更多打开选项"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={event => {
              const rect = event.currentTarget.getBoundingClientRect();
              const viewport = event.currentTarget.closest(".chat-transcript-scroll")?.getBoundingClientRect();
              const below = (viewport?.bottom ?? window.innerHeight) - rect.bottom;
              setOpenAbove(below < 180 && below < rect.top - (viewport?.top ?? 0));
              setMenuOpen(v => !v);
            }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>
        </div>

        {menuOpen && (
          <div className={`uwork-file-card-menu ${openAbove ? "motion-open-up" : "motion-open-down"}`} role="menu"
            style={openAbove ? { top: "auto", bottom: "calc(100% + 6px)" } : undefined}>
            {onOpenFile && <button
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
            </button>}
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

export function TurnWrittenFiles({ files, cwd, onOpenFile }: {
  files: WrittenFile[];
  cwd?: string;
  onOpenFile?: (filePath: string) => void;
}) {
  const { t } = useI18n();
  if (files.length === 0) return null;
  return (
    <div className="uwork-file-cards" aria-label={t("chat.filesWritten")}>
      {files.map(file => (
        <CheckedCard key={file.filePath} file={file} cwd={cwd} onOpenFile={onOpenFile} />
      ))}
    </div>
  );
}

function CheckedCard({ file, cwd, onOpenFile }: {
  file: WrittenFile; cwd?: string; onOpenFile?: (filePath: string) => void;
}) {
  const { filePath } = file;
  const { meta, refresh } = useAnswerFile(filePath, cwd);
  if (!meta || !matchesTurn(file, meta)) return null;
  return <WrittenFileCard filePath={filePath} meta={meta} onOpenFile={onOpenFile && (async path => {
    const latest = await refresh();
    if (latest && matchesTurn(file, latest)) onOpenFile(path);
  })} />;
}
