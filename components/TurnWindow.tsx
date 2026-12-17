"use client";

import { historyTurnStarts, historyWindow } from "@/lib/chat-lazy-load";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from "react";

/** Keep the stable transcript in a measured window. The live reply is a sibling
 * outside this list, so its growth never invalidates the historical heights. */
export function TurnWindow({ scroller, anchors, keys, target, renderTurn }: {
  scroller: RefObject<HTMLDivElement | null>;
  anchors: readonly boolean[];
  keys: readonly string[];
  target: number;
  renderTurn: (start: number, end: number) => ReactNode;
}) {
  const starts = useMemo(() => historyTurnStarts(anchors), [anchors]);
  const count = starts.length;
  const pinned = target < 0 ? -1 : starts.findLastIndex(start => start <= target);
  const getItemKey = useCallback((index: number) => keys[starts[index]], [keys, starts]);
  const virtual = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count, getItemKey, getScrollElement: () => scroller.current,
    // ChatWindow restores the actual DOM distance on prepend and controls the
    // initial jump. A second estimated scroll here overwrites both positions.
    scrollToFn: () => {},
    initialRect: { width: 760, height: 800 },
    initialOffset: () => Math.max(0, count * 180 - 800),
    estimateSize: () => 180, overscan: 8, useFlushSync: false,
    rangeExtractor: useCallback((range: Parameters<typeof defaultRangeExtractor>[0]) => {
      return historyWindow(defaultRangeExtractor(range), count, pinned);
    }, [count, pinned]),
  });
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = root.current;
    if (!node) return;
    let width = node.clientWidth;
    let timer: ReturnType<typeof setTimeout>;
    const observer = new ResizeObserver(() => {
      if (node.clientWidth === width) return;
      width = node.clientWidth;
      clearTimeout(timer);
      timer = setTimeout(() => {
        virtual.measure();
        node.querySelectorAll<HTMLDivElement>(":scope > [data-index]").forEach(row => virtual.measureElement(row));
      }, 200);
    });
    observer.observe(node);
    return () => { observer.disconnect(); clearTimeout(timer); };
  }, [virtual]);
  const items = virtual.getVirtualItems();
  return <div ref={root} className="transcript-rows" style={{ overflowAnchor: "none" }}>
    {items.map((item, i) => (
      <div key={item.key} data-index={item.index} ref={virtual.measureElement}
        style={{ marginTop: item.start - (items[i - 1]?.end ?? 0) }}>
        {renderTurn(starts[item.index], starts[item.index + 1] ?? anchors.length)}
      </div>
    ))}
    {!items.length && count > 0 && <div style={{ height: virtual.getTotalSize() }} />}
  </div>;
}
