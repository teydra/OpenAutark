// 23.12.2026 (found in the code: a microphone or speaker chosen in a call counted for the agents' voice alone): the people of a
// call hear the chosen microphone and are heard on the chosen speaker – from the start, when another is picked during the call,
// and back on the default when the chosen one is gone. The new microphone is in use before the old one closes; picks made in a
// row end on the last; a refused microphone keeps the choice and is tried again when it is picked again; nobody plays before
// they are on the chosen speaker; an empty device list says nothing about a device, and an unplugged one never undoes a later pick.
// 28.12.2026 (found in a review: one window heard another microphone than the picked one): a pick in another window is this window's
// too, and a pick that cannot be remembered holds in its own window.
// Owns: these assertions only. Never: a real device or connection.

import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';

const kept = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } } });

/** An audio element: which speaker it was sent to, in order. */
class FakeAudio {
  static readonly made: FakeAudio[] = [];
  static gone = new Set<string>();
  /** The moves that still run, when they end one by one (undefined: each ends at once). As Chromium does it: a move to the speaker still in effect is answered at once. */
  static moves?: Array<() => void>;
  on = ''; played: unknown[] = [];
  srcObject: unknown = null; autoplay = false; volume = 1; readonly sinks: string[] = [];
  constructor() { FakeAudio.made.push(this); }
  async play() { this.played.push([this.srcObject && (this.srcObject as { name: string }).name, this.on]); }
  async setSinkId(id: string) {
    if (FakeAudio.gone.has(id)) throw new Error('NotFoundError');
    this.sinks.push(id);
    if (id !== this.on && FakeAudio.moves) await new Promise<void>((resolve) => { FakeAudio.moves!.push(resolve); });
    this.on = id;
  }
}
Object.assign(globalThis, { Audio: FakeAudio });
/** This window, for what the browser tells it about the others. */
const page = new EventTarget();
Object.assign(globalThis, { addEventListener: page.addEventListener.bind(page) });

const { AUDIO_KEY, audioChoice, choiceNow, chosenAudio, goneFrom, microphonePicks, rememberAudio } = await import('../../../src/ui/chat/call/audio-devices.ts');
const { callMicrophone } = await import('../../../src/ui/chat/call/call-sound.ts');
const { ChosenMicrophone } = await import('../../../src/ui/chat/call/chosen-microphone.ts');
const { GONE_FOR_MS, leaveGoneDevices } = await import('../../../src/ui/chat/call/gone-devices.ts');
const { Players } = await import('../../../src/ui/chat/call/players.ts');

const settle = async () => { for (let round = 0; round < 6; round++) await new Promise<void>((resolve) => setTimeout(resolve, 0)); };
const stream = (name: string, track = new EventTarget()) => ({ name, getAudioTracks: () => [track] }) as unknown as MediaStream;

/** A pick in another window: it writes the store; the browser tells this window a moment later. */
const elsewhere = (choice: Record<string, string>) => { kept.set(AUDIO_KEY, JSON.stringify(choice)); };
const told = (key: string | null = AUDIO_KEY) => { page.dispatchEvent(Object.assign(new Event('storage'), { key })); };

/** Microphones that open by name ('' the default) unless `refused` holds it, and a log of what happened in which order. */
function rig(refused: string[] = []) {
  const log: string[] = [];
  const no = new Set(refused);
  const tracks: EventTarget[] = [];
  /** The sound of the one opened last ends by itself, as when its device is unplugged. */
  const unplug = () => { tracks.at(-1)!.dispatchEvent(new Event('ended')); };
  const name = (constraints: MediaTrackConstraints) => (constraints.deviceId as { exact: string } | undefined)?.exact ?? '';
  const mic = new ChosenMicrophone(
    async (next) => { log.push(`swap ${(next as unknown as { name: string }).name}`); },
    async (constraints) => {
      const id = name(constraints);
      log.push(`open ${id}`);
      await Promise.resolve();
      if (no.has(id)) throw new Error('NotFoundError');
      const track = new EventTarget();
      tracks.push(track);
      return { stream: stream(id, track), close: () => { log.push(`close ${id}`); } };
    },
    0,
  );
  return { mic, log, no, unplug };
}

beforeEach(() => { rememberAudio({ input: undefined, output: undefined }); FakeAudio.made.length = 0; FakeAudio.gone.clear(); FakeAudio.moves = undefined; });
afterEach(() => { assert.equal(callMicrophone.peek(), null, 'every test gives its microphone back'); });

