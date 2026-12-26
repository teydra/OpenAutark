// An in-memory IndexedDB for tests in which two windows share one store (pwa/idb.ts, one object store).
// What such tests rest on is kept as browsers do it: a transaction's requests are answered one after another, readwrite
// transactions run one at a time in the order they were opened, nobody sees a write before its transaction committed, an aborted
// one leaves nothing behind, and what is read is a copy of what was written.
// Owns: globalThis.indexedDB and IDBKeyRange of the test process. Install it before the first import of a module that asks for them.

interface Request { result?: unknown; onsuccess?: () => void; onerror?: () => void; onupgradeneeded?: () => void }
interface Range { lower: string; upper: string }

export interface FakeIdb {
  /** What is committed. A test may read and change it directly. */
  data: Map<string, unknown>;
  /** The device has no room left: a transaction that stores something aborts as a whole ('unnamed': and names no reason, as some browsers do). */
  full: boolean | 'unnamed';
  /** Until nobody has asked the storage for anything for a few turns: every write a test set off, and what follows from it, is done. */
  idle(): Promise<void>;
}

const later = (run: () => void) => { setTimeout(run, 0); };

export function installFakeIdb(): FakeIdb {
  let busy = 0;
  const db: FakeIdb = {
    data: new Map(), full: false,
    async idle() {
      for (let still = 0; still < 5; still = busy ? 0 : still + 1) await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    },
  };
  const waiting: Array<() => void> = [];
  let writing = false;
  let created = false;

  function transaction(_store: string, mode = 'readonly') {
    busy++;
    const tx: { error: unknown; oncomplete?: () => void; onabort?: () => void; onerror?: () => void; objectStore?: () => unknown; abort?: () => void } = { error: null };
    /** This transaction's own changes; undefined: deleted. */
    const changes = new Map<string, unknown>();
    const steps: Array<() => void> = [];
    let stores = false;
    let aborted = false;
    const read = (key: string) => structuredClone(changes.has(key) ? changes.get(key) : db.data.get(key));
    const has = (key: string) => (changes.has(key) ? changes.get(key) !== undefined : db.data.has(key));
    const keysIn = ({ lower, upper }: Range) => [...new Set([...db.data.keys(), ...changes.keys()])].filter((key) => key >= lower && key <= upper && has(key)).sort();
    const ask = (req: Request, answer: () => unknown) => steps.push(() => { req.result = answer(); req.onsuccess?.(); });
    const request = (answer: () => unknown) => { const req: Request = {}; ask(req, answer); return req; };
    const store = {
      get: (key: string) => request(() => read(key)),
      getAll: (range: Range) => request(() => keysIn(range).map(read)),
      getAllKeys: (range: Range) => request(() => keysIn(range)),
      put(value: unknown, key: string) {
        const copy = structuredClone(value);
        return request(() => { stores = true; changes.set(key, copy); return key; });
      },
      delete: (key: string) => request(() => { changes.set(key, undefined); return undefined; }),
      openCursor(range: Range) {
        const req: Request = {};
        let at = '';
        const next = () => ask(req, () => {
          const key = keysIn(range).find((name) => name > at);
          if (key === undefined) return null;
          at = key;
          return { key, value: read(key), delete: () => store.delete(key), continue: next };
        });
        next();
        return req;
      },
    };
    const end = () => {
      const refused = !aborted && db.full && stores;
      if (refused) tx.error = db.full === 'unnamed' ? null : new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      else if (!aborted) for (const [key, value] of changes) { if (value === undefined) db.data.delete(key); else db.data.set(key, value); }
      if (mode === 'readwrite') {
        writing = false;
        waiting.shift()?.();
      }
      busy--;
      (refused || aborted ? tx.onabort : tx.oncomplete)?.();
    };
    const run = () => later(() => {
      const step = steps.shift();
      if (!step) return end();
      step();
      run();
    });
    const begin = () => { if (mode === 'readwrite') writing = true; run(); };
    tx.objectStore = () => store;
    tx.abort = () => { aborted = true; steps.length = 0; };
    if (mode === 'readwrite' && (writing || waiting.length)) waiting.push(begin); else begin();
    return tx;
  }

  const connection = { createObjectStore() { created = true; }, close() {}, transaction };
  Object.assign(globalThis, {
    IDBKeyRange: { bound: (lower: string, upper: string): Range => ({ lower, upper }) },
    indexedDB: {
      open() {
        const req: Request = {};
        busy++;
        later(() => {
          busy--;
          req.result = connection;
          if (!created) req.onupgradeneeded?.();
          req.onsuccess?.();
        });
        return req;
      },
    },
  });
  return db;
}
