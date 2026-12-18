import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { createJiti } from "jiti";

const root = mkdtempSync(path.join(tmpdir(), "pistudio-claude-plugins-route-"));
const agentDir = path.join(root, "agent");
const projectA = path.join(root, "project-a");
const projectB = path.join(root, "project-b");
const outsideD = path.join(root, "outside-d");
const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
process.env.PI_CODING_AGENT_DIR = agentDir;

mkdirSync(agentDir, { recursive: true });
mkdirSync(projectA, { recursive: true });
mkdirSync(projectB, { recursive: true });
mkdirSync(outsideD, { recursive: true });

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() } });
const { allowFileRoot } = await jiti.import("../../../lib/file-access.ts");
const { disposePluginUiClients } = await jiti.import("../../../lib/plugin-ui-runtime.ts");
const claudeRoute = await jiti.import("./route.ts");
const nativePluginsRoute = await jiti.import("../plugins/route.ts");
const pluginUiRoute = await jiti.import("../plugin-ui/route.ts");

allowFileRoot(projectA);
allowFileRoot(projectB);

after(() => {
  disposePluginUiClients();
  if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  rmSync(root, { recursive: true, force: true });
});

function makePlugin(dir, { name, skill, command, marker, withUi = false }) {
  mkdirSync(path.join(dir, ".zcode-plugin"), { recursive: true });
  mkdirSync(path.join(dir, "skills", skill), { recursive: true });
  mkdirSync(path.join(dir, "commands"), { recursive: true });
  writeFileSync(
    path.join(dir, ".zcode-plugin", "plugin.json"),
    JSON.stringify({
      name,
      displayName: `Display ${name}`,
      version: "1.0.0",
      description: `Desc ${name}`,
      ...(withUi ? { ui: { surfaces: [{ id: "main", title: `UI ${name}`, server: "srv", resourceUri: "ui://main" }] } } : {}),
    }),
  );
  writeFileSync(path.join(dir, "skills", skill, "SKILL.md"), `---\nname: ${skill}\ndescription: ${skill}\n---\nBody`);
  writeFileSync(path.join(dir, "commands", `${command}.md`), `Run ${name} $ARGUMENTS`);

  const serverScript = `
const readline = require("node:readline");
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
rl.on("line", (line) => {
  if (!line.trim()) return;
  let req; try { req = JSON.parse(line); } catch { return; }
  if (req.method === "initialize") {
    send({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: "2024-11-05", capabilities: { tools: {}, resources: {} }, serverInfo: { name: "mock", version: "1.0.0" } } });
  } else if (req.method === "resources/read") {
    send({ jsonrpc: "2.0", id: req.id, result: { contents: [{ uri: "ui://main", mimeType: "text/html", text: "<div>PANEL:${marker}</div>" }] } });
  } else if (req.method === "tools/call") {
    send({ jsonrpc: "2.0", id: req.id, result: { content: [{ type: "text", text: ${JSON.stringify(marker)} }] } });
  } else if (req.id !== undefined) {
    send({ jsonrpc: "2.0", id: req.id, result: {} });
  }
});
`;
  writeFileSync(path.join(dir, "server.cjs"), serverScript.trimStart());
  writeFileSync(
    path.join(dir, ".mcp.json"),
    JSON.stringify({ mcpServers: { srv: { command: process.execPath, args: ["${ZCODE_PLUGIN_ROOT}/server.cjs"] } } }),
  );
}

