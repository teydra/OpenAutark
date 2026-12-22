// Round 77 E+F over a fake adb: typing is validated before anything is sent; a cut-off UI dump is refused.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AdbPhone, type ExecResult } from '../../../src/runtime/phone/adb.ts';
import { MemoryLogger } from '../fakes.ts';
import { sentTo } from './fakes.ts';

const DEVICES = 'List of devices attached\nR58N123 device model:Pixel_6 transport_id:3\n\n';
const NODE = (i: number) => `<node index="${i}" text="Row ${i}" class="android.widget.TextView" package="com.example" bounds="[0,${i * 100}][1080,${i * 100 + 90}]" />`;
const FULL = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0" width="1080" height="2400">${NODE(0)}${NODE(1)}</hierarchy>`;

function fakeAdb(dump = '') {
  const calls: string[][] = [];
  const exec = async (_command: string, line: string[], options?: { stdin?: string }): Promise<ExecResult> => {
    const args = sentTo(line, options);
    calls.push(args);
    if (args[0] === 'devices') return { code: 0, stdout: Buffer.from(DEVICES), stderr: '' };
    if (args.includes('cat')) return { code: 0, stdout: Buffer.from(dump), stderr: '' };
    return { code: 0, stdout: new Uint8Array(), stderr: '' };
  };
  const phone = new AdbPhone({ log: new MemoryLogger(), exec, finder: { find: async () => ({ command: 'adb', prefixArgs: [], path: 'adb' }) } });
  return { phone, calls };
}
const inputs = (calls: string[][]) => calls.filter((args) => args.includes('input'));

test('E: a typing request with an unsupported line sends nothing, not even the lines before it', async () => {
  const { phone, calls } = fakeAdb();
  await assert.rejects(phone.type(undefined, 'Order 4\nGrüße'), /plain ASCII/);
  assert.deepEqual(inputs(calls), []);
});

test('E: valid multiline typing still sends text, blank lines and Enter in order', async () => {
  const { phone, calls } = fakeAdb();
  await phone.type(undefined, "a b\r\n\nit's");
  assert.deepEqual(inputs(calls).map((args) => args.slice(-3).join(' ')), ["input text 'a%sb'", 'input keyevent KEYCODE_ENTER', 'input keyevent KEYCODE_ENTER', `input text ${calls.flat().find((arg) => arg.includes('it'))}`]);
});

test('F: a dump cut off in the middle of a node is refused (timeout when passive, unavailable otherwise)', async () => {
  const cut = FULL.slice(0, FULL.indexOf(NODE(1)) + 40);
  await assert.rejects(fakeAdb(cut).phone.uiTree(), { code: 'unavailable' });
  await assert.rejects(fakeAdb(cut).phone.uiTree(undefined, { passive: true } as never), { code: 'timeout' });
  const afterLeaf = FULL.replace('</hierarchy>', '');
  await assert.rejects(fakeAdb(afterLeaf).phone.uiTree(), { code: 'unavailable' });
});

test('F: a complete dump works, with trailing whitespace too', async () => {
  const tree = await fakeAdb(`${FULL}\r\n  \n`).phone.uiTree();
  assert.equal(tree.count, 2);
  assert.equal(tree.screen?.width, 1080);
});
