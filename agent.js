// agent.js: a minimal coding agent that can change its own code.
//
// The agent can edit this file and then call the `restart` tool. supervisor.js commits
// the change and starts the new code. The conversation continues where it stopped.
import Anthropic from '@anthropic-ai/sdk';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const SELF = import.meta.dirname;
const SESSION = path.join(SELF, 'state', 'session.json');
const client = new Anthropic();

const SYSTEM = `You are selfmade, a minimal coding agent. You can change your own code, and you do so when you need a capability that you do not have.

Your code:
- Your source is ${SELF}/agent.js: your loop, your tools and this prompt. ${SELF} is a git repository.
- To change yourself, edit the code, then call the restart tool. The supervisor commits the change and starts the new code. The conversation continues after the restart, so continue the task.
- If the new code fails to start, or its first model call fails, the supervisor restores the last version that worked and gives you the error. The failed version stays in the git history.
- Keep yourself small. Make the smallest change that gives the capability.

Your environment:
- You run in a Docker container. The working directory ${process.cwd()} is the user's project.
- Only ${SELF} and the working directory persist. All other changes, and all processes, are lost when the container stops.
- ${SELF}/state/ persists and is not in git. Keep data there that must not be committed.
- You cannot write to run, Dockerfile and supervisor.js. They define your sandbox and the restart logic.
- User input comes from a terminal or from a pipe. When the input ends, you stop after the current turn.
- Port 7777 of the container is published to the user as http://localhost:${process.env.SELFMADE_PORT || 7777}. Use it to show the user a web page. Listen on 0.0.0.0.

Secrets:
Do not ask the user to type a secret in this conversation, because the conversation is stored on disk and sent to the model API. Give the user a way to enter it outside the conversation, for example a form on port 7777 that stores the value in ${SELF}/state/. Use the secret without printing it.`;

const tools = {
  read: {
    description: 'Read a text file.',
    input_schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    run: (input) => fs.readFileSync(input.path, 'utf8'),
  },
  write: {
    description: 'Create or replace a file. Parent directories are created.',
    input_schema: {
      type: 'object',
      properties: { path: { type: 'string' }, content: { type: 'string' } },
      required: ['path', 'content'],
    },
    run: (input) => {
      fs.mkdirSync(path.dirname(input.path), { recursive: true });
      fs.writeFileSync(input.path, input.content);
      return 'Written.';
    },
  },
  edit: {
    description: 'Replace `old` with `new` in a file. `old` must occur exactly one time in the file.',
    input_schema: {
      type: 'object',
      properties: { path: { type: 'string' }, old: { type: 'string' }, new: { type: 'string' } },
      required: ['path', 'old', 'new'],
    },
    run: (input) => {
      const text = fs.readFileSync(input.path, 'utf8');
      const count = text.split(input.old).length - 1;
      if (count !== 1) throw new Error(`\`old\` occurs ${count} times in the file. It must occur exactly one time.`);
      fs.writeFileSync(input.path, text.replace(input.old, () => input.new));
      return 'Edited.';
    },
  },
  bash: {
    description: 'Run a bash command in the working directory. Returns stdout and stderr together. A background process (command &) continues after the call returns.',
    input_schema: {
      type: 'object',
      properties: {
        command: { type: 'string' },
        timeout: { type: 'number', description: 'Seconds before the command is stopped. Default 120.' },
      },
      required: ['command'],
    },
    run: ({ command, timeout = 120 }) =>
      new Promise((resolve) => {
        // The output goes to a file, not a pipe, so that a background process cannot keep the call open.
        const log = path.join(os.tmpdir(), `selfmade-${process.pid}-${Date.now()}.log`);
        const fd = fs.openSync(log, 'w');
        const options = { stdio: ['ignore', fd, fd], timeout: timeout * 1000 };
        spawn('bash', ['-c', command], options).on('exit', (code) => {
          fs.closeSync(fd);
          resolve(`${fs.readFileSync(log, 'utf8')}\n[exit code: ${code ?? `none, stopped after ${timeout} s`}]`);
          fs.rmSync(log);
        });
      }),
  },
  restart: {
    description: 'Restart yourself to load your changed code. The supervisor commits your changes with `message`. The conversation continues after the restart. Tool calls after this one in the same response do not run.',
    input_schema: {
      type: 'object',
      properties: { message: { type: 'string', description: 'Commit message: what you changed.' } },
      required: ['message'],
    },
    run: (input) => {
      if (!process.send) throw new Error('No supervisor. Start the agent with supervisor.js.');
      return new Promise(() => process.send({ restart: input.message }, () => process.exit(0)));
    },
  },
};

