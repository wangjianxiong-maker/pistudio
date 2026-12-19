"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useI18n } from "@/hooks/useI18n";
import { useIsMobile } from "@/hooks/useIsMobile";
import { ProviderIcon } from "./ProviderIcon";
import { getVisibleVerticalBounds } from "@/lib/composer-menus";

export interface ModelSelectorOption {
  provider: string;
  /** The provider's display name; falls back to `provider` in the group heading. */
  providerName?: string;
  modelId: string;
  name: string;
  /** Whether the model accepts image / vision inputs. */
  supportsVision?: boolean;
}

export interface ModelSelectorGroup {
  provider: string;
  providerName: string;
  options: ModelSelectorOption[];
}

export interface ModelSelectorThinkingOption {
  value: string;
  label: string;
  isOff?: boolean;
}

export interface ModelSelectorThinkingConfig {
  levels: readonly ModelSelectorThinkingOption[];
  value: string;
  displayLabel: string;
  onChange: (value: string) => void;
}

interface ModelSelectorProps {
  options: ModelSelectorOption[];
  value?: { provider: string; modelId: string } | null;
  onChange: (provider: string, modelId: string) => void;
  /** Live sessions can reapply saved metadata by choosing their current model again. */
  onReselect?: (provider: string, modelId: string) => void;
  onClear?: () => void;
  emptyLabel?: string;
  selectedLabel?: string;
  disabled?: boolean;
  busy?: boolean;
  isAutoSelection?: boolean;
  ariaLabel?: string;
  variant?: "toolbar" | "field";
  placement?: "up" | "auto";
  /** The model new sessions start with; its row gets a filled star. */
  defaultValue?: { provider: string; modelId: string } | null;
  /** Shows a star on every row that saves it as the default. */
  onSetDefault?: (provider: string, modelId: string) => void;
  /** Every available model, once loaded; listed under "all". */
  allOptions?: ModelSelectorOption[] | null;
  /** Set only while `enabledModels` narrows `options`: shows pi's `/model` "scoped | all" row and loads `allOptions`. */
  onShowAll?: () => void;
  onManageModels?: () => void;
  /** When set (toolbar variant), renders iWork-style three-section menu: Provider -> Models -> Thinking effort slider. */
  thinking?: ModelSelectorThinkingConfig;
}

const MODEL_FILTER_THRESHOLD = 8;

export function filterModelOptions(options: ModelSelectorOption[], query: string): ModelSelectorOption[] {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (!normalizedQuery) return options;

  return options.filter((option) => (
    `${option.name} ${option.providerName ?? ""} ${option.modelId} ${option.provider}/${option.modelId}`
      .toLocaleLowerCase()
      .includes(normalizedQuery)
  ));
}

/** Groups in first-appearance order; never re-sorts, so a models.json provider keeps its file's order (#783). */
export function groupModelOptions(options: ModelSelectorOption[]): ModelSelectorGroup[] {
  const groups: ModelSelectorGroup[] = [];
  for (const option of options) {
    const existing = groups.find((group) => group.provider === option.provider);
    if (existing) {
      existing.options.push(option);
      if (existing.providerName === existing.provider && option.providerName?.trim()) {
        existing.providerName = option.providerName.trim();
      }
    } else {
      groups.push({
        provider: option.provider,
        providerName: option.providerName?.trim() || option.provider,
        options: [option],
      });
    }
  }
  return groups;
}

/**
 * A picked row closes the menu. Another model, or any pick while the current one was chosen
 * automatically, changes the model; the current model again is reapplied where the owner can.
 */
export function chooseModelOption(
  option: ModelSelectorOption,
  selector: Pick<ModelSelectorProps, "value" | "isAutoSelection" | "onChange" | "onReselect"> & {
    setOpen: (open: boolean) => void;
    setFilter: (filter: string) => void;
  },
): void {
  const { value, isAutoSelection, setOpen, setFilter, onChange, onReselect } = selector;
  const active = option.modelId === value?.modelId && option.provider === value?.provider;
  setOpen(false);
  setFilter("");
  if (!active || isAutoSelection) onChange(option.provider, option.modelId);
  else onReselect?.(option.provider, option.modelId);
}

