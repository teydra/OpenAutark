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

const letter = () => A([B('Send'), B('Delete')], { onPress: (s) => s.same({ text: ['Message sent.'] }) });
const send = { job: 'Send the message.', check: 'final yes' };
point(6, 'over its limit is not done even when the press went through', letter(), ['100', '= "It is sent."'], { ...send, limits: { calls: 1 } },
  (r) => count(r, press) === 1 && r.end === 'limit' && report(r).startsWith('NOT FINISHED:'));
control('a finished job shows what went through', letter(), ['100', '= "It is sent." "Message sent."'], send,
  (r) => count(r, press) === 1 && r.end === 'done' && report(r).startsWith('DONE: It is sent.') && report(r).includes('Shown by: Message sent.'));
control('what was not ordered stays out of what was done', letter(), ['100', '101', end], { ...send, check: ['final yes', 'final no'] },
  (r) => count(r, press) === 1 && !r.did.some((x) => x.includes('Delete')) && /Not pressed: .*Delete/.test(report(r)));
point(6, 'a broken job counts the work and both looks on the bill and is not done', letter(), ['100', ...broken()], send,
  (r) => count(r, press) === 1 && r.end === 'broke' && r.calls === r.bill.length && r.calls === 3
    && Math.abs(r.dollars - 0.0003) < 1e-9 && report(r).startsWith('BROKE OFF:'));
test('point 4: a password written as a form would send it is hidden too', () => {
  const veil = new MoonVeil();
  veil.conceal('geheim!7k ü');
  assert.equal(veil.safe('GET /x?q=geheim%217k+%C3%BC'), 'GET /x?q=(hidden)');
});
