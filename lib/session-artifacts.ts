import { getFileName } from "@/lib/file-paths";
import { planHistory, planRequest } from "@/lib/goal-progress";
import { mcpToolLabel } from "@/lib/mcp-tool-display";
import { parseSkillExpansion } from "@/lib/slash-display";
import { collectTurnDisplayFiles, type WrittenFile } from "@/lib/turn-written-files";
import type { AgentMessage, AssistantContentBlock, ToolResultMessage } from "@/lib/types";
import { parseLeadingUserMentions } from "@/lib/user-message-mentions";

export function sessionOutput(messages: AgentMessage[], cwd: string) {
  const history = planHistory(messages);
  const plans = new Set(history.documents);
  const topics = new Map<string, string>();
  const files = new Map<string, WrittenFile[]>();
  let start: number | undefined;
  let end: number | undefined;
  const skills = new Set<string>();
  const connections = new Set<string>();
  let calls: AssistantContentBlock[] = [];
  const results = new Map<string, ToolResultMessage>();
  let answer = "";
  function finishTurn() {
    for (const file of collectTurnDisplayFiles(calls, results, answer, cwd, { start, end })) {
      const { filePath } = file;
      if (plans.has(filePath)) continue;
      if (/(?:^|\/)\.tmp\/plans\/[^/]+\/[^/]+\.md$/i.test(filePath)) {
        plans.add(filePath);
        continue;
      }
      // A later render can replace an earlier file at the same path. Retain
      // each distinct turn window, without counting edits between turns.
      const previous = files.get(filePath);
      if (previous && file.modifiedDuring) {
        if (previous[0].modifiedDuring) previous.push(file);
        continue;
      }
      files.delete(filePath);
      files.set(filePath, [file]);
    }
    calls = [];
    results.clear();
    answer = "";
  }
  for (const message of messages) {
    const request = planRequest(message);
    if (request) {
      finishTurn();
      start = message.timestamp;
      if (request.topic) topics.set(request.folder, request.topic);
    } else if (message.role === "user") {
      finishTurn();
      start = message.timestamp;
      const text = typeof message.content === "string" ? message.content
        : message.content.flatMap(b => b.type === "text" ? [b.text] : []).join("\n");
      const skill = parseSkillExpansion(text);
      if (skill) skills.add(skill.name);
      for (const token of parseLeadingUserMentions(text).tokens) {
        if (token.kind === "skill") skills.add(token.label);
        if (token.kind === "plugin") connections.add(token.label);
      }
    } else if (message.role === "assistant") {
      end = message.timestamp;
      for (const block of message.content) {
        if (block.type !== "toolCall") continue;
        calls.push(block);
        if (block.toolName === "read" && typeof block.input?.path === "string") {
          const skill = /(?:^|\/)([^/]+)\/SKILL\.md$/.exec(block.input.path.replaceAll("\\", "/"));
          if (skill) skills.add(skill[1]);
        }
      }
      answer = message.stopReason === "error" || message.stopReason === "aborted" ? ""
        : message.content.flatMap(b => b.type === "text" ? [b.text] : []).join("\n");
    } else if (message.role === "toolResult") {
      results.set(message.toolCallId, message);
      const mcp = mcpToolLabel(message.toolName ?? "", message.details);
      if (mcp) connections.add(mcp.server);
    }
  }
  finishTurn();
  const current = history.current;
  return {
    topic: current && !current.files.length ? current.topic : "",
    plans: [...plans].reverse().map(path => {
      const folder = path.slice(0, path.lastIndexOf("/"));
      return { path, label: topics.get(folder) || getFileName(folder), name: getFileName(path) };
    }),
    files: [...files.keys()].reverse(),
    candidates: files,
    skills: [...skills], connections: [...connections],
  };
}

export function matchesTurn(file: WrittenFile, meta: { mtime: string }) {
  if (!file.modifiedDuring) return true;
  const [start, end] = file.modifiedDuring;
  const modified = Date.parse(meta.mtime);
  return modified >= start - 1000 && modified <= end + 1000;
}
