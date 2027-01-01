import { execFile, execFileSync, spawn } from "node:child_process";
import { promisify } from "node:util";
import { createServer } from "node:net";
import { createHash, randomBytes } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  rename,
  realpath,
  writeFile,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ControlDevice, controlHub, digest } from "./computer-control";

const run = promisify(execFile);
const appName = "PiStudio Control.app";
const assets = () => join(process.cwd(), "bin", "computer-use");
const state = globalThis as typeof globalThis & {
  piStartingControl?: Promise<void>;
};

// The archive and its pinned checksum ship in the same PiStudio distribution.
// Source checkouts can opt into a local build with the Apple command line tools.
async function installedApp() {
  if (process.platform !== "darwin" || process.arch !== "arm64")
    throw new Error("本机助手仅支持 Apple Silicon Mac");
  const root = assets(),
    archive = join(root, "PiStudio-Control.zip");
  const hash = createHash("sha256");
  if (existsSync(archive)) hash.update(await readFile(archive));
  else {
    if (process.env.NODE_ENV !== "development")
      throw new Error("当前安装包缺少电脑控制助手，请更新 PiStudio");
    for (const path of [
      "main.swift",
      "Desktop.swift",
      "Transport.swift",
      "Info.plist",
      "build.sh",
    ])
      hash.update(await readFile(join(root, path)));
  }
  const version = hash.digest("hex");
  if (
    existsSync(archive) &&
    version !== (await readFile(archive + ".sha256", "utf8")).trim()
  )
    throw new Error("助手安装包校验失败");
  const parent = join(
    homedir(),
    "Library",
    "Application Support",
    "PiStudio",
    "Control",
  );
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const dir = join(parent, version),
    app = join(dir, appName);
  if (!existsSync(app)) {
    const stage = await mkdtemp(join(parent, ".install-"));
    try {
      if (existsSync(archive))
        await run("/usr/bin/ditto", ["-x", "-k", archive, stage]);
      else
        await run("/bin/bash", [join(root, "build.sh"), stage], {
          timeout: 90000,
        });
      await run("/usr/bin/codesign", [
        "--verify",
        "--strict",
        join(stage, appName),
      ]);
      await rename(stage, dir);
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  }
  if ((await realpath(app)) !== app) throw new Error("助手安装路径异常");
  await run("/usr/bin/codesign", ["--verify", "--strict", app]);
  return app;
}
function desktopHost() {
  if (process.platform !== "darwin") return false;
  if (process.env.PI_STUDIO_DESKTOP === "1") return true;
  try {
    const parent = execFileSync(
      "/bin/ps",
      ["-p", String(process.ppid), "-o", "comm="],
      {
        encoding: "utf8",
      },
    ).trim();
    return /\/Contents\/MacOS\/pistudio$/i.test(parent);
  } catch {
    return false;
  }
}

async function start() {
  controlHub.local?.close();
  const app = await installedApp();
  const dir = await mkdtemp("/tmp/pistudio-control-");
  const path = join(dir, "helper.sock");
  const token = randomBytes(32).toString("hex");
  await writeFile(join(dir, "proof"), token, { mode: 0o600 });
  const device = new ControlDevice(digest(token), false);
  const server = createServer();
  try {
    await new Promise<void>((resolve, reject) =>
      server.once("error", reject).listen(path, resolve),
    );
    await new Promise<void>((resolve, reject) => {
      let connected = false;
      const timeout = setTimeout(() => {
        device.close();
        reject(new Error("助手启动超时"));
      }, 12000);
      const close = () => {
        if (connected) return;
        clearTimeout(timeout);
        device.close();
        if (controlHub.local === device) controlHub.local = undefined;
        reject(new Error("助手已退出，请检查系统权限和签名"));
      };
      // The packaged desktop app already has the user's TCC grants. Its helper
      // runs as a direct child so macOS attributes Accessibility and Screen
      // Recording to PiStudio itself, not to a second app the user must find.
      // A terminal/dev server has no such grant, so there the helper is
      // launched independently and appears as PiStudio Control.
      let launch;
      if (desktopHost()) {
        launch = spawn(
          join(app, "Contents", "MacOS", "PiStudioControl"),
          [path],
          {
            stdio: "ignore",
            env: {
              NODE_ENV: process.env.NODE_ENV,
              HOME: homedir(),
              PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
            },
          },
        );
        launch.once("error", close);
        launch.once("exit", () => {
          if (!connected) close();
          else {
            device.close();
            if (controlHub.local === device) controlHub.local = undefined;
          }
        });
      } else {
        launch = spawn("/usr/bin/open", ["-n", "-a", app, "--args", path], {
          stdio: "ignore",
        });
        launch.once("error", close);
        launch.once("exit", (code) => {
          if (code !== 0) close();
        });
      }
      server.on("connection", (socket) => {
        socket.setEncoding("utf8");
        socket.setTimeout(70000, () => socket.destroy());
        let buffer = "",
          reading = false;
        socket.on("error", () => socket.destroy());
        socket.on("close", () => {
          if (!connected) close();
          else if (controlHub.local === device) {
            device.close();
            if (controlHub.local === device) controlHub.local = undefined;
          }
        });
        socket.on("data", async (part) => {
          buffer += part;
          if (buffer.length > 4_000_000 || reading) return socket.destroy();
          if (!buffer.endsWith("\n")) return;
          try {
            reading = true;
            const poll = JSON.parse(buffer);
            buffer = "";
            if (poll.proof !== token || poll.action !== "poll")
              return socket.destroy();
            if (!connected) {
              connected = true;
              clearTimeout(timeout);
              controlHub.local = device;
              resolve();
            }
            const reply = await device.poll(poll);
            reading = false;
            socket.write(JSON.stringify(reply) + "\n");
          } catch {
            socket.destroy();
          }
        });
      });
    });
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
}
export function startLocalComputer() {
  if (controlHub.local?.online && controlHub.local.status("").compatible)
    return Promise.resolve();
  return (state.piStartingControl ??= start().finally(() => {
    state.piStartingControl = undefined;
  }));
}
