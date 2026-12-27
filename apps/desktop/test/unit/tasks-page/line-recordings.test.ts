// T123 (19.12.2026): "after a crash, close or failed transcription both are still there and a new task can be made from it":
// a recording of the Tasks field that was not heard is a chip of the unsent line (and goes with the task), also when its
// upload had to wait for the link or the page was left; heard again, its words take its place. The feedback form, whose field
// has no such line, keeps its behaviour.
// Owns: these assertions only. Never: a real microphone or runtime (lib/dictation.ts's take is faked, as in composer-send-take).

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { resolve } from 'node:path';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import { dictation } from '../../../src/ui/lib/dictation.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';

Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: { getUserMedia: () => undefined } }, configurable: true });
(globalThis as { AudioContext?: unknown }).AudioContext ??= class {};
const may = (...allowedMethods: string[]) => { session.value = { kind: 'person', person: { id: 'per_tasks' }, allowedMethods, capabilities: [] } as unknown as SessionInfo; }; // a line of this page only: no tasks.saveDraft
may('files.upload', 'voice.transcribe');
(rpc as unknown as { call: unknown }).call = async () => ({ ok: true });

const ref = (id: string) => ({ id, name: `${id}.wav`, mime: 'audio/wav', size: 5 });
const fake = dictation as unknown as Record<string, unknown>;
let started: { owner?: string } | undefined;
let finish: () => Promise<unknown> = async () => ({ text: '' });
let heard: () => Promise<{ text: string }> = async () => ({ text: '' });
let cancels = 0;
fake.start = async (_ended: unknown, options: { owner?: string }) => { started = options; };
fake.finish = () => finish();
fake.hear = () => heard();
fake.cancel = () => { cancels += 1; };
fake.keep = async () => ({ kept: [{ ref: ref('whole') }], lost: 0 });

const { takeStore } = await import('../../../src/ui/lib/take-store.ts');
const { toasts } = await import('../../../src/ui/lib/toasts.ts');
const voice = await import('../../../src/ui/chat/composer/voice.ts');
const { flushHeld } = await import('../../../src/ui/chat/composer/held-takes.ts');
const { draftFor } = await import('../../../src/ui/chat/composer/draft.ts');
const { stopFieldTake } = await import('../../../src/ui/tasks/use-dictation.ts');
const { clearLine, lineOf } = await import('../../../src/ui/tasks/page-state.ts');
const { startLineSync } = await import('../../../src/ui/tasks/line-sync.ts');
const { keepOf } = await import('../../../src/ui/chat/composer/field-words.ts');
const fields = await import('../../../src/ui/chat/composer/field-words.ts');

const src = resolve(import.meta.dirname, '../../../src/ui');
/** boot/desktop.ts draws panels (no node import): its stopAllVoice alone, over the real dictation. */
function stopAllVoice(): void {
  const body = /export function stopAllVoice\(\): void \{([\s\S]*?)\n\}/.exec(readFileSync(resolve(src, 'boot/desktop.ts'), 'utf8').replaceAll('\r\n', '\n'))![1]!;
  const around = {
    ...voice, ...fields, stopFieldTake, callRequest: { value: null }, callLink: { value: null }, realtimeChat: { peek: () => null }, voiceSessions: { peek: () => [] },
    stopRealtime() {}, stopVoice() {}, stopRecordings() {},
  };
  Function(...Object.keys(around), body)(...Object.values(around));
}
/** The field's hook as a page shows it, without a page: `leave` is what its unmount does. */
function field(key: string) {
  const path = resolve(src, 'tasks/use-dictation.ts');
  const req = createRequire(path);
  const mount = (run: () => () => void) => { leave = run(); };
  const hooks = { useEffect: mount, useLayoutEffect: mount };
  let leave = () => undefined as void;
  const code = stripTypeScriptTypes(readFileSync(path, 'utf8')).replaceAll('export ', '')
    .replace(/^import \{([^}]*)\} from '([^']*)';/gm, (_all, names: string, from: string) => `const {${names.replaceAll(' as ', ': ')}} = need('${from}');`).replace(/^import type.*$/gm, '');
  const hook = Function('need', `${code}\nreturn useFieldDictation;`)((id: string) => (id === 'preact/hooks' ? hooks : req(id))) as (key: string, append: (said: string) => void) => { again?: unknown };
  return { shown: hook(key, say), leave };
}

