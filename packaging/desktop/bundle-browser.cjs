// Run on the target platform after playwright install --only-shell chromium.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const windows = process.platform === "win32";
const source = path.resolve(
  chromium.executablePath().split(/[\\/]chromium-\d+[\\/]/)[0],
);
const registry = require(
  path.join(
    path.dirname(require.resolve("playwright-core/package.json")),
    "browsers.json",
  ),
);
const shell = registry.browsers.find(
  (b) => b.name === "chromium-headless-shell",
);
const root = path.join(source, `chromium_headless_shell-${shell.revision}`);
const binary = windows ? "chrome-headless-shell.exe" : "chrome-headless-shell";
const folder = fs
  .readdirSync(root)
  .find((f) => fs.existsSync(path.join(root, f, binary)));
if (!folder) throw new Error(`Missing ${binary} in ${root}`);
const dest = path.resolve(process.argv[2], "bin/browser-use/chromium");
if (path.basename(path.dirname(dest)) !== "browser-use")
  throw new Error("Unexpected destination");
fs.rmSync(dest, { recursive: true, force: true });
fs.cpSync(path.join(root, folder), dest, {
  recursive: true,
  verbatimSymlinks: true,
});
const executablePath = path.join(dest, binary);
if (!fs.readdirSync(dest).some((name) => name.startsWith("LICENSE")))
  throw new Error("Missing Chromium license");
if (!windows)
  execFileSync("codesign", ["--verify", "--strict", executablePath]);
else if (shell.browserVersion === "153.0.8010.12") {
  // This exact Google Chrome for Testing win64 shell ships without an
  // Authenticode certificate. Pin every file from the official distribution:
  // https://storage.googleapis.com/chrome-for-testing-public/153.0.8010.12/win64/chrome-headless-shell-win64.zip
  // ZIP SHA-256: 7aec872f3090e639c4237467624ea863c20fe2878914c93a6556bdbb52aa6c4c
  const { browserDigest } = require("./verify-browser.cjs");
  if (browserDigest(dest) !== "d160b9beeb0b14a142f4c07620ef849995f48d86a9fc7c5e1d578cec3e385dab")
    throw new Error("Windows browser differs from the verified Google distribution");
} else
  execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-Command",
      'if ((Get-AuthenticodeSignature -LiteralPath $env:PI_SHELL).Status -ne "Valid") { exit 1 }',
    ],
    { env: { ...process.env, PI_SHELL: executablePath } },
  );
(async () => {
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    if (browser.version() !== shell.browserVersion)
      throw new Error(`Wrong Chromium version ${browser.version()}`);
    const page = await browser.newPage();
    await page.setContent("<title>PiStudio</title>");
    if ((await page.title()) !== "PiStudio")
      throw new Error("Browser smoke test failed");
    console.log("Bundled Chromium", browser.version());
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
