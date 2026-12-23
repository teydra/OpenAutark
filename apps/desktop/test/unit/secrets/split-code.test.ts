// A stored code that an outline shows one character per line (23.12.2026: Apple's sign-in, six one-digit fields): the
// vault's redactor replaces it in a page's, a window's and a phone's outline, and leaves everything that only looks alike.
// Owns: these assertions. Never: a real code; the outlines come from the real renderers where there is one.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Redactor } from '../../../src/runtime/secrets/redact.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { RefTable, renderTree, type UiNode } from '../../../src/runtime/computer/tree.ts';
import { parseDump, renderDump } from '../../../src/runtime/phone/uiautomator.ts';
import { maskSpread } from '../../../src/shared/secrets/code-boxes.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ManualClock } from '../fakes.ts';

const CODE = '481516';
const vault = (value = CODE, id = 'phone-code') => { const redactor = new Redactor(); redactor.set(id, value); return redactor; };
const windowTree = (nodes: Array<Partial<UiNode>>) => renderTree([{ d: 0, p: -1, rid: '0', role: 'window', name: 'Sign in' },
  ...nodes.map((node, i) => ({ d: 1, p: 0, rid: String(i + 1), role: 'edit', ...node }))] as UiNode[], 1, new RefTable()).text;
const edits = (chars: string) => [...chars].map((value, i) => ({ name: `Digit ${i + 1}`, value, rect: [10 + 40 * i, 20, 30, 30] as [number, number, number, number] }));
const phoneTree = (cls: string, chars: string) => renderDump(parseDump([...chars].map((char, i) =>
  `<node class="android.widget.${cls}" text="${char}" resource-id="app:id/digit_${i}" clickable="true" bounds="[${i * 50},0][${i * 50 + 40},60]"/>`).join(''))).text;
/** What stands as a single character in an outline. */
const singles = (text: string) => [...text.matchAll(/"([\p{L}\p{N}])"/gu)].map((match) => match[1]).join('');

test('the tree of a window: every digit of a stored code in one-digit fields is replaced, the rest stays', () => {
  const text = windowTree([{ role: 'text', name: 'You have 6 new letters since 2026' }, ...edits(CODE), { role: 'button', name: '6' }]);
  assert.equal(singles(text), `${CODE}6`, 'the tree itself shows them');
  const shown = vault().redact(text);
  assert.equal(singles(shown), '6', 'only the button keeps its 6');
  assert.equal(shown.split('secret://phone-code').length - 1, 6);
  assert.match(shown, /- edit "Digit 2" \[ref=e4\] = "secret:\/\/phone-code" @65,35/);
  assert.match(shown, /You have 6 new letters since 2026/);
});

test('the outline of a phone: text fields and drawn boxes', () => {
  for (const cls of ['EditText', 'TextView']) {
    const text = phoneTree(cls, CODE);
    assert.equal(singles(text), CODE);
    assert.equal(singles(vault().redact(text)), '', cls);
  }
});

test('a code still being typed is hidden from its third digit on, in text fields only', () => {
  assert.equal(singles(vault().redact(windowTree(edits('481')))), '');
  assert.equal(singles(vault().redact(phoneTree('EditText', '48151'))), '');
  assert.equal(singles(vault().redact(phoneTree('TextView', '481'))), '481', 'three single digits on a screen are no code');
  assert.equal(singles(vault().redact(windowTree(edits('482')))), '482', 'other digits are not this code');
});

test('a stored code with a grouping, a short PIN, and a code that is gone', () => {
  assert.equal(singles(vault('481 516').redact(windowTree(edits(CODE)))), '');
  assert.equal(singles(vault('4815', 'pin').redact(windowTree(edits('4815')))), '');
  const redactor = vault();
  redactor.set('phone-code', '907352');
  assert.equal(singles(redactor.redact(windowTree(edits(CODE)))), CODE, 'the last code only');
  redactor.remove('phone-code');
  assert.equal(singles(redactor.redact(windowTree(edits('907352')))), '907352');
});

test('what only looks like boxes stays: lists of digits, files, logs, a pager, a calendar, a keypad, a grid', () => {
  const plain = [
    [...CODE].join('\n'),
    [...CODE].map((char) => `- ${char}`).join('\n'),
    [...CODE].map((char, i) => `${i + 1}. ${char}`).join('\n'),
    [...CODE].map((char, i) => `   ${i + 1}→${char}`).join('\n'),
    [...CODE].map((char, i) => `  "${i}": "${char}",`).join('\n'),
    [...CODE].map((char) => `count: ${char}`).join('\n'),
    [...CODE].map((char) => `-${char}`).join('\n'),
    `room ${CODE.slice(0, 3)}, 5 of 8 done, 2026`,
  ];
  for (const text of plain) assert.equal(vault().redact(text), text);
  const pager = windowTree([...'123456789'].map((name) => ({ role: 'button', name })));
  for (const code of ['1234', '123456', '4567']) assert.equal(vault(code).redact(pager), pager, `a pager with ${code} stored`);
  const keypad = windowTree([...'123456789'].map((name) => ({ role: 'button', name })).concat([{ role: 'button', name: '0' }]));
  assert.equal(vault().redact(keypad), keypad);
  const rows = `${'534678912'}${'672195348'}${CODE}${'198342567'}`;
  const grid = windowTree(edits(rows));
  assert.equal(vault().redact(grid), grid, 'a longer run than a code has boxes');
});

test('a single secret digit is never replaced, a second code on the screen has its own handle', () => {
  const redactor = vault();
  redactor.set('pin', '907352');
  const text = windowTree([...edits(CODE), { role: 'text', name: 'Now the second one' }, ...edits('907352')]);
  const shown = redactor.redact(text);
  assert.equal(singles(shown), '');
  assert.equal(shown.split('secret://phone-code').length - 1, 6);
  assert.equal(shown.split('secret://pin').length - 1, 6);
  assert.equal(maskSpread(windowTree(edits('6')), [CODE], 'x'), windowTree(edits('6')));
});

test('the code of a 2FA entry is known in boxes once it was used, and nowhere else', async () => {
  const db = new Db(':memory:');
  migrate(db);
  const secrets = new SecretVault({ db, clock: new ManualClock(), sleep: async () => undefined, host: {
    encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8')), decrypt: async (cipher: Uint8Array) => Buffer.from(cipher).toString('utf8') } });
  const { id } = await secrets.save({ label: 'Shop 2FA', kind: 'totp', value: 'JBSWY3DPEHPK3PXP' });
  const code = await secrets.use(id, 'agent');
  assert.match(code, /^\d{6}$/);
  assert.equal(singles(secrets.redact(windowTree(edits(code)))), '');
  assert.equal(secrets.redact(`order ${code} is on its way`), `order ${code} is on its way`);
});

test('a large text costs next to nothing', () => {
  const text = `${windowTree(edits(CODE))}\n${'- text "A line of a long page with some words in it" [ref=e9]\n'.repeat(20_000)}${`${' '.repeat(500)}x\n`.repeat(2_000)}`;
  const start = performance.now();
  vault().redact(text);
  assert.ok(performance.now() - start < 3_000);
});
