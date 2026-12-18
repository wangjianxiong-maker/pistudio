export const THEME_OPTIONS = [
  { id: "auto", label: "settings.themeSystem", scheme: null },
  { id: "iwork", label: "settings.themeLight", scheme: "light" },
  { id: "iwork-dark", label: "settings.themeDark", scheme: "dark" },
] as const;

export type ThemePreference = (typeof THEME_OPTIONS)[number]["id"];
export type ResolvedTheme = Exclude<ThemePreference, "auto">;
export const LIGHT_THEMES: readonly ResolvedTheme[] = ["iwork"];
export const DARK_THEMES: readonly ResolvedTheme[] = ["iwork-dark"];
export function isDarkTheme(theme: ResolvedTheme): boolean { return theme === "iwork-dark"; }
export function isThemePreference(value: unknown): value is ThemePreference {
  return THEME_OPTIONS.some(option => option.id === value);
}

// Older browser profiles keep the brightness of their chosen preset.
const legacyLight = ["light", "mist", "lilac", "sand", "rose", "contrast-light"];
const legacyDark = ["dark", "pine", "dusk", "ember", "slate", "contrast-dark", "zenburn"];
export function storedTheme(value: string | null): ThemePreference {
  if (isThemePreference(value)) return value;
  if (value && legacyLight.includes(value)) return "iwork";
  if (value && legacyDark.includes(value)) return "iwork-dark";
  return "auto";
}

export const SURFACES = ["sidebar", "workspace", "input"] as const;
export type Surface = (typeof SURFACES)[number];
export type Palette = Record<Surface, string>;
export const DEFAULT_COLORS: Record<ResolvedTheme, Palette> = {
  iwork: { sidebar: "#F3E9F3", workspace: "#F5F5F5", input: "#FFFFFF" },
  "iwork-dark": { sidebar: "#161616", workspace: "#0F0F0F", input: "#2B2B2B" },
};
export const COLOR_KEY = "pistudio:colors:";
export const HEX_COLOR = /^#[0-9a-f]{6}$/i;
export function readPalette(theme: ResolvedTheme, raw: string | null): Palette {
  const colors = { ...DEFAULT_COLORS[theme] };
  if (raw) {
    try {
      const data = JSON.parse(raw);
      for (const key of SURFACES) {
        if (typeof data?.[key] === "string" && HEX_COLOR.test(data[key])) colors[key] = data[key].toUpperCase();
      }
    } catch { /* Invalid browser preferences use the built-in colors. */ }
  }
  return colors;
}

// Only override the surfaces the user changed. Leave other theme tokens intact.
export function surfaceInk(hex: string): string {
  const [r, g, b] = [1, 3, 5].map(i => {
    const channel = parseInt(hex.slice(i, i + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return r * 0.2126 + g * 0.7152 + b * 0.0722 > 0.179 ? "#000" : "#fff";
}

// Restore visible surfaces before hydration, even when the sidebar is closed.
export const THEME_INIT_SCRIPT = `(function(){
  var t="auto",w=null,r=document.documentElement;
  try {
    var s=localStorage.getItem("pi-theme");
    if (${JSON.stringify([...legacyLight, 'iwork'])}.includes(s)) t="iwork";
    if (${JSON.stringify([...legacyDark, 'iwork-dark'])}.includes(s)) t="iwork-dark";
    var sw=parseInt(localStorage.getItem("pi-sidebar-width")||"",10);
    if(isFinite(sw)&&sw>=180&&sw<=480)w=sw;
  } catch(e){}
  if(t==="auto")t=window.matchMedia("(prefers-color-scheme: dark)").matches?"iwork-dark":"iwork";
  r.dataset.theme=t;r.classList.toggle("dark",t==="iwork-dark");
  if(w!==null)r.style.setProperty("--sidebar-width",w+"px");
  try {
    var data=JSON.parse(localStorage.getItem("${COLOR_KEY}"+t)||"{}");
    ${JSON.stringify(SURFACES)}.forEach(function(key){
      var c=data[key];
      if(typeof c==="string" && ${HEX_COLOR}.test(c)) r.style.setProperty("--custom-"+key,c);
    });
  } catch(e){}
})();`;
