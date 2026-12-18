import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { normalizePluginMcpServerConfig } = await jiti.import("./plugin-mcp-config.ts");
const { reconcilePluginMcpCommands } = await jiti.import("./claude-plugins.ts");

function zcodeHostConfig(entryPath, extra = {}) {
  return {
    type: "stdio",
    command: "/Applications/ZCode.app/Contents/Frameworks/ZCode Helper.app/Contents/MacOS/ZCode Helper",
    args: ["/Applications/ZCode.app/Contents/Resources/glm/zcode.cjs", "__zcode-plugin-host", entryPath],
    env: { ELECTRON_RUN_AS_NODE: "1", ZCODE_PLUGIN_ID: "pdf@zcode-plugins-official" },
    ...extra,
  };
}

test("a ZCode helper plugin server becomes a Node stdio server on the installed copy", () => {
  const root = mkdtempSync(path.join(tmpdir(), "pi-plugin-mcp-"));
  try {
    const sourceDir = path.join(root, "staging");
    const outputDir = path.join(root, "installed");
    mkdirSync(path.join(sourceDir, "dist"), { recursive: true });
    writeFileSync(path.join(sourceDir, "dist", "server.mjs"), "// server\n");
    const normalized = normalizePluginMcpServerConfig(
      zcodeHostConfig("/Users/x/.zcode/cli/plugins/cache/official/pdf/0.2.11/dist/server.mjs"),
      sourceDir,
      outputDir,
    );
    assert.equal(normalized.command, "node");
    assert.deepEqual(normalized.args, [path.join(outputDir, "dist", "server.mjs")]);
    assert.equal(normalized.env.ELECTRON_RUN_AS_NODE, undefined);
    assert.equal(normalized.env.ZCODE_PLUGIN_ID, "pdf@zcode-plugins-official");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a plugin that already declares node is left as written", () => {
  const config = { type: "stdio", command: "node", args: ["${ZCODE_PLUGIN_ROOT}/dist/server.mjs"] };
  assert.deepEqual(normalizePluginMcpServerConfig(config, "/tmp/none", "/tmp/none"), config);
});

test("reading plugins rewrites an owned ZCode helper mcp.json entry to the installed server", async () => {
  const agentDir = mkdtempSync(path.join(tmpdir(), "pi-plugin-migrate-"));
  try {
    const installPath = path.join(agentDir, "claude-plugins", "pdf");
    mkdirSync(path.join(installPath, "dist"), { recursive: true });
    mkdirSync(path.join(installPath, ".zcode-plugin"), { recursive: true });
    writeFileSync(path.join(installPath, "dist", "server.mjs"), "// server\n");
    writeFileSync(path.join(installPath, ".zcode-plugin", "plugin.json"), JSON.stringify({
      name: "pdf",
      version: "0.2.11",
      mcpServers: { pdf: zcodeHostConfig("/Users/x/.zcode/cli/plugins/cache/official/pdf/0.2.11/dist/server.mjs") },
    }));
    writeFileSync(path.join(agentDir, "claude-plugins", "registry.json"), JSON.stringify({
      version: 1,
      plugins: [{
        id: "pdf",
        name: "pdf",
        displayName: "PDF",
        description: "",
        version: "0.2.11",
        author: "Z.ai",
        category: "productivity",
        marketplace: "zcode-plugins-official",
        installPath,
        sourceLabel: "official",
        enabled: true,
        installedAt: "2026-12-10T03:25:16.076Z",
        resources: { skills: [], commands: [], mcpServers: ["pdf"] },
        registeredMcpNames: ["pdf"],
        scope: "global",
      }],
    }));
    writeFileSync(path.join(agentDir, "mcp.json"), JSON.stringify({
      mcpServers: {
        pdf: zcodeHostConfig("/Users/x/.zcode/cli/plugins/cache/official/pdf/0.2.11/dist/server.mjs", { enabled: false }),
      },
    }));
    await reconcilePluginMcpCommands(agentDir);
    const mcp = JSON.parse(readFileSync(path.join(agentDir, "mcp.json"), "utf8"));
    assert.equal(mcp.mcpServers.pdf.command, "node");
    assert.deepEqual(mcp.mcpServers.pdf.args, [path.join(installPath, "dist", "server.mjs")]);
    assert.equal(mcp.mcpServers.pdf.env.ELECTRON_RUN_AS_NODE, undefined);
    assert.equal(mcp.mcpServers.pdf.enabled, false);
  } finally {
    rmSync(agentDir, { recursive: true, force: true });
  }
});
