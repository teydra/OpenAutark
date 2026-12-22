// 22.12.2026 (Opus 5.6 stayed unlisted after Claude Code was updated): the status probe kept the old program's model list for
// its minute, and a probe still running from the old program could write it back. forget (claude/status.ts, called by the
// engine's cliChanged when the copy Autark starts changed) drops every cached probe; one in flight then answers its own
// callers but is neither shared nor kept.
// Owns: these assertions only. Never: a real CLI (the probe's read is scripted, the engine test runs the scripted CLI).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClaudeStatus, type ClaudeProbe } from '../../../src/runtime/engines/claude/status.ts';
import type { Executable } from '../../../src/runtime/accounts/executables.ts';
import { fakeSpawn, testSupervisor } from './fakes.ts';
import { claudeAccount, claudeSetup, type ClaudeScript } from './claude-fixture.ts';

type Raw = Awaited<ReturnType<ClaudeStatus['read']>>;

const EXE: Executable = { command: '/fake-bin/claude', prefixArgs: [], path: '/fake-bin/claude' };
const listing = (...values: string[]): Raw => ({ init: { models: values.map((value) => ({ value })) }, initAnswered: true });
const listed = (probe: ClaudeProbe) => probe.init?.models.map((model) => model.value);

/** A status whose probe processes are scripted: each read waits until the test answers it (`reads[n](raw)`). */
function scripted() {
  const clock = { now: 1_800_000_000_000 };
  const status = new ClaudeStatus({ supervisor: testSupervisor(fakeSpawn(() => {}).spawn), tempDir: '/fake-temp', now: () => clock.now });
  const reads: Array<(raw: Raw) => void> = [];
  status.read = () => new Promise<Raw>((resolve) => { reads.push(resolve); });
  return { status, clock, reads };
}

test('after forget the next probe asks the program anew instead of answering from its minute of cache', async () => {
  const { status, clock, reads } = scripted();
  const person = claudeAccount();
  const first = status.probe(EXE, person);
  reads[0](listing('claude-opus-5-5'));
  assert.deepEqual(listed(await first), ['claude-opus-5-5']);
  clock.now += 59_000;
  assert.deepEqual(listed(await status.probe(EXE, person)), ['claude-opus-5-5']);
  assert.equal(reads.length, 1, 'within the throttle: no second process');

  status.forget();
  const fresh = status.probe(EXE, person);
  assert.equal(reads.length, 2, 'the changed program is asked at once');
  reads[1](listing('claude-opus-5-5', 'claude-opus-5-6'));
  assert.deepEqual(listed(await fresh), ['claude-opus-5-5', 'claude-opus-5-6']);
  assert.deepEqual(listed(await status.probe(EXE, person)), ['claude-opus-5-5', 'claude-opus-5-6']);
  assert.equal(reads.length, 2, 'the new reading is cached as before');
});

test('a probe in flight at forget is not shared, and its late answer does not overwrite the new one', async () => {
  const { status, reads } = scripted();
  const person = claudeAccount();
  const old = status.probe(EXE, person);
  status.forget();
  const fresh = status.probe(EXE, person);
  assert.equal(reads.length, 2, 'a caller after forget does not wait on the old program\'s probe');

  reads[1](listing('claude-opus-5-5', 'claude-opus-5-6'));
  await fresh;
  reads[0](listing('claude-opus-5-5'));
  assert.deepEqual(listed(await old), ['claude-opus-5-5'], 'the old probe still answers the caller that asked it');
  assert.deepEqual(listed(await status.probe(EXE, person)), ['claude-opus-5-5', 'claude-opus-5-6']);
  assert.equal(reads.length, 2, 'the cache holds the new program\'s reading');
});

test('the old probe ending does not drop the new one in flight: later callers still share it', async () => {
  const { status, reads } = scripted();
  const person = claudeAccount();
  const old = status.probe(EXE, person);
  status.forget();
  const fresh = status.probe(EXE, person);
  reads[0](listing('claude-opus-5-5'));
  await old;
  const shared = status.probe(EXE, person);
  assert.equal(reads.length, 2, 'one process for the new program');
  reads[1](listing('claude-opus-5-6'));
  assert.deepEqual([listed(await fresh), listed(await shared)], [['claude-opus-5-6'], ['claude-opus-5-6']]);
});

test('Claude engine: cliChanged lists the new program\'s models at the next listModels, not after the throttle', async () => {
  const script: ClaudeScript = { init: { models: [{ value: 'claude-opus-5-5' }] } };
  const { engine, cli } = claudeSetup(script);
  const person = claudeAccount();
  assert.deepEqual((await engine.listModels(person)).map((model) => model.model), ['claude-opus-5-5']);
  script.init = { models: [{ value: 'claude-opus-5-5' }, { value: 'claude-opus-5-6' }] }; // the program was updated meanwhile
  assert.deepEqual((await engine.listModels(person)).map((model) => model.model), ['claude-opus-5-5'], 'before: the cached probe');
  assert.equal(cli.of('probe').length, 1);

  await engine.cliChanged();
  assert.deepEqual((await engine.listModels(person)).map((model) => model.model), ['claude-opus-5-5', 'claude-opus-5-6']);
  assert.equal(cli.of('probe').length, 2);
  await engine.dispose();
});
