// The adb link repairs itself (adb-repair.ts, adb-link.ts): what is a hang and what is only slow, what is ended and what never, which steps
// run again, and that it happens once. The server is a real one on a port of its own (adb-server-fakes.ts); finding and ending the real
// process is adb-server.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appShell, shellDoors, type AppShell } from '../../../src/runtime/phone/app-shell.ts';
import { AdbLink, type AdbLinkDeps } from '../../../src/runtime/phone/adb-link.ts';
import { AppPhones } from '../../../src/runtime/phone/app-driver.ts';
import { mergedPhones } from '../../../src/runtime/phone/drivers.ts';
import { phoneList } from '../../../src/runtime/phone/list.ts';
import { realTimers } from '../../../src/runtime/flow/timers.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { recordingBus } from '../devices/fakes.ts';
import { MemoryLogger } from '../fakes.ts';
import { adbBench, CABLE, WAITS, WIFI } from './adb-server-fakes.ts';
import { phoneShell, until } from './shell-fakes.ts';

const LOOK_FIRST = /may have reached the phone, so I did not repeat it: look at the phone/;
const DONE = { code: 0, stdout: new Uint8Array(), stderr: '' };
/** The link alone, with a client of the test's own. */
const linkWith = (server: AdbLinkDeps['server'], exec: AdbLinkDeps['exec']) => new AdbLink({
  exec, server, attached: () => [], renewed: () => {}, log: new MemoryLogger(), timers: { ...realTimers, set: (fn, ms) => setTimeout(fn, ms) }, now: Date.now, waits: WAITS,
});

test('a server that takes connections and never answers is ended once, a fresh one runs, the phones are back, and the step comes through', async (t) => {
  const h = await adbBench(t);
  await h.phone.devices();
  h.hangs = true;
  assert.equal((await h.phone.state(CABLE)).serial, CABLE);
  assert.deepEqual(h.ended, [4242]);
  assert.equal(h.starts, 1);
  assert.equal(h.count(`connect ${WIFI}`), 1, 'the phone on the network is connected again');
  assert.equal(h.phone.trouble(), undefined);
  assert.equal(h.phone.repairing(), false);
});

test('without the repair the same step runs into its time limit (as on 23.12.2026)', async (t) => {
  const h = await adbBench(t);
  const before = h.build({ server: undefined });
  t.after(() => before.stop());
  await before.devices();
  h.hangs = true;
  await assert.rejects(before.state(CABLE), /did not answer in time/);
  assert.deepEqual([h.ended, h.starts], [[], 0]);
});

test('a server that answers slowly, a slow phone and a long file transfer are left alone', async (t) => {
  const h = await adbBench(t);
  await h.phone.devices();
  h.slowMs = WAITS.answer / 4;
  h.phoneMs = 500;
  let asked = 0;
  const { says } = h.server;
  h.server.says = (ms) => { asked++; return says(ms); };
  let pushes = 0;
  const push = linkWith(h.server, async () => { pushes++; await new Promise((resolve) => { setTimeout(resolve, 600); }); return DONE; })
    .run(['-s', WIFI, 'push', 'film.mp4', '/sdcard/film.mp4'], { timeoutMs: 5_000, maxBytes: 1000 });
  const [state] = await Promise.all([h.phone.state(CABLE), push]);
  assert.equal(state.serial, CABLE);
  assert.ok(asked >= 4, 'both asked meanwhile, and each heard that the server is well');
  assert.deepEqual([pushes, h.ended, h.starts, h.count('connect')], [1, [], 0, 0]);
});

test('one that is silent once and then answers is slow, not hung', async (t) => {
  const h = await adbBench(t);
  await h.phone.devices();
  h.phoneMs = 500;
  let asked = 0;
  const { says } = h.server;
  h.server.says = async (ms) => (asked++ === 0 ? 'silent' : says(ms));
  assert.equal((await h.phone.state(CABLE)).serial, CABLE);
  assert.ok(asked >= 2, 'it was asked again');
  assert.deepEqual([h.ended, h.starts], [[], 0]);
});

test('steps that meet the same hang share one repair', async (t) => {
  const h = await adbBench(t);
  await h.phone.devices();
  h.hangs = true;
  const states = await Promise.all([h.phone.state(CABLE), h.phone.state(WIFI), h.phone.uiTree(CABLE).catch((error: Error) => error.message), h.phone.state(CABLE)]);
  assert.deepEqual([states[0].serial, states[1].serial, states[3].serial], [CABLE, WIFI, CABLE]);
  assert.match(String(states[2]), /no UI tree/, 'it was asked again too; this phone has no tree');
  assert.deepEqual([h.ended.length, h.starts], [1, 1]);
});

