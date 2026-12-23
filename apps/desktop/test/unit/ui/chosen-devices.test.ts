// 23.12.2026 (found in the code: a microphone or speaker chosen in a call counted for the agents' voice alone): the people of a
// call hear the chosen microphone and are heard on the chosen speaker – from the start, when another is picked during the call,
// and back on the default when the chosen one is gone. The new microphone is in use before the old one closes; picks made in a
// row end on the last; a refused microphone keeps the choice; an empty device list says nothing about a device.
// Owns: these assertions only. Never: a real device or connection.

import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';

const kept = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } } });

/** An audio element: which speaker it was sent to, in order. */
class FakeAudio {
  static readonly made: FakeAudio[] = [];
  static gone = new Set<string>();
  srcObject: unknown = null; autoplay = false; volume = 1; readonly sinks: string[] = [];
  constructor() { FakeAudio.made.push(this); }
  async play() {}
  async setSinkId(id: string) { if (FakeAudio.gone.has(id)) throw new Error('NotFoundError'); this.sinks.push(id); }
}
Object.assign(globalThis, { Audio: FakeAudio });

const { AUDIO_KEY, audioChoice, chosenAudio, goneFrom, rememberAudio } = await import('../../../src/ui/chat/call/audio-devices.ts');
const { callMicrophone } = await import('../../../src/ui/chat/call/call-sound.ts');
const { ChosenMicrophone } = await import('../../../src/ui/chat/call/chosen-microphone.ts');
const { Players } = await import('../../../src/ui/chat/call/players.ts');

const settle = async () => { for (let round = 0; round < 6; round++) await new Promise<void>((resolve) => setTimeout(resolve, 0)); };
const stream = (name: string) => ({ name }) as unknown as MediaStream;

/** Microphones that open by name ('' the default) unless `refused` holds it, and a log of what happened in which order. */
function rig(refused: string[] = []) {
  const log: string[] = [];
  const no = new Set(refused);
  const name = (constraints: MediaTrackConstraints) => (constraints.deviceId as { exact: string } | undefined)?.exact ?? '';
  const mic = new ChosenMicrophone(
    async (next) => { log.push(`swap ${(next as unknown as { name: string }).name}`); },
    async (constraints) => {
      const id = name(constraints);
      log.push(`open ${id}`);
      await Promise.resolve();
      if (no.has(id)) throw new Error('NotFoundError');
      return { stream: stream(id), close: () => { log.push(`close ${id}`); } };
    },
  );
  return { mic, log, no };
}

beforeEach(() => { rememberAudio({ input: undefined, output: undefined }); FakeAudio.made.length = 0; FakeAudio.gone.clear(); });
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
  const players = new Players();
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

test('a chosen speaker that is gone: everybody on the default, and the choice is forgotten', async () => {
  const players = new Players();
  players.play('ben', stream('ben'));
  FakeAudio.gone.add('gone');
  rememberAudio({ input: 'mic', output: 'gone' });
  await settle();
  assert.deepEqual([FakeAudio.made[0].sinks, audioChoice()], [[''], { input: 'mic' }]);
  players.stop();
});

test('which chosen device is gone: only one that is missing among devices that can be named', () => {
  const list = { inputs: [{ deviceId: 'mic' }], outputs: [{ deviceId: 'speaker' }] };
  assert.deepEqual(goneFrom(list, { input: 'mic', output: 'headset' }), { input: false, output: true });
  assert.deepEqual(goneFrom(list, {}), { input: false, output: false }, 'the default is never gone');
  assert.deepEqual(goneFrom({ inputs: [], outputs: [] }, { input: 'mic', output: 'speaker' }), { input: false, output: false });
});
