import type { AssistantContentBlock, ToolResultMessage } from "./types";
import { resolveLocalFileLink, resolveLocalFilePath } from "./file-links";
import { getFileExt, isAudioPath, isImagePath, VIDEO_FILE_EXTENSIONS } from "./file-types";
import { extractZCodeFileCitations } from "./zcode-file-citations";
import { isApplyPatchToolName, isEditToolName, isWriteToolName } from "./tool-names";
import {
  applyPatchPreviewToFiles,
  applyPatchResultHasFailures,
  getApplyPatchAppliedFiles,
  getApplyPatchInputText,
  parseApplyPatchInput,
} from "./apply-patch";
import { EXT_TO_LANGUAGE } from "./file-languages";
import type { SplitDiffFile } from "./patch";

export interface WrittenFile {
  /** Resolved absolute path of a file this turn wrote. */
  filePath: string;
  /** A mention alone is only evidence when the file changed during this turn. */
  modifiedDuring?: readonly [number, number];
}

function isFileWritingToolName(toolName: string): boolean {
  return isWriteToolName(toolName) || isEditToolName(toolName);
}

function readToolPath(input: Record<string, unknown> | undefined): string | null {
  if (!input) return null;
  const value = input.file_path ?? input.path;
  return typeof value === "string" && value.length > 0 ? value : null;
}

function writtenPathsFromFiles(files: SplitDiffFile[] | null): string[] {
  if (!files) return [];
  // Deletes have no newPath — they are not files this turn wrote.
  return files
    .map((file) => file.newPath)
    .filter((filePath): filePath is string => typeof filePath === "string" && filePath.length > 0);
}

function collectApplyPatchDeletePaths(input: Record<string, unknown> | undefined, details: unknown): Set<string> {
  const deleted = new Set<string>();
  if (details && typeof details === "object" && !Array.isArray(details)) {
    const preview = (details as Record<string, unknown>).preview;
    if (preview && typeof preview === "object" && !Array.isArray(preview)) {
      const files = (preview as Record<string, unknown>).files;
      if (Array.isArray(files)) {
        for (const raw of files) {
          if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
          const entry = raw as { operation?: unknown; filePath?: unknown };
          if (entry.operation === "delete" && typeof entry.filePath === "string" && entry.filePath.length > 0) {
            deleted.add(entry.filePath);
          }
        }
      }
    }
  }
  for (const match of getApplyPatchInputText(input).matchAll(/^\*\*\* Delete File: (.+)$/gm)) {
    const filePath = (match[1] ?? "").trim();
    if (filePath) deleted.add(filePath);
  }
  return deleted;
}

/**
 * Collect the paths one apply_patch call actually wrote.
 *
 * Prefers `details.result.appliedFiles` (what landed, including rename
 * targets). Falls back to the applied-result preview, then the patch
 * document. Deletes are omitted — they are not files this turn wrote.
 * A returned failure with no `appliedFiles` writes nothing.
 */
function readApplyPatchPaths(input: Record<string, unknown> | undefined, result: ToolResultMessage | undefined): string[] {
  const details = result?.details;
  const deleted = collectApplyPatchDeletePaths(input, details);
  const applied = getApplyPatchAppliedFiles(details);
  if (applied) return applied.filter((filePath) => !deleted.has(filePath));
  if (applyPatchResultHasFailures(details)) return [];

  if (details && typeof details === "object" && !Array.isArray(details)) {
    const fromPreview = writtenPathsFromFiles(applyPatchPreviewToFiles((details as Record<string, unknown>).preview));
    if (fromPreview.length > 0) return fromPreview;
  }
  return writtenPathsFromFiles(parseApplyPatchInput(getApplyPatchInputText(input)));
}

/**
 * Collect the distinct files a single assistant turn actually wrote.
 *
 * Every entry is derived from a `write`/`edit`/`apply_patch` tool call whose
 * result arrived and did not error — never from the reply text. A path the
 * assistant merely mentions in prose is not evidence that any file was
 * touched, so it is not a source here; the tool call is the record of what
 * happened.
 *
 * Paths are resolved against `cwd`, deduped, and kept in first-seen order.
 */
export function extractTurnWrittenFiles(
  content: AssistantContentBlock[],
  toolResults: Map<string, ToolResultMessage> | undefined,
  cwd?: string,
): WrittenFile[] {
  const seen = new Set<string>();
  const writtenFiles: WrittenFile[] = [];

  for (const block of content) {
    if (block.type !== "toolCall") continue;
    if (!isFileWritingToolName(block.toolName) && !isApplyPatchToolName(block.toolName)) continue;

    const result = toolResults?.get(block.toolCallId);
    if (!result || result.isError) continue;

    const rawPaths = isApplyPatchToolName(block.toolName)
      ? readApplyPatchPaths(block.input, result)
      : [readToolPath(block.input)];

    for (const rawPath of rawPaths) {
      if (!rawPath) continue;

      // Tool arguments are filesystem paths, not hrefs: preserve characters such
      // as #, ?, and :digits that have special meaning in links and source refs.
      const filePath = resolveLocalFilePath(rawPath, cwd);
      if (!filePath) continue;

      if (seen.has(filePath)) continue;
      seen.add(filePath);
      writtenFiles.push({ filePath });
    }
  }

  return writtenFiles;
}

