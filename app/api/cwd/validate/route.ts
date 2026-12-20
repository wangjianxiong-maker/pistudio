import { NextResponse } from "next/server";
import { statSync, type Stats } from "fs";
import { homedir } from "os";
import { isAbsolute, resolve } from "path";
import { isHomeRelative } from "@/lib/directory-browser";
import { allowFileRoot } from "@/lib/file-access";
import { errorMessage } from "@/lib/errors";
import { cwdMissingBody } from "@/lib/missing-cwd";
import { projectIdentityKey } from "@/lib/project-identity";
import { resolveProject } from "@/lib/worktree";

function normalizeCwd(cwd: string): string {
  if (cwd === "~") return homedir();
  if (isHomeRelative(cwd)) return resolve(homedir(), cwd.slice(2));
  return isAbsolute(cwd) ? cwd : resolve(cwd);
}

// POST /api/cwd/validate  body: { cwd: string }
// Validates a candidate workspace before the UI selects it.
export async function POST(req: Request) {
  try {
    const body = await req.json() as { cwd?: unknown; cwds?: unknown; existsOnly?: unknown };

    // Batch existence check for project pickers: one lightweight stat pass,
    // no git resolution and no per-project request fan-out.
    if (Array.isArray(body.cwds)) {
      const roots = [...new Set(body.cwds
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean))].slice(0, 500);
      const valid = roots.filter((root) => {
        try {
          return statSync(normalizeCwd(root)).isDirectory();
        } catch {
          return false;
        }
      });
      return NextResponse.json({ success: true, valid });
    }

    const cwd = typeof body.cwd === "string" ? body.cwd.trim() : "";

    if (!cwd) {
      return NextResponse.json({ error: "Path is required" }, { status: 400 });
    }

    const normalizedCwd = normalizeCwd(cwd);
    let stat: Stats;
    try {
      stat = statSync(normalizedCwd);
    } catch (error) {
      // Typed only when nothing is there: the page forgets such a folder
      // (#1879), and must not forget one it merely could not read.
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ENOTDIR") return NextResponse.json(cwdMissingBody(cwd), { status: 400 });
      return NextResponse.json({ error: errorMessage(error) }, { status: 400 });
    }

    if (!stat.isDirectory()) {
      return NextResponse.json({ error: `Path is not a directory: ${cwd}` }, { status: 400 });
    }

    // Lightweight existence check for project pickers. This must not run git
    // worktree/project resolution or file-root registration for every known
    // project on page load.
    if (body.existsOnly === true) {
      return NextResponse.json({ success: true, cwd: normalizedCwd, exists: true });
    }

    allowFileRoot(normalizedCwd);
    const project = await resolveProject(normalizedCwd);
    return NextResponse.json({
      success: true,
      cwd: normalizedCwd,
      projectRoot: project.projectRoot,
      projectKey: projectIdentityKey(project.projectRoot),
    });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
