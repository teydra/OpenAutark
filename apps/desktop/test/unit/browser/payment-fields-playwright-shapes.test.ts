// Card fields in the own browser's snapshot (feedback BFBC9813, 27.11.2026): the card number was masked, expiry and CVC
// showed in clear text. These are the shapes Playwright's AI snapshot really writes (playwright-core 1.61): a field with
// a placeholder carries `- /placeholder:` before its `- text:` value line, and a key holding ": " is single-quoted.
// Every shape here goes through the real selection expression (a fake DOM per frame, vm) and the real BrowserService.
// Owns: these assertions only. Never: a real browser, a real page or real card data – test values only; a failing
// assertion names the case, never the value.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import type { ContextLike, LocatorLike, PageLike } from '../../../src/runtime/browser/page.ts';
import { hiddenValues, maskPasswords } from '../../../src/runtime/browser/page-secrets.ts';
import { BrowserService } from '../../../src/runtime/browser/service.ts';
import { MemoryLogger } from '../fakes.ts';

const CARD = '4242 4242 4242 4242';
const EXPIRY = '12 / 34';
const CVC = '123';
const VALUES = [CARD, CARD.replace(/ /g, ''), EXPIRY, CVC];

type Field = { type?: string; name?: string; id?: string; value: string; attrs?: Record<string, string> };
const frame = (url: string, fields: Field[]) => ({
  url: () => url,
  evaluate: async (expression: string): Promise<unknown> => vm.runInNewContext(expression, {
    document: { querySelectorAll: () => fields.map((field) => ({ ...field, getAttribute: (name: string) => field.attrs?.[name] ?? null })) },
  }),
});
/** A frame that never answers (a busy or hanging third-party iframe). */
const hanging = (url: string) => ({ url: () => url, evaluate: (): Promise<unknown> => new Promise(() => {}) });

/** Fails with the case's name – never with the value. */
function hidden(text: string, where: string): void {
  assert.ok(!text.includes('4242 4242'), `${where}: the card number shows`);
  assert.ok(!text.includes(EXPIRY), `${where}: the expiry shows`);
  assert.ok(!new RegExp(`(text|\\]'?):\\s*"?${CVC}"?\\s*$`, 'm').test(text), `${where}: the CVC shows`);
}

// What Playwright writes for fields whose placeholder differs from their name, in a cross-origin payment iframe.
const WITH_PLACEHOLDER = [
  '- textbox "E-Mail" [ref=e1]:',
  '  - /placeholder: name@example.com',
  '  - text: hello@example.com',
  '- iframe [ref=e2]:',
  '  - textbox "Kartennummer" [ref=f1e1]:',
  '    - /placeholder: Nummer',
  `    - text: ${CARD}`,
  '  - textbox "Ablaufdatum" [ref=f1e2]:',
  '    - /placeholder: MM / JJ',
  `    - text: ${EXPIRY}`,
  '  - textbox "Sicherheitscode" [active] [ref=f1e3]:',
  '    - /placeholder: CVC',
  `    - text: "${CVC}"`,
  '- paragraph [ref=e3]: Bestellung 123 für Wien',
].join('\n');

test('a /placeholder line between field and value: expiry and CVC are masked, with the page\'s values and without them', () => {
  for (const [values, where] of [[VALUES, 'values known'], [[], 'no frame answered']] as const) {
    const masked = maskPasswords(WITH_PLACEHOLDER, values);
    hidden(masked, where);
    assert.match(masked, /\/placeholder: MM \/ JJ/, `${where}: the placeholder itself stays`);
    assert.match(masked, /text: hello@example\.com/, `${where}: another field keeps its value`);
    assert.match(masked, /Bestellung 123 für Wien/, `${where}: page text outside fields stays`);
  }
});

test('a field hidden only by autocomplete (its label names nothing): the short value below its placeholder is masked', async () => {
  const page = { frames: () => [frame('https://pay.example/frame', [{ type: 'text', name: 'f9', value: CVC, attrs: { autocomplete: 'cc-csc' } }, { type: 'text', name: 'f8', value: EXPIRY, attrs: { autocomplete: 'billing cc-exp' } }])] } as unknown as PageLike;
  const snapshot = ['- textbox "Feld A" [ref=f1e1]:', '  - /placeholder: Zahl', `  - text: "${CVC}"`, '- textbox "Feld B" [ref=f1e2]:', '  - /placeholder: Datum', `  - text: ${EXPIRY}`].join('\n');
  hidden(maskPasswords(snapshot, await hiddenValues(page)), 'autocomplete only');
});

