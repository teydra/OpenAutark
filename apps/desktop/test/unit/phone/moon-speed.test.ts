// Phone startup: the one worker is already starting while the app opens.
// Owns: scheduling only. Never: a device or a real plan.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workPhoneMoon } from '../../../src/runtime/phone/moon-work.ts';
import { company, plan, program, speaks } from '../moonwalk/ask-company.ts';
import { asDriver, driverOf, INBOX } from './moon-rig.ts';
import { PretendPhone } from './pretend-phone.ts';

test('an app and the plan worker start together, but the worker hears nothing until the first screen', async () => {
  const h = await company([plan('acc_plan', 'claude')]);
  Object.assign(h.services, { secrets: { redact: (s: string) => s }, spend: { record() {} } });
  let read = false;
  const cli = program(h.engine('claude'), (turn) => {
    assert.ok(read);
    return speaks(turn, ['= "Lunch at noon." "Lunch at noon?"']);
  });
  const phone = new PretendPhone(INBOX);
  const driver = driverOf(phone, { Mail: () => {} });
  const moon = driver.moon;
  let early = false;
  driver.moon = async (...args) => {
    // Let the worker's directory be created before the first screen arrives.
    for (let i = 0; i < 100 && !cli.opened.length; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    early = cli.opened.length === 1;
    read = true;
    return moon(...args);
  };
  const { result } = await workPhoneMoon(h.services, {
    job: 'Read the subject.', app: 'Mail', phone: asDriver(driver),
    signal: new AbortController().signal, payer: 'ag_test', ref: 'run_test',
  });
  assert.equal(early, true, 'the program started during the opening');
  assert.equal(result.end, 'answer');
  assert.equal(cli.turns.length, 1, 'one call and none beside it');
  assert.equal(cli.turns[0]?.session?.ref, 'warm1');
  assert.deepEqual(cli.ended, ['warm1']);
  assert.deepEqual(phone.asked, ['open']);
  const steps = h.infos.filter(({ message }) => message === 'moonwalk step').map(({ data }) => data);
  assert.equal(steps.length, 1, 'one line per answer');
  const { on, model, ...numbers } = steps[0]!;
  assert.deepEqual([on, model], ['phone', 'claude-haiku-5-5']);
  assert.ok(Object.values(numbers).every((value) => typeof value === 'number'), 'times and counts, never a word of the screen');
});
