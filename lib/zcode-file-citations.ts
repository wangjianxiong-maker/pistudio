import { getFileName } from "./file-paths";

export interface ZCodeFileCitation {
  path: string;
  purpose?: string;
  artifactKind?: string;
  label?: string;
  bracketLabel?: string;
  pageNumber?: number;
  slideNumber?: number;
  sheet?: string;
  range?: string;
}

const DIRECTIVE_NAME = "zcode-file-citation";
const GLOB_CHAR_RE = /[*?[\]]/;

interface ParsedDirective {
  citation: ZCodeFileCitation;
  endIndex: number;
}

function parsePositiveInt(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  if (!/^\d+$/.test(raw)) return undefined;
  const n = Number.parseInt(raw, 10);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

function parseAttributes(body: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  let i = 0;
  const len = body.length;

  while (i < len) {
    while (i < len && /\s/.test(body[i])) i += 1;
    if (i >= len) break;

    const keyStart = i;
    while (i < len && /[A-Za-z0-9_-]/.test(body[i])) i += 1;
    const key = body.slice(keyStart, i);
    if (!key) {
      i += 1;
      continue;
    }

    while (i < len && /\s/.test(body[i])) i += 1;
    if (body[i] !== "=") {
      attrs[key] = "true";
      continue;
    }
    i += 1; // skip '='
    while (i < len && /\s/.test(body[i])) i += 1;
    if (i >= len) break;

    const quote = body[i];
    if (quote === "\"" || quote === "'") {
      i += 1;
      let value = "";
      while (i < len && body[i] !== quote) {
        if (body[i] === "\\" && i + 1 < len && (body[i + 1] === quote || body[i + 1] === "\\")) {
          value += body[i + 1];
          i += 2;
          continue;
        }
        value += body[i];
        i += 1;
      }
      if (i < len && body[i] === quote) i += 1;
      attrs[key] = value;
    } else {
      const valStart = i;
      while (i < len && !/\s/.test(body[i])) i += 1;
      attrs[key] = body.slice(valStart, i);
    }
  }

  return attrs;
}

/**
 * Try to parse a `:zcode-file-citation{...}` or `::zcode-file-citation{...}` directive
 * starting at `startIndex` (which points at the first `:`).
 */
function parseDirectiveAt(markdown: string, startIndex: number): ParsedDirective | null {
  const len = markdown.length;
  let i = startIndex;
  if (markdown[i] !== ":") return null;
  i += 1;
  if (i < len && markdown[i] === ":") i += 1;

  if (!markdown.startsWith(DIRECTIVE_NAME, i)) return null;
  i += DIRECTIVE_NAME.length;

  // Optional `[label]` immediately following directive name.
  let bracketLabel: string | undefined;
  if (markdown[i] === "[") {
    const closeBracket = markdown.indexOf("]", i + 1);
    const nextNewline = markdown.indexOf("\n", i + 1);
    if (closeBracket === -1 || (nextNewline !== -1 && nextNewline < closeBracket)) {
      return null;
    }
    bracketLabel = markdown.slice(i + 1, closeBracket).trim() || undefined;
    i = closeBracket + 1;
  }

  if (markdown[i] !== "{") return null;
  i += 1;

  // Scan until matching unquoted `}` on the same line.
  const bodyStart = i;
  let activeQuote: string | null = null;
  let foundClose = false;
  while (i < len) {
    const ch = markdown[i];
    if (ch === "\n" || ch === "\r") return null;
    if (activeQuote) {
      if (ch === "\\" && i + 1 < len) {
        i += 2;
        continue;
      }
      if (ch === activeQuote) activeQuote = null;
      i += 1;
      continue;
    }
    if (ch === "\"" || ch === "'") {
      activeQuote = ch;
      i += 1;
      continue;
    }
    if (ch === "}") {
      foundClose = true;
      break;
    }
    i += 1;
  }

  if (!foundClose) return null;

  const body = markdown.slice(bodyStart, i);
  const attrs = parseAttributes(body);
  const rawPath = (attrs.path ?? "").trim();
  if (!rawPath || GLOB_CHAR_RE.test(rawPath)) return null;

  const slideNumber = parsePositiveInt(attrs.slide_number);
  const pageNumber = parsePositiveInt(attrs.page_number) ?? slideNumber;
  const citation: ZCodeFileCitation = {
    path: rawPath,
    purpose: attrs.purpose?.trim() || undefined,
    artifactKind: attrs.artifact_kind?.trim() || undefined,
    label: (attrs.label ?? attrs.title ?? attrs.name)?.trim() || undefined,
    bracketLabel,
    pageNumber,
    slideNumber,
    sheet: attrs.sheet?.trim() || undefined,
    range: attrs.range?.trim() || undefined,
  };

  return { citation, endIndex: i + 1 };
}

function encodePathSegments(filePath: string): string {
  return filePath
    .split("/")
    .map((segment) =>
      encodeURIComponent(segment)
        .replace(/\(/g, "%28")
        .replace(/\)/g, "%29"),
    )
    .join("/");
}

/**
 * Encode a filesystem path (and optional page number) as a Markdown href that
 * `resolveLocalFileLink` decodes back to the exact original path.
 */
export function encodeCitationHref(rawPath: string, pageNumber?: number): string {
  const isWinDrive = /^[A-Za-z]:[\\/]/.test(rawPath);
  const isUnc = rawPath.startsWith("\\\\") || rawPath.startsWith("//");
  const normalized = (isWinDrive || isUnc) ? rawPath.replace(/\\/g, "/") : rawPath;

  let href: string;
  if (isWinDrive) {
    const drive = normalized.slice(0, 2);
    const rest = normalized.slice(2).replace(/^\/+/, "");
    href = `file:///${drive}/${encodePathSegments(rest)}`;
  } else if (isUnc) {
    const withoutSlashes = normalized.replace(/^\/+/, "");
    href = `file://${encodePathSegments(withoutSlashes)}`;
  } else if (normalized.startsWith("/")) {
    href = `file://${encodePathSegments(normalized)}`;
  } else {
    href = encodePathSegments(normalized);
  }

  if (pageNumber && pageNumber > 0) {
    href += `#page=${pageNumber}`;
  }
  return href;
}

function formatCitationLabel(citation: ZCodeFileCitation): string {
  if (citation.bracketLabel) return citation.bracketLabel;

  const fileName = getFileName(citation.path) || citation.path;
  const extras: string[] = [];

  if (citation.slideNumber) {
    extras.push(`第 ${citation.slideNumber} 页`);
  } else if (citation.pageNumber) {
    extras.push(`第 ${citation.pageNumber} 页`);
  }

  if (citation.sheet && citation.range) {
    extras.push(`${citation.sheet}!${citation.range}`);
  } else if (citation.sheet) {
    extras.push(citation.sheet);
  } else if (citation.range) {
    extras.push(citation.range);
  }

  if (citation.label && citation.label !== fileName) {
    extras.push(citation.label);
  }

  return extras.length > 0 ? `${fileName} · ${extras.join(" · ")}` : fileName;
}

function escapeMarkdownLinkLabel(label: string): string {
  return label.replace(/\\/g, "\\\\").replace(/\[/g, "\\[").replace(/\]/g, "\\]");
}

/**
 * Scan markdown outside fenced code blocks and inline backtick code spans,
 * invoking `onDirective` for each valid `::zcode-file-citation{...}` occurrence.
 */
function scanMarkdownCitations(
  markdown: string,
  onDirective: (matchStart: number, matchEnd: number, citation: ZCodeFileCitation) => void,
): void {
  if (!markdown.includes(DIRECTIVE_NAME)) return;

  const len = markdown.length;
  let i = 0;
  let atLineStart = true;
  let fenceChar: "`" | "~" | null = null;
  let fenceLen = 0;

  while (i < len) {
    if (atLineStart) {
      let indent = 0;
      while (i + indent < len && indent < 3 && markdown[i + indent] === " ") indent += 1;
      const ch = markdown[i + indent];
      if (ch === "`" || ch === "~") {
        let count = 0;
        while (i + indent + count < len && markdown[i + indent + count] === ch) count += 1;
        if (count >= 3) {
          const lineEnd = markdown.indexOf("\n", i + indent + count);
          const restOfLine = markdown.slice(i + indent + count, lineEnd === -1 ? len : lineEnd);
          if (!fenceChar) {
            if (ch !== "`" || !restOfLine.includes("`")) {
              fenceChar = ch;
              fenceLen = count;
              i = lineEnd === -1 ? len : lineEnd + 1;
              atLineStart = true;
              continue;
            }
          } else if (ch === fenceChar && count >= fenceLen && /^[ \t\r]*$/.test(restOfLine)) {
            fenceChar = null;
            fenceLen = 0;
            i = lineEnd === -1 ? len : lineEnd + 1;
            atLineStart = true;
            continue;
          }
        }
      }
      if (fenceChar) {
        const lineEnd = markdown.indexOf("\n", i);
        i = lineEnd === -1 ? len : lineEnd + 1;
        atLineStart = true;
        continue;
      }
    }

    const ch = markdown[i];

    // Skip inline code spans (`` `...` ``, `` ``...`` ``, etc.).
    if (ch === "`") {
      let tickCount = 0;
      while (i + tickCount < len && markdown[i + tickCount] === "`") tickCount += 1;
      const ticks = markdown.slice(i, i + tickCount);
      let searchFrom = i + tickCount;
      let closingIndex = -1;
      while (searchFrom < len) {
        const idx = markdown.indexOf(ticks, searchFrom);
        if (idx === -1) break;
        const beforeOk = idx === 0 || markdown[idx - 1] !== "`";
        const afterOk = idx + tickCount >= len || markdown[idx + tickCount] !== "`";
        if (beforeOk && afterOk) {
          closingIndex = idx;
          break;
        }
        searchFrom = idx + 1;
      }
      if (closingIndex !== -1) {
        i = closingIndex + tickCount;
        atLineStart = false;
        continue;
      }
      i += tickCount;
      atLineStart = false;
      continue;
    }

    if (ch === ":") {
      // Avoid matching in the middle of `:::` (3+ colons)
      const prevChar = i > 0 ? markdown[i - 1] : "";
      if (prevChar !== ":") {
        const parsed = parseDirectiveAt(markdown, i);
        if (parsed) {
          onDirective(i, parsed.endIndex, parsed.citation);
          i = parsed.endIndex;
          atLineStart = false;
          continue;
        }
      }
    }

    atLineStart = ch === "\n";
    i += 1;
  }
}

/**
 * Extract all `::zcode-file-citation{...}` directives outside code blocks/spans.
 */
export function extractZCodeFileCitations(markdown: string): ZCodeFileCitation[] {
  const results: ZCodeFileCitation[] = [];
  scanMarkdownCitations(markdown, (_start, _end, citation) => {
    results.push(citation);
  });
  return results;
}

/**
 * Rewrite `::zcode-file-citation{...}` directives into standard Markdown local
 * file links so `MarkdownBody` renders them as clickable ZCode file links.
 */
export function normalizeZCodeFileCitations(markdown: string): string {
  if (!markdown.includes(DIRECTIVE_NAME)) return markdown;

  let out = "";
  let lastIndex = 0;
  let changed = false;

  scanMarkdownCitations(markdown, (start, end, citation) => {
    changed = true;
    out += markdown.slice(lastIndex, start);
    const label = escapeMarkdownLinkLabel(formatCitationLabel(citation));
    const href = encodeCitationHref(citation.path, citation.pageNumber);
    out += `[${label}](${href})`;
    lastIndex = end;
  });

  if (!changed) return markdown;
  out += markdown.slice(lastIndex);
  return out;
}