test('a quoted key (a name holding ": ") is a field line too: inline value and value below', () => {
  const snapshot = [
    `- 'textbox "Karte: Sicherheitscode" [ref=e6]': "${CVC}"`,
    `- 'textbox "Karte: Ablaufdatum" [ref=e7]':`,
    '  - /placeholder: MM / JJ',
    `  - text: ${EXPIRY}`,
    `- 'textbox "Zahlung: Kartennummer" [ref=e8]': ${CARD}`,
    `- 'textbox "Hinweis: Lieferung" [ref=e9]': Wien`,
  ].join('\n');
  for (const [values, where] of [[VALUES, 'quoted, values known'], [[], 'quoted, no values']] as const) {
    const masked = maskPasswords(snapshot, values);
    hidden(masked, where);
    assert.match(masked, /"Hinweis: Lieferung" \[ref=e9\]': Wien/, `${where}: another quoted field keeps its value`);
  }
});

test('one frame that never answers does not unmask the fields of the frames that did', async () => {
  const keep = setInterval(() => {}, 100); // the reader's own timer does not hold the process
  try {
    const page = {
      frames: () => [
        frame('https://pay.example/card', [{ type: 'text', name: 'cvc', value: CVC }, { type: 'text', name: 'cardnumber', value: CARD }]),
        hanging('https://ads.example/slow'),
      ],
    } as unknown as PageLike;
    const values = await hiddenValues(page);
    assert.ok(values.includes(CVC), 'the answered frame\'s CVC is known');
    assert.ok(values.includes(CARD), 'the answered frame\'s card number is known');
  } finally { clearInterval(keep); }
});

const roots: string[] = [];
after(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });

test('through BrowserService: the full snapshot and the change list after a step carry no card data', async () => {
  const empty = WITH_PLACEHOLDER.split('\n').filter((line) => !/^ {4}- text:/.test(line)).join('\n');
  let snapshot = empty;
  const frames = [
    frame('https://shop.example/checkout', [{ type: 'email', name: 'email', value: 'hello@example.com' }]),
    frame('https://pay.example/card', [
      { type: 'text', name: 'cardnumber', value: CARD, attrs: { autocomplete: 'cc-number' } },
      { type: 'text', name: 'exp-date', value: EXPIRY, attrs: { autocomplete: 'cc-exp' } },
      { type: 'text', name: 'cvc', value: CVC, attrs: { autocomplete: 'cc-csc' } },
    ]),
  ];
  const locator: Partial<LocatorLike> = { click: async () => { snapshot = WITH_PLACEHOLDER; } };
  const page = {
    url: () => 'https://shop.example/checkout', title: async () => 'Kasse', goto: async () => {}, ariaSnapshot: async () => snapshot,
    locator: () => locator, waitForLoadState: async () => {}, bringToFront: async () => {}, close: async () => {}, isClosed: () => false,
    evaluate: async () => [], frames: () => frames, on: () => {},
  } as unknown as PageLike;
  const context = { pages: () => [page], newPage: async () => page, close: async () => {}, on: () => {}, setDefaultTimeout: () => {} } as unknown as ContextLike;
  const data = mkdtempSync(path.join(os.tmpdir(), 'wf-pay-'));
  roots.push(data);
  const browser = new BrowserService({ paths: { data, workspace: path.join(data, 'work') }, log: new MemoryLogger(), channel: () => 'msedge', settleMs: 0, launcher: async () => context });
  await browser.open('ag_1', { url: 'https://shop.example/checkout' });
  const step = await browser.batch('ag_1', { steps: [{ action: 'click', target: { ref: 'e2' } }] });
  assert.match(step.changes.text, /^\+ text:/m, 'the change list holds the value lines');
  hidden(step.changes.text.replace(/^\+ /gm, '- '), 'change list after a step');
  hidden(step.snapshot, 'snapshot after a step');
  hidden((await browser.snapshot('ag_1')).snapshot, 'full snapshot');
  await browser.close();
});
