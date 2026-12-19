import test from "node:test";
import assert from "node:assert/strict";
import { createJiti } from "jiti";
import { goalPalette, goalDraftDisplay, isGoalExtension } from "./goal-mode.ts";
const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { workProgress, displayPlanMessage, planHistory, planSteps, redundantModeNotice } = await jiti.import("./goal-progress.ts");
const { submitsSlashCommandOnEnter } = await jiti.import("./composer-slash-commands.ts");
const command = (name, pkg) => ({ name, source: "extension", sourceInfo: { source: `npm:@zhushanwen/pi-${pkg}@1.4.0` } });
const plan = command("plan", "plan");
const active = [{key:"plan-mode", lines:["[Plan Mode]"]}];
const request = {role:"custom", customType:"plan-context", display:false, content:"[PLAN MODE] Entered plan mode.\n\nRequirement: 整理文档\n核对格式\nPlan manifest file: /work/.tmp/plans/one/plan.md\n\nInternal template"};

test("native /plan enters on Enter and a todo viewer is never a mode", () => {
  assert.equal(isGoalExtension(plan), true);
  assert.equal(submitsSlashCommandOnEnter("/plan", plan, false), true);
  assert.equal(submitsSlashCommandOnEnter("/plan", plan, true), false);
  assert.equal(submitsSlashCommandOnEnter("/pla", plan, false), false);
  const other = command("plan", "other");
  assert.equal(submitsSlashCommandOnEnter("/plan", other, false), false);
  assert.deepEqual(goalPalette([command("todos", "todo"), other]), [command("todos", "todo"), other]);
});
test("keep commands distinct from planning requirements", () => {
  for (const command of ["/plan abort", "/plan status", "/goal resume"]) assert.equal(goalDraftDisplay(command), null);
  assert.deepEqual(goalDraftDisplay("/plan 整理导出文件\n检查结果"), {mode:"plan",topic:"整理导出文件\n检查结果"});
  assert.equal(displayPlanMessage(request).content,"/plan 整理文档\n核对格式");
  const hidden = {...request, content:"[PLAN MODE] A previous review request was interrupted."};
  assert.equal(displayPlanMessage(hidden), hidden);
});
test("use the native plan widget and registered documents, clearing on exit", () => {
  const tool = details => ({role:"toolResult", toolName:"plan", details});
  const messages = [request, tool({action:"register-doc",fileName:"plan.md"}),tool({action:"register-doc",fileName:"../other.md"}),tool({action:"submit-review"})];
  const progress = workProgress(messages,active,[]);
  assert.equal(progress.state,"review");
  assert.deepEqual(progress.files,["/work/.tmp/plans/one/plan.md"]);
  assert.equal(workProgress(messages,[],[]),null);
  assert.equal(workProgress([],[],[{key:"plan-mode",text:"Plan Mode"}]).mode,"plan");
  assert.equal(workProgress([], [{key:"todo",lines:["☑ 0/2"]}], []), null);
});
test("goal keeps the user's objective and follows the plugin state", () => {
  for (const [suffix,state] of [["⏸ Paused", "paused"], ["⊘ Blocked", "blocked"], ["✓ Completed", "complete"]]) {
    const p = workProgress([{role:"user",content:"【目标】 核实结果"}], [], [{key:"goal",text:`◆ test Turn 2 | ${suffix}`}]);
    assert.equal(p.topic,"核实结果");
    assert.equal(p.state,state);
  }
});

test("approved plan tracks actual document checks and leaves history after the run", () => {
  const tool = details => ({ role: "toolResult", toolName: "plan", details });
  const messages = [request, tool({action:"register-doc",fileName:"plan.md"}),
    tool({action:"register-doc",fileName:"plan.md"}), tool({action:"submit-review"}),
    {role:"user", content:"确认执行"}, tool({action:"complete"})];
  const history = planHistory(messages);
  assert.deepEqual(history.cards.get(3), ["/work/.tmp/plans/one/plan.md"]);
  assert.equal(workProgress(messages, [], [], history, true).state, "executing");
  assert.equal(workProgress(messages, [], [], history, false), null);
  assert.equal(planHistory([...messages,{role:"user",content:"下一件事"}]).current, undefined);
  assert.deepEqual(planSteps("- [x] **整理**\n- [ ] 核实\n```md\n- [ ] 示例\n```"), [
    {text:"整理",done:true},{text:"核实",done:false},
  ]);
});