test('a tap or a typed text that met the hang is not sent again, and the agent hears it; what only reads is', async (t) => {
  const h = await adbBench(t);
  await h.phone.devices();
  h.on = (command) => { if (command.includes('input ')) { h.hangs = true; h.on = () => {}; } };
  await assert.rejects(h.phone.tap(CABLE, 5, 5), LOOK_FIRST);
  assert.equal(h.count('input tap'), 1);
  assert.deepEqual([h.ended.length, h.starts], [1, 1], 'the link is repaired all the same');
  await h.phone.tap(CABLE, 5, 5);
  assert.equal(h.count('input tap'), 2, 'the next one goes through');
});

test('a hang met before the tap costs only the time: the size is read again, then the tap goes out once', async (t) => {
  const h = await adbBench(t);
  await h.phone.devices();
  h.hangs = true;
  await h.phone.tap(CABLE, 5, 5);
  assert.deepEqual([h.count('wm size'), h.count('input tap'), h.starts], [2, 1, 1]);
});

test('a step stopped during the repair is not run again', async (t) => {
  const h = await adbBench(t);
  await h.phone.devices();
  h.hangs = true;
  const stop = new AbortController();
  h.ending = () => stop.abort(new Error('stopped by the person'));
  await assert.rejects(h.phone.state(CABLE, { signal: stop.signal }), /stopped by the person/);
  assert.equal(h.count('dumpsys'), 1);
  assert.equal(h.starts, 1);
});

test('a fresh server that hangs as well: said plainly, and no second one is ended within the minute', async (t) => {
  const h = await adbBench(t);
  await h.phone.devices();
  h.hangs = h.freshHangs = true;
  await assert.rejects(h.phone.state(CABLE), /hung here and was restarted, but the fresh one does not answer either\. Close programs that use adb too/);
  await assert.rejects(h.phone.state(CABLE), /does not answer either/);
  assert.deepEqual([h.ended.length, h.starts], [1, 1]);
  assert.match(h.phone.trouble() ?? '', /does not answer either/, 'phone.status has it');
  h.hangs = false; // it came to itself
  assert.equal((await h.phone.state(CABLE)).serial, CABLE);
  assert.equal(h.phone.trouble(), undefined);
});

test('another program on the port is never ended, and the message names it', async (t) => {
  const h = await adbBench(t);
  await h.phone.devices();
  h.hangs = true;
  h.holder = { pid: 77, name: 'mirror.exe' };
  await assert.rejects(h.phone.state(CABLE), /port \d+ belongs to another program, "mirror\.exe" \(process 77\)\. I left it alone/);
  assert.deepEqual([h.ended, h.starts], [[], 0]);
});

test('a holder nobody can see is not guessed', async (t) => {
  const h = await adbBench(t);
  await h.phone.devices();
  h.hangs = true;
  h.holder = undefined;
  await assert.rejects(h.phone.state(CABLE), /I cannot see which program holds port \d+\. Close programs/);
  assert.deepEqual([h.ended, h.starts], [[], 0]);
});

test('a server that answers again before it is ended lives on, and the step runs again', async (t) => {
  const h = await adbBench(t);
  await h.phone.devices();
  h.hangs = true;
  let asked = 0;
  const { says } = h.server;
  h.server.says = async (ms) => { const said = await says(ms); if (++asked === 2) h.hangs = false; return said; };
  assert.equal((await h.phone.state(CABLE)).serial, CABLE);
  assert.equal(asked, 3, 'silent twice, and asked once more right before the end');
  assert.deepEqual([h.ended, h.starts], [[], 0]);
});

test('who holds the port is looked up while the server has its second chance, and never kept for a later hang', async (t) => {
  const h = await adbBench(t);
  let asked = 0;
  let lookedAfter = -1;
  const { says } = h.server;
  h.looked = () => { lookedAfter = asked; };
  h.server.says = async (ms) => { const first = asked++ === 0; return first ? 'silent' : await says(ms); };
  let refuses = false;
  const link = linkWith(h.server, async (args) => {
    if (args[0] === 'start-server') { refuses = false; h.starts++; h.hangs = false; return DONE; }
    if (refuses) return { code: 1, stdout: new Uint8Array(), stderr: '* cannot connect to daemon' };
    await new Promise((resolve) => { setTimeout(resolve, 200); });
    return DONE;
  });
  const read = () => link.run(['-s', CABLE, 'shell', 'true'], { timeoutMs: 5_000, maxBytes: 1000 }, { again: true });
  await read();
  assert.ok(lookedAfter === 1 || lookedAfter === 2, 'looked up beside the second question, not after it');
  assert.deepEqual([h.ended, h.starts], [[], 0], 'it answered the second time');
  h.holder = { pid: 4343, name: 'adb.exe' }; // another server by now
  h.server.end = async (holder) => { h.ended.push(holder.pid); h.hangs = false; h.server.says = async () => (h.starts ? 'answers' : 'none'); return true; };
  h.hangs = refuses = true;
  assert.equal((await read()).code, 0);
  assert.deepEqual([h.ended, h.starts], [[4343], 1]);
});

