// 2.1.101 stage 3: the plans' programs in a phone's Linux as its page shows them (src/runtime/remote/phone-programs.ts) – what is
// not there says what it takes, a tap fetches exactly that one and once, every step and the reason of a failure go out as one flat
// line. The app's end of these lines is apps/android test/phonepc/PcRunTest.java, the page's test/unit/ui/phone-pc.test.ts.
// Owns: these assertions. Never: a real download (test/unit/accounts/phone-install.test.ts) or a real phone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Bus } from '../../../src/runtime/bus.ts';
import { phonePrograms, type ProgramSay } from '../../../src/runtime/remote/phone-programs.ts';
import { PHONE_CLI_DOWNLOADS, PHONE_CLIS, type CliInstalling, type DetectionReport, type PhoneCli } from '../../../src/shared/model/providers.ts';

function phone(clis: DetectionReport['clis'] = [{ provider: 'claude' }, { provider: 'codex' }], newer?: (program: PhoneCli) => Promise<boolean>) {
  const bus = new Bus();
  const said: ProgramSay[] = [], logs: string[] = [], asked: PhoneCli[] = [], options: unknown[] = [];
  const ends: Array<{ done(): void; fail(error: Error): void }> = [];
  const report = { clis, localServers: [], envKeys: [], checkedAt: 1 } satisfies DetectionReport;
  const programs = phonePrograms({
    accounts: {
      detect: async () => report,
      ...(newer ? { newer } : {}),
      install: (provider, how) => { options.push(how); asked.push(provider as PhoneCli); return new Promise((done, fail) => { ends.push({ done, fail }); }); },
    },
    bus, say: (line) => { said.push(line); }, log: (text) => { logs.push(text); },
  });
  const step = (now: Partial<CliInstalling>) => bus.emit('account.installing', { provider: 'claude', state: 'downloading', done: 0, total: 0, ...now });
  const settle = () => new Promise<void>((resolve) => { setImmediate(resolve); });
  return { programs, said, logs, asked, options, ends, step, settle, report };
}

test('once the runtime is up each program says how it stands, and a missing one what it takes', async () => {
  const one = phone([{ provider: 'claude', path: '/root/.local/claude' }, { provider: 'codex' }, { provider: 'antigravity' }]);
  await one.programs.tell();
  assert.deepEqual(one.said, PHONE_CLIS.map((program) => (program === 'claude' ? { program, state: 'there' } : { program, state: 'missing', ...PHONE_CLI_DOWNLOADS[program] })));
  assert.deepEqual(one.asked, [], 'nothing is fetched by itself');
});

test('a tap fetches that one, once; every step goes out as a flat line', async () => {
  const one = phone();
  one.programs.get('claude');
  one.programs.get('claude'); // a second tap while it runs
  one.programs.get('rm -rf'); // no program of these
  assert.deepEqual(one.asked, ['claude']);
  one.step({});
  one.step({ done: 40e6, total: 160e6 });
  one.step({ state: 'unpacking' });
  await one.programs.tell(); // a new look in the middle does not say "missing"
  one.step({ state: 'done' });
  one.ends[0].done();
  await one.settle();
  assert.deepEqual(one.said.filter((line) => line.program === 'claude'), [
    { program: 'claude', state: 'downloading' }, { program: 'claude', state: 'downloading' },
    { program: 'claude', state: 'downloading', done: 40e6, total: 160e6 }, { program: 'claude', state: 'unpacking' }, { program: 'claude', state: 'there' },
  ]);
  assert.ok(one.said.every((line) => Object.values(line).every((value) => typeof value !== 'object')), 'the app reads flat lines only');
});

