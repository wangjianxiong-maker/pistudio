import type { Translate } from "./i18n/types";
import { stripImagePromptHints } from "./image-prompt-hints";
import { skillExpansionToCommand } from "./slash-display";
import { parseLeadingUserMentions } from "./user-message-mentions";

// Strip link destinations before clipping, so a long URL cannot crowd out the request.
function messageTitle(text: string): string {
  let host = "";
  const prose = text
    .replace(/!?\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)\)/gi, (_, label: string, url: string) =>
      label && !/^https?:\/\//i.test(label) ? label : ` ${url} `)
    .replace(/[\[<]?(https?:\/\/[^\s<>\]，。！？、\u4e00-\u9fff]+)[\]>]?/gi, (_, url: string) => {
      if (!host) {
        try { host = new URL(url).hostname.replace(/^www\./, ""); } catch { /* truncated link */ }
      }
      return " ";
    })
    .replace(/\/(?:private\/)?var\/folders\/[^\s]*\/T\/pi-clipboard-[\da-f-]+\.(?:png|jpe?g|webp|gif)/gi, " ")
    .replace(/\s+/g, " ").trim();
  return host ? prose.replace(/^[，。！？、：,]+\s*/, "") || host : prose;
}

// Live rows contain composer text, while a reopened session may contain an
// expanded skill or its compact command. Use the same tokens as the chat bubble.
export function sessionTitleText(session: { name?: string; firstMessage?: string }): string {
  if (session.name?.trim()) return session.name;
  const first = stripImagePromptHints((session.firstMessage ?? "").trim()).trim();
  const { tokens, rest } = parseLeadingUserMentions(skillExpansionToCommand(first) ?? first);
  const request = rest.trim() === "(no messages)" ? "" : messageTitle(rest);
  const title = request || tokens.map(token => messageTitle(token.label)).filter(Boolean).join(" · ");
  // Count code points so a cut through an emoji cannot leave half of it.
  return Array.from(title).slice(0, 50).join("");
}

// Search indexes only the actual text, never the localized placeholder.
export function sessionDisplayTitle(session: Parameters<typeof sessionTitleText>[0], t?: Translate): string {
  return sessionTitleText(session) || t?.("sidebar.untitledSession") || "Untitled session";
}
