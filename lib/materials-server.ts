import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { readdir, realpath, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { writePrivateFileAtomicSync } from "./atomic-file";
import { allowFileRoot, getAllowedFileRoots, isExistingFilePathAllowed, isFilePathAllowed } from "./file-access";
import { buildSessionContext, getAgentDir, listAllSessions, openSessionForBrowsing } from "./session-reader";
import { sessionTitleText } from "./session-display-title";
import { matchesTurn, sessionOutput } from "./session-artifacts";
import { mergeMaterial, type Material } from "./materials";
import type { SessionInfo } from "./types";
import type { WrittenFile } from "./turn-written-files";

type Flags = Record<string, { favorite?: boolean; hidden?: boolean }>;
const preferences = () => join(getAgentDir(), "materials-state.json");
function readFlags(): Flags {
  return existsSync(preferences()) ? JSON.parse(readFileSync(preferences(), "utf8")) : {};
}

// Only this directory is added to the file API. Never authorize its parent.
export function uploadDirectory(create = false) {
  const path = join(getAgentDir(), "materials-files");
  if (create) mkdirSync(path, { recursive: true, mode: 0o700 });
  if (!existsSync(path)) return null;
  if (!lstatSync(path).isDirectory()) throw new Error("Invalid upload directory");
  const root = realpathSync(path);
  allowFileRoot(root);
  return root;
}

const cache = new Map<string, { version: string; candidates: Map<string, WrittenFile[]> }>();
// References expire when the source is removed or replaced. Reopening the
// library refreshes the record without retaining file contents.
type RecordRef = { path: string; cwd: string; seen: number; sources: Map<string, string>; uploaded: boolean };
const known = new Map<string, RecordRef>();
async function sessionFiles(session: SessionInfo, signal: AbortSignal) {
  const info = await stat(session.path);
  const version = JSON.stringify([session.path, session.cwd, info.size, info.mtimeMs, info.ctimeMs]);
  const previous = cache.get(session.id);
  if (previous?.version === version) return previous.candidates;
  const manager = await openSessionForBrowsing(session.path, signal);
  signal.throwIfAborted();
  const { messages } = buildSessionContext(manager.getEntries(), manager.getLeafId(), {
    deferThinking: true,
    deferToolResultImages: true,
    sessionId: session.id,
  });
  const { candidates } = sessionOutput(messages, session.cwd);
  cache.set(session.id, { version, candidates });
  return candidates;
}

async function inspectMaterial(path: string, cwd: string, roots: Set<string>) {
  const scope = new Set([cwd]);
  if (
    !isFilePathAllowed(path, scope) ||
    !isExistingFilePathAllowed(path, scope) ||
    !isExistingFilePathAllowed(path, roots)
  )
    return null;
  const canonical = await realpath(path);
  const info = await stat(canonical);
  if (!info.isFile()) return null;
  const id = createHash("sha256").update(canonical).digest("hex");
  return {
    id,
    name: basename(canonical),
    path: canonical,
    cwd: await realpath(cwd),
    size: info.size,
    modified: info.mtimeMs,
  };
}

export async function materialPage(offset: number, signal: AbortSignal) {
  const directory = uploadDirectory();
  const roots = await getAllowedFileRoots();
  const sessions = (await listAllSessions())
    .filter((s) => s.path && s.cwd && !s.transient)
    .sort((a, b) => b.modified.localeCompare(a.modified) || a.id.localeCompare(b.id));
  if (!offset) {
    const live = new Set(sessions.map((s) => s.id));
    for (const id of cache.keys()) if (!live.has(id)) cache.delete(id);
    for (const [id, record] of known) {
      for (const [source, version] of record.sources) {
        if (cache.get(source)?.version !== version) record.sources.delete(source);
      }
      if ((!record.uploaded && !record.sources.size) || record.seen < Date.now() - 3600000) known.delete(id);
    }
  }
  const flags = readFlags();
  const items = new Map<string, Material>();
  let errors = 0;
  async function add(path: string, cwd: string, session?: SessionInfo, files?: WrittenFile[]) {
    signal.throwIfAborted();
    const data = await inspectMaterial(path, cwd, roots).catch(() => null);
    if (!data || (files && !files.some((f) => matchesTurn(f, { mtime: new Date(data.modified).toISOString() }))))
      return;
    const record = known.get(data.id) ?? {
      path: data.path,
      cwd: data.cwd,
      seen: 0,
      sources: new Map<string, string>(),
      uploaded: false,
    };
    record.seen = Date.now();
    record.cwd = data.cwd;
    const version = session && cache.get(session.id)?.version;
    if (session && version) record.sources.set(session.id, version);
    if (!session) record.uploaded = true;
    known.set(data.id, record);
    mergeMaterial(items, {
      ...data,
      uploaded: !session,
      favorite: !!flags[data.id]?.favorite,
      hidden: !!flags[data.id]?.hidden,
      sources: session ? [{ id: session.id, title: sessionTitleText(session) || "未命名会话" }] : [],
    });
  }
  if (directory && !offset) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.isFile() && !entry.name.startsWith(".")) await add(join(directory, entry.name), directory);
    }
  }
  // Yield between sessions and send the newest results first. Never return transcripts.
  const end = Math.min(offset + 24, sessions.length);
  for (const session of sessions.slice(offset, end)) {
    signal.throwIfAborted();
    try {
      for (const [path, files] of await sessionFiles(session, signal))
        await add(path, session.cwd, session, files);
    } catch {
      signal.throwIfAborted();
      errors++;
    }
  }
  return { items: [...items.values()], next: end < sessions.length ? end : null, errors };
}

export async function materialAction(body: { action?: string; ids?: string[]; value?: boolean }) {
  if (body.action === "upload") return Response.json({ directory: uploadDirectory(true) });
  const { ids, action, value } = body;
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 100 ||
    !ids.every((id) => typeof id === "string" && known.has(id))
  ) {
    return Response.json({ error: "资料已失效，请刷新后重试" }, { status: 400 });
  }
  if (action === "resolve") {
    const roots = await getAllowedFileRoots();
    const paths = [];
    for (const id of ids) {
      const record = known.get(id);
      if (
        !record ||
        (!record.uploaded &&
          ![...record.sources].some(([source, version]) => cache.get(source)?.version === version))
      ) {
        return Response.json({ error: "来源对话已变更，请刷新" }, { status: 404 });
      }
      const file = await inspectMaterial(record.path, record.cwd, roots).catch(() => null);
      if (!file || file.id !== id)
        return Response.json({ error: "文件已移动或不可访问，请刷新" }, { status: 404 });
      paths.push(file.path);
    }
    return Response.json({ paths });
  }
  if ((action !== "favorite" && action !== "hidden") || typeof value !== "boolean")
    return Response.json({}, { status: 400 });
  const flags = readFlags();
  for (const id of ids) {
    flags[id] = { ...flags[id], [action]: value };
    if (!flags[id].favorite && !flags[id].hidden) delete flags[id];
  }
  writePrivateFileAtomicSync(preferences(), JSON.stringify(flags));
  return Response.json({ ok: true });
}
