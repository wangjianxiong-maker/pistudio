import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type PreinstalledToolCategory = "runtime" | "docs" | "dev";

export interface PreinstalledToolSpec {
  id: string;
  name: string;
  category: PreinstalledToolCategory;
  description: string;
  /** Command used to check existence and version. */
  check: {
    type: "binary" | "python-module";
    /** Candidate binary names to try in order. */
    binaries?: string[];
    /** Extra fixed candidate paths (e.g. macOS app bundle binaries). */
    extraPaths?: string[];
    versionArgs?: string[];
    /** Python modules to import-check when type === "python-module". */
    modules?: string[];
  };
  /** Safe, fixed-argv install command by package manager (no user input). */
  install: {
    brew?: string[];
    pip?: string[];
    displayHint: string;
  };
}

export interface PreinstalledToolStatus {
  id: string;
  name: string;
  category: PreinstalledToolCategory;
  description: string;
  installed: boolean;
  version: string | null;
  location: string | null;
  canInstall: boolean;
  installHint: string;
}

export const PREINSTALLED_TOOLS: readonly PreinstalledToolSpec[] = [
  {
    id: "node",
    name: "Node.js",
    category: "runtime",
    description: "运行 MCP 服务器、扩展与 JavaScript/TypeScript 工具链",
    check: { type: "binary", binaries: ["node"], versionArgs: ["-v"] },
    install: { brew: ["install", "node"], displayHint: "brew install node" },
  },
  {
    id: "python3",
    name: "Python 3",
    category: "runtime",
    description: "执行数据处理、自动化脚本与文档生成技能",
    check: { type: "binary", binaries: ["python3", "python"], versionArgs: ["--version"] },
    install: { brew: ["install", "python"], displayHint: "brew install python" },
  },
  {
    id: "uv",
    name: "uv",
    category: "runtime",
    description: "极速 Python 包管理与隔离环境工具",
    check: { type: "binary", binaries: ["uv"], versionArgs: ["--version"] },
    install: { brew: ["install", "uv"], displayHint: "brew install uv" },
  },
  {
    id: "git",
    name: "Git",
    category: "runtime",
    description: "代码版本管理、Diff 对比、Worktree 与提交巡检",
    check: { type: "binary", binaries: ["git"], versionArgs: ["--version"] },
    install: { brew: ["install", "git"], displayHint: "brew install git" },
  },
  {
    id: "libreoffice",
    name: "LibreOffice",
    category: "docs",
    description: "将 Word / PPT / Excel 转换为 PDF 与页面预览图",
    check: {
      type: "binary",
      binaries: ["soffice", "libreoffice"],
      extraPaths: ["/Applications/LibreOffice.app/Contents/MacOS/soffice"],
      versionArgs: ["--version"],
    },
    install: { brew: ["install", "--cask", "libreoffice"], displayHint: "brew install --cask libreoffice" },
  },
  {
    id: "poppler",
    name: "Poppler (pdftoppm)",
    category: "docs",
    description: "将 PDF 渲染为逐页图片用于视觉质检与缩略图预览",
    check: { type: "binary", binaries: ["pdftoppm"], versionArgs: ["-v"] },
    install: { brew: ["install", "poppler"], displayHint: "brew install poppler" },
  },
  {
    id: "pandoc",
    name: "Pandoc",
    category: "docs",
    description: "Markdown、Word、HTML 与 PDF 文档格式双向转换",
    check: { type: "binary", binaries: ["pandoc"], versionArgs: ["--version"] },
    install: { brew: ["install", "pandoc"], displayHint: "brew install pandoc" },
  },
  {
    id: "python-office",
    name: "Office 文档库 (python-docx / pptx / pypdf)",
    category: "docs",
    description: "Python 生成与编辑 Word、PPT、PDF、Excel 文档的核心依赖",
    check: { type: "python-module", modules: ["docx", "pptx", "pypdf", "openpyxl"] },
    install: {
      pip: ["-m", "pip", "install", "--user", "python-docx", "python-pptx", "pypdf", "openpyxl"],
      displayHint: "python3 -m pip install --user python-docx python-pptx pypdf openpyxl",
    },
  },
  {
    id: "ripgrep",
    name: "ripgrep (rg)",
    category: "dev",
    description: "超高速全文正则搜索，加速代码库检索",
    check: { type: "binary", binaries: ["rg"], versionArgs: ["--version"] },
    install: { brew: ["install", "ripgrep"], displayHint: "brew install ripgrep" },
  },
  {
    id: "fd",
    name: "fd",
    category: "dev",
    description: "快速文件查找与工作区路径索引",
    check: { type: "binary", binaries: ["fd", "fdfind"], versionArgs: ["--version"] },
    install: { brew: ["install", "fd"], displayHint: "brew install fd" },
  },
  {
    id: "gh",
    name: "GitHub CLI (gh)",
    category: "dev",
    description: "查询与操作 Pull Request、Issue 与 CI 工作流",
    check: { type: "binary", binaries: ["gh"], versionArgs: ["--version"] },
    install: { brew: ["install", "gh"], displayHint: "brew install gh" },
  },
  {
    id: "ffmpeg",
    name: "FFmpeg",
    category: "dev",
    description: "音视频格式转换、剪辑与关键帧提取",
    check: { type: "binary", binaries: ["ffmpeg"], versionArgs: ["-version"] },
    install: { brew: ["install", "ffmpeg"], displayHint: "brew install ffmpeg" },
  },
];

