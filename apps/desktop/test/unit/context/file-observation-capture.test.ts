import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { runAttempt } from '../../../src/runtime/agents/turn-attempt.ts';
import { GENERAL_MODE } from '../../../src/runtime/modes/service.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { Blobs } from '../../../src/runtime/files/store.ts';
import { ContextLedgerService } from '../../../src/runtime/context/ledger/service.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import type { TurnPlan } from '../../../src/runtime/agents/turn-types.ts';
import { setup } from '../agents/fixture.ts';
import { tempDir } from '../store/helpers.ts';
import { keepFor, redact } from './ledger-fixture.ts';

test('native Read records its file version in the real capture journal and ledger', async () => {
  const h = setup();
  const dir = tempDir('wf-observation-capture-');
  const files = new Blobs({ db: h.db, blobs: dir.dir, clock: h.clock, log: h.services.log });
  let ledger: ContextLedgerService | undefined;
  const journal = new Journal({ db: h.db, bus: h.bus, clock: h.clock, keepOutput: keepFor(files, () => ledger) });
  Object.assign(h.services, { runs: journal, files, secrets: { redact } });
  ledger = new ContextLedgerService({ services: () => h.services });
  h.services.ledger = ledger;
  const stop = ledger.start();
  try {
    const path = join(dir.dir, 'source.txt');
    writeFileSync(path, 'old content');
    journal.start({ id: 'run_1', agentId: h.tom.id, conversationId: h.chat.id, trigger: 'message' });
    const plan = { agent: h.tom, mode: GENERAL_MODE, conversationId: h.chat.id, thread: 'main', memberCursor: 0, focus: '' } as unknown as TurnPlan;
    h.state.script = async input => {
      input.onEvent({ type: 'tool_start', callId: 'read1', name: 'Read', args: { file_path: path }, own: true });
      input.onEvent({ type: 'tool_end', callId: 'read1', ok: true, summary: 'read', output: 'old content' });
      return { text: 'done', stop: 'done' };
    };
    await runAttempt(h.services, plan, h.routed(), h.request(), undefined);
    await journal.settled();
    let observation = ledger.items(h.tom.id, 'main').find(row => row.kind === 'tool')?.fileObservation;
    for (let i = 0; i < 100 && !observation?.version; i++) {
      await delay(10);
      observation = ledger.items(h.tom.id, 'main').find(row => row.kind === 'tool')?.fileObservation;
    }
    assert.equal(observation?.kind, 'read');
    assert.equal(observation?.path, path);
    assert.ok(observation?.version, 'capture stores the version, not just the path');
    assert.equal(observation.version.size, statSync(path).size);
    const result = journal.items('run_1').find(item => item.kind === 'tool_result');
    assert.deepEqual(result?.data.fileObservation, observation);
  } finally { stop(); dir.cleanup(); }
});

test('relative files.read reports the resolved absolute path and observed version', async () => {
  const dir = tempDir('wf-observation-relative-');
  try {
    const path = join(dir.dir, 'source.txt');
    writeFileSync(path, 'relative content');
    const read = fileTools().find(tool => tool.name === 'files.read')!;
    const ctx = { services: { paths: { workspace: dir.dir } }, agent: { id: 'ag_1' }, runId: 'run_1', mode: 'general', status: () => undefined } as never;
    const result = await read.run({ path: 'source.txt' } as never, ctx);
    assert.equal(result.isError, undefined);
    assert.equal(result.fileObservation?.path, path);
    assert.equal(result.fileObservation?.kind, 'read');
    assert.equal(result.fileObservation?.version?.size, statSync(path).size);
  } finally { dir.cleanup(); }
});


test('native write records the parent version from before the matching call', async () => {
  const h = setup();
  const dir = tempDir('wf-observation-parent-before-');
  const files = new Blobs({ db: h.db, blobs: dir.dir, clock: h.clock, log: h.services.log });
  let ledger: ContextLedgerService | undefined;
  const journal = new Journal({ db: h.db, bus: h.bus, clock: h.clock, keepOutput: keepFor(files, () => ledger) });
  Object.assign(h.services, { runs: journal, files, secrets: { redact } });
  ledger = new ContextLedgerService({ services: () => h.services });
  h.services.ledger = ledger;
  const stop = ledger.start();
  try {
    const path = join(dir.dir, 'new.txt');
    const parent = statSync(dir.dir);
    journal.start({ id: 'run_1', agentId: h.tom.id, conversationId: h.chat.id, trigger: 'message' });
    const plan = { agent: h.tom, mode: GENERAL_MODE, conversationId: h.chat.id, thread: 'main', memberCursor: 0, focus: '' } as unknown as TurnPlan;
    h.state.script = async input => {
      input.onEvent({ type: 'tool_start', callId: 'write1', name: 'Write', args: { file_path: path }, own: true });
      await delay(50); // Allow the call-time stat to finish before changing the directory.
      writeFileSync(path, 'new');
      input.onEvent({ type: 'tool_end', callId: 'write1', ok: true, summary: 'written', output: 'ok' });
      return { text: 'done', stop: 'done' };
    };
    await runAttempt(h.services, plan, h.routed(), h.request(), undefined);
    await journal.settled();
    let observation = ledger.items(h.tom.id, 'main').find(row => row.kind === 'tool')?.fileObservation;
    for (let i = 0; i < 100 && !observation?.parentBefore; i++) {
      await delay(10);
      observation = ledger.items(h.tom.id, 'main').find(row => row.kind === 'tool')?.fileObservation;
    }
    assert.deepEqual(observation?.parentBefore, { dev: parent.dev, ino: parent.ino, size: parent.size, mtimeMs: parent.mtimeMs, ctimeMs: parent.ctimeMs });
    assert.deepEqual(journal.items('run_1').find(item => item.kind === 'tool_result')?.data.fileObservation, observation);
  } finally { stop(); dir.cleanup(); }
});
