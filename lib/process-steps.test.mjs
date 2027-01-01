import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";
const { splitAssistantBlockMessage, canGroupTool, processRuns, toolRunSummary } = await createJiti(import.meta.url, { tsconfigPaths: true }).import("./process-steps.ts");

test("single-block message copies stay stable so memoized transcript rows skip unchanged blocks", () => {
  const message = {
    role: "assistant", id: "a", model: "m", provider: "p",
    content: [
      { type: "thinking", thinking: "hmm" },
      { type: "toolCall", id: "r1", name: "tool", toolCallId: "r1", toolName: "read", input: {}, rawInput: "" },
    ],
  };
  const first = splitAssistantBlockMessage(message, 0);
  assert.equal(splitAssistantBlockMessage(message, 0), first);
  assert.notEqual(splitAssistantBlockMessage(message, 1), first);
  assert.equal(first.content.length, 1);
  assert.equal(message.content.length, 2);
});

test("alternating thoughts and calls fold once, preserving details and visible boundaries", () => {
  const thought = { thought: true };
  const call = toolName => ({ tool: { toolName } });
  const rows = [thought, call("bash"), thought, call("bash"), thought, call("read"), thought];
  const body = { text: "progress" };
  const [group, prose, next, failure, final] = processRuns([...rows, body, thought, call("ls"), {}, thought]);
  assert.deepEqual(group.rows, rows);
  assert.equal(toolRunSummary(group.tools), "执行 2 条命令，读取 1 个文件");
  assert.deepEqual(prose.rows, [body]);
  assert.equal(next.start, 8);
  assert.equal(next.tools.length, 1);
  assert.equal(failure.tools.length, 0);
  assert.deepEqual(final.rows, [thought]);
});

test("inline tool grouping rules still exclude edits, writes and failed calls", () => {
  const results = new Map([["bad", { role: "toolResult", toolCallId: "bad", content: [], isError: true }]]);
  const call = (toolName, toolCallId = "x") => ({ type: "toolCall", id: toolCallId, name: "tool", toolCallId, toolName, input: {}, rawInput: "" });
  for (const type of ["edit", "write"]) assert.equal(canGroupTool(call(type), results), false);
  assert.equal(canGroupTool(call("read", "bad"), results), false);
  assert.equal(canGroupTool(call("read"), results), true);
});

test("only later successful reads of the same corrected path recover a missing file", async () => {
  const { recoveredReads } = await createJiti(import.meta.url, { tsconfigPaths: true }).import("./process-steps.ts");
  const read = (toolCallId, path) => ({ call: { toolName: "read", input: { path }, toolCallId } });
  const shell = (toolCallId, command) => ({ call: { toolName: "bash", input: { command }, toolCallId } });
  const fail = { isError: true, content: [{ type: "text", text: "No such file or directory" }] };
  const results = new Map([["a", fail], ["b", { isError: false, content: [] }]]);
  const a = read("a", "/prev/page-1.png");
  const b = read("b", "/prev/page-01.png");
  const ids = rows => [...recoveredReads(rows, results)];
  assert.deepEqual(ids([a, {}, b]), ["a"]);
  assert.deepEqual(ids([b, a]), []);
  assert.deepEqual(ids([a, read("b", "/other/page-01.png")]), []);
  assert.deepEqual(ids([a, shell("b", "echo ok")]), []);
  const plugin = "/a/claude-plugins/spreadsheets";
  const missing = shell("a", `sed -n '1,180p' "${plugin}/skills/xlsx/scripts/README.md" 2>/dev/null || sed -n '1,180p' "/a/claude-plugins/scripts/README.md"`);
  assert.deepEqual(ids([missing, {}, shell("b", `sed -n '1,140p' "${plugin}/scripts/README.md"`)]), ["a"]);
  results.set("a", { ...fail, content: [{ type: "text", text: "Permission denied" }] });
  assert.deepEqual(ids([a, b]), []);
});
