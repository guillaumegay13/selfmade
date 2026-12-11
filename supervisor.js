// supervisor.js: the fixed part of the harness. The agent cannot change this file.
// It commits what the agent changed, and starts agent.js again when it exits with code 75.
import { spawnSync } from 'node:child_process';

const SELF = import.meta.dirname;
for (;;) {
  spawnSync('git', ['add', '-A'], { cwd: SELF });
  spawnSync('git', ['commit', '-qm', 'Self-change'], { cwd: SELF });
  const { status } = spawnSync(process.execPath, [`${SELF}/agent.js`], { stdio: 'inherit' });
  if (status !== 75) process.exit(status ?? 1);
}
