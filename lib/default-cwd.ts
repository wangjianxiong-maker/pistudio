import crypto from "crypto";
import { homedir } from "os";
import path from "path";

// Each standalone task ("不在项目中工作") gets its own fresh workspace directory
// under ~/.pi/workspace/<YYYYMMDD-HHmmss>-<6hex>, matching iWork's per-task workspace model.
const WORKSPACE_ROOT_SEGMENTS = [".pi", "workspace"] as const;

/** Local calendar date as YYYYMMDD, so the folder matches the user's "today". */
export function localDateStamp(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}${month}${day}`;
}

/** Local timestamp as YYYYMMDD-HHmmss for human-sortable workspace folder names. */
export function localTimestampStamp(now = new Date()): string {
  const hours = String(now.getHours()).padStart(2, "0");
  const minutes = String(now.getMinutes()).padStart(2, "0");
  const seconds = String(now.getSeconds()).padStart(2, "0");
  return `${localDateStamp(now)}-${hours}${minutes}${seconds}`;
}

export function defaultCwdPath(
  now = new Date(),
  home = homedir(),
  suffix = crypto.randomBytes(3).toString("hex"),
): string {
  return path.join(home, ...WORKSPACE_ROOT_SEGMENTS, `${localTimestampStamp(now)}-${suffix}`);
}
