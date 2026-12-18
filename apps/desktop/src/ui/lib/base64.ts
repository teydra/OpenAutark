// Base64 off the wire (files.read, a message of the phone app, the part of a data: URL) as bytes.
// Uses the browser's own atob: files are megabytes, where the plain loop of shared/bytes.ts (keys, frames) is slow.
// Owns: that one decoding. Never: reads a file or checks what the bytes are (the callers do).

/** The bytes of a base64 text; throws where it is none, as atob does. */
export function base64Bytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