test("Goal reads elapsed time from the plugin, excluding pauses", () => {
  const goal = workProgress([], [], [{key:"goal",text:"◆ 生成文档 Turn 2 | 100 tokens | 1m37s | ⏸ Paused"}]);
  assert.equal(goal.elapsed, 97);
  assert.equal(goal.state, "paused");
});

test("review follows clarification and a resubmission moves one card without multiplying it", () => {
  const tool = details => ({ role: "toolResult", toolName: "plan", details });
  const doc = tool({action:"register-doc",fileName:"design.md"});
  const submit = tool({action:"submit-review"});
  const messages = [request, {role:"user",content:"随便"},doc];
  assert.equal(planHistory(messages).cards.size,0);
  messages.push(submit,{role:"user",content:"精简"},doc,submit);
  const history = planHistory(messages);
  assert.deepEqual([...history.cards],[[6,["/work/.tmp/plans/one/design.md"]]]);
  assert.deepEqual([...history.submissions],[3,6]);
  assert.deepEqual(planSteps("## 实施步骤\n- [ ] 制作\n- [x] 核实\n## 验收\n- [ ] 预览"),
    [{text:"制作",done:false},{text:"核实",done:true}]);
});

test("suppress only duplicate mode announcements, not status queries and failures", () => {
  assert(redundantModeNotice("Plan mode entered: /work/.tmp/plans/logo/plan.md"));
  assert(redundantModeNotice("Goal paused. Use /goal resume to continue."));
  for (const message of ["Plan mode not entered: missing template", "Plan: /work/plan.md", "Goal blocked.", "Other notice"]) {
    assert.equal(redundantModeNotice(message),false);
  }
});

test("PiStudio uses one concise default plan and preserves explicit workflows and self-review", async () => {
  const { concisePlanContext } = await jiti.import("./goal-instructions.ts");
  const source = request.content + "\n\n## Constraints\nREAD-ONLY\n\n## Phase B: Brainstorming\nAsk 2-3 questions\n\n## Phase C: Writing\nfeature-plan\n\n## Phase D: Completion\nreview";
  const result = concisePlanContext(source);
  assert.match(result,/READ-ONLY/);
  assert.match(result,/1–3/);
  assert.match(result,/Completion\nreview/);
  assert.doesNotMatch(result,/feature-plan|Brainstorming/);
  for (const flag of ["## Skill Workflow", "## Template (via --template)"]) assert.equal(concisePlanContext(source+flag),source+flag);
});

test("slash picks run executable commands and keep argument entry and mode chips separate", async () => {
  const { slashSelection } = await jiti.import("./composer-slash-commands.ts");
  for (const item of [plan, command("goal", "goal")]) assert.equal(slashSelection(item), "mode");
  assert.equal(slashSelection(command("plan", "other")), "extension");
  assert.equal(slashSelection({ name: "mcp", source: "extension", sourceInfo: { path: "builtin:mcp" } }), "builtin");
  assert.equal(slashSelection({ name: "session", source: "builtin" }), "builtin");
  assert.equal(slashSelection({ name: "name", source: "builtin" }), "arguments");
  assert.equal(slashSelection({ name: "brief", source: "prompt" }), "arguments");
  assert.equal(slashSelection(plan, true), "arguments");
});

