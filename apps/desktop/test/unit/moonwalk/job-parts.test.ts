// A job whose words come in parts (job.ts "...", computer/moon-start.ts): a person speaks, and the first part may be half a sentence.
// Owns: that the worker waits for the rest and goes on with it, once in vain at most, and that the first words wait for their place.
// Never: retests the loop itself (job.test.ts) or the list of jobs (browser/moon-live.test.ts).
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { moonLiveOf, type MoonHandle } from '../../../src/runtime/browser/moon-live.ts';
import { bindComputer, placeNow } from '../../../src/runtime/computer/moon-place.ts';
import { joinPart, LISTENING, maybePart, startInParts } from '../../../src/runtime/computer/moon-start.ts';
import type { ComputerService } from '../../../src/runtime/computer/service.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { REST_MS } from '../../../src/runtime/moonwalk/job.ts';
import { LISTENING_STEP } from '../../../src/runtime/moonwalk/job-steps.ts';
import { cleanupB055 } from '../browser/b055-fakes.ts';
import { entered } from '../models/harness.ts';
import { company } from './ask-company.ts';
import { A, B, F, play, type Play, type Played } from './job-stage.ts';

after(cleanupB055);

type Take = (text: string) => void;
/** What the worker was told, message by message. */
const told = (r: Played): string[] => r.messages.filter((m) => m.role === 'user').map((m) => m.content);

function speaking(atRest: (take: Take) => void): { o: Play; steps: string[] } {
  const steps: string[] = [];
  let take: Take = () => {};
  return { steps, o: { job: 'Write into the name field', parts: true, listen: (t) => { if (t) take = t; }, onStep: (s) => { steps.push(s); if (s === LISTENING_STEP) atRest(take); } } };
}

test('half a sentence: the worker waits and gets the rest as part of the job', async () => {
  const { o, steps } = speaking((take) => { setTimeout(() => take('Eva Graz please'), 5); });
  const r = await play(A([F('Name'), B('Search')]), ['...', 't 100 "Eva Graz"', 'x "written"'], o);
  assert.ok(r.done.some((d) => d.includes('Eva Graz')), r.done.join(' ; '));
  assert.equal(steps.filter((s) => s === LISTENING_STEP).length, 1);
  assert.match(told(r)[0]!, /THE JOB MAY BE SPOKEN/);
  assert.match(told(r)[1]!, /Eva Graz please/);
});

test('nothing more comes: one wait, then the worker goes by the words it has', async (t) => {
  const { o, steps } = speaking(() => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    setImmediate(() => { t.mock.timers.tick(REST_MS); t.mock.timers.reset(); });
  });
  const r = await play(A([F('Name')]), ['...', '...', 'x "the name is missing"'], o);
  assert.equal(steps.filter((s) => s === LISTENING_STEP).length, 1);
  assert.match(told(r)[1]!, /the person said no more/);
  assert.match(told(r)[2]!, /no more words come/);
  assert.equal(r.worker, 3);
});

test('an agent\'s job is whole: it is told nothing of parts and never waits', async () => {
  const steps: string[] = [];
  const r = await play(A([F('Name')]), ['...', 'x "the name is missing"'], { onStep: (s) => steps.push(s) });
  assert.doesNotMatch(told(r)[0]!, /SPOKEN/);
  assert.ok(!steps.includes(LISTENING_STEP));
});

test('a stop ends the wait at once', async () => {
  const stop = new AbortController();
  const { o } = speaking(() => { setTimeout(() => stop.abort(), 5); });
  const began = Date.now();
  await play(A([F('Name')]), ['...', 'x "not reached"'], { ...o, signal: stop.signal }).catch(() => undefined);
  assert.ok(Date.now() - began < REST_MS / 2);
});

test('few words without a closing mark may be a part, and the next go behind them', () => {
  assert.deepEqual(['Can you please', 'Open the.', 'What time is it?', 'Find the cheapest train to Vienna for tomorrow morning'].map(maybePart), [true, true, false, false]);
  assert.equal(joinPart('Can you please', ' open Notepad '), 'Can you please open Notepad');
});

async function rig() {
  const h = await company([entered('acc_key', 'anthropic')], {});
  const services = h.services as RuntimeServices;
  Object.assign(services, { secrets: { redact: (s: string) => s } });
  bindComputer(services, { canControl: () => true, windows: async () => [] } as unknown as ComputerService);
  const went: string[] = [];
  const to = (place: string) => async (job: string, live: MoonHandle): Promise<void> => {
    went.push(`${place}: ${job}`);
    live.end({ kind: 'answer', text: 'Done.', did: [], ms: 1 });
  };
  const start = (job: string, ms = 60): Promise<void> => startInParts(services, job, { pc: to('pc'), tab: to('tab'), ms });
  return { services, list: moonLiveOf(services), went, start };
}

test('the first words name no place: the job stands there at once, and the next words send it to the PC', async () => {
  const r = await rig();
  assert.equal(await placeNow(r.services, { job: 'Can you please' }), undefined);
  const done = r.start('Can you please', 5000);
  const job = r.list.mine()!;
  assert.deepEqual([job.step, job.hears], [LISTENING, true]);
  assert.throws(() => r.start('Another'), { code: 'conflict' });
  r.list.say(job.id, 'write milk in Notepad');
  await done;
  assert.deepEqual(r.went, ['pc: Can you please write milk in Notepad']);
  assert.equal(r.list.state().jobs[0]!.job, 'Can you please write milk in Notepad');
});

test('silence leaves it to the browser, a stop ends it before anything starts', async () => {
  const quiet = await rig();
  await quiet.start('Cheap trains to Vienna', 5);
  assert.deepEqual(quiet.went, ['tab: Cheap trains to Vienna']);

  const stopped = await rig();
  const done = stopped.start('Can you please', 5000);
  stopped.list.stop(stopped.list.mine()!.id);
  await done;
  assert.deepEqual(stopped.went, []);
  assert.equal(stopped.list.state().jobs[0]!.end!.kind, 'stopped');
});
