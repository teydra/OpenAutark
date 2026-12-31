// Steps prepared for a screen nobody has seen (moonwalk/ahead.ts): the screen comes as expected, another one comes, it comes
// late – and what pays, sends or deletes waits for the worker, whatever was prepared.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { heldBack, isFinal } from '../../../src/runtime/moonwalk/ahead.ts';
import { whyCode } from '../../../src/runtime/moonwalk/job-why.ts';
import { quickSaid } from '../../../src/runtime/moonwalk/quick.ts';
import type { MoonPage } from '../../../src/runtime/moonwalk/types.ts';
import { parse, type MoonLine } from '../../../src/runtime/moonwalk/words.ts';
import { StagePage, A, B, F, play, count } from '../moonwalk/job-stage.ts';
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

test('Send comes only with the words: the number behind them does not go, the worker looks; on a login page the answer goes on', async () => {
  const attach = button('Attach', { bounds: [700, 0, 1000, 100] }), send = button('Send', { bounds: [700, 1500, 1000, 1650] });
  const chat = await work([ROOT, field('Message'), attach], [
    (n: Aim) => `t ${n('Message')} "Noon works."\n${n('Attach')}`, (n: Aim) => n('Send'), 'x "enough"',
  ], {}, (phone, act) => { if (act === 'text') phone.show([ROOT, field('Message', { text: 'Noon works.' }), attach, send]); });
  assert.deepEqual(taps(chat.phone), ['text Message=set Noon works.', 'tap Send']);
  assert.match(chat.seen[1]!, /a new button came with the words: \\"Send\\"/);
  const login = await work([ROOT, field('Name'), attach], [(n: Aim) => `t ${n('Name')} "Anna"\n${n('Attach')}`, 'x "enough"']);
  assert.deepEqual(taps(login.phone), ['text Name=set Anna', 'tap Attach']);
});
test('another screen comes: nothing prepared goes, and the worker decides on the one that is there', async () => {
  const { phone, seen } = await work(LIST, [
    (n: Aim) => `${n('Anna Berger')}\n> "Reply"\n> t "Message" "Noon works."`, 'x "enough"',
  ], {}, app([ROOT, words('Update your app'), button('Later')]));
  assert.deepEqual(taps(phone), ['tap Anna Berger']);
  assert.match(seen[1]!, /nothing here has this name/);
  assert.match(seen[1]!, /Update your app/);
});

test('a press that cannot be taken back goes once in an answer, however often it is written; a plus goes as often', async () => {
  const twice = await work([ROOT, button('Speichern')], [(n: Aim) => `${n('Speichern')}\nWait, commands only.\n${n('Speichern')}`, 'x "enough"']);
  assert.deepEqual(taps(twice.phone), ['tap Speichern']);
  assert.match(twice.seen[1]!, /stands twice in this answer and went once/);
  const plus = await work([ROOT, button('Mehr')], [(n: Aim) => `${n('Mehr')}\n${n('Mehr')}`, 'x "enough"']);
  assert.deepEqual(taps(plus.phone), ['tap Mehr', 'tap Mehr']);
});

test('only its own name makes a press final for that: a plus beside a price or beside "Order" goes as often as it is written', () => {
  const row = (name: string, about: string, state = ''): MoonPage => ({
    url: 'https://shop.example/', order: [100, 101], kinds: { 100: 'field', 101: '' }, state: { 100: state, 101: '' },
    names: { 100: 'Name', 101: name }, what: { 100: 'Name', 101: about ? `${name} in "${about}"` : name },
  }) as unknown as MoonPage;
  for (const name of ['Mehr', '+', '−', 'Add one']) for (const about of ['Burger 5,90 €', 'Your order', 'Start']) {
    assert.equal(isFinal(row(name, about, '"Müller"'), 101), false, `${name} in ${about}`);
    assert.ok(heldBack(row(name, about), { do: 'press' } as MoonLine, 101, new Set()), `${name} in ${about}: not by itself`);
  }
  for (const name of ['Speichern', 'Order', 'Pay 5,90 €', '']) assert.equal(isFinal(row(name, 'Burger', '"Müller"'), 101), true, name || 'no name');
});

