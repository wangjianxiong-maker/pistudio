import type {
  AssistantContentBlock,
  AssistantMessage,
  ToolCallContent,
  ToolResultMessage,
} from "./types";
import { CODEMODE_TOOL_NAME } from "./codemode-view";
import { mcpToolLabel } from "./mcp-tool-display";

export type ZCodeToolCategory =
  | "inspect"
  | "search"
  | "browse"
  | "command"
  | "write"
  | "edit"
  | "mcp"
  | "skill"
  | "subagent"
  | "other";

export function classifyZCodeTool(
  toolName: string,
  hasMcpLabel = false,
): ZCodeToolCategory {
  if (hasMcpLabel || toolName.startsWith("mcp__")) return "mcp";
  const n = toolName.toLowerCase();
  if (n.includes("subagent") || n === "agent") return "subagent";
  if (n.includes("skill")) return "skill";
  if (n === "write" || n === "write_file" || n.includes("create_file"))
    return "write";
  if (
    n === "edit" ||
    n.includes("edit") ||
    n.includes("patch") ||
    n.includes("replace")
  )
    return "edit";
  if (
    n === "bash" ||
    n === "shell" ||
    n === "powershell" ||
    n === "codemode" ||
    n.includes("bash") ||
    n.includes("command") ||
    n.includes("exec")
  )
    return "command";
  if (
    n === "glob" ||
    n === "grep" ||
    n === "find" ||
    n.includes("grep") ||
    n.includes("find") ||
    n.includes("search")
  )
    return "search";
  if (n === "ls" || n.includes("list_dir") || n.includes("list_files"))
    return "browse";
  if (n === "read" || n.includes("read") || n.includes("inspect"))
    return "inspect";
  return "other";
}

const MCP_SIDE_PANEL_SERVERS = new Set([
  "documents",
  "spreadsheets",
  "typst",
  "kicad",
  "zotero",
  "wordcraft",
  "gridcraft",
  "deckcraft",
  "pdfcraft",
  "soundcraft",
  "vectorcraft",
  "designcraft",
  "cadcraft",
  "pdf",
  "presentations",
  "excalidraw",
  "photocraft",
  "jupyter-notebook",
  "flint",
]);

export function isMcpSidePanelCall(
  mcpLabel: { server: string; tool: string } | null,
): boolean {
  if (!mcpLabel) return false;
  const server = mcpLabel.server.toLowerCase();
  const tool = mcpLabel.tool.toLowerCase();
  if (!MCP_SIDE_PANEL_SERVERS.has(server)) return false;
  return (
    tool.includes("open") ||
    tool.includes("create") ||
    tool.includes("render") ||
    tool.includes("show") ||
    tool.includes("view")
  );
}

// Match only simple file reads. A successful unrelated shell command must
// never turn a failed build, permission check or write into a recovered read.
function readTargets(call: ToolCallContent): string[] {
  if (call.toolName === "read" && typeof call.input.path === "string") return [call.input.path];
  if (call.toolName !== "bash" || typeof call.input.command !== "string") return [];
  const targets: string[] = [];
  for (const cmd of call.input.command.split(/\s*\|\|\s*/)) {
    const match = /^(?:sed\s+-n\s+'?1,\d+p'?|cat)\s+(?:"([^"$`]+)"|'([^']+)'|([^\s;&|<>"'$`]+))(?:\s+2>\/dev\/null)?$/.exec(cmd.trim());
    if (!match) return [];
    targets.push(match[1] ?? match[2] ?? match[3]);
  }
  return targets;
}

function readKey(path: string) {
  return path.replace(/(\/page-)0+(\d+\.png)$/i, "$1$2")
    .replace(/(\/claude-plugins\/[^/]+)\/skills\/[^/]+\/scripts\/README\.md$/, "$1/scripts/README.md");
}

