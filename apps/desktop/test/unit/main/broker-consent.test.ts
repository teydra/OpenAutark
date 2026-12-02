// Autark's dialog before the Windows prompt (main/broker-consent.ts, 01.12.2026): what it says, whose handle the prompt
// is raised over, a dialog that went away is no answer, and the answer file every company of the Windows user shares.
// Owns: these assertions only. Never: electron, PowerShell or the person's files (a temp folder stands for Local AppData).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BROKER_DIALOG, askForBroker, brokerMemory, desktopBroker, windowHandle } from '../../../src/main/broker-consent.ts';

function app(response = 0, patch: { destroyed?: boolean } = {}) {
  const order: string[] = [];
  const handle = Buffer.alloc(8);
  handle.writeBigUInt64LE(197622n);
  const window = { getNativeWindowHandle: () => handle, isDestroyed: () => patch.destroyed === true };
  return {
    order, window,
    app: { show: () => { order.push('show'); }, browserWindow: window },
    dialog: { showMessageBox: async (parent: typeof window, box: unknown) => { order.push('dialog'); assert.equal(parent, window); assert.equal(box, BROKER_DIALOG); return { response }; } },
  };
}

test('the dialog says that Windows asks next, what for and that it can be skipped, and offers "Set up now" and "Later"', () => {
  assert.deepEqual(BROKER_DIALOG.buttons, ['Set up now', 'Later']);
  assert.equal(BROKER_DIALOG.cancelId, 1, 'Escape and the close box are Later');
  assert.equal(BROKER_DIALOG.detail, 'Windows will ask once for permission to install the desktop broker, which lets agents in Trust AI mode operate the lock screen and Windows prompts. You can skip this and set it up later in Settings › General.');
});

test('the app window comes up first, the dialog stands on it, and "Set up now" hands over its native handle', async () => {
  const yes = app(0);
  assert.deepEqual(await askForBroker(yes.app, yes.dialog), { setUp: true, owner: '197622' });
  assert.deepEqual(yes.order, ['show', 'dialog']);
  const later = app(1);
  assert.deepEqual(await askForBroker(later.app, later.dialog), { setUp: false });
});

test('no window, or one that closed under the dialog, is no answer', async () => {
  const gone = app(0, { destroyed: true });
  assert.deepEqual(await askForBroker(gone.app, gone.dialog), { setUp: false, unanswered: true });
  assert.deepEqual(await askForBroker(null, gone.dialog), { setUp: false, unanswered: true });
  const bare = app(0);
  assert.deepEqual(await askForBroker({ show: () => {}, browserWindow: null }, bare.dialog), { setUp: false, unanswered: true });
  assert.deepEqual(bare.order, []);
});

test('the window handle reads as a number on 64-bit and 32-bit Windows', () => {
  const wide = Buffer.alloc(8);
  wide.writeBigUInt64LE(0x1_0000_0001n);
  assert.equal(windowHandle(wide), '4294967297');
  const extended = Buffer.alloc(8);
  extended.writeBigInt64LE(-1071377000n);
  assert.equal(windowHandle(extended), '-1071377000', 'sign-extended: still within the script\'s [long]');
  const narrow = Buffer.alloc(4);
  narrow.writeUInt32LE(0x000a0b0c);
  assert.equal(windowHandle(narrow), String(0x000a0b0c));
});

test('the answer lies in the Windows user\'s Local AppData, so every company reads it; damage or a full disk never throws', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autark broker answer '));
  try {
    const first = brokerMemory(dir);
    assert.equal(first.read(), undefined);
    first.write({ build: 'build-1', answer: 'later' });
    const file = path.join(dir, 'AutarkDesktopBroker', 'setup-answer.json');
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { build: 'build-1', answer: 'later' });
    assert.deepEqual(brokerMemory(dir).read(), { build: 'build-1', answer: 'later' }, 'another company');
    for (const damage of ['', 'null', '{"build":1,"answer":"later"}', '{"build":"b","answer":"yes"}']) {
      writeFileSync(file, damage);
      assert.equal(brokerMemory(dir).read(), undefined, damage);
    }
    const lines: string[] = [];
    const blocked = brokerMemory(file, (line) => lines.push(line)); // a file where the folder would be
    blocked.write({ build: 'build-1', answer: 'declined' });
    assert.deepEqual(blocked.read(), { build: 'build-1', answer: 'declined' });
    assert.match(lines[0]!, /^desktop broker answer not saved: /);
    const none = brokerMemory(undefined);
    none.write({ build: 'build-1', answer: 'failed' });
    assert.deepEqual(none.read(), { build: 'build-1', answer: 'failed' });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('wired up, "Set up now" runs the script for the window that was clicked; "Later" is remembered', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autark broker wiring '));
  try {
    const run = async (response: number) => {
      const fake = app(response);
      const started: string[][] = [];
      const control = desktopBroker({
        platform: 'win32', packaged: true, testMode: false, background: false, root: 'C:\\Autark\\resources\\app.asar', exe: 'C:\\Autark\\Autark.exe',
        localAppData: dir, window: () => fake.app, dialog: fake.dialog, exists: () => true, build: () => `build-${response}`, lock: { take: () => true, release: () => {} },
        start: (_command, args) => {
          started.push(args);
          const child = new EventEmitter();
          setImmediate(() => child.emit('exit', args.includes('-Check') ? 2 : 1223, null));
          return child;
        },
      });
      await control.start();
      return { started, state: control.status() };
    };
    const yes = await run(0);
    assert.deepEqual(yes.started[1]!.slice(-2), ['-OwnerWindow', '197622']);
    assert.deepEqual(brokerMemory(dir).read(), { build: 'build-0', answer: 'declined' });
    const later = await run(1);
    assert.ok(later.started.every((args) => args.includes('-Check')));
    assert.deepEqual(brokerMemory(dir).read(), { build: 'build-1', answer: 'later' });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
