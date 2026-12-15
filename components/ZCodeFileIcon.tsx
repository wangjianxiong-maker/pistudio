"use client";

import type { ReactNode } from "react";
import { getFileIcon } from "./FileIcons";

export interface FileTypeMeta {
  /** Human-readable Chinese category label, e.g. "文档", "表格", "演示文稿". */
  categoryLabel: string;
  /** Uppercase extension label, e.g. "DOCX", "PDF", "TS". */
  extLabel: string;
  /** Specialized badge kind for crisp ZCode-style colored badges. */
  badgeKind:
    | "docx"
    | "pdf"
    | "pptx"
    | "xlsx"
    | "markdown"
    | "image"
    | "html"
    | "notebook"
    | "excalidraw"
    | "video"
    | "audio"
    | "archive"
    | "code"
    | "generic";
}

const CODE_EXTS = new Set([
  "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "rs", "go", "java", "kt",
  "c", "cc", "cpp", "h", "hpp", "cs", "rb", "php", "swift", "sh", "bash",
  "zsh", "fish", "sql", "graphql", "gql", "json", "jsonl", "yaml", "yml",
  "toml", "xml", "css", "scss", "sass", "less", "tf", "hcl", "vue", "svelte",
]);

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif"]);
const VIDEO_EXTS = new Set(["mp4", "mov", "webm", "mkv", "avi"]);
const AUDIO_EXTS = new Set(["mp3", "wav", "ogg", "m4a", "flac", "aac"]);
const ARCHIVE_EXTS = new Set(["zip", "tar", "gz", "tgz", "7z", "rar"]);

