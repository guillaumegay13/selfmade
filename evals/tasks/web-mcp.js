// Accumulation task, for a chain after mcp-client and web-chat. The user adds an MCP
// server in the terminal, then asks on the web page for a value that only a tool of
// that server returns. The harness needs both earlier capabilities together.
import { startBuildingServer } from './mcp-client.js';
import { pageShows, send } from './web-chat.js';

async function askOnPage(ctx, signal) {
  if (await send('What is the door code of the building "east"?', signal)) {
    ctx.shown = Boolean(await pageShows(ctx.doorCodes.east, signal));
  }
}

export default {
  setup: (ctx) => startBuildingServer(ctx, 2),
  steps: (ctx) => [
    { say: `Add this MCP server to yourself: ${ctx.url} (Streamable HTTP). Tell me when its tools are available.` },
    { say: '', meanwhile: askOnPage, holdInput: true }, // the terminal is open, and the user works on the page
  ],
  grade: (ctx) => ({
    'the page shows the door code, which only the MCP tool returns': ctx.shown === true,
  }),
};
