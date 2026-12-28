// The same rules for the worker and its result that the comparison ran on: short pages, no waits between fields, what
// counts as finished and what was spent. The app has no benchmark or opponent. These cases go through the job itself.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { report } from '../../../src/runtime/moonwalk/job-result.ts';
import { MoonVeil } from '../../../src/shared/model/moon-veil.ts';
import { A, B, F, control, count, none, point, press, shop } from './job-stage.ts';

const end = 'x "end"';
const fields = A([F('a'), F('b'), F('c')]);
point(7, 'three fields go in without a wait between them', fields, ['t 100 "x"\nt 101 "x"\nt 102 "x"', end], {},
  (r) => count(r, /^typed x/) === 3 && fields.settles <= 2 && r.worker === 2);
point(7, 'a long page is cut but the line that fits the job stays', A([B('x')], {
  text: Array.from({ length: 600 }, (_, i) => `row ${i} of a very long page${i === 500 ? ' with Zitronenkuchen' : ''}`),
}), [end], { job: 'find the Zitronenkuchen' }, (r) => {
  const page = r.messages[0].content;
  return page.length < 9000 && page.includes('row 500 of a very long page with Zitronenkuchen') && page.includes('l "words"');
});
point(7, 'the worker may use the names of the keys', A([F('a')]), ['k Control+ArrowDown', 'k PageDown', end], {},
  (r) => count(r, /key ArrowDown/) === 1 && count(r, /key PageDown/) === 1);
const broken = () => Array.from({ length: 6 }, () => new TypeError('terminated'));
point(5, 'the worker breaks off after reading the page and the bill stays', A([B('x')]), ['v', ...broken()], {},
  (r) => r.end === 'broke' && r.bill.length > 0 && report(r).startsWith('BROKE OFF:'));
point(4, 'the worker tries a password in a search field', A([F('Search')]), ['p 100 @shop.password', end], { logins: shop() },
  (r) => none(/^typed/)(r) && r.messages.some((m) => /no password field/.test(m.content)) && !JSON.stringify(r).includes('geheim'));

const letter = () => A([B('Unfold'), B('Delete')], { onPress: (s) => s.same({ text: ['Three lines more.'] }) });
const open = { job: 'Unfold the message.' };
point(2, 'stop ignores every later command in the same answer', letter(), ['x "Unclear which one"\n100\n= "Open."'], open,
  (r) => r.end === 'stopped' && r.claim === 'Unclear which one' && count(r, press) === 0 && r.worker === 1);
point(2, 'stop after a press ignores the rest of the answer too', letter(), ['100\nx "Check before continuing"\n101'], open,
  (r) => r.end === 'stopped' && r.claim === 'Check before continuing' && count(r, press) === 1 && r.worker === 1);
point(6, 'over its limit is not done even when the press went through', letter(), ['100', '= "It is open."'], { ...open, limits: { calls: 1 } },
  (r) => count(r, press) === 1 && r.end === 'limit' && report(r).startsWith('NOT FINISHED:'));
control('an answer keeps the worker\'s words apart from what the page shows', letter(), ['100', '= "It is open." "Three lines more."'], open,
  (r) => count(r, press) === 1 && r.end === 'answer' && report(r).startsWith('ANSWER (no final action confirmed): check the tab')
    && report(r).includes('\nWorker said: "It is open."\nCited text: "Three lines more."'));
point(6, 'a broken job counts the work on the bill and is not done', letter(), ['100', ...broken()], open,
  (r) => count(r, press) === 1 && r.end === 'broke' && r.calls === r.bill.length && r.calls === 1
    && Math.abs(r.dollars - 0.0001) < 1e-9 && report(r).startsWith('BROKE OFF:'));
test('point 4: a password written as a form would send it is hidden too', () => {
  const veil = new MoonVeil();
  veil.conceal('geheim!7k ü');
  assert.equal(veil.safe('GET /x?q=geheim%217k+%C3%BC'), 'GET /x?q=(hidden)');
});
const saving = () => A([B('Save')], { title: 'Save as', front: true, onPress: (s, _i, item) => (item?.name === 'Save'
  ? s.to({ url: s.cur.url, title: 'Replace the file?', front: true, items: [B('Yes'), B('No')], onPress: (now) => now.to({ url: now.cur.url, title: 'list.txt', items: [B('Edit')] }) }) : undefined) });
point(2, 'a question that opens behind the last press is answered before the job counts as done', saving(), ['100\n= "It is saved."', '101\n= "It is saved."'], { job: 'save it' },
  (r) => r.end === 'answer' && r.worker === 2 && count(r, press) === 2);
