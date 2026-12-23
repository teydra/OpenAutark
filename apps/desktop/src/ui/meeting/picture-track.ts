// The video tracks behind an agent's picture in a call: what this window may capture just then (whole, or an area of it), an
// image, or a video with its sound. Used by picture-page.ts.
// A track gives frames only when something changes, so an area and an image repeat their last frame twice a second: whoever
// joins later gets a picture too. A captured screen or window needs none of that, the browser refreshes it itself.
// Owns: those tracks and their end. Never: whom they go to, or what may be captured (main/picture-window.ts).

import type { PictureCrop, PictureOver } from '../../shared/model/call-picture.ts';
import { VIDEO_CAPS, type Outgoing } from '../chat/call/people-media.ts';

export interface PictureTrack {
  video: NonNullable<Outgoing['video']>;
  width: number;
  height: number;
  /** It has a sound of its own, playing into the node it was made with. */
  sounds: boolean;
  stop(): void;
}

/** Video files move: more frames than a shared screen, and rather a smaller picture than a slow one. */
const FILM = { width: 1280, height: Infinity, fps: 24, bitrate: 2_000_000 };
/** An image larger than this gains nothing: the call sends at most 1280 wide. */
const LARGEST = 1920;
const AGAIN_MS = 500;
/** A capture that gives no frame for this long is taken at the size its settings name. */
const FIRST_MS = 2_000;

type FrameWriter = MediaStreamTrack & { writable: WritableStream<VideoFrame> };
const { MediaStreamTrackProcessor: Processor, MediaStreamTrackGenerator: Generator } = globalThis as unknown as {
  MediaStreamTrackProcessor: new (init: { track: MediaStreamTrack }) => { readable: ReadableStream<VideoFrame> };
  MediaStreamTrackGenerator: new (init: { kind: 'video' }) => FrameWriter;
};
const even = (value: number): number => Math.max(0, Math.floor(value / 2) * 2);
const now = (): number => Math.round(performance.now() * 1000);

/** A track of our own frames; the last one again when nothing new came. */
function drawn(): { track: MediaStreamTrack; put(frame: VideoFrame): void; stop(): void } {
  const track = new Generator({ kind: 'video' });
  track.contentHint = 'detail';
  const writer = track.writable.getWriter();
  let last: VideoFrame | null = null;
  let at = 0;
  const send = (frame: VideoFrame): void => { at = performance.now(); writer.write(frame).catch(() => frame.close()); };
  const again = setInterval(() => { if (last && performance.now() - at > AGAIN_MS - 50) send(new VideoFrame(last, { timestamp: now() })); }, AGAIN_MS);
  return {
    track,
    put: (frame) => { last?.close(); last = frame.clone(); send(frame); },
    stop: () => { clearInterval(again); last?.close(); last = null; track.stop(); },
  };
}

const screenVideo = (track: MediaStreamTrack, width: number, height: number): PictureTrack['video'] => ({ kind: 'screen', track, size: { width, height } });

/** How large a captured track's picture is. Only a frame says it: for a window the settings name the largest size it may have. */
async function sizeOf(track: MediaStreamTrack): Promise<{ width: number; height: number }> {
  const look = track.clone();
  const reader = new Processor({ track: look }).readable.getReader();
  const late = setTimeout(() => void reader.cancel(), FIRST_MS);
  try {
    const { value: frame } = await reader.read();
    if (!frame) { const { width = 0, height = 0 } = track.getSettings(); return { width, height }; }
    const { displayWidth: width, displayHeight: height } = frame;
    frame.close();
    return { width, height };
  } finally { clearTimeout(late); look.stop(); }
}

/** What main lets this window capture now, cut to `crop`. */
export async function captured(crop: PictureCrop | null, gone: (why: PictureOver) => void): Promise<PictureTrack> {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: VIDEO_CAPS.screen.fps }, audio: false });
  const [track] = stream.getVideoTracks();
  track.addEventListener('ended', () => gone('closed')); // the shown window was closed; our own stop() says nothing
  const { width: full, height: high } = await sizeOf(track);
  if (!crop) return { video: screenVideo(track, full, high), width: full, height: high, sounds: false, stop: () => track.stop() };
  const out = drawn();
  const reader = new Processor({ track }).readable.getReader();
  const cut = (width: number, height: number) => {
    const x = even(crop.x * width);
    const y = even(crop.y * height);
    return { x, y, width: Math.max(2, even(Math.min(crop.width * width, width - x))), height: Math.max(2, even(Math.min(crop.height * height, height - y))) };
  };
  let on = true;
  void (async () => {
    while (on) {
      const { value: frame, done } = await reader.read();
      if (done || !frame) break;
      const visibleRect = cut(frame.displayWidth, frame.displayHeight);
      if (on) out.put(new VideoFrame(frame, { visibleRect, displayWidth: visibleRect.width, displayHeight: visibleRect.height, timestamp: now() }));
      frame.close();
    }
  })().catch(() => undefined);
  const { width, height } = cut(full, high);
  return { video: screenVideo(out.track, width, height), width, height, sounds: false, stop: () => { on = false; void reader.cancel().catch(() => undefined); track.stop(); out.stop(); } };
}

export async function still(url: string): Promise<PictureTrack> {
  const image = new Image();
  image.src = url;
  await image.decode().catch(() => { throw new Error('this image cannot be opened.'); });
  const fit = Math.min(1, LARGEST / Math.max(image.naturalWidth, image.naturalHeight, 1));
  const canvas = document.createElement('canvas');
  const width = canvas.width = Math.max(2, even(image.naturalWidth * fit));
  const height = canvas.height = Math.max(2, even(image.naturalHeight * fit));
  const pen = canvas.getContext('2d')!;
  pen.fillStyle = '#ffffff'; // behind a see-through image
  pen.fillRect(0, 0, width, height);
  pen.drawImage(image, 0, 0, width, height);
  const out = drawn();
  out.put(new VideoFrame(canvas, { timestamp: now() }));
  return { video: screenVideo(out.track, width, height), width, height, sounds: false, stop: out.stop };
}

/** A video from its start, its sound into `into`. */
export async function film(url: string, loop: boolean, ctx: AudioContext, into: AudioNode, gone: (why: PictureOver) => void): Promise<PictureTrack> {
  const element = document.createElement('video') as HTMLVideoElement & { captureStream(): MediaStream };
  element.loop = loop;
  element.src = url;
  await new Promise<void>((done, fail) => {
    element.addEventListener('loadeddata', () => done(), { once: true });
    element.addEventListener('error', () => fail(new Error(`this video cannot be played (${element.error?.message || 'its format is unknown here'}).`)), { once: true });
  });
  const { videoWidth: width, videoHeight: height } = element;
  if (!width) throw new Error('this file has no picture.');
  const sound = ctx.createMediaElementSource(element);
  sound.connect(into);
  const [track] = element.captureStream().getVideoTracks();
  track.contentHint = 'motion';
  element.addEventListener('ended', () => gone('played'));
  await element.play();
  return {
    video: { ...screenVideo(track, width, height), cap: FILM }, width, height, sounds: true,
    stop: () => { element.pause(); sound.disconnect(); track.stop(); element.removeAttribute('src'); element.load(); },
  };
}