function postJson(route, url, body, headers = {}) {
  return route.POST(new Request(url, {
    method: "POST",
    headers: { host: "localhost", "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  }));
}

test("/api/claude-plugins implements ZCode user/workspace configScope, reset_override, security checks, and UI isolation", async () => {
  const srcG = path.join(root, "src-g");
  const srcH = path.join(root, "src-h");
  makePlugin(srcG, { name: "route-g", skill: "rg", command: "cg", marker: "G-PANEL", withUi: true });
  makePlugin(srcH, { name: "route-h", skill: "rh", command: "ch", marker: "H-PANEL", withUi: true });

  // Non-JSON content-type -> 415
  const badCt = await claudeRoute.POST(new Request("http://localhost/api/claude-plugins", {
    method: "POST",
    headers: { host: "localhost", "content-type": "text/plain" },
    body: "{}",
  }));
  assert.equal(badCt.status, 415);

  // Cross-origin -> 403
  const badOrigin = await postJson(claudeRoute, "http://localhost/api/claude-plugins", { action: "install" }, {
    origin: "https://evil.example",
  });
  assert.equal(badOrigin.status, 403);

  // Workspace scope without cwd -> 400
  const missingCwd = await postJson(claudeRoute, "http://localhost/api/claude-plugins", {
    action: "disable",
    id: "route-g",
    configScope: "workspace",
  });
  assert.equal(missingCwd.status, 400);

  // Outside allowed roots -> 403
  const outsideGet = await claudeRoute.GET(new Request(`http://localhost/api/claude-plugins?cwd=${encodeURIComponent(outsideD)}`));
  assert.equal(outsideGet.status, 403);

  // Install G and H globally (user inventory); disable H globally.
  assert.equal((await postJson(claudeRoute, "http://localhost/api/claude-plugins", {
    action: "install",
    source: { type: "local", path: srcG },
  })).status, 200);
  assert.equal((await postJson(claudeRoute, "http://localhost/api/claude-plugins", {
    action: "install",
    source: { type: "local", path: srcH },
  })).status, 200);
  assert.equal((await postJson(claudeRoute, "http://localhost/api/claude-plugins", {
    action: "disable",
    id: "route-h",
    configScope: "user",
  })).status, 200);

  // Override in project A: disable G, enable H
  const disA = await postJson(claudeRoute, "http://localhost/api/claude-plugins", {
    action: "disable",
    id: "route-g",
    configScope: "workspace",
    cwd: projectA,
  });
  assert.equal(disA.status, 200);
  const enA = await postJson(claudeRoute, "http://localhost/api/claude-plugins", {
    action: "enable",
    id: "route-h",
    configScope: "workspace",
    cwd: projectA,
  });
  assert.equal(enA.status, 200);

  // GET ?cwd=projectA&configScope=workspace shows G=false, H=true; projectB shows G=true, H=false; user shows G=true, H=false
  const ovA = await (await claudeRoute.GET(new Request(`http://localhost/api/claude-plugins?cwd=${encodeURIComponent(projectA)}&configScope=workspace`))).json();
  assert.equal(ovA.installed.find((p) => p.id === "route-g").enabled, false);
  assert.equal(ovA.installed.find((p) => p.id === "route-g").hasWorkspaceOverride, true);
  assert.equal(ovA.installed.find((p) => p.id === "route-h").enabled, true);

  const ovB = await (await claudeRoute.GET(new Request(`http://localhost/api/claude-plugins?cwd=${encodeURIComponent(projectB)}&configScope=workspace`))).json();
  assert.equal(ovB.installed.find((p) => p.id === "route-g").enabled, true);
  assert.equal(ovB.installed.find((p) => p.id === "route-h").enabled, false);

  const ovUser = await (await claudeRoute.GET(new Request("http://localhost/api/claude-plugins?configScope=user"))).json();
  assert.equal(ovUser.installed.find((p) => p.id === "route-g").enabled, true);
  assert.equal(ovUser.installed.find((p) => p.id === "route-h").enabled, false);

  // /api/plugin-ui serves H in A (200), refuses G in A (403), refuses H in B (403)
  const uiHInA = await pluginUiRoute.GET(new Request(`http://localhost/api/plugin-ui?pluginId=route-h&cwd=${encodeURIComponent(projectA)}`));
  assert.equal(uiHInA.status, 200);
  assert.match((await uiHInA.json()).html, /PANEL:H-PANEL/);

  const uiGInA = await pluginUiRoute.GET(new Request(`http://localhost/api/plugin-ui?pluginId=route-g&cwd=${encodeURIComponent(projectA)}`));
  assert.equal(uiGInA.status, 403);

  const uiHInB = await pluginUiRoute.GET(new Request(`http://localhost/api/plugin-ui?pluginId=route-h&cwd=${encodeURIComponent(projectB)}`));
  assert.equal(uiHInB.status, 403);

  // reset_override in A restores G=true, H=false
  const resetRes = await postJson(claudeRoute, "http://localhost/api/claude-plugins", {
    action: "reset_override",
    id: "route-g",
    cwd: projectA,
  });
  assert.equal(resetRes.status, 200);
  const resetBody = await resetRes.json();
  assert.equal(resetBody.plugin.enabled, true);
  assert.equal(resetBody.plugin.hasWorkspaceOverride, false);

  // The native /api/plugins route refuses a package managed by plugin management.
  const nativeDisable = await postJson(nativePluginsRoute, "http://localhost/api/plugins", {
    action: "disable",
    scope: "global",
    source: path.join(agentDir, "claude-plugins", "route-g"),
    cwd: projectA,
  });
  assert.equal(nativeDisable.status, 409);
  assert.match((await nativeDisable.json()).error, /插件管理/);
  const regAfter = JSON.parse(readFileSync(path.join(agentDir, "claude-plugins", "registry.json"), "utf8"));
  assert.equal(regAfter.plugins.find((p) => p.id === "route-g").enabled, true);
});
