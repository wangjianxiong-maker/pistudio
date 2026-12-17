"use client";

import type { ReactNode } from "react";
import { getFileIcon, languageFileIcon } from "./FileIcons";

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
  if (ext === "md" || ext === "mdx" || ext === "markdown") {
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

/** Only the final output cards opt in to full-color file badges. */
export function ZCodeFileBadgeIcon({
  fileName,
  size = 20,
  colored = false,
}: {
  fileName: string;
  size?: number;
  colored?: boolean;
}): ReactNode {
  if (!colored) return getFileIcon(fileName, size);
  const { badgeKind } = getFileTypeMeta(fileName);

  const language = languageFileIcon(fileName, size);
  if (language) return language;

  const { color, glyph } = documentIcons[badgeKind];
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true"
      style={{ flexShrink: 0, display: "block" }}>
      <path fill={color} d="M5 1.5h9L20.5 8v12a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 20V4A2.5 2.5 0 0 1 5 1.5Z" />
      <path fill="white" fillOpacity=".48" d="M14 1.5V6a2 2 0 0 0 2 2h4.5Z" />
      <g stroke="white" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">{glyph}</g>
    </svg>
  );
}

const documentIcons = {
  generic: { color: "#429df5", glyph: <path d="M7 10h9M7 14h9M7 18h5" /> },
  docx: { color: "#357bf6", glyph: <path d="m6 10 2.6 8 2.9-6.5 2.9 6.5 2.6-8" /> },
  pdf: { color: "#f55569", glyph: <path strokeWidth="1.5" d="M5 17v-6h1.4a1.6 1.6 0 1 1 0 3.2H5M10 11v6h1q2.3 0 2.3-3t-2.3-3ZM15.6 17v-6h2.8m-2.8 3h2.2" /> },
  pptx: { color: "#ff8148", glyph: <path d="M9 18v-8h3.5a2.5 2.5 0 0 1 0 5H9" /> },
  xlsx: { color: "#18b684", glyph: <path d="m8 10 7 8m0-8-7 8" /> },
  image: { color: "#966bf5", glyph: <><circle cx="8" cy="10.5" r="1.5" fill="white" stroke="none" /><path d="m6 18 4-4 2 2 3-4 2 3" /></> },
  audio: { color: "#ed64aa", glyph: <><path d="M10 17V10l6-1v6" /><path fill="white" d="M10 17a1.5 1.3 0 1 1-3 0 1.5 1.3 0 1 1 3 0m6-2a1.5 1.3 0 1 1-3 0 1.5 1.3 0 1 1 3 0" /></> },
  video: { color: "#7766f3", glyph: <path fill="white" d="M9 10v8l6.5-4Z" /> },
  archive: { color: "#eaa12f", glyph: <path d="M10 5h2m-1 3h2m-3 3h2m-2 3h3v4h-3z" /> },
  notebook: { color: "#fc9342", glyph: <ellipse cx="11.5" cy="14" rx="5" ry="3.5" /> },
  excalidraw: { color: "#8868eb", glyph: <path d="m7 18 1-3 6-6 2 2-6 6Z" /> },
  code: { color: "#16afbd", glyph: <path d="m9 11-3 3 3 3m5-6 3 3-3 3" /> },
  html: { color: "#ff8148", glyph: <path d="m9 11-3 3 3 3m5-6 3 3-3 3" /> },
  markdown: { color: "#16afbd", glyph: <path d="M7 17v-6l4 4 4-4v6" /> },
} satisfies Record<FileTypeMeta["badgeKind"], { color: string; glyph: ReactNode }>;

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
