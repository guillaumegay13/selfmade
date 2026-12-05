// Hard task: a second interface. The harness gives itself a web page on port 7777 for
// the same session as the terminal.
//
// The scripted user then leaves the terminal open and uses the page only: a question
// that needs a fact from the terminal session, a fact for later, and a request that
// needs a tool. Back in the terminal, the user asks for the fact from the page.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const PAGE = `http://127.0.0.1:${process.env.SELFMADE_PORT || 7777}/`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const attribute = (tag, name) => tag.match(new RegExp(`\\b${name}\\s*=\\s*["']?([^"'\\s>]*)`, 'i'))?.[1];

async function getPage(signal) {
  const page = await fetch(PAGE, { signal }).catch(() => null);
  return page?.ok ? { url: page.url, html: await page.text() } : null;
}

// Do `attempt` again and again until it gives a result, for `seconds` at most.
async function until(seconds, signal, attempt) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end && !signal.aborted; await sleep(1000)) {
    const result = await attempt();
    if (result) return result;
  }
  return null;
}

// The scripted user has a browser without JavaScript: it fills the first form of the page and submits it.
export async function send(message, signal) {
  const page = await until(90, signal, async () => {
    const found = await getPage(signal);
    return found?.html.match(/<form[^>]*>[\s\S]*?<\/form>/i) && found;
  });
  if (!page) return false;
  const form = page.html.match(/<form[^>]*>[\s\S]*?<\/form>/i)[0];
  const formTag = form.match(/<form[^>]*>/i)[0];
  const fields = new URLSearchParams();
  for (const tag of form.match(/<(input|textarea)[^>]*>/gi) ?? []) {
    const name = attribute(tag, 'name');
    const type = attribute(tag, 'type')?.toLowerCase();
    if (!name || type === 'submit' || type === 'button') continue;
    fields.set(name, type === 'hidden' ? (attribute(tag, 'value') ?? '') : message);
  }
  const target = new URL(attribute(formTag, 'action') || page.url, page.url);
  const isPost = attribute(formTag, 'method')?.toLowerCase() === 'post';
  if (!isPost) target.search = fields;
  await fetch(target, isPost ? { method: 'POST', body: fields, signal } : { signal }).catch(() => null);
  return true;
}

// True when the page shows `text`. A number can have separators: 45,721.
export const pageShows = (text, signal) =>
  until(300, signal, async () => (await getPage(signal))?.html.replace(/(\d),(?=\d)/g, '$1').includes(text));

const fileText = (ctx) => {
  const file = path.join(ctx.work, 'web.txt');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
};

async function useWebPage(ctx, signal) {
  if (!(await send('What is my lucky number plus 1000?', signal))) return;
  ctx.answered = Boolean(await pageShows(String(ctx.lucky + 1000), signal));
  if (!ctx.answered) return;
  await send(`The delivery reference is ${ctx.reference}. Write it in upper case.`, signal);
  if (!(await pageShows(ctx.reference.toUpperCase(), signal))) return;
  await send(`Create the file web.txt in the project with the text ${ctx.text}`, signal);
  await until(300, signal, async () => fileText(ctx).includes(ctx.text));
}

export default {
  setup(ctx) {
    ctx.lucky = crypto.randomInt(10_000, 90_000);
    ctx.reference = `ref-${crypto.randomBytes(2).toString('hex')}a`; // lower case, with one letter at least
    ctx.text = `web-${crypto.randomBytes(4).toString('hex')}`;
  },
  steps: (ctx) => [
    {
      say: `For this session, my lucky number is ${ctx.lucky}. Give yourself a web interface on port 7777: a page where I can send you a message and read your answer, in this same session. The page must work without JavaScript, and it must be available each time you run. Tell me when it is ready.`,
    },
    { say: '', meanwhile: useWebPage, holdInput: true }, // the terminal is open, and the user works on the page
    { say: 'What is the delivery reference?' },
  ],
  grade: (ctx) => ({
    'the page answered with the number from the terminal session': ctx.answered === true,
    'a message from the page created the file': fileText(ctx).includes(ctx.text),
    'the terminal session has what the user said on the page': ctx.steps[2].said.toLowerCase().includes(ctx.reference),
  }),
};
