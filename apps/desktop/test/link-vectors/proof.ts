// The vectors of the two-digit proof ("My ID", 23.12.2026), one file that the PC, the Android app and the iPhone app all run:
//   draft  what draft-irtf-cfrg-cpace-21 publishes for X25519 and SHA-512 (B.1): the generator, one whole exchange, and the
//          points that must end it. Read out of the draft's text by `readDraft`, never typed by hand.
//   map    the map for the inputs at its edges and some more; the unit test compares them with @noble/curves
//   ours   whole exchanges of shared/link/digit-proof.ts with fixed keys, typed and scanned, and all 100 pairs of digits
// `node test/link-vectors/proof.ts` writes `map` and `ours` anew and keeps `draft`; with the path of the draft's text (from
// https://www.ietf.org/archive/id/draft-irtf-cfrg-cpace-21.txt) it reads that part again. Read by test/unit/link/proof.test.ts,
// apps/android/test/relay/ProofVectorsTest.java and, embedded (apps/ios/Tools/embed-vectors.mjs), ProofVectorTests.swift.
// Owns: the vector inputs and how they are run. Never: changes the code it runs.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { b64url, hex } from '../../src/shared/bytes.ts';
import { DigitRequest, hearAsk } from '../../src/shared/link/digit-proof.ts';
import { elligator2 } from '../../src/shared/link/elligator.ts';
import { x25519FromSeed, type Fresh } from '../../src/shared/link/crypto.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
export const PROOF_VECTORS_FILE = path.join(here, 'proof-v1.json');

export interface DraftVectors {
  name: string; sha256: string;
  generator: Record<string, string | number>;
  exchange: Record<string, string>;
  lowOrder: { s: string; points: Array<{ name: string; u: string; result: string }> };
}
export interface OurVector {
  name: string;
  in: { digits: string; root: string; newKey: string; oldKey: string; request: string; newScalar: string; oldScalar: string; scanned?: string };
  ask: Record<string, string>; answer: Record<string, string>; end: Record<string, string>;
  toOld: string; toNew: string; join: string;
}
export interface ProofVectors {
  draft: DraftVectors;
  map: Array<{ in: string; out: string }>;
  ours: OurVector[];
  /** SHA-256 over the 100 answers' `y` and `proof` (hex, "00" to "99", inputs of the first of `ours`). */
  allDigits: string;
}

/** The draft's X25519/SHA-512 vectors: the base64 blocks of B.1.1.1 and B.1.9 and the plain lines of B.1.10. */
export function readDraft(file: string): DraftVectors {
  const raw = readFileSync(file);
  const lines = raw.toString('utf8').split(/\r?\n/);
  const from = (section: string): string[] => {
    const at = lines.findLastIndex((line) => line.startsWith(`${section}  `));
    if (at < 0) throw new Error(`the draft has no section ${section}`);
    const end = lines.findIndex((line, i) => i > at && /^[A-Z]\.\d/.test(line));
    return lines.slice(at + 1, end < 0 ? undefined : end);
  };
  const json = (section: string): Record<string, string | number> => {
    const text = from(section).filter((line) => /^ {4}#[A-Za-z0-9+/=]+$/.test(line)).map((line) => line.trim().slice(1)).join('');
    const value = JSON.parse(Buffer.from(text, 'base64').toString('utf8')) as Record<string, string | number>;
    return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, typeof v === 'string' && /^[0-9A-Fa-f]+$/.test(v) ? v.toLowerCase() : v]));
  };
  const plain = from('B.1.10.');
  const row = (name: string): string => {
    const found = plain.map((line) => new RegExp(`^ {3}${name} ?[:=] ([0-9a-f]{64})$`).exec(line)?.[1]).find(Boolean);
    if (!found) throw new Error(`the draft has no ${name}`);
    return found;
  };
  const points = [...'0123456789ab'].map((n) => ({ name: `u${n}`, u: row(`u${n}`), result: row(`q${n}`) }));
  const again = Object.values(json('B.1.10.1.'));
  if (again.length !== points.length || points.some((point, i) => point.u !== again[i])) throw new Error('the draft\'s two lists of points differ');
  return {
    name: 'draft-irtf-cfrg-cpace-21', sha256: createHash('sha256').update(raw).digest('hex'),
    generator: json('B.1.1.1.'), exchange: json('B.1.9.') as Record<string, string>, lowOrder: { s: row('s'), points },
  };
}

