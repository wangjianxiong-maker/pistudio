"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ClaudePluginConfigScope,
  ClaudePluginsOverview,
  ClaudePluginSourceSpec,
  InstalledClaudePlugin,
  MarketplacePluginEntry,
} from "@/lib/claude-plugins";
import { refreshPluginVisuals } from "./MentionChip";
import { BlocksIcon, MessageCirclePlusIcon, PlusIcon, SearchIcon } from "./SidebarIcons";
import scopeStyles from "./PluginScopeMenu.module.css";
import {
  PluginScopeMenu,
  buildScopeProjectOptions,
  type PluginScopeProjectOption,
} from "./PluginScopeMenu";

export type { PluginScopeProjectOption };

interface PluginMarketPanelProps {
  cwd?: string | null;
  projects?: readonly PluginScopeProjectOption[];
  onOpenNativePlugins: () => void;
  onCreatePluginByChat: (initialPrompt: string) => void;
  onSelectComposerPlugin?: (id: string) => void;
  onOpenUiPlugin?: (plugin: {
    id: string;
    name: string;
    displayName: string;
    description: string;
    icon?: string;
    version?: string;
    author?: string;
    homepage?: string;
    hasUi: boolean;
    skills: string[];
    commands: string[];
    mcpServers: string[];
  }) => void;
}

type PageView = "store" | "detail" | "manage";
type StoreSegment = "public" | "personal";
type ImportMode = "local" | "git" | "skillhub";

interface SessionReloadFailure {
  sessionId: string;
  error: string;
}

interface SessionReloadSync {
  reloadedIds?: string[];
  deferredIds?: string[];
  failed?: SessionReloadFailure[];
}

interface UnifiedPluginItem {
  id: string;
  name: string;
  displayName: string;
  description: string;
  version?: string;
  author: string;
  category: string;
  marketplace: string;
  origin: "iwork" | "claude" | "personal";
  icon?: string;
  heroImage?: string;
  examplePrompts?: string[];
  keywords?: string[];
  componentTypes?: string[];
  homepage?: string;
  source?: ClaudePluginSourceSpec;
  unavailableReason?: string;
  installed: boolean;
  enabled: boolean;
  installedInfo?: InstalledClaudePlugin;
}

const EMPTY_OVERVIEW: ClaudePluginsOverview = {
  installed: [],
  configScope: "user",
  cwd: null,
  marketplace: [],
  marketplaces: [],
};

const CATEGORY_VISIBLE_LIMIT = 6;

const CATEGORY_ORDER: readonly string[] = [
  "productivity",
  "developer-tools",
  "utilities",
  "finance",
  "legal",
  "template",
];
const FALLBACK_CATEGORY_ID = "other";

const KNOWN_CATEGORY_LABELS: Record<string, string> = {
  productivity: "生产力",
  "developer-tools": "开发者工具",
  development: "开发者工具",
  utilities: "实用工具",
  guides: "实用工具",
  "游戏/3D": "游戏/3D",
  finance: "金融",
  legal: "法律",
  template: "模板",
  other: "其他",
  general: "其他",
};

const DOC_UI_PRIORITY_ORDER = ["pdf", "presentations", "spreadsheets", "documents"];

function isUiAppPlugin(item: Pick<UnifiedPluginItem, "name" | "componentTypes">): boolean {
  return Array.isArray(item.componentTypes) && item.componentTypes.includes("ui");
}

function resolveOriginalCategory(rawCategory: string): { id: string; label: string } {
  const normalized = (rawCategory || "other").trim();
  const key = normalized === "guides" ? "utilities" : normalized;
  return {
    id: key,
    label: KNOWN_CATEGORY_LABELS[key] ?? key,
  };
}

function componentTypeLabel(type: string): string {
  switch (type.toLowerCase()) {
    case "ui":
      return "应用界面";
    case "skill":
      return "技能";
    case "mcp":
      return "MCP 服务";
    case "command":
      return "斜杠命令";
    case "hook":
      return "钩子";
    case "agent":
    case "subagent":
      return "子代理";
    default:
      return type;
  }
}

function marketplaceDisplayLabel(id: string): string {
  if (id === "zcode-plugins-official") return "iWork 官方市场";
  if (id === "claude-plugins-official") return "Claude 官方社区";
  if (id === "pistudio") return "PiStudio 远程市场";
  if (id === "local-cache") return "本机缓存";
  if (id === "local-import") return "本地导入";
  if (id === "git-import") return "Git 导入";
  if (id === "skillhub") return "SkillHub";
  return id;
}

const CREATE_PLUGIN_PROMPT = `请帮我创建一个兼容 iWork / Claude Code 格式的插件，目录结构包含：
- .claude-plugin/plugin.json（填写 name、displayName、version、description、author）
- skills/<skill-name>/SKILL.md（核心技能说明）
- 可选 commands/*.md（斜杠命令）或 .mcp.json（如需 MCP 工具）

先向我确认我想做的插件主题和能力，然后在当前工作空间生成完整插件目录，完成后告诉我插件目录的绝对路径，方便我直接点击「插件市场 -> 添加 -> 导入本地插件」安装使用。`;

function RefreshIcon({ spinning = false }: { spinning?: boolean }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={spinning ? { animation: "spin 0.8s linear infinite" } : undefined}
    >
      <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
      <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
      <path d="M16 16h5v5" />
    </svg>
  );
}

function PluginAvatar({
  icon,
  name,
  size = 40,
}: {
  icon?: string;
  name: string;
  size?: number;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const initial = (name.trim()[0] || "P").toUpperCase();
  if (icon && !imgFailed) {
    return (
      <div className="iwork-plugin-avatar" style={{ width: size, height: size }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          key={icon}
          src={icon}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          style={{ width: "100%", height: "100%", objectFit: "cover", borderRadius: "inherit" }}
        />
      </div>
    );
  }
  return (
    <div
      className="iwork-plugin-avatar is-fallback"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }}
      aria-hidden="true"
    >
      {initial}
    </div>
  );
}

