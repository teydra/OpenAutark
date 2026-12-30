// The app a person asks for on their phone while they still speak (src/runtime/phone/moon-ahead.ts), with a pretend Luna.
// Owns: what the phone is told, and which app its next job begins in. Never: which names count as said (moonwalk/app-said.test.ts),
// or how the phone opens it (apps/android, UseService).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { moonLiveOf } from '../../../src/runtime/browser/moon-live.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { FetchFn } from '../../../src/runtime/engines/http/common.ts';
import { appAhead, keepApps, takeApp } from '../../../src/runtime/phone/moon-ahead.ts';
import { cleanupB055 } from '../browser/b055-fakes.ts';
import { entered } from '../models/harness.ts';
import { company } from '../moonwalk/ask-company.ts';

after(cleanupB055);

const PIXEL = 'dev_pixel', OTHER = 'dev_other';

/** A phone with three apps. `sure` is how sure Luna is of the app named last. */
async function rig({ key = true, sure = () => 0.97, secret = '' }: { key?: boolean; sure?: () => number | Promise<number>; secret?: string } = {}) {
  const asked: string[] = [];
  const logged: string[] = [];
  const costs: unknown[] = [];
  const h = await company([key ? entered('acc_openai', 'openai') : entered('acc_key', 'anthropic')]);
  Object.assign(h.services, {
    spend: { record: (one: unknown) => { costs.push(one); } },
    log: { info: (...line: unknown[]) => { logged.push(JSON.stringify(line)); }, warn() {}, error() {}, debug() {} },
    secrets: { redact: (text: string) => (secret ? text.replaceAll(secret, '[secret]') : text) },
  });
  const services = h.services as RuntimeServices;
  const fetch: FetchFn = async (_url, init) => {
    asked.push(String(init?.body));
    return Response.json({ answers: [{ type: 'choice', choice: '0', confidence: await sure() }], usage: { input_tokens: 200 } });
  };
  keepApps(services, PIXEL, ['Gmail', 'Calendar', 'Private Diary']);
  return { services, asked, logged, costs, live: moonLiveOf(services), hear: (words: string, device = PIXEL) => appAhead(services, device, words, fetch), take: (device = PIXEL) => takeApp(services, device) };
}

test('the phone is told the app as soon as it is surely said, and its job begins there', async () => {
  const r = await rig();
  assert.equal(await r.hear('open'), undefined);
  assert.equal(await r.hear('open Gmail and'), 'Gmail');
  assert.equal(await r.hear('open Gmail and no the Calendar'), 'Calendar', 'the later word holds');
  assert.equal(r.asked.length, 2, 'no name, no question');
  assert.ok(!r.asked.join().includes('Private Diary'), 'an app nobody named goes to no model');
  assert.doesNotMatch(r.logged.join(), /Gmail|Calendar/, 'nothing they said stands in the log');
  assert.equal(r.costs.length, 2, 'paid for as theirs');
  assert.equal(r.take(), 'Calendar');
  assert.equal(r.take(), undefined, 'taken once');
});

test('each phone has its own apps and its own answer', async () => {
  const r = await rig();
  assert.equal(await r.hear('open Gmail', OTHER), undefined);
  assert.equal(await r.hear('open Gmail'), 'Gmail');
  assert.equal(r.take(OTHER), undefined);
  assert.equal(r.take(), 'Gmail');
});

test('unsure, with a secret in the words or without the quick model nothing is told', async () => {
  const unsure = await rig({ sure: () => 0.6 });
  assert.equal(await unsure.hear('what does Gmail cost'), undefined);
  assert.equal(unsure.take(), undefined);
  const secret = await rig({ secret: 'hunter2' });
  assert.equal(await secret.hear('open Gmail and type hunter2'), undefined);
  const without = await rig({ key: false });
  assert.equal(await without.hear('open Gmail'), undefined);
  assert.deepEqual([secret.asked, without.asked], [[], []]);
});

test('an answer that comes once the job began, or while one runs, counts no more', async () => {
  let answer = () => {};
  const r = await rig({ sure: () => new Promise((done) => { answer = () => done(0.97); }) });
  const late = r.hear('open Gmail');
  while (!r.asked.length) await new Promise((go) => setImmediate(go));
  assert.equal(r.take(), undefined);
  answer();
  assert.equal(await late, undefined);
  assert.equal(r.take(), undefined);

  const again = r.hear('open Gmail');
  while (r.asked.length < 2) await new Promise((go) => setImmediate(go));
  keepApps(r.services, PIXEL, ['Gmail']);
  answer();
  assert.equal(await again, undefined, 'the moon was closed and opened again meanwhile');
  const told = await rig();
  assert.equal(await told.hear('open Gmail'), 'Gmail');
  keepApps(told.services, PIXEL, ['Gmail']);
  assert.equal(told.take(), undefined, 'the next words begin anew');

  const busy = await rig();
  busy.live.begin({ job: 'Look at the page' } as never);
  assert.equal(await busy.hear('open Gmail'), undefined);
  assert.deepEqual(busy.asked, []);
});