const EXTRA_BIN_PATHS = [
  "/opt/homebrew/bin",
  "/usr/local/bin",
  "/opt/local/bin",
  "/usr/bin",
  "/bin",
];

function buildToolEnv(): NodeJS.ProcessEnv {
  const current = process.env.PATH ?? "";
  const parts = current.split(":").filter(Boolean);
  for (const extra of EXTRA_BIN_PATHS) {
    if (!parts.includes(extra)) parts.push(extra);
  }
  return { ...process.env, PATH: parts.join(":") };
}

const PROBE_ERROR_LINE_RE = /no such file|not found|permission denied|cannot execute|command not found|line \d+:/i;

function parseFirstVersionLine(raw: string): string | null {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !PROBE_ERROR_LINE_RE.test(l));
  if (lines.length === 0) return null;
  for (const line of lines) {
    const verMatch = /v?\d+\.\d+(?:\.\d+)?(?:[-+][A-Za-z0-9._-]+)?/.exec(line);
    if (verMatch) return verMatch[0];
  }
  return lines[0].slice(0, 48);
}

async function resolveBinaryPath(name: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  const cmd = process.platform === "win32" ? "where" : "which";
  try {
    const { stdout } = await execFileAsync(cmd, [name], { env, timeout: 3000 });
    const first = stdout.split(/\r?\n/).map((l) => l.trim()).find(Boolean);
    return first || null;
  } catch {
    return null;
  }
}

async function runVersionProbe(bin: string, args: string[], env: NodeJS.ProcessEnv): Promise<{ ok: boolean; version: string | null }> {
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, { env, timeout: 4000 });
    const combined = `${stdout || ""}\n${stderr || ""}`;
    if (PROBE_ERROR_LINE_RE.test(combined)) return { ok: false, version: null };
    return { ok: true, version: parseFirstVersionLine(combined) };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string };
    const combined = `${e?.stdout || ""}\n${e?.stderr || ""}`.trim();
    if (!combined || PROBE_ERROR_LINE_RE.test(combined)) return { ok: false, version: null };
    const version = parseFirstVersionLine(combined);
    return { ok: Boolean(version), version };
  }
}

async function probeBinaryTool(
  spec: PreinstalledToolSpec,
  env: NodeJS.ProcessEnv,
): Promise<{ installed: boolean; version: string | null; location: string | null }> {
  const candidates: string[] = [];
  for (const bin of spec.check.binaries ?? []) {
    const found = await resolveBinaryPath(bin, env);
    if (found) candidates.push(found);
  }
  for (const extra of spec.check.extraPaths ?? []) {
    if (!candidates.includes(extra)) candidates.push(extra);
  }

  for (const binPath of candidates) {
    const probe = await runVersionProbe(binPath, spec.check.versionArgs ?? ["--version"], env);
    if (probe.ok) {
      return { installed: true, version: probe.version, location: binPath };
    }
  }
  return { installed: false, version: null, location: null };
}

async function probePythonModules(
  modules: string[],
  env: NodeJS.ProcessEnv,
): Promise<{ installed: boolean; version: string | null; location: string | null }> {
  const py = await resolveBinaryPath("python3", env);
  if (!py) return { installed: false, version: null, location: null };
  const script = `import importlib.util, json; mods=${JSON.stringify(modules)}; ok=[m for m in mods if importlib.util.find_spec(m) is not None]; print(json.dumps(ok))`;
  try {
    const { stdout } = await execFileAsync(py, ["-c", script], { env, timeout: 5000 });
    const installedMods = JSON.parse(stdout.trim()) as string[];
    const allPresent = modules.every((m) => installedMods.includes(m));
    return {
      installed: allPresent,
      version: installedMods.length > 0 ? `${installedMods.length}/${modules.length} 模块` : null,
      location: py,
    };
  } catch {
    return { installed: false, version: null, location: null };
  }
}

