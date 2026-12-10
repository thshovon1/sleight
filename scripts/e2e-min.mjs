// Runs the Playwright suite against an older Chrome, such as the declared
// minimum version:
//
//   node scripts/e2e-min.mjs /path/to/chrome [playwright args...]
//
// Chrome before 125 has no CDP command that clicks the toolbar button, so this
// loads a test copy of dist/ whose toolbar action has a keyboard shortcut, and
// runs Chrome headed (on Linux under Xvfb with a window manager), so a real key
// press opens the real popup. One worker, because key presses go to the active
// window. The extension that ships is not changed.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const [chrome, ...rest] = process.argv.slice(2);
if (!chrome || !fs.existsSync(chrome)) {
  console.error('Usage: node scripts/e2e-min.mjs /path/to/chrome [playwright args...]');
  process.exit(2);
}
for (const tool of ['xdotool', ...(process.platform === 'linux' && !process.env.DISPLAY ? ['xvfb-run', 'openbox'] : [])]) {
  if (spawnSync('sh', ['-c', `command -v ${tool}`], { stdio: 'ignore' }).status !== 0) {
    console.error(`${tool} is required for this run.`);
    process.exit(2);
  }
}

const dist = path.join(root, 'dist');
const copy = path.join(root, '.cache', 'dist-shortcut'); // Playwright empties test-results/ when it starts
fs.rmSync(copy, { recursive: true, force: true });
fs.cpSync(dist, copy, { recursive: true });
const manifestPath = path.join(copy, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
manifest.commands = { ...manifest.commands, _execute_action: { suggested_key: { default: 'Alt+Shift+U' } } };
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

const env = {
  ...process.env,
  CHROME_PATH: path.resolve(chrome),
  SLEIGHT_EXTENSION: copy,
  SLEIGHT_HEADED: '1',
  SLEIGHT_POPUP_KEY: 'alt+shift+u',
  SLEIGHT_SCREENS_DIR: path.join(root, 'test-results', 'screens-min'),
  // Chrome on Linux needs a UTF-8 locale to read copied file names outside ASCII (desktops have one).
  LANG: process.env.LANG || 'C.UTF-8',
};
const test = ['npx', 'playwright', 'test', '--trace', 'off', '--workers', '1', ...rest];
const r = process.platform === 'linux' && !process.env.DISPLAY
  ? spawnSync('xvfb-run', ['-a', '-s', '-screen 0 1440x900x24', 'sh', '-c', 'openbox >/dev/null 2>&1 & sleep 1; exec "$@"', 'sh', ...test], { stdio: 'inherit', env })
  : spawnSync(test[0], test.slice(1), { stdio: 'inherit', env, shell: process.platform === 'win32' });
process.exit(r.status ?? 1);