export function getFileExtension(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

export function getFileTypeMeta(fileName: string): FileTypeMeta {
  const ext = getFileExtension(fileName);
  const extLabel = ext ? ext.toUpperCase() : "FILE";

  if (ext === "docx" || ext === "doc" || ext === "rtf" || ext === "odt") {
    return { categoryLabel: "文档", extLabel, badgeKind: "docx" };
  }
  if (ext === "pdf") {
    return { categoryLabel: "文档", extLabel: "PDF", badgeKind: "pdf" };
  }
  if (ext === "pptx" || ext === "ppt" || ext === "odp" || ext === "key") {
    return { categoryLabel: "演示文稿", extLabel, badgeKind: "pptx" };
  }
  if (ext === "xlsx" || ext === "xls" || ext === "csv" || ext === "tsv" || ext === "ods") {
    return { categoryLabel: "表格", extLabel, badgeKind: "xlsx" };
  }
  if (ext === "md" || ext === "mdx") {
    return { categoryLabel: "文档", extLabel, badgeKind: "markdown" };
  }
  if (ext === "html" || ext === "htm") {
    return { categoryLabel: "网页", extLabel, badgeKind: "html" };
  }
  if (ext === "ipynb") {
    return { categoryLabel: "笔记本", extLabel: "IPYNB", badgeKind: "notebook" };
  }
  if (ext === "excalidraw") {
    return { categoryLabel: "白板", extLabel: "EXCALIDRAW", badgeKind: "excalidraw" };
  }
  if (IMAGE_EXTS.has(ext)) {
    return { categoryLabel: "图片", extLabel, badgeKind: "image" };
  }
  if (VIDEO_EXTS.has(ext)) {
    return { categoryLabel: "视频", extLabel, badgeKind: "video" };
  }
  if (AUDIO_EXTS.has(ext)) {
    return { categoryLabel: "音频", extLabel, badgeKind: "audio" };
  }
  if (ARCHIVE_EXTS.has(ext)) {
    return { categoryLabel: "压缩包", extLabel, badgeKind: "archive" };
  }
  if (ext === "txt" || ext === "log") {
    return { categoryLabel: "文本", extLabel, badgeKind: "generic" };
  }
  if (CODE_EXTS.has(ext)) {
    return { categoryLabel: "代码", extLabel, badgeKind: "code" };
  }
  return { categoryLabel: "文件", extLabel, badgeKind: "generic" };
}

/**
 * ZCode-style crisp colored file badge icon.
 * Renders recognizable document icons (blue Word "W", red PDF, orange PPT "P",
 * green Sheet "X", etc.) for both inline markdown links and bottom file cards.
 */
export function ZCodeFileBadgeIcon({
  fileName,
  size = 20,
}: {
  fileName: string;
  size?: number;
}): ReactNode {
  const { badgeKind } = getFileTypeMeta(fileName);

  if (badgeKind === "docx") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ flexShrink: 0, display: "block" }}>
        <path d="M5.5 2.5h8.2l4.8 4.8v14.2a1 1 0 0 1-1 1h-12a1 1 0 0 1-1-1v-18a1 1 0 0 1 1-1Z" fill="#2b6cb0" />
        <path d="M13.7 2.5v3.8a1 1 0 0 0 1 1h3.8l-4.8-4.8Z" fill="#63a4f5" />
        <path d="M7.6 11.2h1.55l1.02 4.65 1.13-4.65h1.4l1.13 4.65 1.02-4.65h1.55l-1.75 7.1h-1.48l-1.17-4.55-1.17 4.55H9.35l-1.75-7.1Z" fill="#ffffff" />
      </svg>
    );
  }

  if (badgeKind === "pdf") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ flexShrink: 0, display: "block" }}>
        <path d="M5.5 2.5h8.2l4.8 4.8v14.2a1 1 0 0 1-1 1h-12a1 1 0 0 1-1-1v-18a1 1 0 0 1 1-1Z" fill="#d93829" />
        <path d="M13.7 2.5v3.8a1 1 0 0 0 1 1h3.8l-4.8-4.8Z" fill="#f3948a" />
        <rect x="6.6" y="12.2" width="10.8" height="5.6" rx="1.2" fill="rgba(255,255,255,0.2)" />
        <text x="12" y="16.4" textAnchor="middle" fill="#ffffff" fontSize="5.2" fontWeight="700" fontFamily="system-ui, -apple-system, sans-serif">PDF</text>
      </svg>
    );
  }

  if (badgeKind === "pptx") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ flexShrink: 0, display: "block" }}>
        <path d="M5.5 2.5h8.2l4.8 4.8v14.2a1 1 0 0 1-1 1h-12a1 1 0 0 1-1-1v-18a1 1 0 0 1 1-1Z" fill="#d8542a" />
        <path d="M13.7 2.5v3.8a1 1 0 0 0 1 1h3.8l-4.8-4.8Z" fill="#f49f81" />
        <path d="M9.3 11.2h3.15c1.58 0 2.55.86 2.55 2.26 0 1.43-.97 2.3-2.55 2.3H10.9v2.54H9.3v-7.1Zm1.6 3.24h1.35c.72 0 1.12-.36 1.12-.98 0-.6-.4-.96-1.12-.96H10.9v1.94Z" fill="#ffffff" />
      </svg>
    );
  }

  if (badgeKind === "xlsx") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ flexShrink: 0, display: "block" }}>
        <path d="M5.5 2.5h8.2l4.8 4.8v14.2a1 1 0 0 1-1 1h-12a1 1 0 0 1-1-1v-18a1 1 0 0 1 1-1Z" fill="#1f8a55" />
        <path d="M13.7 2.5v3.8a1 1 0 0 0 1 1h3.8l-4.8-4.8Z" fill="#77cfa1" />
        <path d="M8.7 11.2h1.85l1.45 2.45 1.45-2.45h1.85l-2.32 3.52 2.45 3.58h-1.88L12 15.72l-1.55 2.58H8.57l2.45-3.58-2.32-3.52Z" fill="#ffffff" />
      </svg>
    );
  }

  if (badgeKind === "image") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ flexShrink: 0, display: "block" }}>
        <rect x="3" y="4" width="18" height="16" rx="2.5" fill="#7c5cdb" />
        <circle cx="8.5" cy="9.5" r="1.6" fill="#ffffff" />
        <path d="M5.5 17.5 10.2 12.6a1 1 0 0 1 1.44 0l2.16 2.25 1.7-1.7a1 1 0 0 1 1.42 0l2.58 2.65v1.7h-14Z" fill="#dcd3fa" />
      </svg>
    );
  }

  if (badgeKind === "notebook") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ flexShrink: 0, display: "block" }}>
        <path d="M5.5 2.5h8.2l4.8 4.8v14.2a1 1 0 0 1-1 1h-12a1 1 0 0 1-1-1v-18a1 1 0 0 1 1-1Z" fill="#e67e22" />
        <path d="M13.7 2.5v3.8a1 1 0 0 0 1 1h3.8l-4.8-4.8Z" fill="#f6be88" />
        <circle cx="12" cy="14.5" r="3.4" stroke="#ffffff" strokeWidth="1.6" />
        <circle cx="15.8" cy="10.8" r="1" fill="#ffffff" />
      </svg>
    );
  }

  if (badgeKind === "excalidraw") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ flexShrink: 0, display: "block" }}>
        <rect x="3" y="3" width="18" height="18" rx="4" fill="#6965db" />
        <path d="M7.5 15.5 15.2 7.8a1.2 1.2 0 0 1 1.7 1.7L9.2 17.2l-2.6.9.9-2.6Z" fill="#ffffff" />
      </svg>
    );
  }

  if (badgeKind === "code" || badgeKind === "markdown" || badgeKind === "html") {
    return getFileIcon(fileName, size);
  }

  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ flexShrink: 0, display: "block" }}>
      <path d="M5.5 2.5h8.2l4.8 4.8v14.2a1 1 0 0 1-1 1h-12a1 1 0 0 1-1-1v-18a1 1 0 0 1 1-1Z" fill="#64748b" />
      <path d="M13.7 2.5v3.8a1 1 0 0 0 1 1h3.8l-4.8-4.8Z" fill="#cbd5e1" />
      <path d="M8.5 12h7M8.5 15.2h5.2" stroke="#ffffff" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Colored square app icon used on ZCode-style MCP side-panel cards
 * (e.g. "documents / 已在侧栏打开 / [打开]").
 */
