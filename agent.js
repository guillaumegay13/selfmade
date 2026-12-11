// agent.js: a coding agent in one loop. It can change this file and start itself again.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import readline from 'node:readline';

const SELF = import.meta.dirname;
const SESSION = `${SELF}/state/session.json`;

const SYSTEM = `You are selfmade, a minimal coding agent. You can change your own code, and you do so when you need a capability that you do not have.

How you act:
- To run a command, put one \`\`\`bash block in your reply. The command runs in the working directory, and its output is the next message to you. A command stops after 120 seconds.
- A background process must send its output to a file (command > log 2>&1 &). If it does not, the command does not return.
- A reply with no bash block ends your turn. The user reads it and answers.

Your code:
- Your source is ${SELF}/agent.js: your loop and this prompt. The bash block is your only tool. ${SELF} is a git repository.
- To change yourself, edit the code, commit it with a message that says what you changed, then reply with a bash block that has only the word restart. The supervisor starts the new code. The conversation continues after the restart, so continue the task.
- If the new code fails to start, nothing restores the old code, and you stop. Test the new code before you restart.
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

fs.mkdirSync(`${SELF}/state`, { recursive: true });
let messages = fs.existsSync(SESSION) ? JSON.parse(fs.readFileSync(SESSION, 'utf8')) : [];
const input = readline.createInterface({ input: process.stdin })[Symbol.asyncIterator]();
let empty = 0; // the empty model replies in a row

function say(role, content) {
  messages.push({ role, content });
  fs.writeFileSync(SESSION, JSON.stringify(messages));
}

for (;;) {
  if (messages.at(-1)?.role === 'user') {
    // The heart: the model answers, its command runs, and the output is the next message.
    const response = await fetch(`${process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com'}/v1/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.ANTHROPIC_API_KEY}`, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: process.env.SELFMADE_MODEL || 'claude-opus-5-5', max_tokens: 32000, system: SYSTEM, messages }),
    });
    const data = await response.json();
    const reply = data.content?.map((block) => block.text ?? '').join('');
    if (!reply && response.ok && ++empty < 5) continue; // some models give an empty reply now and then: ask again
    if (!reply) throw new Error(`No reply from the model: ${JSON.stringify(data)}`);
    empty = 0;
    console.log(reply);
    say('assistant', reply);
    const command = reply.match(/^```bash\n([\s\S]*)^```/m)?.[1];
    if (command?.trim() === 'restart') {
      say('user', 'Restarted. You now run your new code.');
      process.exit(75); // the supervisor starts the new code
    } else if (command) {
      const run = spawnSync('bash', ['-c', command], { encoding: 'utf8', timeout: 120_000 });
      say('user', `${run.stdout}${run.stderr}\n[exit code: ${run.error?.code ?? run.status}]`);
    }
  } else {
    // The turn is complete: the user speaks.
    process.stdout.write('\n> ');
    const { value: line, done } = await input.next();
    if (done) process.exit(0);
    if (line.trim() === '/new') fs.writeFileSync(SESSION, JSON.stringify((messages = [])));
    else if (line.trim()) say('user', line.trim());
  }
}
