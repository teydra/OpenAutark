// A recording in Android's own unlock prompt over an app (2.1.74, 22.12.2026): the Autark app enters it where it can, and since
// Android 17, which keeps apps out of that prompt, the phone's ADB link does. Which way it is stands before the first touch, one
// call enters once, and what goes in shows in no answer, error, command or log. The helper on the phone is a fake process here that
// speaks its lines; what Android does with the real one was proven on emulators. Owns: these assertions. Never: a real phone or adb.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import type { PhoneNode } from '../../../src/runtime/phone/uiautomator.ts';
import { promptOverAdb } from '../../../src/runtime/phone/prompt-over-adb.ts';
import type { RawRecording } from '../../../src/runtime/secrets/input-sequence.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { MemoryLogger } from '../fakes.ts';
import { fakeSpawn, testSupervisor, tick, type FakeChild } from '../engines/fakes.ts';
import { H, SERIAL, W, centre, recorded, recording, setup, text, type Screen } from './input-fixture.ts';

const JAR = fileURLToPath(new URL('../../../resources/phone-display/autark-display.jar', import.meta.url));
const UI = 'com.android.systemui', ADB = 'R5CW1234';
const VIEW = { cls: 'com.android.internal.widget.LockPatternView', id: `${UI}:id/lockPatternView` };
const LOCK_FIELD: [number, number, number, number] = [90, 1000, 990, 1900];
/** Where the prompt has its field on Android 17 (emulator run 51042449198), not where the lock screen had it. */
const FIELD = [83, 1276, 997, 2190];
const DOTS = [1, 5, 9, 6];
const dotsOn = (b: readonly number[]) => [[1, 1], [3, 3], [5, 5], [5, 3]].flatMap(([x, y]) => [Math.round(b[0] + (x / 6) * (b[2] - b[0])), Math.round(b[1] + (y / 6) * (b[3] - b[1]))]);
const pattern = (): RawRecording => ({
  screen: { w: W, h: H, rotation: 0, density: 420 }, app: 'keyguard', locked: true, changed: true,
  elements: [{ ...VIEW, b: LOCK_FIELD }], strokes: [{ t: 0, d: 1800, p: [], dots: DOTS, host: 0 }], clickables: [], dotsFrom: 'cells',
});
/** A PIN 1 3 5 7 on the lock screen, then its Enter. */
const pin = (): RawRecording => {
  const raw = recording();
  const at = raw.strokes.length;
  return { ...raw, app: 'keyguard', locked: true, elements: [...raw.elements, { cls: 'ImageButton', id: `${UI}:id/key_enter`, b: [740, 1900, 940, 2100], label: 'Enter' }], strokes: [...raw.strokes, { t: 2000, d: 60, p: [[840, 2000, 0, at], [840, 2000, 60, at]] }] };
};

const node = (index: number, id: string, bounds: number[], more: Partial<PhoneNode> = {}): PhoneNode => ({ index, depth: index ? 1 : 0, parent: index ? 0 : -1, cls: 'android.view.View', id: `${UI}:id/${id}`, pkg: UI, bounds: bounds as PhoneNode['bounds'], ...more });
const root = node(0, 'auth_container', [0, 0, W, H]);
/** The prompt as the app sees it: Android 17 leaves the field out. */
const SHEET = [root, node(1, 'compose_credential_view', [0, 0, W, H])];
const OPEN = [root, node(1, 'lockPattern', FIELD)];
const FINGERPRINT = [root, node(1, 'biometric_scrollview', [0, 1200, W, H]), node(2, 'button_use_credential', [100, 2200, 500, 2300], { clickable: true, text: 'Use pattern' })];
const xml = (nodes: PhoneNode[], parent = -1): string => {
  const inside = nodes.filter((item) => item.parent === parent).map((item) => `<node text="${item.text ?? ''}" resource-id="${item.id ?? ''}" class="${item.cls}" package="${UI}" clickable="${item.clickable === true}" password="${item.password === true}" enabled="true" bounds="[${item.bounds![0]},${item.bounds![1]}][${item.bounds![2]},${item.bounds![3]}]">${xml(nodes, item.index)}</node>`).join('');
  return parent < 0 ? `<hierarchy>${inside}</hierarchy>` : inside;
};

