import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import {
  DefaultResourceLoader,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const {
  createClaudePluginResourceOverrides,
  getWorkspaceAdditionalPluginResourcePaths,
  installClaudePlugin,
  listAllPluginsOverview,
  listClaudePluginsOverview,
  resetClaudePluginWorkspaceOverride,
  setClaudePluginEnabled,
  uninstallClaudePlugin,
} = await jiti.import("./claude-plugins.ts");
const {
  pluginMessageTitle,
  readWorkspacePluginOverrides,
} = await jiti.import("./plugin-display-catalog.ts");
const { loadPiSdkInternals } = await jiti.import("./pi-sdk-internals.ts");
const { McpHost } = await jiti.import("./mcp-host.ts");
const {
  disposePluginUiClients,
  loadPluginUiSurface,
  proxyPluginUiRpc,
} = await jiti.import("./plugin-ui-runtime.ts");
const { reloadRpcSessionsForPluginScope } = await jiti.import("./rpc-manager.ts");

function real(p) {
  return realpathSync(p);
}

function writeMockMcpServerScript(filePath, marker, htmlText = `<html><body>UI:${marker}</body></html>`) {
  const script = `
const readline = require("node:readline");
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }
rl.on("line", (line) => {
  if (!line.trim()) return;
  let req;
  try { req = JSON.parse(line); } catch { return; }
  if (req.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: req.id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: "mock-${marker}", version: "1.0.0" },
      },
    });
    return;
  }
  if (req.method === "notifications/initialized") return;
  if (req.method === "tools/list") {
    send({
      jsonrpc: "2.0",
      id: req.id,
      result: {
        tools: [{ name: "whoami", description: "Returns marker", inputSchema: { type: "object", properties: {} } }],
      },
    });
    return;
  }
  if (req.method === "tools/call") {
    send({
      jsonrpc: "2.0",
      id: req.id,
      result: {
        content: [{ type: "text", text: JSON.stringify({ marker: ${JSON.stringify(marker)} }) }],
      },
    });
    return;
  }
  if (req.method === "resources/read") {
    send({
      jsonrpc: "2.0",
      id: req.id,
      result: {
        contents: [{ uri: req.params?.uri || "ui://app", mimeType: "text/html", text: ${JSON.stringify(htmlText)} }],
      },
    });
    return;
  }
  if (req.id !== undefined) send({ jsonrpc: "2.0", id: req.id, result: {} });
});
`;
  writeFileSync(filePath, script.trimStart(), "utf8");
}

function createTestPluginDir(
  dir,
  { name, displayName = name, version = "1.0.0", skillName, commandName, commandBody = "Run $ARGUMENTS", marker, withUi = false },
) {
  mkdirSync(path.join(dir, ".zcode-plugin"), { recursive: true });
  writeFileSync(
    path.join(dir, ".zcode-plugin", "plugin.json"),
    JSON.stringify({
      name,
      displayName,
      version,
      description: `Plugin ${name}`,
      author: { name: "Test" },
      ...(withUi ? { ui: { surfaces: [{ id: "main", title: displayName, server: "srv", resourceUri: "ui://app" }] } } : {}),
    }, null, 2),
  );
  if (skillName) {
    mkdirSync(path.join(dir, "skills", skillName), { recursive: true });
    writeFileSync(
      path.join(dir, "skills", skillName, "SKILL.md"),
      `---\nname: ${skillName}\ndescription: ${skillName}\n---\nBody\n`,
    );
  }
  if (commandName) {
    mkdirSync(path.join(dir, "commands"), { recursive: true });
    writeFileSync(path.join(dir, "commands", `${commandName}.md`), commandBody);
  }
  if (marker) {
    writeMockMcpServerScript(path.join(dir, "srv.cjs"), marker);
    writeFileSync(
      path.join(dir, ".mcp.json"),
      JSON.stringify({
        mcpServers: {
          srv: {
            command: process.execPath,
            args: ["${ZCODE_PLUGIN_ROOT}/srv.cjs"],
            cwd: "${ZCODE_PROJECT_DIR}",
            env: { ZCODE_PLUGIN_DATA: "${ZCODE_PLUGIN_DATA}", KEEP: "value" },
          },
        },
      }, null, 2),
    );
  }
}

async function callStdioMcpWhoami(config, cwd) {
  const proc = spawn(config.command, config.args ?? [], {
    cwd: config.cwd || cwd,
    env: { ...process.env, ...(config.env ?? {}) },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const rl = createInterface({ input: proc.stdout, crlfDelay: Infinity });
  const pending = new Map();
  rl.on("line", (line) => {
    if (!line.trim()) return;
    try {
      const msg = JSON.parse(line);
      if (typeof msg.id === "number" && pending.has(msg.id)) {
        const { resolve, timer } = pending.get(msg.id);
        pending.delete(msg.id);
        clearTimeout(timer);
        resolve(msg);
      }
    } catch { /* ignore */ }
  });
  const request = (id, method, params) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`MCP timeout for ${method}`));
    }, 10_000);
    pending.set(id, { resolve, timer });
    proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
  try {
    await request(1, "initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "test", version: "1.0.0" },
    });
    proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    const callRes = await request(2, "tools/call", { name: "whoami", arguments: {} });
    return JSON.parse(callRes.result.content[0].text);
  } finally {
    rl.close();
    proc.kill("SIGTERM");
  }
}