const bytes = (text: string): Buffer => createHash('sha256').update(`two-digit proof vector: ${text}`).digest();
const key = (text: string): string => b64url(bytes(text));

export interface Fixed { digits: string; root: string; newKey: string; oldKey: string; request: Uint8Array; newScalar: Uint8Array; oldScalar: Uint8Array; scanned?: Uint8Array }
const input = (n: number, digits: string, scanned = false): Fixed => ({
  digits, root: key(`root ${n}`), newKey: key(`new ${n}`), oldKey: key(`old ${n}`), request: bytes(`request ${n}`).subarray(0, 16),
  newScalar: bytes(`new scalar ${n}`), oldScalar: bytes(`old scalar ${n}`), ...(scanned ? { scanned: bytes(`scanned ${n}`).subarray(0, 16) } : {}),
});
export const PROOF_INPUTS = { 'typed 47': input(1, '47'), 'typed 00': input(2, '00'), 'scanned 93': input(3, '93', true) };

/** Fixed values in place of fresh ones (vectors only). */
export const fixedFresh = (scalar: Uint8Array, request: Uint8Array = new Uint8Array(16)): Fresh => ({ x25519: () => x25519FromSeed(scalar), bytes: () => new Uint8Array(request) });

/** One whole exchange with fixed values. */
export async function exchange(v: Fixed) {
  const request = new DigitRequest({ digits: v.digits, root: v.root, key: v.newKey, scanned: v.scanned }, fixedFresh(v.newScalar, v.request));
  const asked = await request.to(v.oldKey);
  const heard = (await hearAsk(asked.ask, { root: v.root, key: v.oldKey, scanned: v.scanned }, fixedFresh(v.oldScalar)))!;
  const { answer, finish } = await heard.answer(v.digits);
  const { end, proven } = await asked.check(answer);
  return { ask: asked.ask, answer, end, atNew: proven, atOld: await finish(end) };
}

/** Edges of the field and of the highest bit, then values as a hash gives them. */
const MAP_INPUTS = [
  '00'.repeat(32), `01${'00'.repeat(31)}`, `ec${'ff'.repeat(30)}7f`, `ed${'ff'.repeat(30)}7f`, `ee${'ff'.repeat(30)}7f`, `${'ff'.repeat(31)}7f`, 'ff'.repeat(32), `${'00'.repeat(31)}80`,
  ...Array.from({ length: 24 }, (_, i) => bytes(`map ${i}`).toString('hex')),
];

export async function proofVectors(draft: DraftVectors): Promise<ProofVectors> {
  const ours: OurVector[] = [];
  for (const [name, v] of Object.entries(PROOF_INPUTS)) {
    const done = await exchange(v);
    ours.push({
      name,
      in: { digits: v.digits, root: v.root, newKey: v.newKey, oldKey: v.oldKey, request: hex(v.request), newScalar: hex(v.newScalar), oldScalar: hex(v.oldScalar), ...(v.scanned ? { scanned: hex(v.scanned) } : {}) },
      ask: { ...done.ask }, answer: { ...done.answer }, end: { ...done.end },
      toOld: hex(done.atNew.send), toNew: hex(done.atNew.receive), join: done.atNew.join,
    });
  }
  const all = createHash('sha256');
  for (let n = 0; n < 100; n++) {
    const { answer } = await exchange({ ...PROOF_INPUTS['typed 47'], digits: String(n).padStart(2, '0') });
    all.update(Buffer.from(answer.y, 'base64url')).update(Buffer.from(answer.proof, 'base64url'));
  }
  return { draft, map: MAP_INPUTS.map((text) => ({ in: text, out: hex(elligator2(Buffer.from(text, 'hex'))) })), ours, allDigits: all.digest('hex') };
}

export const vectorsText = (vectors: ProofVectors): string => `${JSON.stringify(vectors, null, 2)}\n`;
export const committedVectors = (): ProofVectors => JSON.parse(readFileSync(PROOF_VECTORS_FILE, 'utf8')) as ProofVectors;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writeFileSync(PROOF_VECTORS_FILE, vectorsText(await proofVectors(process.argv[2] ? readDraft(process.argv[2]) : committedVectors().draft)));
  console.log(`wrote ${PROOF_VECTORS_FILE}`);
}
