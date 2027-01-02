// Several people's pictures as one 1280×720 picture (28.12.2026): an outside meeting takes one camera from a whole call, and
// a call takes one picture from an outside meeting. Both ends of that bridge mix with this: the service's hidden page
// (preload/meeting-page.ts: who is seen there) and the bridge page (ui/meeting/bridge-page.ts: who is seen in the call).
// A shared screen, or a picture far larger than the others, stands large with the rest beside it; else all are equal.
// Owns: the tiles, their places and the mixed track. Sends frames only while somebody is seen. Never: reads anything outside
// itself – Electron sends this one function into the service's page as text (preload/meeting.ts) – or decides who is shown.

/** What this needs of a page's video track (`shared` has no page types; both callers fill in their MediaStreamTrack). */
interface VideoTrack { readonly readyState: string; clone(): VideoTrack; stop(): void }

export interface MixedPicture<T> {
  /** `large`: a shared screen. `shown`: still there although no new frame came (a still slide); without it a picture that stopped is taken out. */
  about?: { name?: string; large?: boolean; shown?: () => boolean };
  track: T;
}

export interface PictureMix<T> {
  readonly track: T;
  /** Another track under the same key takes the place of the one before it. */
  put(key: string, picture: MixedPicture<T>): void;
  remove(key: string): void;
  keys(): string[];
  /** One line under the pictures. */
  say(line: string): void;
  /** Somebody is seen now. */
  live(): boolean;
  /** Sends the next frame if one is due: 30 a second of one picture, 15 of several. The page calls it every MIX_MS. */
  tick(): void;
}

export const MIX_MS = 16; // far more often than a frame is due: a camera's own beat comes through

