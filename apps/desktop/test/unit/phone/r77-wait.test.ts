import assert from 'node:assert/strict';
import { test } from 'node:test';
import { waitForPhone } from '../../../src/runtime/phone/wait.ts';
import type { PhoneState, PhoneTree } from '../../../src/runtime/phone/driver.ts';

const front = (title: string): PhoneState => ({ serial: 'one', locked: false, interactive: true, biometric: false, front: { pkg: 'org.example.notes', title } });
const screen = (text: string, extra: Partial<PhoneTree['nodes'][number]> = {}): PhoneTree => ({
  serial: 'one', text: '', count: 1, truncated: false,
  nodes: [{ index: 0, depth: 0, parent: -1, pkg: 'org.example.notes', text, ...extra }],
});
const clock = () => { let now = 0; return { now: () => now, sleep: async (ms: number) => { now += ms; }, deadline: () => new AbortController().signal }; };
const wait = (state: PhoneState, tree: PhoneTree, value: string, kind: 'app' | 'text' | 'gone') =>
  waitForPhone({ async state() { return state; }, async uiTree() { return tree; } }, 'one', { for: kind, value, timeoutS: 3 }, {}, clock());

test('text and gone read the label the way the screen shows it: whitespace folded', async () => {
  const shown = screen('Order\n  ready');
  assert.equal((await wait(front('Notes'), shown, 'Order ready', 'text')).met, true);
  assert.equal((await wait(front('Notes'), shown, 'order   READY', 'text')).met, true);
  assert.equal((await wait(front('Notes'), shown, 'Order ready', 'gone')).met, false);
  assert.equal((await wait(front('Notes'), screen('Order\n  ready', { desc: 'x' }), 'ready x', 'text')).met, false, 'fields stay separate');
  assert.equal((await wait(front('Notes'), screen('Order ready', { password: true }), 'Order ready', 'text')).met, false);
});

test('app title matches its composed or combining form, still exact', async () => {
  const decomposed = front('Cafe\u0301');
  assert.equal((await wait(decomposed, screen(''), 'Caf\u00e9', 'app')).met, true);
  assert.equal((await wait(front('Caf\u00e9'), screen(''), 'cafe\u0301', 'app')).met, true);
  assert.equal((await wait(decomposed, screen(''), 'Caf', 'app')).met, false);
  assert.equal((await wait(decomposed, screen(''), 'Cafe', 'app')).met, false);
  assert.equal((await wait(decomposed, screen(''), 'ORG.example.NOTES', 'app')).met, true);
});
