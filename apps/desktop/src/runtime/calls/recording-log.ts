// The log of a call's recording (C38, recording.ts): log.jsonl in the recording's folder, one line for each thing that became
// known. Together the lines are the recording, so after a crash or a stop it is read back from them. A log or a sound that
// is there and cannot be read is an error and never a missing one: a missing one's folder goes.
// Owns: the lines, what each adds, and reading them back. Never: when a line is written, or what follows from it.

import { appendFile, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { CallDevice } from '../../shared/model/call.ts';
import type { Why } from './recording-text.ts';

const LOG = 'log.jsonl';
export const SOUND = 'sound.webm';

export interface Start { id: string; conversationId: string; chatRef?: string; callId: string; device: CallDevice; startedAt: number; title: string; wish?: string }
/** A speaker's own file beside the mix; it began `at` ms into the recording. `lastAt`: when its last sound came; `cut`: it is not whole (no
 *  more is written), because it grew too big, the disk too full or not all of it arrived. */
export interface Track { n: number; name: string; at: number; bytes: number; lastAt: number; cut?: Cut }
export type Cut = 'long' | 'disk' | 'link';
/** The last piece written of one count (0: older page, no numbers). */
export interface Count { piece?: number }
export const trackFile = (dir: string, n: number): string => path.join(dir, `track-${n}.webm`);
export interface Turn { turn: number; name: string; at: number; done?: true; text?: string; lost?: true }
/** One line of the log; together they are the recording as far as it is known. */
export type Line = { start: Start } | { turn: number; name: string; at: number } | { done: number } | { track: number; name: string; at: number } | { cutTrack: number; cut: Cut } | { unsent: true } | { heard: number; text?: string } | { end: Why; at: number; who?: string } | { posted: string } | { kept: true } | { failed: true };
export interface Recording {
  start: Start; dir: string; turns: Map<number, Turn>; tracks: Map<number, Track>; end?: { why: Why; at: number; who?: string }; posted?: string;
  /** Its media tags and the media folder's copy were tried (keep); one that failed is in the log, and the message has it all. */
  kept?: true;
  /** Its summary once a model wrote it (summarise): a second try puts it in its place and asks no model again. */
  summary?: string;
  /** In how many runs of the app it could not be finished. */
  failed: number;
  /** Bytes of sound, and when the last of it came. */
  bytes: number; lastAt: number;
  /** Last piece written (0: older page, no numbers). In memory only: a restart finishes a recording, never resumes it. */
  piece?: number;
  /** A speaker's file of which nothing came, though the window had sound for it. */
  unsentTrack?: true;
  /** Each speaker's own file has a count of its own (in memory, as `piece`). */
  trackPieces: Map<number, Count>;
  writes: Promise<void>; hearing: Promise<void>; idle?: unknown; lostInARow: number;
  /** The turns a model that hears is hearing once more just now, and how many in a row it could not (better). */
  again: Set<Promise<void>>; missedInARow: number;
}

/** For a file that is not there; one that cannot be read just now is no missing one, so its error stays an error. */
function absent(error: NodeJS.ErrnoException): undefined {
  if (error.code !== 'ENOENT') throw error;
}

/** What a line of the log adds. */
function take(rec: Recording, line: Line): void {
  if ('start' in line) rec.start = line.start;
  else if ('turn' in line) rec.turns.set(line.turn, { turn: line.turn, name: line.name, at: line.at });
  else if ('track' in line) rec.tracks.set(line.track, { n: line.track, name: line.name, at: line.at, bytes: 0, lastAt: rec.start.startedAt + line.at });
  else if ('cutTrack' in line) { const track = rec.tracks.get(line.cutTrack); if (track) track.cut ??= line.cut; }
  else if ('unsent' in line) rec.unsentTrack = true;
  else if ('done' in line) { const turn = rec.turns.get(line.done); if (turn) turn.done = true; } else if ('heard' in line) {
    const turn = rec.turns.get(line.heard);
    if (turn && line.text !== undefined) turn.text = line.text;
    else if (turn) turn.lost = true;
  } else if ('end' in line) rec.end = { why: line.end, at: line.at, ...(line.who ? { who: line.who } : {}) };
  else if ('failed' in line) rec.failed++;
  else if ('kept' in line) rec.kept = true;
  else rec.posted = line.posted;
}

export function blank(start: Start, dir: string): Recording {
  return { start, dir, turns: new Map(), tracks: new Map(), trackPieces: new Map(), failed: 0, bytes: 0, lastAt: start.startedAt, writes: Promise.resolve(), hearing: Promise.resolve(), lostInARow: 0, again: new Set(), missedInARow: 0 };
}

export async function append(rec: Recording, line: Line): Promise<void> {
  take(rec, line);
  await appendFile(path.join(rec.dir, LOG), `${JSON.stringify(line)}\n`, { flush: true }); // also after a power loss: the sound means nothing without it
}

/** The recording in `dir`; undefined when none was begun there. Throws when it is there and cannot be read: just now, or because its log is damaged. */
export async function load(dir: string): Promise<Recording | undefined> {
  const text = await readFile(path.join(dir, LOG), 'utf8').catch(absent) ?? '';
  const rec = blank({ startedAt: 0 } as Start, dir);
  for (const line of text.split('\n')) { if (line) try { take(rec, JSON.parse(line) as Line); } catch { /* the line a crash cut off */ } }
  const sound = await stat(path.join(dir, SOUND)).catch(absent);
  if (!rec.start.id && sound?.size) throw new Error('its log is damaged: the first line does not say which call it was');
  if (!rec.start.id) return undefined;
  if (!text.endsWith('\n')) await appendFile(path.join(dir, LOG), '\n').catch(() => undefined);
  rec.lastAt = rec.start.startedAt;
  if (sound) { rec.bytes = sound.size; rec.lastAt = Math.max(rec.lastAt, Math.round(sound.mtimeMs)); }
  for (const track of rec.tracks.values()) {
    const own = await stat(trackFile(dir, track.n)).catch(absent);
    if (own) { track.bytes = own.size; track.lastAt = Math.max(track.lastAt, Math.round(own.mtimeMs)); }
  }
  return rec;
}