test('a choice reaches what follows it; the same choice again, or another store\'s, does not', () => {
  const heard: unknown[] = [];
  const off = chosenAudio.subscribe((choice) => { heard.push(choice); });
  rememberAudio({ output: 'headset' });
  rememberAudio({ output: 'headset' });
  rememberAudio({ input: 'elsewhere' }, { getItem: () => null, setItem: () => undefined });
  off();
  assert.deepEqual(heard, [{}, { output: 'headset' }]);
  assert.deepEqual(JSON.parse(kept.get(AUDIO_KEY)!), { output: 'headset' });
});

test('a pick in another window is this window\'s choice as soon as it asks or is told, and counts once', () => {
  const from = microphonePicks.peek();
  elsewhere({ input: 'headset' });
  assert.deepEqual(choiceNow(), { input: 'headset' }, 'it asks before it is told');
  assert.deepEqual(chosenAudio.peek(), { input: 'headset' }, 'and what follows the choice hears of it');
  told();
  choiceNow();
  assert.equal(microphonePicks.peek() - from, 1, 'one pick is one try');
  elsewhere({ input: 'headset', output: 'desk' });
  told('something else');
  assert.deepEqual(chosenAudio.peek(), { input: 'headset' }, 'another key says nothing about it');
  told();
  assert.deepEqual(chosenAudio.peek(), { input: 'headset', output: 'desk' }, 'told is enough');
  assert.equal(microphonePicks.peek() - from, 1, 'a speaker is no pick of a microphone');
  elsewhere({ input: 'table', output: 'desk' });
  assert.deepEqual(rememberAudio({ output: 'cable' }), { input: 'table', output: 'cable' }, 'a pick here keeps what was picked there');
  assert.deepEqual(choiceNow(), { input: 'table', output: 'cable' });
  kept.clear();
  told(null);
  assert.deepEqual(chosenAudio.peek(), {}, 'an emptied store: the defaults');
});

test('a pick that cannot be remembered holds in this window', () => {
  const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!;
  const cases: Record<string, PropertyDescriptor> = {
    'no store': { value: undefined },
    'a blocked store': { get: () => { throw new Error('SecurityError'); } },
    'a full store': { value: { getItem: (key: string) => kept.get(key) ?? null, setItem: () => { throw new Error('QuotaExceededError'); } } },
  };
  for (const [name, store] of Object.entries(cases)) {
    rememberAudio({ input: undefined, output: undefined });
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, ...store });
    try {
      const from = microphonePicks.peek();
      rememberAudio({ input: 'headset' });
      rememberAudio({ output: 'desk' });
      assert.deepEqual(choiceNow(), { input: 'headset', output: 'desk' }, name);
      assert.deepEqual(chosenAudio.peek(), { input: 'headset', output: 'desk' }, name);
      assert.equal(microphonePicks.peek() - from, 1, name);
    } finally { Object.defineProperty(globalThis, 'localStorage', real); }
  }
});

test('the people hear the chosen microphone from the start', async () => {
  rememberAudio({ input: 'headset' });
  const { mic, log } = rig();
  await mic.open();
  await settle();
  assert.deepEqual(log, ['open headset']);
  mic.close();
  assert.deepEqual(log, ['open headset', 'close headset']);
});

test('another microphone during the call: it is in use before the old one closes, and the recording follows', async () => {
  const { mic, log } = rig();
  await mic.open();
  await settle();
  rememberAudio({ input: 'headset' });
  await settle();
  assert.deepEqual(log, ['open ', 'open headset', 'swap headset', 'close ']);
  assert.equal((callMicrophone.peek() as unknown as { name: string }).name, 'headset');
  rememberAudio({ input: undefined });
  await settle();
  assert.deepEqual(log.slice(4), ['open ', 'swap ', 'close headset'], 'and back to the default');
  mic.close();
  rememberAudio({ input: 'headset' });
  await settle();
  assert.equal(log.at(-1), 'close ', 'a microphone that closed follows nothing');
});

test('a pick in another window during the call: the people hear that microphone too', async () => {
  const { mic, log } = rig();
  await mic.open();
  await settle();
  elsewhere({ input: 'headset' });
  told();
  await settle();
  assert.deepEqual(log, ['open ', 'open headset', 'swap headset', 'close ']);
  mic.close();
});

