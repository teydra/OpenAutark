// 17.11.2026 (Konrad task_d4pdwppg): the routes of the video preview window's private session (media-preview.ts runs the jobs):
// wf-file://media-preview/page.js (the page script, built from src/main/preview/page.ts with mediabunny) and, for the running job only,
// /job/<n>/ (the page with its CSP), spec (the numbers it works to), video (the job's blob, streamed with ranges – the page reads it as it needs
// it), and what the page sends back – out?at=<byte> (the finished copy in pieces, in order, one at a time, into a temp file), progress (a sign of
// life), then done (its picture, length and type) or fail; everything the page sends is checked.
// Owns: the job record, these routes, their verbs and limits, the failure texts the runtime logs.
// Never: serves a file other than the running job's blob, answers a job that is not running, trusts the page's numbers or bytes unchecked,
// writes anywhere but the job's own temp file.

import type { FileHandle } from 'node:fs/promises';
import { WorkforceError } from '../shared/errors.ts';
import { CLIP_LIMITS, type ClipRange, PREVIEW_LIMITS, previewSpec, type VideoPreview } from '../shared/model/video-preview.ts';
import { body, hiddenJob, jobRoute, parseJson, readBody, status, streamBlob, type HiddenJob } from './hidden-jobs.ts';

// The page script (src/ui/preview/page.ts, built with mediabunny into app/media-preview-page.js by scripts/build.mjs)
// reads the job's video from its own origin, converts it with the browser's own codecs (WebCodecs) and posts the copy
// back in pieces. The page reaches nothing but its own origin: no network, no frames, no inline script, workers only
// from its own blobs (mediabunny merges the colour and alpha of a WebM in one).
const PREVIEW_HTML = '<!doctype html><html><head><meta charset="utf-8"><title>preview</title></head><body><script src="/page.js"></script></body></html>';
export const PREVIEW_CSP = "default-src 'none'; script-src 'self'; connect-src 'self'; media-src 'self' blob:; worker-src blob:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

const HOST = 'media-preview';
export const PREVIEW_ORIGIN = `wf-file://${HOST}`;
const JOB_ROUTE = /^\/job\/(\d{1,9})\/(spec|video|out|progress|done|fail)?$/;
const MAX_JSON_BYTES = 4 * 1024;
const SMALLEST_COPY = 512;

/** Why the page gave up (its stage) → what the runtime logs. 'light': nothing to do – the video is light enough already. */
const FAILURES: Record<string, { code: 'bad_request' | 'unavailable'; text: string }> = {
  decode: { code: 'bad_request', text: 'This video cannot be read here: the format or codec is not supported, or the file is damaged.' },
  'no-video': { code: 'bad_request', text: 'This file has no picture.' },
  'too-long': { code: 'bad_request', text: `This video is over ${Math.round(PREVIEW_LIMITS.maxDurationMs / 60_000)} minutes long; no preview is made of it.` },
  'no-encoder': { code: 'unavailable', text: 'This PC cannot encode a preview of this video (no H.264 or VP9 encoder).' },
  audio: { code: 'bad_request', text: 'The sound of this video cannot be taken over into a preview.' },
  encode: { code: 'unavailable', text: 'The preview could not be written.' },
  light: { code: 'bad_request', text: 'This video is light enough already.' },
};

/** One preview job: its blob, its temp file (`out`, open as `handle`) and what the page sent so far. */
export type PreviewJob = HiddenJob<VideoPreview> & {
  clip?: ClipRange;
  out: string;
  handle: FileHandle;
  /** Bytes of the copy accepted so far = the offset the next piece must name. */
  written: number;
  /** A piece is being read (two posts at the same time cannot both pass). */
  busy: boolean;
  /** A sign of life: the stall watchdog starts again (media-preview.ts). */
  touch(): void;
};

export function newPreviewJob(id: number, file: string, size: number, mime: string, out: string, handle: FileHandle, touch: () => void, clip?: ClipRange): PreviewJob {
  return hiddenJob<VideoPreview, Omit<PreviewJob, keyof HiddenJob<VideoPreview>>>({ id, file, size, mime }, { out, handle, clip, written: 0, busy: false, touch });
}

const failure = (stage: string) => {
  const known = Object.hasOwn(FAILURES, stage) ? FAILURES[stage] : FAILURES.decode;
  return new WorkforceError(known.code, known.text);
};

