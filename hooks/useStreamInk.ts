import { useLayoutEffect, useRef } from "react";

// Paint only the newly appended characters. Static ranges keep their offsets
// when React updates a text node in place. No wrapping spans or layout reads.
const shades = ["pi-ink-1", "pi-ink-2", "pi-ink-3", "pi-ink-4", "pi-ink-5"];
const fadeMs = 118;

function paint(range: StaticRange, pending: Set<() => void>) {
  const start = performance.now();
  let shade = -1;
  let frame = 0;
  function clear() {
    if (shade < 0 || shade >= shades.length) return;
    const highlight = CSS.highlights.get(shades[shade]);
    highlight?.delete(range);
    if (highlight?.size === 0) CSS.highlights.delete(shades[shade]);
  }
  function advance(now: number) {
    const next = Math.floor(Math.max(0, now - start) * shades.length / fadeMs);
    if (next !== shade) {
      clear();
      shade = next;
      if (shade >= shades.length) {
        pending.delete(cancel);
        return;
      }
      const name = shades[shade];
      const existing = CSS.highlights.get(name);
      if (existing) existing.add(range);
      else CSS.highlights.set(name, new Highlight(range));
    }
    frame = requestAnimationFrame(advance);
  }
  const cancel = () => { cancelAnimationFrame(frame); clear(); };
  pending.add(cancel);
  advance(start);
}

export function useStreamInk(streaming: boolean, source: string) {
  const ref = useRef<HTMLDivElement>(null);
  const previous = useRef<{ node: Text; length: number } | null>(null);
  const pending = useRef(new Set<() => void>());
  useLayoutEffect(() => {
    const fades = pending.current;
    return () => {
      for (const cancel of fades) cancel();
      fades.clear();
      previous.current = null;
    };
  }, [streaming]);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!streaming || !root || typeof CSS === "undefined" || !CSS.highlights ||
        typeof Highlight === "undefined" || typeof StaticRange === "undefined" ||
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walker.lastChild() as Text | null;
    if (node && !node.data.trim()) node = walker.previousNode() as Text | null;
    if (!node || !node.length || node.parentElement?.closest("pre, code, button, svg, .katex")) return;
    const last = previous.current;
    previous.current = { node, length: node.length };
    const offset = last?.node === node ? last.length : 0;
    // Skip a restored snapshot or a Markdown reparse of a long paragraph.
    if (node.length <= offset || node.length - offset > 160) return;
    paint(new StaticRange({ startContainer: node, startOffset: offset, endContainer: node, endOffset: node.length }), pending.current);
  }, [streaming, source]);
  return ref;
}
