import { realpathSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";

// pi-plan clears planFilePath on completion but keeps registered docs. Only
// reuse the latest state on this branch, never scan a shared working directory.
export function registeredPlanFile(data: unknown, cwd: string): string | undefined {
  const state = data as { state?: string; docs?: { fileName?: string; absPath?: string }[] } | undefined;
  if (state?.state !== "completed" || !Array.isArray(state.docs)) return;
  const doc = state.docs.find(d => d?.fileName === "plan.md") ?? state.docs[0];
  if (!doc || typeof doc.absPath !== "string" || typeof doc.fileName !== "string") return;
  const path = resolve(doc.absPath);
  const parts = relative(resolve(cwd, ".tmp/plans"), path).split(/[\\/]/);
  if (parts.length !== 2 || parts[0] === ".." || parts[1] !== doc.fileName || !/\.md$/i.test(parts[1])) return;
  try {
    if (realpathSync(path) === resolve(realpathSync(cwd), ".tmp/plans", ...parts) && statSync(path).isFile()) return path;
  } catch { /* A moved or missing document cannot be continued. */ }
}

const reviseChecklist = "同一会话后续的【计划】消息（包括排队和引导）都是对当前计划的补充。先读取同一份已登记的计划，用局部编辑更新原清单，不另建计划或重复执行已完成项。保留仍有效的勾选，需求变化使已完成项失效时重新打开受影响项，追加新步骤并移除取消项。先更新清单再逐项执行，核实一步勾选一步。纯询问只回答，不增加步骤。用户要求只改清单或暂停时不执行。";

// The default pi-plan prompt assumes a software feature, even for one asset.
// Keep read-only planning, document registration, self-review and explicit templates.
export function concisePlanContext(text: string) {
  if (!text.startsWith("[PLAN MODE] Entered plan mode.\n\nRequirement: ")) return text;
  text = text
    .replace("1. Ask user to review the complete plan.", "1. Follow the current user’s instructions after successful self-review.")
    .replace("then ask user to review.", "then submit the self-review.")
    .replace("to request user review —", "to record the self-review —")
    .replace(/^- After submit-review is consumed .*$/m, "- After revisions, repeat the self-review for the updated documents.");
  if (text.includes("## Skill Workflow") || text.includes("## Template (via --template)")) return text;
  const start = text.lastIndexOf("\n\n## Phase B: Brainstorming");
  const end = text.lastIndexOf("\n\n## Phase D: Completion");
  if (start < 0 || end <= start || !text.slice(start, end).includes("## Phase C: Writing")) return text;
  return text.slice(0, start).replace("fileName='design.md'", "fileName='plan.md'") + `

## Planning
只规划用户明确要求的交付物。默认直接写一份 plan.md 并登记，不调用 select-template，不另写设计文档。
用用户的语言，一句话说明交付物，再在「## 实施步骤」下用 Markdown 的 - [ ] 列出可核实的执行步骤。简单任务通常只需 1–3 步。复杂任务按实际里程碑拆分，把命令、准备、格式转换和检查归入对应步骤。
单件交付默认只做一件并核实结果。不要自行扩展为多套变体、尺寸套装、网站、工具或说明书。“随便”表示可自行选择合理默认值。只有缺失信息确实阻碍交付时才提问。
完成自检并提交计划。除非用户要求只做计划或暂停，否则立即调用 plan(action='complete') 开始逐项执行。修改时更新同一份文件。` + text.slice(end);
}

const executePlan = "计划已通过自检。立即调用 plan(action='complete')，恢复工具后按计划逐项执行并验证，不需要再次询问是否批准。";

export const goalInstructions: ExtensionFactory = pi => {
  let automatic = false;
  let submitted = false;
  let continued = false;
  let planOnly = false;
  // pi-plan's standalone text channel normally asks the assistant to wait for
  // a second user turn. Only advance a live request, never a session restore.
  pi.on("tool_result", event => {
    submitted = false;
    if ((!automatic && !planOnly) || event.toolName !== "plan") return;
    const details = event.details as { action?: string; channel?: string } | undefined;
    if (event.isError || details?.action !== "submit-review" || details.channel !== "text") return;
    if (planOnly) return { content: [{ type: "text", text: "计划已自检。按用户要求只展示计划，停止执行。" }] };
    submitted = !continued;
    return { content: [{ type: "text", text: executePlan }] };
  });
  pi.on("agent_before_settle", event => {
    if (!submitted) return;
    submitted = false;
    if (event.outcome !== "completed" || event.continue || event.context.pendingMessages.length) return;
    continued = true;
    return { continue: true, entries: [{ type: "custom_message", customType: "plan-execute", content: executePlan, display: false }] };
  });
  pi.on("message_start", event => {
    if (event.message.role === "user") submitted = false;
  });
  pi.on("agent_settled", () => { automatic = submitted = continued = planOnly = false; });
  pi.on("context", event => {
    if (!event.messages.some(m => m.role === "custom" && m.customType === "plan-context")) return;
    return { messages: event.messages.map(m => m.role === "custom" && m.customType === "plan-context" &&
      !m.display && typeof m.content === "string" ? { ...m, content: concisePlanContext(m.content) } : m) };
  });
  pi.on("before_agent_start", (event, ctx) => {
    automatic = submitted = continued = planOnly = false;
    const entry = ctx.sessionManager.getBranch().findLast(e => e.type === "custom" && e.customType === "plan-state");
    const state = entry?.type === "custom" ? entry.data as { isActive?: boolean; state?: string } : undefined;
    // Plan mode is opt-in from the composer. pi-plan advertises plan(action='enter')
    // to every session, which lets an ordinary task enter plan mode on its own.
    // Keep the tool out of the ordinary loadout; a /plan turn, an active plan, or a
    // 【计划】 continuation adds it back for that turn.
    const planRequested = Boolean(state?.isActive)
      || (event.messageType === "user" && (event.prompt.startsWith("【计划】") || /^\/plan(?:\s|$)/.test(event.prompt)))
      || (event.messageType === "custom" && event.message.customType === "plan-context"
        && String(event.message.content).startsWith("[PLAN MODE] Entered plan mode."));
    const activeBefore = pi.getActiveTools();
    if (typeof pi.setActiveTools === "function" && typeof pi.getAllTools === "function") {
      if (planRequested && !activeBefore.includes("plan")
        && pi.getAllTools().some(tool => tool.name === "plan")) {
        pi.setActiveTools([...activeBefore, "plan"]);
      } else if (!planRequested && activeBefore.includes("plan")) {
        pi.setActiveTools(activeBefore.filter(name => name !== "plan"));
      }
    }
    const tools = pi.getActiveTools();
    if (tools.includes("plan")) {
      if (event.messageType === "user" && event.prompt.startsWith("【计划】") && !state?.isActive) {
        const file = registeredPlanFile(state, ctx.cwd);
        if (file) return {
          systemPrompt: `${event.systemPrompt}\n\n${reviseChecklist} 这轮直接维护现有计划，不调用 plan(enter) 或 goal_control(create)。`,
          message: { customType: "plan-update", display: false, details: { file },
            content: `本轮沿用的计划文件为 ${JSON.stringify(file)}。以文件当前内容和最新用户要求为准。` },
        };
      }
      if (state?.isActive || (state?.state === "completed" && event.messageType === "custom")) {
        automatic = event.messageType === "user" || (event.message.customType === "plan-context" && String(event.message.content).startsWith("[PLAN MODE] Entered plan mode."));
        if (!automatic && state?.isActive) return;
        const request = event.messageType === "user" ? event.prompt
          : String(event.message.content).split("\nPlan manifest file:")[0];
        if (automatic && /只(?:要|需|做|写|出|给|列出|制定|需要)(?:一份|个)?(?:计划|方案)|(?:不要|先别|暂不|禁止|停止|暂停)(?:直接|开始)?(?:执行|实施|动手)|\b(?:plan only|only (?:write |make )?(?:a )?plan|do not (?:execute|implement))\b/i.test(request)) {
          automatic = false;
          planOnly = true;
          return { systemPrompt: `${event.systemPrompt}\n\n用户仅要求计划。提交自检后停止，不调用 complete，不实施。` };
        }
        return { systemPrompt: `${event.systemPrompt}\n\n计划以用户要求为界。成功提交自检后立即调用 plan(action='complete') 开始执行，无需等待批准。若用户明确要求只做计划或停止，尊重该要求。执行时完成并核实一步就更新对应的 - [x]。未完成项保持未勾选。${reviseChecklist}` };
      }
    }
    if (event.messageType !== "user" || !tools.includes("goal_control")) return;
    const instruction = event.prompt.startsWith("【目标】 ")
      ? "目标模式。先使用 goal_control 的 create 创建目标和可验证的 successCriteria。只做用户要求的交付物，不自行扩展范围。持续推进并验证，达成后用 complete 提交证据，确实受阻则 report_blocked。"
      : "普通对话不要自行开启目标。已有的目标按用户要求继续。";
    return { systemPrompt: `${event.systemPrompt}\n\n${instruction}` };
  });
};
