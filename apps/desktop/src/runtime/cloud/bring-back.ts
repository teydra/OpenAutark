// What a cloud job left behind comes back in pieces: the named files, each checked by its sha256, and a part of its output.
// Owns: which pieces are asked for, and the size and hash each file is held to. Never: a wait or a message of its own
// (cloud/calls.ts asks), and nothing that came back is run or read here.

import type { CloudFile, CloudJob } from '../../shared/model/cloud-machine.ts';
import { about, plain } from './answers.ts';
import { CloudError } from './channel.ts';
import type { Transcript } from './claude/transcript.ts';
import type { JobFiles } from './files.ts';
import { Closed, Halted, ignoreSilence, JobOver, Silent } from './job-faults.ts';
import { bytesOf, type Marker } from './marker.ts';
import { getMessage, PIECE_OUT, sha256 } from './messages.ts';

export const RESULT_BYTES = 5 * 1024 * 1024;

/** Sends to the job's machine and looks until `answer` finds something; else Silent. */
export type Ask = <T>(texts: () => string[], answer: (transcript: Transcript) => T | undefined) => Promise<T>;
export interface Back {
  /** Throws when the machine is gone: then this file has a problem, and the job's end still counts. */
  asks(): Ask;
  files: Pick<JobFiles, 'save'>;
  closed(): boolean;
}

/** The named files a job left behind. One that is missing, too large or changed on the way says so and holds up nothing. */
export async function resultsOf(back: Back, job: CloudJob, end: Marker): Promise<CloudFile[]> {
  const left = new Map((end.fields.files === '-' ? '' : end.fields.files ?? '').split(',').filter(Boolean).map((entry) => { const [name, bytes, hash] = entry.split(':'); return [plain(name), { bytes: Number(bytes), hash }]; }));
  const out: CloudFile[] = []; let room = RESULT_BYTES;
  for (const { name } of job.results) {
    const file = left.get(name);
    if (!file || file.bytes < 0) { out.push({ name, problem: 'the job left no such file' }); continue; }
    if (file.bytes > room) { out.push({ name, bytes: file.bytes, problem: `too large: ${RESULT_BYTES / 1024 / 1024} MB of files come back per job` }); continue; }
    room -= file.bytes;
    try {
      const { bytes } = file.bytes ? await piecesOf(back.asks(), job, name, 0, file.bytes) : { bytes: Buffer.alloc(0) };
      if (sha256(bytes) !== file.hash) throw new Error('it arrived changed');
      out.push({ name, bytes: bytes.length, path: await back.files.save(job.id, name, bytes) });
    } catch (error) {
      if (error instanceof Closed || back.closed()) throw new Closed();
      out.push({ name, bytes: file.bytes, problem: problemOf(error) });
    }
  }
  return out;
}

/** Why a file did not come. A machine started anew before the question ends it with JobOver, one during it with a CloudError without words (cloud/calls.ts). */
function problemOf(error: unknown): string {
  if (error instanceof Silent) return error.message || 'the machine did not send it';
  if (error instanceof Halted) return 'the job was stopped';
  if (error instanceof JobOver || (error instanceof CloudError && error.fault === 'gone' && !error.message)) return 'the machine was started anew';
  return error instanceof Error ? error.message : String(error);
}

/** Bytes of a result file or (without a name) of the output. The first piece goes alone: it wakes the machine. */
export async function piecesOf(ask: Ask, job: CloudJob, name: string | undefined, from: number, length: number): Promise<{ bytes: Buffer; size: number }> {
  const got = new Map<number, Buffer>(); let size = 0; let missing = false;
  const key = name === undefined ? '-' : encodeURIComponent(name);
  const wanted = (): number[] => { const all: number[] = []; for (let at = from; at < from + length && (!size || at < size); at += PIECE_OUT) if (!got.has(at)) all.push(at); return all; };
  const read = (t: Transcript) => {
    for (const { kind, fields } of about(job.id, t)) {
      if (fields.file !== key) continue;
      if (kind === 'missing') missing = true;
      if (kind === 'piece') { got.set(Number(fields.from), bytesOf(fields.data)); size = Number(fields.size); }
    }
  };
  const message = (at: number) => getMessage(job.id, at, Math.min(PIECE_OUT, from + length - at), name);
  await ask(() => [message(from)], (t) => { read(t); return missing || got.has(from) || undefined; });
  if (missing) throw new Error('it is no longer on the machine');
  for (let left = wanted().length; left;) {
    await ask(() => wanted().map(message), (t) => { read(t); return wanted().length ? undefined : true; }).catch(ignoreSilence);
    if (wanted().length === left) throw new Silent();
    left = wanted().length;
  }
  return { bytes: Buffer.concat([...got].sort(([a], [b]) => a - b).map(([, bytes]) => bytes)), size };
}
