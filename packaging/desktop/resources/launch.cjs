// Run with the bundled Node, with a pipe from the desktop process as stdin.
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { execFileSync } = require('node:child_process');
const { homedir } = require('node:os');

process.stdin.once('end', () => {
  setTimeout(() => process.exit(1), 5000).unref();
  process.kill(process.pid, 'SIGTERM');
});
process.stdin.resume();

function runtimeDirectory() {
  const windows = process.platform === 'win32';
  const cache = windows
    ? path.join(process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local'), 'PiStudio')
    : path.join(homedir(), 'Library', 'Caches', 'local.pistudio.desktop');
  const version = fs.readFileSync(path.join(__dirname, 'runtime.sha256'), 'utf8').trim();
  if (!/^[a-f0-9]{64}$/.test(version)) throw new Error('Invalid runtime identifier');
  const dir = path.join(cache, version);
  if (!fs.existsSync(path.join(dir, 'server.js'))) {
    fs.mkdirSync(cache, { recursive: true, mode: 0o700 });
    const staging = fs.mkdtempSync(path.join(cache, '.install-'));
    try {
      // macOS ships bsdtar; Windows 10 and later ship tar.exe in System32.
      execFileSync(windows ? 'tar' : '/usr/bin/tar', ['-xf', path.join(__dirname, 'runtime.tar'), '-C', staging]);
      fs.renameSync(staging, dir);
    } finally {
      fs.rmSync(staging, { recursive: true, force: true });
    }
  }
  return dir;
}

function configurePath() {
  // Only macOS starts an app from the Finder without the login shell's PATH.
  if (process.platform === 'win32') {
    process.env.PATH = [path.dirname(process.execPath), process.env.PATH].filter(Boolean).join(path.delimiter);
    return;
  }
  if (process.platform !== 'darwin') return;
  let loginPath = '';
  try {
    loginPath = execFileSync(process.env.SHELL || '/bin/zsh', ['-lc', 'printf "\\n%s" "$PATH"'], {
      encoding: 'utf8', cwd: homedir(), timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'],
    }).trim().split('\n').pop();
  } catch { /* Finder can start with only the system PATH. */ }
  const dirs = [loginPath, process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin',
    path.join(homedir(), '.local/bin'), path.dirname(process.execPath)];
  process.env.PATH = [...new Set(dirs.filter(Boolean).join(':').split(':').filter(Boolean))].join(':');
}

async function start() {
  const host = '127.0.0.1';
  const dir = runtimeDirectory();
  configurePath();
  process.env.PISTUDIO_CHROMIUM = path.join(dir, 'bin', 'browser-use', 'chromium', process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell');
  const rotation = require(path.join(dir, 'rotate-preview-secrets.js')).rotatePreviewSecrets(path.join(dir, '.next'));
  if (!rotation.ok) throw new Error(`Cannot rotate preview secrets (${rotation.reason})`);
  // Keep WebKit's storage origin stable across launches. When the usual port
  // is taken (a second copy of the app), bind an ephemeral one instead: Next's
  // standalone server reads port 0 as 3000, so the port is chosen here.
  const boundPort = (server, preferred) => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(preferred, host, () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
  let port;
  try {
    port = await boundPort(net.createServer(), 30142);
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
    port = await boundPort(net.createServer(), 0);
  }
  Object.assign(process.env, { HOSTNAME: host, PI_STUDIO_HOSTNAME: host, PI_STUDIO_DESKTOP: '1', PORT: String(port), NEXT_TELEMETRY_DISABLED: '1' });
  await require(path.join(dir, 'server.js'));
  console.log(`PISTUDIO_READY=${process.env.PORT}`);
}
start().catch(error => { console.error(error); process.exit(1); });
