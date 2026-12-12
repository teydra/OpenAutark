// 12.12.2026 (task 3.1.264): one look through this PC's webcam (host op 'camera.capture', behind call.look with camera:
// "webcam"): one more queue of hidden-window jobs (hidden-jobs.ts). Its window has a private session of its own in which
// only this empty page may use the video – never sound –, reaches nothing but its own origin and is destroyed after each
// job, so the camera is let go at once. The page waits a moment for the exposure, takes one JPEG, or with `seconds` a
// WebM clip and one JPEG a second.
// Owns: the job, the page script, the check of what the page answers and the words for why no picture came. Never:
// imports electron values (hidden-windows.ts injects the window), stores a picture, or decides who may look (the person's
// Camera switch is the tool's rule, runtime/tools/builtin/call-look-camera.ts).

import { CAMERA_LIMITS, type CameraShot } from '../shared/api/host-bridge.ts';
import { WorkforceError } from '../shared/errors.ts';
import { body, HiddenJobs, status, type HiddenJobsDeps } from './hidden-jobs.ts';

export const CAMERA_PARTITION = 'wf-camera';
export const CAMERA_ORIGIN = 'wf-file://camera';
const PAGE_URL = `${CAMERA_ORIGIN}/`;
/** A picture whose sampled pixels average below this (of 255) is black: a closed lid or a covered lens. */
const BLACK_MEAN = 10;

/** Runs in the camera page (served as source, so it stays self-contained). */
const CAPTURE = `async (o) => {
  let stream;
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
  const base64 = (blob) => new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result).split(',')[1] || '');
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(blob);
  });
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: o.width }, height: { ideal: o.height } }, audio: false });
    const track = stream.getVideoTracks()[0];
    const source = new ImageCapture(track);
    const canvas = document.createElement('canvas');
    const pictures = [];
    let light = 0, samples = 0;
    const picture = async () => {
      const frame = await source.grabFrame();
      canvas.width = frame.width;
      canvas.height = frame.height;
      const g = canvas.getContext('2d', { willReadFrequently: true });
      g.drawImage(frame, 0, 0);
      frame.close();
      const pixels = g.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 0; i < pixels.length; i += 4 * 97) { light += (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3; samples++; }
      const jpeg = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.85));
      pictures.push({ data: await base64(jpeg), width: canvas.width, height: canvas.height });
    };
    await sleep(o.warmMs); // the exposure and the white balance settle
    let clip;
    if (o.seconds > 0) {
      const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8', videoBitsPerSecond: o.bitsPerSecond });
      const chunks = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      const stopped = new Promise((done) => { recorder.onstop = done; });
      const started = performance.now();
      recorder.start();
      for (let i = 0; i < o.seconds; i++) { await sleep(Math.max(0, started + i * 1000 + 500 - performance.now())); await picture(); }
      await sleep(Math.max(0, started + o.seconds * 1000 - performance.now()));
      recorder.stop();
      await stopped;
      clip = { data: await base64(new Blob(chunks, { type: 'video/webm' })), durationMs: Math.round(performance.now() - started) };
    } else await picture();
    return { pictures, clip, mean: samples ? light / samples : 0, camera: String(track.label || '') };
  } catch (error) {
    return { error: String((error && error.name) || 'Error') };
  } finally {
    if (stream) stream.getTracks().forEach((track) => track.stop());
  }
}`;

/** The DOMException names of getUserMedia → the line the agent reads. */
const FAILURES: Record<string, string> = {
  NotFoundError: 'This PC has no camera.',
  OverconstrainedError: 'This PC has no camera.',
  NotReadableError: 'The camera did not start: another program holds it, or the system blocks it.',
  AbortError: 'The camera did not start: another program holds it, or the system blocks it.',
  NotAllowedError: 'The system does not let Autark use the camera (Windows: Settings › Privacy & security › Camera; macOS: System Settings › Privacy & Security › Camera).',
  SecurityError: 'The system does not let Autark use the camera (Windows: Settings › Privacy & security › Camera; macOS: System Settings › Privacy & Security › Camera).',
};

