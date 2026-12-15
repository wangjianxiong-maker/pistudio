// Pure client/server helpers for cron presets and human-readable Chinese labels.
// Avoids RegExp lookbehinds for iOS 16.2 Safari compatibility.

export interface CronPreset {
  id: string;
  label: string;
  cron: string;
  description: string;
}

export const CRON_PRESETS: readonly CronPreset[] = [
  { id: "every-15m", label: "每 15 分钟", cron: "*/15 * * * *", description: "每隔 15 分钟执行一次" },
  { id: "hourly", label: "每小时", cron: "0 * * * *", description: "每小时整点执行" },
  { id: "daily-9", label: "每天 09:00", cron: "0 9 * * *", description: "每天上午 9:00 执行" },
  { id: "weekday-9", label: "工作日 09:00", cron: "0 9 * * 1-5", description: "周一至周五 09:00 执行" },
  { id: "weekly-mon", label: "每周一 09:00", cron: "0 9 * * 1", description: "每周一上午 9:00 执行" },
];

export type AutomationTemplateIcon = "target" | "pulse" | "doc" | "list";

export interface AutomationTemplate {
  id: string;
  name: string;
  icon: AutomationTemplateIcon;
  cron: string;
  scheduleLabel: string;
  prompt: string;
  description: string;
}

export const AUTOMATION_TEMPLATES: readonly AutomationTemplate[] = [
  {
    id: "standup-digest",
    name: "晨会动态",
    icon: "target",
    cron: "0 9 * * 1-5",
    scheduleLabel: "每工作日 09:00",
    description: "汇总上一个工作日以来的提交、模块变化、CI 状态和待跟进事项，最终生成不超过 6 条的晨会口述摘要。只读分析，只总结关键变更与阻塞项。",
    prompt: "汇总上一个工作日以来的提交、模块变化、CI 状态和待跟进事项，最终生成不超过 6 条的晨会口述摘要。只读分析，不修改仓库文件。",
  },
  {
    id: "risk-scan",
    name: "风险扫描",
    icon: "pulse",
    cron: "0 10 * * *",
    scheduleLabel: "每天 10:00",
    description: "检查最近 24 小时的代码变更，识别运行错误、数据丢失、权限绕过、资源泄露及跨端兼容等高置信风险，并附代码位置和修复建议。",
    prompt: "检查最近 24 小时的代码变更，识别运行错误、数据丢失、权限绕过、资源泄露及跨端兼容等高置信风险，并附代码路径和修复建议。",
  },
  {
    id: "release-brief",
    name: "发布简报",
    icon: "doc",
    cron: "0 16 * * 5",
    scheduleLabel: "每周五 16:00",
    description: "整理本周合并的 PR 和 commit，按功能、修复、体验及工程改进分类，同时生成团队版和面向用户的精简发布说明。",
    prompt: "整理本周合并的 PR 和 commit，按功能、修复、体验及工程改进分类，同时生成团队版和面向用户的精简发布说明。",
  },
  {
    id: "doc-sync",
    name: "文档同步检查",
    icon: "list",
    cron: "0 15 * * 3",
    scheduleLabel: "每周三 15:00",
    description: "对照最近 7 天的代码、配置、接口与文档变更，识别已改变公开行为但文档尚未同步的高置信差异，并附文件路径和更新建议。",
    prompt: "对照最近 7 天的代码、配置、接口与文档变更，识别已改变公开行为但文档尚未同步的高置信差异，并附文件路径和建议修改点。",
  },
];

const WEEKDAY_NAMES: Record<string, string> = {
  "0": "周日",
  "1": "周一",
  "2": "周二",
  "3": "周三",
  "4": "周四",
  "5": "周五",
  "6": "周六",
  "7": "周日",
};

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Formats common 5-field cron expressions into concise Chinese descriptions. */
export function describeCron(cron: string): string {
  const trimmed = cron.trim().replace(/\s+/g, " ");
  const preset = CRON_PRESETS.find((p) => p.cron === trimmed);
  if (preset) return preset.label;

  const parts = trimmed.split(" ");
  if (parts.length !== 5) return trimmed;
  const [min, hour, dom, mon, dow] = parts;

  if (min.startsWith("*/") && hour === "*" && dom === "*" && mon === "*" && dow === "*") {
    const step = Number(min.slice(2));
    if (Number.isInteger(step) && step > 0) return `每 ${step} 分钟`;
  }
  if (min === "0" && hour.startsWith("*/") && dom === "*" && mon === "*" && dow === "*") {
    const step = Number(hour.slice(2));
    if (Number.isInteger(step) && step > 0) return `每 ${step} 小时`;
  }

  const minNum = /^\d+$/.test(min) ? Number(min) : NaN;
  const hourNum = /^\d+$/.test(hour) ? Number(hour) : NaN;
  if (!Number.isNaN(minNum) && !Number.isNaN(hourNum) && dom === "*" && mon === "*") {
    const timeStr = `${pad2(hourNum)}:${pad2(minNum)}`;
    if (dow === "*") return `每天 ${timeStr}`;
    if (dow === "1-5") return `工作日 ${timeStr}`;
    if (dow === "0,6" || dow === "6,0") return `周末 ${timeStr}`;
    if (WEEKDAY_NAMES[dow]) return `每${WEEKDAY_NAMES[dow]} ${timeStr}`;
  }

  return trimmed;
}

export function formatScheduleTime(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const timeStr = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  if (sameDay) return `今天 ${timeStr}`;
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const isTomorrow =
    date.getFullYear() === tomorrow.getFullYear() &&
    date.getMonth() === tomorrow.getMonth() &&
    date.getDate() === tomorrow.getDate();
  if (isTomorrow) return `明天 ${timeStr}`;
  return `${date.getMonth() + 1}月${date.getDate()}日 ${timeStr}`;
}
