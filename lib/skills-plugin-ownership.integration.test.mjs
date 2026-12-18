import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const root = await mkdtemp(path.join(tmpdir(), "pistudio-skills-owner-"));
const agentDir = path.join(root, "agent");
const home = path.join(root, "home");
const pluginDir = path.join(agentDir, "claude-plugins", "pdf");
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.PI_OFFLINE = "1";

await mkdir(pluginDir, { recursive: true });
await mkdir(path.join(pluginDir, "skills", "pdf"), { recursive: true });
await mkdir(home, { recursive: true });
await writeFile(path.join(pluginDir, "skills", "pdf", "SKILL.md"), "---\nname: pdf\ndescription: pdf skill\n---\nbody\n");
await writeFile(path.join(pluginDir, "package.json"), JSON.stringify({
  name: "pi-claude-plugin-pdf",
  version: "0.2.11",
  pi: { skills: ["./skills"] },
}));
await writeFile(path.join(agentDir, "settings.json"), JSON.stringify({ packages: [pluginDir] }));
await writeFile(path.join(agentDir, "claude-plugins", "registry.json"), JSON.stringify({
  version: 1,
  plugins: [{
    id: "pdf",
    name: "pdf",
    displayName: "PDF",
    version: "0.2.11",
    installPath: pluginDir,
    enabled: true,
    registeredMcpNames: [],
    resources: { skills: ["pdf"], commands: [], mcpServers: [] },
    sourceLabel: "builtin:pdf@0.2.11",
    installedAt: "2026-12-10T03:25:16.076Z",
  }],
}));

const jiti = createJiti(import.meta.url, {
  alias: { "@": process.cwd() },
  interopDefault: true,
  moduleCache: false,
});
const { loadGlobalSkillsWithInstallInfo } = await jiti.import("./skills-service.ts");
const skillsRoute = await jiti.import("../app/api/skills/route.ts");

test("plugin-provided skills carry their plugin and refuse to be toggled through the skills route", async () => {
  try {
    const listed = await loadGlobalSkillsWithInstallInfo();
    const skill = listed.skills.find((item) => item.name === "pdf");
    assert.ok(skill, "the plugin skill is listed");
    assert.deepEqual(skill.plugin, { id: "pdf", name: "PDF", enabled: true });

    const response = await skillsRoute.PATCH(new Request("http://localhost/api/skills", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope: "user", filePath: skill.filePath, disableModelInvocation: true }),
    }));
    assert.equal(response.status, 409);
    const body = await response.json();
    assert.equal(body.code, "plugin_managed");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
