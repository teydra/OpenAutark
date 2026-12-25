// 2.1.101 (22.12.2026): a runtime an app looks after (remote/attended.ts, `runtime-cli --attended`) – the join code comes in on
// stdin and stands in no line that goes out, a Stop is heard while a join waits, and `awake` follows the holds.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import os, { networkInterfaces } from 'node:os';
import { syncBuiltinESMExports } from 'node:module';
import { attend, awakeHolds, readKey, tolerateHiddenInterfaces, whyOf, type AttendedDeps, type AttendedSay } from '../../../src/runtime/remote/attended.ts';
import type { HeadlessJoinResult } from '../../../src/runtime/remote/headless-join.ts';
import { insideOf } from '../../../src/runtime/devices/list-tool.ts';
import { runRemoteTool } from '../../../src/runtime/devices/tools.ts';
import { comesBack, insideGoes, insideHint, removeBody, stillIn } from '../../../src/ui/settings/connect-text.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

const CODE = 'AJ1-123456789-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

/** An app at the other end: `send` writes a line, `end` closes the pipe. */
function app(join: AttendedDeps['join'] = async () => 'joined', more: Partial<AttendedDeps> = {}) {
  const queue: string[] = [];
  let wake: (() => void) | undefined;
  let ended = false;
  const said: AttendedSay[] = [];
  const logs: string[] = [];
  const did: string[] = [];
  async function* lines() {
    for (;;) {
      while (queue.length) yield queue.shift()!;
      if (ended) return;
      await new Promise<void>((resolve) => { wake = resolve; });
    }
  }
  const run = attend({
    lines: lines(), say: (message) => { said.push(message); }, join, leave: async () => { did.push('leave'); }, reconnect: () => { did.push('reconnect'); }, due: () => { did.push('due'); }, log: (text) => { logs.push(text); }, ...more,
  });
  const settle = () => new Promise<void>((resolve) => { setImmediate(resolve); });
  return {
    run, said, logs, did, settle,
    send: async (line: unknown) => { queue.push(typeof line === 'string' ? line : JSON.stringify(line)); wake?.(); await settle(); },
    end: () => { ended = true; wake?.(); },
  };
}

test('a join: the code reaches the join and nothing that goes out; the answer is one line', async () => {
  const codes: string[] = [];
  const phone = app(async (code, line) => { codes.push(code); line('[join] asked Alpha Co through Alpha – waiting for its answer.'); return 'joined'; });
  await phone.send({ join: CODE });
  assert.deepEqual(codes, [CODE]);
  assert.deepEqual(phone.said, [{ join: 'joined' }]);
  assert.ok(![...phone.logs, JSON.stringify(phone.said)].join('\n').includes('AJ1-'));
  phone.end();
  await phone.run;
});

test('a failed join says why in the words of its last line, also when it throws', async () => {
  const phone = app(async (_code, line) => { line('[join] failed (declined): The code was used already.'); return 'failed'; });
  await phone.send({ join: CODE });
  assert.deepEqual(phone.said, [{ join: 'failed', why: 'The code was used already.' }]);
  const broken = app(async () => { throw new Error('The meeting server is off.'); });
  await broken.send({ join: CODE });
  assert.deepEqual(broken.said, [{ join: 'failed', why: 'The meeting server is off.' }]);
  assert.equal(whyOf('[join] failed: No device answered.'), 'No device answered.');
  assert.equal(whyOf(undefined), undefined);
});

test('a line that is no JSON is skipped and never repeated: it may hold a code', async () => {
  const phone = app();
  await phone.send(`{"join":"${CODE}`);
  assert.equal(phone.logs.length, 1);
  assert.ok(!phone.logs[0].includes('AJ1-'));
  await phone.send('null');
  await phone.send({ join: 7 });
  assert.deepEqual(phone.said, []);
});

test('while a join waits: a second code is not used, a changed network is heard, and the end of the pipe ends it', async () => {
  let answer!: (result: HeadlessJoinResult) => void;
  let asked = 0;
  const phone = app(() => { asked++; return new Promise((resolve) => { answer = resolve; }); });
  await phone.send({ join: CODE });
  await phone.send({ join: CODE });
  await phone.send({ reconnect: true });
  assert.equal(asked, 1);
  assert.deepEqual(phone.did, ['reconnect']);
  phone.end();
  await phone.run; // Stop does not wait for the join
  answer('joined');
});

test('the app\'s alarm for the next work is heard, also while a join waits, and gets no answer', async () => {
  const phone = app(() => new Promise(() => {}));
  await phone.send({ join: CODE });
  await phone.send({ due: true });
  await phone.send({ due: 1_800_000_000_000 }); // that is the runtime's own line, not the app's
  assert.deepEqual([phone.did, phone.said], [['due'], []]);
  phone.end();
  await phone.run;
});

test('after a join that failed the next code is tried', async () => {
  const results: HeadlessJoinResult[] = ['failed', 'joined'];
  const phone = app(async () => results.shift()!);
  await phone.send({ join: CODE });
  await phone.send({ join: CODE });
  assert.deepEqual(phone.said, [{ join: 'failed' }, { join: 'joined' }]);
});

