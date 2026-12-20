// What a context item says about its call (research 16.12.2026, round 47 G and D): how it ended stands beside the output,
// and a result counts from when it arrived, not from when the call started.
// Owns: these checks. Never: a real engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { applyFold } from '../../../src/runtime/agents/compact.ts';
import { freshStart, freshText } from '../../../src/runtime/context/fresh-start.ts';
import { contextItems, originalItem } from '../../../src/runtime/context/items.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import { ManualClock } from '../fakes.ts';
import { memoryDb, recordingBus } from '../store/helpers.ts';

const AGENT = 'ag_ava';
const HANDOVER = 'Next: check the latest build. '.repeat(9);

function setup() {
  const db = memoryDb();
  db.run(`INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES (?, 'Ava', '{}', 'human', 0, 0)`, [AGENT]);
  const clock = new ManualClock(Date.UTC(2026, 11, 16, 10, 0, 0));
  const dir = mkdtempSync(path.join(tmpdir(), 'outcome-'));
  const runs = new Journal({
    db, clock, bus: recordingBus().bus,
    keepOutput: async (text) => { writeFileSync(path.join(dir, 'blob_1'), text); return 'blob_1'; },
  });
  const log = { debug() {}, info() {}, warn(message: string, data: unknown) { throw new Error(`${message} ${JSON.stringify(data)}`); }, error() {} };
  const services = {
    db, clock, log, runs, secrets: { redact: (text: string) => text }, files: { path: (id: string) => path.join(dir, id) },
    chats: { list: () => [], message: () => undefined, members: () => [], messages: () => [], search: () => [] },
  } as unknown as RuntimeServices;
  runs.start({ id: 'run_1', agentId: AGENT, trigger: 'manual' });
  const call = (callId: string, args = `{"n":"${callId}"}`) => runs.item('run_1', { kind: 'tool_call', name: 'check', data: { callId, args } }).id;
  const result = (callId: string, data: Record<string, unknown>) => runs.item('run_1', { kind: 'tool_result', name: 'check', data: { callId, ...data } }).id;
  const items = () => contextItems(services, AGENT, MAIN_THREAD);
  const fresh = () => freshText(freshStart(services, { agentId: AGENT, thread: MAIN_THREAD }));
  const restore = (id: string) => originalItem(services, AGENT, id) ?? '';
  const handover = () => applyFold(db, AGENT, MAIN_THREAD, { handover: HANDOVER }, items(), clock.now());
  return { clock, runs, call, result, items, fresh, restore, handover };
}

/** An engine-native result as agents/turn-attempt.ts journals it. */
const native = (ok: boolean, summary: string, output: string) => ({ ok, summary, preview: [summary, output].filter(Boolean).join('\n'), ...(output ? { output } : {}) });
/** One of our tools' results (tools/journal.ts). */
const ours = (ok: boolean, text: string) => ({ ok, preview: text, blobIds: [], output: { content: [{ type: 'text', text }], isError: !ok } });

test('a failed check reads as failed, with the engine’s status word, in the fresh start and in the original', () => {
  const h = setup();
  h.call('pass');
  const passed = h.result('pass', native(true, 'exit 0', 'Checked'));
  h.call('fail');
  const failed = h.result('fail', native(false, 'exit 1', 'Checked'));
  assert.match(h.restore(passed), /→ \[ok: exit 0\] Checked$/);
  assert.match(h.restore(failed), /→ \[failed: exit 1\] Checked$/);
  assert.match(h.fresh(), /→ \[ok: exit 0\] Checked\n[^\n]*→ \[failed: exit 1\] Checked$/);
});

test('our tools: ok or failed, a failure without output too; no status is never read as ok', () => {
  const h = setup();
  h.call('good');
  const good = h.result('good', ours(true, 'saved'));
  h.call('bad');
  const bad = h.result('bad', ours(false, 'no such file'));
  h.call('mute');
  const mute = h.result('mute', native(false, '', ''));
  h.call('none');
  const none = h.result('none', { output: 'some text' });
  h.call('open');
  assert.match(h.restore(good), /→ \[ok\] saved$/);
  assert.match(h.restore(bad), /→ \[failed\] no such file$/);
  assert.match(h.restore(mute), /→ \[failed\] $/);
  assert.match(h.restore(none), /→ some text$/);
  assert.match(h.fresh(), /check \{"n":"open"\}$/, 'a call without a result claims nothing');
});

test('a status word the output already starts with is not said twice; an older copy of a failed call stays failed', () => {
  const h = setup();
  const log = `Error: build broke\n${'at step one of the build\n'.repeat(10)}`;
  h.call('first', '{}');
  const first = h.result('first', native(false, log.slice(0, 120), log));
  h.clock.advance(1_000);
  h.call('again', '{}');
  h.result('again', native(true, 'exit 0', 'built'));
  h.call('other');
  h.result('other', native(true, 'built', 'built'));
  assert.ok(h.restore(first).endsWith(`→ [failed] ${log}`), h.restore(first));
  const h2 = setup();
  // Since round 47 (defect J) a call keeps its own id, so that is the id the hint names.
  const older = h2.call('a', '{}');
  h2.result('a', native(false, 'exit 1', log));
  h2.clock.advance(1_000);
  h2.call('b', '{}');
  h2.result('b', native(true, 'exit 0', log));
  assert.ok(h2.fresh().includes(`→ [failed: exit 1] [same call again below – restore: ${older}]`), h2.fresh());
});

test('a long output read back from its blob keeps the status', async () => {
  const h = setup();
  const long = `${'line of a long build log\n'.repeat(400)}END`;
  h.call('long');
  const id = h.result('long', native(false, 'exit 1', long));
  await h.runs.settled();
  assert.ok(h.restore(id).includes('→ [failed: exit 1] line of a long build log'), h.restore(id).slice(0, 200));
  assert.ok(h.restore(id).endsWith('END'), 'the whole output, from the blob');
});

test('a result that arrives after the handover is part of the next fresh start; an unfinished call is not', () => {
  const h = setup();
  h.call('slow');
  h.call('never');
  h.clock.advance(1_000);
  h.handover();
  h.clock.advance(1_000);
  const id = h.result('slow', ours(true, 'Late completion'));
  const text = h.fresh();
  assert.ok(text.includes('Late completion'), text);
  assert.ok(!text.includes('"never"'), text);
  assert.ok(h.restore(id).includes('Late completion'));
});

test('overlapping calls stand in the order their results came, around the handover too', () => {
  const h = setup();
  h.call('a');
  h.clock.advance(1_000);
  h.call('b');
  h.clock.advance(1_000);
  h.result('b', ours(true, 'B done'));
  h.clock.advance(1_000);
  h.result('a', ours(true, 'A done'));
  assert.match(h.fresh(), /B done[\s\S]*A done/);
  const g = setup();
  g.call('a');
  g.call('b');
  g.clock.advance(1_000);
  g.result('b', ours(true, 'B done'));
  g.clock.advance(1_000);
  g.handover();
  g.clock.advance(1_000);
  g.result('a', ours(true, 'A done'));
  const text = g.fresh();
  assert.ok(text.includes('A done') && !text.includes('B done'), text);
});
