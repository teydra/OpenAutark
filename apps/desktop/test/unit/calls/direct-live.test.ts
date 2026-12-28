import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { CallRecord } from '../../../src/shared/model/call.ts';
import { directOrder } from '../../../src/runtime/calls/live/direct-order.ts';
import { documentIn, privateMic } from '../../../src/runtime/calls/live/direct-live.ts';

test('Live: orders, not mentions, in either language', () => {
  for (const [kind, ...lines] of [
    ['file', 'Open the file Plan.pdf.', 'Öffne die Datei Plan.pdf!'],
    ['share', 'Share your screen.', 'Show me your screen', 'Zeig mir deinen Bildschirm.', 'Teile den Bildschirm'],
    ['look', 'What is on the screen?', 'Was siehst du auf dem Bildschirm?'],
    ['moon', 'Moonwalk, find the green button', 'Click there.', 'Klick auf Weiter', 'Go to example.org'],
    ['stop', 'Stop!', 'Stopp.', 'Halt.'],
  ]) for (const line of lines) assert.equal(directOrder(line)?.kind, kind, line);
  assert.deepEqual(directOrder('Show me your screen two'), { kind: 'share', phone: false, display: 1 });
  assert.equal(directOrder('Share my phone screen')?.kind, 'share');
  for (const line of ['Moonwalk', 'I said click there', 'Do not open Plan.pdf', 'Open ../Plan.pdf',
    'Open app.exe', 'Can you explain Moonwalk?', 'Show your screen later', '']) assert.equal(directOrder(line), undefined, line);
});

test('Live: guest, external audio, mixed microphone, old holder and anonymous leg cannot act', () => {
  const who = 'local/device:pc';
  const record = { pc: 'local', participant: 'device:pc', name: 'PC', personId: 'owner' } as CallRecord;
  assert.ok(privateMic(record, who, 'owner', 'person-mic'));
  assert.ok(!privateMic(record, who, 'owner', 'caller:guest'));
  assert.ok(!privateMic(record, who, 'owner', 'app:meeting'));
  assert.ok(!privateMic(record, who, 'owner', 'person'));
  assert.ok(!privateMic(record, 'old/device:pc', 'owner', 'person-mic'));
  for (const changed of [{ personId: undefined }, { personId: 'guest' }, { holderOut: true as const },
    { joined: [{ participant: 'device:guest', name: 'PC' }] }]) {
    assert.ok(!privateMic({ ...record, ...changed }, who, 'owner', 'person-mic'));
  }
});

test('Live: exact document in the workspace only', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'call-file-'));
  try {
    await writeFile(path.join(root, 'Plan.txt'), 'hello');
    assert.equal(path.basename((await documentIn(root, 'plan.txt'))!), 'Plan.txt');
    assert.equal(await documentIn(root, '../Plan.txt'), undefined);
    assert.equal(await documentIn(root, 'missing.txt'), undefined);
  } finally { await rm(root, { recursive: true }); }
});
