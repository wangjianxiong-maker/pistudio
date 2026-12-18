import { DefaultResourceLoader, getAgentDir } from "@earendil-works/pi-coding-agent";
import type { SkillInfo, SkillsResponse } from "@/lib/api-types";
import { annotateSkillsWithInstallInfo } from "@/lib/skill-lock";
import { getProjectTrustStatus, projectTrustReloadOptions } from "@/lib/project-trust";
import {
  claudePluginOwnerOfPath,
  createClaudePluginResourceOverrides,
  getWorkspaceAdditionalPluginResourcePaths,
  readClaudePluginOwnership,
} from "@/lib/claude-plugins";

export async function loadGlobalSkillsWithInstallInfo(): Promise<SkillsResponse> {
  const agentDir = getAgentDir();
  const loader = new DefaultResourceLoader({
    cwd: agentDir,
    agentDir,
    noExtensions: true,
  });
  await loader.reload({ resolveProjectTrust: async () => false });
  const { skills, diagnostics } = loader.getSkills();
  const userSkills = (skills as SkillInfo[]).filter(
    (skill) => skill.sourceInfo?.scope !== "project" && skill.sourceInfo?.source !== "project",
  );
  const annotated = annotateSkillsWithInstallInfo(userSkills, { cwd: agentDir, agentDir });
  const owners = readClaudePluginOwnership({ agentDir });
  return {
    skills: annotated.map((skill) => {
      const owner = claudePluginOwnerOfPath(skill.filePath, owners);
      return owner
        ? {
            ...skill,
            plugin: {
              id: owner.id,
              name: owner.name,
              enabled: owner.enabled,
              ...(owner.description ? { description: owner.description } : {}),
              ...(owner.icon ? { icon: owner.icon } : {}),
            },
          }
        : skill;
    }),
    diagnostics,
    projectResourcesLoaded: false,
  };
}

export async function loadSkillsWithInstallInfo(cwd: string): Promise<SkillsResponse> {
  const agentDir = getAgentDir();
  // Extensions add skills only through `resources_discover` at session_start,
  // which a listing never runs, so loading them here would only import every
  // extension for nothing (#1226).
  const overrides = createClaudePluginResourceOverrides(cwd, agentDir);
  const { additionalSkillPaths } = getWorkspaceAdditionalPluginResourcePaths(cwd, agentDir);
  const loader = new DefaultResourceLoader({
    cwd,
    agentDir,
    noExtensions: true,
    additionalSkillPaths,
    skillsOverride: overrides.skillsOverride,
  });
  await loader.reload(projectTrustReloadOptions(cwd, agentDir));
  const { skills, diagnostics } = loader.getSkills();
  const annotated = annotateSkillsWithInstallInfo(skills as SkillInfo[], { cwd, agentDir });
  const owners = readClaudePluginOwnership({ agentDir, cwd });
  return {
    skills: annotated.map((skill) => {
      const owner = claudePluginOwnerOfPath(skill.filePath, owners);
      return owner
        ? {
            ...skill,
            plugin: {
              id: owner.id,
              name: owner.name,
              enabled: owner.enabled,
              ...(owner.description ? { description: owner.description } : {}),
              ...(owner.icon ? { icon: owner.icon } : {}),
            },
          }
        : skill;
    }),
    diagnostics,
    projectResourcesLoaded: getProjectTrustStatus(cwd, agentDir).trusted,
  };
}
