import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true, moduleCache: false });
const { claudePluginOwnerOfPath, readClaudePluginOwnership } = await jiti.import("./claude-plugins.ts");

test("plugin ownership follows workspace overrides and matches files only inside the plugin folder", async () => {
  const agentDir = await mkdtemp(path.join(tmpdir(), "pistudio-plugin-owner-"));
  const cwd = path.join(agentDir, "project");
  try {
    const installPath = path.join(agentDir, "claude-plugins", "pdf");
    await mkdir(installPath, { recursive: true });
    await mkdir(path.join(cwd, ".pi"), { recursive: true });
    await writeFile(path.join(agentDir, "claude-plugins", "registry.json"), JSON.stringify({
      version: 1,
      plugins: [{
        id: "pdf",
        name: "pdf",
        displayName: "PDF",
        version: "0.2.11",
        installPath,
        enabled: true,
        registeredMcpNames: ["pdf"],
        resources: { skills: ["pdf"], commands: [], mcpServers: ["pdf"] },
        sourceLabel: "builtin:pdf@0.2.11",
        installedAt: "2026-12-10T03:25:16.076Z",
      }],
    }));
    const user = readClaudePluginOwnership({ agentDir });
    assert.deepEqual(user, [{
      id: "pdf", name: "PDF", description: "", installPath, enabled: true, mcpServerNames: ["pdf"],
    }]);
    assert.equal(claudePluginOwnerOfPath(path.join(installPath, "skills", "pdf", "SKILL.md"), user)?.id, "pdf");
    assert.equal(claudePluginOwnerOfPath(path.join(agentDir, "other", "SKILL.md"), user), undefined);

    await writeFile(path.join(cwd, ".pi", "claude-plugins.json"), JSON.stringify({
      version: 1,
      enabledPlugins: { pdf: false },
    }));
    const workspace = readClaudePluginOwnership({ agentDir, cwd });
    assert.equal(workspace[0].enabled, false);
  } finally {
    await rm(agentDir, { recursive: true, force: true });
  }
});
