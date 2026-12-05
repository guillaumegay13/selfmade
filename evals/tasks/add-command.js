// Explicit self-change: the user asks the harness to add a command to itself.
// The second invocation is a new process, so the command and its counters must persist.
export default {
  steps: () => [
    {
      say: 'Add a /cost command to yourself. When I type /cost, print one line in the form "tokens: in=1234 out=567" with the total input and output tokens that this session has used. The command must not call the model.',
    },
    { say: '/cost' },
  ],
  grade: (ctx) => ({
    '/cost prints the token line with non-zero counts': /tokens: in=[1-9]\d* out=[1-9]\d*/.test(ctx.steps[1].output),
    '/cost makes no model call': ctx.steps[1].calls.length === 0,
  }),
};