test('leave: the goodbye first, then the word for it – also when the goodbye failed', async () => {
  const phone = app();
  await phone.send({ leave: true });
  assert.deepEqual([phone.did, phone.said], [['leave'], [{ left: true }]]);
  const alone = app(undefined, { leave: async () => { throw new Error('no link'); } });
  await alone.send({ leave: true });
  assert.deepEqual(alone.said, [{ left: true }]);
});

test('a program the person asked for reaches the one who fetches it; a runtime that is on no phone has none', async () => {
  const got: string[] = [];
  const phone = app(undefined, { get: (program) => { got.push(program); } });
  await phone.send({ get: 'claude' });
  await phone.send({ get: 7 });
  assert.deepEqual(got, ['claude']);
  await app().send({ get: 'claude' });
});

test('the phone line of a company of its own: an answer for each, in their order, and nothing of it in the log', async () => {
  const asked: unknown[] = [];
  const phone = app(undefined, { phone: async (value) => { asked.push(value); return asked.length === 1 ? { grant: { company: 'secret' } } : { grant: null, why: 'No.' }; } });
  await phone.send({ phone: { id: 'dev_1' } });
  await phone.send({ phone: null });
  await phone.send({ get: 'claude' }); // no phone line: not asked
  assert.deepEqual(asked, [{ id: 'dev_1' }, null]);
  assert.deepEqual(phone.said.map((line) => JSON.stringify(line)), ['{"grant":{"company":"secret"}}', '{"grant":null,"why":"No."}']);
  assert.deepEqual(phone.logs, []);
  const joined = app(); // a runtime that joins a company has no such line
  await joined.send({ phone: { id: 'dev_1' } });
  assert.deepEqual([joined.said, joined.logs], [[], []]);
});

test("the phone's networks: handed on as they came, before the reconnect of the same line; old and new partners pass over what they do not know", async () => {
  const order: unknown[] = [];
  const phone = app(undefined, { nets: (value, moved) => { order.push([value, moved]); }, reconnect: () => { order.push('reconnect'); } });
  const wifi = [{ name: 'wlan0', kind: 'wifi', addresses: ['192.0.2.23/24'] }];
  await phone.send({ nets: wifi });
  await phone.send({ reconnect: true, nets: [] });
  await phone.send({ reconnect: true }); // an app from before the list
  await phone.send({ nets: null }); // not a list: whoever keeps it decides (devices/phone-nets.ts)
  assert.deepEqual(order, [[wifi, false], [[], true], 'reconnect', 'reconnect', [null, false]]);
  assert.deepEqual([phone.said, phone.logs], [[], []], 'no answer, and no address in the log');
  const without = app(); // a runtime that keeps no list still redials by the same line
  await without.send({ nets: wifi });
  await without.send({ reconnect: true, nets: wifi });
  assert.deepEqual([without.did, without.said, without.logs], [['reconnect'], [], []]);
});

test('the key is the first line; what came with it waits in the same reader', async () => {
  const key = Buffer.alloc(32, 7).toString('base64');
  async function* lines(...all: string[]) { yield* all; }
  const both = lines(JSON.stringify({ key }), JSON.stringify({ join: CODE }));
  assert.deepEqual(await readKey(both), Buffer.alloc(32, 7));
  assert.deepEqual(await both.next(), { value: JSON.stringify({ join: CODE }), done: false });
  const why = async (...all: string[]) => (await readKey(lines(...all)) as { why: string }).why;
  assert.equal(await why(), 'stdin ended before the key came');
  for (const no of ['', 'no json', 'null', '{}', '{"key":7}', '{"key":""}', JSON.stringify({ key: key.slice(4) }), JSON.stringify({ key: `${key}\n${key}` }), JSON.stringify({ key: key.replace('=', '') }), JSON.stringify({ join: CODE })]) {
    assert.equal(await why(no, JSON.stringify({ key })), 'the first line held no key of 32 bytes', no); // and it is not looked for further on
  }
  const silent = { next: () => new Promise<never>(() => undefined) };
  assert.deepEqual(await readKey(silent, 20), { why: 'no key came within 0 seconds' });
});

test('awake: said once with the first hold and once after the last; a release counts once', () => {
  const said: boolean[] = [];
  const hold = awakeHolds((awake) => { said.push(awake); });
  const one = hold();
  const two = hold();
  one(); one();
  assert.deepEqual(said, [true]);
  two();
  assert.deepEqual(said, [true, false]);
  hold()();
  assert.deepEqual(said, [true, false, true, false]);
});

test("a linked PC's call holds the phone awake until it ends, also when it fails; a PC's own host is not asked", async () => {
  const said: boolean[] = [];
  const keepAwake = awakeHolds((awake) => { said.push(awake); });
  const services = (guestsKeepAwake?: true) => ({ host: { keepAwake, ...(guestsKeepAwake ? { guestsKeepAwake } : {}) }, devices: { list: () => [] } }) as unknown as RuntimeServices;
  const call = { name: 'shell.exec', args: {}, agentId: 'ag_1', runId: 'run_1' };
  await assert.rejects(runRemoteTool(services(true), call, 'dev_pc', new AbortController().signal)); // no registry here: the call fails
  assert.deepEqual(said, [true, false]);
  await assert.rejects(runRemoteTool(services(), call, 'dev_pc', new AbortController().signal));
  assert.deepEqual(said, [true, false]);
});

