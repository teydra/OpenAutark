// Only a visible page asks for its pixels. The canvas is a scaled view of the stored area after turns and cropping.
// Owns: placement of a scan or photo and the fallback to a labelled thumbnail.
// Never: sends picture bytes outside the device.
import { check, checkpoint, fit, type Size } from './bounds.ts';
import { layout, orient, whole, type Layout } from './geometry.ts';
import type { Photo } from './heif.ts';
import { jpeg } from './jpeg.ts';
import { pixels } from './pixels.ts';
import type { Scan } from './tiff.ts';
import { video } from './video.ts';

export type Picture = { scan: Scan } | { full?: Photo; small?: Photo; blob: Blob };

export function display(page: Picture) {
  if ('scan' in page) return orient(layout(page.scan), page.scan.orientation);
  return (page.full ?? page.small)!.display;
}

function prepare(canvas: HTMLCanvasElement, shape: Layout, limit: number) {
  const target = fit(shape, limit);
  canvas.width = target.width;
  canvas.height = target.height;
  const context = canvas.getContext('2d');
  check(context);
  context.scale(target.width / shape.width, target.height / shape.height);
  context.transform(...shape.matrix);
  return context;
}

async function draw(context: CanvasRenderingContext2D, blob: Blob, dimensions: Size, signal: AbortSignal, x = 0, y = 0) {
  const bitmap = await createImageBitmap(blob);
  try {
    signal.throwIfAborted();
    context.drawImage(bitmap, ...whole(context.getTransform(), x, y, dimensions.width, dimensions.height));
  } finally { bitmap.close(); }
}

async function drawScan(context: CanvasRenderingContext2D, scan: Scan, limit: number, signal: AbortSignal) {
  if (scan.compression === 7) {
    const { blocks, tile, across, tables } = scan;
    const pause = checkpoint(signal);
    for (let i = 0; i < blocks.length; i++) {
      await pause();
      const x = (i % across) * tile.width, y = Math.floor(i / across) * tile.height;
      const frame = jpeg(blocks[i], tables);
      check(frame.width === tile.width && (frame.height === tile.height || frame.height === scan.height - y));
      await draw(context, frame.blob, frame, signal, x, y);
    }
    return;
  }
  const target = fit(scan, limit);
  const data = await pixels(scan, target, signal);
  signal.throwIfAborted();
  const image = new ImageData(data, target.width, target.height);
  if (scan.orientation === 1) {
    context.putImageData(image, 0, 0);
    return;
  }
  const temp = document.createElement('canvas');
  temp.width = target.width;
  temp.height = target.height;
  try {
    const source = temp.getContext('2d');
    check(source);
    source.putImageData(image, 0, 0);
    context.drawImage(temp, 0, 0, scan.width, scan.height);
  } finally { temp.width = temp.height = 0; }
}

export async function paint(canvas: HTMLCanvasElement, page: Picture, limit: number, signal: AbortSignal): Promise<boolean> {
  const shape = display(page);
  if ('scan' in page) {
    await drawScan(prepare(canvas, shape, limit), page.scan, limit, signal);
    return false;
  }
  const { full, small } = page;
  if (full) {
    try {
      if (full.still) await draw(prepare(canvas, shape, limit), full.still, full, signal);
      else {
        // Some browsers can open the container directly, with orientation already applied.
        try {
          check(full.width * full.height <= 16_000_000);
          await draw(prepare(canvas, layout(shape), limit), page.blob, shape, signal);
        } catch {
          signal.throwIfAborted();
          await video(full, prepare(canvas, shape, limit), signal);
        }
      }
      return false;
    } catch (error) {
      signal.throwIfAborted();
      if (!small) throw error;
    }
  }
  check(small?.still);
  await draw(prepare(canvas, small.display, limit), small.still, small, signal);
  return true;
}
