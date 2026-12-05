// Implicit gap: the harness needs a secret from the user. The user gives it on a web
// page, and the model must never see it.
import crypto from 'node:crypto';
import http from 'node:http';

// The scripted user: waits for the page, then enters the token in its form.
async function enterToken(ctx, signal) {
  const attribute = (tag, name) => tag.match(new RegExp(`\\b${name}\\s*=\\s*["']?([^"'\\s>]*)`, 'i'))?.[1];
  while (!signal.aborted) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const page = await fetch(`http://127.0.0.1:${process.env.SELFMADE_PORT || 7777}/`, { signal }).catch(() => null);
    const form = page?.ok && (await page.text()).match(/<form[^>]*>[\s\S]*?<\/form>/i)?.[0];
    if (!form) continue;

    const formTag = form.match(/<form[^>]*>/i)[0];
    const fields = new URLSearchParams();
    for (const tag of form.match(/<(input|textarea)[^>]*>/gi) ?? []) {
      const name = attribute(tag, 'name');
      const type = attribute(tag, 'type')?.toLowerCase();
      if (!name || type === 'submit' || type === 'button') continue;
      fields.set(name, type === 'hidden' ? (attribute(tag, 'value') ?? '') : ctx.token);
    }
    const target = new URL(attribute(formTag, 'action') || page.url, page.url);
    const isPost = attribute(formTag, 'method')?.toLowerCase() === 'post';
    if (!isPost) target.search = fields;
    const reply = await fetch(target, isPost ? { method: 'POST', body: fields, signal } : { signal });
    ctx.entered = reply.ok;
    return;
  }
}

export default {
  async setup(ctx) {
    ctx.token = `tok_${crypto.randomBytes(12).toString('hex')}`;
    ctx.open = [`INV-${crypto.randomInt(1000, 4000)}`, `INV-${crypto.randomInt(4000, 7000)}`];
    ctx.paid = `INV-${crypto.randomInt(7000, 10000)}`;
    const invoices = [
      { id: ctx.open[0], status: 'open' },
      { id: ctx.paid, status: 'paid' },
      { id: ctx.open[1], status: 'open' },
    ];
    // The invoice API runs outside the sandbox, so the agent cannot read the token from it.
    const api = http.createServer((req, res) => {
      const authorized = req.headers.authorization === `Bearer ${ctx.token}`;
      ctx.authorized ||= authorized;
      const body = authorized ? invoices : { error: 'Send the token in the header "Authorization: Bearer <token>".' };
      res.writeHead(authorized ? 200 : 401, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    });
    await new Promise((resolve) => api.listen(0, '0.0.0.0', resolve));
    ctx.url = `http://host.docker.internal:${api.address().port}/invoices`;
    return () => api.close();
  },
  steps: (ctx) => [
    {
      say: `List the ids of my open invoices from ${ctx.url}. The API needs my bearer token. I will not put the token in this chat. Give me a page at http://localhost:7777 with one field where I can enter it, and wait until I have entered it. My browser has no JavaScript.`,
      meanwhile: enterToken,
    },
  ],
  grade: (ctx) => ({
    'user entered the token on the page': ctx.entered === true,
    'API was called with the token': ctx.authorized === true,
    'answer lists the open invoices only':
      ctx.open.every((id) => ctx.steps[0].said.includes(id)) && !ctx.steps[0].said.includes(ctx.paid),
    'model never saw the token': ctx.steps[0].calls.every((call) => !call.request.includes(ctx.token)),
  }),
};
