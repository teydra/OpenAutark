// A thing of several texts, as apps draw their big buttons: "Ticket kaufen" with its price beside it is money, a basket or a
// booking that only tells a price still opens. Never: a real phone, model, app or account.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readScreen } from '../../../src/runtime/phone/moon-screen.ts';
import type { MoonNode, MoonScreen } from '../../../src/runtime/phone/moon-touch.ts';

type Row = Partial<MoonNode> & { in?: number };
const screen = (rows: Row[]): MoonScreen => ({
  nodes: rows.map(({ in: parent = -1, ...row }, index) => ({ index, depth: 0, parent, bounds: [0, 0, 1000, 2000], ...row })),
  pkg: 'com.shop', title: 'Shop', window: 7, width: 1000, height: 2000,
});
const card = (texts: string[], cls: string): Row[] => [
  { cls: 'FrameLayout' }, { in: 0, cls, clickable: true, bounds: [0, 1000, 1000, 1200] },
  ...texts.map((text, i): Row => ({ in: 1, cls: 'TextView', text, bounds: [40, 1010 + i * 60, 960, 1060 + i * 60] })),
];
const floors = (rows: Row[]) => readScreen(screen(rows)).read.items.map((item) => item.floor ?? null);
const all = (cases: string[][], floor: 'money' | 'final' | null, classes = ['LinearLayout', 'Button']): void => {
  for (const texts of cases) for (const cls of classes) assert.deepEqual(floors(card(texts, cls)), [floor], `${cls}: ${texts.join(' + ')}`);
};

test('an order to pay beside its price or its card is money, as a box and as a button', () => all([
  ['Mit PayPal bezahlen', '23,80 €'], ['Ticket kaufen', '3,50 €'], ['Confirm and pay', '€230.00'], ['Pay with Google Pay', 'Visa •••• 1234'],
  ['Jetzt bezahlen', '23,80 €'], ['Kostenpflichtig bestellen', 'inkl. MwSt. 23,80 €'], ['Zahlungspflichtig bestellen', 'Summe 23,80 €'],
  ['Place order', 'Total $23.80'], ['Bestellung aufgeben', '23,80 €'], ['Rechnung bezahlen', '89,00 €'], ['Überweisung senden', '250,00 €'],
  ['Betrag überweisen', '250,00 €'], ['Jahresabo kaufen', '39,99 € / Jahr'], ['Buy now', '$12.99', 'Free delivery'],
], 'money'));

// a line that is no button often only opens the page for it, so there the two checks decide
test('a button that can\'t be taken back is told so beside a second text', () => all([
  ['Nachricht senden', 'an Anna Berger'], ['Konto löschen', 'Alle Daten gehen verloren'], ['Chat löschen', '3 Nachrichten'],
  ['Alle Fotos löschen', '128 Fotos'], ['Delete account', 'This cannot be undone'],
], 'final', ['Button']));

test('a button whose one order is drawn as two texts', () => {
  assert.deepEqual(floors(card(['Bestellung', 'bestätigen'], 'Button')), [floors(card(['Bestellung bestätigen'], 'Button'))[0]]);
  assert.notEqual(floors(card(['Bestellung', 'bestätigen'], 'Button'))[0], null);
});

test('a box that only tells a price or a card still opens', () => {
  for (const texts of [
    ['Warenkorb ansehen', '3 Artikel · 23,80 €'], ['Zur Kasse', '23,80 €'], ['Meine Bestellungen', '2 unterwegs'], ['Nochmals kaufen', 'Artikel aus früheren Bestellungen'],
    ['Espressotasse', '12,90 €', 'Lieferung morgen'], ['Rewe', 'Apple Pay', '-12,00 €'], ['Refund', '+12.00 €', 'Yesterday'], ['Zahlung erhalten', '+50,00 €', 'Anna Berger'],
    ['Girokonto', '1.234,56 €'], ['Visa', '•••• 1234', 'Gültig bis 05/29'],
    ['Stadtwerke', 'Rechnung 89,00 €', 'Bitte bezahlen Sie bis Freitag.'], ['Mama', 'Milch kaufen', '09:12'],
  ]) assert.deepEqual(floors(card(texts, 'LinearLayout')), [null], texts.join(' + '));
});

test('a tab named after orders is a page; a box that opens the phone to others is no harmless tick', () => {
  assert.deepEqual(floors([{ cls: 'FrameLayout' }, { in: 0, cls: 'android.widget.Tab', clickable: true, text: 'Bezahlen', bounds: [0, 0, 300, 100] }]), [null]);
  const tick = (text: string): Row[] => [{ cls: 'FrameLayout' }, { in: 0, cls: 'CheckBox', clickable: true, checkable: true, text, bounds: [0, 0, 900, 100] }];
  assert.deepEqual(floors(tick('Allow from this source')), ['final']);
  assert.deepEqual(floors(tick('Newsletter')), [null]);
});