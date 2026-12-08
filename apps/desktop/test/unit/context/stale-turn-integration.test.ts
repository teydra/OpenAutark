import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { runAttempt } from '../../../src/runtime/agents/turn-attempt.ts';
import { buildTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { foldPending } from '../../../src/runtime/agents/rebuild.ts';
import { GENERAL_MODE } from '../../../src/runtime/modes/service.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { Blobs } from '../../../src/runtime/files/store.ts';
import { ContextLedgerService } from '../../../src/runtime/context/ledger/service.ts';
import type { TurnPlan } from '../../../src/runtime/agents/turn-types.ts';
import { setup } from '../agents/fixture.ts';
import { tempDir } from '../store/helpers.ts';
import { keepFor, redact } from './ledger-fixture.ts';

test('turn preparation marks a changed native Read in the real ledger and schedules rebuild', async () => {
  const h = setup();
  const dir = tempDir('wf-stale-turn-');
  const files = new Blobs({ db: h.db, blobs: dir.dir, clock: h.clock, log: h.services.log });
  let ledger: ContextLedgerService | undefined;
  const journal = new Journal({ db: h.db, bus: h.bus, clock: h.clock, keepOutput: keepFor(files, () => ledger) });
  Object.assign(h.services, { runs: journal, files, secrets: { redact } });
  ledger = new ContextLedgerService({ services: () => h.services });
  h.services.ledger = ledger;
  const stop = ledger.start();
  try {
    const path = join(dir.dir, 'source.txt');
    writeFileSync(path, 'old');
    journal.start({ id: 'run_1', agentId: h.tom.id, conversationId: h.chat.id, trigger: 'message' });
    const plan = { agent: h.tom, mode: GENERAL_MODE, conversationId: h.chat.id, thread: 'main', memberCursor: 0, focus: '' } as unknown as TurnPlan;
    h.state.script = async (input) => {
      input.onEvent({ type: 'tool_start', callId: 'read1', name: 'Read', args: { file_path: path }, own: true });
      input.onEvent({ type: 'tool_end', callId: 'read1', ok: true, summary: 'read', output: 'old' });
      return { text: 'done', stop: 'done' };
    };
    await runAttempt(h.services, plan, h.routed(), h.request(), undefined);
    await journal.settled();
    const row = ledger.items(h.tom.id, 'main').find(item => item.kind === 'tool');
    assert.ok(row);
    assert.equal(row.state, 'keep');
    assert.equal(foldPending(h.services, h.tom.id, 'main'), false);
    writeFileSync(path, 'new');
    const later = new Date(row.createdAt + 10000);
    utimesSync(path, later, later);
    await buildTurn(h.services, plan, h.request(), h.route, []);
    const stale = ledger.items(h.tom.id, 'main').find(item => item.itemId === row.itemId)!;
    assert.equal(stale.state, 'condensed');
    assert.equal(foldPending(h.services, h.tom.id, 'main'), true);
  } finally { stop(); dir.cleanup(); }
});
