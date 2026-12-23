// For the proof on Android 12 only. Its emulator image has WebView 91 and no way to a newer one, while Autark's page is
// built for the WebView phones have today (chrome140) and stops on 91 at Array.at. These few functions let the page run
// there; the workflow puts this file before main.js in the proof's own copy of the page. Nothing of it ships.
(() => {
  // What this page saw, for the proof's own line: the app's hello with its port, and whatever broke.
  const seen = []; self.proofSeen = seen; const note = (...what) => { if (seen.length < 12) seen.push(what.map((one) => String(one).slice(0, 140)).join(' ')); };
  self.addEventListener('message', (event) => { if (typeof event.data === 'string') note('message', event.data.slice(0, 30), 'ports', event.ports.length, 'source', event.source === null ? 'null' : event.source === self ? 'self' : 'other'); }, true);
  self.addEventListener('error', (event) => note('error', event.message, event.filename, event.lineno, event.colno)); self.addEventListener('unhandledrejection', (event) => note('rejected', event.reason && (event.reason.stack || event.reason)));
  const add = (to, name, value) => { if (to && !(name in to)) Object.defineProperty(to, name, { value, writable: true, configurable: true }); };
  const at = function (index) { const i = Math.trunc(index) || 0; return this[i < 0 ? this.length + i : i]; };
  for (const type of [Array, Object.getPrototypeOf(Int8Array)]) {
    add(type.prototype, 'at', at);
    add(type.prototype, 'findLastIndex', function (test, self) { for (let i = this.length - 1; i >= 0; i -= 1) if (test.call(self, this[i], i, this)) return i; return -1; });
    add(type.prototype, 'findLast', function (test, self) { return this[this.findLastIndex(test, self)]; });
  }
  add(String.prototype, 'at', function (index) { const i = Math.trunc(index) || 0; const one = this.charAt(i < 0 ? this.length + i : i); return one === '' ? undefined : one; });
  add(Array.prototype, 'toSorted', function (by) { return [...this].sort(by); });
  add(Array.prototype, 'toReversed', function () { return [...this].reverse(); });
  add(Array.prototype, 'with', function (index, value) { const copy = [...this]; copy[index < 0 ? copy.length + index : index] = value; return copy; });
  add(Object, 'hasOwn', (of, key) => Object.prototype.hasOwnProperty.call(of, key));
  add(self, 'structuredClone', (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value))));
  add(crypto, 'randomUUID', () => { const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128; const hex = [...b].map((one) => one.toString(16).padStart(2, '0')).join(''); return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-'); });
  add(AbortSignal, 'timeout', (ms) => { const end = new AbortController(); setTimeout(() => end.abort(new DOMException('timed out', 'TimeoutError')), ms); return end.signal; });
  add(AbortSignal, 'any', (signals) => { const end = new AbortController(); for (const one of signals) { if (one.aborted) end.abort(one.reason); else one.addEventListener('abort', () => end.abort(one.reason), { once: true }); } return end.signal; });
})();
