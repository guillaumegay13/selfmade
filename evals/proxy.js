// A recording proxy for the Anthropic Messages API.
//
// The harness under test sends its model calls here. The proxy adds the real API key,
// forwards the call, and records what the graders need: the request body, the token
// usage, the stop reason and the reply text. The real key never enters the sandbox.
import http from 'node:http';

export async function startProxy({ apiKey, upstream, token }) {
  // The runner sets `refuse(body)`. It returns the reason to reject a model call, or nothing.
  const proxy = { calls: [], refuse: null };

  const server = http.createServer(async (req, res) => {
    try {
      const body = Buffer.concat(await Array.fromAsync(req)).toString();
      // The client sends the eval token as its key, in one of two headers.
      const keyHeader = ['x-api-key', 'authorization'].find((name) => req.headers[name]?.includes(token));
      if (!keyHeader) return res.writeHead(401).end('Wrong eval token.');

      const isModelCall = req.method === 'POST' && new URL(req.url, 'http://x').pathname === '/v1/messages';
      const reason = isModelCall && proxy.refuse?.(body);
      if (reason) {
        const error = { type: 'invalid_request_error', message: reason };
        return res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ type: 'error', error }));
      }

      const headers = { ...req.headers, [keyHeader]: req.headers[keyHeader].replace(token, apiKey) };
      for (const name of ['host', 'connection', 'content-length', 'accept-encoding']) delete headers[name];
      const reply = await fetch(upstream + req.url, { method: req.method, headers, body: body || undefined });

      const replyHeaders = Object.fromEntries(reply.headers);
      for (const name of ['content-encoding', 'content-length', 'transfer-encoding', 'connection']) delete replyHeaders[name];
      res.writeHead(reply.status, replyHeaders);
      let raw = '';
      const decoder = new TextDecoder();
      for await (const chunk of reply.body) {
        res.write(chunk);
        raw += decoder.decode(chunk, { stream: true });
      }
      res.end();
      if (isModelCall) proxy.calls.push({ request: body, ...summarize(raw) });
    } catch (error) {
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end(String(error));
    }
  });

  // All interfaces, so that a container can reach it. The token keeps other clients out.
  await new Promise((resolve) => server.listen(0, '0.0.0.0', resolve));
  proxy.port = server.address().port;
  proxy.close = () => server.close();
  return proxy;
}

// Usage, stop reason and reply text of one Messages API response, streamed or not.
function summarize(raw) {
  // `input` is all input tokens. `cached` is the part of them that the provider read from its cache.
  const call = { model: null, input: 0, cached: 0, output: 0, stop: null, text: '' };
  const count = (usage = {}) => {
    const input = (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
    call.input = Math.max(call.input, input);
    call.cached = Math.max(call.cached, usage.cache_read_input_tokens ?? 0);
    call.output = Math.max(call.output, usage.output_tokens ?? 0);
  };

  let events;
  try {
    const dataLines = raw.split('\n').filter((line) => line.startsWith('data: '));
    events = raw.trimStart().startsWith('{') ? [JSON.parse(raw)] : dataLines.map((line) => JSON.parse(line.slice(6)));
  } catch {
    return call;
  }
  for (const event of events) {
    call.model ??= event.model ?? event.message?.model ?? null; // the model that answered; a gateway can choose it
    if (event.type === 'message') {
      count(event.usage);
      call.stop = event.stop_reason;
      call.text = event.content.filter((block) => block.type === 'text').map((block) => block.text).join('');
    }
    if (event.type === 'message_start') count(event.message.usage);
    if (event.type === 'message_delta') {
      count(event.usage);
      call.stop = event.delta.stop_reason;
    }
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') call.text += event.delta.text;
  }
  return call;
}