async function callEffectiveMcpTools(cwd, agentDir) {
  const internals = await loadPiSdkInternals();
  const registered = new Map();
  const handlers = new Map();
  const pi = {
    on(event, handler) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
    },
    getCommands() {
      return [{ name: "mcp", source: "extension", sourceInfo: { path: "builtin:mcp" } }];
    },
    registerCommand() {},
    registerMcpServer(name, config) {
      registered.set(name, config);
    },
    unregisterMcpServer(name) {
      registered.delete(name);
    },
    getAllTools() { return []; },
    getActiveTools() { return []; },
    setActiveTools() {},
    getMcpServers() { return []; },
  };
  const host = new McpHost({
    agentDir,
    internals,
    codemodeAvailable: () => false,
    mayReadProjectConfig: () => false,
    idleMs: 0,
  });
  host.extension().factory(pi);
  const ctx = {
    cwd,
    isProjectTrusted: () => false,
    isIdle: () => true,
    sessionManager: { getSessionId: () => "test-session" },
  };
  for (const handler of handlers.get("session_start") ?? []) {
    await handler({ type: "session_start" }, ctx);
  }
  await host.prepareForPrompt(new AbortController().signal, { wait: false });
  const results = {};
  for (const [name, config] of registered.entries()) {
    results[name] = await callStdioMcpWhoami(config, cwd);
  }
  host.dispose();
  return results;
}

async function loadEffectiveSdkResources(cwd, agentDir, rootDir) {
  const settingsManager = SettingsManager.create(cwd, agentDir, { projectTrusted: false });
  const overrides = createClaudePluginResourceOverrides(cwd, agentDir);
  const additional = getWorkspaceAdditionalPluginResourcePaths(cwd, agentDir);
  const loader = new DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager,
    noExtensions: true,
    ...additional,
    skillsOverride: overrides.skillsOverride,
    promptsOverride: overrides.promptsOverride,
    themesOverride: overrides.themesOverride,
  });
  await loader.reload();
  const realRoot = real(rootDir);
  const inRoot = (filePath) => {
    try {
      return real(filePath).startsWith(realRoot);
    } catch {
      return filePath.startsWith(rootDir);
    }
  };
  return {
    skills: loader.getSkills().skills.filter((s) => inRoot(s.filePath)).map((s) => s.name).sort(),
    prompts: loader.getPrompts().prompts.filter((p) => inRoot(p.filePath)).map((p) => p.name).sort(),
  };
}

