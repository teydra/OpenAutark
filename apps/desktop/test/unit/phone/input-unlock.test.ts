// What phone.act (type) says after a lock-screen recording went in: "unlocked" only for a phone that stayed open.
// Owns: these assertions only. Never: a real phone or adb.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { recording, setup, text, recorded, stored } from './input-fixture.ts';

// 1.9.12, 31.12.2026: the answer said "unlocked" while phone.status showed the phone locked and covered.
test('replay: a phone that locks again right after it opened, or cannot be read then, is not told as unlocked, and a batch stops', async () => {
  for (const [name, then, said] of [
    ['locked again at the next look', (f: ReturnType<typeof setup>) => { f.screen.locked = true; }, /opened for a moment and is locked again/],
    ['not readable', (f: ReturnType<typeof setup>) => { f.phone.state = async () => { throw new WorkforceError('unavailable', 'The phone did not answer.'); }; }, /whether it stayed open could not be read/],
  ] as const) {
    let entered = false, looks = 0;
    const f: ReturnType<typeof setup> = setup({
      covers: true, record: () => ({ ...recording(), app: 'keyguard', locked: true }),
      works: () => { entered = true; return true; }, onTree: () => { if (entered && ++looks === 1) then(f); },
    });
    const { secret, id } = await recorded(f);
    f.screen.locked = true;
    f.screen.app = '';
    const out = await f.run('phone.act', { steps: [1, 2].map(() => ({ action: 'type', value: secret })) });
    assert.equal(out.isError, true, name);
    assert.match(text(out), said, name);
    assert.doesNotMatch(text(out), /is unlocked now|The phone is open under a black cover/, name);
    assert.equal(f.gestures.length, 1, `${name}: entered once`);
    assert.doesNotMatch((await stored(f, id)).log?.at(-1)?.result ?? '', /the phone unlocked$/, name);
  }
});

test('replay: an unlock is told once the phone stayed open, with the black cover as a second fact', async () => {
  const f = setup({ covers: true, record: () => ({ ...recording(), app: 'keyguard', locked: true }) });
  const { secret } = await recorded(f);
  f.screen.locked = true;
  f.screen.app = '';
  const out = await f.run('phone.act', { action: 'type', value: secret });
  assert.equal(out.isError ?? false, false, text(out));
  assert.match(text(out), /The phone is unlocked now\..*The phone is open under a black cover/s);
});
