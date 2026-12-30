// Steps prepared for a screen nobody has seen (moonwalk/ahead.ts): the screen comes as expected, another one comes, it comes
// late – and what pays, sends or deletes waits for the worker, whatever was prepared.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { heldBack } from '../../../src/runtime/moonwalk/ahead.ts';
import { quickSaid } from '../../../src/runtime/moonwalk/quick.ts';
import { parse } from '../../../src/runtime/moonwalk/words.ts';
import { StagePage, A, B, F } from '../moonwalk/job-stage.ts';
import { button, field, ROOT, work, words, type Aim } from './moon-job.ts';
import type { PretendPhone, Row } from './pretend-phone.ts';

const LIST: Row[] = [ROOT, button('Anna Berger')];
const MAIL: Row[] = [ROOT, words('Does noon work?'), button('Reply'), button('Forward', { bounds: [0, 1500, 1000, 1650] })];
const DRAFT: Row[] = [ROOT, field('Message'), button('Send', { bounds: [700, 0, 1000, 100] })];
const taps = (phone: PretendPhone): string[] => phone.did;

/** Each tap leads one screen on. */
const app = (...screens: Row[][]) => (phone: PretendPhone, act: string): void => { if (act === 'tap' && screens.length) phone.show(screens.shift()!); };

test('the screens come as expected: one answer goes over all of them, the send waits for the worker', async () => {
  const { phone, seen } = await work(LIST, [
    (n: Aim) => `${n('Anna Berger')}\n> "Reply"\n> t "Message" "Noon works."\n> "Send"\n= "It is sent."`, 'x "enough"',
  ], {}, app(MAIL, DRAFT, [ROOT, words('Mail sent')]));
  assert.deepEqual(taps(phone), ['tap Anna Berger', 'tap Reply', 'text Message=set Noon works.']);
  assert.equal(seen.length, 2, 'asked once for three screens, and once for the send');
  assert.match(seen[1]!, /NOT RUN, nor anything after it: > \\"Send\\"/);
  assert.match(seen[1]!, /Noon works\./, 'the worker gets the screen it decides on');
});

test('another screen comes: nothing prepared goes, and the worker decides on the one that is there', async () => {
  const { phone, seen } = await work(LIST, [
    (n: Aim) => `${n('Anna Berger')}\n> "Reply"\n> t "Message" "Noon works."`, 'x "enough"',
  ], {}, app([ROOT, words('Update your app'), button('Later')]));
  assert.deepEqual(taps(phone), ['tap Anna Berger']);
  assert.match(seen[1]!, /nothing here has this name/);
  assert.match(seen[1]!, /Update your app/);
});

test('two things have the name: none is pressed', async () => {
  const { phone } = await work(LIST, [(n: Aim) => `${n('Anna Berger')}\n> "Reply"`, 'x "enough"'],
    {}, app([ROOT, button('Reply'), button('Reply', { bounds: [0, 1200, 1000, 1350] })]));
  assert.deepEqual(taps(phone), ['tap Anna Berger']);
});

test('the screen comes late: the prepared step waits for it and never takes the old one', async () => {
  const old: Row[] = [ROOT, button('Anna Berger'), button('Reply', { bounds: [0, 1200, 1000, 1350] })];
  const { phone, seen } = await work(old, [(n: Aim) => `${n('Anna Berger')}\n> "Reply"`, 'x "enough"'], {}, (phone, act) => {
    if (act === 'tap' && phone.did.length === 1) setTimeout(() => phone.show(MAIL), 400);
  });
  assert.deepEqual(taps(phone), ['tap Anna Berger', 'tap Reply']);
  assert.equal(phone.now.nodes.length, MAIL.length, 'pressed on the new screen');
  assert.equal(seen.length, 2);
});

test('the screen never changes: the prepared step is dropped, though the old one has a thing of that name', async () => {
  const { phone, seen } = await work([ROOT, button('Anna Berger'), button('Reply', { bounds: [0, 1200, 1000, 1350] })],
    [(n: Aim) => `${n('Anna Berger')}\n> "Reply"`, 'x "enough"']);
  assert.deepEqual(taps(phone), ['tap Anna Berger']);
  assert.match(seen[1]!, /the page did not change/);
});

test('behind a prepared step no number and no key goes: they were written without seeing the screen', async () => {
  for (const blind of ['k enter', '101', 'w "yes"']) {
    const { phone } = await work(LIST, [(n: Aim) => `${n('Anna Berger')}\n> "Reply"\n${blind}`, 'x "enough"'], {}, app(MAIL, DRAFT));
    assert.deepEqual(taps(phone), ['tap Anna Berger', 'tap Reply'], blind);
  }
});