test('picks in a row, also while the first one opens, end on the last with one microphone open', async () => {
  const { mic, log } = rig();
  const first = mic.open();
  rememberAudio({ input: 'a' });
  await first;
  rememberAudio({ input: 'b' });
  await settle();
  rememberAudio({ input: 'c' });
  rememberAudio({ input: 'd' });
  await settle();
  const open = new Set<string>();
  for (const line of log) { const [what, id] = [line.split(' ')[0], line.slice(line.indexOf(' ') + 1)]; if (what === 'open') open.add(id); if (what === 'close') open.delete(id); }
  assert.deepEqual([...open], ['d']);
  assert.equal(log.filter((line) => line.startsWith('swap')).at(-1), 'swap d');
  mic.close();
});

test('a chosen microphone that is gone: the default, and the choice is forgotten', async () => {
  rememberAudio({ input: 'gone', output: 'speaker' });
  const { mic, log } = rig(['gone']);
  await mic.open();
  await settle();
  assert.deepEqual(log, ['open gone', 'open ']);
  assert.deepEqual(audioChoice(), { output: 'speaker' });
  mic.close();
});

test('no microphone at all: the choice stays, and the next pick that opens is used', async () => {
  rememberAudio({ input: 'headset' });
  const { mic, log, no } = rig(['headset', '']);
  await assert.rejects(mic.open());
  await settle();
  assert.deepEqual(audioChoice(), { input: 'headset' });
  no.clear();
  rememberAudio({ input: 'desk' });
  await settle();
  assert.deepEqual(log.slice(2), ['open desk', 'swap desk']);
  mic.close();
});

test('refused, then picked again although the choice did not change: it is tried again, and one that is open is left alone', async () => {
  const { mic, log, no } = rig(['']);
  await assert.rejects(mic.open());
  await settle();
  rememberAudio({ input: undefined });
  await settle();
  assert.deepEqual(log, ['open ', 'open '], 'one try for each pick');
  no.clear(); // allowed in the system's settings
  rememberAudio({ input: undefined });
  await settle();
  assert.deepEqual(log.slice(2), ['open ', 'swap ']);
  rememberAudio({ input: undefined });
  await settle();
  assert.equal(log.length, 4);

  no.add('headset').add('');
  rememberAudio({ input: 'headset' });
  await settle();
  assert.deepEqual([log.slice(4), audioChoice()], [['open headset', 'open '], { input: 'headset' }], 'the one before goes on');
  no.clear();
  rememberAudio({ input: 'headset' });
  await settle();
  assert.deepEqual(log.slice(6), ['open headset', 'swap headset', 'close ']);
  mic.close();
});

// 27.12.2026 (found by reading, measured with two browsers): an unplugged default microphone was never opened again, and
// picking "Default" did nothing because the choice had not changed: the others heard silence for the rest of the meeting.
test('the open microphone ends by itself: the choice is opened again, the default when it is gone, once when there is none', async () => {
  const { mic, log, no, unplug } = rig();
  await mic.open();
  await settle();
  unplug();
  await settle();
  assert.deepEqual(log, ['open ', 'open ', 'swap ', 'close '], 'the default is another device now');
  rememberAudio({ input: 'headset' });
  await settle();
  no.add('headset');
  unplug();
  await settle();
  assert.deepEqual(log.slice(7), ['open headset', 'open ', 'swap ', 'close headset']);
  assert.deepEqual(audioChoice(), {});
  no.add('');
  unplug();
  await settle();
  assert.deepEqual(log.slice(11), ['open '], 'none left: one try, the next pick tries again');
  mic.close();
  unplug();
  await settle();
  assert.equal(log.length, 13);
});

test('none left, then one plugged in again: the change of the devices opens it, and nothing listens after leaving', async (t) => {
  const devices = new EventTarget();
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: devices });
  t.after(() => { Reflect.deleteProperty(navigator, 'mediaDevices'); });
  const { mic, log, no, unplug } = rig();
  await mic.open();
  await settle();
  no.add('');
  unplug();
  await settle();
  assert.deepEqual(log, ['open ', 'open ']);
  no.delete('');
  devices.dispatchEvent(new Event('devicechange'));
  await settle();
  assert.deepEqual(log.slice(2), ['open ', 'swap ', 'close ']);
  devices.dispatchEvent(new Event('devicechange'));
  await settle();
  assert.equal(log.length, 5, 'the one that is open is left alone');
  unplug();
  await settle();
  mic.close();
  const before = log.length;
  devices.dispatchEvent(new Event('devicechange'));
  await settle();
  assert.equal(log.length, before);
});

