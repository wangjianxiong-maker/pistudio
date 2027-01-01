import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createJiti } from "jiti";

test("context inspection reports sources, overrides and diagnostics without secrets or side effects", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "pi-context-inspect-"));
  const agentDir = path.join(root, "agent");
  const cwd = path.join(root, "project");
  const oldAgent = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  t.after(async () => {
    if (oldAgent === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = oldAgent;
    await rm(root, { recursive: true, force: true });
  });
  await mkdir(path.join(agentDir, "skills", "demo"), { recursive: true });
  await mkdir(path.join(agentDir, "prompts"), { recursive: true });
  await mkdir(path.join(agentDir, "claude-plugins", "sample"), { recursive: true });
  await mkdir(path.join(cwd, ".pi"), { recursive: true });
  await writeFile(path.join(agentDir, "AGENTS.md"), "global instructions\n");
  await writeFile(path.join(agentDir, "skills", "demo", "SKILL.md"), "---\nname: demo\ndescription: Demo skill\n---\nBody\n");
  await writeFile(path.join(agentDir, "prompts", "hello.md"), "---\nname: hello\ndescription: Hello prompt\n---\nHi\n");
  await writeFile(path.join(agentDir, "settings.json"), JSON.stringify({ defaultTools: ["read", "bash"], defaultProvider: "p", defaultModel: "m", apiKey: "sk-should-never-appear" }));
  await writeFile(path.join(agentDir, "claude-plugins", "registry.json"), JSON.stringify({ version: 1, plugins: [{ id: "sample", name: "sample", displayName: "Sample", enabled: true, installPath: path.join(agentDir, "claude-plugins", "sample"), resources: { skills: [], commands: [], mcpServers: [] } }] }));
  await writeFile(path.join(agentDir, "claude-plugins", "sample", "package.json"), JSON.stringify({ name: "sample", version: "1.0.0" }));
  await writeFile(path.join(cwd, ".pi", "claude-plugins.json"), JSON.stringify({ version: 1, enabledPlugins: { sample: false } }));
  const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
  const { allowFileRoot } = await jiti.import("./file-access.ts");
  allowFileRoot(cwd);
  // Reload modules so getAgentDir sees the temporary PI_CODING_AGENT_DIR.
  const { inspectContext } = await jiti.import("./context-inspector.ts");
  const result = await inspectContext({ cwd });
  assert.equal(result.projectTrusted, true);
  const names = result.items.map(item => `${item.kind}:${item.name}:${item.state}:${item.scope}`);
  assert.ok(names.some(n => n.startsWith("instruction:AGENTS.md:active:global")));
  assert.ok(names.some(n => n.startsWith("skill:demo:active")));
  assert.ok(names.some(n => n.startsWith("prompt:hello:active")));
  assert.ok(result.items.some(item => item.kind === "plugin" && item.name === "Sample" && item.state === "disabled" && /项目/.test(item.reason ?? "")));
  assert.ok(result.items.some(item => item.kind === "tool" && item.name === "read"));
  assert.ok(result.items.some(item => item.kind === "model" && item.name.includes("p") && item.name.includes("m")));
  assert.ok(!JSON.stringify(result).includes("sk-should-never-appear"));
});
