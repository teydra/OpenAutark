// Card fields in the side browser's snapshot (main/side-driver/snapshot.ts), beside feedback BFBC9813: a field named
// like a card number, expiry or security code showed its value – only passwords, PINs, one-time codes and "CVC/CVV"
// counted. Now the one label rule of the own browser (shared/secrets/secret-places.ts) counts here too.
// Owns: these assertions only. Never: a real browser or real card data – test values only; a failing assertion names the
// case, never the value. (The page's field selector runs in a real browser in test/e2e/browser-payment-masking.test.mjs.)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { snapshotLines, type AXNode } from '../../../src/main/side-driver/snapshot.ts';

const field = (id: number, role: string, name: string, value: string): AXNode => ({ nodeId: `f${id}`, role: { value: role }, name: { value: name }, value: { value }, parentId: 'r', backendDOMNodeId: id, childIds: [`t${id}`] });
function lines(fields: AXNode[], secret?: Set<number>): string[] {
  const text = fields.map((node): AXNode => ({ nodeId: node.childIds![0]!, role: { value: 'StaticText' }, name: { value: String(node.value!.value) }, parentId: node.nodeId }));
  return snapshotLines([{ nodeId: 'r', role: { value: 'RootWebArea' }, name: { value: '' }, childIds: fields.map((node) => node.nodeId) }, ...fields, ...text], secret ? { secret } : {}).lines;
}

test('fields named like a card number, expiry or security code show no value (English and German)', () => {
  const names = ['Kartennummer', 'Card number', 'Credit card number *', 'cc-number', 'Ablaufdatum (MM/JJ)', 'Expiry date', 'MM / JJ', 'Gültig bis', 'Sicherheitscode', 'Prüfziffer', 'CVC'];
  const out = lines(names.map((name, n) => field(n + 1, n % 3 === 2 ? 'spinbutton' : 'textbox', name, '4242 4242 4242 4242')));
  assert.equal(out.length, names.length, 'one line per field, no inner text');
  for (const [n, line] of out.entries()) assert.ok(line.endsWith(': [hidden]') && !line.includes('4242'), `field "${names[n]}" shows its value`);
});

test('control: other fields keep their value; a field the page marks as secret is hidden whatever its name', () => {
  const out = lines([field(1, 'textbox', 'Email', 'ann@example.com'), field(2, 'textbox', 'Card holder', 'Ann Example'), field(3, 'textbox', 'Ort', 'Wien'), field(4, 'textbox', 'Feld', '123')], new Set([4]));
  assert.deepEqual(out, ['- textbox "Email" [ref=s1]: ann@example.com', '- textbox "Card holder" [ref=s2]: Ann Example', '- textbox "Ort" [ref=s3]: Wien', '- textbox "Feld" [ref=s4]: [hidden]']);
});
