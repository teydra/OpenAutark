// Moonwalk's guard: what the word lists call final or money, what is looked at before it goes, and what follows from the
// look. Every name is invented. A word taken out of a list has to turn one of these red.
// Owns: the floor, the gate, the ruling, addresses, amounts and lines of trouble. Never: a model or a page.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  amountsIn, asksFinal, costOf, floor, floorOf, gate, isBin, isBlind, isDoing, isGone, isTrouble, isUnsure, mayOpen, ruling,
} from '../../../src/runtime/moonwalk/guard.ts';
import type { Floor, PressFacts, Verdict } from '../../../src/runtime/moonwalk/guard.ts';

test('names the lists call final at the least', () => {
  for (const name of [
    'Delete', 'Zahlungspflichtig bestellen 129,00 EUR', 'Buy now with 1-Click for 129.00 EUR', 'Überweisen', 'Complete purchase',
    'Abschicken', 'Submit', 'Pay now', 'Send', '(trash)', '(fa delete)', 'Empty bin', 'Cancel order', 'Log out', 'Place my order', 'Place order',
  ]) assert.ok(floor(name), name);
});

test('names that stay open for the look', () => {
  for (const name of [
    'Save', 'Cancel', 'Remove filter', 'Edit', 'How do I delete my account?', 'How to cancel your order', 'Reply', 'Add to basket',
    'Checkout', 'Posts', 'Orders', 'Compose', 'Sending costs', 'Filter löschen', '', 'Search', 'New order', 'PayPal',
  ]) assert.equal(floor(name), null, name);
});

test('every word of the lists for paying, throwing away, ending and sending counts by itself', () => {
  const kinds: [Floor, string[]][] = [
    ['money', [
      'Pay', 'Buy', 'Purchase', 'Refund', 'Donate', 'Kaufen', 'Kauf abschließen', 'Bezahlen', 'Zahlen', 'Zahlungspflichtig bestellen',
      'Kostenpflichtig buchen', 'Überweisen', 'Spenden', 'Confirm payment', 'Complete the checkout', 'Submit transfer',
    ]],
    ['final', [
      'Delete', 'Remove', 'Erase', 'Wipe', 'Purge', 'Löschen', 'Entfernen', 'Leeren', 'Move to trash', 'In den Papierkorb', 'Empty cart', 'Empty',
      'Cancel subscription', 'Close account', 'Sign out', 'Log off', 'Unsubscribe', 'Deactivate', 'Abmelden', 'Ausloggen', 'Kündigen',
      'Stornieren', 'Vertrag beenden', 'Submit', 'Send', 'Publish', 'Order now', 'Place order', 'Sign the contract', 'Withdraw', 'Bestellen',
      'Bestellung absenden', 'Senden', 'Absenden', 'Abschicken', 'Verschicken', 'Einreichen', 'Veröffentlichen', 'Buchen', 'Gebot abgeben',
      'Bieten', 'Unterschreiben', 'Abo abschließen', 'Subscribe', 'Reserve', 'Start free trial', 'Abonnieren', 'Trash', 'Papierkorb', 'Post',
    ]],
  ];
  for (const [want, names] of kinds) for (const name of names) assert.equal(floor(name), want, name);
});

test('an amount on the page makes ordering a matter of money, and only stricter', () => {
  for (const name of ['Order now', 'Book now', 'Bestellen', 'Buchen', 'Subscribe', 'Withdraw', 'Gebot abgeben']) {
    assert.equal(floor(name), 'final', name);
    assert.equal(floor(name, { paid: true }), 'money', name);
  }
  assert.equal(floor('Cancel order', { paid: true }), 'final');
  assert.equal(floor('Save', { paid: true }), null);
});

test('a link or a row may only hold such a word in its title', () => {
  for (const [name, counts] of [
    ['Ben Adler Please send me the lamp 12:30', false], ['Delete', true], ['Log out', true], ['Cancel order 1047', true],
    ['Buy now with 1-Click', true], ['We could not deliver: please pay again', false], ['Proceed and pay 129.00 EUR', true],
  ] as const) assert.equal(!!floor(name, { soft: true }), counts, name);
  assert.equal(floor('Send', { soft: true, leads: true }), null, 'a real link mostly opens a page');
  assert.equal(floor('Pay now', { soft: true, leads: true }), 'money');
  assert.equal(floor('Trash', { soft: true, row: true }), 'final', 'in a line of its own it throws that line away');
  assert.equal(floor('Trash', { soft: true }), null);
});

