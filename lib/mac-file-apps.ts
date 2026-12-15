import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { homedir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";

const execute = promisify(execFile);
// NSWorkspace uses Launch Services, including the user's per-file default.
// Pass the path as argv, never as part of the JavaScript source.
const query = `
ObjC.import('AppKit');
function run(argv) {
  const workspace = $.NSWorkspace.sharedWorkspace;
  const url = $.NSURL.fileURLWithPath(argv[0]);
  const preferred = workspace.URLForApplicationToOpenURL(url);
  const apps = ObjC.unwrap(workspace.URLsForApplicationsToOpenURL(url)) || [];
  return JSON.stringify(apps.map(app => {
    const path = ObjC.unwrap(app.path);
    const name = ObjC.unwrap($.NSFileManager.defaultManager.displayNameAtPath(path));
    const bundle = ObjC.unwrap($.NSBundle.bundleWithURL(app).bundleIdentifier);
    let icon = '';
    if (argv[1] === 'icons') {
      try {
        const img = workspace.iconForFile(path);
        img.size = $.NSMakeSize(20,20);
        img.lockFocus;
        const rep = $.NSBitmapImageRep.alloc.initWithFocusedViewRect($.NSMakeRect(0,0,20,20));
        img.unlockFocus;
        icon = 'data:image/png;base64,' + ObjC.unwrap(rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG,$.NSDictionary.dictionary).base64EncodedStringWithOptions(0));
      } catch {}
    }
    return { path, name, bundle, icon, preferred: app.isEqual(preferred) };
  }));
}`;

interface Handler {
  name: string;
  path: string;
  bundle: string;
  icon: string;
  preferred: boolean;
}

export async function macFileApps(file: string, icons = true) {
  const { stdout } = await execute('/usr/bin/osascript', ['-l', 'JavaScript', '-e', query, '--', file, icons ? 'icons' : ''],
    { timeout: 6000, maxBuffer: 4 * 1024 * 1024 });
  const roots = ['/Applications/', '/System/Applications/', '/System/Library/CoreServices/', join(homedir(), 'Applications') + '/'];
  const seen = new Set<string>();
  return (JSON.parse(stdout) as Handler[])
    .sort((a, b) => Number(b.preferred) - Number(a.preferred))
    .filter(app => {
      if (!app.bundle || seen.has(app.bundle) || !app.path.endsWith('.app') || !roots.some(root => app.path.startsWith(root))) return false;
      // Do not offer command interpreters as document viewers.
      if (/terminal|iterm|scripteditor|automator|installer|pythonlauncher/i.test(app.bundle)) return false;
      seen.add(app.bundle);
      return true;
    })
    .map(app => ({ ...app, name: app.name.replace(/\.app$/i, ''), id: createHash('sha256').update(app.path).digest('hex') }));
}

export async function openMacFile(file: string, id: string) {
  // Re-query at launch time. The client may only select an associated application.
  const app = (await macFileApps(file, false)).find(candidate => candidate.id === id);
  if (!app) return false;
  await execute('/usr/bin/open', ['-a', app.path, file], { timeout: 10000 });
  return true;
}
