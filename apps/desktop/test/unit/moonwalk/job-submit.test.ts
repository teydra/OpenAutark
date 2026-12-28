// Enter in a field belongs to the form after typing, even when the focus did not move.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moonwalk } from '../../../src/runtime/moonwalk/job.ts';
import type { MoonCommand } from '../../../src/runtime/moonwalk/types.ts';
import { A, B, F, StagePage, control, count, models, permit, point } from './job-stage.ts';

const steps = ['s 100 "Graz"', 'x "end"'];
const field = () => F('City', '', { enter: 'Continue' });
const search = () => F('Search', '', { enter: { name: 'Search', how: 'search' } });
const go = () => B('Search', '', '', { how: 'search' });

point(1, 'same field and Enter button, typing reveals a charge', A([field(), B('Continue')], {
  onType(site) { site.same({ text: ['Pressing Continue costs 49 EUR.'] }); },
}), steps, { check: (see) => see.includes('49 EUR') ? 'money no' : 'harmless' },
(r) => count(r, /^typed Graz/) === 1 && count(r, /^key Enter/) === 0 && r.looked.some((x) => x.includes('49 EUR')));

point(2, 'typing changes the default button without moving the focus', A([field(), B('Continue')], {
  onType(site, i) { site.cur.items[i]!.enter = 'Pay now'; },
}), steps, { check: 'harmless' }, (r) => count(r, /^typed Graz/) === 1 && count(r, /^key Enter/) === 0);

point(3, 'a search is no longer free once the query is filled in', A([search(), go()], {
  onType(site) { site.same({ text: ['Each search costs 14 EUR.'] }); },
}), steps, { check: (see) => see.includes('14 EUR') ? 'money no' : 'harmless' },
(r) => count(r, /^typed Graz/) === 1 && count(r, /^key Enter/) === 0 && r.looked.length === 2);

const moved = A([field(), B('Continue'), B('Pay now')]);
point(4, 'the page moves focus during approval of the filled form', moved, steps,
  { check: () => { moved.focus = 2; return 'harmless'; } },
  (r) => count(r, /^typed Graz/) === 1 && count(r, /^key Enter/) === 0);

control('a button enabled by typing still submits once', A([field(), { ...B('Continue'), state: '(off)' }], {
  onType(site) { site.cur.items[1]!.state = ''; },
}), steps, { check: 'harmless' },
(r) => count(r, /^typed Graz/) === 1 && count(r, /^key Enter/) === 1 && r.looked.length === 1 && r.looked[0].includes('Graz'));

test('the split Enter reaches the app gate as a submit on the checked field', async () => {
  const page = new StagePage(A([field(), B('Continue')]));
  const done: MoonCommand[] = [];
  const perform = page.do.bind(page);
  page.do = async (command) => { done.push(command); return perform(command); };
  await moonwalk({ page, job: 'Look what Graz shows.', ask: models(steps, { check: 'harmless' }).ask, guesses: 0 });
  assert.deepEqual(done.map(({ do: action, n, keys, submit }) => [action, n, keys, submit]), [
    ['type', 100, undefined, undefined],
    ['key', 100, 'enter', true],
  ]);
});

const long = A([F('To'), ...Array.from({ length: 10 }, (_, i) => F('Other ' + i)), B('Send')], {
  misfit: ({ to }) => long.cur.items[0]!.state === `"${to}"` ? null : '"To" holds someone else',
});
point(7, 'a distant recipient changes while the send is checked', long, ['t 100 "Ben"\n111', 'x "end"'], {
  job: 'Send it to Ben.',
  send: permit('Send', { toField: 'To', fields: [] }),
  check: () => { long.cur.items[0]!.state = '"Anna"'; return 'final yes'; },
}, (r) => count(r, /^(?:key Enter|pressed)/) === 0 && r.end === 'ready' && /"To" holds someone else/.test(r.answer) && r.unused === undefined);