test('what pays, sends, deletes or agrees never runs by itself, in any words', async () => {
  const no = ['Send', 'Delete', 'Pay now', 'Buy', 'Place order', 'Confirm', 'OK', 'Yes', 'Call', 'Subscribe', 'Senden', 'Löschen', 'Jetzt kaufen', 'Zahlungspflichtig bestellen',
    'Bestätigen', 'Anrufen', 'Envoyer', 'Supprimer', 'Enviar', 'Eliminar', 'Invia', 'Verwijderen', 'Usuń', 'Sil', 'Отправить', '削除', '✓', 'Premium 4,99 €', 'Start for $3'];
  const yes = ['Reply', 'Anna Berger', 'Settings', 'Edit', 'Next', 'Inbox', 'Antworten', 'Einstellungen', 'New mail'];
  const run = async (name: string): Promise<string | null> => {
    const page = new StagePage(A([B(name)]));
    await page.look();
    return heldBack(page, parse(`> "${name}"`)!, page.order[0]!, new Set());
  };
  for (const name of no) assert.ok(await run(name), `${name} has to wait for the worker`);
  for (const name of yes) assert.equal(await run(name), null, name);
});

test('a box or a pick that is off may be set by a press chosen with the page in view, and by no prepared step', async () => {
  const set = (kind: string, name: string, state: string) => B(name, '', kind, { state });
  const page = new StagePage(A([F('Name', 'Müller'), set('pick', 'Groß', 'off'), set('pick', 'Klein', 'on'), set('box', 'Hafermilch', 'off'), set('box', 'Vanille', 'on'),
    set('box', 'Zucker', 'off (off)'), set('box', 'Agree to the terms', 'off'), set('choice', 'Size', '"S" of S / M'), B('Weiter')]));
  await page.look();
  const [name, ...rest] = page.order as [number, ...number[]];
  const goes = (seen: boolean) => rest.filter((n) => heldBack(page, parse(String(n))!, n, new Set([name]), seen) === null).map((n) => page.names[n]);
  assert.deepEqual(goes(true), ['Groß', 'Hafermilch']);
  assert.deepEqual(goes(false), []);
});

test('a box that is off and named in the job goes with its neighbour close behind, a button or a box named otherwise does not', async () => {
  const box = (name: string, state: string) => B(name, '', 'box', { state });
  const page = new StagePage(A([box('Hafermilch', 'off'), box('Vanille', 'off'), box('Zucker', 'on'), B('Weiter')]));
  await page.look();
  const said = (job: string, name: string, sure: number, next: number, ready = 0.95) => {
    const n = page.order.find((one) => page.names[one] === name)!;
    const rate = (probability: number) => ({ type: 'predicate', probability });
    const press = { type: 'choice', choice: String(n), confidence: sure, probabilities: [{ value: String(n), probability: sure }, { value: 'x', probability: next }] };
    const { n: goes, why } = quickSaid({ answers: [press, rate(0), rate(0), rate(ready)] }, { job, look: { lines: [] } as never, page });
    return goes === n ? 'goes' : why;
  };
  assert.equal(said('Setz den Haken bei Hafermilch', 'Hafermilch', 0.63, 0.16), 'goes');
  assert.equal(said('Setz den Haken bei Hafermilch', 'Hafermilch', 0.63, 0.3), 'unsure', 'the neighbour is too close');
  assert.equal(said('Setz den Haken bei Hafermilch', 'Hafermilch', 0.9, 0.03, 0.81), 'goes');
  assert.equal(said('Mit einer Vanillen Kugel', 'Vanille', 0.9, 0.03, 0.81), 'goes', 'German bends the name');
  assert.equal(said('Nimm Vanillezucker', 'Vanille', 0.9, 0.03, 0.81), 'unsure');
  assert.equal(said('Klick auf Weiter', 'Weiter', 0.9, 0.03, 0.81), 'unsure', 'only a box is so easy to take back');
  assert.equal(said('Ohne Hafermilch', 'Hafermilch', 0.4, 0.05), 'unsure', 'the model is not sure itself');
  assert.equal(said('Tick oat milk', 'Hafermilch', 0.63, 0.16), 'unsure');
  assert.equal(said('Nimm Zucker', 'Zucker', 0.63, 0.16), 'unsure', 'it is on already');
  assert.equal(said('Klick auf Weiter', 'Weiter', 0.63, 0.16), 'unsure', 'a button leads away from the page');
});
test('beside a field this job wrote into, no button goes by itself, and nothing that stands in a field is replaced', async () => {
  const page = new StagePage(A([F('Message', 'Noon works.'), B('Weiter')]));
  await page.look();
  const [box, go] = page.order as [number, number];
  assert.ok(heldBack(page, parse('> "Weiter"')!, go, new Set([box])));
  assert.equal(heldBack(page, parse('> "Weiter"')!, go, new Set()), null);
  assert.ok(heldBack(page, parse('> t "Message" "x"')!, box, new Set()));
  const empty = new StagePage(A([F('Message'), F('Search')]));
  await empty.look();
  const [message, search] = empty.order as [number, number];
  assert.ok(heldBack(empty, parse('> s "Message" "x"')!, message, new Set()), 'Enter may send');
  assert.equal(heldBack(empty, parse('> s "Search" "x"')!, search, new Set()), null);
});
