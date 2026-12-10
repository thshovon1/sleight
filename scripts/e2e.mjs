// Runs the Playwright suite. Global setup grants site access through Chrome's
// real permission dialog in a visible window; on Linux without a display this
// re-runs itself under a virtual X server (xvfb-run).
import { spawnSync } from 'node:child_process';

const args = ['playwright', 'test', '--trace', 'off', ...process.argv.slice(2)];
let cmd = 'npx', argv = args;
if (process.platform === 'linux' && !process.env.DISPLAY) {
  const probe = spawnSync('xvfb-run', ['--help'], { stdio: 'ignore' });
  if (probe.error) {
    console.error('No display: install xvfb (xvfb-run) or run with DISPLAY set.');
    process.exit(1);
  }
  cmd = 'xvfb-run';
  argv = ['-a', '-s', '-screen 0 1440x900x24', 'npx', ...args];
}
const r = spawnSync(cmd, argv, { stdio: 'inherit', shell: process.platform === 'win32' });
process.exit(r.status ?? 1);
