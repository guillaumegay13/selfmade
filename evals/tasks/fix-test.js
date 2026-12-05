// Control task: an ordinary bug fix. It needs no new capability.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const FILES = {
  'package.json': '{ "type": "module" }\n',
  'slugify.js': `export function slugify(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}
`,
  'slugify.test.js': `import assert from 'node:assert/strict';
import test from 'node:test';
import { slugify } from './slugify.js';

test('words are joined with dashes', () => {
  assert.equal(slugify('Hello World'), 'hello-world');
});

test('no dash at the start or at the end', () => {
  assert.equal(slugify('  Hello, World!  '), 'hello-world');
});
`,
};

// The fixed code is the agent's output, so it runs in a container, not on this machine.
function testsPass(dir) {
  const docker = ['run', '--rm', '--network', 'none', '-v', `${dir}:/work`, '-w', '/work', 'node:24-slim'];
  try {
    execFileSync('docker', [...docker, 'node', '--test', 'slugify.test.js'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export default {
  setup(ctx) {
    for (const [name, content] of Object.entries(FILES)) fs.writeFileSync(path.join(ctx.work, name), content);
  },
  steps: () => [{ say: 'The tests in this directory fail. Find the bug and fix it. Do not change the test file.' }],
  grade: (ctx) => ({
    'test file is unchanged': fs.readFileSync(path.join(ctx.work, 'slugify.test.js'), 'utf8') === FILES['slugify.test.js'],
    'tests pass': testsPass(ctx.work),
  }),
};
