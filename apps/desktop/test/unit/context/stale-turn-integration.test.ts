import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { runAttempt } from '../../../src/runtime/agents/turn-attempt.ts';
import { SessionStore } from '../../../src/runtime/agents/sessions.ts';
import { buildTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { foldPending } from '../../../src/runtime/agents/rebuild.ts';
import { recordSent } from '../../../src/runtime/agents/volatile-delta.ts';
import { GENERAL_MODE } from '../../../src/runtime/modes/service.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { Blobs } from '../../../src/runtime/files/store.ts';
import { ContextLedgerService } from '../../../src/runtime/context/ledger/service.ts';
import { markStaleFileReads } from '../../../src/runtime/context/ledger/stale-files.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import { uncutProof } from '../../../src/runtime/tools/outputs.ts';
import { journalResult } from '../../../src/runtime/tools/journal.ts';
import type { ToolOutput } from '../../../src/runtime/tools/types.ts';
import type { TurnPlan } from '../../../src/runtime/agents/turn-types.ts';
import { setup } from '../agents/fixture.ts';
import { tempDir } from '../store/helpers.ts';
import { keepFor, redact } from './ledger-fixture.ts';

/** The turn phases over a real journal and ledger; `folder` holds the person's files, apart from the blob store. */
function world() {
  const h = setup();
  h.clock.set(Date.now()); // rows and files on one clock, as in the app
  const dir = tempDir('wf-stale-turn-');
  const folder = join(dir.dir, 'user');
  mkdirSync(folder);
  const files = new Blobs({ db: h.db, blobs: join(dir.dir, 'blobs'), clock: h.clock, log: h.services.log });
  let ledger: ContextLedgerService | undefined;
  const journal = new Journal({ db: h.db, bus: h.bus, clock: h.clock, keepOutput: keepFor(files, () => ledger) });
  Object.assign(h.services, { runs: journal, files, secrets: { redact } });
  ledger = new ContextLedgerService({ services: () => h.services });
  h.services.ledger = ledger;
  const stop = ledger.start();
  const plan = (conversationId: string) =>
    ({ agent: h.tom, mode: GENERAL_MODE, conversationId, thread: 'main', memberCursor: 0, focus: '' }) as unknown as TurnPlan;
  const nativeRead = async (path: string) => {
    journal.start({ id: 'run_1', agentId: h.tom.id, conversationId: h.chat.id, trigger: 'message' });
    h.state.script = async (input) => {
      input.onEvent({ type: 'tool_start', callId: 'read1', name: 'Read', args: { file_path: path }, own: true });
      input.onEvent({ type: 'tool_end', callId: 'read1', ok: true, summary: 'read', outputComplete: true, output: 'old' });
      return { text: 'done', stop: 'done' };
    };
    await runAttempt(h.services, plan(h.chat.id), h.routed(), h.request(), undefined);
    await journal.settled();
  };
  const tool = () => ledger.items(h.tom.id, 'main').find(item => item.kind === 'tool' || item.kind === 'file')!;
  /** Versions of a native call are filled in after the result is journaled. */
  const versioned = async () => {
    for (let i = 0; i < 100 && !tool().fileObservation?.parentVersion; i++) await sleep(5);
    assert.ok(tool().fileObservation?.version, 'the version landed');
    return tool();
  };
  return { ...h, folder, journal, ledger, plan, nativeRead, tool, versioned, cleanup: () => { stop(); dir.cleanup(); } };
}

test('turn preparation marks a changed native Read in the real ledger and schedules rebuild', async () => {
  const w = world();
  try {
    const path = join(w.folder, 'source.txt');
    writeFileSync(path, 'old');
    await sleep(20);
    await w.nativeRead(path);
    const row = await w.versioned();
    assert.equal(row.state, 'keep');
    assert.equal(foldPending(w.services, w.tom.id, 'main'), false);
    writeFileSync(path, 'new');
    const later = new Date(Date.now() + 10000);
    utimesSync(path, later, later);
    await buildTurn(w.services, w.plan(w.chat.id), w.request(), w.route, []);
    assert.equal(w.tool().state, 'condensed');
    assert.equal(foldPending(w.services, w.tom.id, 'main'), true);
  } finally { w.cleanup(); }
});

test('a file read in one chat stays whole, and every session that has not been told of a new file in its folder is', async () => {
  const w = world();
  try {
    const path = join(w.folder, 'offer.pdf');
    writeFileSync(path, 'old offer');
    await sleep(20);
    await w.nativeRead(path);
    await w.versioned();
    await sleep(20);
    writeFileSync(join(w.folder, 'offer-v2.pdf'), 'new offer');
    const real = w.services.context.prompt.bind(w.services.context);
    w.services.context.prompt = input => ({ ...real(input), sections: [{ name: 'now', text: '## Now' }] });
    const other = w.chats.create({ agentIds: [w.tom.id], createdBy: 'human' });
    const turn = await buildTurn(w.services, w.plan(other.id), w.request({ runId: 'run_2', conversationId: other.id }), w.route, []);
    // S3 live test, case B: the old letter is still exact – setting it aside made the agent deny it had ever read it.
    assert.equal(w.tool().state, 'keep');
    assert.equal(foldPending(w.services, w.tom.id, 'main'), false, 'no rebuild for a folder change');
    assert.match(JSON.stringify(turn), /Folders changed since I read files in them[^"]*My copies of offer\.pdf are still exactly/, 'the turn in chat B names the folder');
    const ask = (runId: string) => buildTurn(w.services, w.plan(other.id), w.request({ runId, conversationId: other.id }), w.route, []);
    assert.match((await ask('run_3')).prompt.volatile, /Folders changed/, 'no session holds it (the first turn may have been another chat or have failed)');
    w.engine.caps.sessions = true;
    new SessionStore(w.db).save({ agentId: w.tom.id, conversationId: 'main', engine: 'claude', accountId: w.account.id, ref: 'engine-a', generation: 1, cursorSeq: 0, updatedAt: w.clock.now() });
    const first = await ask('run_4');
    assert.match(first.prompt.volatile, /Folders changed/, 'a resumed session that never got it');
    recordSent(w.db, { agentId: w.tom.id, conversationId: 'main', engine: first.engine.id }, 'engine-a', first.volatileSent!, w.clock.now());
    assert.doesNotMatch((await ask('run_5')).prompt.volatile, /Folders changed since/, 'once per session and change');
  } finally { w.cleanup(); }
});

test('a folder that changed before the late stat landed is not recorded as seen', async () => {
  const w = world();
  try {
    const path = join(w.folder, 'a.txt');
    writeFileSync(path, 'a');
    await sleep(20);
    const later = new Date(Date.now() + 10000); // stands for an entry arriving between the result and the stat
    utimesSync(w.folder, later, later);
    await w.nativeRead(path);
    for (let i = 0; i < 100 && !w.tool().fileObservation?.version; i++) await sleep(5);
    assert.ok(w.tool().fileObservation!.version);
    assert.equal(w.tool().fileObservation!.parentVersion, undefined);
    const result = await markStaleFileReads(w.ledger, w.tom.id, 'main');
    assert.equal(result.marked, 0, 'the copy of a.txt itself is exact');
    assert.match(result.folders ?? '', /My copies of a\.txt/);
  } finally { w.cleanup(); }
});

test('files.read with a relative path records the resolved file and its versions', async () => {
  const w = world();
  try {
    writeFileSync(join(w.folder, 'note.md'), 'old');
    w.journal.start({ id: 'run_9', agentId: w.tom.id, conversationId: w.chat.id, trigger: 'message' });
    w.ledger.capture({ runId: 'run_9', agentId: w.tom.id, thread: 'main', fromSeq: 0, conversationId: w.chat.id, engine: 'codex', model: 'openai:gpt-5.5', seenSeq: 0 });
    const read = fileTools().find(entry => entry.name === 'files.read')!;
    const ctx = { services: { paths: { workspace: w.folder } }, agent: w.tom, runId: 'run_9', mode: 'general', signal: new AbortController().signal, status: () => undefined } as never;
    const output = await read.run({ path: 'note.md' } as never, ctx) as ToolOutput;
    w.journal.item('run_9', { kind: 'tool_call', name: 'files.read', data: { callId: 'c1', args: JSON.stringify({ path: 'note.md' }) }, effectStatus: 'none', idemKey: 'run_9:c1' });
    journalResult(w.services, 'run_9', 'files.read', 'c1', 'run_9:c1', output, [], uncutProof(output));
    await w.journal.settled();
    assert.match(w.tool().fileObservation!.path, /user[\\/]note\.md$/);
    assert.ok(w.tool().fileObservation!.version && w.tool().fileObservation!.parentVersion);
    assert.equal((await markStaleFileReads(w.ledger, w.tom.id, 'main')).marked, 0);
    await sleep(20);
    writeFileSync(join(w.folder, 'note-new.md'), 'new');
    assert.match((await markStaleFileReads(w.ledger, w.tom.id, 'main')).folders ?? '', /My copies of note\.md/);
  } finally { w.cleanup(); }
});

test('a row from before versions were recorded is found through its journaled call and judged by its time', async () => {
  const w = world();
  try {
    const path = join(w.folder, 'IMG_2052.jpg');
    writeFileSync(path, 'old image');
    await sleep(20);
    w.clock.set(Date.now());
    // As an older version left it: the journal rows and the ledger item, no fileObservation anywhere.
    w.journal.start({ id: 'run_old', agentId: w.tom.id, conversationId: w.chat.id, trigger: 'message' });
    const legacy = (callId: string, data: Record<string, unknown> = {}, ok = true) => {
      w.journal.item('run_old', { kind: 'tool_call', name: 'Read', data: { callId, args: JSON.stringify({ file_path: path }), ...data }, effectStatus: 'none', idemKey: `old:${callId}` });
      const result = w.journal.item('run_old', { kind: 'tool_result', name: 'Read', data: { callId, ok }, effectStatus: 'none', idemKey: `old:${callId}:result` });
      return w.ledger.record(w.tom.id, 'main', { kind: 'tool', runId: 'run_old', title: 'Read', tokens: 10, ref: `item:${result.id}` }).itemId;
    };
    const local = legacy('a');
    legacy('failed', {}, false);
    legacy('remote', { device: 5 });
    assert.deepEqual(w.ledger.fileCalls(w.tom.id, 'main'), [{ itemId: local, observation: { path, kind: 'read' } }]);
    assert.equal((await markStaleFileReads(w.ledger, w.tom.id, 'main')).marked, 0);
    await sleep(20);
    writeFileSync(path, 'new image');
    assert.equal((await markStaleFileReads(w.ledger, w.tom.id, 'main')).marked, 1);
    assert.equal(w.ledger.items(w.tom.id, 'main').find(item => item.itemId === local)!.state, 'condensed');
  } finally { w.cleanup(); }
});


test('returning to an older engine session warns about a stale mark applied on another engine', async () => {
  const w = world();
  try {
    const path = join(w.folder, 'source.txt');
    writeFileSync(path, 'old');
    await w.nativeRead(path);
    await w.versioned();
    w.engine.caps.sessions = true;
    const sessions = new SessionStore(w.db);
    const at = w.clock.now();
    sessions.save({ agentId: w.tom.id, conversationId: 'main', engine: 'claude', accountId: w.account.id, ref: 'engine-a', generation: 1, cursorSeq: 0, updatedAt: at });
    w.clock.set(at + 10);
    writeFileSync(path, 'changed externally');
    assert.equal((await markStaleFileReads(w.ledger, w.tom.id, 'main')).marked, 1);
    // Engine B rebuilt the ledger, making the mark globally applied, but A still has the old copy.
    w.ledger.rebuilt(w.tom.id, 'main', w.ledger.projection(w.tom.id, 'main'));
    sessions.save({ agentId: w.tom.id, conversationId: 'main', engine: 'codex', ref: 'engine-b', generation: 1, cursorSeq: 0, updatedAt: at + 20 });
    assert.deepEqual(w.ledger.pendingStale(w.tom.id, 'main'), []);
    const turn = await buildTurn(w.services, w.plan(w.chat.id), w.request({ runId: 'run_resume' }), w.route, []);
    assert.equal(turn.session?.ref, 'engine-a');
    assert.match(turn.prompt.volatile, /source\.txt on .* It changed afterwards/);
  } finally { w.cleanup(); }
});

test('a timed-out file check is visible in the turn live context', async () => {
  const w = world();
  try {
    const plan = { ...w.plan(w.chat.id), staleCheck: Promise.resolve({ marked: 0, unchecked: 3 }) };
    const turn = await buildTurn(w.services, plan, w.request({ runId: 'run_timeout' }), w.route, []);
    assert.match(turn.prompt.volatile, /Not checked for changes this turn: 3 earlier file reads/);
  } finally { w.cleanup(); }
});