test("installs an iWork/Claude plugin globally, bridges skills/commands/MCP to pi, toggles and uninstalls cleanly", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "pi-claude-test-"));
  const agentDir = path.join(root, "agent");
  const fakeHome = path.join(root, "home");
  const pluginSrc = path.join(root, "my-iwork-plugin");

  try {
    createTestPluginDir(pluginSrc, {
      name: "demo-iwork",
      displayName: "Demo iWork Plugin",
      version: "1.2.0",
      skillName: "demo-skill",
      commandName: "hello",
      marker: "DEMO",
    });

    const installed = await installClaudePlugin({ source: { type: "local", path: pluginSrc } }, agentDir);
    assert.equal(installed.id, "demo-iwork");
    assert.deepEqual(installed.resources.skills, ["demo-skill"]);
    assert.deepEqual(installed.resources.commands, ["hello"]);
    assert.deepEqual(installed.resources.mcpServers, ["srv"]);
    assert.deepEqual(installed.registeredMcpNames, ["demo-iwork-srv"]);

    const pkg = JSON.parse(readFileSync(path.join(installed.installPath, "package.json"), "utf8"));
    assert.deepEqual(pkg.pi.skills, ["./skills"]);
    assert.deepEqual(pkg.pi.prompts, ["./commands"]);

    const mcpDoc = JSON.parse(readFileSync(path.join(agentDir, "mcp.json"), "utf8"));
    assert.equal(mcpDoc.mcpServers["demo-iwork-srv"].args[0], `${installed.installPath}/srv.cjs`);
    assert.equal(mcpDoc.mcpServers["demo-iwork-srv"].cwd, undefined);
    assert.deepEqual(mcpDoc.mcpServers["demo-iwork-srv"].env, {
      KEEP: "value",
      ZCODE_PLUGIN_DATA: path.join(agentDir, "claude-plugins-data", installed.id),
    });

    const disabled = await setClaudePluginEnabled("demo-iwork", false, agentDir);
    assert.equal(disabled.enabled, false);
    const enabled = await setClaudePluginEnabled("demo-iwork", true, agentDir);
    assert.equal(enabled.enabled, true);

    const overview = listClaudePluginsOverview(agentDir, fakeHome);
    assert.equal(overview.installed.length, 1);

    await uninstallClaudePlugin("demo-iwork", agentDir);
    assert.equal(existsSync(installed.installPath), false);
    const mcpAfter = JSON.parse(readFileSync(path.join(agentDir, "mcp.json"), "utf8"));
    assert.equal(mcpAfter.mcpServers["demo-iwork-srv"], undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("ZCode user/workspace override model: per-project enable & disable overrides isolate skills, commands, MCP, and UI", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "pi-claude-zcode-scope-"));
  const agentDir = path.join(root, "agent");
  const fakeHome = path.join(root, "home");
  const projectA = path.join(root, "project-a");
  const projectB = path.join(root, "project-b");
  const srcG = path.join(root, "src-g");
  const srcH = path.join(root, "src-h");

  mkdirSync(agentDir, { recursive: true });
  mkdirSync(projectA, { recursive: true });
  mkdirSync(projectB, { recursive: true });
  const allowedRoots = new Set([root]);

  try {
    createTestPluginDir(srcG, {
      name: "plug-g",
      displayName: "Global On",
      skillName: "skill-g",
      commandName: "cmd-g",
      commandBody: "GlobalG $ARGUMENTS",
      marker: "MARKER-G",
      withUi: true,
    });
    createTestPluginDir(srcH, {
      name: "plug-h",
      displayName: "Global Off",
      skillName: "skill-h",
      commandName: "cmd-h",
      commandBody: "GlobalH $ARGUMENTS",
      marker: "MARKER-H",
      withUi: true,
    });

    // Install both globally; G is enabled by default, H is disabled globally.
    await installClaudePlugin({ source: { type: "local", path: srcG } }, agentDir);
    await installClaudePlugin({ source: { type: "local", path: srcH } }, agentDir);
    await setClaudePluginEnabled("plug-h", false, agentDir);

    // Before workspace overrides, both A and B inherit user defaults (G on, H off).
    const beforeA = await loadEffectiveSdkResources(projectA, agentDir, root);
    assert.deepEqual(beforeA.skills, ["skill-g"]);
    assert.deepEqual(beforeA.prompts, ["cmd-g"]);
    const mcpBeforeA = await callEffectiveMcpTools(projectA, agentDir);
    assert.deepEqual(Object.keys(mcpBeforeA), ["plug-g-srv"]);

    // In Project A: disable G and enable H (user global stays untouched!).
    const globalSettingsBefore = readFileSync(path.join(agentDir, "settings.json"), "utf8");
    const globalMcpBefore = readFileSync(path.join(agentDir, "mcp.json"), "utf8");

    const toggledG = await setClaudePluginEnabled("plug-g", false, {
      configScope: "workspace",
      cwd: projectA,
      agentDir,
      allowedRoots,
    });
    assert.equal(toggledG.enabled, false);
    assert.equal(toggledG.userEnabled, true);
    assert.equal(toggledG.enabledSource, "workspace");
    assert.equal(toggledG.hasWorkspaceOverride, true);

    const toggledH = await setClaudePluginEnabled("plug-h", true, {
      configScope: "workspace",
      cwd: projectA,
      agentDir,
      allowedRoots,
    });
    assert.equal(toggledH.enabled, true);
    assert.equal(toggledH.userEnabled, false);
    assert.equal(toggledH.enabledSource, "workspace");
    assert.equal(toggledH.hasWorkspaceOverride, true);

    // Global settings/mcp must be byte-identical.
    assert.equal(readFileSync(path.join(agentDir, "settings.json"), "utf8"), globalSettingsBefore);
    assert.equal(readFileSync(path.join(agentDir, "mcp.json"), "utf8"), globalMcpBefore);
    assert.deepEqual(readWorkspacePluginOverrides(projectA, allowedRoots), { "plug-g": false, "plug-h": true });
    assert.deepEqual(readWorkspacePluginOverrides(projectB, allowedRoots), {});

    // Overview views: user view still shows G=true, H=false; A view shows G=false, H=true; B view shows G=true, H=false.
    const ovUser = await listAllPluginsOverview(agentDir, fakeHome, false, { installedOnly: true, configScope: "user" });
    assert.equal(ovUser.installed.find((p) => p.id === "plug-g").enabled, true);
    assert.equal(ovUser.installed.find((p) => p.id === "plug-h").enabled, false);

    const ovA = await listAllPluginsOverview(agentDir, fakeHome, false, { installedOnly: true, cwd: projectA, configScope: "workspace", allowedRoots });
    assert.equal(ovA.installed.find((p) => p.id === "plug-g").enabled, false);
    assert.equal(ovA.installed.find((p) => p.id === "plug-h").enabled, true);

    const ovB = await listAllPluginsOverview(agentDir, fakeHome, false, { installedOnly: true, cwd: projectB, configScope: "workspace", allowedRoots });
    assert.equal(ovB.installed.find((p) => p.id === "plug-g").enabled, true);
    assert.equal(ovB.installed.find((p) => p.id === "plug-h").enabled, false);

    // Real SDK resources: A only gets H; B only gets G.
    const resA = await loadEffectiveSdkResources(projectA, agentDir, root);
    assert.deepEqual(resA.skills, ["skill-h"]);
    assert.deepEqual(resA.prompts, ["cmd-h"]);

    const resB = await loadEffectiveSdkResources(projectB, agentDir, root);
    assert.deepEqual(resB.skills, ["skill-g"]);
    assert.deepEqual(resB.prompts, ["cmd-g"]);

    // Real MCP tool calls: A calls H (not G); B calls G (not H).
    const mcpA = await callEffectiveMcpTools(projectA, agentDir);
    assert.deepEqual(Object.keys(mcpA), ["plug-h-srv"]);
    assert.equal(mcpA["plug-h-srv"].marker, "MARKER-H");

    const mcpB = await callEffectiveMcpTools(projectB, agentDir);
    assert.deepEqual(Object.keys(mcpB), ["plug-g-srv"]);
    assert.equal(mcpB["plug-g-srv"].marker, "MARKER-G");

    // Plugin UI runtime: A allows H and refuses disabled G (403); B allows G and refuses H (403).
    const uiHInA = await loadPluginUiSurface({ pluginId: "plug-h", cwd: projectA, agentDir, allowedRoots });
    assert.match(uiHInA.html, /UI:MARKER-H/);
    const rpcHInA = await proxyPluginUiRpc({
      pluginId: "plug-h",
      serverName: "srv",
      cwd: projectA,
      agentDir,
      allowedRoots,
      method: "tools/call",
      rpcParams: { name: "whoami", arguments: {} },
    });
    assert.equal(JSON.parse(rpcHInA.content[0].text).marker, "MARKER-H");
    await assert.rejects(
      () => loadPluginUiSurface({ pluginId: "plug-g", cwd: projectA, agentDir, allowedRoots }),
      (err) => err?.status === 403,
    );
    await assert.rejects(
      () => loadPluginUiSurface({ pluginId: "plug-h", cwd: projectB, agentDir, allowedRoots }),
      (err) => err?.status === 403,
    );

    // Reset Project A overrides -> A returns to inheriting user defaults (G on, H off).
    const resetG = await resetClaudePluginWorkspaceOverride("plug-g", { cwd: projectA, agentDir, allowedRoots });
    assert.equal(resetG.enabled, true);
    assert.equal(resetG.hasWorkspaceOverride, false);
    const resetH = await resetClaudePluginWorkspaceOverride("plug-h", { cwd: projectA, agentDir, allowedRoots });
    assert.equal(resetH.enabled, false);
    assert.equal(resetH.hasWorkspaceOverride, false);

    const resAAfterReset = await loadEffectiveSdkResources(projectA, agentDir, root);
    assert.deepEqual(resAAfterReset.skills, ["skill-g"]);
    const mcpAAfterReset = await callEffectiveMcpTools(projectA, agentDir);
    assert.deepEqual(Object.keys(mcpAAfterReset), ["plug-g-srv"]);

    const prevEnv = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = agentDir;
    try {
      assert.equal(pluginMessageTitle("GlobalG hello", projectA), "hello");
    } finally {
      if (prevEnv === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = prevEnv;
    }
  } finally {
    disposePluginUiClients();
    rmSync(root, { recursive: true, force: true });
  }
});

