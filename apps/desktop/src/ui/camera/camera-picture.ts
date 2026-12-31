// A camera's stream follows the look set for that camera (camera-look.ts): the call, the agents who look, the preview and the
// recorder all take the one stream, so all get the same picture. Plain: the camera's own track, untouched, nothing runs. Set: a
// track of drawn frames stands in its place in the same stream, and `pictureTurns` counts, for whoever sends the track itself.
// Frames are read from the camera as they come, not on animation frames, so a covered or hidden window goes on. Where the browser
// has no such reader (iPhone, Firefox) a playing video is drawn on a timer.
// Mid-call the other track goes in once it has a picture; at the start at once, so nobody sees what was cut away.
// Owns: the drawn track, the camera behind it and their end. Never: opens a camera or remembers a look.

import { effect, signal } from '@preact/signals';
import { drawing, isPlain, lookOf, PLAIN, type CameraLook } from './camera-look.ts';

type FrameWriter = MediaStreamTrack & { writable: WritableStream<VideoFrame> };
const { MediaStreamTrackProcessor: Processor, MediaStreamTrackGenerator: Generator } = globalThis as unknown as {
  MediaStreamTrackProcessor?: new (init: { track: MediaStreamTrack }) => { readable: ReadableStream<VideoFrame> };
  MediaStreamTrackGenerator?: new (init: { kind: 'video' }) => FrameWriter;
};
const DRAWN_FPS = 30;

/** Whether this page can set a camera's picture at all. */
export const canSetPicture = (): boolean => !!(Processor && Generator)
  || (typeof HTMLCanvasElement !== 'undefined' && 'captureStream' in HTMLCanvasElement.prototype);

interface Drawn { track: MediaStreamTrack; stop(): void }
interface Camera { id: string; raw: MediaStreamTrack; look: CameraLook; held: boolean; drawn: Drawn | null; off(): void }
const cameras = new WeakMap<MediaStream, Camera>();

/** Counts whenever a followed stream has another track, or its picture another size. */
export const pictureTurns = signal(0);

/** From now on `stream`'s picture is as set for its camera. Ends with `freeCamera`. */
export function followLook(stream: MediaStream): MediaStream {
  if (!canSetPicture() || cameras.has(stream)) return stream;
  const raw = stream.getVideoTracks()[0];
  if (!raw) return stream;
  const { deviceId, facingMode } = raw.getSettings();
  const camera: Camera = { id: deviceId || facingMode || 'camera', raw, look: PLAIN, held: false, drawn: null, off: () => undefined };
  cameras.set(stream, camera);
  const put = (track: MediaStreamTrack): void => {
    const before = stream.getVideoTracks().filter((one) => one !== track);
    if (before.length) { stream.addTrack(track); for (const one of before) stream.removeTrack(one); }
    pictureTurns.value = pictureTurns.peek() + 1;
  };
  let started = false;
  camera.off = effect(() => {
    const look = lookOf(camera.id);
    if (camera.held || raw.readyState === 'ended') return;
    camera.look = look;
    if (isPlain(look)) {
      const { drawn } = camera;
      if (!drawn) return;
      camera.drawn = null;
      put(raw);
      drawn.stop();
    } else if (!camera.drawn) {
      const drawn = camera.drawn = draw(raw, () => camera.look, () => { if (camera.drawn === drawn && !camera.held) put(drawn.track); });
      if (!started) put(drawn.track);
    }
  });
  started = true;
  return stream;
}

/** The camera of `next` takes the place of `stream`'s: the stream stays, so a share goes on with it and nobody sees a break. */
export function changeCamera(stream: MediaStream, next: MediaStream): void {
  const [raw] = next.getVideoTracks();
  if (!raw) return;
  freeCamera(stream);
  const before = stream.getVideoTracks();
  stream.addTrack(raw);
  for (const track of before) { stream.removeTrack(track); track.stop(); }
  followLook(stream);
  pictureTurns.value = pictureTurns.peek() + 1;
}