/** Leaves the maker of a mix in the page's window: what runs there as text cannot import it. */
export function pictureMix<T extends VideoTrack>(): () => PictureMix<T> {
  interface Frame { readonly displayWidth: number; readonly displayHeight: number; close(): void }
  interface Pen {
    font: string; fillStyle: string; textBaseline: string;
    drawImage(from: Canvas | Frame, x: number, y: number, width: number, height: number): void;
    fillRect(x: number, y: number, width: number, height: number): void;
    fillText(text: string, x: number, y: number, most?: number): void;
    measureText(text: string): { width: number };
  }
  interface Canvas { width: number; height: number; getContext(kind: '2d', how: { willReadFrequently: boolean }): Pen | null }
  interface Page {
    MediaStreamTrackProcessor: new (init: { track: VideoTrack; maxBufferSize?: number }) => { readable: { getReader(): { read(): Promise<{ value?: Frame; done: boolean }>; cancel(): Promise<void> } } };
    MediaStreamTrackGenerator: new (init: { kind: 'video' }) => T & { writable: { getWriter(): { write(frame: Frame): Promise<void> } } };
    OffscreenCanvas: new (width: number, height: number) => Canvas;
    VideoFrame: new (from: Canvas, init: { timestamp: number }) => Frame;
    performance: { now(): number };
  }
  interface Tile { track: T; about: NonNullable<MixedPicture<T>['about']>; canvas: Canvas; at: number; stop(): void }
  const WIDTH = 1280;
  const HEIGHT = 720;
  const ONE_MS = 33; // one picture as fluent as a camera sends it (CAMERA_LARGE)
  const MORE_MS = 66; // in a larger call nobody's camera sends more (VIDEO_CAPS), and each mixed frame costs more
  const EARLY = 0.8; // frames never come exactly on time
  const REPEAT_MS = 500; // a still picture is sent again, so that who comes later sees it too
  const STOPPED_MS = 4_000;
  const GAP = 8;
  const MOST = 16;
  const FONT = 'px system-ui, sans-serif';
  // In plain memory: on a graphics chip each picture taken from a canvas stayed there, 600 MB more in 20 seconds (2 Jan 2027).
  const PLAIN = { willReadFrequently: true };

  const make = (): PictureMix<T> => {
    const { MediaStreamTrackProcessor: Processor, MediaStreamTrackGenerator: Generator, OffscreenCanvas, VideoFrame, performance } = globalThis as unknown as Page;
    const out = new Generator({ kind: 'video' });
    const writer = out.writable.getWriter();
    const canvas = new OffscreenCanvas(WIDTH, HEIGHT);
    const pen = canvas.getContext('2d', PLAIN)!;
    const tiles = new Map<string, Tile>();
    let line = '';
    let fresh = true;
    let sent = 0;

    const seen = (): Tile[] => {
      const now = performance.now();
      return [...tiles.values()].filter((tile) => tile.at > 0 && tile.track.readyState === 'live' && (now - tile.at < STOPPED_MS || tile.about.shown?.())).slice(0, MOST);
    };

    const draw = (tile: Tile, x: number, y: number, width: number, height: number): void => {
      const by = Math.min(width / tile.canvas.width, height / tile.canvas.height);
      const [wide, high] = [tile.canvas.width * by, tile.canvas.height * by];
      const [left, top] = [x + (width - wide) / 2, y + (height - high) / 2];
      pen.drawImage(tile.canvas, left, top, wide, high);
      const { name } = tile.about;
      if (!name) return;
      pen.font = `600 20${FONT}`;
      const room = Math.min(wide - 16, pen.measureText(name).width + 20);
      pen.fillStyle = 'rgba(0, 0, 0, 0.6)';
      pen.fillRect(left + 8, top + high - 38, room, 30);
      pen.fillStyle = '#ffffff';
      pen.fillText(name, left + 18, top + high - 23, Math.max(1, room - 20));
    };

    const paint = (all: Tile[]): void => {
      pen.fillStyle = '#16181d';
      pen.fillRect(0, 0, WIDTH, HEIGHT);
      pen.textBaseline = 'middle';
      const high = HEIGHT - (line ? 40 : 0);
      if (line) {
        pen.font = `22${FONT}`;
        pen.fillStyle = '#c3cad6';
        pen.fillText(line, 16, HEIGHT - 20, WIDTH - 32);
      }
      const area = (tile: Tile): number => tile.canvas.width * tile.canvas.height;
      const [first, second] = [...all].sort((a, b) => Number(!!b.about.large) - Number(!!a.about.large) || area(b) - area(a));
      if (second && (first.about.large || area(first) >= area(second) * 3)) {
        const rest = all.filter((tile) => tile !== first);
        const step = Math.min(180, high / rest.length);
        draw(first, 0, 0, WIDTH - 256 - GAP, high);
        for (const [at, tile] of rest.entries()) draw(tile, WIDTH - 256, at * step, 256, step - GAP);
        return;
      }
      const columns = Math.ceil(Math.sqrt(all.length));
      const rows = Math.ceil(all.length / columns);
      const [width, height] = [(WIDTH - GAP * (columns - 1)) / columns, (high - GAP * (rows - 1)) / rows];
      for (const [at, tile] of all.entries()) draw(tile, (at % columns) * (width + GAP), Math.floor(at / columns) * (height + GAP), width, height);
    };

    let count = 0;
    const tick = (): void => {
      const all = seen();
      if (all.length !== count) { count = all.length; fresh = true; }
      const now = performance.now();
      if (!all.length || now - sent < (!fresh ? REPEAT_MS : EARLY * (all.length > 1 ? MORE_MS : ONE_MS))) return;
      if (fresh) paint(all);
      fresh = false;
      sent = now;
      const frame = new VideoFrame(canvas, { timestamp: Math.round(now * 1000) });
      writer.write(frame).catch(() => frame.close());
    };

    const remove = (key: string): void => { tiles.get(key)?.stop(); if (tiles.delete(key)) fresh = true; };
    return {
      track: out,
      put: (key, { track, about = {} }) => {
        const last = tiles.get(key);
        if (last?.track === track) { if (last.about.name !== about.name || last.about.large !== about.large) fresh = true; last.about = about; return; }
        remove(key);
        const mine = track.clone(); // the page's own use of the track stays as it is
        const reader = new Processor({ track: mine, maxBufferSize: 1 }).readable.getReader();
        const tile: Tile = { track, about, canvas: new OffscreenCanvas(2, 2), at: 0, stop: () => { void reader.cancel().catch(() => undefined); mine.stop(); } };
        tiles.set(key, tile);
        void (async () => {
          for (;;) {
            const { value: frame, done } = await reader.read();
            if (done || !frame) return;
            const now = performance.now();
            if (now - tile.at >= ONE_MS * EARLY && frame.displayWidth) {
              const by = Math.min(1, WIDTH / frame.displayWidth, HEIGHT / frame.displayHeight);
              const [width, height] = [Math.max(2, Math.round(frame.displayWidth * by)), Math.max(2, Math.round(frame.displayHeight * by))];
              if (tile.canvas.width !== width || tile.canvas.height !== height) { tile.canvas.width = width; tile.canvas.height = height; }
              tile.canvas.getContext('2d', PLAIN)!.drawImage(frame, 0, 0, width, height);
              tile.at = now;
              fresh = true;
            }
            frame.close(); // at once: a decoder waits for its frames
          }
        })().catch(() => undefined);
      },
      remove,
      keys: () => [...tiles.keys()],
      say: (next) => { if (next !== line) { line = next; fresh = true; } },
      live: () => seen().length > 0,
      tick,
    };
  };
  Object.assign(globalThis, { autarkMix: make });
  return make;
}
