import assert from "node:assert/strict";
import { getCurrentTools } from "@earendil-works/pi-ai";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { createJiti } from "jiti";

const agentDir = await mkdtemp(join(tmpdir(), "pistudio-browser-agent-"));
process.env.PI_CODING_AGENT_DIR = agentDir;
const jiti = createJiti(import.meta.url, {
  interopDefault: true,
  moduleCache: false,
});
const { browserHub, BrowserSession } = await jiti.import(
  "./browser-session.ts",
);
const { createBrowserExtension } = await jiti.import("./browser-extension.ts");
const { createClaudePluginResourceOverrides } = await jiti.import(
  "./claude-plugins.ts",
);
test.after(() => rm(agentDir, { recursive: true, force: true }));

test("selected browser plugin registers browser_use and receives real page results", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-browser-test-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const plugins = join(agentDir, "claude-plugins");
  await mkdir(join(plugins, "browser-use"), { recursive: true });
  await writeFile(
    join(plugins, "registry.json"),
    JSON.stringify({
      version: 1,
      plugins: [
        {
          id: "browser-use",
          name: "browser-use",
          enabled: true,
          installPath: join(plugins, "browser-use"),
        },
      ],
    }),
  );
  const faux = fauxProvider({ models: [{ id: "faux-browser" }] });
  const modelRuntime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(faux.provider);
  const settingsManager = SettingsManager.inMemory();
  const skills = join(plugins, "browser-use", "skills");
  for (const name of ["control-browser", "web-gui-tester"]) {
    await mkdir(join(skills, name), { recursive: true });
    await writeFile(
      join(skills, name, "SKILL.md"),
      `---\nname: ${name}\ndescription: Test browser\n---\nBrowser`,
    );
  }
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager,
    extensionFactories: [createBrowserExtension(cwd)],
    additionalSkillPaths: [skills],
    skillsOverride: createClaudePluginResourceOverrides(cwd, agentDir)
      .skillsOverride,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  });
  await resourceLoader.reload();
  const { session } = await createAgentSession({
    cwd,
    agentDir,
    modelRuntime,
    model: faux.getModel("faux-browser"),
    sessionManager: SessionManager.inMemory(cwd),
    settingsManager,
    resourceLoader,
  });
  assert.ok(!session.getActiveToolNames().includes("browser_use"));
  const calls = [];
  const live = new BrowserSession(() => true);
  browserHub.sessions.set(session.sessionId, live);
  live.control.execute = async (args) => {
    calls.push(args);
    return {
      data: {
        title: "Smoke",
        url: "https://example.test/",
        text: "Ready",
        elements: [],
      },
    };
  };
  t.after(() => browserHub.remove(session.sessionId));
  const send = (prompt) =>
    browserHub.ticket.run(live.issue().ticket, () => session.prompt(prompt));
  const exposed = [];
  const capture = response => context => {
    exposed.push(getCurrentTools(context.messages).some(t => t.name === "browser_use"));
    return response;
  };
  faux.setResponses([
    capture(fauxAssistantMessage(
      [
        fauxToolCall("browser_use", {
          action: "open",
          url: "https://example.test/",
        }),
      ],
      { stopReason: "toolUse" },
    )),
    fauxAssistantMessage([fauxText("done")]),
  ]);
  await send("[使用插件：浏览器操作] 打开测试网页");
  assert.deepEqual(calls, [{ action: "open", url: "https://example.test/" }]);
  const result = session.messages.find((m) => m.role === "toolResult");
  assert.equal(result.isError, false);
  assert.match(result.content[0].text, /Ready/);
  for (const prompt of [
    "/skill:control-browser 打开网页",
    "/skill:web-gui-tester 测试网页",
    "普通聊天",
    "[使用插件：浏览器操作] 复制标记",
  ]) {
    faux.setResponses([
      capture(fauxAssistantMessage([fauxToolCall("browser_use", { action: "tabs" })], {
        stopReason: "toolUse",
      })),
      fauxAssistantMessage([fauxText("done")]),
    ]);
    const selected = prompt.startsWith("/skill:");
    await (selected ? send(prompt) : session.prompt(prompt));
    const last = session.messages.filter((m) => m.role === "toolResult").at(-1);
    assert.equal(last.isError, !selected, prompt + last.content[0].text);
  }
  assert.equal(calls.length, 3);
  assert.deepEqual(exposed, [true, true, true, false, false]);
  assert.ok(!session.getActiveToolNames().includes("browser_use"));
});

test("browser skills in PiStudio point to browser_use instead of unavailable Node REPL", () => {
  const base = {
    skills: ["control-browser", "web-gui-tester"].map((name) => ({
      name,
      filePath: join(
        agentDir,
        "claude-plugins",
        "browser-use",
        "skills",
        name,
        "SKILL.md",
      ),
      baseDir: "",
      sourceInfo: {},
    })),
    diagnostics: [],
  };
  const result = createClaudePluginResourceOverrides(
    "/tmp",
    agentDir,
  ).skillsOverride(base);
  for (const skill of result.skills) {
    assert.match(skill.filePath, /bin\/browser-use\/SKILL\.md$/);
    assert.match(skill.description, /browser_use/);
  }
});

test("an installed CUA adapter cannot offer late driver registrations to tool search", () => {
  const adapter = join(agentDir, "claude-plugins", "computer-use", "cua-turn.js");
  const ext = { path: adapter, resolvedPath: adapter, tools: new Map() };
  createClaudePluginResourceOverrides(process.cwd(), agentDir).filterExtensions({ extensions: [ext] });
  for (const exposure of ["codemode", "deferred"]) {
    ext.tools.set("computer_use_click", { definition: { exposure } });
    assert.deepEqual(ext.tools.get("computer_use_click").definition, { exposure: "model-only", defaultActive: false });
  }
});