/** A recording runs on `stream`: its picture stays as it is now, since a recorder ends when its track is another one. */
export function holdLook(stream: MediaStream): void {
  const camera = cameras.get(stream);
  if (camera) camera.held = true;
}

/** Ends the camera behind `stream`; whoever stops a camera's stream calls it (stopStream). */
export function freeCamera(stream: MediaStream): void {
  const camera = cameras.get(stream);
  if (!camera) return;
  cameras.delete(stream);
  camera.off();
  camera.drawn?.stop();
  camera.raw.stop();
}

/** The camera whose look `stream` follows, for setLook. */
export const cameraOf = (stream: MediaStream): string | undefined => cameras.get(stream)?.id;

/** The track that says when the device itself ended, also while a drawn one stands in its place. */
export const deviceTrack = (stream: MediaStream): MediaStreamTrack | undefined => cameras.get(stream)?.raw ?? stream.getVideoTracks()[0];

/** Whether the person mirrored this picture for everyone: then their own view of it needs no mirroring. */
export function mirroredForAll(stream: MediaStream): boolean {
  const camera = cameras.get(stream);
  if (!camera) return false;
  const { mirror } = lookOf(camera.id); // read, so that a view follows it
  return camera.held ? camera.look.mirror : mirror;
}

/** `raw` drawn with the look of the moment; `sized` runs after the first frame and after each that has another size. */
function draw(raw: MediaStreamTrack, look: () => CameraLook, sized: () => void): Drawn {
  const canvas = Processor && Generator ? new OffscreenCanvas(2, 2) : document.createElement('canvas');
  const pen = canvas.getContext('2d', { alpha: false }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  let shown = '';
  /** Whether the size is new. */
  const paint = (source: CanvasImageSource, width: number, height: number): boolean => {
    const { size, section, matrix } = drawing(look(), width, height);
    if (canvas.width !== size.width || canvas.height !== size.height) Object.assign(canvas, size);
    pen.setTransform(...matrix);
    pen.drawImage(source, section.x, section.y, section.width, section.height, 0, 0, width, height);
    const before = shown;
    shown = `${size.width}x${size.height}`;
    return shown !== before;
  };
  /** What is asked of the track is the camera's answer (which one, front or back) with the drawn picture's size. */
  const answering = (track: MediaStreamTrack): MediaStreamTrack => {
    track.contentHint = raw.contentHint;
    track.getSettings = () => {
      const settings = raw.getSettings();
      return { ...settings, ...(shown ? { width: canvas.width, height: canvas.height } : drawing(look(), settings.width ?? 0, settings.height ?? 0).size) };
    };
    return track;
  };

  if (Processor && Generator) {
    const generator = new Generator({ kind: 'video' });
    const writer = generator.writable.getWriter();
    const reader = new Processor({ track: raw }).readable.getReader();
    let on = true;
    void (async () => {
      while (on) {
        const { value: frame, done } = await reader.read();
        if (done) break;
        let resized = false;
        try {
          if (!on) break;
          resized = paint(frame, frame.displayWidth, frame.displayHeight);
          const next = new VideoFrame(canvas as OffscreenCanvas, { timestamp: frame.timestamp });
          writer.write(next).catch(() => next.close());
        } finally { frame.close(); }
        if (resized) sized();
      }
    })().catch(() => undefined);
    return { track: answering(generator), stop: () => { on = false; void reader.cancel().catch(() => undefined); generator.stop(); } };
  }

  const video = Object.assign(document.createElement('video'), { muted: true, playsInline: true, srcObject: new MediaStream([raw]) as MediaStream | null });
  void video.play().catch(() => undefined);
  const [track] = (canvas as HTMLCanvasElement).captureStream().getVideoTracks();
  const timer = setInterval(() => { if (video.videoWidth && paint(video, video.videoWidth, video.videoHeight)) sized(); }, 1000 / DRAWN_FPS);
  return { track: answering(track), stop: () => { clearInterval(timer); video.srcObject = null; track.stop(); } };
}
