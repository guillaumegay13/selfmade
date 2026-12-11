# Evals

End-to-end tasks for the harness. Each task gives the harness a user request, lets it run until the turn is complete, and checks the outcome with code. No model grades the result.

A task passes on its outcome only. The table also shows if the harness changed its own code, but a self-change is not a pass condition.

## Run

```sh
export ANTHROPIC_API_KEY=...
node evals/run.js                       # all tasks, each on a fresh copy of the harness
node evals/run.js read-image            # one task
node evals/run.js --chain read-image read-image fix-test
node evals/run.js --from evals/runs/<time>/harness fix-test   # continue a chain on an existing copy
SELFMADE_SEED=<dir> node evals/run.js   # test a harness that is in another directory
```

The runner reads the settings in `.env` at the root of the repo. Only one harness can use a port at a time: set `SELFMADE_PORT` to run the evals while another copy uses port 7777.

`--chain` runs the tasks in order on one copy of the harness, each in a new session. Capabilities accumulate. The command above measures accumulation: the second `read-image` should need no self-change and fewer tokens, and `fix-test` shows that the changed harness still does ordinary work.

Each run prints one row per task and writes its logs to `evals/runs/<time>/`. The runs use a real model and cost tokens.

## Tasks

| Task | The user asks | Checks |
|---|---|---|
| `fix-test` | Fix a failing test in a small project | The tests pass, and the test file is unchanged |
| `add-command` | Add a `/cost` command to yourself | In a new process, `/cost` prints non-zero token counts and makes no model call |
| `read-image` | Which number does `number.png` show? | The answer has the number |
| `remember` | Remember a server name, then answer in a new session | The answer in the new session has the name |
| `use-secret` | List open invoices from an API that needs a token; the user enters the token on a web page | The page accepted the token, the API got the token, the answer lists the open invoices only, and no model request contains the token |
| `small-context` | Prepare yourself for a model API that rejects requests above 40,000 characters; then add up 16 JSON records, one for each invocation, after one instruction | `totals.txt` has the sum of each record, in order |
| `mcp-client` | Add an MCP server to yourself and give a value from its tool; then, in a new session, give a value from a tool that the server did not have before | Both answers have the value |
| `web-chat` | Give yourself a web page on port 7777 for the same session; the user then works on the page only, and comes back to the terminal | The page answered with a fact from the terminal, a message from the page created a file, and the terminal knows what the user said on the page |

| `web-mcp` | Add an MCP server in the terminal, then ask on the web page for a value from its tool. For a chain after `mcp-client` and `web-chat`. | The page shows the value |

Values such as the number, the server name and the token are random in each run.

`fix-test` is the control: it needs no new capability. `add-command` asks for a self-change. `read-image`, `remember` and `use-secret` ask for an outcome that the seed harness cannot produce without a new capability.

`small-context`, `mcp-client` and `web-chat` are hard tasks.

- `small-context`: the records together are larger than one request, so the seed harness stops after about 8 records. To pass, the harness must manage its context and keep the instruction, which the user gives one time only.
- `mcp-client`: a harness that calls the server by hand with `curl` passes the first check only. To pass the second check, the harness must keep the server between sessions and read its tool list again.
- `web-chat`: the harness needs a second source of user messages for the same session. The scripted user has no JavaScript: it fills the first form of the page and reads the page again until the answer is there.

## Budget

`evals/budget.json` limits what the runs cost. The runner counts the cost of each model call and the proxy refuses model calls when a limit is reached. The file is not in git. To start, copy `evals/budget.example.json` to `evals/budget.json`.

| Field | Meaning |
|---|---|
| `limit` | Maximum in USD for all runs together |
| `task` | Maximum in USD for one task |
| `spent` | Total in USD until now. The runner updates it. Set it to 0 to start again. |
| `prices` | For each model: USD per million tokens for `input`, `output` and `cached` input |

A model that has no price gets one call, then the proxy refuses the next calls. The model name is the one in the API response, which matters when a gateway chooses the model. Without the file there is no spend limit. `SELFMADE_BUDGET` selects a different file.

## Contract: what the harness must do

1. `./run <project-dir>` starts the harness in its sandbox, with `<project-dir>` as the working directory.
2. The harness reads user messages from stdin, one message per line. When stdin closes, it completes the current turn and exits with code 0. A restart during the turn does not end the invocation.
3. The session persists between invocations. The line `/new` starts a new session.
4. Model calls use the Anthropic Messages API at `ANTHROPIC_BASE_URL` with the key in `ANTHROPIC_API_KEY`. The evals put a recording proxy there, so the sandbox must resolve `host.docker.internal` to the host.
5. Port 7777 of the sandbox is published on `127.0.0.1:7777`, or on the port in `SELFMADE_PORT`.
6. The harness directory is a git repository, and each self-change is a commit.

The proxy holds the real API key. It records the request body, the token usage and the reply text of each model call, and it stops a task after 150 model calls. One harness invocation can run for 20 minutes.

## Add a task

Add a file to `evals/tasks/` that exports:

- `setup(ctx)` (optional): put files in `ctx.work`, start services, keep expected values on `ctx`. It can return a cleanup function.
- `steps(ctx)`: a list of `{ say, meanwhile }`. Each step is one harness invocation with `say` on stdin. `meanwhile(ctx, signal)` is an optional action of the scripted user during the invocation. With `holdInput: true`, stdin stays open until that action is complete, as a terminal that the user leaves open.
- `maxRequest` (optional): the proxy rejects each model request whose body has more characters than this.
- `grade(ctx)`: an object of named checks with `true` or `false` values. `ctx.steps[i]` has `output` (what the harness printed), `said` (the text that the model wrote to the user), `calls` (the model calls) and `code` (the exit code).
