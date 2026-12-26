// One step of a pairing request sent straight to another device's address: JSON to `<address>/peer/pair`, its JSON back
// (connect.ts takes this way for http(s) addresses; an address behind the meeting server goes through the meeting).
// Owns: this one request, its time limit and its cancel. Never: what a pairing says, or whether an address may be asked.

const JSON_HEADERS = { 'content-type': 'application/json' };

/** POST JSON to `<address>/peer/pair` (a pairing request step). */
export async function postPair(address: string, body: unknown, options: { timeoutMs: number; signal?: AbortSignal }): Promise<unknown> {
  const timeout = AbortSignal.timeout(options.timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const response = await fetch(new URL('/peer/pair', address), { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body), redirect: 'error', signal });
  return response.json();
}
