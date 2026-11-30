// The one frame set's vectors (test/link-vectors/frames-v1.json, identity-sync P8): the link core seals every frame kind
// to exactly the committed bytes, the other side opens them from the file, and shared/link/frames.ts reads each as the kind
// the file names. Android checks the same file (apps/android/test/relay/FrameVectorsTest.java).
// Owns: these assertions. Never: a network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FRAMES_FILE, frameVectors, framesText } from '../../link-vectors/frames.ts';
import { aesKey, open } from '../../../src/shared/link/crypto.ts';
import { readU64 } from '../../../src/shared/bytes.ts';
import { isBeat, isCall, isCancel, isLive, isReply } from '../../../src/shared/link/frames.ts';
import { fromHex } from './helpers.ts';

type Row = { kind: string; hex: string; plain: string };
const committed = JSON.parse(readFileSync(FRAMES_FILE, 'utf8')) as { clientToServerKey: string; serverToClientKey: string; fromPhone: Row[]; fromPc: Row[] };

test('the link core seals every frame kind to exactly the committed bytes (regenerate with node test/link-vectors/frames.ts)', async () => {
  assert.equal(framesText(await frameVectors()), readFileSync(FRAMES_FILE, 'utf8'));
});

test('each committed frame opens under its direction\'s key and reads as the kind it names', async () => {
  const kindOf = (value: unknown) => (isCall(value) ? 'call' : isReply(value) ? ('error' in (value as object) ? 'error' : 'answer') : isCancel(value) ? 'cancel' : isLive(value) ? 'live' : isBeat(value) ? 'beat' : 'control');
  for (const [rows, keyHex] of [[committed.fromPhone, committed.clientToServerKey], [committed.fromPc, committed.serverToClientKey]] as const) {
    const key = await aesKey(fromHex(keyHex));
    for (const [index, row] of rows.entries()) {
      const frame = fromHex(row.hex);
      assert.equal(Number(readU64(frame, 0)), index, 'counters from 0');
      const plain = await open(key, BigInt(index), frame.subarray(8));
      assert.ok(plain, `frame ${index} opens`);
      assert.equal(new TextDecoder().decode(plain!), row.plain);
      assert.equal(kindOf(JSON.parse(row.plain)), row.kind, row.plain);
    }
  }
});
