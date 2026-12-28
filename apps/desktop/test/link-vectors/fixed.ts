// What the vector files of the new wire share (28.12.2026): values that look random and are the same every time, made from a
// name, and how a file is written and read back.
//   bytes(name, n)   the first n bytes of SHA-256(`autark link test ` + name)
// Test keys with a name are those of person-v1.json: the Ed25519 seed is SHA-256(`autark person test key ` + name).
// Owns: that every run gives the same bytes. Never: a real key.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { own, type Bytes } from '../../src/shared/bytes.ts';

export function bytes(name: string, length: number): Bytes {
  if (length > 32) throw new Error('at most 32 bytes come from a name');
  return own(createHash('sha256').update(`autark link test ${name}`).digest().subarray(0, length));
}

export interface VectorFile { text(): Promise<string>; committed(): string }
/** A vector file beside this one. `make` gives its content; the module at `url` writes it when Node was started with it. */
export async function vectorFile(url: string, name: string, make: () => Promise<unknown>): Promise<VectorFile> {
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), name);
  const text = async () => `${JSON.stringify(await make(), null, 2)}\n`;
  if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(url)) writeFileSync(file, await text());
  return { text, committed: () => readFileSync(file, 'utf8') };
}
