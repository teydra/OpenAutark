// The card of a share (ui/pwa/share.ts) stands over the top of the chat list: the list begins below it as long as it stands, on a
// phone and beside an open page alike, so the first chat can be tapped.
// Owns: these assertions with a stand-in document. Never: a real layout.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adoptPort } from '../../../src/ui/pwa/native-port.ts';

test('the chat list makes room for the card, and takes it back with Cancel', async () => {
  const root = new Map<string, string>();
  const made: { textContent?: string; click?: () => void }[] = [];
  const element = () => {
    const one = {
      style: {}, offsetHeight: 54, textContent: '', click: undefined as (() => void) | undefined,
      setAttribute() {}, append() {}, remove() {}, addEventListener(_: string, fn: () => void) { one.click = fn; },
    };
    made.push(one);
    return one;
  };
  const style = { setProperty: (key: string, value: string) => { root.set(key, value); }, removeProperty: (key: string) => { root.delete(key); } };
  Object.assign(globalThis, { document: { createElement: element, body: { append() {} }, documentElement: { style } }, location: { hash: '' }, history: { state: null, pushState() {} } });
  const { startShare } = await import('../../../src/ui/pwa/share.ts');
  startShare();
  const port = { postMessage() {}, close() {}, onmessage: null as ((event: { data: string }) => void) | null };
  adoptPort(port as unknown as MessagePort);
  port.onmessage!({ data: JSON.stringify({ t: 'share', text: 'hello' }) });
  assert.equal(root.get('--share-room'), '70px', 'the card and 8 px above and below it');
  made.find((one) => one.textContent === 'Cancel')!.click!();
  assert.equal(root.has('--share-room'), false);
  const css = readFileSync(new URL('../../../src/ui/styles/shell.css', import.meta.url), 'utf8');
  assert.match(css, /^\.chat-list \{ margin-top: var\(--share-room, 0px\);/m);
});