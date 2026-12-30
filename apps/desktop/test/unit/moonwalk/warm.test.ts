// The model of the person's next Moonwalk job is ready before the job (moonwalk/warm.ts).
// Owns: one line waits, the job that starts takes it, a runtime nobody signed in on says so. Never: a real account.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PlanLine } from '../../../src/runtime/moonwalk/ask-plan.ts';
import { takeWarm, warmMoon } from '../../../src/runtime/moonwalk/warm.ts';
import { company, plan } from './ask-company.ts';

const RULES = 'The rules of a phone.';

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
  assert.equal(warmMoon(h.services, RULES, open), true);
  assert.equal(warmMoon(h.services, RULES, open), true);
  assert.deepEqual(log.filter((line) => line === 'open'), ['open']);
  assert.ok(log.includes('warm acc_claude'));
  const taken = takeWarm(h.services, RULES);
  assert.ok(taken);
  assert.equal(takeWarm(h.services, RULES), undefined, 'a second job opens its own');
  assert.equal(log.includes('close'), false, 'the job closes it, not this place');
  taken.close();
  const lines = h.infos.filter(({ message }) => message === 'moonwalk warm');
  assert.equal(lines.length, 1, 'one line for the job, none for opening the moon');
  assert.deepEqual(Object.keys(lines[0]!.data ?? {}), ['ahead']);
  assert.ok(Object.values(lines[0]!.data ?? {}).every((value) => typeof value === 'number'));
});

test('a runtime without an account answers no, so the job goes to the PC', async () => {
  const h = await company([]);
  const { log, open } = opener();
  assert.equal(warmMoon(h.services, RULES, open), false);
  assert.deepEqual(log, []);
  assert.equal(takeWarm(h.services, RULES), undefined);
});

test('what got ready for a phone never reaches a job on the PC', async () => {
  const h = await company([plan('acc_claude', 'claude')]);
  const { log, open } = opener();
  warmMoon(h.services, RULES, open);
  assert.equal(takeWarm(h.services, 'The rules of a PC.'), undefined);
  warmMoon(h.services, 'The rules of a PC.', open);
  assert.equal(log.filter((line) => line === 'open').length, 2, 'each has its own');
  const pc = takeWarm(h.services, 'The rules of a PC.');
  assert.ok(pc);
  assert.notEqual(takeWarm(h.services, RULES), pc);
});
