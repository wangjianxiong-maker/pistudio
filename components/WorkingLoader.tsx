"use client";

/*
 * From Uiverse.io by kerolos23 - https://uiverse.io/kerolos23/smooth-wombat-54
 * MIT License, Copyright (c) kerolos23 (Kerolos-Amiel)
 */

import type { CSSProperties } from "react";
import styles from "./WorkingLoader.module.css";

export function WorkingLoader({ size = 18 }: { size?: number }) {
  const style = { "--working-loader-size": `${size}px` } as CSSProperties;
  return <span className={styles.loader} style={style} aria-hidden="true" />;
}

export function WorkingStatusText({ children }: { children: string }) {
  return <span className={styles.statusText}>{children}</span>;
}