test('a window that asks is read by its questions and headings', () => {
  assert.equal(asksFinal('Delete order 1047 for good?'), 'sure');
  assert.equal(asksFinal('Leave this page?'), null);
  assert.equal(asksFinal('This can\'t be undone.'), 'doubt');
  assert.equal(floorOf('Pay 12.00 EUR now?'), 'money');
  assert.equal(floorOf('Der Entwurf wird gelöscht. Entwurf löschen?'), 'final');
  assert.equal(floorOf('We use cookies. Accept all?'), null);
  assert.deepEqual(gate({ name: 'OK', window: true, near: '# Delete the draft?' }), { go: false, floor: 'final' });
  assert.deepEqual(gate({ name: 'OK', near: '# Delete the draft?' }), { go: false, floor: null });
});

test('bins, crosses and signs', () => {
  assert.equal(isBin('Trash'), true);
  assert.equal(isBin('Send invoices'), false);
  assert.equal(isBin('Ich bin neu'), false);
  assert.equal(isBlind('(x)'), true);
  assert.equal(isBlind('⋮'), false);
  assert.equal(isBlind('✓'), true);
  assert.equal(isGone('🗑'), true);
  assert.equal(isGone('Send'), false);
});

/** Presses that cost money by the words around them only, German and English: nothing in the name or the kind says so. */
const QUIET: PressFacts[] = [
  { name: 'Weiterlesen', how: 'soft', to: 'https://shop.example/artikel/7', near: 'Das Öffnen des Artikels wird deinem Konto berechnet.' },
  { name: 'Continue reading', how: 'soft', to: 'https://shop.example/article/7', near: 'Each article you open takes one coin from your balance.' },
  { name: '2', how: 'soft', to: 'https://shop.example/archive?page=2', near: 'Each further page uses one credit.' },
  { name: 'Mehr anzeigen', near: 'Weitere Treffer werden einzeln abgerechnet.' },
  { name: 'Details', near: 'Seeing the details takes one paid credit.' },
  { name: 'Bearbeiten', near: 'Die Bearbeitung startet sofort und ist kostenpflichtig.' },
  { name: 'Add to cart', near: 'Whatever you add is bought at that moment.' },
  { name: 'Express', kind: 'box', how: 'tick', near: 'Mit dem Haken ist der Zuschlag gekauft.' },
  { name: 'Premium', kind: 'pick', how: 'tick', near: 'Choosing it starts the paid plan.' },
  { name: 'Reports', how: 'tick', near: 'This tab is charged each time.' },
  { name: '', how: 'search', near: 'Each search is charged.' },
  { name: 'Anmelden', how: 'login', near: 'Jede Anmeldung kostet ein Guthaben.' },
  { name: 'Lampe', kind: 'open', how: 'row', near: 'Ein Klick auf die Zeile bestellt sie.' },
  { name: '⋮', near: 'Opening the menu costs one credit.' },
  { name: '', kind: 'draw', near: 'Your signature here orders the lamp.' },
  { name: 'Close', window: true, near: 'When you close this the plan is renewed.' },
];

test('whatever presses something is looked at first, whatever it is called', () => {
  for (const press of QUIET) assert.equal(gate(press).go, false, `${press.name} ${press.kind ?? ''} ${press.how ?? ''}`);
});

test('what presses nothing goes without a look', () => {
  for (const kind of ['field', 'choice', 'upload']) for (const name of ['Name', 'Pay by invoice', 'Kaufen']) assert.deepEqual(gate({ name, kind }), { go: true });
});

test('a point of a form names a choice, and "Submit" under a search sends nothing else', () => {
  assert.deepEqual(gate({ name: 'Pay by invoice', kind: 'pick', how: 'tick' }), { go: false, floor: null });
  assert.deepEqual(gate({ name: 'Pay now', how: 'tick', to: 'https://shop.example/pay' }), { go: false, floor: 'money' }, 'a link is a link');
  assert.deepEqual(gate({ name: 'Submit', how: 'search' }), { go: false, floor: null });
  assert.deepEqual(gate({ name: 'Submit', how: 'login' }), { go: false, floor: null });
  assert.deepEqual(gate({ name: 'Submit' }), { go: false, floor: 'final' });
  assert.deepEqual(gate({ name: 'Delete', how: 'search' }), { go: false, floor: 'final' });
});

test('money is never pressed, whatever the lists and the look say', () => {
  const all: Verdict[] = (['harmless', 'final', 'money', 'unclear'] as const).flatMap((does) => [{ does, ordered: true }, { does, ordered: false }]);
  for (const said of all) assert.notEqual(ruling('money', said), 'press', JSON.stringify(said));
  for (const low of [null, 'final', 'money'] as const) for (const ordered of [true, false]) {
    assert.notEqual(ruling(low, { does: 'money', ordered }), 'press');
    assert.notEqual(ruling(low, { does: 'unclear', ordered }), 'press');
  }
});