test('a failure says why once, with what it takes, and the next tap tries again', async () => {
  const one = phone();
  one.programs.get('codex');
  one.step({ provider: 'codex', state: 'failed', error: 'No room.' });
  one.ends[0].fail(new Error('No room.'));
  await one.settle();
  assert.deepEqual(one.said.at(-1), { program: 'codex', state: 'failed', ...PHONE_CLI_DOWNLOADS.codex, error: 'No room.' });
  assert.equal(one.said.filter((line) => line.state === 'failed').length, 1);
  one.programs.get('codex');
  assert.deepEqual(one.asked, ['codex', 'codex']);
  one.ends[1].fail(new Error('Autark does not find it.')); // a refusal no step told
  await one.settle();
  assert.equal(one.said.at(-1)?.error, 'Autark does not find it.');
});

test('it was there already, or the sign-in page on the phone fetched it: the line says so too', async () => {
  const one = phone();
  one.programs.get('claude');
  one.ends[0].done();
  await one.settle();
  assert.deepEqual(one.said.at(-1), { program: 'claude', state: 'there' });
  one.step({ provider: 'codex', state: 'downloading', done: 1, total: 2 });
  assert.deepEqual(one.said.at(-1), { program: 'codex', state: 'downloading', done: 1, total: 2 });
  one.step({ provider: 'antigravity', state: 'downloading' });
  assert.equal(one.said.at(-1)?.program, 'codex', 'a program the page has no row for stays out');
});

const HERE = [{ provider: 'claude' as const, path: '/root/claude' }, { provider: 'codex' as const, path: '/root/codex' }, { provider: 'copilot' as const, path: '/root/copilot' }];

test('a newer release of one that is there is offered with its size, fetched by the tap alone, and gone once it is here (28.12.2026)', async () => {
  let newest = true;
  const one = phone(HERE, async (program) => { if (program === 'copilot') throw new Error('no connection'); return program === 'claude' && newest; });
  await one.programs.tell();
  await one.settle();
  const of = (program: PhoneCli) => one.said.filter((line) => line.program === program);
  const offer = { program: 'claude', state: 'there', ...PHONE_CLI_DOWNLOADS.claude };
  assert.deepEqual(of('claude'), [{ program: 'claude', state: 'there' }, offer]);
  assert.deepEqual([of('codex'), of('copilot')], [[{ program: 'codex', state: 'there' }], [{ program: 'copilot', state: 'there' }]], 'current, or no answer: no offer');
  assert.deepEqual(one.asked, [], 'nothing is fetched by itself');
  await one.programs.tell();
  assert.deepEqual(of('claude').at(-1), offer, 'a later look does not take the offer away in between');
  one.programs.get('claude');
  assert.deepEqual([one.asked, one.options], [['claude'], [{ newest: true }]]);
  newest = false;
  one.step({ state: 'done' });
  one.ends[0].done();
  await one.settle();
  assert.deepEqual(of('claude').at(-1), { program: 'claude', state: 'there' });
});

test('an update that fails says that the version on the phone still works, also at the second try', async () => {
  const one = phone(HERE, async () => true);
  await one.programs.tell();
  await one.settle();
  for (const nth of [0, 1]) {
    one.programs.get('claude');
    one.step({ state: 'failed', error: 'No room.' });
    one.ends[nth].fail(new Error('No room.'));
    await one.settle();
    assert.equal(one.said.at(-1)?.error, 'No room. The version on this phone still works.');
  }
});

test('a tap quicker than the question for a newer release is not talked over by it', async () => {
  let answer = (_: boolean) => {};
  const one = phone([HERE[0]!], () => new Promise((resolve) => { answer = resolve; }));
  await one.programs.tell();
  one.programs.get('claude');
  answer(true);
  await one.settle();
  assert.equal(one.said.at(-1)?.state, 'downloading');
});

test('a look that fails is logged and ends nothing', async () => {
  const one = phone();
  const broken = phonePrograms({ accounts: { detect: async () => { throw new Error('no'); }, install: async () => undefined }, bus: new Bus(), say: (line) => { one.said.push(line); }, log: (text) => { one.logs.push(text); } });
  await broken.tell();
  assert.deepEqual([one.said, one.logs], [[], ['[programs] not read: no']]);
});
