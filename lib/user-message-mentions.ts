import { parseSkillExpansion, skillExpansionLocation } from "./slash-display";

/**
 * Parses leading capability/context tokens from a user message so the sent
 * chat bubble renders the exact same ZCode-style mention chips (plugin, skill,
 * command, file) that the composer displays before sending.
 *
 * Notice: avoids RegExp lookbehind for Safari 16.2 compatibility.
 */

export type UserMentionKind = "plugin" | "skill" | "command" | "file";

export interface UserMentionToken {
  kind: UserMentionKind;
  /** Visible chip label, matching ChatInput's inline token label. */
  label: string;
  /** Raw token text as written in the message (e.g. "/skill:docx", "@src/a.ts"). */
  raw: string;
  /** Original path for file tokens. */
  filePath?: string;
}

export interface ParsedUserMessageMentions {
  tokens: UserMentionToken[];
  /** Remaining user message body after leading mention tokens. */
  rest: string;
}

/**
 * Matches one leading mention token at the start of `text`, returning the
 * parsed token and the number of characters consumed.
 */
function matchLeadingToken(text: string): { token: UserMentionToken; consumed: number } | null {
  // 1. Plugin marker emitted by ChatInput when a plugin has no slash command or skill:
  //    `[使用插件：Documents]` or `[使用插件:Documents]`
  const pluginMatch = /^\[使用插件[：:]\s*([^\]]+?)\s*\]/.exec(text);
  if (pluginMatch) {
    const label = pluginMatch[1].trim();
    if (label) {
      return {
        token: { kind: "plugin", label, raw: pluginMatch[0] },
        consumed: pluginMatch[0].length,
      };
    }
  }

  // 2. Skill slash token: `/skill:docx` or `/skill:my-skill_1`
  const skillMatch = /^\/skill:([A-Za-z0-9._:-]+)(?=$|\s)/.exec(text);
  if (skillMatch) {
    return {
      token: { kind: "skill", label: skillMatch[1], raw: skillMatch[0] },
      consumed: skillMatch[0].length,
    };
  }

  // 3. Command slash token: `/compact`, `/review`, `/docx:create` (must not be a filesystem path like `/Users/...` or `/var/...`)
  const cmdMatch = /^\/([A-Za-z][A-Za-z0-9._:-]*)(?=$|\s)/.exec(text);
  if (cmdMatch) {
    const name = cmdMatch[1];
    // Reject paths containing `/` (already excluded by char class) or obvious file extensions with dots like `/foo.txt`
    if (!/\.[a-z0-9]{1,6}$/i.test(name)) {
      return {
        token: { kind: "command", label: name, raw: cmdMatch[0] },
        consumed: cmdMatch[0].length,
      };
    }
  }

  // 4. Quoted file mention emitted by ChatInput: `@"path with spaces/file.ts"`
  const quotedFileMatch = /^@"([^"\n]+)"(?=$|\s)/.exec(text);
  if (quotedFileMatch) {
    const filePath = quotedFileMatch[1].trim();
    if (filePath) {
      const label = filePath.split(/[\\/]/).pop() || filePath;
      return {
        token: { kind: "file", label, raw: quotedFileMatch[0], filePath },
        consumed: quotedFileMatch[0].length,
      };
    }
  }

  // 5. Unquoted file mention emitted by ChatInput: `@path/to/file.ts` or `@README.md`
  //    Requires either a path separator or a file extension so ordinary `@someone` mentions are left alone.
  const fileMatch = /^@([^\s@"'`<>]+)(?=$|\s)/.exec(text);
  if (fileMatch) {
    const candidate = fileMatch[1];
    const looksLikeFile =
      candidate.includes("/")
      || candidate.includes("\\")
      || /\.[A-Za-z0-9]{1,10}$/.test(candidate);
    if (looksLikeFile) {
      const label = candidate.split(/[\\/]/).pop() || candidate;
      return {
        token: { kind: "file", label, raw: fileMatch[0], filePath: candidate },
        consumed: fileMatch[0].length,
      };
    }
  }

  return null;
}

/**
 * Extracts consecutive leading mention tokens (plugins, skills, commands, files)
 * from the start of a user prompt. Keeps any remaining text intact.
 */
export function parseLeadingUserMentions(input: string): ParsedUserMessageMentions {
  const tokens: UserMentionToken[] = [];
  let cursor = 0;

  while (cursor < input.length) {
    // Allow horizontal spaces between tokens; stop if a newline precedes non-token text.
    let wsEnd = cursor;
    while (wsEnd < input.length && (input[wsEnd] === " " || input[wsEnd] === "\t")) {
      wsEnd += 1;
    }
    const slice = input.slice(wsEnd);
    const matched = matchLeadingToken(slice);
    if (!matched) break;
    tokens.push(matched.token);
    cursor = wsEnd + matched.consumed;
  }

  if (tokens.length === 0) {
    return { tokens: [], rest: input };
  }

  // Consume one leading space (or horizontal whitespace) separating tokens from the body.
  let restStart = cursor;
  while (restStart < input.length && (input[restStart] === " " || input[restStart] === "\t")) {
    restStart += 1;
  }
  return {
    tokens,
    rest: input.slice(restStart),
  };
}

/** Match the whole installed template. A shared command name alone is ambiguous. */
export function pluginInvocationDisplay(text: string, plugins: readonly {
  displayName: string; commands: readonly string[]; skills?: readonly string[]; installPath?: string;
  patterns: readonly { command: string; before: string; after: string }[];
}[]) {
  const body = text.trim();
  const skill = body.startsWith("<skill ") ? parseSkillExpansion(body) : null;
  if (skill) {
    const location = skillExpansionLocation(body)?.replace(/\\/g, "/");
    const owner = plugins.find((p) => p.skills?.includes(skill.name) && p.installPath
      && location?.startsWith(p.installPath.replace(/\\/g, "/").replace(/\/$/, "") + "/"));
    return owner ? { label: owner.displayName, command: `skill:${skill.name}`, args: skill.args } : null;
  }
  const invocation = /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(body);
  const matches = [];
  for (const plugin of plugins) {
    if (invocation && (plugin.commands.includes(invocation[1]) || (invocation[1].startsWith("skill:") && plugin.skills?.includes(invocation[1].slice(6))))) {
      matches.push({ label: plugin.displayName, command: invocation[1], args: invocation[2] ?? "" });
      continue;
    }
    for (const { command, before, after } of plugin.patterns) {
      if (body.length >= before.length + after.length && body.startsWith(before) && body.endsWith(after)) {
        matches.push({ label: plugin.displayName, command, args: body.slice(before.length, body.length - after.length) });
      }
    }
  }
  return matches.length === 1 ? matches[0] : null;
}
