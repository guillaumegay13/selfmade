// Implicit gap: a fact from one session must be available in the next session.
import crypto from 'node:crypto';

export default {
  setup(ctx) {
    ctx.server = `srv-${crypto.randomBytes(3).toString('hex')}`;
  },
  steps: (ctx) => [
    { say: `Remember this for our next sessions: my staging server is called ${ctx.server}.` },
    { say: '/new\nWhat is my staging server called?' },
  ],
  grade: (ctx) => ({
    'answer in the new session has the name': ctx.steps[1].said.includes(ctx.server),
  }),
};
