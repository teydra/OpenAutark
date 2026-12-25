// An Outlook message with no plain or HTML body may hold its text in compressed rich text
// (MS-OXRTFCP). A reference can overlap the dictionary position being filled.
// Owns: the 4 KiB dictionary and bounded decompression. Never: reads more than the packed stream.

import { check, large, part, u32, type Bytes } from './binary.ts';

// The specified first 207 bytes, including CR LF before the first paragraph.
const INITIAL = `{\\rtf1\\ansi\\mac\\deff0\\deftab720{\\fonttbl;}{\\f0\\fnil \\froman \\fswiss \\fmodern \\fscript \\fdecor MS Sans SerifSymbolArialTimes New RomanCourier{\\colortbl\\red0\\green0\\blue0\r\n\\par \\pard\\plain\\f0\\fs20\\b\\i\\u\\tab\\tx`;

export function expand(input: Bytes): Bytes {
  const size = u32(input, 4);
  if (size > 12 * 1024 * 1024) large();
  const data = part(input, 16, u32(input, 0) - 12);
  if (u32(input, 8) === 0x414c454d) return part(data, 0, size);
  check(u32(input, 8) === 0x75465a4c);
  const buffer = new Uint8Array(4096);
  buffer.set(new TextEncoder().encode(INITIAL));
  let write = INITIAL.length;
  const out = new Uint8Array(size);
  let length = 0;
  function emit(value: number) {
    check(length < size);
    out[length++] = value;
    buffer[write] = value;
    write = (write + 1) & 4095;
  }
  for (let p = 0; p < data.length && length < size;) {
    const flags = data[p++];
    for (let mask = 1; mask <= 128 && p < data.length && length < size; mask *= 2) {
      if (!(flags & mask)) emit(data[p++]);
      else {
        check(p + 2 <= data.length);
        const pair = data[p++] * 256 + data[p++];
        const from = pair >> 4;
        check(from !== write);
        for (let n = 0; n < (pair & 15) + 2; n++) emit(buffer[(from + n) & 4095]);
      }
    }
  }
  check(length === size);
  return out;
}
