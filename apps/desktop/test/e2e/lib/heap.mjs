// Reads a running test runtime's memory through Node's inspector: what is left after a forced garbage collection (so a number that
// rises is really kept, not just not collected yet), and a heap snapshot. The runtime needs `nodeArgs: INSPECT` (runtime-client.mjs).
// Owns: the inspector connection. Never: judges a number – the test does.

import { createWriteStream } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import WebSocket from 'ws';

/** Node's own inspector on loopback, on a free port that it names on stderr. */
export const INSPECT = ['--inspect=127.0.0.1:0'];

const MB = 1024 * 1024;

/** Opens the inspector of a runtime started with INSPECT. */
export async function openHeap(runtime) {
  const url = /Debugger listening on (ws:\/\/\S+)/.exec(runtime.stderr())?.[1];
  if (!url) throw new Error('This runtime was not started with nodeArgs: INSPECT.');
  const ws = new WebSocket(url, { perMessageDeflate: false, maxPayload: 1024 * MB });
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  let next = 1;
  let onChunk;
  const pending = new Map();
  ws.on('message', (raw) => {
    const frame = JSON.parse(String(raw));
    if (frame.method === 'HeapProfiler.addHeapSnapshotChunk') { onChunk?.(frame.params.chunk); return; }
    const entry = pending.get(frame.id);
    if (!entry) return;
    pending.delete(frame.id);
    if (frame.error) entry.reject(new Error(frame.error.message));
    else entry.resolve(frame.result);
  });
  ws.on('close', () => { for (const entry of pending.values()) entry.reject(new Error('The inspector closed.')); pending.clear(); });
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = next++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  /** Memory in MB after a full garbage collection. Two of them: finalizers of the first free more for the second. */
  const kept = async () => {
    await call('HeapProfiler.collectGarbage');
    await sleep(200);
    await call('HeapProfiler.collectGarbage');
    const { result } = await call('Runtime.evaluate', { expression: 'JSON.stringify(process.memoryUsage())', returnByValue: true });
    const { rss, heapUsed, heapTotal, external, arrayBuffers } = JSON.parse(result.value);
    return { rssMb: rss / MB, heapUsedMb: heapUsed / MB, heapTotalMb: heapTotal / MB, externalMb: external / MB, arrayBuffersMb: arrayBuffers / MB };
  };
  /** Writes a heap snapshot (Chrome's .heapsnapshot JSON) to `file`. */
  const snapshot = async (file) => {
    const out = createWriteStream(file);
    onChunk = (chunk) => out.write(chunk);
    await call('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
    onChunk = undefined;
    await new Promise((resolve, reject) => { out.once('error', reject); out.end(resolve); });
  };
  return { kept, snapshot, close: () => ws.close() };
}
