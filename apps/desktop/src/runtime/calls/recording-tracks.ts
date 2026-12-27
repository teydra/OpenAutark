// 14.1.39: each speaker's own sound beside a recording's mix, one file each, for a podcast (recording.ts). Such a file
// gives way before the mix does: it may be cut or lost, and never costs the mix or the transcript.
// Owns: writing a speaker's file and putting the files into the file store. Never: the mix, the log's lines (recording-log.ts),
// the message itself.

import { appendFile, copyFile, rm } from 'node:fs/promises';
import path from 'node:path';
import type { Attachment } from '../../shared/model/chat.ts';
import type { RuntimeServices } from '../contracts.ts';
import { toAttachment } from '../media/outputs.ts';
import { writeWithDuration } from './recording-duration.ts';
import { append, trackFile, type Line, type Recording } from './recording-log.ts';
import { plain, two } from './recording-text.ts';

/** Under the file store's limit for one file; about eight hours. */
export const SOUND_MAX = 90 * 1024 * 1024;
/** Stays free beside the two copies of a speaker's own file, so that the message itself can still be written. */
const TRACK_SPARE = 100 * 1024 * 1024;
const CUT = { long: 'it reached its largest size', disk: 'the disk was almost full', link: 'not all of it arrived here' } as const;

/** As much of `text` as fits into `bytes` of a file name (Linux takes 255). */
export function fit(text: string, bytes: number): string {
  let out = '';
  for (const char of text) { if (Buffer.byteLength(out + char) > bytes) break; out += char; }
  return out.trim();
}

export interface TrackWriter {
  services: RuntimeServices;
  /** No room for this many bytes of sound (recording.ts). */
  full(dir: string, bytes: number): Promise<boolean>;
  jot(rec: Recording, line: Line): Promise<void>;
}

/** The next bytes of a speaker's own file. What goes wrong here cuts this file and nothing else. */
export async function writeTrack(to: TrackWriter, rec: Recording, track: { n: number; name: string; at: number }, data: Uint8Array): Promise<void> {
  const { clock, log } = to.services;
  rec.lastAt = clock.now();
  let own = rec.tracks.get(track.n);
  if (own?.cut) return;
  const kept = [...rec.tracks.values()].reduce((sum, one) => sum + one.bytes, rec.bytes);
  try {
    if (!own) {
      await append(rec, { track: track.n, name: plain(track.name) || 'Someone', at: Math.max(0, track.at) });
      own = rec.tracks.get(track.n)!;
    }
    if (own.bytes >= SOUND_MAX) await to.jot(rec, { cutTrack: track.n, cut: 'long' });
    else if (await to.full(rec.dir, kept + data.byteLength)) await to.jot(rec, { cutTrack: track.n, cut: 'disk' });
    else {
      await appendFile(trackFile(rec.dir, track.n), data);
      own.bytes += data.byteLength;
      own.lastAt = clock.now();
    }
  } catch (error) {
    log.warn('call recording track could not be written', { recording: rec.start.id, track: track.n, error: String(error) });
    // Also when its first line failed: a file without its first piece would not play, so it takes no more.
    if (rec.tracks.has(track.n)) await to.jot(rec, { cutTrack: track.n, cut: 'disk' });
  }
}

/**
 * Each speaker's own file in the file store, under the recording's `name`. One that cannot be stored is named in `lacking`,
 * the message's lines on what is not there: it never keeps the mix from the chat.
 */
export async function storeTracks(s: RuntimeServices, free: (dir: string) => Promise<number | undefined>, rec: Recording, name: string): Promise<{ attachments: Attachment[]; tracks: string[]; lacking: string[] }> {
  const { startedAt, id } = rec.start;
  const attachments: Attachment[] = [], tracks: string[] = [], lacking: string[] = [];
  for (const track of rec.tracks.values()) {
    if (track.cut) lacking.push(`${track.name}'s own track ends early: ${CUT[track.cut]}.`);
    if (!track.bytes) continue;
    // Its two copies (the named one, the store's) never take the room the message needs.
    const room = await free(rec.dir);
    if (room !== undefined && room < TRACK_SPARE + 2 * track.bytes) { lacking.push(`${track.name}'s own track could not be stored: the disk is almost full.`); continue; }
    const who = fit(track.name.replace(/[^\p{L}\p{N} _-]+/gu, ' ').replace(/\s+/g, ' ').trim(), 60) || 'Someone', from = Math.floor(track.at / 1000);
    // Its number keeps two of one name apart; `from` is where it goes on the timeline of the mix.
    const own = path.join(rec.dir, `${name} - track ${track.n} ${who} from ${two(Math.floor(from / 60))}m${two(from % 60)}s.webm`);
    // It lasts as long as its sound came: someone who left early has a short file.
    const durationMs = Math.max(0, Math.min(rec.end!.at, track.lastAt) - startedAt - track.at), source = trackFile(rec.dir, track.n);
    try {
      if (!(await writeWithDuration(source, own, durationMs))) await copyFile(source, own);
      const stored = await s.files.putPath(own, 'audio/webm');
      attachments.push({ ...toAttachment(stored), name: path.basename(own), mime: 'audio/webm', durationMs }); // the same bytes stored before keep their old name
      tracks.push(stored.id);
    } catch (error) {
      s.log.warn('call recording track not stored', { recording: id, track: track.n, error: String(error) });
      lacking.push(`${track.name}'s own track could not be stored.`);
    } finally {
      await rm(own, { force: true }).catch(() => undefined);
    }
  }
  if (rec.unsentTrack) lacking.push('At least one speaker\'s own track never arrived.');
  // Only a Stop waits for their last pieces.
  if (rec.end!.why !== 'stopped' && rec.tracks.size) lacking.push('The speakers\' own tracks may end earlier than the recording.');
  return { attachments, tracks, lacking };
}
