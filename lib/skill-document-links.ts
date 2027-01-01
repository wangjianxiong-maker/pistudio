import { realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

function within(root: string, file: string) {
  const rel = relative(root, file);
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

// Supply a separate lookup table so the original Markdown and file contents stay intact.
export function skillDocumentLinks(file: string, text: string, roots: string[]) {
  if (!/\.md$/i.test(file) || !text.includes("](")) return "";
  const root = roots.find(dir => within(dir, file));
  if (!root) return "";
  const links = new Map<string, string>();
  try {
    const realRoot = realpathSync(root);
    if (!within(realRoot, realpathSync(file))) return "";
    let fence = "";
    let budget = 48;
    for (const line of text.split("\n")) {
      const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      if (marker) {
        if (!fence) fence = marker;
        else if (marker.startsWith(fence)) fence = "";
        continue;
      }
      if (fence || /^(?:    |\t)/.test(line)) continue;
      const prose = line.replace(/`+[^`]*`+/g, "");
      for (const [, target] of prose.matchAll(/\]\(([^\s)#?]+)(?:#[^\s)]*)?\)/g)) {
        if (--budget < 0) break;
        if (links.has(target) || /^(?:[a-z]+:|[/\\])/i.test(target)) continue;
        try {
          const path = resolve(dirname(file), decodeURIComponent(target));
          if (!within(root, path) || !within(realRoot, realpathSync(path)) || !statSync(path).isFile()) continue;
          links.set(target, path);
        } catch { /* Missing or malformed links are left alone. */ }
      }
      if (budget < 0) break;
    }
  } catch { return ""; }
  return links.size ? `\n\nVerified local links in ${JSON.stringify(file)}:\n${JSON.stringify(Object.fromEntries(links))}` : "";
}
