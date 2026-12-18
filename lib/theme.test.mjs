import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { storedTheme, readPalette, surfaceInk, DEFAULT_COLORS, DARK_THEMES, LIGHT_THEMES, THEME_INIT_SCRIPT, THEME_OPTIONS, isDarkTheme, isThemePreference } from "./theme.ts";

test("first paint restores every palette and falls back to the system for invalid or blocked storage", () => {
  for (const systemDark of [false, true]) {
    for (const stored of [...THEME_OPTIONS.map(({ id }) => id), null, "", "unknown", new Error("Blocked")]) {
      const root = { dataset: {}, classList: { toggle: (name, value) => { root[name] = value; } } };
      runInNewContext(THEME_INIT_SCRIPT, {
        localStorage: { getItem: () => { if (stored instanceof Error) throw stored; return stored; } },
        window: { matchMedia: () => ({ matches: systemDark }) },
        document: { documentElement: root },
      });
      // The default pair is the UWork palette (theme.ts's init script).
      const expected = isThemePreference(stored) && stored !== "auto" ? stored : systemDark ? "iwork-dark" : "iwork";
      assert.equal(root.dataset.theme, expected);
      assert.equal(root.dark, isDarkTheme(expected));
    }
  }
});

test("every palette belongs to exactly one of the light and dark sets", () => {
  const palettes = THEME_OPTIONS.map(({ id }) => id).filter((id) => id !== "auto");
  assert.deepEqual([...LIGHT_THEMES, ...DARK_THEMES].sort(), [...palettes].sort());
  assert.equal(LIGHT_THEMES.some((id) => DARK_THEMES.includes(id)), false);
  assert.ok(LIGHT_THEMES.includes("iwork") && DARK_THEMES.includes("iwork-dark"));
});

test("the three choices and legacy presets agree with first paint", () => {
  assert.deepEqual(THEME_OPTIONS.map(x => x.id), ["auto", "iwork", "iwork-dark"]);
  for (const [old, expected] of [["mist", "iwork"], ["light", "iwork"], ["pine", "iwork-dark"], ["contrast-dark", "iwork-dark"]]) {
    const style = new Map();
    const root = { dataset: {}, classList: { toggle() {} }, style: { setProperty: (k, v) => style.set(k, v) } };
    const data = { "pi-theme": old, ["pistudio:colors:" + expected]: JSON.stringify({ sidebar: "#223344", input: "url(x)" }) };
    runInNewContext(THEME_INIT_SCRIPT, { localStorage: { getItem: key => data[key] }, document: { documentElement: root } });
    assert.equal(storedTheme(old), expected);
    assert.equal(root.dataset.theme, expected);
    assert.deepEqual([...style], [["--custom-sidebar", "#223344"]]);
  }
});

test("only valid surface hex values override defaults", () => {
  assert.deepEqual(readPalette("iwork", "broken"), DEFAULT_COLORS.iwork);
  assert.deepEqual(readPalette("iwork-dark", '{"sidebar":"#fff","workspace":"#abcdef","input":null}'),
    { ...DEFAULT_COLORS["iwork-dark"], workspace: "#ABCDEF" });
  assert.equal(surfaceInk("#112233"), "#fff");
  assert.equal(surfaceInk("#E0F0FF"), "#000");
});