test("only a fresh successful self-review gets one hidden continuation", async () => {
  const { goalInstructions } = await jiti.import("./goal-instructions.ts");
  const handlers = {};
  goalInstructions({ on: (name, fn) => { handlers[name] = fn; }, getActiveTools: () => ["plan"] });
  const ctx = { sessionManager: { getBranch: () => [{ type: "custom", customType: "plan-state", data: { isActive: true } }] } };
  const start = (prompt = "整理文档") => handlers.before_agent_start({ messageType: "user", prompt }, ctx);
  const submit = () => handlers.tool_result({ toolName: "plan", details: { action: "submit-review", channel: "text" } });
  const settle = overrides => handlers.agent_before_settle({ outcome: "completed", context: { pendingMessages: [] }, ...overrides });
  for (const overrides of [{ outcome: "aborted" }, { outcome: "error" }, { continue: true }, { context: { pendingMessages: [{}] } }]) {
    start(); submit();
    assert.equal(settle(overrides), undefined);
    assert.equal(settle(), undefined);
  }
  start(); submit(); handlers.tool_result({ toolName: "read", isError: true });
  assert.equal(settle(), undefined);
  start(); submit(); handlers.message_start({ message: { role: "user" } });
  assert.equal(settle(), undefined);
  handlers.before_agent_start({ messageType: "custom", message: { customType: "plan-context", content: "[PLAN MODE] A previous review request was interrupted" } }, ctx);
  assert.equal(submit(), undefined);
  assert.equal(settle(), undefined);
  start("只做计划，不要执行");
  assert.doesNotMatch(submit().content[0].text, /complete/);
  assert.equal(settle(), undefined);
  start(); submit();
  assert.equal(settle().entries[0].display, false);
  submit();
  assert.equal(settle(), undefined);
});

test("a plan's automatic goal stays in Plan through completion and the next ordinary turn", () => {
  const tool = (action, details = {}) => ({ role: "toolResult", toolName: "plan", details: { action, ...details } });
  const messages = [request, tool("register-doc", { fileName: "plan.md" }), tool("submit-review"),
    tool("complete", { goalOutcome: { started: true } })];
  const status = [{ key: "goal", text: "◆ Goal ✓ Completed" }];
  assert.equal(workProgress(messages, [], status), null);
  messages.push({role: "toolResult", toolName: "goal_control", details: {action: "complete", status: "complete"}});
  const history = planHistory(messages);
  assert.deepEqual(history.records.get(2), [1, 2, 3, 4]);
  assert.deepEqual([...history.executionStarts], [3]);
  const progress = workProgress(messages, [], status, history);
  assert.equal(progress.mode, "plan");
  assert.equal(progress.state, "complete");
  assert.equal(progress.topic, "整理文档\n核对格式");
  messages.push({role:"user", content:"下一件事"});
  assert.equal(workProgress(messages, [], status), null);
  messages.push({role:"user", content:"【目标】 核查结果"});
  assert.equal(workProgress(messages, [], []).mode, "goal");
});

test("failed plan operations remain separate and never mark the checklist complete", () => {
  const messages = [request, {role:"toolResult",toolName:"plan",details:{action:"complete",goalOutcome:{started:true}}},
    {role:"toolResult",toolName:"goal_control",isError:true,details:{action:"complete"}}];
  assert.equal(planHistory(messages).current.state, "executing");
  assert.equal(workProgress(messages, [], [{key:"goal",text:"◆ Goal ✓ Completed"}]), null);
});

test("a paginated plan tail never uses the English terminal status as its title", () => {
  const statuses = [{ key: "goal", text: "◆ Goal ✓ Completed" }];
  const linked = { role: "toolResult", toolName: "plan", details: { action: "complete", goalOutcome: { started: true } } };
  assert.equal(workProgress([linked], [], statuses), null);
  assert.equal(workProgress([], [], statuses).topic, "目标");
});

