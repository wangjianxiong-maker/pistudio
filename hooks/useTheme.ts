"use client";

import { useCallback, useSyncExternalStore } from "react";
import { COLOR_KEY, DEFAULT_COLORS, SURFACES, isDarkTheme, storedTheme, readPalette, surfaceInk, type Palette, type ThemePreference, type ResolvedTheme } from "@/lib/theme";

export type { ThemePreference, ResolvedTheme } from "@/lib/theme";

type ThemeState = {
  colors: Palette;
  preference: ThemePreference;
  theme: ResolvedTheme;
};

type ToggleOrigin = { x: number; y: number };

const STORAGE_KEY = "pi-theme";
const SERVER_SNAPSHOT: ThemeState = { preference: "auto", theme: "iwork", colors: DEFAULT_COLORS.iwork };

const listeners = new Set<() => void>();
let state: ThemeState | null = null;
let systemListening = false;

function emit(): void {
  listeners.forEach((cb) => cb());
}

function getSystemTheme(): ResolvedTheme {
  if (typeof window === "undefined") return "iwork";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "iwork-dark" : "iwork";
}

function readStoredPreference(): ThemePreference {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return storedTheme(value);
  } catch {
    // ignore storage errors (private mode, quota, etc.)
  }
  return "auto";
}

function resolveTheme(preference: ThemePreference): ResolvedTheme {
  return preference === "auto" ? getSystemTheme() : preference;
}

const palettes = new Map<ResolvedTheme, Palette>();
function paletteFor(theme: ResolvedTheme) {
  const cached = palettes.get(theme);
  if (cached) return cached;
  let raw = null;
  try { raw = localStorage.getItem(COLOR_KEY + theme); } catch { /* In-memory preferences. */ }
  const palette = readPalette(theme, raw);
  palettes.set(theme, palette);
  return palette;
}

function applyColors(theme: ResolvedTheme, colors: Palette) {
  const style = document.documentElement.style;
  for (const key of SURFACES) {
    const custom = colors[key] !== DEFAULT_COLORS[theme][key];
    style.setProperty(`--custom-${key}`, custom ? colors[key] : "");
    style.setProperty(`--custom-${key}-ink`, custom ? surfaceInk(colors[key]) : "");
  }
}

function setColors(colors: Palette) {
  const { theme, preference } = ensureState();
  const next = readPalette(theme, JSON.stringify(colors));
  palettes.set(theme, next);
  const overrides = Object.fromEntries(SURFACES.filter(k => next[k] !== DEFAULT_COLORS[theme][k]).map(k => [k, next[k]]));
  try {
    if (Object.keys(overrides).length) localStorage.setItem(COLOR_KEY + theme, JSON.stringify(overrides));
    else localStorage.removeItem(COLOR_KEY + theme);
  } catch { /* Keep this page's choices when storage is blocked. */ }
  applyColors(theme, next);
  state = { theme, preference, colors: next };
  emit();
}

function applyDomTheme(theme: ResolvedTheme): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  applyColors(theme, paletteFor(theme));
  if (root.dataset.theme === theme) return;
  // Controls fade their colors out (globals.css, Motion): without this they
  // would trail the page into the new theme. The next frame resolves the new
  // colors with transitions off, so none starts; the class goes in the one
  // after (a single frame's callback runs before that frame's styles).
  root.classList.add("theme-switching");
  root.dataset.theme = theme;
  root.classList.toggle("dark", isDarkTheme(theme));
  requestAnimationFrame(() => {
    requestAnimationFrame(() => root.classList.remove("theme-switching"));
  });
}

function ensureState(): ThemeState {
  if (typeof window === "undefined") return SERVER_SNAPSHOT;
  if (state) return state;

  const preference = readStoredPreference();
  const theme = resolveTheme(preference);
  applyDomTheme(theme);
  state = { preference, theme, colors: paletteFor(theme) };
  return state;
}

function setThemeState(preference: ThemePreference, theme: ResolvedTheme, persist: boolean): void {
  applyDomTheme(theme);
  if (persist) {
    try {
      localStorage.setItem(STORAGE_KEY, preference);
    } catch {
      // ignore storage errors (private mode, quota, etc.)
    }
  }
  state = { preference, theme, colors: paletteFor(theme) };
  emit();
}

function syncAutoThemeFromSystem(): void {
  const current = ensureState();
  if (current.preference !== "auto") return;
  const theme = getSystemTheme();
  if (theme === current.theme) return;
  setThemeState("auto", theme, false);
}

function ensureSystemListener(): void {
  if (systemListening || typeof window === "undefined" || !window.matchMedia) return;

  const mql = window.matchMedia("(prefers-color-scheme: dark)");
  mql.addEventListener("change", syncAutoThemeFromSystem);
  // Some browsers delay or miss scheme events while backgrounded.
  window.addEventListener("focus", syncAutoThemeFromSystem);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") syncAutoThemeFromSystem();
  });
  window.addEventListener("storage", event => {
    if (event.key !== null && event.key !== STORAGE_KEY && !event.key.startsWith(COLOR_KEY)) return;
    if (event.key === null) palettes.clear();
    else if (event.key !== STORAGE_KEY) palettes.delete(event.key.slice(COLOR_KEY.length) as ResolvedTheme);
    const preference = readStoredPreference();
    setThemeState(preference, resolveTheme(preference), false);
  });
  systemListening = true;
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  ensureState();
  ensureSystemListener();
  syncAutoThemeFromSystem();
  return () => {
    listeners.delete(cb);
  };
}

function getSnapshot(): ThemeState {
  return ensureState();
}

function getServerSnapshot(): ThemeState {
  return SERVER_SNAPSHOT;
}

export function useTheme() {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const setThemePreference = useCallback((nextPreference: ThemePreference, origin?: ToggleOrigin) => {
    const current = ensureState();
    if (current.preference === nextPreference) return;
    const nextTheme = resolveTheme(nextPreference);

    const apply = () => {
      setThemeState(nextPreference, nextTheme, true);
    };

    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const supportsVT = typeof document.startViewTransition === "function";

    if (!supportsVT || reduceMotion) {
      apply();
      return;
    }

    const x = origin?.x ?? window.innerWidth / 2;
    const y = origin?.y ?? window.innerHeight / 2;
    const endRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    );

    const transition = document.startViewTransition(apply);
    transition.ready
      .then(() => {
        document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${endRadius}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: 450,
            easing: "cubic-bezier(0.22, 0.61, 0.36, 1)",
            pseudoElement: "::view-transition-new(root)",
          },
        );
      })
      .catch(() => {
        // transition cancelled — ignore
      });
  }, []);

  return {
    colors: snapshot.colors,
    setColors,
    theme: snapshot.theme,
    preference: snapshot.preference,
    setThemePreference,
    isDark: isDarkTheme(snapshot.theme),
  };
}
