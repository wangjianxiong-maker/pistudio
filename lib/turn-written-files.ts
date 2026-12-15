import type { AssistantContentBlock, ToolResultMessage } from "./types";
import { resolveLocalFileLink, resolveLocalFilePath } from "./file-links";
import { extractZCodeFileCitations } from "./zcode-file-citations";
import { isApplyPatchToolName, isEditToolName, isWriteToolName } from "./tool-names";
import {
  applyPatchPreviewToFiles,
  applyPatchResultHasFailures,
  getApplyPatchAppliedFiles,
  getApplyPatchInputText,
  parseApplyPatchInput,
} from "./apply-patch";
import type { SplitDiffFile } from "./patch";

export interface WrittenFile {
  /** Resolved absolute path of a file this turn wrote. */
  filePath: string;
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

const MCP_ARTIFACT_TOOL_RE = /(?:^|__|\.)(?:open_document|create_document|open_diagram|create_diagram|open_editor|save_diagram|export_|render_)/i;
const MARKDOWN_LINK_RE = /\[[^\]\n]+\]\(([^)\s]+(?:\s+[^)\n]*)?)\)/g;
const INLINE_CODE_PATH_RE = /`([^`\n]+)`/g;
const ARTIFACT_FILE_EXT_RE = /\.(?:docx|doc|pdf|pptx|ppt|xlsx|xls|csv|png|jpg|jpeg|webp|svg|gif|html|htm|ipynb|excalidraw|pcraft|vectorcraft|drawcraft|deckcraft|designcraft|scraft|typ|dxf|odt|ods|xlsm|xlsb|rtf)$/i;

function readMcpArtifactPath(input: Record<string, unknown> | undefined): string | null {
  if (!input) return null;
  for (const key of ["path", "filePath", "file_path", "outputPath", "output_path", "file", "documentPath", "document_path"]) {
    const val = input[key];
    if (typeof val === "string" && val.trim().length > 0) return val.trim();
  }
  return null;
}

function hasFileExtension(filePath: string): boolean {
  const base = filePath.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 && dot < base.length - 1;
}

/**
 * Collects files to display as ZCode-style bottom file cards for a completed turn:
 * 1. Files written/edited by `write`/`edit`/`apply_patch` (`extractTurnWrittenFiles`).
 * 2. Files opened/created by successful MCP document/canvas tools (e.g. `documents:open_document`,
 *    which commonly accompany files generated via bash/python/node scripts).
 * 3. Local file links with an extension explicitly linked in the final answer markdown.
 */
export function collectTurnDisplayFiles(
  content: AssistantContentBlock[],
  toolResults: Map<string, ToolResultMessage> | undefined,
  answerText: string | null | undefined,
  cwd?: string,
): WrittenFile[] {
  const base = extractTurnWrittenFiles(content, toolResults, cwd);
  const seen = new Set(base.map((f) => f.filePath));
  const result: WrittenFile[] = [...base];

  const pushPath = (rawPath: string | null, fromHref = false) => {
    if (!rawPath) return;
    const resolved = fromHref
      ? resolveLocalFileLink(rawPath, cwd)?.path ?? null
      : resolveLocalFilePath(rawPath, cwd);
    if (!resolved || !hasFileExtension(resolved) || seen.has(resolved)) return;
    seen.add(resolved);
    result.push({ filePath: resolved });
  };

  for (const block of content) {
    if (block.type !== "toolCall") continue;
    if (!MCP_ARTIFACT_TOOL_RE.test(block.toolName)) continue;
    const tr = toolResults?.get(block.toolCallId);
    if (!tr || tr.isError) continue;
    pushPath(readMcpArtifactPath(block.input), false);
  }

  if (answerText) {
    for (const citation of extractZCodeFileCitations(answerText)) {
      if (citation.purpose === "source") continue;
      pushPath(citation.path, false);
    }

    MARKDOWN_LINK_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = MARKDOWN_LINK_RE.exec(answerText)) !== null) {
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
      while ((codeMatch = INLINE_CODE_PATH_RE.exec(answerText)) !== null) {
        const candidate = (codeMatch[1] ?? "").trim();
        if (!candidate || /[*?[\]]/.test(candidate)) continue;
        if (candidate.includes(" ") && !candidate.startsWith("/") && !candidate.startsWith("~/")) continue;
        if (!ARTIFACT_FILE_EXT_RE.test(candidate)) continue;
        pushPath(candidate, false);
      }
    }
  }

  return result;
}
