// The phone's database is opened once and kept open (24.12.2026, a fast start): what happens when that connection goes – another
// page needs the database, the system drops it, a read or write breaks, the app leaves the screen – and that nothing asked for is lost.
// Owns: these assertions (ui/pwa/idb.ts). Never: a real IndexedDB (a stand-in with one store; test/ui/phone-fast-start.test.mjs has the real one).

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

interface Req { result?: unknown; error?: unknown; onsuccess?: () => void; onerror?: () => void; onupgradeneeded?: () => void }
interface Tx { oncomplete?: () => void; onabort?: () => void; onerror?: (event: { target: Req }) => void; error?: unknown; objectStore(): unknown }

/** One database behind any number of connections; `breaks` fails that many of the next requests after their transaction began. */
class Disk {
  readonly data = new Map<string, unknown>();
  readonly connections: Connection[] = [];
  breaks = 0;
  refuses = 0;
  open(): Req {
    const req: Req = {};
    queueMicrotask(() => {
      if (this.refuses > 0) { this.refuses -= 1; req.error = new Error('cannot open'); req.onerror?.(); return; }
      const connection = new Connection(this);
      this.connections.push(connection);
      req.result = connection;
      req.onsuccess?.();
    });
    return req;
  }
}

class Connection {
  closed = false;
  onversionchange?: () => void;
  onclose?: () => void;
  private readonly disk: Disk;
  constructor(disk: Disk) { this.disk = disk; }
  close(): void { this.closed = true; }
  transaction(): Tx {
    if (this.closed) throw new DOMException('The database connection is closing.', 'InvalidStateError');
    const { disk } = this;
    const tx: Tx = { objectStore: () => ({ get: (key: string) => ask(() => disk.data.get(key)), put: (value: unknown, key: string) => ask(() => { disk.data.set(key, value); }), delete: (key: string) => ask(() => { disk.data.delete(key); }) }) };
    let open = 0;
    const ask = (work: () => unknown): Req => {
      const req: Req = {};
      open += 1;
      const broken = disk.breaks > 0;
      if (broken) disk.breaks -= 1;
      queueMicrotask(() => {
        open -= 1;
        if (broken) { req.error = new Error('connection lost'); req.onerror?.(); tx.onerror?.({ target: req }); tx.error = req.error; tx.onabort?.(); return; } // the transaction names its reason last
        req.result = work();
        req.onsuccess?.();
        if (!open) queueMicrotask(() => { if (!open) tx.oncomplete?.(); });
      });
      return req;
    };
    return tx;
  }
}

const page = new EventTarget();
(globalThis as { document?: unknown }).document = page;
const { idbGet, idbPick, idbPut, idbSet } = await import('../../../src/ui/pwa/idb.ts');

let disk: Disk;
beforeEach(() => {
  disk = new Disk();
  (globalThis as { indexedDB?: unknown }).indexedDB = disk;
});

test('every call uses the one connection', async () => {
  await Promise.all([idbSet('a', 1), idbSet('b', 2)]);
  await idbPut([['c', 3], ['a', undefined]]);
  assert.deepEqual(await idbPick(['c', 'a', 'b']), [3, undefined, 2], 'in the order asked');
  assert.equal(await idbGet('b'), 2);
  assert.equal(disk.connections.length, 1);
});

test('another page needs the database: the connection closes at once, and the next call opens a new one', async () => {
  await idbSet('a', 1);
  disk.connections[0].onversionchange?.();
  assert.equal(disk.connections[0].closed, true, 'it holds nobody up');
  assert.equal(await idbGet('a'), 1);
  assert.equal(disk.connections.length, 2);
});

test('the system dropped the connection: a read and a write still go through', async () => {
  await idbSet('a', 1);
  disk.connections[0].onclose?.();
  await idbSet('a', 2);
  disk.connections[1].closed = true; // without a word
  assert.equal(await idbGet('a'), 2);
  disk.connections[2].closed = true;
  await idbSet('a', 3);
  assert.equal(disk.data.get('a'), 3);
  assert.equal(disk.connections.length, 4);
});

test('a read that breaks is asked once more; a write that broke off is told to its caller, never repeated behind its back', async () => {
  await idbSet('a', 1);
  disk.breaks = 1;
  assert.equal(await idbGet('a'), 1);
  disk.breaks = 2;
  await assert.rejects(idbGet('a'), /connection lost/);
  disk.breaks = 1;
  await assert.rejects(idbSet('a', 2), /connection lost/);
  assert.equal(disk.data.get('a'), 1);
  await idbSet('a', 3);
  assert.equal(disk.data.get('a'), 3);
});

test('a database that could not be opened is tried again by the next call', async () => {
  disk.refuses = 1;
  await assert.rejects(idbGet('a'), /cannot open/);
  await idbSet('a', 1);
  assert.equal(await idbGet('a'), 1);
});

test('no connection outlives a change between on screen and away: a phone may cut it while the app is suspended', async () => {
  await idbSet('a', 1);
  page.dispatchEvent(new Event('visibilitychange'));
  await Promise.resolve();
  assert.equal(disk.connections[0].closed, true);
  assert.equal(await idbGet('a'), 1);
  assert.equal(disk.connections.length, 2);
});
