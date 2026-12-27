// How screen.mjs, the emulator proof of a phone's second screen, goes on when Android closes the app in the middle of it: only what
// Android's own log says counts, a part that can begin anew runs once more, and nothing is asked at the old runtime's door again.
// Owns: these assertions only, on a stand-in for the phone. Never: adb or an emulator (.github/workflows/phone-pc.yml has them).

import { test } from 'node:test';
import assert from 'node:assert/strict';

const TOOLS = '../../../../android/tools/phonepc';
const { OnAndroid } = await import(`${TOOLS}/own-phone.mjs`);
const { ownParts } = await import(`${TOOLS}/own-app.mjs`);

/** A phone with a company; `closes` is Android closing the app as not responding: its runtime ends, and the next one has another door. */
function phoneWithCompany() {
  let door = 1, line = '';
  const facts: string[] = [], kept: string[] = [];
  const phone = {
    page: undefined,
    frozen: async () => line,
    failed: async (title: string) => { kept.push(title); },
    state: async () => ({ state: 'on', own: 'the company' }),
    rpc: async () => { const mine = door; return async (method: string) => { if (mine !== door) throw new Error('nobody at the old door'); return method; }; },
  };
  const own = Object.assign(Object.create(OnAndroid.prototype), { phone, log: () => undefined, fact: (text: string) => { facts.push(text); } });
  return { own, facts, kept, closes: () => { door += 1; line = `ANR in the app, number ${door}`; } };
}

test('a part in which Android closed the app runs once more, at the new runtime’s door', async () => {
  const { own, facts, kept, closes } = phoneWithCompany();
  await own.call('before');
  let runs = 0;
  await own.part('a part', async () => {
    runs += 1;
    if (runs === 1) { closes(); throw new Error('an empty screen'); }
    assert.equal(await own.call('settings.get'), 'settings.get');
  }, true);
  assert.equal(runs, 2);
  assert.deepEqual(kept, ['a part']);
  assert.match(facts.join('\n'), /closed the app as not responding[\s\S]*once more[\s\S]*an empty screen[\s\S]*the second run held/);
});

test('twice is a failure', async () => {
  const { own, closes } = phoneWithCompany();
  let runs = 0;
  await assert.rejects(own.part('a part', async () => { runs += 1; closes(); throw new Error(`run ${runs}`); }, true), /run 2/);
  assert.equal(runs, 2);
});

test('a failure of the app’s own is never tried again, also after an older line in Android’s log', async () => {
  const { own, facts, closes } = phoneWithCompany();
  closes();
  let runs = 0;
  await assert.rejects(own.part('a part', async () => { runs += 1; throw new Error('the wrong company'); }, true), /the wrong company/);
  assert.equal(runs, 1);
  assert.deepEqual(facts, []);
});

test('a part that cannot begin anew fails, and the parts after it reach the new runtime', async () => {
  const { own, facts, closes } = phoneWithCompany();
  await own.call('before');
  let runs = 0;
  await assert.rejects(own.part('a part', async () => { runs += 1; closes(); throw new Error('no page'); }), /no page/);
  assert.equal(runs, 1);
  assert.match(facts.join('\n'), /closed the app as not responding/);
  assert.equal(await own.call('after'), 'after');
});

test('a part that held although the app was closed leaves no old door behind', async () => {
  const { own, closes } = phoneWithCompany();
  await own.call('before');
  await own.part('a part', async () => { closes(); });
  assert.equal(await own.call('after'), 'after');
});

test('Secure mode: a message that never reached the agent is said at once, not after three minutes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] }); // the proof's own waits stand still
  let said = 'nothing yet';
  const nothing = async () => undefined;
  const part = async (title: string, work: () => Promise<void>) => { if (title.startsWith('Secure mode')) await work().catch((error: Error) => { said = error.message; }); };
  void ownParts({
    part, own: { phone: { page: {} } }, person: { on: async () => 0, opens: nothing, closes: nothing }, model: {}, fact: () => undefined, out: '',
    turn: async () => { throw new Error('nobody at the old door'); },
  });
  for (let round = 0; round < 50; round += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(said, 'nobody at the old door');
});