test('three burgers: the plus beside the price goes three times in one answer, the order beside it once', async () => {
  const shop = A([F('Name', 'Müller'), B('Mehr', 'Burger 5,90 €'), B('+', 'Cola 2,50 €'), B('Speichern', 'Burger 5,90 €')]);
  const r = await play(shop, ['101\n101\n101\n102\n102\n103\n103', 'x "enough"']);
  assert.deepEqual([/Mehr/, /\+/, /Speichern/].map((name) => count(r, name)), [3, 2, 1], r.done.join(' ; '));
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
  const codes = Object.fromEntries(rest.map((n) => [page.names[n], whyCode(heldBack(page, parse(String(n))!, n, new Set(), true) ?? '')]));
  assert.deepEqual([codes.Klein, codes.Vanille, codes['Agree to the terms'], codes.Size], ['already_on', 'already_on', 'final', 'look_first'], 'the log tells them apart');
});

test('a box that is off and wanted goes with its neighbour close behind; a button does not, nor a box he only asks about or takes back', async () => {
  const box = (name: string, state: string) => B(name, '', 'box', { state });
  const page = new StagePage(A([box('Hafermilch', 'off'), box('Vanille', 'off'), box('Zucker', 'on'), B('Weiter')]));
  await page.look();
  const said = (job: string, name: string, sure: number, next: number, ready = 0.95, want = 0.8, asks = 0, back = 0) => {
    const n = page.order.find((one) => page.names[one] === name)!;
    const rate = (probability: number) => ({ type: 'predicate', probability });
    const press = { type: 'choice', choice: String(n), confidence: sure, probabilities: [{ value: String(n), probability: sure }, { value: 'x', probability: next }] };
    const { n: goes, why } = quickSaid({ answers: [press, rate(0), rate(0), rate(ready), rate(asks), rate(back), ...['Hafermilch', 'Vanille'].map((one) => rate(one === name ? want : 0))] }, { job, look: { lines: [] } as never, page });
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
  assert.equal(said('Tick oat milk', 'Hafermilch', 0.27, 0.16, 0.95, 0.98), 'goes', 'asked for by itself it is wanted, whatever the choice says');
  assert.equal(said('Hafermilch', 'Hafermilch', 0.97, 0.01, 0.95, 0.2), 'unsure', 'the choice is sure, the box is not wanted');
  assert.equal(said('Ist Hafermilch an?', 'Hafermilch', 0.97, 0.01, 0.95, 0.98, 0.9), 'held', 'a question sets nothing');
  assert.equal(said('Hafermilch, nein, Vanille', 'Hafermilch', 0.97, 0.01, 0.95, 0.98, 0, 0.9), 'held', 'he took it back');
});

test('two picks of one group in the job: neither goes by itself; a pick of another group does', async () => {
  const pick = (name: string) => B(name, '', 'pick', { state: 'off' });
  const page = new StagePage(A([pick('Cash'), pick('Card'), pick('Delivery')]));
  await page.look();
  const [cash, card, delivery] = page.order as [number, number, number];
  const rate = (probability: number) => ({ type: 'predicate', probability });
  const press = { type: 'choice', choice: 'nothing', confidence: 0.4, probabilities: [{ value: 'nothing', probability: 0.4 }, { value: 'write', probability: 0.3 }] };
  const look = { lines: [`[pick ${cash} Cash off]`, `[pick ${card} Card off]`, 'How', `[pick ${delivery} Delivery off]`] } as never;
  const goes = (job: string, last: number) => quickSaid({ answers: [press, rate(0), rate(0), rate(0), rate(0), rate(0), rate(0), rate(0.98), rate(last)] }, { job, look, page }).n;
  assert.equal(goes('Card, cash is fine. Delivery.', 0.95), delivery);
  assert.equal(goes('Card, cash is fine.', 0), undefined);
  assert.equal(goes('By card.', 0), card);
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