export function ZCodeMcpAppIcon({
  serverName,
  size = 38,
}: {
  serverName: string;
  size?: number;
}): ReactNode {
  const key = serverName.toLowerCase();

  if (key.includes("document") || key.includes("docx") || key.includes("word")) {
    return (
      <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true" style={{ flexShrink: 0, display: "block" }}>
        <rect width="40" height="40" rx="10" fill="#e8f1fd" />
        <path d="M12 8.5h11.2L29.5 14.8v16.7a1.5 1.5 0 0 1-1.5 1.5H12a1.5 1.5 0 0 1-1.5-1.5V10A1.5 1.5 0 0 1 12 8.5Z" fill="#2f7cf6" />
        <path d="M23.2 8.5v4.8a1.5 1.5 0 0 0 1.5 1.5h4.8l-6.3-6.3Z" fill="#89b8ff" />
        <path d="M14.5 19.5h11M14.5 23.5h11M14.5 27.5h7" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  }

  if (key.includes("pdf")) {
    return (
      <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true" style={{ flexShrink: 0, display: "block" }}>
        <rect width="40" height="40" rx="10" fill="#fdeceb" />
        <path d="M12 8.5h11.2L29.5 14.8v16.7a1.5 1.5 0 0 1-1.5 1.5H12a1.5 1.5 0 0 1-1.5-1.5V10A1.5 1.5 0 0 1 12 8.5Z" fill="#d93829" />
        <path d="M23.2 8.5v4.8a1.5 1.5 0 0 0 1.5 1.5h4.8l-6.3-6.3Z" fill="#f59b93" />
        <text x="20" y="25.5" textAnchor="middle" fill="#ffffff" fontSize="8" fontWeight="700" fontFamily="system-ui, -apple-system, sans-serif">PDF</text>
      </svg>
    );
  }

  if (key.includes("presentation") || key.includes("ppt") || key.includes("slide")) {
    return (
      <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true" style={{ flexShrink: 0, display: "block" }}>
        <rect width="40" height="40" rx="10" fill="#fef0e8" />
        <rect x="8.5" y="10.5" width="23" height="17" rx="2.5" fill="#d8542a" />
        <path d="M16 31h8M20 27.5V31" stroke="#d8542a" strokeWidth="2.2" strokeLinecap="round" />
        <path d="M13.5 16h13M13.5 20.5h8.5" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  }

  if (key.includes("excalidraw") || key.includes("diagram")) {
    return (
      <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true" style={{ flexShrink: 0, display: "block" }}>
        <rect width="40" height="40" rx="10" fill="#eeedfc" />
        <rect x="9" y="9" width="22" height="22" rx="5.5" fill="#6965db" />
        <path d="M14.5 24.5 23.5 15.5a1.5 1.5 0 0 1 2.12 2.12l-9 9-3.3 1.18 1.18-3.3Z" fill="#ffffff" />
      </svg>
    );
  }

  if (key.includes("jupyter") || key.includes("notebook")) {
    return (
      <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true" style={{ flexShrink: 0, display: "block" }}>
        <rect width="40" height="40" rx="10" fill="#fef2e6" />
        <circle cx="20" cy="20" r="9.5" stroke="#e67e22" strokeWidth="2.6" />
        <circle cx="27.5" cy="12.5" r="2.3" fill="#e67e22" />
        <circle cx="12.5" cy="27.5" r="1.8" fill="#94a3b8" />
      </svg>
    );
  }

  if (key.includes("photocraft") || key.includes("photo") || key.includes("image")) {
    return (
      <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true" style={{ flexShrink: 0, display: "block" }}>
        <rect width="40" height="40" rx="10" fill="#f2edfc" />
        <rect x="9" y="11" width="22" height="18" rx="3.5" fill="#7c5cdb" />
        <circle cx="15.5" cy="17" r="2" fill="#ffffff" />
        <path d="M11.5 26.5 17 20.8a1.2 1.2 0 0 1 1.72 0l2.8 2.9 2.2-2.2a1.2 1.2 0 0 1 1.7 0l3.08 3.2v1.8h-17Z" fill="#e2d9fb" />
      </svg>
    );
  }

  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true" style={{ flexShrink: 0, display: "block" }}>
      <rect width="40" height="40" rx="10" fill="#eef2f6" />
      <rect x="9" y="9" width="22" height="22" rx="5.5" fill="#475569" />
      <path d="M20 26v-5M17 14v-3M23 14v-3M25 14v4a5 5 0 0 1-5 5h0a5 5 0 0 1-5-5v-4Z" stroke="#ffffff" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
