// The lines a cloud machine's runner (resources/cloud/runner.mjs) signs, and nothing else, say what happened there:
//   AUTARK1 <kind> k=v … t=<ms> mac=<32 hex of HMAC-SHA256 with the machine's key over everything before " mac=">
// Kinds: ready · stored (a file piece arrived) · running · end · lost (the machine slept or is a new one) · refused · piece ·
// missing. A value holds no space; output and file pieces travel as base64url in `tail` and `data`, so a cut line proves
// nothing and a job's own print cannot pass for a marker.
// Owns: the grammar and the proof. Never: I/O, or where a line may stand (cloud/claude/transcript.ts decides that).

import { createHmac, timingSafeEqual } from 'node:crypto';

export interface Marker { kind: string; at: number; fields: Record<string, string> }

const LINE = /^AUTARK1 ([a-z]+) (.*) t=(\d+) mac=([0-9a-f]{32})$/;

/** The marker a line is, when its signature is right; anything else is just text. */
export function readMarker(line: string, key: string): Marker | undefined {
  const match = LINE.exec(line);
  if (!match) return undefined;
  const signed = line.slice(0, line.lastIndexOf(' mac='));
  const want = createHmac('sha256', key).update(signed).digest('hex').slice(0, 32);
  if (!timingSafeEqual(Buffer.from(want), Buffer.from(match[4]))) return undefined;
  const fields = Object.fromEntries(match[2].split(' ').map((pair) => { const i = pair.indexOf('='); return [pair.slice(0, i), pair.slice(i + 1)]; }));
  return { kind: match[1], at: Number(match[3]), fields };
}

/** The markers in a text a machine wrote, once each and in order. The Read tool puts a line number in front of its lines. */
export function markersIn(text: string, key: string): Marker[] {
  const found: Marker[] = [];
  for (const raw of new Set(text.split('\n'))) {
    if (!raw.includes('AUTARK1 ')) continue;
    const marker = readMarker(raw.replace(/^\s*\d+(\t|→)/, '').trim(), key);
    if (marker) found.push(marker);
  }
  return found;
}

/** Bytes a field carries (base64url; '-' is none). */
export const bytesOf = (field: string | undefined): Buffer => (!field || field === '-' ? Buffer.alloc(0) : Buffer.from(field, 'base64url'));

/** A file's name out of a marker. One that is written wrong matches no name that was asked for. */
export const nameOf = (field: string): string => { try { return decodeURIComponent(field); } catch { return field; } };

/** What a transcript's markers say of one job. */
type Said = { markers: readonly Marker[] };
export const about = (job: string, { markers }: Said): Marker[] => markers.filter((marker) => marker.fields.job === job);
/** How it ended, when it did: an end beats whatever else was said. */
export const ending = (job: string, said: Said): Marker | undefined => about(job, said).find((marker) => marker.kind === 'end') ?? about(job, said).findLast((marker) => marker.kind === 'lost');
/** The last word about it as a whole. */
export const answerFor = (job: string, said: Said): Marker | undefined => ending(job, said) ?? about(job, said).findLast((marker) => marker.kind === 'refused' || marker.kind === 'running');
