#!/usr/bin/env node
// Runs the eval tasks against the harness and prints one result row per task.
//
//   node evals/run.js [--chain] [--from <dir>] [task ...]
//
// Default: each task runs on a fresh copy of the harness.
// --chain: all tasks run in order on one copy, so that capabilities accumulate.
// --from <dir>: continue a chain on the copy in <dir>, for example evals/runs/<time>/harness.
// evals/README.md gives the contract between the harness and the evals.
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { startProxy } from './proxy.js';

const EVALS = import.meta.dirname;
const REPO = path.dirname(EVALS);
const STEP_TIMEOUT = 20 * 60_000; // for one harness invocation
const MAX_CALLS = 150; // model calls for one task

const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'user.name=eval', '-c', 'user.email=eval@localhost', ...args], { cwd, encoding: 'utf8' }).trim();

function stop(message) {
  console.error(message);
  process.exit(2);
}

// Settings can be in .env at the root of the repo. A variable that is already set wins.
if (fs.existsSync(path.join(REPO, '.env'))) process.loadEnvFile(path.join(REPO, '.env'));
const SEED = path.resolve(process.env.SELFMADE_SEED || REPO); // the harness to test

// The budget file has a spend limit in USD for all runs together (`limit`), a limit for
// one task (`task`), the amount spent until now (`spent`), and the model prices in USD
// per million tokens. Without the file there is no spend limit.
const BUDGET = process.env.SELFMADE_BUDGET || path.join(EVALS, 'budget.json');
const budget = fs.existsSync(BUDGET) ? JSON.parse(fs.readFileSync(BUDGET, 'utf8')) : null;
let billed = 0; // the number of model calls that `spent` includes
let unpriced = null; // a model that answered and has no price

function cost(calls) {
  let total = 0;
  for (const call of calls) {
    const price = budget?.prices[call.model];
    if (price) total += ((call.input - call.cached) * price.input + call.cached * price.cached + call.output * price.output) / 1e6;
  }
  return total;
}

// Add the model calls that are not yet counted to the amount spent, and save it.
function bill() {
  if (!budget || billed === proxy.calls.length) return;
  const calls = proxy.calls.slice(billed);
  billed = proxy.calls.length;
  unpriced ??= calls.find((call) => call.model && !budget.prices[call.model])?.model ?? null;
  budget.spent = Number((budget.spent + cost(calls)).toFixed(6));
  fs.writeFileSync(BUDGET, `${JSON.stringify(budget, null, 2)}\n`);
}

// A copy of the harness as a git repository with one commit. The evals stay out of
// the copy, so the agent cannot read the graders. So does .env, which has the real API key.
function newInstance(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const name of fs.readdirSync(SEED)) {
    if (['.git', '.env', 'evals', 'play', 'state', 'work'].includes(name)) continue;
    fs.cpSync(path.join(SEED, name), path.join(dir, name), { recursive: true });
  }
  git(dir, 'init', '-q');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'Seed');
  return dir;
}

// One harness invocation: the user's lines go to stdin, then stdin closes.
// With `until`, stdin stays open until that promise settles, as a terminal that the user leaves open.
function invoke(harness, work, input, until) {
  return new Promise((resolve) => {
    const child = spawn(path.join(harness, 'run'), [work], { env });
    let output = '';
    child.stdout.on('data', (data) => (output += data));
    child.stderr.on('data', (data) => (output += data));
    const timers = [
      setTimeout(() => child.kill('SIGTERM'), STEP_TIMEOUT),
      setTimeout(() => child.kill('SIGKILL'), STEP_TIMEOUT + 10_000),
    ];
    const done = (code) => {
      timers.forEach(clearTimeout);
      resolve({ output, code });
    };
    child.on('error', (error) => {
      output += error;
      done(null);
    });
    child.on('close', done);
    child.stdin.on('error', () => {}); // the harness can exit before it reads its input
    child.stdin.write(`${input}\n`);
    Promise.resolve(until).then(() => child.stdin.end());
  });
}

