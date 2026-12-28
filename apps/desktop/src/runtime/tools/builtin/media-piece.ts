// The complete video on request (27.12.2026, media.view with video: true): from start to end, one piece per call. A model that
// hears gets up to a minute with a picture every second and all of its own sound; one that only sees, up to 12 pictures for
// 12 s; one that takes video itself, real cuts of 30 s. More pictures per second make a piece shorter, never the answer
// an error, and every piece names the arguments of the next.
// Owns: a piece's length and pictures, the host jobs that take them, what the answer says of the rest.
// Never: reads the file or asks the host (media-look.ts does), or calls a piece the whole video.

import { KEYFRAME_LIMITS } from '../../../shared/api/host-bridge.ts';
import { CLIP_LIMITS } from '../../../shared/model/video-preview.ts';
import { spanText, timecode as clock } from '../../../shared/text/media-ref.ts';

/** The longest piece: as long as the sound that goes into the turn beside its pictures. */
export const PIECE_MS = 60_000;
/** The most pictures of a piece for a model that hears (engines/code-mode.ts NESTED_IMAGES carries as many). */
export const PIECE_FRAMES = 60;
/** The shortest span accepted by the host for pictures, audio and cuts. */
const MIN_MS = 100;

/** How this run's model takes a video in: as a cut of the file, as pictures with the sound itself, or as pictures and sound tags. */
export type VideoRoute = 'clip' | 'hears' | 'sees';
export interface PieceArgs { fps?: number; frames?: number; edge?: number }
export interface Piece { startMs: number; endMs: number; frames: number }

/** The first piece of what is asked: as long as its pictures (one per second, or fps) and its sound allow. */
export function pieceOf(asked: { startMs: number; endMs: number }, args: PieceArgs, route: VideoRoute, maxMs = PIECE_MS): Piece {
  const most = route === 'hears' ? PIECE_FRAMES : KEYFRAME_LIMITS.frames;
  const fps = args.fps ?? 1;
  const longest = route === 'clip' ? CLIP_LIMITS.ms : args.frames ? PIECE_MS : Math.min(PIECE_MS, Math.floor((most / fps) * 1000));
  let endMs = Math.min(asked.endMs, asked.startMs + Math.min(maxMs, longest));
  const tail = asked.endMs - endMs;
  if (tail > 0 && tail < MIN_MS) endMs = asked.endMs - MIN_MS; // leave a playable last piece
  const even = Math.ceil(((endMs - asked.startMs) * fps) / 1000);
  return { startMs: asked.startMs, endMs, frames: args.frames ?? Math.min(most, args.fps ? Math.max(1, even) : Math.max(KEYFRAME_LIMITS.frames, even)) };
}

/** The host takes up to KEYFRAME_LIMITS.frames pictures at a time, so a piece is several even stretches one after another. */
export function jobsOf(piece: Piece): Piece[] {
  const span = piece.endMs - piece.startMs;
  const at = (frame: number) => piece.startMs + Math.round((span * frame) / piece.frames);
  const jobs: Piece[] = [];
  const count = Math.ceil(piece.frames / KEYFRAME_LIMITS.frames);
  for (let done = 0; done < piece.frames;) {
    // At 30 fps a final job of just one or two frames would be too short for the host.
    const frames = Math.ceil((piece.frames - done) / (count - jobs.length));
    jobs.push({ startMs: at(done), endMs: at(done + frames), frames });
    done += frames;
  }
  return jobs;
}

/** Which piece this is, and the call for the next one while anything is left before the asked end (`args.end`, seconds) or the video's (`totalMs`; undefined: not known). */
export function pieceView(file: string, args: PieceArgs & { end?: number }, piece: { startMs: number; endMs: number }, totalMs: number | undefined): Record<string, unknown> {
  const { fps, frames, edge, end } = args;
  const askedMs = end === undefined ? undefined : Math.round(end * 1000);
  const untilMs = totalMs === undefined ? askedMs : Math.min(askedMs ?? totalMs, totalMs);
  const left = untilMs === undefined ? undefined : untilMs - piece.endMs;
  const here = `${spanText(piece.startMs, piece.endMs)} of the complete video${totalMs === undefined ? '' : ` (${clock(totalMs)} long)`}`;
  if (left !== undefined && left <= 0) {
    return { piece: totalMs !== undefined && totalMs <= piece.endMs ? `${here}: the last piece.` : `${here}: all of the part asked for; the video goes on after it.` };
  }
  if (piece.endMs >= KEYFRAME_LIMITS.maxDurationMs) return { piece: here + ': reached the 48-hour video limit.' };
  const more = left === undefined ? 'Its length is not known; if it goes on' : `Pieces like this still to come: ${Math.ceil(left / (piece.endMs - piece.startMs))}`;
  return {
    piece: `${here}. ${more}: media.view with next gives the following one.`,
    next: { file, video: true, start: (left !== undefined && left < MIN_MS ? piece.endMs + left - MIN_MS : piece.endMs) / 1000, ...(end === undefined ? {} : { end }), ...(fps ? { fps } : {}), ...(frames ? { frames } : {}), ...(edge ? { edge } : {}) },
  };
}

/** What a preview says of the complete video, so that a model knows it can always ask for it. */
export const COMPLETE_NOTE: Record<VideoRoute, string> = {
  hears: 'This is a preview. With start and end (up to 60 s, or 30 s on long or large videos) I get one part with its own sound. With video: true I get the complete video from start to end, up to a minute at a time: about a picture every second (fps for more; stills skipped) and the matching audio.',
  clip: `This is a preview. With video: true I get the complete video itself from start to end, ${CLIP_LIMITS.ms / 1000} s at a time.`,
  sees: `This is a preview. With video: true I get the complete video from start to end, up to ${KEYFRAME_LIMITS.frames} pictures for every ${KEYFRAME_LIMITS.frames} s (fps for more) and its sound tags.`,
};