test('one stuck phone while the server is well: only its own connection is renewed', async (t) => {
  for (const [serial, renewed] of [[CABLE, [`-s ${CABLE} reconnect`]], [WIFI, [`disconnect ${WIFI}`, `connect ${WIFI}`]]] as const) {
    const h = await adbBench(t);
    await h.phone.devices();
    h.stuck.add(serial);
    assert.equal((await h.phone.state(serial)).serial, serial);
    assert.deepEqual(h.sent.filter((command) => /connect/.test(command)), renewed);
    assert.equal(h.sent.filter((command) => command.startsWith('-s') && !command.includes(serial)).length, 0, 'the other phone hears nothing');
    assert.deepEqual([h.ended, h.starts], [[], 0]);
  }
});

test('a phone that stays stuck: said plainly with what helps, and its connection is not renewed again and again', async (t) => {
  const h = await adbBench(t);
  await h.phone.devices();
  h.stuck.add(CABLE);
  h.dead = true;
  await assert.rejects(h.phone.state(CABLE), /does not answer over adb, although adb itself works\. I renewed its connection and it still does not\. Unlock the phone/);
  await assert.rejects(h.phone.state(CABLE), /did not answer in time/);
  assert.equal(h.count(`-s ${CABLE} reconnect`), 1);
  assert.equal((await h.phone.state(WIFI)).serial, WIFI);
});

test('a number adb gave a connection (-t) holds for one server: a read goes to the same phone by its serial, a change is not sent', async (t) => {
  const h = await adbBench(t);
  const sent: string[] = [];
  const link = linkWith(h.server, async (args) => { sent.push(args.join(' ')); return DONE; });
  const options = { timeoutMs: 1000, maxBytes: 1000 };
  const now = { serial: CABLE, state: 'device', transport: '3', link: link.mark(CABLE) };
  const old = { ...now, link: 'an earlier server' };
  await link.run(['-t', '3', 'install', 'a.apk'], options, { device: now });
  await link.run(['-t', '3', 'shell', 'getprop'], options, { device: old, again: true });
  await assert.rejects(link.run(['-t', '3', 'install', 'a.apk'], options, { device: old }), /renewed meanwhile, so nothing was sent/);
  assert.deepEqual(sent, ['-t 3 install a.apk', `-s ${CABLE} shell getprop`]);
});

test('a phone that comes through the Autark app gets its link again after the repair, and a step on the old serial goes there', async (t) => {
  const PIXEL = 'dev_pixel0000001';
  const { bus } = recordingBus();
  const app = phoneShell(bus, PIXEL);
  let shell: AppShell | undefined;
  const h = await adbBench(t, { doors: shellDoors(() => shell!) });
  shell = appShell({ bus, adb: h.phone, log: new MemoryLogger(), useOf: () => 'on', direct: () => true, agentsOff: () => false });
  t.after(() => shell!.stop());
  const first = (await shell.open(PIXEL)).serial!;
  assert.match(first, /^127\.0\.0\.1:\d+$/);
  assert.equal((await h.phone.state(first)).serial, first);
  h.hangs = true;
  const during: Array<[boolean, boolean]> = [];
  h.ending = () => { during.push([h.phone.repairing(PIXEL), h.phone.repairing(first)]); };
  await h.phone.state(first);
  assert.deepEqual(during, [[true, true]], 'phone.status can say so meanwhile');
  const second = shell.serialOf(PIXEL)!;
  assert.match(second, /^127\.0\.0\.1:\d+$/);
  assert.notEqual(second, first);
  assert.deepEqual([h.ended.length, h.starts, app.asked.filter((one) => one.do === 'open').length], [1, 1, 2]);
  assert.equal(h.phone.repairing(PIXEL), false);
  await h.phone.state(first);
  assert.ok(h.sent.at(-1)!.startsWith(`-s ${second} `));
});

test('while adb is repaired phone.status answers at once and says so for each phone, and afterwards that the link is up', async (t) => {
  const h = await adbBench(t);
  const app = new AppPhones({ bus: recordingBus().bus, devices: () => [] });
  const phones = mergedPhones(h.phone, app);
  const ctx = { status: () => undefined, runId: 'run_1', services: { paths: { data: '' }, devices: { list: () => [] } } } as unknown as ToolContext;
  const status = async () => (await phoneList(phones as never, ctx)).content.map((part) => ('text' in part ? part.text : '')).join('');
  assert.equal((await status()).match(/adb link up/g)?.length, 2);
  h.hangs = true;
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  h.server.holder = async () => { await held; return h.holder; };
  const step = h.phone.state(CABLE);
  await until(() => h.phone.repairing(CABLE), 'the repair');
  const during = await status();
  assert.equal(during.match(/adb link being repaired \(ready again in a few seconds\)/g)?.length, 2, during);
  release();
  await step;
  assert.equal((await status()).match(/adb link up/g)?.length, 2);
});
