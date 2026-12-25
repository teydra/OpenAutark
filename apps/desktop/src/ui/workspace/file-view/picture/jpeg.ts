// A JPEG can be a whole photo, a small preview or a tile with its tables stored separately.
// Owns: locating the frame header, rejecting overlarge frames and joining the tables to the image.
// Never: decodes JPEG itself.
import { check, size, type Bytes } from './bounds.ts';

function body(bytes: Bytes) {
  check(bytes[0] === 255 && bytes[1] === 216);
  return bytes.subarray(2);
}

export function jpeg(bytes: Bytes, tables?: Bytes) {
  const data = body(bytes);
  let i = 0;
  while (i < data.length && i <= 2_000_000) {
    check(data[i++] === 255);
    while (i < data.length && data[i] === 255) i++;
    const marker = data[i++];
    const n = data[i] * 256 + data[i + 1];
    check(n >= 2 && i + n <= data.length);
    if (marker >= 192 && marker <= 194) {
      check(n >= 8);
      const frame = size(data[i + 5] * 256 + data[i + 6], data[i + 3] * 256 + data[i + 4]);
      check(frame.width * frame.height <= 20_000_000, 'The picture is too large to show here.');
      const parts = [bytes];
      if (tables) {
        body(tables);
        check(tables.at(-2) === 255 && tables.at(-1) === 217);
        parts.splice(0, 1, tables.subarray(0, -2), data);
      }
      return { ...frame, blob: new Blob(parts, { type: 'image/jpeg' }) };
    }
    i += n;
  }
  check(false);
}
