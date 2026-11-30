// Small helpers for the link core's tests (identity-sync P3).
// Owns: these helpers. Never: assertions.

/** Bytes of a hex string (an own ArrayBuffer, as WebCrypto takes it). */
export const fromHex = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(Buffer.from(text, 'hex'));

/** Waits (a few event-loop turns – WebCrypto answers on the thread pool) until `done()`, at most ~2 s. */
export async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
}
