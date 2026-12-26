// What a new device does between the right digits and its list (join/run.ts), with the real desk of an older one at the other end.
// No connection stands behind the two that could end the exchange for them, as on the own network.

import assert from 'node:assert/strict';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import type { Logger } from '../../../src/runtime/contracts.ts';
import type { Talk } from '../../../src/runtime/devices/rendezvous/talk.ts';
import type { Found } from '../../../src/runtime/person/join/request.ts';
import { JoinRun } from '../../../src/runtime/person/join/run.ts';
import type { ServerLine } from '../../../src/runtime/person/join/server-line.ts';
import { Tries } from '../../../src/runtime/person/join/tries.ts';
import { JOIN_MS } from '../../../src/runtime/person/join/words.ts';
import { longOf, personNumberOf } from '../../../src/shared/person/index.ts';
import { until } from './homes.ts';
import { cheat, clockOf, first } from './join-rig.ts';
import { pc } from './pcs.ts';
import { fakeTimers } from './timers.ts';

const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;

/** A laptop that asks the office. `leave`: how it leaves the My ID it is in; `silent`: a second device of the office's answers nothing.
 *  Each of the two has its own time. */
async function asking(t: TestContext, { leave = async () => {}, silent = false }: { leave?(): Promise<void>; silent?: boolean } = {}) {
  const office = await first(t, 'office');
  const laptop = await pc(t, 'laptop');
  await laptop.speaker.begin();
  const time = fakeTimers(office.time.at);
  laptop.now = time.now;
  const steps: string[] = [];
  const talks: Talk[] = [];
  const there = office.found();
  const other = silent ? (await cheat(office.root)).found : undefined;
  const found: Found = {
    person: { root: office.root, devices: [...there.person.devices, ...(other?.person.devices ?? [])] },
    ask: async (fp, word) => {
      if (other?.person.devices.some((one) => one.fp === fp)) return other.ask(fp, word);
      const talk = await there.ask(fp, word);
      talks.push(talk);
      return talk;
    },
  };
  const run = new JoinRun({
    clock: clockOf(time), timers: time.timers, log, tries: new Tries(path.join(laptop.dir, 'tries'), clockOf(time)), card: () => ({ name: 'Laptop', kind: 'pc' }),
    speaker: async () => laptop.speaker,
    line: () => ({ ready: async () => true, find: async () => found, stop: () => {} }) as unknown as ServerLine,
    leave: async () => { steps.push('leaves'); await leave(); }, came: () => { steps.push('came'); }, idle: () => { steps.push('idle'); }, changed: () => {},
  });
  t.after(() => run.stop());
  await run.start({ number: await personNumberOf(await longOf(office.root)) });
  const digits = await until('its digits', () => run.state()?.digits);
  await until('the office holds it', () => office.desk.state()?.count === 1);
  let said: unknown;
  office.desk.enter(digits).then((answer) => { said = answer; }).catch(() => {}); // the person types them at the office
  return { office, laptop, run, time, steps, talk: () => talks[0]!, said: () => said };
}

test('its old My ID cannot be left right now: it says so, and the other one hears at once that nothing comes', async (t) => {
  const { office, run, steps, said } = await asking(t, { leave: async () => { throw new Error('the disk is full'); } });
  await until('the office has its answer', () => said());
  assert.deepEqual(said(), { no: 'no-match' });
  assert.equal(run.state()?.stop, 'late');
  assert.deepEqual(steps, ['leaves', 'idle']);
  assert.equal(office.pc.store.look().list?.length, 1);
});

test('it sleeps between the right digits and its next step: the old My ID is not left for a join that is over', async (t) => {
  const { office, laptop, run, time, steps, said } = await asking(t, { silent: true });
  await until('the digits were right', () => run.state()?.proved);
  assert.deepEqual(steps, [], 'it still asks the other one about the office');
  const { root, me } = laptop.store.look();
  time.at += 10 * 60_000;
  time.run(0);
  await until('it says so', () => run.state()?.stop === 'late');
  assert.deepEqual(steps, ['idle']);
  assert.deepEqual({ is: laptop.is, root: laptop.store.look().root, me: laptop.me }, { is: 'in', root, me });
  await until('the office has its answer', () => said());
  assert.deepEqual(said(), { no: 'no-match' });
  assert.equal(office.pc.store.look().list?.length, 1);
});

test('the same when its clock goes back meanwhile', async (t) => {
  const { run, time, steps } = await asking(t, { silent: true });
  await until('the digits were right', () => run.state()?.proved);
  const waits = time.at;
  time.at -= 60 * 60_000;
  time.step(waits + 60_000);
  time.at = waits - 60 * 60_000;
  await until('it says so', () => run.state()?.stop === 'late');
  assert.deepEqual(steps, ['idle']);
});

test('leaving takes longer than the other one waits: it gives no word for a join that is over', async (t) => {
  let go: (() => void) | undefined;
  const { office, laptop, run, time, steps } = await asking(t, { silent: true, leave: async () => go!() });
  go = () => { laptop.speaker.leave(); time.at += JOIN_MS + 1; };
  await until('the digits were right', () => run.state()?.proved);
  time.run(5_000);
  await until('it says so', () => run.state()?.stop === 'late');
  assert.deepEqual(steps, ['leaves', 'idle']);
  assert.equal(laptop.is, 'left', 'its screen tells from this that it is in none now');
  assert.equal(laptop.store.look().joining?.by, undefined);
  assert.equal(office.pc.store.look().list?.length, 1);
});

test('the other one is gone before this one has left: it gives no word', async (t) => {
  let go: (() => Promise<void>) | undefined;
  const { office, laptop, run, time, steps, talk } = await asking(t, { silent: true, leave: () => go!() });
  go = async () => { laptop.speaker.leave(); office.desk.stop(); await until('it is over', () => talk().over); };
  await until('the digits were right', () => run.state()?.proved);
  time.run(5_000);
  await until('it says so', () => run.state()?.stop === 'late');
  assert.deepEqual(steps, ['leaves', 'idle']);
  assert.equal(laptop.is, 'left');
  assert.equal(laptop.store.look().joining?.by, undefined);
});
