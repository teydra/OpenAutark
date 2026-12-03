// Owner 24.11.2026 ("kein PC hat Vorrang, jeder PC ist gleich"): the feedback dock closes in every state, the desktop window sends
// itself straight to the mailbox like a phone and waits for no runtime, and a report that waits in the window goes out by itself
// later (src/ui/feedback: FeedbackPanel.tsx, outbox.ts, delivery.ts, direct.ts). Einfach-Runde 29.11.2026: there is no "Send again"
// and no runtime route any more – the outbox is the only place a report waits.
// Owns: these assertions. Never: a real mailbox, runtime or window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { heldText } from '../../../src/ui/feedback/delivery.ts';
import { DirectFailed, letterOf, sealWeb } from '../../../src/ui/feedback/direct.ts';
import { generateReceiverKeys, openReport } from '../../../src/runtime/feedback/seal.ts';
import { CONTEXT_WAIT_MS, FeedbackOutbox, runtimeContext } from '../../../src/ui/feedback/outbox.ts';
import type { OutboxEntry, Outcome } from '../../../src/ui/feedback/outbox.ts';
import type { KeyValue } from '../../../src/ui/lib/outbox.ts';

const read = (file: string) => readFileSync(new URL(`../../../src/ui/feedback/${file}`, import.meta.url), 'utf8');
/** The file without its comment lines (the header says what is gone; the code must not use it). */
const code = (file: string) => read(file).split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*\*)/.test(line)).join('\n');

function entry(change: Partial<OutboxEntry> = {}): OutboxEntry {
  return {
    clientId: 'fc-lq3k9-0123456789abcdef01234567', at: 1_000_000, text: 'The sidebar flickers', where: { view: '#/chat/ch_1' },
    client: 'Autark 0.3.20 · Windows 11 · 1440×900 · en', ...change,
  };
}

function memoryKv(): KeyValue & { map: Map<string, unknown> } {
  const map = new Map<string, unknown>();
  return {
    map, get: async (key) => map.get(key), set: async (key, value) => { map.set(key, value); }, remove: async (key) => { map.delete(key); },
    values: async (prefix) => [...map.entries()].filter(([key]) => key.startsWith(prefix)).map(([, value]) => value),
  };
}

