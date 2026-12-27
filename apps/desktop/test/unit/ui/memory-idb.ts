// A small IndexedDB in memory for the unit tests of what a phone keeps (node has none): one database, one 'kv' store, the
// requests pwa/idb.ts makes, and a transaction that keeps nothing when it aborts – so a test can fill the disk in the middle
// of a write (`fault`) or let the storage never answer (`silent`) or late (`late`). Blobs are held as they are, as a real one's handles.
// Owns: that stand-in. Never: a test of its own.

interface Range { lower: string; upper: string }
type Request = { result?: unknown; error?: unknown; onsuccess?: (() => void) | null; onerror?: (() => void) | null };
type Change = (rows: Map<string, unknown>) => void;

export interface MemoryIdb {
  /** What is stored now (committed writes only). */
  rows: Map<string, unknown>;
  /** The keys each committed write put, in order. */
  wrote: string[];
  /** The keys whose value was read one by one or in a range. */
  read: string[];
  /** Named by a test: the next writes that put such a key abort with this error (a full disk: 'QuotaExceededError'). `request`:
   *  the put itself fails first, as in a browser – its error is heard while the transaction names none yet. */
  fault?: { name: string; when(key: string): boolean; request?: boolean };
  /** True: no request is ever answered. */
  silent?: boolean;
  /** Named by a test: a read of this key, or of the range that starts with it, is answered only after that (or fails with its
   *  error); so is a delete, as 'delete:<key>', and a put, as 'put:<key>'. */
  late?(key: string): Promise<void> | undefined;
}

const inRange = (range: Range | string) => (key: string) => (typeof range === 'string' ? key === range : key >= range.lower && key <= range.upper);

/** Puts the stand-in where the page looks for its storage and returns the handle a test reads. */
export function memoryIdb(): MemoryIdb {
  const idb: MemoryIdb = { rows: new Map(), wrote: [], read: [] };

  function transaction() {
    const mine = new Map(idb.rows);
    const put: string[] = [];
    /** What this transaction does to the rows: done to a copy at once, and to the stored ones when it commits (two may run). */
    const changes: Change[] = [];
    const change = (one: Change) => { one(mine); changes.push(one); };
    let waiting = 0;
    let ended = false;
    const tx = { error: null as unknown, oncomplete: null as (() => void) | null, onerror: null as ((event: { target: Request }) => void) | null, onabort: null as (() => void) | null, abort: () => end(new Error('aborted')), objectStore: () => store };
    const end = (error?: unknown) => {
      if (ended) return;
      ended = true;
      if (error) { tx.error = error; tx.onabort?.(); return; }
      for (const one of changes) one(idb.rows);
      idb.wrote.push(...put);
      tx.oncomplete?.();
    };
    const settle = () => { if (!waiting && !idb.silent) setImmediate(() => { if (!waiting) end(); }); };
    const request = (work: () => unknown, key: string): Request => {
      const req: Request = {};
      waiting++;
      const answer = () => setImmediate(() => {
        if (idb.silent || ended) return;
        try { req.result = work(); } catch (error) {
          if (idb.fault?.request) { req.error = error; tx.onerror?.({ target: req }); }
          end(error);
          return;
        }
        waiting--;
        req.onsuccess?.();
        settle();
      });
      const held = idb.late?.(key);
      // A request that fails is heard by its transaction too, which then keeps nothing, as in a browser.
      if (held) void held.then(answer, (error: unknown) => { req.error = error; req.onerror?.(); tx.onerror?.({ target: req }); end(error); }); else answer();
      return req;
    };
    const keys = (range: Range | string) => [...mine.keys()].filter(inRange(range)).sort();
    const store = {
      get transaction() { return tx; },
      get: (key: string) => request(() => { idb.read.push(key); return mine.get(key); }, key),
      put: (value: unknown, key: string) => request(() => {
        if (idb.fault?.when(key)) throw Object.assign(new Error('the disk is full'), { name: idb.fault.name });
        change((rows) => { rows.set(key, value); });
        put.push(key);
      }, `put:${key}`),
      delete: (range: Range | string) => request(() => { for (const key of keys(range)) change((rows) => { rows.delete(key); }); }, `delete:${typeof range === 'string' ? range : range.lower}`),
      getAllKeys: (range: Range) => request(() => keys(range), range.lower),
      getAll: (range: Range) => request(() => keys(range).map((key) => { idb.read.push(key); return mine.get(key); }), range.lower),
      openCursor: (range: Range) => {
        const list = keys(range);
        const req: Request = {};
        const step = (index: number) => {
          waiting++;
          setImmediate(() => {
            waiting--;
            if (idb.silent || ended) return;
            const key = list[index];
            req.result = key === undefined ? null : { key, value: mine.get(key), delete: () => change((rows) => { rows.delete(key); }), continue: () => step(index + 1) };
            req.onsuccess?.();
            settle();
          });
        };
        step(0);
        return req;
      },
    };
    settle();
    return tx;
  }

  Object.assign(globalThis, {
    IDBKeyRange: { bound: (lower: string, upper: string): Range => ({ lower, upper }) },
    indexedDB: {
      open: () => {
        const req: Request = {};
        setImmediate(() => { if (idb.silent) return; req.result = { transaction, close: () => undefined }; req.onsuccess?.(); });
        return req;
      },
    },
  });
  return idb;
}
