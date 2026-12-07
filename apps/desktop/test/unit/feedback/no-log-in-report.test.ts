// Owner privacy fix 03.12.2026 (Konrad #1859): an ordinary desktop feedback report carries no runtime-log excerpt – not at the first
// send, not at the outbox's retry of the same stored report, and not from an entry an older build kept in the page's storage.
// The test runs the window's real send path (outbox.ts FeedbackOutbox + runtimeContext, the runtime's FeedbackService.context,
// direct.ts sendReport) against a loopback HTTP "mailbox" with the team's test key, and opens what arrived.
// Owns: these assertions. Never: a real mailbox, a real key or any network but 127.0.0.1; all data here is invented.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { FeedbackService } from '../../../src/runtime/feedback/service.ts';
import { generateReceiverKeys, openReport } from '../../../src/runtime/feedback/seal.ts';
import { sendReport, type Receiver } from '../../../src/ui/feedback/direct.ts';
import { FeedbackOutbox, runtimeContext, type OutboxEntry, type Outcome } from '../../../src/ui/feedback/outbox.ts';
import type { KeyValue } from '../../../src/ui/lib/outbox.ts';
import { feedbackEnv, type Env } from './fakes.ts';

const envs: Env[] = [];
after(() => { for (const env of envs) env.cleanup(); });

const line = (level: string, msg: string, error?: string) => JSON.stringify({ t: '2026-12-03T20:00:00.000Z', level, msg, ...(error ? { data: { error } } : {}) }) + '\n';

function memoryKv(): KeyValue & { map: Map<string, unknown> } {
  const map = new Map<string, unknown>();
  return {
    map, get: async (key) => map.get(key), set: async (key, value) => { map.set(key, value); }, remove: async (key) => { map.delete(key); },
    values: async (prefix) => [...map.entries()].filter(([key]) => key.startsWith(prefix)).map(([, value]) => value),
  };
}

async function mailbox() {
  const keys = generateReceiverKeys();
  const state = { status: 200, bodies: [] as string[] };
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => { body += String(chunk); });
    request.on('end', () => { state.bodies.push(body); response.writeHead(state.status, { 'content-type': 'application/json' }); response.end('{}'); });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const receiver: Receiver = { publicKey: keys.publicKey, project: 'synthetic-test-project', apiKey: 'SYNTHETIC', endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
  /** What arrived, opened with the test key. */
  const opened = () => state.bodies.map((raw) => {
    const letter = JSON.parse(openReport(keys.privateKey, Buffer.from(JSON.parse(raw).fields.sealed.bytesValue, 'base64')).toString('utf8')) as Record<string, unknown>;
    return { raw, letter };
  });
  return { state, receiver, opened, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

function windowOutbox(env: Env, receiver: Receiver, kv: KeyValue) {
  const service = new FeedbackService({ services: () => env.s, receiver: null });
  // the desktop window's send, as ui/feedback/outbox.ts feedbackOutbox wires it: ask the runtime's part quickly, then send itself
  return new FeedbackOutbox({
    kv, now: () => 1_700_000_100_000,
    send: async (entry) => sendReport(entry, receiver, fetch, await runtimeContext(entry.text, async (text) => service.context(text))),
  });
}

const entry = (over: Partial<OutboxEntry> = {}): OutboxEntry => ({
  clientId: 'fc-synth-0123456789ab', at: 1_700_000_000_000, text: 'Synthetic: the button does nothing. password: hunter2',
  where: { view: 'settings' }, client: 'Autark 0.3.29 · Windows 11 · 1440×900 · en', ...over,
});

test('first send and the outbox retry of the same report carry no runtime-log excerpt', async () => {
  const env = feedbackEnv(); envs.push(env);
  env.setDiagnostics(true); // even the old switch changes nothing
  const logFile = path.join(env.s.paths.logs, 'runtime.log');
  writeFileSync(logFile, line('warn', 'SYNTH-LOG-WARN-ALPHA calendar slow', 'ENOENT C:\\Users\\Erika\\Documents\\x') + line('error', 'SYNTH-LOG-ERROR-BETA chat failed', 'connect ECONNREFUSED 203.0.113.7:443'));
  const box = await mailbox();
  try {
    const kv = memoryKv();
    const outbox = windowOutbox(env, box.receiver, kv);
    const report = entry();
    await outbox.put(report);
    box.state.status = 503; // the mailbox does not answer in time: the report waits
    assert.equal((await outbox.deliver(report)).kind, 'held');
    appendFileSync(logFile, line('error', 'SYNTH-LOG-LATER-GAMMA written while the report waited', 'late failure'));
    box.state.status = 200;
    const outcomes: Outcome[] = [];
    await outbox.flush((outcome) => outcomes.push(outcome)); // the retry of the stored report
    assert.deepEqual(outcomes.map((outcome) => outcome.kind), ['sent']);
    assert.equal(kv.map.size, 0);
    const sent = box.opened();
    assert.equal(sent.length, 2, 'the first send and the retry both reached the loopback mailbox');
    for (const { letter } of sent) {
      assert.equal('diagnostics' in letter, false, 'no diagnostics field in the sealed letter');
      assert.doesNotMatch(JSON.stringify(letter), /SYNTH-LOG|ECONNREFUSED|Erika|203\.0\.113\.7|calendar slow/, 'nothing of the log, in no field');
      assert.match(String(letter.text), /the button does nothing/, 'the person\'s words still go');
      assert.doesNotMatch(String(letter.text), /hunter2/, 'and are still redacted');
      assert.equal(letter.view, 'settings');
    }
  } finally { await box.close(); }
});

test('an entry an older build kept (stray diagnostics fields) and an older runtime\'s answer still send no log; a chosen crash report still goes', async () => {
  const env = feedbackEnv(); envs.push(env);
  writeFileSync(path.join(env.s.paths.logs, 'runtime.log'), line('error', 'SYNTH-LOG-OLD-QUEUE-DELTA'));
  const box = await mailbox();
  try {
    const kv = memoryKv();
    const old = { ...entry({ clientId: 'fc-synth-oldqueue00001', clientDiagnostics: 'SYNTH-CRASH-REPORT chosen by the person' }), diagnostics: 'SYNTH-LOG-STORED-EPSILON', withDiagnostics: true, context: { diagnostics: 'SYNTH-LOG-STORED-ZETA' } };
    kv.map.set(`feedback:${old.clientId}`, old);
    const service = new FeedbackService({ services: () => env.s, receiver: null });
    const outbox = new FeedbackOutbox({
      kv, now: () => 1_700_000_100_000,
      // a runtime that still answers with log lines (a build from before this fix)
      send: async (e) => sendReport(e, box.receiver, fetch, await runtimeContext(e.text, async (text) => ({ ...service.context(text), diagnostics: 'SYNTH-LOG-OLD-RUNTIME-ETA' }))),
    });
    const outcomes: Outcome[] = [];
    await outbox.flush((outcome) => outcomes.push(outcome));
    assert.deepEqual(outcomes.map((outcome) => outcome.kind), ['sent']);
    const [sent] = box.opened();
    assert.ok(sent);
    assert.equal('diagnostics' in sent.letter, false);
    assert.doesNotMatch(JSON.stringify(sent.letter), /SYNTH-LOG/);
    assert.match(String(sent.letter.clientDiagnostics), /SYNTH-CRASH-REPORT/, 'the crash report the person attached is theirs and still goes');
  } finally { await box.close(); }
});