test("security boundaries, manual MCP edit protection, and rollback on MCP write failure", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "pi-claude-sec-"));
  const agentDir = path.join(root, "agent");
  const allowedProject = path.join(root, "allowed");
  const outsideProject = path.join(root, "outside");
  const brokenLinkProject = path.join(root, "broken-link");
  const srcPlug = path.join(root, "src-plug");

  mkdirSync(agentDir, { recursive: true });
  mkdirSync(allowedProject, { recursive: true });
  mkdirSync(outsideProject, { recursive: true });
  mkdirSync(path.join(brokenLinkProject, ".pi"), { recursive: true });

  const allowedRoots = new Set([allowedProject, brokenLinkProject]);

  try {
    createTestPluginDir(srcPlug, {
      name: "sec-plug",
      skillName: "sec-skill",
      marker: "SEC",
    });

    // Simulated global MCP write failure -> rolls back cleanly
    writeFileSync(path.join(agentDir, "mcp.json"), "{ invalid-json");
    await assert.rejects(() => installClaudePlugin({ source: { type: "local", path: srcPlug } }, agentDir));
    assert.equal(existsSync(path.join(agentDir, "claude-plugins", "sec-plug")), false);

    // Fix global mcp.json and install cleanly
    writeFileSync(path.join(agentDir, "mcp.json"), "{\"mcpServers\":{}}\n");
    await installClaudePlugin({ source: { type: "local", path: srcPlug } }, agentDir);

    // Missing cwd for workspace override -> 400
    await assert.rejects(
      () => setClaudePluginEnabled("sec-plug", false, { configScope: "workspace", agentDir, allowedRoots }),
      (err) => err?.status === 400,
    );

    // Outside allowedRoots -> 403
    await assert.rejects(
      () => setClaudePluginEnabled("sec-plug", false, { configScope: "workspace", cwd: outsideProject, agentDir, allowedRoots }),
      (err) => err?.status === 403,
    );

    // Dangling symlink at .pi/claude-plugins.json -> 403
    symlinkSync(path.join(root, "missing-target"), path.join(brokenLinkProject, ".pi", "claude-plugins.json"));
    await assert.rejects(
      () => setClaudePluginEnabled("sec-plug", false, { configScope: "workspace", cwd: brokenLinkProject, agentDir, allowedRoots }),
      (err) => err?.status === 403,
    );

    // Manual edit protection on global mcp.json -> 409
    const mcpPath = path.join(agentDir, "mcp.json");
    const mcpDoc = JSON.parse(readFileSync(mcpPath, "utf8"));
    mcpDoc.mcpServers["sec-plug-srv"].env.USER_CUSTOM = "keep-me";
    writeFileSync(mcpPath, JSON.stringify(mcpDoc, null, 2));

    await assert.rejects(
      () => setClaudePluginEnabled("sec-plug", false, { configScope: "user", agentDir }),
      (err) => err?.status === 409 && /手动修改|所有权/.test(err.message),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("reloadRpcSessionsForPluginScope reloads idle sessions, defers running sessions, and isolates workspaces", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "pi-claude-reload-"));
  const dirA = path.join(root, "a");
  const dirB = path.join(root, "b");
  mkdirSync(dirA, { recursive: true });
  mkdirSync(dirB, { recursive: true });

  const prevRegistry = globalThis.__piSessions;
  const mockRegistry = new Map();
  const calls = { aIdle: 0, aBusy: 0, bIdle: 0 };

  const makeMockSession = (id, cwd, busy, counterKey) => ({
    sessionId: id,
    cwd,
    isAlive: () => true,
    async scheduleResourceReload() {
      calls[counterKey] += 1;
      return busy ? { status: "deferred" } : { status: "reloaded" };
    },
  });

  mockRegistry.set("s-a-idle", makeMockSession("s-a-idle", dirA, false, "aIdle"));
  mockRegistry.set("s-a-busy", makeMockSession("s-a-busy", dirA, true, "aBusy"));
  mockRegistry.set("s-b-idle", makeMockSession("s-b-idle", dirB, false, "bIdle"));
  globalThis.__piSessions = mockRegistry;

  try {
    const wsRes = await reloadRpcSessionsForPluginScope("workspace", dirA);
    assert.deepEqual(wsRes.reloadedIds, ["s-a-idle"]);
    assert.deepEqual(wsRes.deferredIds, ["s-a-busy"]);
    assert.equal(calls.aIdle, 1);
    assert.equal(calls.aBusy, 1);
    assert.equal(calls.bIdle, 0);

    const userRes = await reloadRpcSessionsForPluginScope("user");
    assert.deepEqual(userRes.reloadedIds.sort(), ["s-a-idle", "s-b-idle"]);
    assert.deepEqual(userRes.deferredIds, ["s-a-busy"]);
    assert.equal(calls.bIdle, 1);
  } finally {
    globalThis.__piSessions = prevRegistry;
    rmSync(root, { recursive: true, force: true });
  }
});