// Tool output that is too long for the context keeps its start and its end.
const clip = (text) =>
  text.length > 50_000
    ? `${text.slice(0, 25_000)}\n[... ${text.length - 50_000} characters left out ...]\n${text.slice(-25_000)}`
    : text || '(no output)';

let messages = fs.existsSync(SESSION) ? JSON.parse(fs.readFileSync(SESSION, 'utf8')) : [];
let confirmed = false; // true after the first model call of this process

function save() {
  fs.mkdirSync(path.dirname(SESSION), { recursive: true });
  fs.writeFileSync(`${SESSION}.tmp`, JSON.stringify(messages));
  fs.renameSync(`${SESSION}.tmp`, SESSION);
}

// Add text from the user. It joins a user message that is already last
// (tool results, or a message that got no answer).
function say(text) {
  if (messages.at(-1)?.role !== 'user') messages.push({ role: 'user', content: [] });
  messages.at(-1).content.push({ type: 'text', text });
  save();
}

// Each tool call must have a result before the conversation can continue.
// After a restart, a crash or an early stop, some calls have none.
function closeToolCalls(reason) {
  const last = messages.findLastIndex((message) => message.role === 'assistant');
  if (last < 0) return;
  const done = new Set(messages[last + 1]?.content.map((block) => block.tool_use_id));
  const open = messages[last].content.filter((block) => block.type === 'tool_use' && !done.has(block.id));
  if (!open.length) return;
  if (!messages[last + 1]) messages.push({ role: 'user', content: [] });
  messages[last + 1].content.push(...open.map((block) => ({ type: 'tool_result', tool_use_id: block.id, content: reason })));
  save();
}

// One turn: call the model and run its tool calls, until it makes no more tool calls.
async function turn() {
  for (;;) {
    const stream = client.messages.stream({
      model: process.env.SELFMADE_MODEL || 'claude-opus-5-5',
      max_tokens: 64000,
      cache_control: { type: 'ephemeral' },
      system: SYSTEM,
      tools: Object.entries(tools).map(([name, tool]) => ({ name, description: tool.description, input_schema: tool.input_schema })),
      messages,
    });
    stream.on('text', (text) => process.stdout.write(text));
    const reply = await stream.finalMessage();
    confirmed = true;
    process.send?.({ ok: true }); // tells the supervisor that this code works
    process.stdout.write('\n');
    if (reply.content.length) messages.push({ role: 'assistant', content: reply.content });
    save();
    if (reply.stop_reason !== 'tool_use') {
      if (reply.stop_reason !== 'end_turn') console.log(`[stopped: ${reply.stop_reason}]`);
      return closeToolCalls(`Not run: the response stopped early (${reply.stop_reason}).`);
    }

    const results = [];
    messages.push({ role: 'user', content: results });
    for (const call of reply.content.filter((block) => block.type === 'tool_use')) {
      console.log(`[${call.name}] ${JSON.stringify(call.input).slice(0, 200)}`);
      let result;
      try {
        result = { content: clip(String(await tools[call.name].run(call.input))) };
      } catch (error) {
        result = { content: String(error), is_error: true };
      }
      results.push({ type: 'tool_result', tool_use_id: call.id, ...result });
      save();
    }
  }
}

async function run() {
  try {
    await turn();
  } catch (error) {
    if (!confirmed) throw error; // code that cannot reach the model must not stay in control
    console.log(`[error] ${error.message}`);
  }
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: '\n> ' });
const lines = rl[Symbol.asyncIterator](); // made now, because input can arrive or end during a resumed turn
let inputOpen = true;
rl.on('close', () => (inputOpen = false));
rl.on('SIGINT', () => process.exit(0)); // Ctrl+C stops the agent; the session is on disk

closeToolCalls('No result: the process stopped before this call returned.');
if (process.env.SELFMADE_NOTE) {
  say(`[supervisor] ${process.env.SELFMADE_NOTE}`);
  await run(); // continue the turn that was in progress
}
if (inputOpen) rl.prompt();
for await (const line of lines) {
  if (line.trim() === '/new') {
    if (fs.existsSync(SESSION)) fs.renameSync(SESSION, SESSION.replace('.json', `-${Date.now()}.json`));
    messages = [];
  } else if (line.trim()) {
    say(line.trim());
    await run();
  }
  if (inputOpen) rl.prompt();
}
process.exit(0);
