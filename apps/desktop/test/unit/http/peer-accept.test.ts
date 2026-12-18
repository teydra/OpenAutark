// B-087 acceptPeer (http/peer.ts): 'peer connected' is an info line only for a link the mesh kept; a dial the mesh closed
// at once (the other link of a race stays: mesh.accept resolves undefined) is a debug line – agents watch these lines
// (live 09.11. 11:29: 20 'peer connected' lines for links that never existed). Fake socket and mesh.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { acceptPeer, acceptPhone } from '../../../src/runtime/http/peer.ts';
import type { Logger } from '../../../src/runtime/contracts.ts';

test('B-087: only a kept link logs "peer connected"', async () => {
  const lines: Array<{ level: string; message: string; data?: Record<string, unknown> }> = [];
  const line = (level: string) => (message: string, data?: Record<string, unknown>) => { lines.push({ level, message, data }); };
  const log: Logger = { debug: line('debug'), info: line('info'), warn: line('warn'), error: line('error') };
  for (const kept of [undefined, 'dev_peer00000001']) {
    const ws = Object.assign(new EventEmitter(), { readyState: 1, OPEN: 1, CONNECTING: 0, close: () => undefined });
    acceptPeer(ws as never, { mesh: { accept: async () => kept }, log: () => log }, '100.64.0.7');
  }
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(lines.filter((entry) => entry.level === 'info'), [{ level: 'info', message: 'peer connected', data: { deviceId: 'dev_peer00000001', remote: '100.64.0.7' } }]);
  assert.deepEqual(lines.filter((entry) => entry.level === 'debug').map((entry) => entry.message), ['peer link not kept (the other link stays)']);
});

// Einfach-Runde 2, point 6 (live: 1,062 of 1,181 "phone handshake failed" were "socket closed" – the phone opened two
// addresses in the same millisecond and closed the second before its first byte): a lost race is a debug line; a socket
// that sent a frame (a bad hello) or is still open (a timeout) stays a failure.
test('point 6: a socket closed before its first frame lost a race; a timeout or a bad hello still logs', async () => {
  const lines: Array<{ level: string; message: string }> = [];
  const line = (level: string) => (message: string) => { lines.push({ level, message }); };
  const log: Logger = { debug: line('debug'), info: line('info'), warn: line('warn'), error: line('error') };
  const fake = (readyState: number) => Object.assign(new EventEmitter(), { readyState, OPEN: 1, CONNECTING: 0, close: () => undefined });
  const closedQuiet = fake(3);
  const done = [acceptPhone(closedQuiet as never, { phones: { acceptDirect: async () => { throw new Error('Handshake: socket closed'); } }, log: () => log }, '10.0.0.91'),
    acceptPeer(fake(3) as never, { mesh: { accept: async () => { throw new Error('Handshake: socket closed'); } }, log: () => log }, '100.64.0.7'),
    acceptPhone(fake(1) as never, { phones: { acceptDirect: async () => { throw new Error('Handshake timed out'); } }, log: () => log }, '10.0.0.91')];
  const spoke = fake(3);
  done.push(acceptPeer(spoke as never, { mesh: { accept: async () => { await new Promise((resolve) => setImmediate(resolve)); throw new Error('Handshake: bad hello'); } }, log: () => log }, '100.64.0.7'));
  spoke.emit('message', Buffer.from('{}'));
  assert.deepEqual(await Promise.all(done), [false, false, false, false]);
  assert.deepEqual(lines.filter((entry) => entry.level === 'debug').map((entry) => entry.message).sort(), ['peer socket closed before its handshake (another way won)', 'phone socket closed before its handshake (another way won)']);
  assert.deepEqual(lines.filter((entry) => entry.level !== 'debug').map((entry) => `${entry.level} ${entry.message}`).sort(), ['info phone handshake failed', 'warn peer handshake failed']);
});
