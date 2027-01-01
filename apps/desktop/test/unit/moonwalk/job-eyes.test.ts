// What reaches the loop from the tab: the button behind Enter, a search, a cross, the right entry of a choice list.
// Owns: the real script of a look on small invented elements. No tab, browser or network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { MOON_EYES } from '../../../src/shared/model/moon-eyes.ts';

interface Eyes {
  setItems(items: unknown[]): void;
  set(i: number, text: string): { missing?: boolean; all?: string[]; off?: boolean; many?: string[] };
  searching(field: unknown): boolean;
  inWindow(element: unknown): boolean;
  setLookedAt(element: unknown): void;
  holds(i: number | null, site?: string | null, expected?: number): boolean;
}

// Expose the parts of read that tell the loop what a press would be, in this test only.
const box = {
  MutationObserver: class { observe(): void {} },
  performance, addEventListener: () => {}, document: { createElement: () => ({ getContext: () => ({}) }) },
  Event: class {}, setTimeout, AbortController,
};
const script = MOON_EYES.replace('globalThis.__moon = {', 'globalThis.__moon = { setItems: (x) => { items = x; }, setLookedAt: (x) => { lookedAt = x; }, searching, inWindow,');
const eyes = runInNewContext(`globalThis.window = globalThis.top = globalThis;\n${script}\nglobalThis.__moon`, box) as Eyes;

test('Enter after typing goes to the field that was typed into, wherever the focus was at the look', () => {
  const [button, field] = [{ isConnected: true, tagName: 'BUTTON' }, { isConnected: true, tagName: 'INPUT' }];
  const page = box.document as { activeElement?: unknown };
  eyes.setItems([{ el: button }, { el: field }]);
  eyes.setLookedAt(button);
  page.activeElement = field; // the hands typed there
  assert.equal(eyes.holds(null, null, 1), true);
  assert.equal(eyes.holds(null), false, 'a key without a thing stays with the look');
  page.activeElement = button; // the page took the focus away again
  assert.equal(eyes.holds(null, null, 1), false);
  assert.equal(eyes.holds(null), true);
});

// ---- the second look: a choice list ----
function choose(entries: string[], text: string, off = false, disabled = -1) {
  let events = 0;
  const el = {
    isConnected: true, tagName: 'SELECT', selectedIndex: -1, matches: (s: string) => off && s === ':disabled', dispatchEvent: () => { events++; },
    options: entries.map((word, index) => ({ label: word, index, matches: (s: string) => disabled === index && s === ':disabled' })),
  };
  eyes.setItems([{ el }]);
  const answer = eyes.set(0, text);
  return { chosen: entries[el.selectedIndex] ?? null, answer, events };
}

test('duplicate labels and disabled controls never cause a selection or an event', () => {
  const ambiguous = choose(['Red', 'red'], 'Red');
  const disabled = choose(['Red'], 'Red', true);
  const group = choose(['Red', 'Dark red'], 'Red', false, 0);
  assert.equal(ambiguous.answer.many?.length, 2);
  assert.equal(disabled.answer.off, true);
  assert.equal(group.answer.off, true);
  for (const result of [ambiguous, disabled, group]) {
    assert.equal(result.chosen, null);
    assert.equal(result.events, 0);
  }
});

const lists: [string[], string, string | null, string?][] = [
  [['10', '20'], '1', null],
  [['10', '15', '20'], '5', null],
  [['Female', 'Other'], 'male', null],
  [['Open', 'Unpaid'], 'paid', null],
  [['inaktiv', 'gesperrt'], 'aktiv', null],
  [['Romania', 'Austria'], 'Oman', null],
  [['Open', 'Not paid'], 'paid', null],
  [['1.5 kg', '2 kg'], '5 kg', null],
  [['7.50 EUR', '9 EUR'], '7', null],
  [['Express, 9.90 EUR', 'Standard'], 'express', 'Express, 9.90 EUR', 'control'],
  [['Austria (AT)', 'Germany (DE)'], 'at', 'Austria (AT)', 'control'],
  [['Paid', 'Unpaid'], 'paid', 'Paid', 'control'],
  [['Red', 'Dark red', 'Blue'], 'red', 'Red', 'control'],
  [['20 pieces', '200 pieces'], '20', '20 pieces'],
];
for (const [entries, text, takes, kind = 'point 9'] of lists) {
  test(`${kind}: "${text}" in ${entries.join(' / ')} takes ${takes ?? 'nothing'}`, () => {
    const { chosen, answer } = choose(entries, text);
    assert.equal(chosen, takes);
    if (!takes) assert.equal(answer.missing, true);
  });
}
test('point 9: no fitting entry: the entries come back', () => {
  assert.ok(choose(['Female', 'Other'], 'male').answer.all?.includes('Female'));
});

// ---- the second look: what counts as a search and the cross of a row ----
function field(placeholder: string, name = '', id = '', type = 'text') {
  return { tagName: 'INPUT', type, name, id, placeholder, title: '', getAttribute: () => null, checkVisibility: () => true };
}
for (const name of ['Anzahl Besucher', 'Besuchsgrund', 'Untersuchung am', 'Arztbesuche', 'Login-Versuche', 'Research topic']) {
  test(`point 1: "${name}" is no search`, () => assert.equal(eyes.searching(field(name)), false));
}
for (const f of [
  field('Kundensuche'), field('Suchbegriff'), field('Suche'), field('', '', 'searchInput'),
  field('', 'txtSearch'), field('', 'q'), field('Filter by name'), field('Find a customer'),
]) {
  test(`control: "${f.placeholder || f.id || f.name}" is a search`, () => assert.equal(eyes.searching(f), true));
}

interface Element {
  className: string;
  tagName: string;
  parentElement: Element | null;
  getAttribute(): null;
  closest(selector: string): Element | null;
}
function el(className: string, parentElement: Element | null = null, tagName = 'DIV'): Element {
  return {
    className, tagName, parentElement, getAttribute: () => null,
    closest(selector) {
      const tags = selector.split(',').map((x) => x.trim().toUpperCase());
      for (let p: Element | null = this; p; p = p.parentElement) if (tags.includes(p.tagName)) return p;
      return null;
    },
  };
}

const crosses: [string, Element, boolean][] = [
  ['a row in a cart drawer', el('remove', el('cart-item', el('list', el('cart-drawer'))), 'BUTTON'), false],
  ['a list entry in a dialog', el('', el('', el('', el('', null, 'DIALOG'), 'UL'), 'LI'), 'BUTTON'), false],
  ['a price alert', el('', el('price-alert'), 'BUTTON'), false],
  ['a cart drawer itself', el('', el('head', el('cart-drawer')), 'BUTTON'), true],
  ['a dialog', el('', el('', null, 'DIALOG'), 'BUTTON'), true],
  ['a warning', el('', el('alert alert-warning'), 'BUTTON'), true],
  ['a cookie banner', el('', el('cookie-banner'), 'BUTTON'), true],
  ['a modal', el('btn-close', el('modal-header', el('modal-content')), 'BUTTON'), true],
];
for (const [title, cross, closes] of crosses) {
  test(`${closes ? 'control' : 'point 1'}: the cross of ${title} closes ${closes ? 'it' : 'nothing'}`, () => assert.equal(eyes.inWindow(cross), closes));
}

test('point 7: a number is no search', () => assert.equal(eyes.searching(field('Quantity', 'q', '', 'number')), false));
