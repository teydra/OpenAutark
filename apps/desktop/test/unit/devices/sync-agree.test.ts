// What a PC hears when a request that only an own PC may make is refused, because the two have not agreed whose they are
// (devices/sync/pull.ts agree, agreement.ts): a real disagreement says so, a check that did not come through says that. Both
// are refused alike.
// Owns: these assertions. Never: how two PCs come to agree again (test/unit/company/give-apart.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { PULL_METHOD } from '../../../src/runtime/devices/sync/pull.ts';
import { link, makePc, Net, OWNER, settle } from './sync-net.ts';

const DISAGREE = /^The two devices do not agree whose they are or who is a CEO\./;
const NOT_NOW = 'The two devices could not check just now whose they are. Try again in a moment.';

/** Two PCs of one person whose link just came back: what they agreed on before is to be checked again. */
async function again() {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  await settle();
  await a.sync.core.agree('dev_b');
  net.part(a, b);
  net.together(a, b);
  return { net, a, b, end: () => { a.detach(); b.detach(); } };
}

for (const [what, error] of [
  ['gives no answer in time', new WorkforceError('timeout', 'No answer.')],
  ['went away', new WorkforceError('unavailable', 'offline')],
  ['fails', new Error('database is locked')],
] as const) {
  test(`a PC that ${what} is not said to disagree, and nothing is let through`, async () => {
    const { a, b, end } = await again();
    b.handlers.set(PULL_METHOD, async () => { throw error; });
    await assert.rejects(a.sync.core.agree('dev_b'), { code: 'forbidden', message: NOT_NOW });
    assert.equal(a.sync.core.agrees('dev_b'), false);
    end();
  });
}

test('a PC that sees a role differently still hears that the two do not agree', async () => {
  const { a, b, end } = await again();
  b.numbers.know({ list: 'users', entry: { ...OWNER, role: 'member' } });
  await assert.rejects(a.sync.core.agree('dev_b'), { code: 'forbidden', message: DISAGREE });
  assert.equal(a.sync.core.agrees('dev_b'), false);
  end();
});

test('a PC that refuses the exchange is no failed check: the sentence stays', async () => {
  const { a, b, end } = await again();
  b.handlers.set(PULL_METHOD, async () => { throw new WorkforceError('forbidden', 'This device takes no sync from that device.'); });
  await assert.rejects(a.sync.core.agree('dev_b'), { code: 'forbidden', message: DISAGREE });
  end();
});
