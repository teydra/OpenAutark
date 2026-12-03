// Test-only model; not connected to Electron or the production bridge.
// IDs are unique for the entire session. A fixed session deadline and ID budget
// bound both pending work and tombstones; exhausting either closes the session.
export class PendingSession {
  #entries = new Map();
  #closed = false;
  #timer;
  #deadline;
  #maxIds;
  constructor({ maxIds = 128, ttlMs = 30_000 } = {}) {
    if (!Number.isSafeInteger(maxIds) || maxIds < 1 || !Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > 30_000) throw new RangeError('invalid session bounds');
    this.#maxIds = maxIds;
    this.#deadline = performance.now() + ttlMs;
    this.#timer = setTimeout(() => this.close(), ttlMs);
    this.#timer.unref?.();
  }
  #expired() { if (!this.#closed && performance.now() >= this.#deadline) this.close(); return this.#closed; }
  #valid(id) { return Number.isSafeInteger(id) && id > 0; }
  #reserve(id, value) {
    if (this.#entries.size >= this.#maxIds) { this.close(); return false; }
    this.#entries.set(id, value); return true;
  }
  request(id) {
    if (this.#expired() || !this.#valid(id) || this.#entries.has(id)) return null;
    const controller = new AbortController();
    if (!this.#reserve(id, controller)) return null;
    return controller.signal;
  }
  cancel(id) {
    if (this.#expired() || !this.#valid(id)) return false;
    const entry = this.#entries.get(id);
    if (entry === null) return false;
    if (entry === undefined) return this.#reserve(id, null); // cancel before request
    this.#entries.set(id, null); // revoke before notifying reentrant listeners
    entry.abort(); return true;
  }
  reply(id) {
    if (this.#expired() || !this.#valid(id)) return false;
    const entry = this.#entries.get(id);
    if (!(entry instanceof AbortController)) return false;
    this.#entries.set(id, null); return true; // one terminal reply
  }
  close() {
    if (this.#closed) return;
    this.#closed = true; clearTimeout(this.#timer);
    const entries = this.#entries; this.#entries = new Map();
    for (const entry of entries.values()) entry?.abort();
  }
}

