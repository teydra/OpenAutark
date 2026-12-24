// The same turns, flips and shifts place both the tiles of a photo and the rows of a scan.
// Owns: the transform from stored pixels to visible pixels, in the order specified by the file.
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
