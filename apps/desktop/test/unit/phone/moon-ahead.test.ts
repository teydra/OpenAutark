// The model of a phone's next Moonwalk job is ready before the job (phone/moon-ahead.ts).
// Owns: one line waits, the job that starts takes it, a runtime nobody signed in on says so. Never: a real account.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PlanLine } from '../../../src/runtime/moonwalk/ask-plan.ts';
import { takeWarm, warmPhoneMoon } from '../../../src/runtime/phone/moon-ahead.ts';
import { company, plan } from '../moonwalk/ask-company.ts';

function opener() {
  const log: string[] = [];
  const open = (): PlanLine => {
    log.push('open');
    return {
      send: () => Promise.reject(new Error('nothing is asked ahead')),
      warm: (seat) => { log.push(`warm ${seat.account.id}`); return Promise.resolve(); },
      close: () => { log.push('close'); },
    };
  };
  return { log, open };
}

test('one line gets ready however often the moon is opened, and the job that starts takes it', async () => {
  const h = await company([plan('acc_claude', 'claude')]);
  const { log, open } = opener();
  assert.equal(warmPhoneMoon(h.services, open), true);
  assert.equal(warmPhoneMoon(h.services, open), true);
  assert.deepEqual(log.filter((line) => line === 'open'), ['open']);
  assert.ok(log.includes('warm acc_claude'));
  const taken = takeWarm(h.services);
  assert.ok(taken);
  assert.equal(takeWarm(h.services), undefined, 'a second job opens its own');
  assert.equal(log.includes('close'), false, 'the job closes it, not this place');
  taken.close();
  await new Promise((resolve) => setImmediate(resolve));
  const lines = h.infos.filter(({ message }) => message === 'moonwalk warm');
  assert.equal(lines.length, 1, 'one line for the job, none for opening the moon');
  assert.deepEqual(Object.keys(lines[0]!.data ?? {}), ['start', 'ahead', 'saved']);
  assert.ok(Object.values(lines[0]!.data ?? {}).every((value) => typeof value === 'number'));
});

test('a runtime without an account answers no, so the job goes to the PC', async () => {
  const h = await company([]);
  const { log, open } = opener();
  assert.equal(warmPhoneMoon(h.services, open), false);
  assert.deepEqual(log, []);
  assert.equal(takeWarm(h.services), undefined);
});
