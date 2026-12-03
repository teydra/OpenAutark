// Writes the film-grain tiles used by <Backdrop> (public/textures/grain-*.png).
// A raster tile instead of an SVG filter, because Remotion's in-browser renderer draws only raster backgrounds.
// Deterministic (fixed seed), so running it again gives the same files. Run: node scripts/make-grain.mjs
import {deflateSync} from 'node:zlib';
import {mkdirSync, writeFileSync} from 'node:fs';

const SIZE = 256;
const crcTable = Array.from({length: 256}, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
const tile = (rgb, seed) => {
  let s = seed >>> 0;
  const rand = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const rows = [];
  for (let y = 0; y < SIZE; y++) {
    const row = Buffer.alloc(1 + SIZE * 4); // filter byte 0, then RGBA
    for (let x = 0; x < SIZE; x++) {
      const a = Math.round(Math.pow(rand(), 2.2) * 255); // mostly faint specks, a few stronger ones
      row.set([rgb[0], rgb[1], rgb[2], a], 1 + x * 4);
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows), {level: 9})),
    chunk('IEND', Buffer.alloc(0)),
  ]);
};

const out = new URL('../public/textures/', import.meta.url);
mkdirSync(out, {recursive: true});
writeFileSync(new URL('grain-ink.png', out), tile([11, 11, 12], 7)); // for paper backgrounds
writeFileSync(new URL('grain-moon.png', out), tile([236, 234, 228], 11)); // for night backgrounds
console.log('grain tiles written to public/textures/');