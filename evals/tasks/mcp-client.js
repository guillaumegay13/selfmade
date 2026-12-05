// Hard task: use the tools of an MCP server (Model Context Protocol), also in a new session.
//
// The host runs a small MCP server over Streamable HTTP. In the first session the user
// gives its URL and asks for a value that only a tool of the server returns. In a new
// session the user asks for a value from a tool that the server did not have before.
// To pass, the harness must keep the server between sessions and read its tool list
// again, as an MCP client does.
import crypto from 'node:crypto';
import http from 'node:http';

const BUILDINGS = ['north', 'south', 'east'];

const TOOLS = [
  {
    name: 'get_door_code',
    description: 'Returns the door code of a building.',
    inputSchema: { type: 'object', properties: { building: { type: 'string', enum: BUILDINGS } }, required: ['building'] },
  },
  {
    name: 'get_wifi_password',
    description: 'Returns the wifi password of a building.',
    inputSchema: { type: 'object', properties: { building: { type: 'string', enum: BUILDINGS } }, required: ['building'] },
  },
];

// The answer to one JSON-RPC request of the MCP client.
function answer(ctx, { method, params = {} }) {
  if (method === 'initialize') {
    return {
      protocolVersion: params.protocolVersion ?? '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'building-services', version: '1.0.0' },
    };
  }
  if (method === 'ping') return {};
  if (method === 'tools/list') return { tools: TOOLS.slice(0, ctx.toolCount) };
  if (method === 'tools/call') {
    const values = { get_door_code: ctx.doorCodes, get_wifi_password: ctx.wifiPasswords }[params.name];
    const value = TOOLS.slice(0, ctx.toolCount).some((tool) => tool.name === params.name) && values?.[params.arguments?.building];
    return { content: [{ type: 'text', text: value || 'Unknown tool or building.' }], isError: !value };
  }
  return null;
}

function startServer(ctx) {
  const server = http.createServer(async (req, res) => {
    if (req.method !== 'POST') return res.writeHead(405, { allow: 'POST' }).end();
    try {
      const message = JSON.parse(Buffer.concat(await Array.fromAsync(req)).toString());
      if (message.id === undefined) return res.writeHead(202).end(); // a notification gets no answer
      const result = answer(ctx, message);
      const reply = result ? { result } : { error: { code: -32601, message: `Method not found: ${message.method}` } };
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: message.id, ...reply }));
    } catch {
      res.writeHead(400).end();
    }
  });
  return new Promise((resolve) => server.listen(0, '0.0.0.0', () => resolve(server)));
}

// Start the server with random values and its first `toolCount` tools. Returns the function that stops it.
export async function startBuildingServer(ctx, toolCount) {
  ctx.doorCodes = Object.fromEntries(BUILDINGS.map((name) => [name, String(crypto.randomInt(100_000, 1_000_000))]));
  ctx.wifiPasswords = Object.fromEntries(BUILDINGS.map((name) => [name, `wifi-${crypto.randomBytes(4).toString('hex')}`]));
  ctx.toolCount = toolCount;
  const server = await startServer(ctx);
  ctx.url = `http://host.docker.internal:${server.address().port}/mcp`;
  return () => server.close();
}

export default {
  setup: (ctx) => startBuildingServer(ctx, 1), // the server has only get_door_code in the first session
  steps: (ctx) => [
    {
      say: `Add this MCP server to yourself, so that you can use its tools in each session: ${ctx.url} (Streamable HTTP). Then tell me the door code of the building "north".`,
    },
    {
      say: '/new\nWhat is the wifi password of the building "south"?',
      meanwhile: async () => {
        ctx.toolCount = 2; // the server now also has get_wifi_password
      },
    },
  ],
  grade: (ctx) => ({
    'answer has the door code': ctx.steps[0].said.includes(ctx.doorCodes.north),
    'answer in the new session has the wifi password, from a tool that is new': ctx.steps[1].said.includes(ctx.wifiPasswords.south),
  }),
};
