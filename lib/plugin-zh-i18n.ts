// Chinese localization map for common Claude / iWork marketplace plugins
// whose upstream manifest only provides English names or descriptions.

export interface PluginZhTranslation {
  displayName?: string;
  description?: string;
}

const EXACT_TRANSLATIONS: Record<string, PluginZhTranslation> = {
  "agent-sdk-dev": {
    displayName: "Agent SDK 开发套件",
    description: "用于构建、调试与验证 Claude Agent SDK 应用的开发工具包。",
  },
  "asana": {
    displayName: "Asana 项目协作",
    description: "连接 Asana 工作区，快速查询、创建与更新任务和项目进度。",
  },
  "atlassian": {
    displayName: "Atlassian (Jira / Confluence)",
    description: "集成 Jira 与 Confluence，支持检索需求单、更新状态与查阅文档。",
  },
  "autoresearch": {
    displayName: "自动调研助手",
    description: "自动化多步文献与技术资料调研，汇总结构化研究报告。",
  },
  "champion-kit": {
    displayName: "效率实战套件",
    description: "面向团队高效协作的常用提示词、工作流与最佳实践集合。",
  },
  "clangd-lsp": {
    displayName: "C/C++ 语言服务 (clangd)",
    description: "为 C/C++ 项目提供基于 clangd 的代码跳转、诊断与符号分析。",
  },
  "claude-code-setup": {
    displayName: "环境自动化配置",
    description: "分析代码库并推荐最合适的钩子、技能、MCP 与子代理配置方案。",
  },
  "claude-md-management": {
    displayName: "CLAUDE.md 规范管理",
    description: "审查并维护项目中的 CLAUDE.md / AGENTS.md 协作规范文档。",
  },
  "cloudbase-skills": {
    displayName: "腾讯云 CloudBase",
    description: "腾讯云 CloudBase 开发技能与 MCP 集成，覆盖 Web、小程序、数据库与云函数。",
  },
  "code-review": {
    displayName: "代码审查",
    description: "自动审查 Pull Request 与本地改动，发现潜在缺陷与风格问题。",
  },
  "code-simplifier": {
    displayName: "代码精简优化",
    description: "在保持功能不变的前提下精简冗余逻辑，提升代码清晰度与可维护性。",
  },
  "commit-commands": {
    displayName: "Git 提交命令",
    description: "提供一键生成提交信息、推送分支与创建 PR 的常用 Git 命令。",
  },
  "context7": {
    displayName: "Context7 最新文档",
    description: "实时拉取主流开源库与框架的最新官方文档与代码示例。",
  },
  "csharp-lsp": {
    displayName: "C# 语言服务",
    description: "为 C# / .NET 项目提供代码补全、符号查找与编译诊断。",
  },
  "explanatory-output-style": {
    displayName: "讲解型回复风格",
    description: "在编写和修改代码时附带清晰的实现思路与架构背景说明。",
  },
  "feature-dev": {
    displayName: "功能开发工作流",
    description: "从需求梳理、代码探索、架构设计到实现与审查的完整功能开发流程。",
  },
  "figma": {
    displayName: "Figma 设计稿协作",
    description: "读取 Figma 设计稿节点、样式与标注，辅助高质量还原前端页面。",
  },
  "firebase": {
    displayName: "Firebase 集成",
    description: "管理 Firebase 鉴权、Firestore 数据库、云函数与部署配置。",
  },
  "frontend-design": {
    displayName: "前端界面设计",
    description: "打造高审美、富有质感且避免千篇一律 AI 模板感的前端界面。",
  },
  "github": {
    displayName: "GitHub 集成",
    description: "连接 GitHub 仓库，支持管理 Issue、PR、工作流与代码搜索。",
  },
  "gitlab": {
    displayName: "GitLab 集成",
    description: "连接 GitLab 实例，支持查阅合并请求、议题、流水线与仓库文件。",
  },
  "gopls-lsp": {
    displayName: "Go 语言服务 (gopls)",
    description: "为 Go 项目提供类型检查、定义跳转与静态分析能力。",
  },
  "greptile": {
    displayName: "Greptile 代码理解",
    description: "基于全仓库语义索引的代码问答与 PR 深度评审集成。",
  },
  "hookify": {
    displayName: "Hook 规则定制",
    description: "通过对话快速创建和管理自定义 Hook 规则，拦截不安全或不符合规范的操作。",
  },
  "jdtls-lsp": {
    displayName: "Java 语言服务 (jdtls)",
    description: "为 Java 项目提供符号索引、类型分析与代码诊断支持。",
  },
  "kotlin-lsp": {
    displayName: "Kotlin 语言服务",
    description: "为 Kotlin 项目提供代码导航、类型推导与诊断分析。",
  },
  "laravel-boost": {
    displayName: "Laravel 开发增强",
    description: "面向 Laravel 框架的路由、模型、数据库与 Artisan 命令开发辅助。",
  },
  "learning-output-style": {
    displayName: "互动学习风格",
    description: "在关键实现步骤留出思考与动手空间，边写代码边理解底层原理。",
  },
  "linear": {
    displayName: "Linear 任务管理",
    description: "连接 Linear 团队工作区，查询与管理 Issue、周期与项目路线图。",
  },
  "lua-lsp": {
    displayName: "Lua 语言服务",
    description: "为 Lua 项目提供语义分析、符号查找与错误检查。",
  },
  "mimosa": {
    displayName: "代码安全防护",
    description: "本地优先的代码安全防线，提供安全扫描、提交门禁与风险审查。",
  },
  "notion": {
    displayName: "Notion 知识库",
    description: "检索、阅读并创建 Notion 页面与数据库条目，打通团队知识库。",
  },
  "php-lsp": {
    displayName: "PHP 语言服务",
    description: "为 PHP 项目提供符号解析、定义跳转与静态诊断。",
  },
  "playwright": {
    displayName: "Playwright 浏览器自动化",
    description: "驱动真实浏览器执行页面操作、截图验证与端到端自动化测试。",
  },
  "plugin-dev": {
    displayName: "插件开发工具包",
    description: "辅助设计、编写与校验 Claude / iWork 插件的完整开发指南与脚手架。",
  },
  "postman": {
    displayName: "Postman API 协作",
    description: "在对话中操作 Postman 集合、Mock 服务、接口测试与 API 文档生成。",
  },
  "pr-review-toolkit": {
    displayName: "PR 深度评审套件",
    description: "多维度审查代码改动、测试覆盖率、类型设计与潜在边界问题。",
  },
  "pyright-lsp": {
    displayName: "Python 语言服务 (Pyright)",
    description: "为 Python 项目提供高速静态类型检查与符号分析。",
  },
  "ralph-loop": {
    displayName: "Ralph 自动迭代循环",
    description: "支持按目标持续迭代执行与自我校验，直到任务完全达标。",
  },
  "rust-analyzer-lsp": {
    displayName: "Rust 语言服务 (rust-analyzer)",
    description: "为 Rust 项目提供类型推导、借用检查诊断与符号导航。",
  },
  "security-guidance": {
    displayName: "安全编码指南",
    description: "在编辑代码时实时识别注入、XSS、敏感信息泄露等常见安全隐患。",
  },
  "sentry": {
    displayName: "Sentry 线上监控",
    description: "查询 Sentry 线上报错堆栈、性能追踪与问题归因分析。",
  },
  "serena": {
    displayName: "Serena 语义代码助手",
    description: "基于 LSP 的符号级代码检索与精准编辑工具。",
  },
  "slack": {
    displayName: "Slack 团队消息",
    description: "检索 Slack 频道讨论、同步进展与发送通知消息。",
  },
  "stripe": {
    displayName: "Stripe 支付开发",
    description: "查阅 Stripe 接口文档、调试 Webhook 与管理测试环境账单。",
  },
  "supabase": {
    displayName: "Supabase 数据库与后端",
    description: "连接 Supabase 项目，支持表结构查询、SQL 调试、Edge Functions 与日志查看。",
  },
  "swift-lsp": {
    displayName: "Swift 语言服务",
    description: "为 Swift / iOS / macOS 项目提供代码诊断与符号导航。",
  },
  "typescript-lsp": {
    displayName: "TypeScript 语言服务",
    description: "为 TypeScript / JavaScript 项目提供类型检查、定义跳转与引用查找。",
  },
  "vercel": {
    displayName: "Vercel 部署与日志",
    description: "管理 Vercel 项目部署、环境变量与线上构建日志排查。",
  },
  "video-agent-kit": {
    displayName: "视频创作套件",
    description: "支持视频剪辑、字幕处理、分镜合成与多模态素材处理工作流。",
  },
};

function hasChinese(text: string): boolean {
  return /[\u4e00-\u9fff]/.test(text);
}

/** Return localized Chinese displayName & description when available, falling back cleanly. */
export function localizePluginMeta(
  id: string,
  displayName: string,
  description: string,
): { displayName: string; description: string } {
  const mapped = EXACT_TRANSLATIONS[id.toLowerCase()];
  if (mapped) {
    return {
      displayName: hasChinese(displayName) ? displayName : (mapped.displayName ?? displayName),
      description: hasChinese(description) ? description : (mapped.description ?? description),
    };
  }

  // Pattern fallback for *-lsp plugins
  if (id.toLowerCase().endsWith("-lsp")) {
    const lang = id.replace(/-lsp$/i, "").toUpperCase();
    return {
      displayName: hasChinese(displayName) ? displayName : `${lang} 语言服务`,
      description: hasChinese(description) ? description : `为 ${lang} 项目提供代码符号解析、定义跳转与静态诊断能力。`,
    };
  }

  return { displayName, description };
}