export function ModelSelector({
  options,
  value,
  onChange,
  onReselect,
  onClear,
  emptyLabel,
  selectedLabel,
  disabled = false,
  busy = false,
  isAutoSelection = false,
  ariaLabel,
  variant = "toolbar",
  placement = "up",
  allOptions,
  onShowAll,
  onManageModels,
  thinking,
}: ModelSelectorProps) {
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [anchorRect, setAnchorRect] = useState<{ top: number; right: number; bottom: number; left: number; width: number } | null>(null);
  const [filter, setFilter] = useState("");
  // pi's /model starts on the scope; Tab on the filter or a tap switches.
  const [showAll, setShowAll] = useState(false);
  // Browsing a channel leaves the live model unchanged until a model is picked.
  const providerTrigger = useRef<HTMLButtonElement>(null);
  const channelCloseTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(channelCloseTimer.current), []);
  const [providerMenuOpen, setProviderMenuOpen] = useState(false);
  const [browsedProvider, setBrowsedProvider] = useState<string | null>(null);
  const locked = disabled || busy;
  const listed = showAll ? allOptions : options;
  // Options arrive in pi's /model order (orderSelectorModels()); never re-sort
  // them, or a models.json provider loses the order its file gives (#783).
  const allGroups = groupModelOptions(listed ?? []);
  const activeGroup =
    allGroups.find((g) => g.provider === browsedProvider) ??
    (value ? allGroups.find((g) => g.provider === value.provider) : undefined) ??
    allGroups[0] ??
    null;
  const filteredOptions = filterModelOptions(listed ?? [], filter);
  const showFilter = Boolean(onShowAll) || options.length > MODEL_FILTER_THRESHOLD;
  const isListed = (list: ModelSelectorOption[] | null | undefined, ref: { provider: string; modelId: string }) => (
    list?.find((option) => option.modelId === ref.modelId && option.provider === ref.provider)
  );
  const switchScope = () => {
    if (!showAll) onShowAll?.();
    setShowAll(!showAll);
  };
  const modelsByProvider = groupModelOptions(filteredOptions);
  const isUWorkCombined = variant === "toolbar";

  const currentName = selectedLabel ?? (value
    ? (isListed(options, value) ?? isListed(allOptions, value))?.name ?? value.modelId
    : emptyLabel ?? (options.length > 0 ? t("chat.selectModel") : t("chat.noModels")));

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        rootRef.current && !rootRef.current.contains(event.target as Node)
        && panelRef.current && !panelRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
        setFilter("");
        setProviderMenuOpen(false);
        setBrowsedProvider(null);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  // While the picker is open, a phone keyboard shrinks the app height
  // (useViewportHeight writes the root's style, sometimes with no viewport
  // event) and moves the trigger; follow it instead of the rect from the tap.
  useEffect(() => {
    if (!open) return;
    const remeasure = () => {
      const rect = rootRef.current?.querySelector("button")?.getBoundingClientRect();
      // A new object even for an unmoved trigger: the panel also reads the
      // visual viewport, which may have changed alone.
      if (rect?.height) setAnchorRect({ top: rect.top, right: rect.right, bottom: rect.bottom, left: rect.left, width: rect.width });
    };
    const viewport = window.visualViewport;
    const rootObserver = new MutationObserver(remeasure);
    rootObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "data-keyboard-open"] });
    window.addEventListener("resize", remeasure);
    viewport?.addEventListener("resize", remeasure);
    viewport?.addEventListener("scroll", remeasure);
    return () => {
      rootObserver.disconnect();
      window.removeEventListener("resize", remeasure);
      viewport?.removeEventListener("resize", remeasure);
      viewport?.removeEventListener("scroll", remeasure);
    };
  }, [open]);

  useEffect(() => {
    if (!locked) return;
    setOpen(false);
    setFilter("");
    setProviderMenuOpen(false);
    setBrowsedProvider(null);
  }, [locked]);

  const buttonStyle: CSSProperties = variant === "field"
    ? {
        display: "flex",
        alignItems: "center",
        gap: 7,
        width: "100%",
        minWidth: 0,
        height: 34,
        padding: "0 9px",
        overflow: "hidden",
        border: "1px solid var(--border)",
        borderRadius: 5,
        background: locked ? "var(--bg-panel)" : "var(--bg)",
        color: locked ? "var(--text-dim)" : "var(--text)",
        cursor: locked ? "default" : "pointer",
        fontSize: 12,
        textAlign: "left",
      }
    : {
        display: "flex",
        alignItems: "center",
        justifyContent: isMobile ? "flex-start" : undefined,
        gap: 6,
        width: isMobile ? "100%" : undefined,
        maxWidth: isMobile ? "100%" : 220,
        // As tall as ChatInput's other controls: 44px on a phone.
        height: isMobile ? 44 : 32,
        padding: isMobile ? "8px 10px" : "8px 12px",
        overflow: "hidden",
        border: "none",
        borderRadius: 9,
        background: open ? "var(--bg-hover)" : "none",
        color: "var(--text-muted)",
        cursor: locked ? "not-allowed" : "pointer",
        fontSize: 12,
        opacity: locked ? 0.5 : 1,
      };

  const choose = (option: ModelSelectorOption) => {
    setProviderMenuOpen(false);
    setBrowsedProvider(null);
    chooseModelOption(option, {
      value, isAutoSelection, setOpen, setFilter, onChange, onReselect,
    });
  };

  return (
    <div
      ref={rootRef}
      className={`model-selector is-${variant}${locked ? " is-disabled" : ""}`}
      style={{ position: "relative", width: variant === "field" || isMobile ? "100%" : undefined, minWidth: 0, flex: variant === "toolbar" && isMobile ? "1 1 auto" : undefined }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.preventDefault();
        event.stopPropagation();
        if (providerMenuOpen) {
          setProviderMenuOpen(false);
          providerTrigger.current?.focus();
          return;
        }
        setFilter("");
        setBrowsedProvider(null);
        setOpen(false);
      }}
    >
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-busy={busy || undefined}
        disabled={locked}
        title={busy ? t("chat.switchingModel") : locked ? currentName : options.length > 0 || onClear ? t("chat.changeModel") : t("chat.noAvailableModels")}
        style={buttonStyle}
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          setAnchorRect({ top: rect.top, right: rect.right, bottom: rect.bottom, left: rect.left, width: rect.width });
          setOpen((current) => {
            if (current) {
              setFilter("");
              setProviderMenuOpen(false);
              setBrowsedProvider(null);
            } else {
              setShowAll(false);
              setProviderMenuOpen(false);
              setBrowsedProvider(null);
            }
            return !current;
          });
        }}
        onMouseEnter={(event) => {
          if (locked) return;
          event.currentTarget.style.background = "var(--bg-hover)";
          event.currentTarget.style.color = "var(--text)";
        }}
        onMouseLeave={(event) => {
          if (locked) {
            event.currentTarget.style.background = variant === "field" ? "var(--bg-panel)" : "none";
            event.currentTarget.style.color = variant === "field" ? "var(--text-dim)" : "var(--text-muted)";
            return;
          }
          event.currentTarget.style.background = open ? "var(--bg-hover)" : variant === "field" ? "var(--bg)" : "none";
          event.currentTarget.style.color = variant === "field" ? "var(--text)" : "var(--text-muted)";
        }}
      >
        {busy ? (
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" style={{ animation: "spin 0.8s linear infinite", flexShrink: 0 }} aria-hidden="true">
            <path d="M21 12a9 9 0 1 1-2.64-6.36" />
          </svg>
        ) : value?.provider ? (
          <ProviderIcon id={value.provider} modelId={value.modelId} size={14} />
        ) : (
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
            <rect x="4" y="4" width="16" height="16" rx="2" />
            <rect x="9" y="9" width="6" height="6" />
            <line x1="9" y1="1" x2="9" y2="4" /><line x1="15" y1="1" x2="15" y2="4" />
            <line x1="9" y1="20" x2="9" y2="23" /><line x1="15" y1="20" x2="15" y2="23" />
            <line x1="20" y1="9" x2="23" y2="9" /><line x1="20" y1="14" x2="23" y2="14" />
            <line x1="1" y1="9" x2="4" y2="9" /><line x1="1" y1="14" x2="4" y2="14" />
          </svg>
        )}
        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{currentName}</span>
        {isUWorkCombined && thinking && (
          <span className="uwork-model-trigger-thinking" style={{ flexShrink: 0, color: "var(--text-dim)", fontSize: 12, whiteSpace: "nowrap" }}>
            {thinking.displayLabel}
          </span>
        )}
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0, color: "var(--text-dim)" }}>
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {open && anchorRect && (() => {
        // Fixed coordinates belong to the layout viewport, which a phone
        // keyboard does not shrink: measure from the visible part's top and
        // hang an upward panel from `top` rather than from `bottom`.
        const viewportTop = window.visualViewport?.offsetTop ?? 0;
        const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
        const viewportWidth = window.visualViewport?.width ?? window.innerWidth;
        // Stay inside the workspace's clipping ancestors as well as the window:
        // a menu opened from the centered home composer must not run off the top
        // of the chat frame or overlap the title bar.
        const bounds = rootRef.current
          ? getVisibleVerticalBounds(rootRef.current)
          : { top: viewportTop, bottom: viewportTop + viewportHeight };
        const visibleTop = Math.max(viewportTop, bounds.top);
        const visibleBottom = Math.min(viewportTop + viewportHeight, bounds.bottom);
        // A trigger the keyboard covers (a Settings field) still gets a
        // panel ending above the keyboard.
        const aboveEnd = Math.min(anchorRect.top - 6, visibleBottom - 8);
        const spaceAbove = Math.max(0, aboveEnd - visibleTop - 8);
        const spaceBelow = Math.max(0, visibleBottom - anchorRect.bottom - 6 - 8);
        const openAbove = placement === "up" || spaceAbove > spaceBelow;
        const maxHeight = Math.max(0, Math.min(openAbove ? spaceAbove : spaceBelow, viewportHeight * 0.68));
        const verticalPosition: CSSProperties = openAbove
          ? { top: aboveEnd, transform: "translateY(-100%)" }
          : { top: anchorRect.bottom + 6 };
        const panelWidth = 296;
        const panelLeft = Math.max(8, Math.min(anchorRect.right, viewportWidth - 8) - panelWidth);
        const horizontalPosition: CSSProperties = isMobile
          ? { left: 8, right: 8, maxWidth: "calc(100vw - 16px)" }
          : isUWorkCombined
            ? { left: panelLeft, width: panelWidth }
            : { left: anchorRect.left, width: "max-content", minWidth: anchorRect.width, maxWidth: Math.max(anchorRect.width, viewportWidth - anchorRect.left - 8) };

        if (isUWorkCombined) {
          const activeGroupOptions = activeGroup ? filterModelOptions(activeGroup.options, filter) : [];
          const sideWidth = 176;
          const roomLeft = panelLeft - 14;
          const roomRight = viewportWidth - panelLeft - panelWidth - 14;
          const side = !isMobile && roomLeft >= sideWidth ? "left"
            : !isMobile && roomRight >= sideWidth ? "right" : null;
          const levels = thinking?.levels ?? [];
          const currentLevelIdx = thinking
            ? Math.max(0, levels.findIndex((l) => l.value === thinking.value))
            : 0;
          const currentLevel = levels[currentLevelIdx];
          const effortLabel = thinking?.displayLabel;
          const sliderProgress = levels.length > 1 ? (currentLevelIdx / (levels.length - 1)) * 100 : 100;
          const sliderFilled = Boolean(currentLevel && !currentLevel.isOff && levels.length > 1 && currentLevelIdx > 0);
          const isMaxLevel = Boolean(sliderFilled && currentLevelIdx === levels.length - 1);

          return (
            <div
              ref={panelRef}
              role="listbox"
              className={`uwork-model-popover ${openAbove ? "motion-open-up" : "motion-open-down"}`}
              aria-label={ariaLabel}
              style={{
                position: "fixed",
                ...verticalPosition,
                ...horizontalPosition,
                zIndex: 500,
                maxHeight,
              }}
            >
              <div
                className="uwork-model-channel"
                onPointerEnter={() => window.clearTimeout(channelCloseTimer.current)}
                onPointerLeave={(event) => {
                  // Allow a diagonal move from the trigger to a lower channel row.
                  if (side && event.pointerType === "mouse") {
                    channelCloseTimer.current = window.setTimeout(() => setProviderMenuOpen(false), 250);
                  }
                }}
              >
                <button
                  ref={providerTrigger}
                  type="button"
                  className="uwork-model-provider-trigger"
                  aria-expanded={providerMenuOpen}
                  onPointerEnter={(event) => {
                    if (side && event.pointerType === "mouse") setProviderMenuOpen(true);
                  }}
                  onClick={(event) => setProviderMenuOpen(side && event.detail > 0 ? true : !providerMenuOpen)}
                >
                  {activeGroup && <ProviderIcon id={activeGroup.provider} size={15} />}
                  <span className="uwork-model-provider-name">{activeGroup?.providerName ?? "默认渠道"}</span>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                </button>
                {providerMenuOpen && (
                  <div
                    role="group"
                    aria-label="渠道"
                    className="uwork-model-provider-view"
                    data-side={side ?? "inline"}
                    style={side ? {
                      width: sideWidth,
                      maxHeight: Math.max(0, Math.min(320,
                        visibleBottom - (openAbove ? aboveEnd - maxHeight : anchorRect.bottom + 6) - 8)),
                    } : undefined}
                  >
                    <div className="uwork-model-list-scroll">
                      {allGroups.map((group) => {
                        const isSelectedProvider = activeGroup?.provider === group.provider;
                        return (
                          <button
                            key={group.provider}
                            aria-pressed={isSelectedProvider}
                            type="button"
                            className={`uwork-model-provider-option${isSelectedProvider ? " is-active" : ""}`}
                            onClick={() => {
                              // Selecting a provider switches the model list below and stays open
                              // so the user can choose a specific model under this provider.
                              setBrowsedProvider(group.provider);
                              setFilter("");
                              setProviderMenuOpen(false);
                              providerTrigger.current?.focus();
                            }}
                          >
                            <ProviderIcon id={group.provider} size={15} />
                            <span className="uwork-model-provider-name">{group.providerName}</span>
                            <span className="uwork-model-check-slot" aria-hidden="true">
                              {isSelectedProvider && <CheckIcon />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {onManageModels && (
                      <>
                        <div className="uwork-model-sep" />
                        <button type="button" className="uwork-model-provider-option" onClick={() => {
                          setOpen(false);
                          setProviderMenuOpen(false);
                          setFilter("");
                          onManageModels();
                        }}>管理模型</button>
                      </>
                    )}
                  </div>
                )}
              </div>
              {(!providerMenuOpen || side) && (
                <>
                  <div className="uwork-model-sep" />
                  <div className="uwork-model-section-head" onFocus={() => setProviderMenuOpen(false)}>
                    <span className="uwork-model-section-label">模型</span>
                    <label className="uwork-model-search">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                        <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" />
                      </svg>
                      <input
                        value={filter}
                        onChange={(event) => setFilter(event.target.value)}
                        placeholder="搜索模型…"
                        aria-label={t("chat.filterModels")}
                        autoComplete="off"
                        spellCheck={false}
                        className="uwork-model-filter-input"
                      />
                    </label>
                    {onShowAll && (
                      <div className="uwork-model-scope-pills">
                        {[false, true].map((all) => (
                          <button
                            key={String(all)}
                            type="button"
                            aria-pressed={showAll === all}
                            className={`uwork-model-scope-pill${showAll === all ? " is-active" : ""}`}
                            onClick={() => { if (showAll !== all) switchScope(); }}
                          >
                            {t(all ? "chat.modelScopeAll" : "chat.modelScopeScoped")}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="uwork-model-list-scroll" key={activeGroup?.provider}>
                    {activeGroupOptions.length === 0 ? (
                      <div className="uwork-model-empty">
                        {!listed ? t("agents.modelsLoading") : filter.trim() ? t("chat.noMatchingModels") : t("chat.noAvailableModels")}
                      </div>
                    ) : activeGroupOptions.map((option) => {
                      const active = option.modelId === value?.modelId && option.provider === value?.provider;
                      return (
                        <button
                          key={`${option.provider}:${option.modelId}`}
                          type="button"
                          role="option"
                          aria-selected={active}
                          className={`uwork-model-option-row${active ? " is-active" : ""}`}
                          onClick={() => choose(option)}
                        >
                          <ProviderIcon id={option.provider} modelId={option.modelId} size={15} />
                          <OptionLabel label={option.name} />
                          <span className="uwork-model-option-trailing">
                            {option.supportsVision && <VisionIcon />}
                            <span className="uwork-model-check-slot" aria-hidden="true">
                              {active && <CheckIcon />}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* 3. 最下面：思考强度 */}
                  {thinking && levels.length > 0 && (
                    <>
                      <div className="uwork-model-sep" />
                      <div className="uwork-model-effort-section">
                        <div className="uwork-model-effort-head">
                          <span className="uwork-model-section-label">思考强度</span>
                          <span className="uwork-model-effort-value">{effortLabel}</span>
                        </div>
                        {levels.length > 1 && (
                          <div className="uwork-thought-slider">
                            <div className="uwork-thought-track" aria-hidden="true">
                              <div className="uwork-thought-track-border" />
                              <div
                                className="uwork-thought-fill"
                                data-max={isMaxLevel}
                                style={{
                                  width: sliderFilled
                                    ? `calc(14px + (100% - 28px) * ${sliderProgress / 100})`
                                    : "0px",
                                }}
                              />
                            </div>
                            <div className="uwork-thought-stops" aria-hidden="true">
                              {levels.map((lvl, idx) => (
                                <span
                                  key={lvl.value}
                                  className="uwork-thought-stop"
                                  data-filled={sliderFilled && idx <= currentLevelIdx}
                                />
                              ))}
                            </div>
                            <div
                              className="uwork-thought-thumb"
                              aria-hidden="true"
                              style={{ left: `calc((100% - 28px) * ${sliderProgress / 100})` }}
                            />
                            <input
                              type="range"
                              min={0}
                              max={levels.length - 1}
                              step={1}
                              value={currentLevelIdx}
                              aria-label="思考强度"
                              aria-valuetext={effortLabel}
                              className="uwork-thought-range"
                              onChange={(event) => {
                                const next = levels[Number(event.currentTarget.value)];
                                if (next && next.value !== thinking.value) {
                                  thinking.onChange(next.value);
                                }
                              }}
                            />
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          );
        }

        return (
          <div
            ref={panelRef}
            role="listbox"
            className={openAbove ? "motion-open-up" : "motion-open-down"}
            aria-label={ariaLabel}
            style={{
              position: "fixed",
              ...verticalPosition,
              ...horizontalPosition,
              zIndex: 500,
              display: "flex",
              flexDirection: "column",
              maxHeight,
              overflow: "hidden",
              border: "1px solid var(--border)",
              borderRadius: 8,
              background: "var(--bg)",
              boxShadow: openAbove ? "0 -4px 16px rgba(0,0,0,0.10)" : "0 4px 16px rgba(0,0,0,0.10)",
            }}
          >
            {onShowAll && (
              <div style={{ display: "flex", alignItems: "center", gap: 4, padding: "6px 8px 0", fontSize: 11 }}>
                {[false, true].map((all) => (
                  <button
                    key={String(all)}
                    type="button"
                    aria-pressed={showAll === all}
                    onClick={() => { if (showAll !== all) switchScope(); }}
                    style={{
                      padding: "2px 7px",
                      border: "1px solid",
                      borderColor: showAll === all ? "var(--border)" : "transparent",
                      borderRadius: 4,
                      background: showAll === all ? "var(--bg-hover)" : "none",
                      color: showAll === all ? "var(--text)" : "var(--text-muted)",
                      cursor: "pointer",
                      fontSize: 11,
                    }}
                  >
                    {t(all ? "chat.modelScopeAll" : "chat.modelScopeScoped")}
                  </button>
                ))}
                {!isMobile && <span style={{ marginLeft: "auto", color: "var(--text-dim)", fontFamily: "var(--font-mono)", fontSize: 10 }}>Tab</span>}
              </div>
            )}
            {showFilter && (
              <div style={{ flexShrink: 0, padding: "6px 8px", borderBottom: "1px solid var(--border)" }}>
                <input
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                  onKeyDown={(event) => {
                    if (!onShowAll || event.key !== "Tab") return;
                    event.preventDefault();
                    switchScope();
                  }}
                  placeholder={t("chat.filterModels")}
                  aria-label={t("chat.filterModels")}
                  // On phones, focusing the filter opens the on-screen keyboard,
                  // which shrinks the viewport and pushes the list off-screen
                  // before the user has decided to filter. Tap to filter instead.
                  autoFocus={!isMobile}
                  autoComplete="off"
                  spellCheck={false}
                  style={{
                    boxSizing: "border-box",
                    width: "100%",
                    minWidth: isMobile ? 0 : 220,
                    padding: "5px 8px",
                    border: "1px solid var(--border)",
                    borderRadius: 5,
                    outline: "none",
                    background: "var(--bg)",
                    color: "var(--text)",
                    fontFamily: "var(--font-mono)",
                    fontSize: 11,
                  }}
                />
              </div>
            )}
            <div style={{ minHeight: 0, overflowY: "auto" }}>
              {onClear && !filter.trim() && (
                <button
                  type="button"
                  role="option"
                  aria-selected={!value}
                  className={`uwork-model-option-row is-field${!value ? " is-active" : ""}`}
                  onClick={() => {
                    setOpen(false);
                    setFilter("");
                    onClear();
                  }}
                >
                  <OptionLabel label={emptyLabel ?? t("i18n.default")} />
                  <span className="uwork-model-option-trailing">
                    <span className="uwork-model-check-slot" aria-hidden="true">
                      {!value && <CheckIcon />}
                    </span>
                  </span>
                </button>
              )}
              {modelsByProvider.length === 0 ? (
                <div style={{ padding: "8px 12px", color: "var(--text-dim)", fontSize: 12, whiteSpace: "nowrap" }}>
                  {!listed ? t("agents.modelsLoading") : filter.trim() ? t("chat.noMatchingModels") : t("chat.noAvailableModels")}
                </div>
              ) : modelsByProvider.map((group, index) => (
                <div key={group.provider}>
                  {modelsByProvider.length > 1 && (
                    <div
                      title={group.providerName === group.provider ? undefined : group.provider}
                      style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 12px 4px", borderTop: index > 0 || onClear ? "1px solid var(--border)" : "none", color: "var(--text-dim)", fontSize: 10, fontWeight: 600, letterSpacing: 0, textTransform: group.providerName === group.provider ? "uppercase" : "none" }}
                    >
                      <ProviderIcon id={group.provider} size={13} />
                      <span>{group.providerName}</span>
                    </div>
                  )}
                  {group.options.map((option) => {
                    const active = option.modelId === value?.modelId && option.provider === value?.provider;
                    return (
                      <button
                        key={`${option.provider}:${option.modelId}`}
                        type="button"
                        role="option"
                        aria-selected={active}
                        className={`uwork-model-option-row is-field${active ? " is-active" : ""}`}
                        onClick={() => choose(option)}
                      >
                        <ProviderIcon id={option.provider} modelId={option.modelId} size={14} />
                        <OptionLabel label={option.name} />
                        <span className="uwork-model-option-trailing">
                          {option.supportsVision && <VisionIcon />}
                          <span className="uwork-model-check-slot" aria-hidden="true">
                            {active && <CheckIcon />}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        );
      })()}
    </div>
  );
}

function OptionLabel({ label }: { label: string }) {
  return <span title={label} className="uwork-model-option-name">{label}</span>;
}

function VisionIcon() {
  return (
    <span className="uwork-model-vision-icon" title="支持视觉输入" aria-label="支持视觉输入">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    </span>
  );
}

function CheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}