type Told = Record<string, unknown>;
interface Options {
  android?: string;
  /** What the phone's ADB link shows of the prompt. */
  shell?: PhoneNode[];
  /** What the app sees of it. */
  app?: PhoneNode[];
  biometric?: boolean;
  link?: () => { adb?: string; shown?: string; why?: string };
  sdk?: number;
  record?: () => RawRecording;
  answer?: (op: string, request: Told, child: FakeChild) => Told | undefined;
  /** The app's answer to let_through. */
  through?: (ms: number) => void;
  right?: boolean;
}

async function phone(options: Options = {}) {
  const helpers: FakeChild[] = [];
  /** Everything in the order it happened: the app's steps, the helper's requests. */
  const order: string[] = [];
  const starts: string[] = [];
  const log = new MemoryLogger();
  let screen: Screen | undefined, shell = options.shell ?? OPEN;
  const home = () => { screen!.nodes = [{ index: 0, depth: 0, parent: -1, cls: 'FrameLayout', bounds: [0, 0, W, H] }]; screen!.app = 'com.example.sign'; screen!.biometric = false; };
  const { spawn, calls } = fakeSpawn(({ child }) => {
    helpers.push(child);
    child.stdin.on('end', () => child.exit(0));
    child.onLine = (request: Told) => {
      const op = String(request.op);
      if (order.at(-1) !== op) order.push(op); // a screen is looked at until it is still
      const told = options.answer?.(op, request, child);
      if (told?.silent) return;
      if (!told?.error && op === 'draw' && (request.strokes as Array<{ points: number[] }>)[0].points.length === 2) { shell = OPEN; screen!.nodes = SHEET; screen!.biometric = false; } // the button, not a pattern
      else if (!told?.error && op !== 'look' && options.right !== false) home();
      child.send({ id: request.id, ...(op === 'look' ? { ok: true, width: W, height: H, xml: xml(shell) } : { ok: true }), ...told, ...(told?.error ? { ok: undefined } : {}) });
    };
  });
  const supervisor = testSupervisor(spawn);
  const overPrompt = promptOverAdb({
    jar: JAR, log,
    phones: { adbLink: async () => (options.link ?? (() => ({ adb: ADB, shown: SERIAL })))() },
    app: { maintainStep: (async (serial: string, op: string, args: { ms?: number }) => {
      assert.equal(serial, SERIAL);
      if (op === 'status') return { androidVersion: options.android ?? '17' };
      order.push(args.ms ? 'let through' : 'close');
      if (args.ms) options.through?.(args.ms);
      return {};
    }) as never },
    adb: { startDisplay: (async (serial: string, _jar: unknown, minSdk: number, _step: unknown, main: string) => {
      starts.push(`${serial} ${main}`);
      const sdk = options.sdk ?? 37;
      return sdk < minSdk ? { sdk } : { sdk, lease: supervisor.spawn({ command: 'adb', args: ['-s', serial, 'shell', main], owner: 'adb', kind: 'light', stdio: ['pipe', 'pipe', 'pipe'] }) };
    }) as never },
  });
  const f = setup({ record: options.record ?? pattern, overPrompt, works: () => options.right !== false, onTap: (now) => { now.nodes = OPEN; now.biometric = false; } });
  const { secret } = await recorded(f);
  screen = f.screen;
  Object.assign(screen, { app: UI, locked: false, biometric: options.biometric === true, nodes: options.app ?? SHEET });
  const lines = (op: string) => helpers.flatMap((child) => child.lines as Told[]).filter((line) => line.op === op);
  /** Nothing of the input stands where someone could read it; `answer` is what the agent got. */
  const silent = (answer: string) => {
    for (const where of [answer, JSON.stringify(log.entries), JSON.stringify(calls.map((call) => call.args)), starts.join(' ')]) {
      assert.doesNotMatch(where, /dots|digits|points|strokes|1357|1,5,9,6|JSONException/);
      for (const line of [...lines('draw'), ...lines('keys')]) for (const [x, y] of pairs(line)) assert.ok(!where.includes(`${x},${y}`), 'no point');
    }
  };
  const enter = async () => { const out = await f.run('phone.act', { action: 'type', value: secret }); await tick(); return { out, said: text(out) }; };
  return { f, enter, helpers, order, starts, lines, log, silent, secret };
}
const pairs = (line: Told): number[][] => ((line.strokes ?? []) as Array<{ points: number[] }>).flatMap(({ points }) => points.flatMap((x, i) => (i % 2 ? [] : [[x, points[i + 1]]])));