/** One request of the private session, answered for `job` (the running one, or null); `script` is the page script's text. */
export async function servePreview(request: Request, running: PreviewJob | null, script: () => string): Promise<Response> {
  const route = jobRoute(request, HOST, JOB_ROUTE, running, ['/page.js', script]);
  if (route instanceof Response) return route;
  const { url, part, job } = route;
  job.touch();
  switch (part) {
    case '': return body(PREVIEW_HTML, 'text/html; charset=utf-8', { 'Content-Security-Policy': PREVIEW_CSP });
    case 'spec': return body(JSON.stringify(previewSpec(job.size, job.mime, job.clip)), 'application/json');
    case 'video': return streamBlob(job, request);
    case 'out': return out(job, request, url.searchParams.get('at') ?? '');
    case 'progress': return status(204);
    case 'done': return done(job, request);
    default: return failed(job, request);
  }
}

/** One piece of the copy at byte offset `at`: in order, one at a time, at most one chunk, within the most a copy may be. */
async function out(job: PreviewJob, request: Request, at: string): Promise<Response> {
  const offset = /^\d{1,12}$/.test(at) ? Number(at) : -1;
  if (job.busy || offset !== job.written) return status(409);
  job.busy = true;
  try {
    const bytes = await readBody(request, PREVIEW_LIMITS.chunkBytes);
    if (job.settled) return status(410); // timed out or stopped while the body was read
    if (!bytes || !bytes.byteLength || job.written + bytes.byteLength > (job.clip ? CLIP_LIMITS.bytes : PREVIEW_LIMITS.maxOutputBytes)) {
      job.finish(failure('encode'));
      return status(400);
    }
    await job.handle.write(bytes, 0, bytes.byteLength, offset);
    job.written += bytes.byteLength;
    return status(204);
  } catch {
    job.finish(failure('encode'));
    return status(500);
  } finally {
    job.busy = false;
  }
}

/** The page's report: what the copy is. Checked against what arrived: its size, a picture within the edge, its container's first bytes. */
async function done(job: PreviewJob, request: Request): Promise<Response> {
  const report = parseJson(await readBody(request, MAX_JSON_BYTES)) as { width?: unknown; height?: unknown; durationMs?: unknown; mime?: unknown; size?: unknown; clip?: Partial<ClipRange> } | null;
  if (job.settled) return status(410);
  const mime = report?.mime === 'video/mp4' || report?.mime === 'video/webm' ? report.mime : undefined;
  const whole = (value: unknown, max: number) => (typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= max ? value : undefined);
  const width = whole(report?.width, 8192);
  const height = whole(report?.height, 8192);
  const durationMs = whole(report?.durationMs, PREVIEW_LIMITS.maxDurationMs + 60_000);
  const wrongClip = job.clip && (report?.clip?.startMs !== job.clip.startMs || report.clip.endMs !== job.clip.endMs ||
    !durationMs || durationMs > job.clip.endMs - job.clip.startMs);
  if (wrongClip || !mime || !width || !height || !durationMs || report?.size !== job.written || job.written < SMALLEST_COPY || Math.min(width, height) > PREVIEW_LIMITS.shortEdge) {
    job.finish(failure('encode'));
    return status(400);
  }
  const head = Buffer.alloc(8);
  await job.handle.read(head, 0, 8, 0);
  const ok = mime === 'video/mp4' ? head.subarray(4, 8).toString('latin1') === 'ftyp' : head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3;
  if (job.settled) return status(410);
  job.finish(ok ? { file: job.out, size: job.written, width, height, durationMs, mime, ...(job.clip ? { clip: job.clip } : {}) } : failure('encode'));
  return status(ok ? 204 : 400);
}

async function failed(job: PreviewJob, request: Request): Promise<Response> {
  const report = parseJson(await readBody(request, MAX_JSON_BYTES)) as { reason?: unknown; detail?: unknown } | null;
  const error = failure(typeof report?.reason === 'string' ? report.reason : 'decode');
  // the page's own words for the log: printable ASCII only, short
  const detail = typeof report?.detail === 'string' ? report.detail.replace(/[^ -~]/g, ' ').trim().slice(0, 160) : '';
  job.finish(detail ? new WorkforceError(error.code, `${error.message} (${detail})`) : error);
  return status(204);
}