export async function inspectPreinstalledTools(): Promise<{
  platform: string;
  hasBrew: boolean;
  hasPython3: boolean;
  tools: PreinstalledToolStatus[];
}> {
  const env = buildToolEnv();
  const [brewPath, pythonPath] = await Promise.all([
    resolveBinaryPath("brew", env),
    resolveBinaryPath("python3", env),
  ]);
  const hasBrew = Boolean(brewPath);
  const hasPython3 = Boolean(pythonPath);

  const tools = await Promise.all(
    PREINSTALLED_TOOLS.map(async (spec): Promise<PreinstalledToolStatus> => {
      const probe = spec.check.type === "python-module"
        ? await probePythonModules(spec.check.modules ?? [], env)
        : await probeBinaryTool(spec, env);
      const canInstall = Boolean(
        (spec.install.brew && hasBrew) || (spec.install.pip && hasPython3),
      );
      return {
        id: spec.id,
        name: spec.name,
        category: spec.category,
        description: spec.description,
        installed: probe.installed,
        version: probe.version,
        location: probe.location,
        canInstall,
        installHint: spec.install.displayHint,
      };
    }),
  );

  return {
    platform: process.platform,
    hasBrew,
    hasPython3,
    tools,
  };
}

const BREW_MIRROR_FAILURE_RE = /rb_file_s_rename|\.incomplete|Bottle Manifest|Failed to download|returned error:\s*40[34]|The requested URL returned error/i;

// Serialize Homebrew invocations so clicking multiple "安装" buttons concurrently
// does not contend for Homebrew download caches or Cellar locks.
let brewInstallChain: Promise<void> = Promise.resolve();

function runSerializedBrew<T>(fn: () => Promise<T>): Promise<T> {
  const prev = brewInstallChain;
  let release!: () => void;
  brewInstallChain = new Promise<void>((resolve) => {
    release = resolve;
  });
  return prev.then(fn).finally(() => release());
}

function buildOfficialBrewEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = { ...env, HOMEBREW_NO_AUTO_UPDATE: "1" };
  delete next.HOMEBREW_BOTTLE_DOMAIN;
  delete next.HOMEBREW_API_DOMAIN;
  return next;
}

export async function installPreinstalledTool(id: string): Promise<{
  ok: boolean;
  output: string;
  status: PreinstalledToolStatus | null;
}> {
  const spec = PREINSTALLED_TOOLS.find((t) => t.id === id);
  if (!spec) {
    return { ok: false, output: `未知的工具 ID：${id}`, status: null };
  }
  const env = buildToolEnv();
  const brewPath = spec.install.brew ? await resolveBinaryPath("brew", env) : null;
  const pythonPath = spec.install.pip ? await resolveBinaryPath("python3", env) : null;

  let cmd: string | null = null;
  let args: string[] = [];
  let isBrew = false;
  if (spec.install.pip && pythonPath) {
    cmd = pythonPath;
    args = spec.install.pip;
  } else if (spec.install.brew && brewPath) {
    cmd = brewPath;
    args = spec.install.brew;
    isBrew = true;
  }

  if (!cmd) {
    return {
      ok: false,
      output: `当前环境缺少自动安装器，请在终端手动执行：${spec.install.displayHint}`,
      status: null,
    };
  }

  const execOpts = {
    timeout: 5 * 60 * 1000,
    maxBuffer: 4 * 1024 * 1024,
  };

  const runInstall = async () => {
    const firstEnv = isBrew ? { ...env, HOMEBREW_NO_AUTO_UPDATE: "1" } : env;
    try {
      return await execFileAsync(cmd, args, { ...execOpts, env: firstEnv });
    } catch (err: unknown) {
      const e = err as { message?: string; stderr?: string; stdout?: string };
      const detail = `${e?.stderr || ""}\n${e?.stdout || ""}\n${e?.message || ""}`;
      const hasCustomBrewMirror = Boolean(env.HOMEBREW_BOTTLE_DOMAIN || env.HOMEBREW_API_DOMAIN);
      if (isBrew && hasCustomBrewMirror && BREW_MIRROR_FAILURE_RE.test(detail)) {
        // Custom Homebrew mirror (e.g. Aliyun) returned 404/broken OCI manifest;
        // retry once directly against Homebrew's official bottle & API domains.
        return execFileAsync(cmd, args, {
          ...execOpts,
          env: buildOfficialBrewEnv(env),
        });
      }
      throw err;
    }
  };

  try {
    const { stdout, stderr } = isBrew
      ? await runSerializedBrew(runInstall)
      : await runInstall();
    const inspected = await inspectPreinstalledTools();
    const updated = inspected.tools.find((t) => t.id === id) ?? null;
    const summary = (stdout || stderr || "").trim().split(/\r?\n/).slice(-6).join("\n");
    return {
      ok: Boolean(updated?.installed),
      output: summary || (updated?.installed ? "安装完成" : "命令已结束，但未检测到工具"),
      status: updated,
    };
  } catch (err: unknown) {
    const e = err as { message?: string; stderr?: string; stdout?: string };
    const detail = (e?.stderr || e?.stdout || e?.message || "安装失败").trim();
    const shortErr = detail.split(/\r?\n/).slice(-5).join("\n");
    return { ok: false, output: shortErr, status: null };
  }
}