test('the dock\'s close arrow stands in every state – also after Send while the report waits – and closes without losing the report', () => {
  const panel = read('FeedbackPanel.tsx');
  const heldDock = panel.slice(panel.indexOf('if (held) {'), panel.indexOf('const taking ='));
  assert.ok(heldDock.length > 100, 'the held dock was found');
  const arrow = heldDock.indexOf('class="icon-button feedback-close"');
  assert.ok(arrow >= 0, 'the held dock has the same arrow as the draft');
  assert.match(heldDock.slice(arrow, arrow + 250), /onClick=\{props\.onClose\}/);
  assert.ok(arrow < heldDock.indexOf('feedback-done'), 'before the line, where the draft has it');
  assert.doesNotMatch(heldDock.slice(arrow, arrow + 250), /disabled/, 'never disabled by a send on its way');
  const draftDock = panel.slice(panel.indexOf('const taking ='));
  const draftArrow = draftDock.indexOf('class="icon-button feedback-close"');
  assert.ok(draftArrow >= 0);
  assert.doesNotMatch(draftDock.slice(draftArrow, draftArrow + 250), /disabled/, 'nor while sending');
  assert.match(panel, /Owner 24\.11\.2026 \("kein PC hat Vorrang/, 'the file header says so');
  assert.doesNotMatch(code('FeedbackPanel.tsx'), /Send again|sendReport\(|feedback\.send|feedback\.create/, 'no second way: a waiting report goes by itself');
  assert.equal(heldText('window'), 'Saved in this window – it goes by itself as soon as there is a connection.');
});

test('the desktop window sends itself like a phone: no bridge condition on the send, the online listener, the first flush', () => {
  const outbox = read('outbox.ts');
  assert.match(outbox, /send: async \(entry\) =>/);
  assert.doesNotMatch(code('outbox.ts'), /feedback\.create|feedback\.send|uploadRef/, 'nothing goes through a runtime but its optional context');
  assert.match(readFileSync(new URL('../../../src/ui/lib/outbox.ts', import.meta.url), 'utf8'), /window\.addEventListener\('online'/, 'the shared loop listens for `online`');
  assert.match(outbox, /feedbackOutbox\.watch\(\)/, 'every (re)connect and `online` flush, by the outbox\'s one loop');
  assert.doesNotMatch(outbox, /setInterval/, 'no flat interval of its own: the loop waits by shared/flow/again.ts');
  assert.doesNotMatch(code('delivery.ts'), /rpc\.call|feedback\.status|feedbackSending/, 'Send needs no answer of a runtime');
});

test('a report that waits while there is no internet goes out by itself, quietly, once a try works – no runtime call', async () => {
  const kv = memoryKv();
  let internet = false;
  const arrived: string[] = [];
  const outbox = new FeedbackOutbox({
    kv, now: () => 1_000_500,
    send: async (e) => {
      if (!internet) throw new DirectFailed('Feedback could not be sent right now; it goes by itself later.', false);
      arrived.push(e.clientId);
      return { id: e.clientId, receiptId: e.clientId };
    },
  });
  const report = entry();
  await outbox.put(report);
  assert.equal((await outbox.deliver(report)).kind, 'held');
  assert.equal(kv.map.size, 1, 'kept in the window');
  const outcomes: Outcome[] = [];
  const kinds = () => outcomes.map((outcome) => outcome.kind);
  await outbox.flush((outcome) => outcomes.push(outcome));
  assert.deepEqual(kinds(), [], 'still away: nothing said, nothing lost');
  internet = true;
  await outbox.flush((outcome) => outcomes.push(outcome)); // the interval / the online event
  assert.deepEqual(kinds(), ['sent']);
  assert.deepEqual(arrived, [report.clientId]);
  assert.equal(kv.map.size, 0);
});

test('the runtime\'s part goes along only when it is quick; late, failing or missing it never holds the report', async () => {
  const quick = await runtimeContext('words', async (text) => ({ text: `${text}!`, company: 'company-2' }));
  assert.deepEqual(quick, { text: 'words!', company: 'company-2' });
  assert.equal(await runtimeContext('words', async () => { throw new Error('link lost'); }), undefined);
  const started = Date.now();
  const late = await runtimeContext('words', () => new Promise((resolve) => setTimeout(() => resolve({ text: 'late' }), 400)), 30);
  assert.equal(late, undefined);
  assert.ok(Date.now() - started < 300, 'it did not wait for the slow runtime');
  assert.ok(CONTEXT_WAIT_MS <= 2000, 'a moment, not a wait');
});

test('the window\'s letter carries the runtime\'s part, redacted again; without it the page\'s own redaction stands alone', async () => {
  const keys = generateReceiverKeys();
  const open = async (context?: Parameters<typeof letterOf>[2]) => JSON.parse(openReport(keys.privateKey, await sealWeb(keys.publicKey, letterOf(entry({ text: 'My key is password: hunter2' }), '0.3.20', context))).toString('utf8'));
  // an older runtime may still answer with log lines (03.12.2026): the letter never takes them
  const stale = { text: 'Words as the runtime blacked them out', diagnostics: '2026-11-24 error engine failed: password = hunter2', company: 'company-2' };
  const withContext = await open(stale as Parameters<typeof letterOf>[2]);
  assert.equal(withContext.text, 'Words as the runtime blacked them out', 'the runtime\'s version of the words');
  assert.equal(withContext.diagnostics, undefined, 'no log excerpt, whatever the runtime answers');
  assert.doesNotMatch(JSON.stringify(withContext), /engine failed/);
  assert.equal(withContext.company, 'company-2');
  const without = await open();
  assert.doesNotMatch(without.text, /hunter2/, 'page redaction alone still blacks out a password');
  assert.equal(without.diagnostics, undefined);
  assert.equal(without.company, undefined);
});