startLineSync();
const line = lineOf('main');
const KEY = 'tasks:main';
const say = (words: string) => { line.text.value = `${line.text.peek()} ${words}`.trim(); };
const start = (key = KEY) => voice.startDictation(key, undefined, { attach: false });
const names = () => line.files.peek().map((file) => file.fileId);
const settle = async () => { for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
beforeEach(() => { clearLine(line); toasts.value = []; cancels = 0; });

test('a take that was not heard is a chip of the line; heard again its words take its place', async () => {
  await start();
  finish = async () => ({ text: 'Buy', kept: [{ ref: ref('one'), error: 'No engine.' }] });
  say(await stopFieldTake(KEY, say));
  assert.deepEqual([line.text.peek(), names()], ['Buy', ['one']]);
  heard = async () => { throw new Error('still not'); };
  toasts.peek().at(-1)!.action!.run(); await settle();
  assert.deepEqual(names(), ['one'], 'a second failure keeps it, once');
  heard = async () => ({ text: 'milk' });
  toasts.peek().at(-1)!.action!.run(); await settle();
  assert.deepEqual([line.text.peek(), names()], ['Buy milk', []]);
});

test('a piece whose upload waits for the link belongs to the line: it joins it once uploaded, also with no field open and after a restart', async () => {
  await start();
  assert.equal(started?.owner, KEY, 'a held piece knows its line');
  const piece = await takeStore.hold(new Blob([new Uint8Array(5)], { type: 'audio/wav' }), 'take.wav', KEY);
  finish = async () => ({ text: '', kept: [{ held: piece }] });
  await stopFieldTake(KEY, say);
  assert.deepEqual(names(), [], 'nothing without a file id goes into the line');
  let report: (held: typeof piece, up: ReturnType<typeof ref>) => void = () => undefined;
  const flush = takeStore.flush;
  (takeStore as { flush: unknown }).flush = async (_upload: unknown, onUploaded: typeof report) => { report = onUploaded; };
  try {
    flushHeld(); // a field's recording has no chat or draft chip to retry
    report(piece, ref('two'));
    report({ ...piece, key: 'of-an-earlier-page' }, ref('three'));
    assert.deepEqual(names(), ['two', 'three']);
    assert.deepEqual(draftFor(KEY).peek().attachments, [], 'no chat draft of that name');
    heard = async () => ({ text: 'from the earlier page' });
    toasts.peek().at(-1)!.action!.run(); await settle();
    assert.deepEqual([line.text.peek(), names()], ['from the earlier page', ['two']]);

    await start(); // uploaded while the take still runs: one chip, one offer
    toasts.value = [];
    report({ ...piece, key: 'running' }, ref('four'));
    assert.deepEqual(names(), ['two'], 'the new chip waits for Stop');
    assert.equal(toasts.peek().length, 0);
    finish = async () => ({ text: '', kept: [{ held: { ...piece, key: 'running' } }] });
    await stopFieldTake(KEY, say);
    assert.deepEqual(names(), ['two', 'four']);
    assert.equal(toasts.peek().at(-1)?.action?.label, 'Transcribe again');

    await start();
    toasts.value = [];
    report({ ...piece, key: 'cancelled' }, ref('five'));
    const cancel = voice.takeCancel(KEY);
    assert.ok(cancel);
    cancel.run();
    assert.equal(cancels, 1);
    assert.deepEqual(names(), ['two', 'four'], 'Cancel discards only the new recording, even after its upload');
    assert.equal(toasts.peek().length, 0);
  } finally { (takeStore as { flush: unknown }).flush = flush; await takeStore.drop(piece.key); }
});

test('a cancel captured before the Tasks field stopped cannot discard another field’s take', async () => {
  await start();
  const cancel = voice.takeCancel(KEY);
  assert.ok(cancel);
  finish = async () => ({ text: 'Done' });
  assert.equal(await stopFieldTake(KEY, say), 'Done');
  await start('feedback');
  try {
    cancel.run();
    assert.equal(voice.dictating.peek(), 'feedback');
    assert.equal(cancels, 0);
  } finally { await voice.cancelDictation(); }
});

test('the app\'s "End" while the Tasks field dictates: the words go into the line', async () => {
  await start();
  finish = async () => ({ text: 'Call Anna' });
  stopAllVoice(); await settle();
  assert.equal(line.text.peek(), 'Call Anna');
  assert.equal(draftFor(KEY).peek().text, '');
});

test('leaving the Tasks page while its field dictates ends the take into the line', async () => {
  const page = field(KEY);
  assert.equal(typeof page.shown.again, 'function', 'a kept recording can be heard again here');
  await start();
  finish = async () => ({ text: 'half a thought', kept: [{ ref: ref('six') }] });
  page.leave(); await settle();
  assert.deepEqual([line.text.peek(), names(), cancels], ['half a thought', ['six'], 0]);
});

test('where nothing can hear, the recording itself is in the line, without a retry that cannot work', async () => {
  may('files.upload');
  try {
    await start();
    await stopFieldTake(KEY, say);
    assert.deepEqual([names(), cancels], [['whole'], 0]);
    assert.equal(toasts.peek().some((toast) => toast.action), false);
    assert.equal(field(KEY).shown.again, undefined);
  } finally { may('files.upload', 'voice.transcribe'); }
});

test('the feedback form has no such line: nothing is kept for it', async () => {
  assert.equal(keepOf('feedback'), undefined);
  await start('feedback');
  assert.equal(started?.owner, undefined);
  finish = async () => ({ text: 'words', kept: [{ ref: ref('five') }] });
  const got: string[] = [];
  assert.equal(await stopFieldTake('feedback', (words) => got.push(words)), 'words');
  assert.deepEqual(names(), []);
  assert.equal(toasts.peek().at(-1)?.action?.label, 'Transcribe again');
  assert.equal(cancels, 0);
});