test('Android 17: phone.act enters the lock screen\'s pattern in the prompt over ADB, once, on the field as it lies there', async () => {
  const h = await phone();
  const { out, said } = await h.enter();
  assert.equal(out.isError ?? false, false, said);
  assert.match(said, /Android's own prompt has closed/);
  assert.equal(h.f.gestures.length, 0, 'the app touches nothing');
  const draws = h.lines('draw');
  assert.equal(draws.length, 1);
  assert.deepEqual((draws[0].strokes as Array<{ points: number[] }>)[0].points, dotsOn(FIELD));
  assert.deepEqual([draws[0].field, draws[0].width, draws[0].height], [FIELD, W, H], 'the phone checks the field once more');
  assert.deepEqual(h.order, ['look', 'let through', 'draw', 'close'], 'the app\'s bubble is out of the way for these touches alone');
  assert.deepEqual(h.starts, [`${ADB} PromptInput`]);
  assert.equal(h.helpers.length, 1);
  assert.equal(h.helpers[0].exitCode, 0, 'its process ended with the entry');
  h.silent(said);
});

test('Android 14 to 16: the app goes in itself, and the ADB link is not even asked for', async () => {
  for (const [android, app] of [['14', OPEN], ['16', OPEN], ['16', SHEET]] as const) { // the last: read while it slid in
    const h = await phone({ android, app, link: () => assert.fail('no link needed') });
    const { said } = await h.enter();
    assert.match(said, /Android's own prompt has closed/);
    assert.equal(h.f.gestures.length, 1);
    assert.deepEqual([h.helpers.length, h.order.length], [0, 0]);
  }
});

test('Android 17 without an ADB link: one plain sentence, and nothing is touched', async () => {
  for (const seen of [{ app: SHEET }, { app: FINGERPRINT, biometric: true }]) {
    const h = await phone({ ...seen, link: () => ({ shown: SERIAL }) });
    const { out, said } = await h.enter();
    assert.equal(out.isError, true);
    assert.match(said, /Not entered: Android keeps apps out of this prompt\. With ADB to this phone \(Full access in its Autark app, USB or wireless debugging\) I get in; without it the person enters it on the phone\. Nothing was touched\./);
    assert.deepEqual([h.f.gestures.length, h.f.calls.filter((call) => call.startsWith('tap')).length, h.helpers.length, h.order.length], [0, 0, 0, 0]);
  }
  const near = await phone({ link: () => ({ shown: SERIAL, why: 'ADB through the Autark app is off on that phone.' }) });
  assert.match((await near.enter()).said, /ADB through the Autark app is off on that phone\. Nothing was touched\./, 'the link\'s own reason, when it has one');
});

test('the person\'s switches hold: phone use off gives no link, and Pause or ✕ right before the touches keeps them out', async () => {
  const off = await phone({ link: () => { throw new WorkforceError('unavailable', 'Phone use is off for a matching Autark app phone. No command was sent.'); } });
  const said = await off.enter().then((got) => got.said, (error: Error) => error.message);
  assert.match(said, /Phone use is off/);
  assert.equal(off.helpers.length + off.f.gestures.length, 0);

  const paused = await phone({ through: () => { throw new WorkforceError('conflict', 'The person paused me on the phone.'); } });
  assert.match((await paused.enter()).said, /Not entered: The person paused me on the phone\. Nothing was touched\./);
  assert.equal(paused.lines('draw').length, 0);
  assert.equal(paused.helpers[0].exitCode, 0);
});

test('an app from before this step does not know it: the entry goes on, the phone itself refuses where a bubble lies', async () => {
  const h = await phone({ through: () => { throw new WorkforceError('bad_request', 'Unknown step let_through.'); } });
  assert.match((await h.enter()).said, /prompt has closed/);
  assert.equal(h.lines('draw').length, 1);
});

test('a wrong pattern is one try: the prompt still shows, and nothing is entered again', async () => {
  const h = await phone({ right: false });
  const { out, said } = await h.enter();
  assert.equal(out.isError, true);
  assert.match(said, /Android's own prompt still shows, so the input was probably wrong\. After several wrong patterns/);
  assert.equal(h.lines('draw').length, 1);
  assert.equal(h.f.gestures.length, 0);
});

test('what stopped the phone is said in plain words, and whether anything was touched', async () => {
  const before = await phone({ answer: (op) => (op === 'draw' ? { error: 'covered', touched: false } : undefined) });
  const covered = await before.enter();
  assert.match(covered.said, /Not entered: Another window lies over Android's prompt.* Nothing was touched\./);
  assert.equal(before.lines('draw').length, 1, 'no second go');

  const during = await phone({ answer: (op) => (op === 'draw' ? { error: 'dropped', touched: true } : undefined) });
  assert.match((await during.enter()).said, /It stopped part-way/);

  // Words the helper does not have – an exception may quote the points – reach nobody.
  const odd = await phone({ answer: (op) => (op === 'draw' ? { error: `JSONException: ${DOTS.join(',')} at 1357`, touched: false } : undefined) });
  const { said } = await odd.enter();
  assert.match(said, /Not entered: The phone did not take it over ADB\. Nothing was touched\./);
  odd.silent(said);
});

test('a helper that cannot look, or ends, touches nothing and never falls back to the app', async () => {
  for (const answer of [
    (op: string) => (op === 'look' ? { error: 'seat', touched: false } : undefined),
    (op: string, _request: Told, child: FakeChild) => { if (op === 'look') { child.exit(1); return { silent: true }; } return undefined; },
  ]) {
    const h = await phone({ answer });
    const { out, said } = await h.enter();
    assert.equal(out.isError, true);
    assert.match(said, /Over this phone's ADB link it did not work this time.*Nothing was touched\./);
    assert.deepEqual([h.lines('draw').length, h.f.gestures.length, h.helpers.length], [0, 0, 1]);
  }
});

test('a PIN recorded on a keypad goes into the prompt\'s field as keys, and nobody reads it', async () => {
  const h = await phone({ record: pin, shell: [root, node(1, 'lockPassword', [200, 900, 880, 1000], { cls: 'android.widget.EditText', password: true })] });
  const { said } = await h.enter();
  assert.match(said, /Entered secret:\/\/\S+ once, in the field x 200, y 900, 680×100\. Android's own prompt has closed\. The prompt takes its code from the keyboard, so it went in as keys\./);
  assert.deepEqual(h.lines('keys').map((line) => line.digits), ['1357']);
  assert.equal(h.lines('draw').length, 0);
  h.silent(said);
});

test('a phone maker\'s prompt with keys of its own gets the PIN on them', async () => {
  const own = [root, ...['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].map((digit, i) => { const { b } = centre(digit); return node(i + 1, `key${digit}`, [b[0], b[1] - 200, b[2], b[3] - 200], { cls: 'android.widget.Button', clickable: true, text: digit }); })];
  const h = await phone({ record: () => { const raw = pin(); return { ...raw, elements: raw.elements.slice(0, 4), strokes: raw.strokes.slice(0, 4) }; }, shell: own });
  const { said } = await h.enter();
  const [draw] = h.lines('draw');
  assert.deepEqual((draw.strokes as Array<{ points: number[] }>).map(({ points }) => points.slice(0, 2)), ['1', '3', '5', '7'].map((digit) => [centre(digit).x, centre(digit).y - 200]));
  h.silent(said);
});

/** The prompt of Android 17.0 (CE2A) as the helper reads it: its views have no names but these (emulator run 51204692228). */
const bare = (index: number, parent: number, bounds: number[], more: Partial<PhoneNode> = {}): PhoneNode => ({ ...node(index, '', bounds, { parent, id: undefined }), ...more });
const CREDENTIAL = [root, bare(1, 0, [0, 717, W, H], { clickable: true }), node(2, 'compose_credential_view', [0, 717, W, 2337]), bare(3, 2, [0, 717, W, 2337]), bare(4, 3, [913, 760, 1039, 886], { clickable: true })];

test('Android 17.0 names its pattern field nowhere: the one large square to touch in the credential view is it', async () => {
  const h = await phone({ shell: [...CREDENTIAL, bare(5, 3, FIELD, { clickable: true })] });
  const { said } = await h.enter();
  assert.match(said, /prompt has closed/);
  assert.deepEqual((h.lines('draw')[0].strokes as Array<{ points: number[] }>)[0].points, dotsOn(FIELD));
  assert.deepEqual(h.lines('draw')[0].field, FIELD);

  for (const [what, shell] of [
    ['outside the credential view', [root, bare(1, 0, FIELD, { clickable: true })]],
    ['with a word on it', [...CREDENTIAL, bare(5, 3, FIELD, { clickable: true, text: 'Scan' })]],
    ['not to touch', [...CREDENTIAL, bare(5, 3, FIELD)]],
    ['not square', [...CREDENTIAL, bare(5, 3, [83, 1276, 997, 1700], { clickable: true })]],
    ['one of two', [...CREDENTIAL, bare(5, 3, FIELD, { clickable: true }), bare(6, 3, FIELD, { clickable: true })]],
  ] as const) {
    const other = await phone({ shell: [...shell] });
    assert.match((await other.enter()).said, /shows no field this recording goes into\. Nothing was touched\./, what);
    assert.equal(other.lines('draw').length, 0, what);
  }
});

test('the prompt\'s Enter is found by its id where its keypad is built from other views, never at its recorded place', async () => {
  // The lock screen's Enter lies where this keypad, a row lower, has its 9 (Android 17.0, emulator run 51204692228: a seventh digit went in).
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].map((digit, i) => { const { b } = centre(digit); return bare(5 + i, 3, [b[0], b[1] + 200, b[2], b[3] + 200], { clickable: true, text: digit }); });
  const enter = node(15, 'key_enter', [740, 2100, 940, 2300], { parent: 3, clickable: true });
  for (const label of ['', 'Enter']) {
    const h = await phone({ record: pin, shell: [...CREDENTIAL, ...keys, { ...enter, ...(label ? { text: label } : {}) }] });
    const { said } = await h.enter();
    const points = (h.lines('draw')[0].strokes as Array<{ points: number[] }>).map((stroke) => stroke.points.slice(0, 2));
    assert.deepEqual(points, [...['1', '3', '5', '7'].map((digit) => [centre(digit).x, centre(digit).y + 200]), [840, 2200]]);
    h.silent(said);
  }
});

test('a prompt without a field for the recording is left alone', async () => {
  const h = await phone({ shell: [root, node(1, 'lockPassword', [200, 900, 880, 1000], { password: true })] });
  assert.match((await h.enter()).said, /Not entered: Android's prompt shows no field this recording goes into\. Nothing was touched\./);
  assert.equal(h.lines('draw').length + h.lines('keys').length, 0);
});

test('a prompt that opens on the fingerprint is taken to its pattern first, over ADB or by the app', async () => {
  const over = await phone({ app: FINGERPRINT, biometric: true, shell: FINGERPRINT });
  const { said } = await over.enter();
  assert.match(said, /prompt has closed/);
  const [button, draw, ...more] = over.lines('draw');
  assert.deepEqual([(button.strokes as Array<{ points: number[] }>)[0].points, button.field], [[300, 2250], [100, 2200, 500, 2300]]);
  assert.deepEqual((draw.strokes as Array<{ points: number[] }>)[0].points, dotsOn(FIELD));
  assert.equal(more.length, 0);
  assert.equal(over.helpers.length, 1, 'one process for all of it');

  const app = await phone({ android: '16', app: FINGERPRINT, biometric: true, link: () => assert.fail('no link needed') });
  assert.match((await app.enter()).said, /prompt has closed/);
  assert.deepEqual(app.f.calls.filter((call) => call.startsWith('tap')), ['tap 300,2250']);
  assert.equal(app.f.gestures.length, 1);
});

test('a phone that does not say its Android is asked over ADB, and an older one stays with the app', async () => {
  const h = await phone({ android: '', app: OPEN, sdk: 36 });
  assert.match((await h.enter()).said, /prompt has closed/);
  assert.equal(h.f.gestures.length, 1);
  assert.equal(h.helpers.length, 0);
});

test('my stopped task ends the helper: a stroke under way is given up', async () => {
  const h = await phone({ answer: (op) => (op === 'draw' ? { silent: true } : undefined) });
  const entry = h.enter().catch(() => undefined);
  while (!h.lines('draw').length) await new Promise((resolve) => setTimeout(resolve, 20));
  h.f.aborted.abort();
  await entry;
  assert.equal(h.helpers[0].stdin.writableEnded, true);
  assert.equal(h.helpers[0].exitCode, 0);
});