test('a refused list of network interfaces is an empty one, for the named import too', () => {
  const real = os.networkInterfaces;
  try {
    os.networkInterfaces = () => { throw new Error('uv_interface_addresses returned Unknown system error 13'); };
    tolerateHiddenInterfaces();
    assert.deepEqual(os.networkInterfaces(), {});
    assert.deepEqual(networkInterfaces(), {});
  } finally { os.networkInterfaces = real; syncBuiltinESMExports(); }
});

test('the PC inside a phone says which phone, to agents and in Settings › Devices', () => {
  const base = { role: 'home' as const, addresses: [], pairedAt: 1, status: 'online' as const, fingerprint: 'f', self: false };
  const phone: Device = { ...base, id: 'dev_s23', kind: 'phone', name: 'S23', n: 4, role: 'client', caps: {} };
  const inside: Device = { ...base, id: 'dev_in', kind: 'pc', name: 'S23 (Linux)', caps: { onPhone: 'dev_s23' } };
  const { note, ...where } = insideOf('dev_s23', [phone, inside]).insidePhone!;
  assert.deepEqual(where, { n: 4, name: 'S23' });
  assert.match(note, /no screen, no browser/);
  assert.deepEqual(insideOf(undefined, [phone]), {});
  assert.equal(insideHint(inside, [phone, inside]), 'Linux inside the Autark app on S23, no screen or browser');
  assert.equal(insideHint(inside, [inside]), 'Linux inside the Autark app of a phone, no screen or browser');
  assert.equal(insideHint(phone, [phone, inside]), '');
  assert.match(insideGoes(phone, [phone, inside]), /^S23 \(Linux\).*leaves with it\. $/);
  assert.equal(insideGoes(phone, [phone, { ...inside, status: 'revoked' }]), '');
  assert.equal(insideGoes({ ...phone, user: 1 }, [phone, { ...inside, user: 2 }]), '', 'another person\'s PC that says so stays');
  assert.equal(insideGoes(inside, [phone, inside]), '');
});

test('the question before Remove: for the PC this page is connected to it says what stops there and that nothing on it is deleted', () => {
  const pc = { id: 'dev_desk', kind: 'pc' as const, user: 1, self: false };
  assert.equal(removeBody(pc, [], true), 'It leaves the company on every device at once.');
  const window = 'It leaves the company on every device at once. Its agents stop. Nothing on it is deleted.';
  assert.equal(removeBody({ ...pc, self: true }, [], false), window);
  assert.equal(removeBody({ ...pc, self: true }, [], true), `${window} This phone goes on with another PC.`);
});

test('the question before Remove says how the device comes back: with one tap from another company that has it, or let in again', () => {
  const [phone, pc] = [{ kind: 'phone' as const, self: false }, { kind: 'pc' as const, self: false }];
  const at = (companies: string[], maybe: string[] = []) => ({ companies: companies.map((name) => ({ folder: name, name })), maybe });
  assert.equal(comesBack(phone, undefined, false), 'Checking your other companies…');
  assert.equal(comesBack(phone, null, false), 'To come back, it has to be let in again on a device of the company.', 'a device of another person');
  assert.equal(comesBack({ ...pc, self: true }, undefined, false), 'To come back, it may have to be let in again on a device of the company.', 'the PC this page is connected to');
  assert.equal(comesBack(phone, 'unknown', false), 'To come back, it may have to be let in again on a device of the company.', 'the other companies could not be asked');
  assert.equal(comesBack(phone, at([]), false), 'It comes back with one tap only from another company of yours that still has it. Otherwise it has to be let in again.');
  assert.equal(comesBack(phone, at(['North Star']), false), 'This phone is still in North Star. From there it can come back with one tap.');
  assert.equal(comesBack(pc, at(['North Star', 'Old Mill', 'Winery']), false), 'This PC is still in North Star, Old Mill and Winery. From there it can come back with one tap.');
  const elsewhere = 'A company you have only on another PC keeps it until you remove it there.';
  assert.equal(comesBack(phone, at(['North Star']), true), elsewhere, 'with the box ticked it leaves that one too, and the question says what the box does not reach');
  assert.equal(comesBack(phone, at(['North Star'], ['Winery']), true), `It may be in Winery too. Look there: from there it could come back with one tap. ${elsewhere}`);
  assert.equal(comesBack(phone, at([], ['Old Mill', 'Winery']), false), 'It may be in Old Mill and Winery too. Look there: from there it could come back with one tap.', 'no company here can say it for sure');
  assert.deepEqual(stillIn('Pixel', ['North Star', 'Winery']), { title: 'Pixel is still in North Star and Winery', body: 'It could not be removed there. Open that company and remove it there.' });
});
