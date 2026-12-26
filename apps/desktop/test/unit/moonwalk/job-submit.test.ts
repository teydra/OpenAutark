// Enter in a field belongs to the form after typing, even when the focus did not move.
import { A, B, F, control, count, point } from './job-stage.ts';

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