export function recoveredReads(rows: { call?: ToolCallContent }[], results: Map<string, ToolResultMessage>) {
  const recovered = new Set<string>();
  const successes = new Set<string>();
  for (let i = rows.length - 1; i >= 0; i--) {
    const call = rows[i].call;
    if (!call) continue;
    const result = results.get(call.toolCallId);
    if (!result) continue;
    const paths = readTargets(call);
    if (!paths.length) continue;
    if (!result.isError) {
      if (paths.length === 1) successes.add(readKey(paths[0]));
      continue;
    }
    const error = result.content.map(block => block.type === "text" ? block.text : "").join("\n");
    if (/ENOENT|No such file or directory/i.test(error) && !/EACCES|EPERM|permission denied/i.test(error)
        && paths.some(path => successes.has(readKey(path)))) recovered.add(call.toolCallId);
  }
  return recovered;
}

// A thought between operations belongs to the same disclosure. Prose, errors
// and interactive rows have neither flag and always stay outside it.
export function processRuns<T extends { tool?: ToolCallContent; thought?: boolean }>(rows: T[]) {
  const runs: { start: number; rows: T[]; tools: ToolCallContent[] }[] = [];
  for (let i = 0; i < rows.length;) {
    const start = i;
    const tools: ToolCallContent[] = [];
    while (rows[i]?.thought || rows[i]?.tool) {
      const tool = rows[i++].tool;
      if (tool) tools.push(tool);
    }
    if (i === start) i++;
    runs.push({ start, rows: rows.slice(start, i), tools });
  }
  return runs;
}

export function canGroupTool(
  block: AssistantContentBlock,
  results: Map<string, ToolResultMessage>,
  liveStage = false,
) {
  if (block.type !== "toolCall") return false;
  const result = results.get(block.toolCallId);
  const mcp = mcpToolLabel(block.toolName, result?.details);
  const category = classifyZCodeTool(block.toolName, Boolean(mcp));
  return (
    (liveStage || (category !== "edit" && category !== "write")) &&
    !result?.isError &&
    !isMcpSidePanelCall(mcp)
  );
}

export function toolRunSummary(tools: ToolCallContent[]) {
  const counts = new Map<string, number>();
  for (const tool of tools) {
    const category = classifyZCodeTool(tool.toolName);
    const name =
      tool.toolName === CODEMODE_TOOL_NAME
        ? CODEMODE_TOOL_NAME
        : category === "command"
          ? "执行命令"
          : category === "inspect"
            ? "读取文件"
            : category === "browse"
              ? "浏览目录"
              : category === "search"
                ? "搜索"
                : tool.toolName;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts]
    .map(([name, n], index) => {
      if (name === CODEMODE_TOOL_NAME)
        return index === 0 ? `调用 ${n} 次` : `运行代码 ${n} 次`;
      if (name === "write") return `写入 ${n} 个文件`;
      if (name === "edit") return `修改 ${n} 个文件`;
      if (name === "执行命令") return `执行 ${n} 条命令`;
      if (name === "读取文件") return `读取 ${n} 个文件`;
      if (name === "浏览目录") return `浏览 ${n} 个目录`;
      if (name === "搜索") return `搜索 ${n} 次`;
      return `调用 ${name}${n > 1 ? ` ×${n}` : ""}`;
    })
    .join("，");
}

// A single assistant message is split into single-block views repeatedly while
// the conversation renders. Reuse the copies so React.memo on MessageView can
// skip unchanged blocks instead of seeing a new object on every render.
const blockParts = new WeakMap<
  AssistantMessage,
  Map<number, AssistantMessage>
>();
export function splitAssistantBlockMessage(
  message: AssistantMessage,
  offset: number,
): AssistantMessage {
  if (message.content.length <= 1) return message;
  let parts = blockParts.get(message);
  if (!parts) {
    parts = new Map();
    blockParts.set(message, parts);
  }
  let part = parts.get(offset);
  if (!part) {
    part = { ...message, content: [message.content[offset]] };
    parts.set(offset, part);
  }
  return part;
}