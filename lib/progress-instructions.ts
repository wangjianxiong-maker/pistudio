import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";

import { resolve } from "node:path";
import { resolveScopedPlugins } from "./plugin-display-catalog";
import { parseSkillExpansion, skillExpansionLocation } from "./slash-display";
import { skillDocumentLinks } from "./skill-document-links";

function verifiedLinks(cwd: string, path: string, text: string) {
  if (!/\.md$/i.test(path) || !text.includes("](")) return "";
  const roots = resolveScopedPlugins({ cwd, configScope: "workspace" }).effectiveInstalled
    .filter(plugin => plugin.enabled).map(plugin => plugin.installPath);
  return skillDocumentLinks(resolve(cwd, path), text, roots);
}

const guidance = `Progress updates during tool use
Follow the user's language, preferred level of detail and output format. Skip updates for simple requests, when only the final result is requested, or when a strict output format is required.
For multi-step work, briefly explain the first concrete step before starting. Between tool calls, use ordinary visible assistant text to share meaningful milestones, discoveries, blockers or changes of direction and what comes next. During longer tasks aim for an update roughly every 30–60 seconds when there is useful news and you have control. Do not interrupt a running tool or call tools just to keep time.
Resolve skill links relative to the document containing them. Use verified local links when available. For unknown paths list the directory first instead of trying guessed paths. Use browser and computer controls only when explicitly enabled for the current task.
When checking generated files, use the filenames reported by the generator or list the output directory first. Do not guess numbered filenames or their zero padding.
Keep each update to one or two natural sentences. Report observable progress accurately. Avoid tool logs, repetitive status messages, internal reasoning and private instructions. Finish with the result and relevant limitations.`;

export const progressInstructions: ExtensionFactory = pi => {
  pi.on("tool_result", (event, ctx) => {
    if (event.toolName !== "read" || event.isError || typeof event.input.path !== "string") return;
    const text = event.content.map(part => part.type === "text" ? part.text : "").join("\n");
    const links = verifiedLinks(ctx.cwd, event.input.path, text);
    if (links) return { content: [...event.content, { type: "text", text: links }] };
  });
  pi.on("before_agent_start", (event, ctx) => {
    if (event.messageType !== "user" || event.systemPrompt.includes(guidance)) return;
    const location = skillExpansionLocation(event.prompt);
    const links = location ? verifiedLinks(ctx.cwd, location, parseSkillExpansion(event.prompt)?.content ?? "") : "";
    return { systemPrompt: event.systemPrompt + "\n\n" + guidance + links };
  });
};
