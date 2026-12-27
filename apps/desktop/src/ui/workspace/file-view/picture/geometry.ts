// The same turns, flips and shifts place both the tiles of a photo and the rows of a scan.
// Owns: the transform from stored pixels to visible pixels, in the order specified by the file, and where the tiles of a picture meet and end.
// Never: allocates an image.
import { check, size, type Size } from './bounds.ts';

type Matrix = [number, number, number, number, number, number];
export interface Layout extends Size { matrix: Matrix }

export function layout({ width, height }: Size): Layout {
  return { width, height, matrix: [1, 0, 0, 1, 0, 0] };
}

function apply({ matrix: [a, b, c, d, e, f] }: Layout, [i, j, k, l, x, y]: Matrix, dimensions: Size): Layout {
  return { ...dimensions, matrix: [
    i * a + k * b, j * a + l * b, i * c + k * d, j * c + l * d,
    i * e + k * f + x, j * e + l * f + y,
  ] };
}

export function orient(image: Layout, number: number): Layout {
  const { width: w, height: h } = image;
  const matrices: Matrix[] = [
    [1, 0, 0, 1, 0, 0], [-1, 0, 0, 1, w, 0], [-1, 0, 0, -1, w, h], [1, 0, 0, -1, 0, h],
    [0, 1, 1, 0, 0, 0], [0, 1, -1, 0, h, 0], [0, -1, -1, 0, h, w], [0, -1, 1, 0, 0, w],
  ];
  return apply(image, matrices[number - 1], number >= 5 ? { width: h, height: w } : { width: w, height: h });
}

export function crop(image: Layout, w: number, h: number, dx: number, dy: number): Layout {
  const x = Math.round((image.width - w) / 2 + dx), y = Math.round((image.height - h) / 2 + dy);
  const dimensions = size(Math.round(w), Math.round(h));
  check(x >= 0 && y >= 0 && x + dimensions.width <= image.width && y + dimensions.height <= image.height);
  return apply(image, [1, 0, 0, 1, -x, -y], dimensions);
}

// Edges on whole pixels of the canvas. The turn is always a quarter, so each side follows one axis.
function whole({ a, b, c, d, e, f }: Pick<DOMMatrix, 'a' | 'b' | 'c' | 'd' | 'e' | 'f'>, x: number, y: number, width: number, height: number): [number, number, number, number] {
  const near = (at: number, scale: number, shift: number) => (Math.round(at * scale + shift) - shift) / scale;
  const across = (at: number) => a ? near(at, a, e) : near(at, b, f);
  const down = (at: number) => d ? near(at, d, f) : near(at, c, e);
  const left = across(x), top = down(y);
  return [left, top, across(x + width) - left, down(y + height) - top];
}

/** Draws one tile of a picture; `shown` is the size the image itself has. An edge inside a pixel is drawn half through, and the
 *  background would show as a fine line between two tiles, so every edge goes to a whole pixel. The last tiles reach past the
 *  picture with a black filling. It is cut off first, or the moved edge would bring half a pixel of it in as a dark line. */
export function lay(context: CanvasRenderingContext2D, image: CanvasImageSource, shown: Size, x: number, y: number, tile: Size, picture: Size) {
  const width = Math.min(tile.width, picture.width - x), height = Math.min(tile.height, picture.height - y);
  context.drawImage(image, 0, 0, shown.width * width / tile.width, shown.height * height / tile.height,
    ...whole(context.getTransform(), x, y, width, height));
}
