"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, ChevronsUpDown, Languages, LogIn, LogOut, Monitor, Moon, Palette, RotateCcw, Settings, Sun, UserRound } from "lucide-react";
import { useI18n } from "@/hooks/useI18n";
import { useTheme } from "@/hooks/useTheme";
import { DEFAULT_COLORS, HEX_COLOR, SURFACES, THEME_OPTIONS } from "@/lib/theme";
import styles from "./AppearanceControls.module.css";

const icons = { auto: Monitor, iwork: Sun, "iwork-dark": Moon };

function Modes({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const { preference, setThemePreference } = useTheme();
  return (
    <div role="radiogroup" aria-label={t("settings.appearance")} className={compact ? styles.compact : `settings-theme-options ${styles.modes}`}>
      {THEME_OPTIONS.map(({ id, label }) => {
        const Icon = icons[id];
        return (
          <label key={id} title={t(label)} className={styles.mode}>
            <input type="radio" className="sr-only" name={compact ? "quick-theme" : "theme"} aria-label={t(label)} value={id}
              checked={preference === id} onChange={() => setThemePreference(id)} />
            <Icon size={compact ? 14 : 18} strokeWidth={1.5} />
            {!compact && <span className="settings-theme-name">{t(label)}</span>}
          </label>
        );
      })}
    </div>
  );
}

function ColorField({ label, value, original, onChange }: {
  label: string; value: string; original: string; onChange: (hex: string) => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<string | null>(null);
  const hex = draft ?? value;
  const reset = `${t("settings.resetColor")} · ${label}`;
  return (
    <div className={styles.field}>
      <span>{label}</span>
      <input type="color" value={value} aria-label={label} onChange={event => onChange(event.target.value)} />
      <input type="text" spellCheck={false} aria-label={`${label} HEX`} value={hex} maxLength={7}
        aria-invalid={!HEX_COLOR.test(hex)} onFocus={event => event.target.select()}
        onChange={event => {
          const next = event.target.value.toUpperCase();
          setDraft(next);
          if (HEX_COLOR.test(next)) onChange(next);
        }}
        onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
        onBlur={() => setDraft(null)} />
      <button type="button" disabled={value === original} aria-label={reset} title={reset} onClick={() => onChange(original)}>
        <RotateCcw size={14} />
      </button>
    </div>
  );
}

export function AppearanceControls() {
  const { t } = useI18n();
  const { theme, colors, setColors } = useTheme();
  const defaults = DEFAULT_COLORS[theme];
  return <>
    <Modes />
    <div className={styles.summary}>
      <span>{t(theme === "iwork" ? "settings.themeLight" : "settings.themeDark")} · {t("settings.backgrounds")}</span>
      <button type="button" disabled={SURFACES.every(k => defaults[k] === colors[k])} onClick={() => setColors(defaults)}>{t("settings.resetPalette")}</button>
    </div>
    {SURFACES.map(key => <ColorField key={theme + key} label={t(`settings.background.${key}`)}
      value={colors[key]} original={defaults[key]} onChange={hex => setColors({ ...colors, [key]: hex })} />)}
    <div className={styles.preview} aria-hidden="true" style={{ background: colors.sidebar }}>
      <div style={{ background: colors.workspace }}><span style={{ background: colors.input }} /></div>
    </div>
  </>;
}

export function QuickSettings({
  onOpen,
  onOpenUserInfo,
  unitUser,
  onUnitLogin,
  onUnitLogout,
}: {
  onOpen: () => void;
  onOpenUserInfo?: () => void;
  unitUser?: { username: string; displayName?: string; departmentName?: string; avatarUrl?: string; phone?: string; email?: string };
  onUnitLogin?: () => void;
  onUnitLogout?: () => void;
}) {
  const { t, locale, setLocale, supportedLocales } = useI18n();
  const [open, setOpen] = useState(false);
  const [languages, setLanguages] = useState(false);
  const footer = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const settings = useRef<HTMLButtonElement>(null);
  const languageButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    settings.current?.focus({ preventScroll: true });
    const outside = (event: Event) => {
      if (!footer.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);
  return (
    <footer ref={footer} className={`uwork-sidebar-footer ${styles.footer}`} onKeyDown={event => {
      if (!open || event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (languages) { setLanguages(false); languageButton.current?.focus(); }
      else { setOpen(false); trigger.current?.focus(); }
    }}>
      <button ref={trigger} type="button" className={`uwork-sidebar-footer-btn${unitUser ? ` ${styles.userTrigger}` : ""}`}
        aria-label={unitUser ? (unitUser.displayName || unitUser.username) : t("common.settings")}
        aria-haspopup="dialog" aria-expanded={open}
        onClick={() => { setLanguages(false); setOpen(!open); }}>
        {unitUser ? (
          <>
            <span className={styles.userAvatar} aria-hidden="true">
              {unitUser.avatarUrl
                ? <img src={unitUser.avatarUrl} alt="" />
                : <UserRound size={20} strokeWidth={1.5} />}
            </span>
            <span className={styles.userText}>
              <span className={styles.userName}>{unitUser.displayName || unitUser.username}</span>
              <span className={styles.userDept}>{unitUser.departmentName || "未分配部门"}</span>
            </span>
            <ChevronsUpDown size={16} aria-hidden="true" className={styles.userChevron} />
          </>
        ) : (
          <>
            <UserRound size={18} strokeWidth={1.5} /><span className="uwork-sidebar-footer-label">{t("common.settings")}</span>
          </>
        )}
      </button>
      {open && <div role="dialog" aria-label={unitUser ? (unitUser.displayName || unitUser.username) : t("common.settings")} className={styles.popup}>
        {unitUser && (
          <div className={styles.unitProfile}>
            <span className={styles.userAvatar} aria-hidden="true">
              {unitUser.avatarUrl
                ? <img src={unitUser.avatarUrl} alt="" />
                : <UserRound size={20} strokeWidth={1.5} />}
            </span>
            <span className={styles.unitProfileText}>
              <strong>{unitUser.displayName || unitUser.username}</strong>
              <small>{unitUser.departmentName || "未分配部门"}</small>
            </span>
          </div>
        )}
        {onUnitLogin && (
          <button type="button" onClick={() => { setOpen(false); onUnitLogin(); }}>
            <LogIn size={16} />{unitUser ? "切换单位账号" : "登录单位账号"}
          </button>
        )}
        {unitUser && onOpenUserInfo && (
          <button type="button" onClick={() => { trigger.current?.focus(); setOpen(false); onOpenUserInfo(); }}>
            <UserRound size={16} />用户信息
          </button>
        )}
        <button ref={settings} type="button" onClick={() => { trigger.current?.focus(); setOpen(false); onOpen(); }}>
          <Settings size={16} />{t("common.settings")}
        </button>
        <button type="button" ref={languageButton} aria-expanded={languages} onClick={() => setLanguages(!languages)}>
          <Languages size={16} />{t("common.language")}<ChevronDown size={14} style={{ marginLeft: "auto" }} />
        </button>
        {languages && <div className={styles.languages}>
          {supportedLocales.map(item => <button key={item.id} type="button" aria-pressed={locale === item.id}
            onClick={() => { setLocale(item.id as typeof locale); setLanguages(false); languageButton.current?.focus(); }}>
            {item.label}{locale === item.id && <Check size={14} />}
          </button>)}
        </div>}
        <div className={styles.quickRow}><Palette size={16} />{t("settings.appearance")}<Modes compact /></div>
        {unitUser && onUnitLogout && (
          <button type="button" className={styles.logoutButton} onClick={() => { setOpen(false); onUnitLogout(); }}>
            <LogOut size={16} />退出登录
          </button>
        )}
      </div>}
    </footer>
  );
}
