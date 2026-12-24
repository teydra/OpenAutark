// What the runner's signed lines (cloud/marker.ts) in a machine's transcript say about one job: how it ended, or the last word on it.
// Owns: which of several lines counts. Never: reads the machine itself, or judges by the clock.

import type { Transcript } from './claude/transcript.ts';
import type { Marker } from './marker.ts';

/** A file's name out of a marker. One that is written wrong matches no name that was asked for. */
export const plain = (name: string): string => { try { return decodeURIComponent(name); } catch { return name; } };
export const about = (job: string, transcript: Transcript): Marker[] => transcript.markers.filter((marker) => marker.fields.job === job);
/** How a job ended, when it did: an end beats whatever else was said. */
export const ending = (job: string, transcript: Transcript): Marker | undefined => about(job, transcript).find((marker) => marker.kind === 'end') ?? about(job, transcript).findLast((marker) => marker.kind === 'lost');
/** The last word about a job as a whole. `stopping`: the machine may have been asked to end it, and a refusal may be the answer to that:
 *  it says nothing about whether the job runs, so what was said before stands. */
export const answerFor = (job: string, transcript: Transcript, stopping = false): Marker | undefined => ending(job, transcript) ?? about(job, transcript).findLast((marker) => marker.kind === 'running' || (marker.kind === 'refused' && !stopping));