test("reselecting Plan after ordinary chat resumes the same list without another submission", () => {
  const tool = (action, extra) => ({ role: "toolResult", toolName: "plan", details: { action, ...extra } });
  const file = "/work/.tmp/plans/one/plan.md";
  const messages = [request, tool("register-doc", { fileName: "plan.md" }), tool("submit-review"),
    tool("complete", { goalOutcome: { started: true } }),
    { role: "toolResult", toolName: "goal_control", details: { action: "complete" } },
    { role: "user", content: "普通消息" }];
  const ordinary = planHistory(messages);
  assert.equal(workProgress(messages, [], [], ordinary), null);
  assert.deepEqual(workProgress(messages, [], [], ordinary, false, true).files, [file]);
  messages.push({ role: "user", content: "【计划】 增加校对" });
  assert.equal(workProgress(messages, [], [], planHistory(messages), true).state, "executing");
  messages.push({ role: "custom", customType: "plan-update", display: false, details: { file } });
  const history = planHistory(messages);
  assert.deepEqual([...history.cards], [[2, [file]]]);
  assert.deepEqual([...history.documents], [file]);
  assert.equal(workProgress(messages, [], []).state, "idle");
  assert.deepEqual(workProgress(messages.slice(-1), [], []).files, [file]);
  assert.equal(planHistory([...messages, request, tool("abort")]).previous, undefined);
});

test("an ordinary turn keeps the plan tool hidden until the user picks plan mode", async () => {
  const { goalInstructions } = await jiti.import("./goal-instructions.ts");
  const handlers = {};
  let activeTools = ["read", "edit", "plan"];
  const pi = {
    on: (name, fn) => { handlers[name] = fn; },
    getActiveTools: () => [...activeTools],
    getAllTools: () => ["read", "edit", "plan"].map(name => ({ name })),
    setActiveTools: names => { activeTools = [...names]; },
  };
  goalInstructions(pi);
  const ctx = { cwd: "/work", sessionManager: { getBranch: () => [] } };
  handlers.before_agent_start({ messageType: "user", prompt: "帮我整理文档", systemPrompt: "test" }, ctx);
  assert.deepEqual(activeTools, ["read", "edit"]);
  handlers.before_agent_start({ messageType: "user", prompt: "【计划】 增加校对", systemPrompt: "test" }, ctx);
  assert.deepEqual(activeTools, ["read", "edit", "plan"]);
  activeTools = ["read", "edit", "plan"];
  handlers.before_agent_start({ messageType: "user", prompt: "/plan 梳理步骤", systemPrompt: "test" }, ctx);
  assert.deepEqual(activeTools, ["read", "edit", "plan"]);
  activeTools = ["read", "edit", "plan"];
  handlers.before_agent_start({ messageType: "custom", message: { customType: "plan-context", content: "[PLAN MODE] Entered plan mode.\n\nRequirement: x" }, systemPrompt: "test" }, ctx);
  assert.deepEqual(activeTools, ["read", "edit", "plan"]);
});

test("only a real completed branch document can be reused for later requests", async t => {
  const { mkdtemp, mkdir, writeFile, symlink, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { goalInstructions, registeredPlanFile } = await jiti.import("./goal-instructions.ts");
  const cwd = await mkdtemp(join(tmpdir(), "pi-plan-reuse-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const folder = join(cwd, ".tmp/plans/report");
  await mkdir(folder, { recursive: true });
  const file = join(folder, "design.md");
  const data = { state: "completed", docs: [{ fileName: "design.md", absPath: file }] };
  assert.equal(registeredPlanFile(data, cwd), undefined);
  await writeFile(file, "- [x] 排版");
  assert.equal(registeredPlanFile(data, cwd), file);
  assert.equal(registeredPlanFile({ ...data, state: "exited" }, cwd), undefined);
  const handlers = {};
  goalInstructions({ on: (key, fn) => { handlers[key] = fn; }, getActiveTools: () => ["plan", "edit"] });
  const ctx = { cwd, sessionManager: { getBranch: () => [{ type: "custom", customType: "plan-state", data }] } };
  const start = prompt => handlers.before_agent_start({ messageType: "user", prompt, systemPrompt: "test" }, ctx);
  const update = start("【计划】 非常好，再加封面");
  assert.equal(update.message.details.file, file);
  assert.equal(update.message.display, false);
  assert.match(update.systemPrompt, /保留仍有效的勾选/);
  assert.equal(start("普通聊天"), undefined);
  await symlink(file, join(folder, "plan.md"));
  data.docs.push({ fileName: "plan.md", absPath: join(folder, "plan.md") });
  assert.equal(registeredPlanFile(data, cwd), undefined);
});