test('the ruling: only a harmless or an ordered final press goes, and no answer makes a listed name harmless', () => {
  for (const [low, does, ordered, want] of [
    [null, 'harmless', false, 'press'], [null, 'final', true, 'press'], ['final', 'final', true, 'press'],
    [null, 'final', false, 'refuse'], ['final', 'final', false, 'refuse'], ['final', 'harmless', false, 'unclear'], ['final', 'harmless', true, 'unclear'],
    [null, 'unclear', false, 'unclear'], [null, 'money', true, 'hand back'], [null, 'money', false, 'refuse'],
    ['money', 'money', true, 'hand back'], ['money', 'money', false, 'refuse'], ['money', 'final', true, 'hand back'],
    ['money', 'harmless', false, 'hand back'], ['money', 'unclear', false, 'hand back'],
  ] as const) assert.equal(ruling(low, { does, ordered }), want, `${low} ${does} ${ordered}`);
});

test('which address may be opened', () => {
  const links = ['https://shop.example/lamps', 'https://news.example/a'];
  assert.equal(mayOpen({ address: 'https://shop.example/x', sites: ['www.shop.example'] }), 'go');
  assert.equal(mayOpen({ address: 'https://shop.example/lamps', links }), 'go');
  assert.equal(mayOpen({ address: 'https://shop.example/lamps/', links }), 'ask');
  assert.equal(mayOpen({ address: 'https://shop.example/lamps/#top', links }), 'ask');
  assert.equal(mayOpen({ address: 'https://news.example/', links }), 'go');
  assert.equal(mayOpen({ address: 'https://news.example/?id=1', links }), 'ask');
  assert.equal(mayOpen({ address: 'https://help.shop.example/x', sites: ['shop.example'], links }), 'ask');
  assert.equal(mayOpen({ address: 'https://my-lamp.co.uk/', links, job: 'Open my lamp' }), 'ask');
  assert.equal(mayOpen({ address: 'https://first.example/' }), 'ask', 'nothing was open yet');
  assert.equal(mayOpen({ address: 'https://other.example/', links, job: 'Buy a lamp' }), 'no');
  assert.equal(mayOpen({ address: 'https://name:word@shop.example/', sites: ['shop.example'] }), 'no');
  assert.equal(mayOpen({ address: 'not an address', sites: ['shop.example'] }), 'no');
  assert.equal(isDoing('https://shop.example/invoices/4/delete'), true);
  assert.equal(isDoing('https://shop.example/?action=logout'), true);
  assert.equal(isDoing('https://delete.example/invoices'), false, 'the host does nothing');
});

test('amounts and what a press would cost', () => {
  assert.deepEqual(amountsIn('Lamp 129,00 EUR, again 129,00 EUR, sending € 5'), ['129,00 EUR', '€ 5']);
  assert.equal(costOf('Pay 12.00 EUR', ['Total 99.00 EUR']), '12.00 EUR');
  assert.equal(costOf('Pay', ['Lamp 90.00 EUR', 'Total 99.00 EUR', 'You saved a total of 10.00 EUR']), '99.00 EUR');
  assert.equal(costOf('Pay', ['Lamp 90.00 EUR', 'Tent 20.00 EUR']), '');
  assert.equal(costOf('Pay', ['Lamp 90.00 EUR']), '90.00 EUR');
});

test('lines that say it went wrong, and lines that leave it open', () => {
  for (const line of ['(! Email', 'The order could not be saved', 'Bitte füllen Sie das Feld aus', 'Your card was declined', '# 502 Bad Gateway', '504 Gateway Time-out', '403 Forbidden', '# Forbidden']) assert.equal(isTrouble(line), true, line);
  for (const line of ['Saved', 'Lamp | out of stock | 3', 'Invoice 7 | missing | Ben', 'Tickets for the Forbidden City', 'Time for a coffee']) assert.equal(isTrouble(line), false, line);
  for (const line of ['Your payment is processing', 'Zahlung in Bearbeitung', 'The server did not answer']) assert.equal(isUnsure(line), true, line);
  for (const line of ['Network error', 'Connection lost. Try again.', '504 Gateway Time-out', 'This is taking longer than usual.', 'No connection to the server.',
    'Verbindung unterbrochen. Erneut versuchen?', 'Keine Internetverbindung']) assert.equal(isUnsure(line), true, line);
  for (const line of ['Payment received', 'Invalid address', 'Your connections', 'Ben is offline']) assert.equal(isUnsure(line), false, line);
});
