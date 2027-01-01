import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeQuits, needsKeyring, type StartProblemCode } from '../../../src/shared/model/repair.ts';
import { quitOverNotice } from '../../../src/main/shutdown.ts';

test('needsKeyring recognizes only the two keyring repair codes', () => {
  assert.equal(needsKeyring('keyring_unavailable'), true);
  assert.equal(needsKeyring('keyring_locked'), true);
  assert.equal(needsKeyring('crash_loop'), false);
  assert.equal(needsKeyring(undefined), false);
  assert.equal(needsKeyring('keyring_future_code'), false);
});

test('closing the window over the start notice quits, except where Autark goes on by itself', () => {
  const over = (code: StartProblemCode) => closeQuits({ active: true, problem: { code, version: '0.3.0', at: 1 } });
  for (const code of ['keyring_unavailable', 'backup_failed', 'backup_not_opened', 'device_key_unavailable', 'migration_failed'] as const) assert.equal(over(code), true, code);
  assert.equal(over('keyring_locked'), false, 'its password window is open');
  assert.equal(over('crash_loop'), false, 'it starts again in two minutes');
  assert.equal(closeQuits({ active: false }), false, 'a normal start: the app goes on in the tray');
});

test('the closed window asks once: it quits only over the notice, with no window open again and no quit under way', async () => {
  const asked = async (active: boolean, windowOpen = false, closing = false) => {
    let quits = 0;
    await quitOverNotice(async () => active ? { active, problem: { code: 'migration_failed', version: '0.3.0', at: 1 } } : { active }, () => windowOpen, { closing: () => closing, requestStop: () => { quits++; } });
    return quits;
  };
  assert.equal(await asked(true), 1);
  assert.equal(await asked(false), 0, 'a normal start');
  assert.equal(await asked(true, true), 0, 'opened again meanwhile');
  assert.equal(await asked(true, false, true), 0, 'already quitting');
  let quits = 0;
  await quitOverNotice(() => Promise.reject(new Error('no runtime')), () => false, { closing: () => false, requestStop: () => { quits++; } });
  assert.equal(quits, 0, 'nobody to ask: it stays in the tray');
});
