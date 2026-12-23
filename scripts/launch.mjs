import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, '..');
const BUILD_INPUTS = [
  'src',
  'public',
  'index.html',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'tsconfig.node.json',
  'vite.config.ts',
];
const HOST = '127.0.0.1';
const PORT = Number(process.env.SLOW_READING_PORT ?? '4173');
const APP_URL = `http://${HOST}:${PORT}/`;
const HEALTH_URL = `http://${HOST}:${PORT}/api/articles`;

async function isServerAlive() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 500);
  try {
    const res = await fetch(HEALTH_URL, { signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function waitForServer(timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isServerAlive()) return true;
    await new Promise((r) => setTimeout(r, 120));
  }
  return false;
}

function hasNewerFile(targetPath, sinceMs) {
  let info;
  try {
    info = statSync(targetPath);
  } catch {
    return false;
  }

  if (!info.isDirectory()) {
    return info.mtimeMs > sinceMs;
  }

  let entries;
  try {
    entries = readdirSync(targetPath, { withFileTypes: true });
  } catch {
    return false;
  }

  return entries.some((entry) =>
    hasNewerFile(join(targetPath, entry.name), sinceMs),
  );
}

function isDistStale(distIndex) {
  let distMtime;
  try {
    distMtime = statSync(distIndex).mtimeMs;
  } catch {
    return true;
  }

  return BUILD_INPUTS.some((entry) =>
    hasNewerFile(join(PROJECT_ROOT, entry), distMtime),
  );
}

function ensureBuilt() {
  const distIndex = join(PROJECT_ROOT, 'dist', 'index.html');
  if (!isDistStale(distIndex)) return;

  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = spawnSync(npmCmd, ['run', 'build'], {
    cwd: PROJECT_ROOT,
    stdio: 'ignore',
    windowsHide: true,
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) {
    throw new Error('Failed to build Slow Reading before launching.');
  }
}

function startBackgroundServer() {
  const tsxCli = join(PROJECT_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const serverEntry = join(PROJECT_ROOT, 'server', 'prodServer.ts');

  const child = spawn(process.execPath, [tsxCli, serverEntry], {
    cwd: PROJECT_ROOT,
    env: {
      ...process.env,
      HOST,
      PORT: String(PORT),
      SLOW_READING_AUTO_EXIT: '1',
    },
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
}

function findChromiumBrowser() {
  if (process.platform !== 'win32') return null;

  const pf86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)';
  const pf = process.env.ProgramFiles ?? 'C:\\Program Files';
  const localAppData = process.env.LOCALAPPDATA ?? '';

  const candidates = [
    join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    localAppData ? join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ].filter(Boolean);

  return candidates.find((p) => existsSync(p)) ?? null;
}

function openAppWindow() {
  const browser = findChromiumBrowser();
  if (browser) {
    const child = spawn(
      browser,
      [`--app=${APP_URL}`, '--window-size=1120,820'],
      {
        detached: true,
        stdio: 'ignore',
      },
    );
    child.unref();
    return;
  }

  // Fallback to system default browser
  if (process.platform === 'win32') {
    const child = spawn('explorer.exe', [APP_URL], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
  }
}

async function main() {
  ensureBuilt();

  if (!(await isServerAlive())) {
    startBackgroundServer();
    const ready = await waitForServer();
    if (!ready) {
      throw new Error(`Server failed to start at ${APP_URL}`);
    }
  }

  openAppWindow();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
