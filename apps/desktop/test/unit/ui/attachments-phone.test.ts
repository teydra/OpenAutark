// B-084 G1: a file chip on the phone opens in the chat's area – since 24.12.2026 every kind of file (workspace/file-view).
// Where a chip saves instead (no chat around it; the Android app: its Downloads over the port; a browser: a download), the first
// tap on a chip whose bytes are not loaded yet waits for them (lib/files.ts fileUrlReady) instead of doing nothing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileUrl, fileUrlReady } from '../../../src/ui/lib/files.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
function fakeFiles(t: { after(fn: () => void): void }, fail = new Set<string>()) {
  const real = rpc.call;
  const create = URL.createObjectURL;
  const reads: string[] = [];
  let next = 0;
  URL.createObjectURL = (() => `blob:fake/${++next}`) as typeof URL.createObjectURL;
  (rpc as unknown as { call: unknown }).call = async (method: string, params: { id: string }) => {
    assert.equal(method, 'files.read');
    reads.push(params.id);
    if (fail.has(params.id)) { fail.delete(params.id); throw new Error('offline'); }
    return { dataBase64: Buffer.from('bytes').toString('base64'), mime: 'application/zip' };
  };
  t.after(() => { (rpc as unknown as { call: unknown }).call = real; URL.createObjectURL = create; });
  return reads;
}

test('a first tap waits for the bytes: fileUrlReady resolves before any preview loaded, one read shared with fileUrl', async (t) => {
  const reads = fakeFiles(t);
  const id = 'f'.repeat(64);
  const url = await fileUrlReady(id);
  assert.match(url, /^blob:fake\//);
  const preview = fileUrl(id);
  await fileUrlReady(id);
  await Promise.resolve();
  assert.equal(preview.value, url, 'the preview signal gets the same object URL');
  assert.deepEqual(reads, [id], 'one files.read for both');
});

test('a failed load is forgotten: the next tap reads again', async (t) => {
  const id = 'e'.repeat(64);
  const reads = fakeFiles(t, new Set([id]));
  await assert.rejects(fileUrlReady(id), /offline/);
  assert.match(await fileUrlReady(id), /^blob:fake\//);
  assert.deepEqual(reads, [id, id]);
});
