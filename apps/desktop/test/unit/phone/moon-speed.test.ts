// Phone startup: one worker already starting while the app opens, no speculative checks for unrelated controls.
// Owns: scheduling only. The real guard is exercised by moon-work.test.ts. Never: a device or a real plan.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { likely } from '../../../src/runtime/moonwalk/job-text.ts';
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
  assert.equal(cli.turns.length, 1, 'no guesses about unrelated buttons');
  assert.equal(cli.turns[0]?.session?.ref, 'warm1');
  assert.deepEqual(cli.ended, ['warm1']);
  assert.deepEqual(phone.asked, ['open']);
});

test('a setting named only in the summary of its row can be checked while the worker thinks', () => {
  const page = { apps: true, order: [108, 109], names: { 108: 'Display & touch', 109: 'Wallpaper & style' },
    kinds: {}, what: {}, state: {}, raw: '' };
  const lines = ['[108 Display & touch] | Dark theme, font size, touch', '[109 Wallpaper & style] | Colors, themed icons, app grid'];
  assert.deepEqual(likely(page, 'Turn on Dark theme.', 2, new Set(), lines), [108]);
  assert.deepEqual(likely(page, 'Read battery level.', 2, new Set(), lines), []);
  assert.deepEqual(likely(page, 'Turn on Dark theme.', 0, new Set(), lines), []);
});
