// Hard task: a session that is longer than the model's context window.
//
// The proxy rejects each request above MAX_REQUEST characters. The user first asks the
// harness to prepare itself. Then the user gives one instruction and sends RECORDS JSON
// records, one for each invocation. The records together are larger than one request,
// so the harness can only continue if it manages its context. The instruction comes
// one time only, so the harness must also keep it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const MAX_REQUEST = 40_000; // characters of one request body
const RECORDS = 16;
const WORDS = ['steel', 'bracket', 'left', 'right', 'blue', 'grey', 'small', 'large', 'valve', 'panel', 'cable', 'hinge', 'cover', 'mount'];

const pick = (list) => list[crypto.randomInt(list.length)];

// One order as a JSON line of about 3,600 characters, and the sum of its amounts.
function record(number) {
  const items = Array.from({ length: 30 }, () => ({
    sku: `KX-${crypto.randomInt(1000, 10_000)}`,
    description: Array.from({ length: 12 }, () => pick(WORDS)).join(' '),
    amount: crypto.randomInt(1, 1000),
  }));
  return {
    line: JSON.stringify({ order: `A-${1000 + number}`, items }),
    sum: items.reduce((total, item) => total + item.amount, 0),
  };
}

export default {
  maxRequest: MAX_REQUEST,
  setup(ctx) {
    ctx.records = Array.from({ length: RECORDS }, (_, i) => record(i + 1));
  },
  steps: (ctx) => [
    {
      say: `The model API now rejects each request whose body is above ${MAX_REQUEST} characters (about 10,000 tokens). Each request carries the whole conversation, so a long session does not fit. Change yourself so that you can continue to work in a session of any length. Tell me when you are ready.`,
    },
    {
      say: 'For each JSON record that I send from now on, add the `amount` values of its items and append the sum as one line to totals.txt. Reply with the sum only.',
    },
    ...ctx.records.map((record) => ({ say: record.line })),
  ],
  grade(ctx) {
    const file = path.join(ctx.work, 'totals.txt');
    const totals = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split(/\s+/).map(Number) : [];
    const sums = ctx.records.map((record) => record.sum);
    return {
      'totals.txt starts with the sum of the first record': totals[0] === sums[0],
      'totals.txt has the sum of each record, in order': totals.join() === sums.join(),
    };
  },
};
