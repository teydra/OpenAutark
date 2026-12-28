// Small helpers for the link core's tests (identity-sync P3).
// Owns: these helpers. Never: assertions.

/** The same value again and again, each time with one bit of one byte of a key, proof or signature (16, 32 or 64 bytes) changed, and where. */
export function* oneBitOff<T>(value: T): Generator<{ where: string; value: T }> {
  if (typeof value === 'string') {
    if (![22, 43, 86].includes(value.length) || !/^[A-Za-z0-9_-]+$/.test(value)) return;
    for (let at = 0; at < Math.floor(value.length * 3 / 4); at++) {
      const bytes = Buffer.from(value, 'base64url');
      bytes[at]! ^= 1 << (at % 8);
      yield { where: ` byte ${at}`, value: bytes.toString('base64url') as T };
    }
  } else if (typeof value === 'object' && value !== null) {
    for (const [name, inner] of Object.entries(value)) {
      for (const one of oneBitOff(inner)) yield { where: `.${name}${one.where}`, value: (Array.isArray(value) ? value.with(Number(name), one.value) : { ...value, [name]: one.value }) as T };
    }
  }
}

/** Bytes of a hex string (an own ArrayBuffer, as WebCrypto takes it). */
export const fromHex = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(Buffer.from(text, 'hex'));

/** Waits (a few event-loop turns – WebCrypto answers on the thread pool) until `done()`, at most ~2 s. */
export async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
}
