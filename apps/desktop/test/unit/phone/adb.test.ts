// Phone use over ADB with a fake adb: command building, device selection, bounds validation,
// text escaping, key allow-list, screenshot downscale, and uiautomator XML parsing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { type AddressInfo, createServer } from 'node:net';
import { AdbPhone, type ExecResult } from '../../../src/runtime/phone/adb.ts';
import { adbServerRuns } from '../../../src/runtime/phone/adb-exec.ts';
import { inputText, keycode, sdkCandidates, shQuote } from '../../../src/runtime/phone/adb-args.ts';
import { parseBounds, parseDevices, parseDump, parseWmSize, renderDump, screenOf } from '../../../src/runtime/phone/uiautomator.ts';
import { encodePng, pngSize } from '../../../src/runtime/computer/png.ts';
import { MemoryLogger } from '../fakes.ts';
import { sentTo, utf8 } from './fakes.ts';
import { fakeSpawn, testSupervisor } from '../engines/fakes.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { phoneTools } from '../../../src/runtime/phone/tools.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const DUMP = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">
<node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.example" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[0,0][1080,2400]">
  <node index="0" text="" resource-id="android:id/content" class="android.widget.LinearLayout" package="com.example" content-desc="" clickable="false" enabled="true" bounds="[0,72][1080,2400]">
    <node index="0" text="Hello &amp; welcome" resource-id="com.example:id/title" class="android.widget.TextView" package="com.example" content-desc="" clickable="false" enabled="true" bounds="[42,200][1038,300]" />
    <node index="1" text="hunter2" resource-id="com.example:id/pin" class="android.widget.EditText" package="com.example" content-desc="" clickable="true" enabled="true" focused="true" password="true" bounds="[42,400][1038,520]" />
    <node index="2" text="" resource-id="com.example:id/send" class="android.widget.ImageButton" package="com.example" content-desc="Send" clickable="true" enabled="false" bounds="[900,2200][1040,2340]" />
  </node>
