// Dictating at the PC with Claude Code as what hears (settings/claude-ear.ts, lib/live-ear.ts, settings/claude-yes.ts): its words come into
// the draft; it does not start, or hears nothing: the question comes back with one sentence why and the recording is kept, or something else
// hears the take. The real voice.ts and dictation.ts over stand-ins for Claude Code, the microphone and the link.
// Owns: these assertions. Never: the program (test/unit/voice/claude-ear*.test.ts), a real microphone or runtime.

import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { DictationDeps } from '../../../src/ui/lib/dictation.ts';
import type { LocalSpeechModels } from '../../../src/shared/model/local-speech-models.ts';

// The desktop window, before the page's modules look (lib/platform.ts); the dialog is asked here instead of drawn.
const globals = globalThis as unknown as Record<string, unknown>;
globals.window = { workforce: { connect() { /* the link is a stand-in */ }, platform: 'win32' }, addEventListener() { /* 'online' */ }, removeEventListener() { /* the same */ } };
globals.AudioContext = class {};
(navigator as unknown as { mediaDevices: unknown }).mediaDevices = { getUserMedia() { return undefined; } };
let says: boolean[] = [];
let dialogs: string[] = [];
globals.askedByTest = (dialog: { title: string }) => { dialogs.push(dialog.title); return says.shift() ?? false; };
registerHooks({ resolve: (specifier, context, next) => (specifier.endsWith('/dialog.tsx')
  ? { url: 'data:text/javascript,export const confirm = async (dialog) => globalThis.askedByTest(dialog);', shortCircuit: true } : next(specifier, context)) });