export function PluginMarketPanel({
  cwd,
  projects = [],
  onOpenNativePlugins,
  onCreatePluginByChat,
  onSelectComposerPlugin,
  onOpenUiPlugin,
}: PluginMarketPanelProps) {
  const [overview, setOverview] = useState<ClaudePluginsOverview>(EMPTY_OVERVIEW);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloadFailures, setReloadFailures] = useState<SessionReloadFailure[]>([]);
  const [retryingReload, setRetryingReload] = useState(false);

  const [view, setView] = useState<PageView>("store");
  const [detailOriginView, setDetailOriginView] = useState<"store" | "manage">("store");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<"commands" | "skills" | "more">("commands");
  useEffect(() => { setDetailTab("commands"); }, [selectedId]);
  const [segment, setSegment] = useState<StoreSegment>("public");
  // ZCode parity: management defaults to "user" (global) and lets the user switch to any project.
  const [selectedScopeKey, setSelectedScopeKey] = useState<string>("user");
  const [query, setQuery] = useState("");
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());
  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>({});

  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const addMenuRef = useRef<HTMLDivElement>(null);
  const loadSeqRef = useRef(0);
  const activeRead = useRef<AbortController | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [importMode, setImportMode] = useState<ImportMode>("local");
  const [localPath, setLocalPath] = useState("");
  const [gitUrl, setGitUrl] = useState("");
  const [gitSubdir, setGitSubdir] = useState("");
  const [skillhubSlug, setSkillhubSlug] = useState("");
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  // Merge real projects only (exclude per-task temporary directories like ~/.pi/workspace/* or ~/pi-cwd/*).
  const projectOptions = useMemo<PluginScopeProjectOption[]>(
    () => buildScopeProjectOptions(cwd, projects),
    [cwd, projects],
  );

  // If the previously selected scope was removed/temporary, fall back to "user".
  useEffect(() => {
    if (selectedScopeKey !== "user" && !projectOptions.some((p) => p.cwd === selectedScopeKey)) {
      setSelectedScopeKey("user");
    }
  }, [selectedScopeKey, projectOptions]);

  // Store view always reads & writes User (global) layer, matching ZCode PluginStorePage.
  // Manage view (and details opened from manage) reads & writes selectedScopeKey ("user" or workspace cwd).
  const activeConfigScope: ClaudePluginConfigScope =
    view === "store" || (view === "detail" && detailOriginView === "store")
      ? "user"
      : selectedScopeKey === "user"
        ? "user"
        : "workspace";
  const activeScopeCwd = activeConfigScope === "workspace" ? selectedScopeKey : null;

  useEffect(() => {
    const onDocMouseDown = (e: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  }, []);

  const loadOverview = useCallback(async (opts?: { silent?: boolean; forceRefresh?: boolean }) => {
    const silent = opts?.silent ?? false;
    const forceRefresh = opts?.forceRefresh ?? false;
    const seq = ++loadSeqRef.current;
    activeRead.current?.abort();
    const controller = new AbortController();
    activeRead.current = controller;
    if (!silent) setLoading(true);
    setRefreshing(forceRefresh);
    try {
      const params = new URLSearchParams();
      params.set("configScope", activeConfigScope);
      if (activeScopeCwd) params.set("cwd", activeScopeCwd);
      if (forceRefresh) params.set("refresh", "1");
      const res = await fetch(`/api/claude-plugins?${params.toString()}`, { cache: "no-store", signal: controller.signal });
      const data = await res.json().catch(() => ({}));
      if (seq !== loadSeqRef.current) return;
      if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : "加载插件失败");
      setOverview({
        installed: Array.isArray(data.installed) ? data.installed : [],
        configScope: data.configScope === "workspace" ? "workspace" : "user",
        cwd: typeof data.cwd === "string" ? data.cwd : null,
        marketplace: Array.isArray(data.marketplace) ? data.marketplace : [],
        marketplaces: Array.isArray(data.marketplaces) ? data.marketplaces : [],
      });
      setError(data.marketWarning ?? null);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(err instanceof Error ? err.message : "加载插件失败");
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
        if (forceRefresh) setRefreshing(false);
      }
    }
  }, [activeConfigScope, activeScopeCwd]);

  useEffect(() => {
    void loadOverview();
    return () => {
      loadSeqRef.current++;
      activeRead.current?.abort();
    };
  }, [loadOverview]);

  const installedById = useMemo(
    () => new Map(overview.installed.map((p) => [p.id, p])),
    [overview.installed],
  );

  const publicItems = useMemo<UnifiedPluginItem[]>(() => {
    return overview.marketplace.map((entry: MarketplacePluginEntry) => {
      const inst = installedById.get(entry.id);
      return {
        id: entry.id,
        name: entry.name,
        displayName: entry.displayName,
        description: entry.description,
        version: inst?.version ?? entry.version,
        author: entry.author,
        category: entry.category,
        marketplace: entry.marketplace,
        origin: entry.origin,
        icon: entry.icon ?? inst?.icon,
        heroImage: entry.heroImage,
        examplePrompts: entry.examplePrompts,
        keywords: entry.keywords,
        componentTypes: entry.componentTypes,
        homepage: entry.homepage,
        source: entry.source,
        unavailableReason: entry.unavailableReason,
        installed: Boolean(inst),
        enabled: inst?.enabled ?? false,
        installedInfo: inst,
      };
    });
  }, [overview.marketplace, installedById]);

  const personalItems = useMemo<UnifiedPluginItem[]>(() => {
    const publicIdSet = new Set(publicItems.map((i) => i.id));
    return overview.installed
      .filter((inst) => inst.marketplace === "local-import" || inst.marketplace === "git-import" || !publicIdSet.has(inst.id))
      .map((inst) => ({
        id: inst.id,
        name: inst.name,
        displayName: inst.displayName,
        description: inst.description,
        version: inst.version,
        author: inst.author,
        category: inst.category || "utilities",
        marketplace: inst.marketplace,
        origin: "personal",
        icon: inst.icon,
        homepage: inst.homepage,
        installed: true,
        enabled: inst.enabled,
        installedInfo: inst,
      }));
  }, [overview.installed, publicItems]);

  const allInstalledItems = useMemo<UnifiedPluginItem[]>(() => {
    const marketById = new Map(publicItems.map((i) => [i.id, i]));
    return overview.installed.map((inst) => {
      const m = marketById.get(inst.id);
      return {
        id: inst.id,
        name: inst.name,
        displayName: m?.displayName ?? inst.displayName,
        description: m?.description || inst.description,
        version: inst.version,
        author: inst.author,
        category: m?.category ?? inst.category ?? "utilities",
        marketplace: inst.marketplace,
        origin: m?.origin ?? "personal",
        icon: m?.icon ?? inst.icon,
        heroImage: m?.heroImage,
        examplePrompts: m?.examplePrompts,
        keywords: m?.keywords,
        componentTypes: m?.componentTypes,
        homepage: inst.homepage ?? m?.homepage,
        source: m?.source,
        unavailableReason: m?.unavailableReason,
        installed: true,
        enabled: inst.enabled,
        installedInfo: inst,
      };
    });
  }, [overview.installed, publicItems]);

  const selectedItem = useMemo(() => {
    if (!selectedId) return null;
    return (
      allInstalledItems.find((i) => i.id === selectedId) ??
      publicItems.find((i) => i.id === selectedId) ??
      null
    );
  }, [selectedId, allInstalledItems, publicItems]);
  const detailCommands = useMemo(() => {
    if (!selectedItem?.installedInfo) return [];
    return selectedItem.installedInfo.resourceDetails?.commands
      ?? selectedItem.installedInfo.resources.commands.map((name) => ({ name, description: "" }));
  }, [selectedItem]);
  const detailSkills = useMemo(() => {
    if (!selectedItem?.installedInfo) return [];
    return selectedItem.installedInfo.resourceDetails?.skills
      ?? selectedItem.installedInfo.resources.skills.map((name) => ({ name, description: "" }));
  }, [selectedItem]);
  const activeDetailTab = detailTab === "commands" && detailCommands.length === 0 && detailSkills.length > 0
    ? "skills"
    : detailTab === "skills" && detailSkills.length === 0 && detailCommands.length > 0
      ? "commands"
      : detailTab;

  const matchesQuery = useCallback(
    (item: UnifiedPluginItem) => {
      const q = query.trim().toLowerCase();
      if (!q) return true;
      return `${item.displayName} ${item.name} ${item.description} ${item.author} ${(item.keywords ?? []).join(" ")}`
        .toLowerCase()
        .includes(q);
    },
    [query],
  );

  const filteredPublic = useMemo(() => publicItems.filter(matchesQuery), [publicItems, matchesQuery]);
  const filteredPersonal = useMemo(() => personalItems.filter(matchesQuery), [personalItems, matchesQuery]);
  const filteredInstalled = useMemo(() => allInstalledItems.filter(matchesQuery), [allInstalledItems, matchesQuery]);

  const publicCategoryGroups = useMemo(() => {
    const uiApps: UnifiedPluginItem[] = [];
    const buckets = new Map<string, { id: string; label: string; items: UnifiedPluginItem[] }>();
    for (const item of filteredPublic) {
      if (isUiAppPlugin(item)) {
        uiApps.push(item);
        continue;
      }
      const { id, label } = resolveOriginalCategory(item.category);
      let bucket = buckets.get(id);
      if (!bucket) {
        bucket = { id, label, items: [] };
        buckets.set(id, bucket);
      }
      bucket.items.push(item);
    }
    const orderedCategories = Array.from(buckets.values()).sort((a, b) => {
      if (a.id === b.id) return 0;
      if (a.id === FALLBACK_CATEGORY_ID) return 1;
      if (b.id === FALLBACK_CATEGORY_ID) return -1;
      const ai = CATEGORY_ORDER.indexOf(a.id);
      const bi = CATEGORY_ORDER.indexOf(b.id);
      if (ai !== -1 && bi !== -1) return ai - bi;
      if (ai !== -1) return -1;
      if (bi !== -1) return 1;
      return a.id < b.id ? -1 : 1;
    });
    uiApps.sort((a, b) => {
      const ai = DOC_UI_PRIORITY_ORDER.indexOf(a.name);
      const bi = DOC_UI_PRIORITY_ORDER.indexOf(b.name);
      if (ai !== -1 && bi !== -1) return ai - bi;
      if (ai !== -1) return -1;
      if (bi !== -1) return 1;
      return 0;
    });
    for (const bucket of orderedCategories) {
      bucket.items.sort((a, b) => a.displayName.localeCompare(b.displayName, "zh-CN"));
    }
    const groups: Array<{ id: string; label: string; items: UnifiedPluginItem[] }> = [];
    if (uiApps.length > 0) groups.push({ id: "ui-apps", label: "应用插件", items: uiApps });
    groups.push(...orderedCategories);
    return groups;
  }, [filteredPublic]);

  const applySessionSyncFeedback = useCallback((sync: SessionReloadSync | undefined, baseMsg?: string) => {
    const failed = Array.isArray(sync?.failed) ? sync.failed : [];
    const deferred = Array.isArray(sync?.deferredIds) ? sync.deferredIds : [];
    setReloadFailures(failed);
    if (baseMsg) {
      if (deferred.length > 0) {
        setNotice(`${baseMsg}（${deferred.length} 个运行中对话将在当前轮结束后自动更新）`);
      } else {
        setNotice(baseMsg);
      }
    }
  }, []);

  const runAction = useCallback(
    async (key: string, payload: Record<string, unknown>, successMsg?: string) => {
      setBusyIds((prev) => new Set(prev).add(key));
      setError(null);
      setNotice(null);
      try {
        const res = await fetch("/api/claude-plugins", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            configScope: activeConfigScope,
            ...(activeScopeCwd ? { cwd: activeScopeCwd } : {}),
            ...payload,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : "操作失败");
        refreshPluginVisuals();
        if (data.overview) setOverview(data.overview);
        else await loadOverview({ silent: true });
        applySessionSyncFeedback(data.sessionSync as SessionReloadSync | undefined, successMsg);
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : "操作失败");
        return false;
      } finally {
        setBusyIds((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }
    },
    [activeConfigScope, activeScopeCwd, loadOverview, applySessionSyncFeedback],
  );

  const handleRetryReload = useCallback(async () => {
    if (reloadFailures.length === 0 || retryingReload) return;
    setRetryingReload(true);
    try {
      const res = await fetch("/api/claude-plugins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "retry_reload",
          sessionIds: reloadFailures.map((f) => f.sessionId),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : "重试重载失败");
      applySessionSyncFeedback(data.sessionSync as SessionReloadSync | undefined, "已重试更新受影响的对话");
    } catch (err) {
      setError(err instanceof Error ? err.message : "重试重载失败");
    } finally {
      setRetryingReload(false);
    }
  }, [reloadFailures, retryingReload, applySessionSyncFeedback]);

  const handleInstall = useCallback(
    (item: UnifiedPluginItem) => {
      if (!item.source) return;
      void runAction(
        item.id,
        {
          action: "install",
          id: item.id,
          name: item.name,
          displayName: item.displayName,
          description: item.description,
          version: item.version,
          author: item.author,
          category: item.category,
          marketplace: item.marketplace,
          icon: item.icon,
          homepage: item.homepage,
          source: item.source,
        },
        `已安装「${item.displayName}」`,
      );
    },
    [runAction],
  );

  const handleToggleEnabled = useCallback(
    (item: UnifiedPluginItem) => {
      const nextEnabled = !item.enabled;
      const msg = activeConfigScope === "workspace"
        ? nextEnabled
          ? `已在当前项目启用「${item.displayName}」（覆盖用户默认）`
          : `已在当前项目停用「${item.displayName}」（覆盖用户默认）`
        : undefined;
      void runAction(
        item.id,
        { action: nextEnabled ? "enable" : "disable", id: item.id },
        msg,
      );
    },
    [activeConfigScope, runAction],
  );

  const handleResetOverride = useCallback(
    (item: UnifiedPluginItem) => {
      void runAction(
        item.id,
        { action: "reset_override", id: item.id },
        `已将「${item.displayName}」恢复为用户默认`,
      );
    },
    [runAction],
  );

  const handleOpenPlugin = useCallback(
    async (item: UnifiedPluginItem, customPrompt?: string) => {
      if (item.installed && !item.enabled) {
        await runAction(item.id, { action: "enable", id: item.id });
        return;
      }
      if ((item.id === "computer-use" || item.id === "browser-use") && onSelectComposerPlugin) {
        onSelectComposerPlugin(item.id);
        return;
      }
      if (!customPrompt && isUiAppPlugin(item) && onOpenUiPlugin) {
        onOpenUiPlugin({
          id: item.id,
          name: item.name,
          displayName: item.displayName,
          description: item.description,
          icon: item.icon,
          version: item.version,
          author: item.author,
          homepage: item.homepage,
          hasUi: true,
          skills: item.installedInfo?.resources.skills ?? [],
          commands: item.installedInfo?.resources.commands ?? [],
          mcpServers: item.installedInfo?.resources.mcpServers ?? [],
        });
        return;
      }
      if (customPrompt) {
        onCreatePluginByChat(customPrompt);
        return;
      }
      const skills = item.installedInfo?.resources.skills ?? [];
      const commands = item.installedInfo?.resources.commands ?? [];
      if (commands.length > 0) {
        onCreatePluginByChat(`/${commands[0]} `);
        return;
      }
      if (skills.length > 0) {
        onCreatePluginByChat(`/skill:${skills[0]} `);
        return;
      }
      onCreatePluginByChat(
        `请使用插件「${item.displayName}」协助我完成任务，先介绍可用能力并询问我的需求。`,
      );
    },
    [onCreatePluginByChat, onSelectComposerPlugin, onOpenUiPlugin, runAction],
  );

  const handleUninstall = useCallback(
    async (item: UnifiedPluginItem) => {
      if (!window.confirm(`确定卸载插件「${item.displayName}」吗？`)) return;
      const ok = await runAction(
        item.id,
        { action: "uninstall", id: item.id },
        `已卸载「${item.displayName}」`,
      );
      if (ok && view === "detail" && item.origin === "personal") {
        setView(detailOriginView);
      }
    },
    [runAction, view, detailOriginView],
  );

  const handleImportSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setImportError(null);
      let source: ClaudePluginSourceSpec;
      if (importMode === "local") {
        if (!localPath.trim()) {
          setImportError("请输入本地插件目录或 .zip 压缩包路径");
          return;
        }
        source = { type: "local", path: localPath.trim() };
      } else if (importMode === "skillhub") {
        if (!skillhubSlug.trim()) {
          setImportError("请输入 SkillHub 专家包链接或标识");
          return;
        }
        source = { type: "skillhub", slug: skillhubSlug.trim() };
      } else {
        if (!gitUrl.trim()) {
          setImportError("请输入 Git 仓库地址或 owner/repo");
          return;
        }
        source = {
          type: "git",
          url: gitUrl.trim(),
          subdir: gitSubdir.trim() || undefined,
        };
      }
      setImporting(true);
      try {
        const res = await fetch("/api/claude-plugins", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "install",
            configScope: activeConfigScope,
            ...(activeScopeCwd ? { cwd: activeScopeCwd } : {}),
            source,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : "导入失败");
        refreshPluginVisuals();
        if (data.overview) setOverview(data.overview);
        setImportOpen(false);
        setLocalPath("");
        setGitUrl("");
        setGitSubdir("");
        setSkillhubSlug("");
        applySessionSyncFeedback(
          data.sessionSync as SessionReloadSync | undefined,
          `已导入「${data.plugin?.displayName ?? "插件"}」`,
        );
      } catch (err) {
        setImportError(err instanceof Error ? err.message : "导入失败");
      } finally {
        setImporting(false);
      }
    },
    [importMode, localPath, gitUrl, gitSubdir, skillhubSlug, activeConfigScope, activeScopeCwd, applySessionSyncFeedback],
  );

  const renderAddDropdown = () => (
    <div ref={addMenuRef} className="iwork-add-menu-wrap">
      <button
        type="button"
        className="iwork-header-btn"
        onClick={() => setAddMenuOpen((v) => !v)}
      >
        <PlusIcon size={14} />
        <span>添加</span>
      </button>
      {addMenuOpen && (
        <div className="iwork-dropdown-menu motion-open-down" role="menu">
          <button
            type="button"
            className="iwork-dropdown-item"
            role="menuitem"
            onClick={() => {
              setAddMenuOpen(false);
              onCreatePluginByChat(CREATE_PLUGIN_PROMPT);
            }}
          >
            <MessageCirclePlusIcon size={14} />
            <span>通过对话创建插件</span>
          </button>
          <button
            type="button"
            className="iwork-dropdown-item"
            role="menuitem"
            onClick={() => {
              setAddMenuOpen(false);
              setImportMode("local");
              setImportError(null);
              setImportOpen(true);
            }}
          >
            <PlusIcon size={14} />
            <span>导入本地文件夹 / ZIP</span>
          </button>
          <button
            type="button"
            className="iwork-dropdown-item"
            role="menuitem"
            onClick={() => {
              setAddMenuOpen(false);
              setImportMode("git");
              setImportError(null);
              setImportOpen(true);
            }}
          >
            <BlocksIcon size={14} />
            <span>从 GitHub 仓库导入</span>
          </button>
          <button
            type="button"
            className="iwork-dropdown-item"
            role="menuitem"
            onClick={() => {
              setAddMenuOpen(false);
              setImportMode("skillhub");
              setImportError(null);
              setImportOpen(true);
            }}
          >
            <BlocksIcon size={14} />
            <span>从 SkillHub 安装专家包</span>
          </button>
        </div>
      )}
    </div>
  );

  const renderStatusBanners = () => (
    <>
      {error && (
        <div className="automations-error-banner" role="alert">
          <span>{error}</span>
          <button type="button" className="automations-link-btn" onClick={() => setError(null)}>
            关闭
          </button>
        </div>
      )}
      {notice && (
        <div className="plugin-market-notice" role="status">
          <span>{notice}</span>
          <button type="button" className="automations-link-btn" onClick={() => setNotice(null)}>
            关闭
          </button>
        </div>
      )}
      {reloadFailures.length > 0 && (
        <div className="automations-error-banner" role="alert">
          <span>
            {reloadFailures.length} 个已打开对话更新插件配置失败：{reloadFailures[0]?.error}
          </span>
          <button
            type="button"
            className="automations-link-btn"
            disabled={retryingReload}
            onClick={() => void handleRetryReload()}
          >
            {retryingReload ? "重试中…" : "重试重载"}
          </button>
        </div>
      )}
    </>
  );

  // Unified clean card used in both Store and Manage views (matching ZCode PluginStoreCard).
  const renderPluginCard = (item: UnifiedPluginItem, options?: { showResetOverride?: boolean }) => {
    const busy = busyIds.has(item.id);
    const showReset = Boolean(
      options?.showResetOverride
      && activeConfigScope === "workspace"
      && item.installedInfo?.hasWorkspaceOverride,
    );
    return (
      <div
        key={item.id}
        role="button"
        tabIndex={0}
        className="iwork-card-row"
        onClick={() => {
          setDetailOriginView(view === "manage" ? "manage" : "store");
          setSelectedId(item.id);
          setView("detail");
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setDetailOriginView(view === "manage" ? "manage" : "store");
            setSelectedId(item.id);
            setView("detail");
          }
        }}
      >
        <PluginAvatar icon={item.icon} name={item.displayName} size={40} />
        <div className="iwork-card-row-info">
          <div className="iwork-card-row-title">{item.displayName}</div>
          <div className="iwork-card-row-desc">
            {item.description || "兼容 Claude / iWork 的扩展插件"}
          </div>
        </div>
        <div className="iwork-card-row-actions" onClick={(e) => e.stopPropagation()}>
          {item.installed ? (
            <>
              {showReset && (
                <button
                  type="button"
                  className={scopeStyles.resetBtn}
                  disabled={busy}
                  title="删除本项目覆盖，恢复继承用户默认状态"
                  onClick={() => handleResetOverride(item)}
                >
                  恢复默认
                </button>
              )}
              <button
                type="button"
                className="iwork-pill-btn"
                disabled={busy}
                onClick={() => void (item.enabled ? handleOpenPlugin(item) : handleToggleEnabled(item))}
              >
                {item.enabled ? "打开" : "启用"}
              </button>
              <label className="automation-switch" aria-label={item.enabled ? "停用" : "启用"}>
                <input
                  type="checkbox"
                  checked={item.enabled}
                  disabled={busy}
                  onChange={() => handleToggleEnabled(item)}
                />
                <span className="automation-switch-track" />
              </label>
            </>
          ) : (
            <button
              type="button"
              className="iwork-pill-btn"
              disabled={busy || Boolean(item.unavailableReason)}
              title={item.unavailableReason}
              onClick={() => handleInstall(item)}
            >
              {busy ? "安装中" : item.unavailableReason ? "缺少依赖" : "安装"}
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="automations-page">
      <div className="automations-container iwork-store-container">
        {view === "detail" && selectedItem ? (
          <div className="iwork-detail-view">
            <div className="iwork-store-header">
              <button
                type="button"
                className="iwork-header-btn"
                onClick={() => setView(detailOriginView)}
              >
                ← 返回{detailOriginView === "manage" ? "插件管理" : "插件市场"}
              </button>
            </div>

            {renderStatusBanners()}

            <div className="iwork-detail-hero">
              <PluginAvatar icon={selectedItem.icon} name={selectedItem.displayName} size={64} />
              <div className="iwork-detail-hero-info">
                <h1 className="iwork-detail-title">{selectedItem.displayName}</h1>
              </div>
              <div className="iwork-detail-actions">
                {selectedItem.installed ? (
                  <>
                    <span className={`iwork-expert-enabled-label${selectedItem.enabled ? " is-on" : ""}`}>
                      {selectedItem.enabled ? "已启用" : "未启用"}
                    </span>
                    <label className="automation-switch" aria-label={selectedItem.enabled ? "停用" : "启用"}>
                      <input
                        type="checkbox"
                        checked={selectedItem.enabled}
                        disabled={busyIds.has(selectedItem.id)}
                        onChange={() => handleToggleEnabled(selectedItem)}
                      />
                      <span className="automation-switch-track" />
                    </label>
                  </>
                ) : null}
              </div>
            </div>

            <p className="iwork-detail-desc">
              {selectedItem.description || "兼容 Claude Code / iWork 的扩展插件。"}
            </p>

            <div className="iwork-expert-stats">
              <div>
                <strong>{selectedItem.author || "社区"}</strong>
                <span>开发者</span>
              </div>
              <div>
                <strong>{selectedItem.version ? `v${selectedItem.version}` : "—"}</strong>
                <span>版本</span>
              </div>
              <div>
                <strong>{isUiAppPlugin(selectedItem) ? "应用插件" : resolveOriginalCategory(selectedItem.category).label}</strong>
                <span>分类</span>
              </div>
            </div>

            {selectedItem.installed ? (
              <>
                <div className="iwork-expert-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeDetailTab === "commands"}
                    className={`iwork-expert-tab${activeDetailTab === "commands" ? " is-active" : ""}`}
                    onClick={() => setDetailTab("commands")}
                  >
                    快捷命令
                    <span>{detailCommands.length}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeDetailTab === "skills"}
                    className={`iwork-expert-tab${activeDetailTab === "skills" ? " is-active" : ""}`}
                    onClick={() => setDetailTab("skills")}
                  >
                    知识技能
                    <span>{detailSkills.length}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeDetailTab === "more"}
                    className={`iwork-expert-tab${activeDetailTab === "more" ? " is-active" : ""}`}
                    onClick={() => setDetailTab("more")}
                  >
                    更多
                  </button>
                </div>

                {activeDetailTab === "commands" ? (
                  detailCommands.length > 0 ? (
                    <div className="iwork-expert-grid">
                      {detailCommands.map((command) => (
                        <div key={command.name} className="iwork-expert-item">
                          <div className="iwork-expert-item-info">
                            <div className="iwork-expert-item-title">{command.name}</div>
                            <div className="iwork-expert-item-desc">{command.description || "插件提供的快捷命令"}</div>
                          </div>
                          <button
                            type="button"
                            className="iwork-expert-use"
                            disabled={!selectedItem.enabled}
                            title={selectedItem.enabled ? `在新对话中使用 /${command.name}` : "请先启用插件"}
                            aria-label={`使用命令 ${command.name}`}
                            onClick={() => void handleOpenPlugin(selectedItem, `/${command.name} `)}
                          >
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M5 12h14" /><path d="m13 6 6 6-6 6" />
                            </svg>
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="iwork-detail-comp-empty">该插件没有快捷命令。</div>
                  )
                ) : activeDetailTab === "skills" ? (
                  detailSkills.length > 0 ? (
                    <div className="iwork-expert-grid">
                      {detailSkills.map((skill) => (
                        <div key={skill.name} className="iwork-expert-item">
                          <div className="iwork-expert-item-info">
                            <div className="iwork-expert-item-title">{skill.name}</div>
                            <div className="iwork-expert-item-desc">{skill.description || "插件提供的知识技能"}</div>
                          </div>
                          <button
                            type="button"
                            className="iwork-expert-use"
                            disabled={!selectedItem.enabled}
                            title={selectedItem.enabled ? `在新对话中使用 /skill:${skill.name}` : "请先启用插件"}
                            aria-label={`使用技能 ${skill.name}`}
                            onClick={() => void handleOpenPlugin(selectedItem, `/skill:${skill.name} `)}
                          >
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M5 12h14" /><path d="m13 6 6 6-6 6" />
                            </svg>
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="iwork-detail-comp-empty">该插件没有知识技能。</div>
                  )
                ) : (
                  <>
                    {selectedItem.examplePrompts && selectedItem.examplePrompts.length > 0 && (
                      <section className="iwork-detail-section">
                        <h2 className="iwork-detail-section-title">示例用法</h2>
                        <div className="iwork-detail-prompts">
                          {selectedItem.examplePrompts.map((prompt, idx) => (
                            <button
                              key={idx}
                              type="button"
                              className="iwork-detail-prompt-chip"
                              disabled={!selectedItem.enabled}
                              title={selectedItem.enabled ? undefined : "请先启用插件"}
                              onClick={() => void handleOpenPlugin(selectedItem, prompt)}
                            >
                              <span>{prompt}</span>
                              <span className="iwork-detail-prompt-arrow" aria-hidden="true">→</span>
                            </button>
                          ))}
                        </div>
                      </section>
                    )}

                    {selectedItem.installedInfo && selectedItem.installedInfo.resources.mcpServers.length > 0 && (
                      <section className="iwork-detail-section">
                        <h2 className="iwork-detail-section-title">
                          MCP 服务（{selectedItem.installedInfo?.resources.mcpServers.length ?? 0}）
                        </h2>
                        <div className="iwork-detail-chip-list">
                          {(selectedItem.installedInfo?.resources.mcpServers ?? []).map((m) => (
                            <span key={m} className="iwork-detail-chip">{m}</span>
                          ))}
                        </div>
                      </section>
                    )}

                    <section className="iwork-detail-section">
                      <h2 className="iwork-detail-section-title">信息</h2>
                      <div className="iwork-detail-info-grid">
                        <div className="iwork-detail-info-cell">
                          <span className="iwork-detail-info-key">标识</span>
                          <span className="iwork-detail-info-val automations-mono">{selectedItem.name}</span>
                        </div>
                        <div className="iwork-detail-info-cell">
                          <span className="iwork-detail-info-key">作者</span>
                          <span className="iwork-detail-info-val">{selectedItem.author || "社区"}</span>
                        </div>
                        <div className="iwork-detail-info-cell">
                          <span className="iwork-detail-info-key">分类</span>
                          <span className="iwork-detail-info-val">{isUiAppPlugin(selectedItem) ? "应用插件" : resolveOriginalCategory(selectedItem.category).label}</span>
                        </div>
                        <div className="iwork-detail-info-cell">
                          <span className="iwork-detail-info-key">来源</span>
                          <span className="iwork-detail-info-val">{marketplaceDisplayLabel(selectedItem.marketplace)}</span>
                        </div>
                        {selectedItem.version && (
                          <div className="iwork-detail-info-cell">
                            <span className="iwork-detail-info-key">版本</span>
                            <span className="iwork-detail-info-val">v{selectedItem.version}</span>
                          </div>
                        )}
                        {selectedItem.homepage && (
                          <div className="iwork-detail-info-cell">
                            <span className="iwork-detail-info-key">主页</span>
                            <a
                              href={selectedItem.homepage}
                              target="_blank"
                              rel="noreferrer"
                              className="iwork-detail-info-link"
                            >
                              {selectedItem.homepage}
                            </a>
                          </div>
                        )}
                        <div className="iwork-detail-info-cell is-full">
                          <span className="iwork-detail-info-key">安装路径</span>
                          <code className="iwork-detail-info-val automations-mono">
                            {selectedItem.installedInfo?.installPath}
                          </code>
                        </div>
                        {selectedItem.keywords && selectedItem.keywords.length > 0 && (
                          <div className="iwork-detail-info-cell is-full">
                            <span className="iwork-detail-info-key">关键词</span>
                            <div className="iwork-detail-chip-list">
                              {selectedItem.keywords.map((kw) => (
                                <span key={kw} className="iwork-detail-chip">{kw}</span>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </section>

                    <div className="iwork-expert-manage">
                      {activeConfigScope === "workspace" && selectedItem.installedInfo?.hasWorkspaceOverride && (
                        <button
                          type="button"
                          className="iwork-header-btn"
                          disabled={busyIds.has(selectedItem.id)}
                          onClick={() => handleResetOverride(selectedItem)}
                        >
                          恢复用户默认
                        </button>
                      )}
                      <button
                        type="button"
                        className="iwork-header-btn is-danger"
                        disabled={busyIds.has(selectedItem.id)}
                        onClick={() => void handleUninstall(selectedItem)}
                      >
                        卸载
                      </button>
                    </div>
                  </>
                )}
              </>
            ) : (
              <div className="iwork-detail-components">
                <div className="iwork-detail-comp-block">
                  <div className="iwork-detail-comp-head">包含能力</div>
                  <div className="iwork-detail-chip-list">
                    {selectedItem.componentTypes && selectedItem.componentTypes.length > 0 ? (
                      selectedItem.componentTypes.map((ct) => (
                        <span key={ct} className="iwork-detail-chip">{componentTypeLabel(ct)}</span>
                      ))
                    ) : (
                      <span className="iwork-detail-chip">技能 / 斜杠命令 / MCP 扩展</span>
                    )}
                  </div>
                </div>
              </div>
            )}

            <div className="iwork-expert-footer">
              {selectedItem.installed ? (
                <button
                  type="button"
                  className="iwork-pill-btn is-primary"
                  disabled={busyIds.has(selectedItem.id)}
                  onClick={() => void (selectedItem.enabled ? handleOpenPlugin(selectedItem) : handleToggleEnabled(selectedItem))}
                >
                  {selectedItem.enabled ? "去使用" : "启用"}
                </button>
              ) : (
                <button
                  type="button"
                  className="iwork-pill-btn is-primary"
                  disabled={busyIds.has(selectedItem.id) || Boolean(selectedItem.unavailableReason)}
                  title={selectedItem.unavailableReason}
                  onClick={() => handleInstall(selectedItem)}
                >
                  {busyIds.has(selectedItem.id) ? "安装中" : selectedItem.unavailableReason ? "缺少依赖" : "安装"}
                </button>
              )}
            </div>
          </div>
        ) : view === "manage" ? (
          <>
            <div className="iwork-store-header">
              <div className="iwork-store-header-left">
                <h1 className="automations-title">插件管理</h1>
              </div>
              <div className="iwork-store-header-actions">
                <button
                  type="button"
                  className="iwork-header-icon-btn"
                  title="刷新"
                  aria-label="刷新"
                  disabled={refreshing}
                  onClick={() => void loadOverview({ silent: true, forceRefresh: true })}
                >
                  <RefreshIcon spinning={refreshing} />
                </button>
                {renderAddDropdown()}
                {selectedScopeKey === "user" && (
                  <button
                    type="button"
                    className="iwork-header-btn"
                    onClick={() => setView("store")}
                  >
                    浏览市场
                  </button>
                )}
              </div>
            </div>

            {/* ZCode single-row toolbar: PluginScopeMenu | tabs | search */}
            <div className="plugin-market-toolbar">
              <div className={scopeStyles.toolbarLeft}>
                <PluginScopeMenu
                  selectedScopeKey={selectedScopeKey}
                  projects={projectOptions}
                  onChange={setSelectedScopeKey}
                />
                <span className={scopeStyles.toolbarDivider} aria-hidden="true" />
                <div className="iwork-segment-pills">
                  <button type="button" className="iwork-segment-pill is-active">
                    已安装
                    <span className={scopeStyles.tabCount}>{allInstalledItems.length}</span>
                  </button>
                  <button
                    type="button"
                    className="iwork-segment-pill"
                    onClick={onOpenNativePlugins}
                  >
                    Pi 原生插件
                  </button>
                </div>
              </div>
              <div className="plugin-market-search">
                <SearchIcon size={14} className="plugin-market-search-icon" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索已安装插件"
                  className="plugin-market-search-input"
                />
              </div>
            </div>

            {renderStatusBanners()}

            {loading ? (
              <div className="automations-empty">正在加载插件…</div>
            ) : filteredInstalled.length === 0 ? (
              <div className="automations-empty-state">
                <div className="automations-empty-icon">
                  <BlocksIcon size={22} />
                </div>
                <div className="automations-empty-title">
                  {query.trim() ? "没有找到匹配的插件" : "还没有安装插件"}
                </div>
                <p className="automations-empty-desc">
                  你可以前往插件市场安装，或点击右上角「添加」通过对话创建 / 导入本地插件。
                </p>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    className="iwork-header-btn"
                    onClick={() => onCreatePluginByChat(CREATE_PLUGIN_PROMPT)}
                  >
                    通过对话创建
                  </button>
                  <button
                    type="button"
                    className="iwork-pill-btn is-primary"
                    onClick={() => setView("store")}
                  >
                    前往插件市场
                  </button>
                </div>
              </div>
            ) : (
              <div className="iwork-manage-list">
                {filteredInstalled.map((item) => renderPluginCard(item, { showResetOverride: true }))}
              </div>
            )}
          </>
        ) : (
          /* Clean Store view (ZCode parity: user inventory only, no scope clutter) */
          <>
            <div className="iwork-store-header">
              <div className="iwork-store-header-left">
                <h1 className="automations-title">插件市场</h1>
              </div>
              <div className="iwork-store-header-actions">
                <button
                  type="button"
                  className="iwork-header-icon-btn"
                  title="刷新"
                  aria-label="刷新"
                  disabled={refreshing}
                  onClick={() => void loadOverview({ silent: true, forceRefresh: true })}
                >
                  <RefreshIcon spinning={refreshing} />
                </button>
                {renderAddDropdown()}
                <button
                  type="button"
                  className="iwork-header-btn"
                  onClick={() => setView("manage")}
                >
                  插件管理
                </button>
              </div>
            </div>

            <div className="plugin-market-toolbar">
              <div className="iwork-segment-pills" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={segment === "public"}
                  className={`iwork-segment-pill${segment === "public" ? " is-active" : ""}`}
                  onClick={() => setSegment("public")}
                >
                  公开
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={segment === "personal"}
                  className={`iwork-segment-pill${segment === "personal" ? " is-active" : ""}`}
                  onClick={() => setSegment("personal")}
                >
                  个人
                </button>
              </div>

              <div className="plugin-market-search">
                <SearchIcon size={14} className="plugin-market-search-icon" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索插件"
                  className="plugin-market-search-input"
                />
              </div>
            </div>

            {renderStatusBanners()}

            {loading ? (
              <div className="automations-empty">正在加载插件…</div>
            ) : segment === "personal" ? (
              filteredPersonal.length === 0 ? (
                <div className="automations-empty-state">
                  <div className="automations-empty-icon">
                    <BlocksIcon size={22} />
                  </div>
                  <div className="automations-empty-title">暂无个人插件</div>
                  <p className="automations-empty-desc">
                    点击右上角「添加」，通过对话创建或导入本地 / ZIP / GitHub 插件。
                  </p>
                </div>
              ) : (
                <div className="iwork-card-grid">
                  {filteredPersonal.map((item) => renderPluginCard(item))}
                </div>
              )
            ) : query.trim() ? (
              filteredPublic.length === 0 ? (
                <div className="automations-empty-state">
                  <div className="automations-empty-icon">
                    <BlocksIcon size={22} />
                  </div>
                  <div className="automations-empty-title">没有找到匹配的插件</div>
                  <p className="automations-empty-desc">试试换个关键词搜索，或点击右上角「添加」导入插件。</p>
                </div>
              ) : (
                <div className="iwork-card-grid">
                  {filteredPublic.map((item) => renderPluginCard(item))}
                </div>
              )
            ) : publicCategoryGroups.length === 0 ? (
              <div className="automations-empty-state">
                <div className="automations-empty-icon">
                  <BlocksIcon size={22} />
                </div>
                <div className="automations-empty-title">暂无可用插件</div>
                <p className="automations-empty-desc">
                  可点击右上角「刷新」重新拉取官方市场，或点击「添加」导入本地插件。
                </p>
              </div>
            ) : (
              <div className={scopeStyles.categorySections}>
                {publicCategoryGroups.map((group) => {
                  const expanded = Boolean(expandedCategories[group.id]);
                  const hasMore = group.items.length > CATEGORY_VISIBLE_LIMIT;
                  const visibleItems = expanded || !hasMore
                    ? group.items
                    : group.items.slice(0, CATEGORY_VISIBLE_LIMIT);
                  const hiddenItems = expanded || !hasMore
                    ? []
                    : group.items.slice(CATEGORY_VISIBLE_LIMIT);
                  const hiddenNames = hiddenItems.slice(0, 2).map((item) => item.displayName);
                  const extraCount = hiddenItems.length - hiddenNames.length;
                  const toggleLabel = extraCount > 0
                    ? `查看更多：${hiddenNames.join("、")} 等 ${extraCount} 个`
                    : `查看更多：${hiddenNames.join("、")}`;

                  return (
                    <section key={group.id} className={scopeStyles.categorySection}>
                      <div className={scopeStyles.categoryHeader}>
                        <h2 className={scopeStyles.categoryTitle}>{group.label}</h2>
                      </div>
                      <div className="iwork-card-grid">
                        {visibleItems.map((item) => renderPluginCard(item))}
                      </div>
                      {hiddenItems.length > 0 ? (
                        <button
                          type="button"
                          className={`${scopeStyles.groupToggleBtn} ${scopeStyles.groupToggleBtnFull}`}
                          onClick={() =>
                            setExpandedCategories((prev) => ({
                              ...prev,
                              [group.id]: true,
                            }))
                          }
                        >
                          <span className={scopeStyles.groupToggleAvatars} aria-hidden="true">
                            {hiddenItems.slice(0, 3).map((item) => (
                              <PluginAvatar key={item.id} icon={item.icon} name={item.displayName} size={20} />
                            ))}
                          </span>
                          <span className={scopeStyles.groupToggleText}>{toggleLabel}</span>
                        </button>
                      ) : expanded && hasMore ? (
                        <button
                          type="button"
                          className={scopeStyles.groupToggleBtn}
                          onClick={() =>
                            setExpandedCategories((prev) => ({
                              ...prev,
                              [group.id]: false,
                            }))
                          }
                        >
                          收起
                        </button>
                      ) : null}
                    </section>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      {importOpen && (
        <div
          className="automations-modal-backdrop"
          onClick={() => !importing && setImportOpen(false)}
        >
          <div
            className="automations-modal"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="导入插件"
          >
            <div className="automations-modal-header">
              <h2 className="automations-modal-title">导入插件</h2>
              <button
                type="button"
                className="automations-modal-close"
                aria-label="关闭"
                onClick={() => !importing && setImportOpen(false)}
              >
                ×
              </button>
            </div>
            <form onSubmit={(e) => void handleImportSubmit(e)} className="automations-modal-body">
              <div className="automations-filter-tabs" style={{ alignSelf: "flex-start" }}>
                <button
                  type="button"
                  className={`automations-filter-tab${importMode === "local" ? " is-active" : ""}`}
                  onClick={() => setImportMode("local")}
                >
                  本地目录 / ZIP
                </button>
                <button
                  type="button"
                  className={`automations-filter-tab${importMode === "git" ? " is-active" : ""}`}
                  onClick={() => setImportMode("git")}
                >
                  GitHub / Git 仓库
                </button>
                <button
                  type="button"
                  className={`automations-filter-tab${importMode === "skillhub" ? " is-active" : ""}`}
                  onClick={() => setImportMode("skillhub")}
                >
                  SkillHub 专家包
                </button>
              </div>

              {importMode === "skillhub" ? (
                <div className="automations-field">
                  <label className="automations-label" htmlFor="plugin-skillhub-slug">SkillHub 专家包链接或标识</label>
                  <input
                    id="plugin-skillhub-slug"
                    type="text"
                    className="automations-input automations-mono"
                    placeholder="例如：https://skillhub.cn/skillspackage/legal-contract-drafting"
                    value={skillhubSlug}
                    onChange={(e) => setSkillhubSlug(e.target.value)}
                    autoFocus
                  />
                  <span className="automations-hint">
                    自动下载该专家包内的全部技能并安装为插件，例如 legal-contract-drafting。
                  </span>
                </div>
              ) : importMode === "local" ? (
                <div className="automations-field">
                  <label className="automations-label" htmlFor="plugin-local-path">插件本地目录或 .zip 路径</label>
                  <input
                    id="plugin-local-path"
                    type="text"
                    className="automations-input automations-mono"
                    placeholder="例如：~/Downloads/my-plugin.zip 或 ~/path/to/plugin-dir"
                    value={localPath}
                    onChange={(e) => setLocalPath(e.target.value)}
                    autoFocus
                  />
                  <span className="automations-hint">
                    支持含 .zcode-plugin/plugin.json、.claude-plugin/plugin.json、skills/、commands/ 或 .mcp.json 的目录或 zip 包，也支持 SkillHub 专家包下载的 zip。
                  </span>
                </div>
              ) : (
                <>
                  <div className="automations-field">
                    <label className="automations-label" htmlFor="plugin-git-url">GitHub 仓库或 Git URL</label>
                    <input
                      id="plugin-git-url"
                      type="text"
                      className="automations-input automations-mono"
                      placeholder="例如：anthropics/claude-plugins-official 或 https://github.com/..."
                      value={gitUrl}
                      onChange={(e) => setGitUrl(e.target.value)}
                      autoFocus
                    />
                  </div>
                  <div className="automations-field">
                    <label className="automations-label" htmlFor="plugin-git-subdir">子目录（可选）</label>
                    <input
                      id="plugin-git-subdir"
                      type="text"
                      className="automations-input automations-mono"
                      placeholder="例如：plugins/code-review"
                      value={gitSubdir}
                      onChange={(e) => setGitSubdir(e.target.value)}
                    />
                  </div>
                </>
              )}

              {importError && <div className="automations-form-error">{importError}</div>}

              <div className="automations-modal-footer">
                <button
                  type="button"
                  className="automations-ghost-btn"
                  disabled={importing}
                  onClick={() => setImportOpen(false)}
                >
                  取消
                </button>
                <button type="submit" className="automations-primary-btn" disabled={importing}>
                  {importing ? "导入中…" : "导入"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
