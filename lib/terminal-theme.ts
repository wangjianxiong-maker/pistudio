import type { ITheme } from "@xterm/xterm";

/** The terminal's own light/dark choice, apart from the app theme. */
export type TerminalTheme = "dark" | "light";

export const TERMINAL_THEME_STORAGE_KEY = "pistudio:terminal-theme";
export const TERMINAL_THEME_DEFAULT: TerminalTheme = "dark";

export function parseTerminalTheme(raw: string | null): TerminalTheme {
  return raw === "light" ? "light" : TERMINAL_THEME_DEFAULT;
}

// Keep the backgrounds in step with --terminal-bg in app/globals.css.
export const TERMINAL_XTERM_THEMES: Record<TerminalTheme, ITheme> = {
  dark: {
    background: "#0f0f0f", foreground: "#e5e5e5", cursor: "#f8f8f8",
    cursorAccent: "#161616", selectionBackground: "rgba(64, 153, 255, 0.28)",
    black: "#363636", red: "#ff5c5c", green: "#46bf72", yellow: "#ff8a30",
    blue: "#4099ff", magenta: "#7b5ce5", cyan: "#42c8c8", white: "#adadad",
    brightBlack: "#747474", brightRed: "#ff9999", brightGreen: "#87d9a4",
    brightYellow: "#ffb26b", brightBlue: "#7ab8ff", brightMagenta: "#a792ee",
    brightCyan: "#82dbdb", brightWhite: "#f8f8f8",
  },
  // Aligned with iWork .theme-zai-light terminal tokens.
  light: {
    background: "#f5f5f5", foreground: "#262626", cursor: "#0d0d0d",
    cursorAccent: "#f5f5f5", selectionBackground: "rgba(11, 127, 255, 0.22)",
    black: "#5c5c5c", red: "#e03131", green: "#1e8a3e", yellow: "#e07b00",
    blue: "#0b7fff", magenta: "#9e77ed", cyan: "#0aa7a7", white: "#adadad",
    brightBlack: "#888888", brightRed: "#e03131", brightGreen: "#1e8a3e",
    brightYellow: "#e07b00", brightBlue: "#0066dd", brightMagenta: "#9e77ed",
    brightCyan: "#0aa7a7", brightWhite: "#0d0d0d",
  },
};
