// A tile's hvcC is the WebCodecs description; the length-prefixed HEVC access unit goes in unchanged.
// Owns: device capability check and a bounded queue of independently decodable key frames.
// Never: assumes a decoder because the browser has VideoDecoder, or retains a frame after drawing it.
import { check, type Size } from './bounds.ts';
import { lay } from './geometry.ts';
import { codec, type Photo } from './heif.ts';

const unavailable = 'This device cannot open this kind of photo.';

// On Android a frame only points into the decoder's buffer, and the canvas would draw it later, when another tile may be there.
// Reading one pixel of the tile makes it draw now. The place is in canvas pixels, so it goes through the turn and scale.
function settle(context: CanvasRenderingContext2D, x: number, y: number) {
  const { width, height } = context.canvas, at = context.getTransform().transformPoint({ x, y });
  const inside = (value: number, size: number) => Math.min(size - 1, Math.max(0, Math.floor(value)));
  context.getImageData(inside(at.x, width), inside(at.y, height), 1, 1);
}

// The last tiles are cut to the picture. Safari draws all of a frame, whatever part is asked for (WebKit bug 260459), and would
// press the black filling into the picture. So such a tile goes whole onto a canvas that ends where the picture ends.
function cut(edge: HTMLCanvasElement, frame: VideoFrame, tile: Size, { width, height }: Size) {
  edge.width = width;
  edge.height = height;
  const context = edge.getContext('2d');
  check(context, unavailable);
  context.drawImage(frame, 0, 0, tile.width, tile.height);
  settle(context, width / 2, height / 2);
  return edge;
}

export async function video(photo: Photo, context: CanvasRenderingContext2D, signal: AbortSignal) {
  check(typeof VideoDecoder !== 'undefined', unavailable);
  const { columns, tiles } = photo;
  const seen = new Set<number>();
  let failure: unknown;
  let decoder: VideoDecoder | undefined;
  let edge: HTMLCanvasElement | undefined;
  const close = () => { if (decoder && decoder.state !== 'closed') decoder.close(); };
  const output = (frame: VideoFrame) => {
    try {
      const i = frame.timestamp, tile = tiles[i];
      check(tile && !seen.has(i) && !signal.aborted);
      const { width, height } = tile;
      const x = (i % columns) * width, y = Math.floor(i / columns) * height;
      if (x + width > photo.width || y + height > photo.height) {
        const part = { width: Math.min(width, photo.width - x), height: Math.min(height, photo.height - y) };
        edge ??= document.createElement('canvas');
        lay(context, cut(edge, frame, tile, part), part, x, y, part, photo);
      } else lay(context, frame, { width: frame.displayWidth, height: frame.displayHeight }, x, y, tile, photo);
      settle(context, x + width / 2, y + height / 2);
      seen.add(i);
    } catch (error) { failure = error; }
    finally { frame.close(); }
  };
  signal.throwIfAborted();
  signal.addEventListener('abort', close);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    let groups = 0;
    for (let i = 0; i < tiles.length;) {
      const { description, width, height } = tiles[i];
      check(++groups <= 64, unavailable);
      const config = { codec: codec(description), codedWidth: width, codedHeight: height, description };
      const support = await VideoDecoder.isConfigSupported(config);
      signal.throwIfAborted();
      check(support.supported, unavailable);
      decoder = new VideoDecoder({ output, error(error) { failure = error; } });
      decoder.configure(config);
      // Flush before changing description and at small intervals, even when the device buffers output.
      const batch = Math.max(1, Math.min(6, Math.floor(4_000_000 / (width * height))));
      while (i < tiles.length && tiles[i].description === description) {
        for (let n = 0; n < batch && i < tiles.length && tiles[i].description === description; n++, i++) {
          decoder.decode(new EncodedVideoChunk({ type: 'key', timestamp: i, data: tiles[i].data }));
        }
        timer = setTimeout(close, 8000);
        await decoder.flush();
        clearTimeout(timer);
        signal.throwIfAborted();
        check(!failure && seen.size === i, unavailable);
      }
      close();
    }
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', close);
    close();
    if (edge) edge.width = edge.height = 0;
  }
}
