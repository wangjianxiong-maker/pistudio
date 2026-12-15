import type { SlashCommandInfo } from "@/hooks/useAgentSession";

export const goalModes = {
  goal: { label: "目标", command: "goal", marker: "【目标】", placeholder: "描述你想达成的目标…" },
  plan: { label: "计划", command: "plan", marker: "/plan", placeholder: "描述需求，按计划逐项执行…" },
} as const;
export type GoalMode = keyof typeof goalModes;

export function isGoalExtension(command: { name: string; source: string; sourceInfo?: { source: string } }) {
  if (command.source !== "extension") return false;
  if (command.name !== "plan" && command.name !== "goal") return false;
  return command.sourceInfo?.source?.replace(/@[^/]+$/, "") === `npm:@zhushanwen/pi-${command.name}`;
}

export function goalPalette(commands: SlashCommandInfo[]) {
  return commands.map(c => !isGoalExtension(c) ? c : {
    ...c, description: c.name === "plan" ? "列出计划并逐项执行" : "持续推进，直到目标达成",
  });
}

export function goalDraftDisplay(text: string): { mode: GoalMode; topic: string } | null {
  if (/^\/plan\s+(?:status|abort)\s*$/.test(text) || /^\/goal\s+(?:status|resume|pause|clear|update|history)(?:\s|$)/.test(text)) return null;
  const command = /^(?:【(目标|计划)】|\/(goal|plan))\s+([\s\S]+)$/.exec(text);
  if (command) return { mode: command[1] === "目标" || command[2] === "goal" ? "goal" : "plan", topic: command[3] };
  // Old saved drafts are display-only. Never send the previous plugin's commands.
  const old = /^\[GOAL CONFIRMATION focus=(goal|sisyphus)\]\nThe user invoked [^\n]+\n\nTopic the user provided:\n<goal_topic>\n([\s\S]+)\n<\/goal_topic>\n\nHow to draft:\n- Keep this a short conversation\.[\s\S]+The headings are not separate arguments\.$/.exec(text.trim());
  return old ? { mode: old[1] === "goal" ? "goal" : "plan", topic: old[2] } : null;
}