const { dictation } = await import('../../../src/ui/lib/dictation.ts');
const voice = await import('../../../src/ui/chat/composer/voice.ts');
const { draftFor, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { session } = await import('../../../src/ui/lib/session.ts');
const { toasts } = await import('../../../src/ui/lib/toasts.ts');
const { closeHearAsk, dictateNow, hearAsk, restClaude } = await import('../../../src/ui/settings/hear-choice.ts');
const { acceptClaude } = await import('../../../src/ui/settings/claude-yes.ts');
const { localModels } = await import('../../../src/ui/settings/speech-models.ts');

const settle = async () => { for (let round = 0; round < 10; round += 1) await new Promise((resolve) => setImmediate(resolve)); };
const select = { start: 4, end: 4, focused: true };
const found = (hears: LocalSpeechModels['hears'], claude: object = { can: true, on: true, again: false }) => ({ models: [], engine: { ready: true }, hears, claude }) as unknown as LocalSpeechModels;

let calls: string[] = [];
const mic = { opened: 0, speak: () => undefined as void };
let heardElsewhere = 0;

/** The PC's window: what else hears, and what Claude Code does when it is asked. */
function pc(id: string, hears: LocalSpeechModels['hears'], claude: { start?: () => Promise<unknown>; stop?: () => Promise<unknown> } = {}): string {
  const key = `local:${id}`;
  session.value = { kind: 'owner', secure: true, allowedMethods: ['files.upload', 'voice.transcribe', 'voice.localModels'] } as never;
  updateDraft(key, { text: 'Note' });
  localModels.value = found(hears);
  (rpc.status as unknown as { value: string }).value = 'open';
  (rpc as unknown as { call: unknown }).call = async (method: string) => {
    calls.push(method);
    if (method === 'voice.claudeStart') return await claude.start?.() ?? { ok: true };
    if (method === 'voice.claudeStop') return await claude.stop?.() ?? { text: '' };
    if (method === 'voice.localModels') return localModels.peek();
    return { ok: true };
  };
  let cut = false;
  (dictation as unknown as { deps: DictationDeps }).deps = {
    now: () => 0, problem: () => undefined,
    openMicrophone: async (onSamples) => {
      calls.push('microphone');
      mic.opened += 1;
      mic.speak = () => onSamples(new Float32Array(512).fill(0.25), 16_000);
      return { close() { return undefined; } };
    },
    cutter: () => ({ push: (block) => (block.length && !cut ? (cut = true, { pcm: [new Uint8Array(38400).fill(60)], ms: 1200 }) : null), flush: () => null }),
    upload: async () => ({ id: 'a', name: 'a.wav', mime: 'audio/wav', size: 38444 }) as never,
    transcribe: async () => {
      heardElsewhere += 1;
      if (hears === 'missing') throw new Error('Nothing here turns speech into text yet.');
      return { text: 'heard another way' };
    },
  };
  return key;
}
beforeEach(async () => {
  await voice.cancelDictation();
  closeHearAsk();
  restClaude(false);
  calls = []; dialogs = []; says = []; toasts.value = []; mic.opened = 0; heardElsewhere = 0;
});

test('its words come into the draft; it listens before the microphone opens, and nothing else is asked to hear', async () => {
  const key = pc('words', 'missing', { stop: async () => ({ text: 'buy two lamps' }) });
  await voice.startDictation(key, select);
  assert.equal(voice.dictating.peek(), key);
  assert.deepEqual(calls.slice(0, 2), ['voice.claudeStart', 'microphone']);
  mic.speak();
  await voice.dictateIntoDraft();
  await settle();
  assert.equal(draftFor(key).peek().text, 'Note buy two lamps');
  assert.equal(heardElsewhere, 0);
  assert.equal(hearAsk.peek(), null);
});

test('no words come back and nothing else hears: the question says so, and the recording is kept', async () => {
  const stopped = 'Claude Code stopped listening, so words may be missing.';
  for (const [stop, why] of [[async () => ({ text: '  ' }), 'Claude Code heard no words.'], [async () => { throw new Error(stopped); }, stopped]] as const) {
    const key = pc('silent', 'missing', { stop });
    await voice.startDictation(key, select);
    mic.speak();
    await voice.dictateIntoDraft();
    await settle();
    assert.equal(hearAsk.peek()?.why, `${why} Your recording is kept.`);
    assert.equal(draftFor(key).peek().text, 'Note');
    assert.equal(draftFor(key).peek().attachments.length, 1);
    closeHearAsk();
    updateDraft(key, { attachments: [] });
  }
});

test('it does not start and nothing else hears: the question gives the reason, and no microphone opens', async () => {
  const key = pc('blocked', 'missing', { start: async () => { throw new Error('Claude Code did not start listening. Try again.'); } });
  await voice.startDictation(key, select);
  assert.equal(hearAsk.peek()?.why, 'Claude Code did not start listening. Try again.');
  assert.equal(mic.opened, 0);
  assert.equal(voice.dictating.peek(), null);
  assert.equal(voice.dictationStarting.peek(), null);
  assert.deepEqual(toasts.peek(), []);
});

test('it does not start, but something else hears: that hears the take, said once, and Claude is left alone until it is chosen again', async () => {
  const key = pc('other', 'ready', { start: async () => { throw new Error('Claude Code did not start listening. Try again.'); } });
  await voice.startDictation(key, select);
  assert.equal(voice.dictating.peek(), key);
  mic.speak();
  await voice.dictateIntoDraft();
  await settle();
  assert.equal(draftFor(key).peek().text, 'Note heard another way');
  assert.equal(toasts.peek().length, 1);
  await voice.startDictation(key, select);
  await voice.cancelDictation();
  assert.equal(calls.filter((method) => method === 'voice.claudeStart').length, 1);
  assert.equal(hearAsk.peek(), null);
  says = [true];
  await acceptClaude(false);
  await voice.startDictation(key, select);
  assert.equal(calls.filter((method) => method === 'voice.claudeStart').length, 2);
});

test('cancelled: Claude Code is told, and nothing comes into the draft', async () => {
  const key = pc('cancel', 'missing', { stop: async () => ({ text: 'never' }) });
  await voice.startDictation(key, select);
  mic.speak();
  await voice.cancelDictation();
  await settle();
  assert.ok(calls.includes('voice.claudeCancel'));
  assert.equal(draftFor(key).peek().text, 'Note');
  assert.equal(hearAsk.peek(), null);
});

test('the notice not accepted: the tap asks what to use, and Claude Code is not started', async () => {
  const key = pc('unaccepted', 'missing');
  localModels.value = found('missing', { can: true, on: false, again: false });
  await voice.startDictation(key, select);
  assert.ok(hearAsk.peek());
  assert.ok(!calls.includes('voice.claudeStart'));
  assert.equal(mic.opened, 0);
});

test('the yes: said beside the button it is one press, in Settings one question, after switching off two; a no changes nothing', async () => {
  const key = pc('yes', 'missing');
  localModels.value = found('missing', { can: true, on: false, again: false });
  await voice.startDictation(key, select);
  assert.equal(await acceptClaude(true), true);
  assert.deepEqual(dialogs, []);
  localModels.value = found('missing'); // the PC's answer after the yes
  dictateNow();
  await settle();
  assert.equal(voice.dictating.peek(), key); // starts at once from the question
  assert.ok(calls.indexOf('voice.claudeAccept') < calls.indexOf('voice.claudeStart'));

  localModels.value = found('missing', { can: true, on: false, again: true });
  calls = [];
  says = [true, false];
  assert.equal(await acceptClaude(false), false);
  assert.equal(dialogs.length, 2);
  assert.ok(!calls.includes('voice.claudeAccept'));
  says = [true, true];
  assert.equal(await acceptClaude(false), true);
  assert.ok(calls.includes('voice.claudeAccept'));
  dialogs = [];
  says = [true];
  assert.equal(await acceptClaude(true), true); // the notice was read beside the button: the second question alone
  assert.deepEqual(dialogs, ['Really use Claude again?']);
});
