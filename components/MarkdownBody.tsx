"use client";

import { createContext, Fragment, memo, useContext, useMemo, useState, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import ReactMarkdown, { type Components, type ExtraProps } from "react-markdown";
import type { Element, Root } from "hast";
import { useI18n } from "@/hooks/useI18n";
import { useStreamInk } from "@/hooks/useStreamInk";
import { copyText } from "@/lib/clipboard";
import { resolveLocalFileHref, resolveLocalFileLink, resolveLocalFilePath, shouldOpenLocalFileInApp, type FileLinkTarget } from "@/lib/file-links";
import { encodeFilePathForApi, getFileName } from "@/lib/file-paths";
import { isAudioPath, isVideoPath } from "@/lib/file-types";
import { ZCodeFileBadgeIcon } from "./ZCodeFileIcon";
import { isExternalMarkdownHref, jumpToMarkdownFragment, markdownAppUrlTransform, markdownDocumentRehypePlugins, markdownRehypePlugins, markdownRemarkPlugins, markdownTextLayoutRemarkPlugins, markdownUrlTransform, markdownUserRemarkPlugins, normalizeDisplayMath } from "@/lib/markdown";
import { normalizeZCodeFileCitations } from "@/lib/zcode-file-citations";
import { parseFenceBlock, splitMarkdownBlocks } from "@/lib/markdown-blocks";
import { isPlantUmlLang } from "@/lib/plantuml";
import { isArtifactFilePath } from "@/lib/turn-written-files";
import { AnswerFiles, useAnswerFile } from "./answer-files";
import { ImagePreview } from "./ImagePreview";
import { MermaidBlock, CodeBlock } from "./MermaidBlock";
import { PlantUmlBlock } from "./PlantUmlBlock";
import { SvgBlock } from "./SvgBlock";

const MarkdownLinkContext = createContext(false);


interface MarkdownBodyProps {
  leadingContent?: ReactNode;
  children: string;
  className?: string;
  isStreaming?: boolean;
  cwd?: string;
  onOpenFile?: (filePath: string, target?: FileLinkTarget) => void;
  /** A document reader's own links: relative paths and `#headings` stay in the reader. */
  onNavigateLink?: (href: string) => void;
  /** Text the user typed: every line ending is a line break and raw HTML shows as text, as in pi's TUI. */
  keepLineBreaks?: boolean;
  /** An extension's custom message: keepLineBreaks, plus each paragraph line's indent, as in pi's TUI. */
  keepTextLayout?: boolean;
}

function MarkdownImage({
  src,
  alt,
  cwd,
  ...props
}: ComponentProps<"img"> & ExtraProps & { cwd?: string }) {
  const insideLink = useContext(MarkdownLinkContext);
  const answer = useContext(AnswerFiles);
  delete props.node;
  const href = typeof src === "string" ? src : undefined;
  const filePath = href ? resolveLocalFileHref(href, cwd) : null;
  const mediaSrc = filePath
    ? `/api/files/${encodeFilePathForApi(filePath)}?type=read`
    : href;
  // `![](take.wav)` is how a model shows a sound or clip it made, and an <img>
  // cannot play it. The file API already streams both with range requests.
  const mediaPath = filePath ?? href?.split(/[?#]/, 1)[0] ?? "";
  const label = alt?.trim() ? alt : undefined;
  const duplicate = !insideLink && filePath && answer?.outputs?.has(filePath) && !isAudioPath(mediaPath) && !isVideoPath(mediaPath);
  const { meta } = useAnswerFile(duplicate ? null : filePath, answer?.cwd);
  if (duplicate) return null;
  if (filePath && answer && !meta) return label ?? null;
  if (isAudioPath(mediaPath)) {
    return <audio controls preload="metadata" src={mediaSrc} aria-label={label} />;
  }
  if (isVideoPath(mediaPath)) {
    return <video controls playsInline preload="metadata" src={mediaSrc} aria-label={label} />;
  }
  // Dynamic local paths are served directly by the file API.
  // eslint-disable-next-line @next/next/no-img-element
  const image = <img src={mediaSrc} alt={alt ?? ""} loading="lazy" {...props} />;
  if (!mediaSrc || insideLink) return image;
  return (
    <ImagePreview src={mediaSrc} alt={alt ?? ""} className="markdown-image">
      {image}
    </ImagePreview>
  );
}

/**
 * A display formula with a Copy button for its LaTeX, as code fences have
 * (#1380). The button sits outside KaTeX's scroller, so it stays put while a
 * wide formula scrolls; it shows on hover where there is one (app/globals.css).
 */
function MathDisplay({ source, children }: { source: string; children: ReactNode }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const copy = () => {
    // A refused copy is silent: no "Copied", and the rejection is handled
    // so it never surfaces as an unhandled one (lib/clipboard.ts).
    copyText(source).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }, () => {});
  };
  return (
    <div className="markdown-math-display" dir="ltr">
      {children}
      <button type="button" onClick={copy} className="markdown-code-action markdown-math-copy">
        {copied ? t("i18n.copied") : t("i18n.copy")}
      </button>
    </div>
  );
}

// Each block keeps the browser's first-strong rule (`dir="auto"`, or the CSS
// `unicode-bidi: plaintext` on prose): code, formulas and bare URLs stay LTR
// and, as isolates, never decide the surrounding text's direction.
function markdownDirectionPlugin() {
  return (tree: Root): void => {
    const visit = (parent: Root | Element): void => {
      for (const child of parent.children) {
        if (child.type !== "element") continue;
        const { tagName, properties } = child;
        if (tagName === "span" && Array.isArray(properties.className) && properties.className.includes("katex")) {
          properties.dir = "ltr";
          continue;
        }
        visit(child);
        if (properties.dir != null) continue;
        if (tagName === "ol" || tagName === "ul" || tagName === "blockquote" || tagName === "table") {
          properties.dir = "auto";
        } else if (isBareUrlLink(child)) {
          properties.dir = "ltr";
        }
      }
    };
    visit(tree);
  };
}

function isBareUrlLink({ tagName, children }: Element): boolean {
  if (tagName !== "a" || children.length !== 1) return false;
  const label = children[0];
  return label.type === "text" && /^(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S+$/i.test(label.value);
}

const markdownBidiRehypePlugins = [...(markdownRehypePlugins ?? []), markdownDirectionPlugin];
const markdownBidiDocumentRehypePlugins = [...(markdownDocumentRehypePlugins ?? []), markdownDirectionPlugin];

interface MarkdownBlockProps {
  markdown: string;
  remarkPlugins: typeof markdownRemarkPlugins;
  urlTransform: typeof markdownUrlTransform;
  rehypePlugins: typeof markdownRehypePlugins;
  components: Components;
}

/** One parse; skipped while its text and renderers stay the same. */
const MarkdownBlock = memo(function MarkdownBlock({ markdown, remarkPlugins, urlTransform, rehypePlugins, components }: MarkdownBlockProps) {
  return (
    <ReactMarkdown
      remarkPlugins={remarkPlugins}
      rehypePlugins={rehypePlugins}
      urlTransform={urlTransform}
      components={components}
    >
      {markdown}
    </ReactMarkdown>
  );
});

const INLINE_ANY_FILE_EXT_RE = /\.[A-Za-z0-9]{1,10}$/;
const INLINE_COMMAND_NOISE_RE = /(?:&&|\|\||[|;$<>]|\s--?[a-zA-Z])/;
const INLINE_GLOB_CHAR_RE = /[*?[\]]/;

function resolveInlineCodeFilePath(raw: string, cwd?: string, outputs?: ReadonlySet<string>): string | null {
  const text = raw.trim();
  if (!text || text.length > 320 || text.includes("\n")) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return null;
  if (INLINE_COMMAND_NOISE_RE.test(text)) return null;
  if (INLINE_GLOB_CHAR_RE.test(text)) return null;

  const isAbsoluteLike = text.startsWith("/") || text.startsWith("~/") || /^[A-Za-z]:[\\/]/.test(text);
  if (isAbsoluteLike) {
    if (!INLINE_ANY_FILE_EXT_RE.test(text)) return null;
    // Reject obvious CLI flags or API routes like `/api/sessions/foo.json`
    if (text.startsWith("/api/")) return null;
    return resolveLocalFilePath(text, cwd);
  }

  if (!cwd) return null;
  const path = resolveLocalFilePath(text, cwd);
  return path && (outputs?.has(path) || isArtifactFilePath(text)) ? path : null;
}

// Only chat replies opt in. Markdown documents have their own navigation policy.
function AnswerLink({ path, open, children, fallback }: {
  path: string; open: () => void; children: ReactNode; fallback: ReactNode;
}) {
  const answer = useContext(AnswerFiles);
  const { meta, refresh } = useAnswerFile(path, answer?.cwd);
  if (!answer) return children;
  if (!meta) return fallback;
  return (
    <button type="button" className="uwork-inline-file-link" onClick={async () => {
      if (await refresh()) open();
    }}>
      <span className="uwork-inline-file-link-icon" aria-hidden="true">
        <ZCodeFileBadgeIcon fileName={getFileName(path)} size={15} />
      </span>
      <span>{children}</span>
    </button>
  );
}

function InlineCodeView({
  raw,
  cwd,
  onOpenFile,
  children,
  ...props
}: ComponentProps<"code"> & ExtraProps & {
  raw: string;
  cwd?: string;
  onOpenFile?: (filePath: string, target?: FileLinkTarget) => void;
}) {
  const insideLink = useContext(MarkdownLinkContext);
  delete props.node;
  const answer = useContext(AnswerFiles);
  const resolvedPath = !insideLink && onOpenFile ? resolveInlineCodeFilePath(raw, cwd, answer?.outputs) : null;
  if (resolvedPath && onOpenFile) {
    const fileName = getFileName(resolvedPath);
    if (answer) return <AnswerLink path={resolvedPath} open={() => onOpenFile(resolvedPath)} fallback={raw}>{fileName}</AnswerLink>;
    return (
      <button
        type="button"
        className="uwork-inline-file-link"
        title={resolvedPath}
        onClick={() => onOpenFile(resolvedPath)}
      >
        <span className="uwork-inline-file-link-icon" aria-hidden="true">
          <ZCodeFileBadgeIcon fileName={fileName} size={15} />
        </span>
        <span>{fileName}</span>
      </button>
    );
  }
  return (
    <code
      className="markdown-inline-code"
      dir="ltr"
      {...props}
    >
      {children}
    </code>
  );
}

/** A fenced block: a diagram's block for mermaid, svg and plantuml, else a code block. */
function renderFence(lang: string, code: string, isStreaming: boolean | undefined) {
  if (lang === "mermaid") return <MermaidBlock code={code} isStreaming={isStreaming} defaultPreview />;
  if (lang === "svg") return <SvgBlock code={code} isStreaming={isStreaming} />;
  if (isPlantUmlLang(lang)) return <PlantUmlBlock code={code} lang={lang} isStreaming={isStreaming} />;
  return <CodeBlock code={code} lang={lang} isStreaming={isStreaming} />;
}

export const MarkdownBody = memo(function MarkdownBody({ children, leadingContent, className, isStreaming, cwd, onOpenFile, onNavigateLink, keepLineBreaks, keepTextLayout }: MarkdownBodyProps) {
  const answer = useContext(AnswerFiles);
  const normalizedMarkdown = useMemo(() => {
    const withCitations = !keepLineBreaks && !keepTextLayout
      ? normalizeZCodeFileCitations(children)
      : children;
    return normalizeDisplayMath(withCitations);
  }, [children, keepLineBreaks, keepTextLayout]);
  // A streaming reply grows by a few characters per chunk; parsing all of it
  // each time made a long reply quadratic. Its finished blocks keep their
  // parse and only the last is parsed again. A finished message is one block.
  const blocks = useMemo(
    () => (isStreaming ? splitMarkdownBlocks(normalizedMarkdown) : [normalizedMarkdown]),
    [isStreaming, normalizedMarkdown],
  );
  // Stable renderer identities keep stateful blocks mounted across message hover updates.
  const components = useMemo<Components>(() => ({
    code({ className, children, ...props }) {
      const lang = className?.replace("language-", "").toLowerCase() ?? "";
      const raw = String(children);
      const isBlock = className?.includes("language-") || raw.includes("\n");
      if (isBlock) return renderFence(lang, raw.replace(/\n$/, ""), isStreaming);
      return (
        <InlineCodeView raw={raw} cwd={cwd} onOpenFile={onOpenFile} {...props}>
          {children}
        </InlineCodeView>
      );
    },
    pre({ children }) {
      return <>{children}</>;
    },
    a({ href, children, ...props }) {
      // `node` is react-markdown metadata, not a DOM attribute.
      delete props.node;
      if (onNavigateLink && href && !isExternalMarkdownHref(href)) {
        // No href: a middle-click or "Open in new tab" would load the path on the app's own URL.
        const navigate = () => onNavigateLink(href);
        return (
          <MarkdownLinkContext.Provider value={true}>
            <a {...props} role="link" tabIndex={0} onClick={navigate} onKeyDown={(event) => { if (event.key === "Enter") navigate(); }}>
              {children}
            </a>
          </MarkdownLinkContext.Provider>
        );
      }
      if (href?.startsWith("#")) {
        // An in-page link: never a second tab of PiStudio.
        return (
          <MarkdownLinkContext.Provider value={true}>
            <a href={href} {...props} onClick={jumpToMarkdownFragment}>
              {children}
            </a>
          </MarkdownLinkContext.Provider>
        );
      }
      const fileLink = onOpenFile || answer ? resolveLocalFileLink(href, cwd) : null;
      const openFile = onOpenFile;
      if (fileLink && answer) {
        const label = <MarkdownLinkContext.Provider value={true}>{children}</MarkdownLinkContext.Provider>;
        if (!openFile) return label;
        return <AnswerLink path={fileLink.path} open={() => openFile(fileLink.path, fileLink.target)} fallback={label}>{label}</AnswerLink>;
      }
      if (!fileLink || !openFile) {
        return (
          <MarkdownLinkContext.Provider value={true}>
            <a href={href} {...props} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          </MarkdownLinkContext.Provider>
        );
      }

      const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
        if (!shouldOpenLocalFileInApp(event)) return;
        const target = event.currentTarget.getAttribute("target");
        if (target && target !== "_self") return;
        event.preventDefault();
        openFile(fileLink.path, fileLink.target);
      };

      const linkedFileName = getFileName(fileLink.path);
      const hasExt = linkedFileName.includes(".") && !linkedFileName.endsWith(".");

      return (
        <MarkdownLinkContext.Provider value={true}>
          <a
            href={href}
            {...props}
            className={[props.className, hasExt ? "uwork-inline-file-link" : ""].filter(Boolean).join(" ") || undefined}
            onClick={handleClick}
          >
            {hasExt && (
              <span className="uwork-inline-file-link-icon" aria-hidden="true">
                <ZCodeFileBadgeIcon fileName={linkedFileName} size={15} />
              </span>
            )}
            <span>{children}</span>
          </a>
        </MarkdownLinkContext.Provider>
      );
    },
    img(props) {
      return <MarkdownImage cwd={cwd} {...props} />;
    },
    ol({ node, start, style, ...props }) {
      // An outside marker wider than the list's start padding is clipped by
      // .markdown-body's overflow-x, so the padding follows the largest number.
      const items = node?.children.filter((child) => child.type === "element" && child.tagName === "li").length ?? 0;
      const digits = String(Math.abs((start ?? 1) + Math.max(items, 1) - 1)).length;
      return <ol start={start} style={{ ...style, ["--ol-marker-digits" as string]: Math.max(digits, 2) }} {...props} />;
    },
    div({ node, children, ...props }) {
      const source = node?.properties?.dataMathSource;
      if (typeof source === "string") return <MathDisplay source={source}>{children}</MathDisplay>;
      return <div {...props}>{children}</div>;
    },
    table({ children, dir }) {
      // Put the direction on the frame so both the scroller and table follow it.
      return (
        <div className="markdown-table-frame" dir={dir}>
          <div className="markdown-table-wrap">
            <table>{children}</table>
          </div>
        </div>
      );
    },
  }), [cwd, isStreaming, onOpenFile, onNavigateLink, answer]);

  const inkRef = useStreamInk(Boolean(isStreaming), normalizedMarkdown);
  return (
    <div ref={inkRef} className={["markdown-body", "markdown-bidi", className].filter(Boolean).join(" ")}>
      {leadingContent}
      {blocks.map((block, index) => {
        // While streaming, a block that is only a code fence skips the markdown
        // parser: a long fence grows every chunk, and parsing all of it again
        // each time was most of a streamed reply's work.
        const fence = isStreaming ? parseFenceBlock(block) : null;
        if (fence) return <Fragment key={index}>{renderFence(fence.lang, fence.code, true)}</Fragment>;
        return (
        <MarkdownBlock
          key={index}
          markdown={block}
          remarkPlugins={keepTextLayout ? markdownTextLayoutRemarkPlugins : keepLineBreaks ? markdownUserRemarkPlugins : markdownRemarkPlugins}
          urlTransform={onOpenFile ? markdownUrlTransform : markdownAppUrlTransform}
          rehypePlugins={onNavigateLink ? markdownBidiDocumentRehypePlugins : markdownBidiRehypePlugins}
          components={components}
        />
        );
      })}
    </div>
  );
});