test('left while the microphone still opens: it closes again and nothing follows', async () => {
  const { mic, log } = rig();
  const opening = mic.open();
  mic.close();
  await opening;
  rememberAudio({ input: 'headset' });
  await settle();
  assert.deepEqual(log, ['open ', 'close ']);
});

test('people play on the chosen speaker, all of them on a new one when it is picked, and no longer once they stopped', async () => {
  rememberAudio({ output: 'headset' });
  const players = new Players('call');
  players.play('ben', stream('ben'));
  players.play('mia', stream('mia'));
  await settle();
  assert.deepEqual(FakeAudio.made.map((one) => one.sinks), [['headset'], ['headset']]);
  players.play('ben', stream('ben again'));
  assert.equal(FakeAudio.made.length, 2, 'the same person keeps the element');
  rememberAudio({ output: 'desk' });
  await settle();
  rememberAudio({ output: undefined });
  await settle();
  assert.deepEqual(FakeAudio.made.map((one) => one.sinks), [['headset', 'desk', ''], ['headset', 'desk', '']]);
  players.stop();
  rememberAudio({ output: 'headset' });
  await settle();
  assert.equal(FakeAudio.made[0].sinks.length, 3);
});

test('nobody is heard before their sound is on the chosen speaker; a move back meanwhile ends on the last pick; who left is not played', async () => {
  const moves: Array<() => void> = FakeAudio.moves = [];
  rememberAudio({ output: 'headset' });
  const players = new Players('call');
  players.play('ben', stream('ben'));
  players.play('mia', stream('mia'));
  players.play('mia', null);
  await settle();
  const [ben, mia] = FakeAudio.made;
  assert.deepEqual([ben.srcObject, ben.played], [null, []], 'not on the default speaker for a moment');
  rememberAudio({ output: undefined }); // back before the first move ended
  await settle();
  assert.deepEqual(ben.sinks, ['headset'], 'one move at a time');
  moves.shift()!();
  moves.shift()!();
  await settle();
  moves.shift()!();
  await settle();
  assert.deepEqual([ben.sinks, ben.on, ben.played], [['headset', ''], '', [['ben', '']]]);
  assert.deepEqual([mia.srcObject, mia.played], [null, []]);
  players.stop();
});

test('a chosen speaker that is gone: everybody on the default, and the choice is forgotten', async () => {
  const players = new Players('call');
  players.play('ben', stream('ben'));
  FakeAudio.gone.add('gone');
  rememberAudio({ input: 'mic', output: 'gone' });
  await settle();
  assert.deepEqual([FakeAudio.made[0].sinks, audioChoice()], [[''], { input: 'mic' }]);
  players.stop();
});

test('which chosen device is gone: only one that is missing among devices that can be named', () => {
  const list = { inputs: [{ deviceId: 'mic' }], outputs: [{ deviceId: 'speaker' }] };
  assert.deepEqual(goneFrom(list, { input: 'mic', output: 'headset' }), { output: 'headset' });
  assert.deepEqual(goneFrom(list, {}), {}, 'the default is never gone');
  assert.deepEqual(goneFrom({ inputs: [], outputs: [] }, { input: 'mic', output: 'speaker' }), {});
});

test('unplugged: only what is missing twice goes back to the default, the speaker without waiting for the microphone, and only in a call', async () => {
  const run = async (looks: Array<{ input?: string; output?: string }>, talking = [true, true]) => {
    const log: string[] = [];
    let opened = () => {};
    const ended = leaveGoneDevices({
      talking: () => talking.shift()!,
      gone: async () => looks.shift()!,
      wait: async (ms) => { log.push(`wait ${ms}`); },
      usualInput: () => new Promise<void>((_resolve, reject) => { log.push('input'); opened = () => reject(new Error('NotAllowedError')); }),
      usualOutput: async () => { log.push('output'); },
    });
    await settle();
    opened();
    await ended;
    return log;
  };
  const both = { input: 'headset', output: 'headset' };
  const wait = `wait ${GONE_FOR_MS}`;
  assert.deepEqual(await run([both, both]), [wait, 'output', 'input'], 'the question for the microphone holds nothing up');
  assert.deepEqual(await run([both, {}]), [wait], 'a headset that changed its mode is back');
  assert.deepEqual(await run([{ output: 'headset' }, { output: 'desk' }]), [wait], 'another one picked meanwhile has its own second');
  assert.deepEqual(await run([{}]), []);
  assert.deepEqual(await run([both, both], [true, false]), [wait], 'the call ended meanwhile');
  assert.deepEqual(await run([], [false]), []);
});
