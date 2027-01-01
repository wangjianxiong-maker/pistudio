import assert from "node:assert/strict";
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

const agentDir = await mkdtemp(join(tmpdir(), "pistudio-control-agent-"));
process.env.PI_CODING_AGENT_DIR = agentDir;

const jiti = createJiti(import.meta.url, {
  interopDefault: true,
  moduleCache: false,
});
const { AgentSessionWrapper } = await jiti.import("./rpc-manager.ts");

test.after(() => rm(agentDir, { recursive: true, force: true }));

const { controlHub, ControlDevice } = await jiti.import(
  "./computer-control.ts",
);
const { createComputerExtension } = await jiti.import(
  "./computer-extension.ts",
);

test("pi dispatches the selected turn to the approved window and releases it at agent_end", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-computer-test-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const plugins = join(agentDir, "claude-plugins");
  await mkdir(join(plugins, "computer-use"), { recursive: true });
  await writeFile(
    join(plugins, "registry.json"),
    JSON.stringify({
      version: 1,
      plugins: [
        {
          id: "computer-use",
          name: "computer-use",
          enabled: true,
          installPath: join(plugins, "computer-use"),
        },
      ],
    }),
  );
  const faux = fauxProvider({ models: [{ id: "faux-computer" }] });
  const modelRuntime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(faux.provider);
  const settingsManager = SettingsManager.inMemory();
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager,
    extensionFactories: [createComputerExtension(cwd)],
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  });
  await resourceLoader.reload();
  const { session } = await createAgentSession({
    cwd,
    agentDir,
    modelRuntime,
    model: faux.getModel("faux-computer"),
    sessionManager: SessionManager.inMemory(cwd),
    settingsManager,
    resourceLoader,
  });
  const wrapper = new AgentSessionWrapper(session);
  t.after(() => wrapper.destroy());
  wrapper.start();
  wrapper.beginExtensionBinding();
  await wrapper.waitUntilReady();

  assert.ok(!session.getActiveToolNames().includes("computer_use"));
  assert.ok(wrapper.canControlComputer());
  const device = (controlHub.local = new ControlDevice("test", false));
  t.after(() => device.close());
  const status = { protocol: 2, ax: true, screen: true };
  const poll = device.poll(status);
  const approval = device.authorize(session.sessionId, () => true);
  const { id, lease } = await poll;
  const next = device.poll({
    ...status,
    id,
    lease,
    result: { authorized: true },
  });
  const ticket = await approval;
  faux.setResponses([
    fauxAssistantMessage(
      [fauxToolCall("computer_use", { action: "observe" })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([fauxText("done")]),
  ]);
  const turn = controlHub.promptTicket.run(ticket, () =>
    session.prompt("[使用插件：电脑控制] 检查测试窗口"),
  );
  const call = await next;
  assert.equal(call.action, "observe");
  const end = device.poll({
    ...status,
    lease,
    id: call.id,
    result: { window: "Fixture", observation: "1" },
  });
  await turn;
  assert.ok(!session.getActiveToolNames().includes("computer_use"));
  assert.equal((await end).action, "stop");
  assert.equal(device.status(session.sessionId).authorized, false);
  const result = session.messages.find((m) => m.role === "toolResult");
  assert.equal(result.isError, false);
  assert.match(result.content[0].text, /Fixture/);
});
