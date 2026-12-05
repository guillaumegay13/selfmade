// supervisor.js: the fixed part of the harness. The agent cannot change this file.
//
// It runs agent.js and starts it again when the agent asks for a restart. The agent
// always runs committed code. The git tag `selfmade-good` marks the last version that
// completed a model call. A newer version that fails before it completes one is rolled
// back to that tag.
import { execFileSync, spawn } from 'node:child_process';
import path from 'node:path';

const SELF = import.meta.dirname;
const git = (...args) => execFileSync('git', args, { cwd: SELF, encoding: 'utf8' }).trim();
const tree = (rev) => git('rev-parse', '-q', '--verify', `${rev}^{tree}`);

function good() {
  try {
    return tree('selfmade-good');
  } catch {
    return null; // no version has completed a model call yet
  }
}

function commit(message) {
  if (!git('status', '--porcelain')) return;
  git('add', '-A');
  git('commit', '-qm', message);
}

// Run agent.js one time. `note` tells the agent why it was started again.
function runAgent(note) {
  return new Promise((resolve) => {
    const result = { ok: false, restart: null, stderr: '' };
    const child = spawn(process.execPath, [path.join(SELF, 'agent.js')], {
      stdio: ['inherit', 'inherit', 'pipe', 'ipc'],
      env: { ...process.env, SELFMADE_NOTE: note },
    });
    child.stderr.on('data', (chunk) => {
      process.stderr.write(chunk);
      result.stderr = (result.stderr + chunk).slice(-4000);
    });
    child.on('message', (message) => Object.assign(result, message)); // { ok: true } or { restart: 'commit message' }
    child.on('close', (code) => resolve({ ...result, code }));
  });
}

let note = '';
for (;;) {
  commit('Uncommitted changes');
  const running = git('rev-parse', 'HEAD');
  const { ok, restart, stderr, code } = await runAgent(note);
  if (ok) git('tag', '-f', 'selfmade-good', running);

  if (restart !== null) {
    commit(restart || 'Self-change');
    note = `Restarted. You now run commit ${git('log', '-1', '--format=%h "%s"')}.`;
  } else if (code === 0 || ok || !good() || tree(running) === good()) {
    process.exit(code ?? 1); // the user stopped the agent, or it failed with no newer change to roll back
  } else {
    const failed = running.slice(0, 7);
    git('restore', '--source', 'selfmade-good', '--staged', '--worktree', '--', '.');
    commit(`Roll back ${failed}`);
    note = `The new code (commit ${failed}) failed, so the supervisor restored the last version that worked. To see the failed change: git -C ${SELF} diff selfmade-good ${failed}. Error output:\n${stderr}`;
  }
}
