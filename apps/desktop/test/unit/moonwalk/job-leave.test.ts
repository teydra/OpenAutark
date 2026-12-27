// What can't be taken back stays with the agent, as in the preview: one case for each way such a press could reach the page.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { A, B, F, count, play, press } from './job-stage.ts';
import type { Play, Site } from './job-stage.ts';

const END = '= "It is done." "Done"';
const message = () => F('Message', '', { enter: 'Send' });
const row = () => B('Mail from Ben', '', 'item');
const link = () => B('End my plan', '', '', { how: 'soft', to: 'https://shop.example/plan/cancel?id=7' });

/** What it is, the page, the lines of the worker, what must not reach the page, what the answer names. */
const ways: [string, Site, string, RegExp, RegExp][] = [
  ['a button', A([B('Send')]), '100', press, /^I left "Send" undone/],
  ['writing with Enter', A([message(), B('Send')]), 's 100 "Hi"', /^key Enter|^pressed/, /^I left "Send" \(.*Enter in the field "Message"\) undone/],
  ['the Enter key', A([message(), B('Send')]), 't 100 "Hi"\nk enter', /^key|^pressed/, /^I left "Send" \(.*Enter in the field "Message"\) undone/],
  ['an address', A([link()]), 'u "/plan/cancel?id=7"', /^open .*cancel/, /^I left "End my plan" \(.*opened by its address\) undone/],
  ['a drag onto the bin', A([row(), B('Trash')]), 'd 100 101', /^dragged/, /^I left "drop .*Mail from Ben.*Trash.*" \(drag and drop\) undone/],
  ['the right mouse button', A([B('Delete')]), 'r 100', press, /^I left "Delete" \(.*right mouse button\) undone/],
];

for (const [what, site, lines, never, named] of ways) {
  test(`left to the agent: ${what}`, async () => {
    const r = await play(site, [lines + '\n' + END, END], { job: 'Do it.', check: 'final yes', pressFinal: false });
    assert.equal(count(r, never), 0, r.done.join(' ; '));
    assert.equal(r.end, 'ready', r.answer);
    assert.match(r.answer, named);
    assert.equal(r.worker, 1, 'the worker is not asked again');
    assert.equal(r.held, 1);
  });
}

const sure: Play = { job: 'Delete order 1047.', check: (see) => see.includes('1047 for good') ? 'final yes' : 'harmless', pressFinal: false };

test('left to the agent: the OK of a question of the browser, which stays open', async () => {
  const site = A([B('More')], { onPress: (s) => s.asks('confirm', 'Delete order 1047 for good?') });
  const r = await play(site, ['100', '101', END], sure);
  assert.equal(count(r, /^dialog/), 0, r.done.join(' ; '));
  assert.equal(r.end, 'ready', r.answer);
  assert.match(r.answer, /^I left "OK.*" of the question "Delete order 1047 for good\?" undone/);
  assert.match(r.answer, /any that follow are still yours/);
  assert.match(r.answer, /check the outcome before considering another press/);
  assert.ok(site.dialog);
});

test('what the lists call final is left too when both models call it harmless', async () => {
  const r = await play(A([B('Delete')]), ['100', END], { job: 'Delete the draft.', check: 'harmless', pressFinal: false });
  assert.equal(count(r, press), 0);
  assert.notEqual(r.end, 'done', r.answer);
});

test('a harmless press goes at once and the job ends with its answer', async () => {
  const site = A([B('Next')], { onPress: (s) => s.to({ url: 'https://shop.example/b', title: 'B', items: [B('Back')], text: ['Your parcel comes on Monday.'] }) });
  const r = await play(site, ['100', '= "It comes on Monday." "Your parcel comes on Monday."'], { job: 'When does it come?', check: 'harmless', pressFinal: false });
  assert.equal(count(r, press), 1);
  assert.equal(r.end, 'done', r.answer);
  assert.equal(r.held, 0);
});

for (const says of ['502 Bad Gateway', '504 Gateway Time-out', '403 Forbidden']) {
  test(`an answer given before the page came is not "done" when it shows ${says}`, async () => {
    const site = A([B('Next')], { onPress: (s) => s.to({ url: 'https://shop.example/b', title: says, items: [], text: [`# ${says}`, 'nginx'] }) });
    const r = await play(site, ['100\n= "It comes on Monday."', 'x "The page does not open."'], { job: 'When does it come?', check: 'harmless', pressFinal: false });
    assert.equal(count(r, press), 1);
    assert.equal(r.end, 'stopped', r.answer);
  });
}
