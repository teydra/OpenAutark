// A plan whose check says "ok" although it refuses every prompt (28.12.2026, Google Antigravity without a licence): the
// check opens a session and that works; the one tiny turn after it finds the refusal, so the plan is switched off with its
// reason and no agent is sent there (accounts/proof.ts). The real account service, monitor and ACP engine on a scripted agent.
// Owns: these assertions only. Never: a real CLI, account or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { PROOF_MS, RETRY_MS, startProofs } from '../../../src/runtime/accounts/proof.ts';
import { tryShared } from '../../../src/runtime/accounts/try-turn.ts';
import { selectCandidates } from '../../../src/runtime/accounts/candidates.ts';
import type { ProviderId } from '../../../src/shared/model/providers.ts';
import { setup as acpSetup } from '../engines/acp-fixture.ts';
import { harness, row } from './harness.ts';

const REFUSED = '\n\u26A0 You do not have a valid license of this product. Please contact your administrator to request a license. (#3501)\n';
const ID = 'acc_google';

function plan(says: string, provider: ProviderId = 'antigravity') {
  const agent = { says };
  const acp = acpSetup({ onPrompt: (t) => { if (agent.says) t.update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: agent.says } }); t.end(); } });
  const h = harness({ realEngine: (id) => (id === 'acp' ? acp.engine : undefined) });
  h.repo.save(row(ID, { provider, auth: 'cli', label: 'Antigravity', state: 'unknown' }));
  const notes: string[] = [];
  const deps = {
    engines: { get: () => acp.engine }, accounts: h.service, clock: h.clock, bus: h.bus, db: h.db, paths: { temp: os.tmpdir() }, mkdir: async () => {},
    catalog: { list: () => [{ id: `${provider}:small`, provider, model: 'small', name: 'small', engine: 'acp', efforts: ['low'], caps: {}, tier: 'small', relCost: 0.1, strengths: {}, available: true, accounts: [ID] }] },
    notifications: { notify: (note: { title: string }) => { notes.push(note.title); } },
    log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
  };
  const check = async () => { await h.service.monitor.checkNow(ID); for (let i = 0; i < 20; i++) await h.settle(); };
  return {
    h, agent, notes, check, start: () => startProofs(deps as never), card: () => tryShared(deps as never, ID), prompts: () => acp.requests('session/prompt').length,
    account: () => h.service.get(ID)!, routed: () => selectCandidates(h.service.list(), 'acp', h.clock.now()).map((account) => account.id),
    end: () => acp.engine.dispose(),
  };
}

test('a plan that refuses every prompt: the check alone says ok, its first turn switches it off and nothing is routed there', async () => {
  const p = plan(REFUSED);
  await p.check();
  assert.deepEqual([p.account().state, p.routed(), p.prompts()], ['ok', [ID], 0], 'the cause: a session opens without a licence');

  const stop = p.start();
  await p.check();
  assert.deepEqual([p.account().enabled, p.account().state, p.account().hold?.why], [false, 'disabled', 'licence']);
  assert.match(p.account().hold!.message!, /^You do not have a valid license of this product/);
  assert.deepEqual([p.routed(), p.notes, p.prompts()], [[], ['No valid licence: Antigravity is switched off'], 1]);

  await p.check();
  assert.equal(p.prompts(), 1, 'switched off: not asked again');

  p.agent.says = 'OK'; // the person got a licence and switches it on
  p.h.service.update(ID, { enabled: true });
  await p.check();
  assert.deepEqual([p.account().state, p.account().hold, p.routed(), p.prompts()], ['ok', undefined, [ID], 2], 'proven again: the refusal is gone');
  stop();
  await p.end();
});

test('the AI card and the proof ask at the same moment after a sign-in: one turn, one answer for both (01.01.2027)', async () => {
  const p = plan(REFUSED);
  const stop = p.start();
  const card = p.card(); // the card's question is under way when the check says ok
  await p.check();
  const answer = await card;
  assert.deepEqual([answer.ok, !answer.ok && answer.reason, !answer.ok && answer.why, p.prompts()], [false, 'plan', 'licence', 1]);
  assert.equal(p.account().hold?.why, 'licence');
  const later = await p.card(); // asked just after: the reason, not "switched off", and no second turn
  assert.deepEqual([!later.ok && later.reason, !later.ok && later.why, p.prompts()], ['plan', 'licence', 1]);
  stop();
  await p.end();
});

test('a plan that answers is asked once a week, and anew after a sign-out', async () => {
  const p = plan('OK');
  const stop = p.start();
  await p.check();
  await p.check();
  assert.deepEqual([p.account().state, p.prompts()], ['ok', 1]);
  p.h.clock.advance(PROOF_MS);
  await p.check();
  assert.equal(p.prompts(), 2);
  p.h.service.markUnavailable(ID, 'needs_login');
  await p.check();
  assert.equal(p.prompts(), 3, 'whoever signed in may have no licence');
  stop();
  await p.end();
});

test('a turn without an answer proves nothing: the plan stays, asked again an hour later', async () => {
  const p = plan('');
  const stop = p.start();
  await p.check();
  await p.check();
  assert.deepEqual([p.account().enabled, p.account().state, p.prompts(), p.notes], [true, 'ok', 1, []]);
  p.h.clock.advance(RETRY_MS);
  await p.check();
  assert.equal(p.prompts(), 2);
  stop();
  await p.end();
});

test('another ACP plan gets no turn: a prompt can cost a counted request there', async () => {
  const p = plan('OK', 'copilot');
  const stop = p.start();
  await p.check();
  assert.deepEqual([p.account().state, p.prompts()], ['ok', 0]);
  stop();
  await p.end();
});
