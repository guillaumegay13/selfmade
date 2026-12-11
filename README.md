# selfmade

A 74-line coding agent. You say what you need, and it builds it into itself.

The agent is one file, `agent.js`: one loop and one prompt. It has one tool, bash. When the model's reply has a `bash` block, the agent runs it and gives the output back to the model. It has no plugin system and no dependency. When you ask for something that it cannot do, it edits its own code, restarts, and continues the conversation in the new code. A fixed supervisor commits each version.

Each copy starts the same and becomes different, because each person asks for different things.

## Start

You need Docker, and an API key for the Anthropic API or for a gateway that accepts the Anthropic Messages format.

```sh
# Fork this repo on GitHub, then clone your fork.
git clone https://github.com/<you>/selfmade && cd selfmade
cp .env.example .env     # put your API key in it
./run
```

The agent runs in a Docker container and works in `./work`. To work in another directory, use `./run <project-dir>`. Type `/new` to start a new session. Ctrl+C stops the agent. The session stays on disk and continues at the next start.

## Things to ask first

- `Give yourself a web chat on port 7777, for this same session.`
- `Add a /cost command that prints the tokens that this session used.`
- `Remember what I tell you between sessions.`
- `Add this MCP server to yourself: <url>`

Then look at what it did to itself:

```sh
git log --oneline
```

## What one copy became

These are commit messages that the agent wrote for itself in the first test copy, in order. Each one followed a user request. That copy started from an earlier seed, which had 212 lines and five tools.

```
Compact and bound conversation context to stay under the 40,000-character API request limit
Add Streamable HTTP MCP client support and configure building-services MCP server
Add built-in no-JS web interface on port 7777
Add /cost command to print session input and output token totals
Support reading image files as base64 image content blocks in tool results
Add cross-session persistent memory via state/memory.md loaded into system prompt
```

The copy went from 212 to 719 lines of its own code. The model was `gemini-4-neon`, and the six tasks cost about 3.30 USD in model calls.

It also made a typical mistake. It wrote the 40,000-character limit of the first task into its code. On a later and larger request, that limit put it in a loop, until the user told it to remove the limit.

## How a self-change works

1. The agent edits its code, commits the change with a message, and replies with a `bash` block that has only the word `restart`.
2. `agent.js` saves the session and exits with code 75. `supervisor.js` commits what is not yet committed and starts the new code.
3. The new code loads the session and continues the turn.

There is no rollback. If the new code does not start, the agent stops. To go back, use `git log` to find the last commit that worked, and `git revert`.

Your clone is the agent: each self-change is a commit in it. The supervisor also commits any uncommitted change before it starts the agent.

## Files

| File | Lines | Role | The agent can change it |
|---|---|---|---|
| `agent.js` | 74 | The loop, the prompt, the terminal | Yes |
| `supervisor.js` | 11 | Commit and restart | No, read-only in the sandbox |
| `run` | 29 | Starts the sandbox | No, read-only in the sandbox |
| `Dockerfile` | 11 | The sandbox image | No, read-only in the sandbox |
| `state/` | | The session and the agent's data, not in git | Yes |
| `evals/` | | End-to-end tasks, see `evals/README.md` | Yes in a normal run; absent from eval copies |

## Settings

Put the settings in `.env` or in the environment. A variable in the environment wins.

| Variable | Meaning |
|---|---|
| `ANTHROPIC_API_KEY` | The API key. Required. |
| `ANTHROPIC_BASE_URL` | The address of a gateway. Default: the Anthropic API. |
| `SELFMADE_MODEL` | The model. Default: `claude-opus-5-5`. |
| `SELFMADE_PORT` | The port on your machine for the pages that the agent serves. Default: 7777. |

Example for [Manifest](https://github.com/mnfst/llm-gateway), a gateway that routes to different models (the author of selfmade maintains it):

```sh
ANTHROPIC_BASE_URL=https://app.manifest.build
ANTHROPIC_API_KEY=mnfst_...
SELFMADE_MODEL=auto
```

## Models

The result depends on the model. `gemini-4-neon` passed the five basic eval tasks on the seed. That is one run for each task, not a pass rate. This model sometimes returns an empty reply; the seed then asks again. The hard tasks were passed by the earlier 212-line seed, on one growing copy; they are not yet run on this seed. A weaker model can fail to extend itself. To test a model, see `evals/README.md`.

## Safety

- **The sandbox is a Docker container.** The agent is root in it. It sees two directories of your machine: this repo and the project directory. It has network access.
- **The agent can read your API key.** The key is in the environment of the container. Use a key that has a spend limit.
- **The agent can change and delete each file in the project directory.**
- **A self-change can put the agent in a loop that spends tokens.** Watch the first runs.
- **The pages that the agent builds have no login.** The port is published on your machine only. Do not put it on a public address, because a visitor would get a shell in the container.
- **Read the diff before you push your copy.** The agent can write private data into its code or its commit messages, for example an internal address.

## Share your copy

Each self-change is a commit with a message that the agent wrote, so your fork is the history of what your agent became. Push it to show it.

## Limits

- There is no rollback. A self-change that does not start stops the agent, until you restore an earlier commit.
- A model call that fails stops the agent. Start it again: it continues the turn. An empty reply is not a failure: the agent asks again, 5 times at most.
- The model's reply is not streamed. You see it when it is complete.
- If the model writes more than one `bash` block in a reply, the agent runs the text from the first block to the last as one command. The command usually fails, and the model corrects itself in the next reply.
- The agent can write to `.git`.
- If several lines are piped to stdin and the agent restarts, the lines after the current one are lost.

## Related work

The idea is not new.

- [Pi](https://lucumr.pocoo.org/2026/1/31/pi/) is the model for a minimal agent with four tools. It grows through an extension system, without changes to its internals.
- [yoyo-evolve](https://github.com/yologdev/yoyo-evolve) is an agent that evolves its own source on a schedule and decides for itself what to change.
- [Exo](https://arxiv.org/abs/2611.00463) lets an agent edit its own executor at runtime, behind a guardian.
- The [Darwin Gödel Machine](https://arxiv.org/abs/2505.22954) and [SICA](https://arxiv.org/abs/2504.15228) improve an agent in an offline loop that optimizes a benchmark score.

selfmade is the form that a person directs: you ask for each change in a live session, and the copy is yours.

## License

MIT
