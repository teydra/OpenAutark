// How a removal reaches the calls: company/compose.ts asks here, and the call wiring binds what ends them (wiring.ts createCalls).
// A file of its own without imports, because the wiring loads nearly the whole runtime: imported by company/, it closes a loop
// through the devices and the agents' tools, and whichever of them loads first finds the others half loaded.
// Owns: that binding. Never: ends a call itself.

const ends = new WeakMap<object, (why: string) => void>();

export function bindCallsEnd(services: object, end: (why: string) => void): void {
  ends.set(services, end);
}

/** This device was removed from its company: every call here ends, with `why` for its voice; a runtime without calls has none. */
export function endCallsHere(services: object, why: string): void {
  ends.get(services)?.(why);
}