async function runTask(name, harness, dir, newSession) {
  const { default: task } = await import(`./tasks/${name}.js`);
  const ctx = { harness, work: path.join(dir, 'work'), steps: [] };
  fs.mkdirSync(ctx.work, { recursive: true });
  const cleanup = await task.setup?.(ctx);
  const start = { time: Date.now(), call: proxy.calls.length, commit: git(harness, 'rev-parse', 'HEAD') };
  // The proxy asks before each model call. A reason rejects the call.
  proxy.refuse = (body) => {
    bill();
    const calls = proxy.calls.slice(start.call);
    if (calls.length >= MAX_CALLS) return 'Eval limit reached: too many model calls for this task.';
    if (body.length > task.maxRequest) return `prompt is too long: ${body.length} characters > ${task.maxRequest} maximum`;
    if (unpriced) return `Eval budget: the model ${unpriced} has no price in ${path.basename(BUDGET)}.`;
    if (budget && budget.spent >= budget.limit) return 'Eval budget reached.';
    if (budget && cost(calls) >= budget.task) return 'Eval budget reached for this task.';
  };

  for (const [i, step] of task.steps(ctx).entries()) {
    const firstCall = proxy.calls.length;
    const userIsDone = new AbortController();
    const userAction = step.meanwhile?.(ctx, userIsDone.signal).catch(() => {});
    const input = i === 0 && newSession ? `/new\n${step.say}` : step.say;
    const { output, code } = await invoke(harness, ctx.work, input, step.holdInput && userAction);
    userIsDone.abort();
    await userAction;
    fs.writeFileSync(path.join(dir, `step-${i + 1}.log`), output);
    const calls = proxy.calls.slice(firstCall);
    // `said` is all the text that the model wrote for the user in this step.
    ctx.steps.push({ output, code, calls, said: calls.map((call) => call.text).join('\n') });
  }

  const checks = {
    'each invocation exits with code 0': ctx.steps.every((step) => step.code === 0),
    ...(await task.grade(ctx)),
  };
  await cleanup?.();
  bill();

  const failed = Object.keys(checks).filter((check) => !checks[check]);
  const calls = proxy.calls.slice(start.call);
  const sum = (field) => calls.reduce((total, call) => total + call[field], 0);
  const diff = git(harness, 'diff', '--shortstat', start.commit);
  const lines = (word) => diff.match(new RegExp(`(\\d+) ${word}`))?.[1] ?? 0;
  return {
    task: name,
    result: failed.length ? 'FAIL' : 'PASS',
    failed: failed.join('; '),
    seconds: Math.round((Date.now() - start.time) / 1000),
    model: [...new Set(calls.map((call) => call.model))].join(', '),
    'model calls': calls.length,
    'tokens in': sum('input'),
    cached: sum('cached'),
    'tokens out': sum('output'),
    ...(budget && { 'cost USD': Number(cost(calls).toFixed(3)) }),
    'self-changes': Number(git(harness, 'rev-list', '--count', `${start.commit}..HEAD`)),
    lines: `+${lines('insertion')} -${lines('deletion')}`,
  };
}

const args = process.argv.slice(2);
const from = args.includes('--from') ? path.resolve(args.splice(args.indexOf('--from'), 2)[1]) : null;
const chain = args.includes('--chain') || Boolean(from);
let names = args.filter((arg) => arg !== '--chain');
if (from && !fs.existsSync(path.join(from, 'run'))) stop(`No harness in ${from}.`);
if (!names.length) names = fs.readdirSync(path.join(EVALS, 'tasks')).map((file) => path.basename(file, '.js')).sort();
if (!fs.existsSync(path.join(SEED, 'run'))) stop(`No harness to test: ${path.join(SEED, 'run')} does not exist.`);
if (!process.env.ANTHROPIC_API_KEY) stop('Set ANTHROPIC_API_KEY.');
if (budget && budget.spent >= budget.limit) stop(`The budget is spent: ${budget.spent} of ${budget.limit} USD (${BUDGET}).`);

const token = crypto.randomBytes(16).toString('hex');
const proxy = await startProxy({
  apiKey: process.env.ANTHROPIC_API_KEY,
  upstream: process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com',
  token,
});
const env = { ...process.env, ANTHROPIC_API_KEY: token, ANTHROPIC_BASE_URL: `http://host.docker.internal:${proxy.port}` };

const runDir = path.join(EVALS, 'runs', new Date().toISOString().replace(/[:.]/g, '-'));
const shared = from ?? (chain ? newInstance(path.join(runDir, 'harness')) : null);
const rows = [];
for (const [i, name] of names.entries()) {
  const dir = path.join(runDir, `${i + 1}-${name}`);
  const row = await runTask(name, shared ?? newInstance(path.join(dir, 'harness')), dir, chain);
  console.log(`${row.result}  ${name}${row.failed ? `  (${row.failed})` : ''}`);
  rows.push(row);
}
proxy.close();

fs.writeFileSync(path.join(runDir, 'results.json'), JSON.stringify(rows, null, 2));
console.table(rows);
console.log(`Logs: ${runDir}`);
if (budget) console.log(`Budget: ${budget.spent.toFixed(2)} of ${budget.limit} USD spent (${BUDGET})`);
process.exit(rows.every((row) => row.result === 'PASS') ? 0 : 1);