const MARKDOWN_LINK_RE = /(?:!\[\]|\[[^\]\n]+\])\(([^)\s]+(?:\s+[^)\n]*)?)\)/g;
const INLINE_CODE_PATH_RE = /`([^`\n]+)`/g;
// Common deliverables can be linked without a write record. Other formats
// can still qualify through a verified write or an in-turn modification.
const ARTIFACT_EXTENSIONS = new Set([
  "md", "mdx", "markdown", "txt", "docx", "doc", "pdf", "pptx", "ppt", "xlsx", "xls",
  "csv", "tsv", "html", "htm", "ipynb", "excalidraw", "pcraft", "vectorcraft", "drawcraft",
  "deckcraft", "designcraft", "scraft", "typ", "dxf", "odt", "ods", "odp", "xlsm", "xlsb",
  "rtf", "pages", "key", "numbers", "epub", "tex", "bib", "zip", "tar", "gz", "tgz",
  "7z", "rar", "bz2", "xz", "blend", "obj", "fbx", "stl", "glb", "gltf", "3mf", "step",
  "stp", "dwg", "psd", "ai", "fig", "sketch", "tiff", "tif", "heic", "exr", "mid", "midi",
  "srt", "vtt", "parquet", "geojson", "jsonl",
]);

export function isArtifactFilePath(path: string): boolean {
  const ext = getFileExt(path);
  return ARTIFACT_EXTENSIONS.has(ext) || VIDEO_FILE_EXTENSIONS.has(ext) || isAudioPath(path) || isImagePath(path);
}

// A written helper or a project change isn't an attachment unless delivered explicitly.
function isImplementationFile(path: string) {
  const ext = getFileExt(path);
  return (Object.hasOwn(EXT_TO_LANGUAGE, ext) && !isArtifactFilePath(path))
    || /\.(?:py[ciw]|command|sass|cc|cxx|m|conf|lock|log|tmp|temp|bak|map|json5|jsonc)$/i.test(path)
    || /(?:^|[\\/])(?:node_modules|\.git|\.next|\.tmp(?![\\/]plans[\\/])|__pycache__|\.cache|\.venv|\.env(?:\..*)?)(?:[\\/]|$)/i.test(path)
    || /(?:^|[\\/])(?:src|templates?|components?)[\\/].*\.html?$/i.test(path);
}

// Evaluate the path relative to the workspace so a project named "preview"
// doesn't suppress every legitimate delivery inside it.
function incidentalArtifact(path: string, cwd?: string) {
  const base = cwd?.replaceAll("\\", "/").replace(/\/$/, "");
  const normalized = path.replaceAll("\\", "/");
  const relative = base && normalized.startsWith(base + "/") ? normalized.slice(base.length + 1) : normalized;
  const name = relative.split("/").pop() ?? "";
  if (/(?:^|\/)(?:\.git|\.next|node_modules|__pycache__|\.cache|\.venv|tests?|__tests__|test-results|playwright-report|coverage|\.tmp|tmp|temp|frames?|thumbnails?|original-icons|dist|build)\//i.test(relative)) return true;
  if (/(?:^|\/)(?:docs|packages|apps|src|public|assets)\/.*\.(?:mdx?|txt|html?|svg|png|jpe?g)$/i.test(relative)) return true;
  if (/^(?:readme|changelog|agents|skill|license|contributing|lib\.typ|refs?\.bib)(?:\.|$)/i.test(name)) return true;
  if (/(?:^|[-_.])(?:password|credentials?|secret|api[-_]?key|sha(?:256|512)|密码|密钥)(?:[-_.]|$)/i.test(name)) return true;
  if (isImagePath(path) || VIDEO_FILE_EXTENSIONS.has(getFileExt(path))) {
    return /截图|截屏|屏幕快照|预览|验证|对比图|缩略图|screen[-_ ]?(?:shot|capture|recording)|preview|thumbnail|pi-clipboard|pi-codemode|(?:^|[\/_\-. ])(?:test|debug|snapshot|frame\d*|thumb|proof|qa)(?:[\/_\-. ]|$)/i.test(relative);
  }
  return /\.(?:dmg|exe|pkg|msi|deb|rpm|tgz|whl|apk|ipa|bib)$/i.test(name);
}

function hasFileExtension(filePath: string): boolean {
  const base = filePath.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 && dot < base.length - 1;
}

/** Only final-answer references nominate deliverables. Tool history can
 * corroborate a reference but never contributes cards on its own. */
export function collectTurnDisplayFiles(
  content: AssistantContentBlock[],
  toolResults: Map<string, ToolResultMessage> | undefined,
  answerText: string | null | undefined,
  cwd?: string,
  answerTurn?: { start?: number; end?: number },
): WrittenFile[] {
  if (!answerText) return [];
  const written = new Set(extractTurnWrittenFiles(content, toolResults, cwd).map(f => f.filePath));
  const seen = new Set<string>();
  const result: WrittenFile[] = [];
  const explicit = new Set<string>();
  const sources = new Set<string>();

  const pushPath = (rawPath: string | null, fromHref = false, mentioned = false) => {
    if (!rawPath) return;
    const resolved = fromHref
      ? resolveLocalFileLink(rawPath, cwd)?.path ?? null
      : resolveLocalFilePath(rawPath, cwd);
    if (!resolved || !hasFileExtension(resolved)) return;
    if (seen.has(resolved)) return;
    const delivered = explicit.has(resolved);
    const plan = /[/\\]\.tmp[/\\]plans[/\\]/.test(resolved);
    if (!plan && !delivered && (isImplementationFile(resolved) || incidentalArtifact(resolved, cwd))) return;
    const otherFormat = !explicit.has(resolved) && !isArtifactFilePath(resolved);
    // Explicit deliveries take precedence over references to helper scripts.
    if (otherFormat && (explicit.size || !/^[a-z0-9]*[a-z][a-z0-9_-]*$/i.test(getFileExt(resolved)))) return;
    // An ordinary link can refer to an input or an existing project file.
    const timedReference = !delivered && !plan && answerTurn?.start != null && answerTurn.end != null;
    if ((mentioned || otherFormat || timedReference) && !written.has(resolved)) {
      if (answerTurn?.start == null || answerTurn.end == null) return;
      result.push({ filePath: resolved, modifiedDuring: [answerTurn.start, answerTurn.end] });
    } else result.push({ filePath: resolved });
    seen.add(resolved);
  };

  for (const citation of extractZCodeFileCitations(answerText)) {
    if (citation.purpose === "source") {
      const source = resolveLocalFilePath(citation.path, cwd);
      if (source) sources.add(source);
      continue;
    }
    if (citation.purpose === "output") {
      const path = resolveLocalFilePath(citation.path, cwd);
      if (path) explicit.add(path);
    }
    pushPath(citation.path, false);
  }

  // Code examples are not file deliveries.
  const prose = answerText.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[ \t]*$|(?![\s\S]))/gm, "");
  const links = prose.replace(INLINE_CODE_PATH_RE, "");
  MARKDOWN_LINK_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MARKDOWN_LINK_RE.exec(links)) !== null) {
    let href = (match[1] ?? "").trim();
    // Strip optional markdown link title: `[a](file.docx "title")`
    if (href.startsWith("<") && href.includes(">")) {
      href = href.slice(1, href.indexOf(">"));
    } else {
      const spaceIdx = href.search(/\s+["'(]/);
      if (spaceIdx > 0) href = href.slice(0, spaceIdx);
    }
    if (!href || href.startsWith("#") || /^[a-z][a-z0-9+.-]*:/i.test(href) && !/^file:/i.test(href)) {
      continue;
    }
    pushPath(href, true);
  }

  // If this turn ran any successful tool (e.g. a bash script producing a .docx/.pdf),
  // also surface local output artifact paths cited in inline backticks like `/path/report.docx`.
  const ranSuccessfulTool = content.some((b) => {
    if (b.type !== "toolCall") return false;
    const tr = toolResults?.get(b.toolCallId);
    return Boolean(tr && !tr.isError);
  });
  if (ranSuccessfulTool) {
    INLINE_CODE_PATH_RE.lastIndex = 0;
    let codeMatch: RegExpExecArray | null;
    while ((codeMatch = INLINE_CODE_PATH_RE.exec(prose)) !== null) {
      const candidate = (codeMatch[1] ?? "").trim();
      if (!candidate || /[*?[\]]/.test(candidate)) continue;
      if (/[|;$<>]/.test(candidate) || /\s--?[a-z]|^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) continue;
      pushPath(candidate, false, true);
    }
  }

  const hasRenderedDocument = result.some(file => !sources.has(file.filePath) && /\.(?:pdf|docx|pptx)$/i.test(file.filePath));
  return result.filter(({ filePath }) => explicit.has(filePath) || (!sources.has(filePath)
    && !(hasRenderedDocument && /\.(?:typ|tex)$/i.test(filePath))));
}