const bad = (): never => { throw new WorkforceError('internal', 'The camera sent no picture that can be read.'); };
const size = (value: unknown): number => (Number.isSafeInteger(value) && (value as number) > 0 && (value as number) <= 8192 ? value as number : bad());

/** What the page answered, checked: at most one picture per second asked, bytes within the limit. */
export function cameraShot(answer: unknown, seconds: number): CameraShot {
  const got = (answer ?? {}) as { error?: unknown; pictures?: unknown; clip?: { data?: unknown; durationMs?: unknown }; mean?: unknown; camera?: unknown };
  if (typeof got.error === 'string') throw new WorkforceError('unavailable', FAILURES[got.error] ?? `The camera picture could not be taken (${got.error.slice(0, 60)}).`);
  if (!Array.isArray(got.pictures) || !got.pictures.length || got.pictures.length > Math.max(1, seconds)) bad();
  let total = 0;
  const bytes = (value: unknown): Uint8Array => {
    if (typeof value !== 'string' || !value) bad();
    const data = new Uint8Array(Buffer.from(value as string, 'base64'));
    total += data.length;
    if (!data.length || total > CAMERA_LIMITS.bytes) bad();
    return data;
  };
  const pictures = (got.pictures as Array<{ data?: unknown; width?: unknown; height?: unknown }>)
    .map((one) => ({ data: bytes(one?.data), width: size(one?.width), height: size(one?.height) }));
  const clip = seconds > 0 ? { data: bytes(got.clip?.data), mime: 'video/webm' as const, durationMs: Math.max(0, Math.round(Number(got.clip?.durationMs) || 0)) } : undefined;
  return { pictures, ...(clip ? { clip } : {}), black: Number(got.mean) < BLACK_MEAN, camera: typeof got.camera === 'string' ? got.camera.slice(0, 120) : '' };
}

export class CameraCapture {
  private readonly jobs: HiddenJobs;
  private fail: ((error: Error) => void) | null = null;

  constructor(deps: HiddenJobsDeps) {
    this.jobs = new HiddenJobs(deps, {
      serve: async (request) => (request.url === PAGE_URL ? body('<!doctype html><meta charset="utf-8"><title>camera</title>', 'text/html; charset=utf-8') : status(404)),
      gone: () => this.fail?.(new WorkforceError('internal', 'The camera window closed before the picture was taken.')),
      openFailed: 'No picture can be taken: the camera window did not open.',
    });
  }

  capture(request: { seconds: number }): Promise<CameraShot> {
    const { seconds } = request;
    if (!Number.isInteger(seconds) || seconds < 0 || seconds > CAMERA_LIMITS.seconds) return Promise.reject(new WorkforceError('bad_request', 'Invalid seconds.'));
    if (this.jobs.pending > CAMERA_LIMITS.waiting) return Promise.reject(new WorkforceError('conflict', 'The camera is busy. Try again in a moment.'));
    return this.jobs.enqueue(() => this.run(seconds));
  }

  dispose(): void {
    this.jobs.dispose();
    this.fail?.(new WorkforceError('unavailable', 'The app is closing.'));
  }

  private async run(seconds: number): Promise<CameraShot> {
    const window = this.jobs.window();
    const options = JSON.stringify({ seconds, width: CAMERA_LIMITS.width, height: CAMERA_LIMITS.height, warmMs: CAMERA_LIMITS.warmMs, bitsPerSecond: CAMERA_LIMITS.bitsPerSecond });
    let timer: unknown;
    try {
      const answer = await new Promise<unknown>((resolve, reject) => {
        this.fail = reject;
        timer = this.jobs.setTimer(() => reject(new WorkforceError('timeout', 'The camera did not answer in time.')), CAMERA_LIMITS.jobMs);
        window.load(PAGE_URL).then(() => window.run!(`(${CAPTURE})(${options})`)).then(resolve, () => reject(new WorkforceError('internal', 'The camera picture could not be taken.')));
      });
      return cameraShot(answer, seconds);
    } finally {
      this.jobs.clearTimer(timer);
      this.fail = null;
      this.jobs.close(); // the window goes, and the camera with it
    }
  }
}
