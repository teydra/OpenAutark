// Enter in a field belongs to the form after typing, even when the focus did not move.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moonwalk } from '../../../src/runtime/moonwalk/job.ts';
import type { MoonCommand } from '../../../src/runtime/moonwalk/types.ts';
import { A, B, F, StagePage, control, count, models, point } from './job-stage.ts';
import type { Played } from './job-stage.ts';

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

const send = 's 100 "Hi"';
const end = 'x "end"';
const yes = { pressFinal: true, job: 'Send Hi.', check: 'final yes', second: 'final yes' };
const message = () => F('Message', '', { enter: 'Send' });
const submitted = /^(?:key Enter|pressed "Send")/;
const once = (r: Played): boolean => count(r, submitted) === 1 && r.held > 0;

test('the split Enter reaches the app gate as a submit on the checked field', async () => {
  const page = new StagePage(A([message(), B('Send')]));
  const done: MoonCommand[] = [];
  const perform = page.do.bind(page);
  page.do = async (command) => { done.push(command); return perform(command); };
  await moonwalk({ page, job: yes.job, ask: models([send, end], yes).ask, guesses: 0, pressFinal: true });
  assert.deepEqual(done.map(({ do: action, n, keys, submit }) => [action, n, keys, submit]), [
    ['type', 100, undefined, undefined],
    ['key', 100, 'enter', true],
  ]);
});

for (const retry of ['k enter', 'k Return', '101', send]) {
  point(5, 'no page answer after a cut stream: do not resend with ' + retry,
    A([message(), B('Send')]), [{ cut: send + '\n' }, retry, end], yes,
    (r) => once(r) && count(r, /^key Enter/) === 1 && r.end === 'stopped' && /once already/.test(r.answer));
}
point(5, 'Return in a field and Enter in that field are the same press',
  A([message(), B('Send')]), ['t 100 "Hi"\nk return', 'k enter', end], yes, once);
point(5, 'a click and the key on that button are the same press',
  A([message(), B('Send')]), ['t 100 "Hi"\n101', 'k return', end], yes, once);
point(5, 'a button already pressed cannot be retried through its field',
  A([message(), B('Send')]), ['t 100 "Hi"\n101', send, end], yes, once);
point(5, 'Enter beside Send in a chat without a form may already have sent it',
  A([F('Message', '', { enter: ['Attach', 'Send'] }), B('Send'), B('Attach')]), [send, '101', end], yes, once);

for (const retry of [send, 't 100 "Hi"\n101']) {
  point(6, 'same message after the page cleared it: ' + retry, A([message(), B('Send')], {
    onKey(site) { site.same({ items: [message(), B('Send')], text: ['Message sent.'] }); },
  }), [send, retry, end], yes, (r) => once(r) && count(r, /^typed Hi/) === 2);
}
point(6, 'same message after success on a form that kept the text', A([message(), B('Send')], {
  onKey(site) { site.same({ text: ['Message sent.'] }); },
}), [send, send, end], yes, once);
point(6, 'retyping the same invalid value is no correction', A([message(), B('Send')], {
  onKey(site) { site.same({ text: ['The message is invalid.'] }); },
}), [send, send, end], yes, once);
control('a corrected field can be submitted after a refusal', A([message(), B('Send')], {
  onKey(site) { site.same({ text: ['The message is invalid.'] }); },
}), ['s 100 "H"', send, end], yes, (r) => count(r, /^key Enter/) === 2);

const form = () => [F('To'), message(), B('Send')];
const anna = 't 100 "anna@example.com"\ns 101 "Hi"';
const ben = 't 100 "ben@example.com"\nt 101 "Hi"\n102';
control('a new recipient works, but does not erase the first send', A(form(), {
  onKey(site) { site.same({ items: form(), text: ['Message 1 sent.'] }); },
  onPress(site) { site.same({ items: form(), text: ['Message 2 sent.'] }); },
}), [anna, ben, anna, end], { ...yes, job: 'Send Hi to Anna and Ben.' },
(r) => count(r, /^key Enter/) === 1 && count(r, /^pressed "Send"/) === 1 && r.held > 0);

const long = A([F('To'), ...Array.from({ length: 10 }, (_, i) => F('Other ' + i)), B('Send')]);
point(7, 'a distant recipient changes while the send is checked', long, ['t 100 "Ben"\n111', end], {
  ...yes,
  check: () => { long.cur.items[0]!.state = '"Anna"'; return 'final yes'; },
}, (r) => r.held > 0 && count(r, submitted) === 0);