</node>
</hierarchy>`;

const stateDump = (args: string[], state = 'mWakefulness=Awake\n  KeyguardServiceDelegate\n   showing=false\nAutarkWindowFocus:\nmCurrentFocus=Window{abc u0 com.example/.Main}') =>
  args.some((arg) => arg.includes('dumpsys -t 2 power')) ? { stdout: utf8(state) } : undefined;

const DEVICES = 'List of devices attached\n192.168.1.20:37099      device product:oriole model:Pixel_6 device:oriole transport_id:3\nR58N123 unauthorized usb:1-1 transport_id:4\n\n';

function fakeAdb(answers: Array<(args: string[]) => Partial<ExecResult> | undefined> = []) {
  const calls: string[][] = [];
  const exec = async (command: string, line: string[], options?: { stdin?: string }) => {
    const args = sentTo(line, options);
    calls.push([command, ...args]);
    for (const answer of answers) {
      const result = answer(args);
      if (result) return { code: 0, stdout: new Uint8Array(), stderr: '', ...result };
    }
    if (args[0] === 'devices') return { code: 0, stdout: utf8(DEVICES), stderr: '' };
    return { code: 0, stdout: new Uint8Array(), stderr: '' };
  };
  const phone = new AdbPhone({ log: new MemoryLogger(), exec, finder: { find: async () => ({ command: 'C:\\sdk\\adb.exe', prefixArgs: [], path: 'C:\\sdk\\adb.exe' }) } });
  return { phone, calls };
}

test('KI-Runde 17.11.2026: the serials attached here are known without asking adb again (phone/linked.ts counts them as linked)', async () => {
  const { phone } = fakeAdb([
    (args) => (args[0] === 'connect' ? { stdout: utf8(`connected to ${args[1]}\n`) } : undefined),
    (args) => (args[0] === 'disconnect' ? { stdout: utf8(`disconnected ${args[1]}\n`) } : undefined),
  ]);
  assert.deepEqual(phone.attached(), [], 'nothing before the first answer');
  await phone.devices();
  assert.deepEqual(phone.attached(), ['192.168.1.20:37099'], 'only a phone in state "device"');
  await phone.connect('192.168.1.33:5555');
  assert.deepEqual(phone.attached().sort(), ['192.168.1.20:37099', '192.168.1.33:5555']);
  await phone.disconnect('192.168.1.33:5555');
  assert.deepEqual(phone.attached(), ['192.168.1.20:37099']);
});

test('the look at the start: on a Mac no adb server is started for it (macOS would ask for the local network), elsewhere the phones are listed', async () => {
  const look = async (platform: NodeJS.Platform, runs: boolean) => {
    const calls: string[] = [];
    const phone = new AdbPhone({ log: new MemoryLogger(), platform, serverRuns: async () => runs, finder: { find: async () => ({ command: '/sdk/adb', prefixArgs: [], path: '/sdk/adb' }) },
      exec: async (_command, args) => { calls.push(args.join(' ')); return { code: 0, stdout: utf8(DEVICES), stderr: '' }; } });
    await phone.firstLook();
    return { calls, installed: phone.installed(), attached: phone.attached() };
  };
  assert.deepEqual(await look('darwin', false), { calls: [], installed: true, attached: [] });
  assert.deepEqual(await look('darwin', true), { calls: ['devices -l'], installed: true, attached: ['192.168.1.20:37099'] });
  assert.deepEqual((await look('win32', false)).calls, ['devices -l']);
});

test('adb\'s server: its port on this PC answers, or it does not run', async () => {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  assert.equal(await adbServerRuns(port), true);
  server.close();
  await once(server, 'close');
  assert.equal(await adbServerRuns(port), false);
});

test('E.3: whether adb is installed here is known without running it, and a change of the attached phones is told once', async () => {
  let changes = 0;
  const answers = [DEVICES, DEVICES, 'List of devices attached\n\n'];
  const exec = async (_command: string, args: string[]) => ({ code: 0, stdout: utf8(args[0] === 'devices' ? answers.shift() ?? '' : ''), stderr: '' });
  const phone = new AdbPhone({ log: new MemoryLogger(), exec, changed: () => { changes += 1; }, finder: { find: async () => ({ command: 'C:\\sdk\\adb.exe', prefixArgs: [], path: 'C:\\sdk\\adb.exe' }) } });
  assert.equal(phone.installed(), false, 'not looked yet');
  assert.equal(await phone.available(), true);
  assert.equal(phone.installed(), true, 'found on disk, no adb run');
  await phone.devices();
  assert.equal(changes, 1, 'a phone came');
  await phone.devices();
  assert.equal(changes, 1, 'the same phones: nothing told');
  await phone.devices();
  assert.deepEqual([changes, phone.attached()], [2, []], 'the phone left the cable');
  const none = new AdbPhone({ log: new MemoryLogger(), finder: { find: async () => null }, exists: () => false });
  assert.equal(await none.available(), false);
  assert.equal(none.installed(), false);
});

test('uiautomator dumps become a compact outline; passwords are masked; bounds give tap points', () => {
  const nodes = parseDump(DUMP);
  assert.equal(nodes.length, 5);
  assert.equal(nodes[2].text, 'Hello & welcome');
  assert.equal(nodes[2].parent, 1);
  assert.equal(nodes[3].text, '••••••••');
  assert.deepEqual(nodes[4].bounds, [900, 2200, 1040, 2340]);
  assert.deepEqual(screenOf(nodes), { width: 1080, height: 2400 });
  const outline = renderDump(nodes);
  assert.equal(outline.text, [
    '- TextView "Hello & welcome" #title @540,250',
    '- EditText "••••••••" #pin (tap) @540,460 [focused]',
    '- ImageButton (Send) #send (tap) @970,2270 [disabled]',
  ].join('\n'));
  assert.equal(parseBounds('[1,2][1,9]'), undefined); // empty area
  assert.deepEqual(parseDevices(DEVICES), [
    { serial: '192.168.1.20:37099', state: 'device', model: 'Pixel 6', product: 'oriole', transport: '3' },
    { serial: 'R58N123', state: 'unauthorized', model: undefined, product: undefined, transport: '4' },
  ]);
  assert.deepEqual(parseWmSize('Physical size: 1080x2400\nOverride size: 720x1600'), { width: 720, height: 1600 });
});

test('commands are argument arrays with the selected device; text and keys are escaped and allow-listed', async () => {
  const { phone, calls } = fakeAdb([(args) => (args.includes('wm') ? { stdout: utf8('Physical size: 1080x2400') } : stateDump(args))]);
  await phone.tap(undefined, 540.4, 0);
  assert.deepEqual(calls.at(-1), ['C:\\sdk\\adb.exe', '-s', '192.168.1.20:37099', 'shell', 'input', 'tap', '540', '0']);
  await assert.rejects(phone.tap(undefined, 5000, 10), /outside the phone screen/);
  await assert.rejects(phone.tap(undefined, Number.NaN, 10), /x must be a finite number/);
  await phone.swipe(undefined, { x: 500, y: 1800 }, { x: 500, y: 600 }, 350);
  assert.deepEqual(calls.at(-1)!.slice(3), ['shell', 'input', 'swipe', '500', '1800', '500', '600', '350']);
  await phone.type(undefined, "it's here\nok");
  const typed = calls.filter((call) => call.includes('input') && (call.includes('text') || call.includes('keyevent')));
  assert.deepEqual(typed.slice(-3).map((call) => call.slice(4)), [['input', 'text', "'it'\\''s%shere'"], ['input', 'keyevent', 'KEYCODE_ENTER'], ['input', 'text', "'ok'"]]);
  await assert.rejects(phone.type(undefined, 'Grüße'), /ASCII text only/);
  assert.equal(await phone.key(undefined, 'back'), 'KEYCODE_BACK');
  assert.throws(() => keycode('power'), /not one of the keys this tool sends/);
  assert.equal(shQuote("a'b"), "'a'\\''b'");
  assert.equal(inputText('a b'), "'a%sb'");
  await phone.open(undefined, { url: 'https://example.com/x?y=1' });
  assert.deepEqual(calls.find((call) => call.includes('am'))!.slice(3), ['shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', "'https://example.com/x?y=1'"]);
  await assert.rejects(phone.open(undefined, { url: 'intent://evil' }), /Only http, https and tel/);
  await assert.rejects(phone.open(undefined, { package: 'rm -rf /' }), /package name/);
  await assert.rejects(phone.tap('R58N123', 1, 1), (error: unknown) => error instanceof WorkforceError && /accept the debugging prompt/.test(error.message));
});

test('ADB open skips the foreground app, opens behind a known lock and says so, and still opens on an unknown state', async () => {
  const active = fakeAdb([(args) => stateDump(args)]);
  assert.deepEqual(await active.phone.open(undefined, { package: 'com.example' }), { opened: 'com.example', already: true });
  const locked = fakeAdb([(args) => stateDump(args, 'mWakefulness=Awake\nisKeyguardShowing=true')]);
  assert.deepEqual(await locked.phone.open(undefined, { package: 'com.example' }), { opened: 'com.example', behind: true });
  const prompt = fakeAdb([(args) => stateDump(args, 'mWakefulness=Awake\n  KeyguardServiceDelegate\n   showing=false\nAutarkWindowFocus:\nmCurrentFocus=Window{abc u0 BiometricPrompt}')]);
  await assert.rejects(prompt.phone.open(undefined, { package: 'com.example' }), /Nothing was opened/);
  const unknown = fakeAdb();
  assert.deepEqual(await unknown.phone.open(undefined, { package: 'com.example' }), { opened: 'com.example', stateUnknown: true });
  for (const { calls } of [active, prompt]) assert.equal(calls.some((call) => call.includes('monkey')), false);
  for (const { calls } of [locked, unknown]) assert.equal(calls.filter((call) => call.includes('monkey')).length, 1);
  const failingDump = fakeAdb([(args) => stateDump(args) && { code: 1, stderr: 'dump timed out' }]);
  const open = phoneTools(failingDump.phone).find((tool) => tool.name === 'phone.open')!;
  const result = await open.run({ package: 'com.example' }, { status() {} } as unknown as ToolContext);
  assert.match(JSON.stringify(result), /Screen state unknown – look before the next step/);
  assert.equal(failingDump.calls.filter((call) => call.includes('monkey')).length, 1);
});

test('device selection: none, several, and missing adb give clear errors', async () => {
  const none = fakeAdb([(args) => (args[0] === 'devices' ? { stdout: utf8('List of devices attached\n\n') } : undefined)]);
  await assert.rejects(none.phone.key(undefined, 'home'), /No Android phone is connected/);
  const two = fakeAdb([(args) => (args[0] === 'devices' ? { stdout: utf8('List of devices attached\nA device model:One\nB device model:Two\n') } : undefined)]);
  await assert.rejects(two.phone.key(undefined, 'home'), /Several phones are connected \(A One, B Two\)/);
  await two.phone.key('B', 'home');
  assert.deepEqual(two.calls.at(-1)!.slice(1), ['-s', 'B', 'shell', 'input', 'keyevent', 'KEYCODE_HOME']);
  const missing = new AdbPhone({ log: new MemoryLogger(), exec: async () => ({ code: 0, stdout: new Uint8Array(), stderr: '' }), finder: { find: async () => null }, env: {}, platform: 'linux', home: '/home/x', exists: () => false });
  assert.equal(await missing.available(), false);
  await assert.rejects(missing.devices(), /adb \(Android platform tools\) is not installed/);
  const offline = fakeAdb([(args) => (args.includes('keyevent') ? { code: 1, stderr: 'error: device offline' } : undefined)]);
  await assert.rejects(offline.phone.key(undefined, 'home'), /not reachable/);
  assert.deepEqual(sdkCandidates({ ANDROID_HOME: 'C:\\Android' }, 'win32', 'C:\\Users\\me')[0], 'C:\\Android\\platform-tools\\adb.exe');
});

// 25.12.2026, S23: the app's channel ended during phone.open, and the answer was a bare "adb failed."
test('a link that goes while a command runs is named; while the phone is still there, or adb gives no list, it is adb that failed', async () => {
  const listed = 'List of devices attached\nA device model:One\n';
  const pressing = (after: string | undefined) => {
    let pressed = false;
    return fakeAdb([
      (args) => { if (!args.includes('keyevent')) return undefined; pressed = true; return { code: 1 }; },
      (args) => (args[0] !== 'devices' ? undefined : pressed && after === undefined ? { code: 1 } : { stdout: utf8(pressed ? after! : listed) }),
    ]);
  };
  for (const after of ['List of devices attached\n\n', 'List of devices attached\nA offline\n']) {
    const cut = pressing(after);
    await assert.rejects(cut.phone.key('A', 'home'), /broke off during this step, so it may have run or not/, after);
    assert.equal(cut.calls.filter((call) => call.includes('keyevent')).length, 1, 'nothing is sent a second time');
  }
  await assert.rejects(pressing(listed).phone.key('A', 'home'), /^WorkforceError: adb failed\.$/);
  await assert.rejects(pressing(undefined).phone.key('A', 'home'), /^WorkforceError: adb failed\.$/);

  // An app by its package and the screen's dump have a message of their own; monkey writes its arguments to stderr before anything else.
  const failing = (word: string, after: string, stderr = '') => {
    let failed = false;
    return fakeAdb([
      (args) => { if (!args.includes(word)) return undefined; failed = true; return { code: 1, stderr }; },
      (args) => (args[0] === 'devices' ? { stdout: utf8(failed ? after : listed) } : undefined),
    ]).phone;
  };
  const empty = 'List of devices attached\n\n';
  await assert.rejects(failing('monkey', empty, 'args: [-p, com.example]').open('A', { package: 'com.example' }), /broke off during this step/);
  await assert.rejects(failing('monkey', listed).open('A', { package: 'com.example' }), /com\.example could not be opened/);
  await assert.rejects(failing('uiautomator', empty).uiTree('A'), /broke off during this step/);
  await assert.rejects(failing('uiautomator', listed).uiTree('A'), /could not dump its screen/);
  await assert.rejects(failing('uiautomator', empty).uiTree('A', { passive: true }), (error: WorkforceError) => error.code === 'timeout', 'a wait looks again by itself');
});

test('screenshots come from exec-out screencap and are downscaled; the UI tree is dumped to a private path', async () => {
  const tall = { width: 1080, height: 2400, channels: 3 as const, pixels: new Uint8Array(1080 * 2400 * 3).fill(200) };
  const png = encodePng(tall);
  const { phone, calls } = fakeAdb([
    (args) => (args.includes('screencap') ? { stdout: png } : undefined),
    (args) => (args.includes('uiautomator') ? { stdout: utf8('UI hierchary dumped to: /data/local/tmp/workforce-ui.xml') } : undefined),
    (args) => (args.includes('cat') ? { stdout: utf8(DUMP) } : undefined),
  ]);
  const shot = await phone.screenshot();
  assert.deepEqual(calls.at(-1)!.slice(1), ['-s', '192.168.1.20:37099', 'exec-out', 'screencap', '-p']);
  assert.deepEqual(pngSize(shot.data), { width: 720, height: 1600 });
  assert.equal(shot.scale, 1.5);
  assert.deepEqual(shot.screen, { width: 1080, height: 2400 });
  const tree = await phone.uiTree();
  assert.equal(tree.count, 3);
  assert.ok(calls.some((call) => call.join(' ').endsWith('shell uiautomator dump /data/local/tmp/workforce-ui.xml')));
  await phone.tap(undefined, 1079, 2399); // size known from the dump: no extra wm size call
  assert.equal(calls.some((call) => call.includes('wm')), false);
  const black = fakeAdb([(args) => (args.includes('screencap') ? { stdout: utf8('not a png') } : undefined)]);
  await assert.rejects(black.phone.screenshot(), /returned no screenshot/);
});

test('adb runs as a supervised lease; output that arrives after the exit event is still read', async () => {
  const fake = fakeSpawn((call) => {
    setImmediate(() => {
      // Node may report 'exit' before the last stdout chunks of a large answer were read.
      call.child.exitCode = 0;
      call.child.emit('exit', 0, null);
      setTimeout(() => { call.child.stdout.write(Buffer.from(DEVICES)); call.child.stdout.end(); }, 15);
    });
  });
  const phone = new AdbPhone({ supervisor: testSupervisor(fake.spawn), log: new MemoryLogger(), finder: { find: async () => ({ command: 'C:\sdk\adb.exe', prefixArgs: [], path: 'C:\sdk\adb.exe' }) } });
  const devices = await phone.devices();
  assert.deepEqual(devices.map((device) => device.serial), ['192.168.1.20:37099', 'R58N123']);
  assert.equal(fake.calls[0].command, 'C:\sdk\adb.exe');
  assert.deepEqual(fake.calls[0].args, ['devices', '-l']);
  assert.deepEqual(fake.calls[0].options.stdio, ['ignore', 'pipe', 'pipe']);
});

test('what a step types and where it taps goes over stdin: adb is started without it, so no log of the phone holds it', async () => {
  let read = '';
  const fake = fakeSpawn((call) => {
    if (call.args.includes('sh')) call.child.stdin.on('data', (chunk: Buffer) => { read += chunk; });
    setImmediate(() => {
      if (call.args[0] === 'devices') call.child.stdout.write(Buffer.from(DEVICES));
      if (call.args.includes('wm')) call.child.stdout.write(Buffer.from('Physical size: 1080x2400'));
      call.child.stdout.end();
      call.child.exitCode = 0;
      call.child.emit('exit', 0, null);
    });
  });
  const phone = new AdbPhone({ supervisor: testSupervisor(fake.spawn), log: new MemoryLogger(), finder: { find: async () => ({ command: 'adb', prefixArgs: [], path: 'adb' }) } });
  await phone.type(undefined, 'hunter2');
  await phone.tap(undefined, 541, 1207);
  assert.equal(read, "{ input text 'hunter2'\n} </dev/null\nexit\n{ input tap 541 1207\n} </dev/null\nexit\n");
  assert.doesNotMatch(JSON.stringify(fake.calls.map((call) => call.args)), /hunter2|541|1207/);
  const steps = fake.calls.filter((call) => call.args.includes('sh'));
  assert.deepEqual(steps.map((call) => call.args.slice(2)), [['shell', 'sh'], ['shell', 'sh']]);
  assert.deepEqual(steps[0].options.stdio, ['pipe', 'pipe', 'pipe']);
});
