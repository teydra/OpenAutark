// Owner's wish 20.12.2026 (WhatsApp style): in the chat composer with an empty field, press and hold the mic records and letting
// go sends the take; a short tap leaves it recording (Stop or Send end it), and so do a finger slid away or a cancelled touch.
// MicCell runs as a Preact virtual node (no DOM): its voice signals, IconButton and the window's pointer listeners stood in.
// Owns: these assertions only. Never: renders a real DOM.

import { test } from '../../helpers/esbuild-gate.ts';
import { test as sourceTest } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { transformSync } from '../../helpers/esbuild-gate.ts';
import { h, Fragment } from 'preact';

const src = resolve(import.meta.dirname, '../../../src');
const turn = () => new Promise((r) => setImmediate(r));
const box = <T>(value: T) => ({ value, peek() { return this.value; } });
const voice = { dictating: box<string | null>(null), dictationStarting: box<string | null>(null), transcribing: box<ReadonlySet<string>>(new Set()), dictationCaret: box(null) };
const IconButton = (props: Record<string, unknown>) => h('button', props);
const stub: Record<string, unknown> = {
  '../store-text-only.ts': { iosStoreTextOnly: () => false }, 'preact/hooks': { useEffect() {} },
  '../dictation.ts': { dictationNote: () => undefined }, '../ui.tsx': { IconButton, Spinner: () => null },
  '../../chat/composer/voice.ts': voice,
};
function load(): Record<string, any> {
  const path = resolve(src, 'ui/lib/field/MicCell.tsx');
  const req = createRequire(path);
  const out = { exports: {} as Record<string, unknown> };
  const code = transformSync(readFileSync(path, 'utf8'), { loader: 'tsx', format: 'cjs', target: 'es2022', jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment' }).code;
  Function('module', 'exports', 'require', 'h', 'Fragment', code)(out, out.exports, (id: string) => stub[id] ?? req(id), h, Fragment);
  return out.exports;
}

// Keyed like the DOM: type and capture – a capture listener removed without it stays (as it would in a browser).
const listeners = new Map<string, Set<(event: unknown) => void>>();
type Options = boolean | { capture?: boolean } | undefined;
const keyOf = (type: string, options: Options) => ((typeof options === 'boolean' ? options : options?.capture) ? `${type}:capture` : type);
(globalThis as Record<string, unknown>).window = {
  addEventListener: (type: string, fn: (event: unknown) => void, options?: Options) => { const key = keyOf(type, options); if (!listeners.has(key)) listeners.set(key, new Set()); listeners.get(key)!.add(fn); },
  removeEventListener: (type: string, fn: (event: unknown) => void, options?: Options) => { listeners.get(keyOf(type, options))?.delete(fn); },
};
/** `late`: the page hears the finger that much after it moved. */
const fire = (type: string, at: { x: number; y: number }, late = 0) => { for (const fn of [...(listeners.get(type) ?? [])]) fn({ type, pointerId: 1, clientX: at.x, clientY: at.y, timeStamp: now - late }); };
let now = 1_000_000;
const realNow = Date.now;

function setup(options: { hold?: boolean; starts?: 'opens' | 'fails' | 'slow' } = {}) {
  const { MicCell, HOLD_MS, justStarted } = load();
  voice.dictating.value = null;
  listeners.clear();
  const calls = { toggles: 0, sent: 0 };
  let open: () => void = () => undefined;
  const onToggle = () => {
    calls.toggles += 1;
    if (voice.dictating.value === 'ch1') { voice.dictating.value = null; return undefined; } // Stop
    if (options.starts === 'fails') return Promise.resolve();
    if (options.starts === 'slow') return new Promise<void>((done) => { open = () => { voice.dictating.value = 'ch1'; done(); }; });
    voice.dictating.value = 'ch1';
    return Promise.resolve();
  };
  const cell = () => MicCell({ draftKey: 'ch1', onToggle, inSendPlace: true, ...(options.hold === false ? {} : { onHoldEnd: () => { calls.sent += 1; } }) }).props;
  const press = () => cell().onPointerDown({ button: 0, isPrimary: true, pointerId: 1, clientX: 10, clientY: 10, timeStamp: now });
  return { calls, cell, press, HOLD_MS: HOLD_MS as number, justStarted: justStarted as (key: string) => boolean, open: () => open() };
}

test('hold the mic, let go: the take goes out once; the click after it starts nothing more', async () => {
  Date.now = () => now;
  try {
    const mic = setup();
    assert.match(mic.cell().class, /\bmic-hold\b/, 'touch-action none: no scroll takes the finger');
    mic.press();
    assert.equal(mic.calls.toggles, 1, 'the take starts at the press');
    assert.equal(voice.dictating.value, 'ch1');
    now += mic.HOLD_MS + 50;
    fire('pointerup', { x: 14, y: 8 });
    await turn();
    assert.equal(mic.calls.sent, 1, 'letting go sends');
    mic.cell().onClick();
    assert.equal(mic.calls.toggles, 1, "the press's own click does not stop or restart the take");
    fire('pointerup', { x: 14, y: 8 });
    await turn();
    assert.equal(mic.calls.sent, 1, 'the listeners are gone');
  } finally { Date.now = realNow; }
});

// 21.12.2026 (owner, S23): the take made the draft sendable, Send slid under the held finger and Android gave the long
// press's contextmenu to it – its "Send as important" sheet opened and took the hold.
test('while the mic is held no long-press menu opens, whatever lies under the finger; after letting go menus work again', async () => {
  Date.now = () => now;
  try {
    const { MENU_GRACE_MS } = load();
    const mic = setup();
    const menu = () => {
      const seen = { prevented: false, stopped: false };
      const event = { type: 'contextmenu', preventDefault: () => { seen.prevented = true; }, stopPropagation: () => { seen.stopped = true; } };
      for (const fn of [...(listeners.get('contextmenu:capture') ?? [])]) fn(event); // capture: before Send's own handler
      return seen;
    };
    assert.deepEqual(menu(), { prevented: false, stopped: false }, 'before the press: nothing caught');
    mic.press();
    now += 600; // past the long press (long-press.ts LONG_PRESS_MS 500)
    assert.deepEqual(menu(), { prevented: true, stopped: true }, 'held: the menu is nobody\'s, Send\'s handler never sees it');
    now += mic.HOLD_MS;
    fire('pointerup', { x: 10, y: 10 });
    await turn();
    assert.equal(mic.calls.sent, 1, 'letting go still sends');
    assert.deepEqual(menu(), { prevented: true, stopped: true }, 'a late one right after letting go: still the hold\'s');
    await new Promise((done) => setTimeout(done, MENU_GRACE_MS + 50));
    assert.deepEqual(menu(), { prevented: false, stopped: false }, 'then right click and long press open menus again');
    assert.equal(listeners.get('contextmenu:capture')?.size ?? 0, 0, 'removed with the same capture flag');
    assert.equal(listeners.get('contextmenu')?.size ?? 0, 0);
  } finally { Date.now = realNow; }
});

test('a short tap starts the take and leaves it recording; the next tap stops it', async () => {
  Date.now = () => now;
  try {
    const mic = setup();
    mic.press();
    now += 120;
    fire('pointerup', { x: 10, y: 10 });
    await turn();
    mic.cell().onClick();
    assert.deepEqual(mic.calls, { toggles: 1, sent: 0 }, 'recording, nothing sent');
    assert.equal(voice.dictating.value, 'ch1');
    now += 2000;
    assert.equal(mic.cell().onPointerDown, undefined, 'while it records the cell is Stop: no second hold');
    mic.cell().onClick();
    assert.equal(voice.dictating.value, null, 'Stop ends it');
  } finally { Date.now = realNow; }
});

// 23.12.2026: the start of a take keeps the page busy; the "up" of a short tap was heard after HOLD_MS and sent the take.
test('a short tap whose end the page hears late stays a tap: nothing is sent', async () => {
  Date.now = () => now;
  try {
    const mic = setup();
    mic.press();
    now += 900;
    fire('pointerup', { x: 10, y: 10 }, 820); // let go after 80 ms
    await turn();
    mic.cell().onClick();
    assert.deepEqual(mic.calls, { toggles: 1, sent: 0 });
    assert.equal(voice.dictating.value, 'ch1', 'still recording');
  } finally { Date.now = realNow; }
});

// 21.12.2026 (owner, S23): a fast double tap started the take and its second tap stopped it at once ("Nothing heard").
test('a double tap: the second tap, within DOUBLE_TAP_MS of the start, neither stops nor sends; a later one stops', async () => {
  Date.now = () => now;
  try {
    const mic = setup();
    const { DOUBLE_TAP_MS } = load();
    mic.press();
    now += 80;
    fire('pointerup', { x: 10, y: 10 });
    await turn();
    mic.cell().onClick();
    now += 170; // the second tap, 250 ms after the first press
    mic.cell().onClick();
    assert.equal(voice.dictating.value, 'ch1', 'the second tap on Stop keeps the take recording');
    assert.deepEqual(mic.calls, { toggles: 1, sent: 0 });
    const { justStarted } = mic;
    assert.equal(justStarted('ch1'), true, 'Send, slid into the mic\'s place, ignores it too (Composer)');
    assert.equal(justStarted('other'), false, 'another chat\'s Send is not held');
    now += DOUBLE_TAP_MS;
    assert.equal(justStarted('ch1'), false);
    mic.cell().onClick();
    assert.equal(voice.dictating.value, null, 'a deliberate tap later stops it');
    const keys = setup({ hold: false }); // the keyboard, the Tasks line, the feedback form: the same for a click's start
    keys.cell().onClick();
    now += 200;
    keys.cell().onClick();
    assert.equal(voice.dictating.value, 'ch1');
    now += DOUBLE_TAP_MS;
    keys.cell().onClick();
    assert.equal(voice.dictating.value, null);
  } finally { Date.now = realNow; }
});

test('a double tap counts from the first tap\'s release: a second tap 450 ms after an 80 ms press is still ignored', async () => {
  Date.now = () => now;
  try {
    const mic = setup();
    const { DOUBLE_TAP_MS } = load();
    mic.press();
    now += 80;
    fire('pointerup', { x: 10, y: 10 });
    await turn();
    mic.cell().onClick();
    now += 450; // 530 ms after the press, 450 after letting go
    mic.cell().onClick();
    assert.equal(voice.dictating.value, 'ch1', 'still the double tap: the take keeps recording');
    assert.equal(mic.justStarted('ch1'), true, 'and Send ignores it too');
    now += DOUBLE_TAP_MS - 450;
    mic.cell().onClick();
    assert.equal(voice.dictating.value, null, 'DOUBLE_TAP_MS after letting go a tap stops it');
  } finally { Date.now = realNow; }
});

test('a finger slid away or a cancelled touch keeps the take without sending it', async () => {
  Date.now = () => now;
  try {
    for (const [type, at] of [['pointerup', { x: 10, y: 120 }], ['pointercancel', { x: 10, y: 10 }]] as const) {
      const mic = setup();
      mic.press();
      now += 1500;
      fire(type, at);
      await turn();
      assert.equal(mic.calls.sent, 0, `${type}: not sent`);
      assert.equal(voice.dictating.value, 'ch1', `${type}: still recording`);
    }
  } finally { Date.now = realNow; }
});

test('let go while the microphone still opens: the take goes out once it records; one that never started sends nothing', async () => {
  Date.now = () => now;
  try {
    const slow = setup({ starts: 'slow' });
    slow.press();
    now += 800;
    fire('pointerup', { x: 10, y: 10 });
    await turn();
    assert.equal(slow.calls.sent, 0, 'not before it records');
    slow.open();
    await turn();
    assert.equal(slow.calls.sent, 1);
    const failed = setup({ starts: 'fails' });
    failed.press();
    now += 800;
    fire('pointerup', { x: 10, y: 10 });
    await turn();
    assert.equal(failed.calls.sent, 0, 'no microphone, no send');
  } finally { Date.now = realNow; }
});

test('keyboard and every other field: the mic only toggles (Tasks line, feedback form, a composer with text)', () => {
  Date.now = () => now;
  try {
    const keys = setup();
    keys.cell().onClick(); // Enter or Space: a click without a press
    assert.deepEqual(keys.calls, { toggles: 1, sent: 0 });
    const plain = setup({ hold: false });
    assert.equal(plain.cell().onPointerDown, undefined);
    assert.doesNotMatch(plain.cell().class, /mic-hold/);
    plain.cell().onClick();
    assert.equal(plain.calls.toggles, 1);
  } finally { Date.now = realNow; }
});

sourceTest('the composer holds to send only with an empty field; a long press opens no menu', () => {
  const read = (file: string) => readFileSync(resolve(src, file), 'utf8');
  assert.match(read('ui/chat/Composer.tsx'), /onHoldEnd=\{micOnly \? \(\) => void send\(\) : undefined\}/);
  assert.match(read('ui/chat/Composer.tsx'), /onClick=\{\(\) => \{ if \(!justStarted\(chat\.id\)\) void send\(\); \}\}/, "a double tap's second tap on Send sends nothing");
  assert.match(read('ui/styles/composer.css'), /\.composer-actions \.mic-hold \{ touch-action: none; -webkit-touch-callout: none;/);
  assert.match(read('ui/lib/field/MicCell.tsx'), /onContextMenu=\{end \|\| held \? \(event\) => event\.preventDefault\(\) : undefined\}/, 'a long press opens no menu');
});
