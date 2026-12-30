// A recording the hearing model cannot take as it is (2.1.114): longer than one request carries (AUDIO_INPUT_BYTES, about
// 5 min 27 s of a dictation) or no WAV/MP3 (a phone's or a messenger's voice memo, the sound of a video). It is decoded as
// everything heard on this PC is (media/hear-any.ts), cut into WAV pieces at quiet places (shared/voice/pieces.ts), and the
// pieces are heard one after another: each is told how the one before it ended, so a name and a speaker's label go on.
// All or nothing: a piece that cannot be heard leaves the whole text the plain service's – never one with a hole in it.
// Owns: which recordings go in pieces, their files (gone when the hearing is over) and the longest one. Never: what a
// piece is asked for or how its answer is checked (retake.ts), or a decoder.

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import { AUDIO_DECODE_LIMITS } from '../../shared/api/host-bridge.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { joinHeard, saidBefore } from '../../shared/voice/heard.ts';
import type { MarkedText } from '../../shared/voice/marks.ts';
import { pieceEnds } from '../../shared/voice/pieces.ts';
import { encodeWav } from '../../shared/voice/wav.ts';
import { AUDIO_INPUT_BYTES, audioFormat } from '../engines/http/base.ts';
import { hearFormat, hostDecodes, pcmOf } from '../media/hear-any.ts';

/** One piece: five minutes of 16 kHz PCM16 are 9.6 MB, below AUDIO_INPUT_BYTES. */
export const HEAR_PIECE_MS = 5 * 60_000;
/** A longer recording is not heard again: its pieces would run for a quarter of an hour, and nobody waits for them. In a format
 *  the app window decodes the limit is AUDIO_DECODE_LIMITS.wholeMs: no later part of it comes, and pieces heard before that would be for nothing. */
export const HEAR_LONGEST_MS = 2 * 60 * 60_000;

/** The reason of a recording over that (retake.ts logs it). */
export const TOO_LONG = 'the recording is too long to be heard again – the plain text stays';

type Recorded = { mime: string; name: string; size: number };

/** How the hearing model gets this recording: as it is, in decoded pieces, or not at all (undefined: this PC cannot decode it). */
export function heardAs(s: Pick<RuntimeServices, 'host'>, ref: Recorded): 'whole' | 'pieces' | undefined {
  if (!ref.size) return undefined;
  if (audioFormat(ref.mime, ref.name) && ref.size <= AUDIO_INPUT_BYTES) return 'whole';
  const format = hearFormat(ref.mime, ref.name);
  return format === 'wav' || format === 'pcm' || (format === 'host' && hostDecodes(s)) ? 'pieces' : undefined;
}

/** One piece as the hearing gets it: its WAV file, its place, and the text heard before it. */
export interface SoundPiece { audio: { path: string; name: string; mime: string }; index: number; before: string }

/**
 * Hears a stored recording piece by piece and gives the pieces' words and notes as one. `hear` answers no text for a piece
 * nobody speaks in; what it throws ends the hearing. `sizes`: tests (a shorter piece, a shorter decode).
 */
export async function inPieces(
  s: Pick<RuntimeServices, 'files' | 'host' | 'paths'>, fileId: string, hear: (piece: SoundPiece) => Promise<MarkedText>,
  sizes: { pieceMs?: number; spanMs?: number; longestMs?: number } = {},
): Promise<MarkedText> {
  const pieceMs = sizes.pieceMs ?? HEAR_PIECE_MS;
  const ref = s.files.get(fileId);
  const longest = Math.min(sizes.longestMs ?? HEAR_LONGEST_MS, ref && hearFormat(ref.mime, ref.name) === 'host' ? AUDIO_DECODE_LIMITS.wholeMs : Infinity);
  const temp = path.join(s.paths.temp, 'hear-pieces');
  await mkdir(temp, { recursive: true });
  const folder = await mkdtemp(path.join(temp, 'take-'));
  const heard: MarkedText[] = [];
  let index = 0;
  try {
    for (let startMs = 0; ;) {
      const sound = await pcmOf(s, fileId, { startMs, maxMs: sizes.spanMs ?? AUDIO_DECODE_LIMITS.maxMs });
      if (sound.durationMs > longest) throw new WorkforceError('unavailable', TOO_LONG);
      if (!sound.samples.length) break;
      const ends = pieceEnds(sound.samples, sound.sampleRate, Math.max(1, Math.round((pieceMs / 1000) * sound.sampleRate)));
      // the sound goes on: its last piece ends where the decode did, not at a quiet place – the next decode begins with it
      if (sound.partial && ends.length > 1) ends.pop();
      for (const [at, end] of ends.entries()) {
        const file = path.join(folder, `${index}.wav`);
        await writeFile(file, encodeWav(sound.samples.subarray(at ? ends[at - 1] : 0, end), sound.sampleRate));
        heard.push(await hear({ audio: { path: file, name: `piece-${index + 1}.wav`, mime: 'audio/wav' }, index, before: saidBefore(heard) }));
        await rm(file, { force: true });
        index++;
      }
      if (!sound.partial) break;
      startMs += Math.round((ends[ends.length - 1] / sound.sampleRate) * 1000);
    }
    return joinHeard(heard);
  } finally { await rm(folder, { recursive: true, force: true }).catch(() => undefined); }
}
