// A picture from the phone (the WebView's own, or the screen's from screencap -p) as numbers: what was drawn, not what the page believes.
// Owns: reading the PNG, and what a part of it holds. Never: what must stand there (the proof says that).

import { inflateSync } from 'node:zlib';

/** Width, height and a reader of one point's [red, green, blue]. Android writes 8 bits a channel, with or without alpha, not interlaced. */
export function readPng(file) {
  if (file.length < 33 || file.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  const width = file.readUInt32BE(16), height = file.readUInt32BE(20), [depth, kind, , , interlaced] = file.subarray(24, 29);
  const step = { 2: 3, 6: 4 }[kind];
  if (depth !== 8 || !step || interlaced) throw new Error(`a PNG of another kind: ${depth} bits, colour type ${kind}, interlaced ${interlaced}`);
  const parts = [];
  for (let at = 8; at + 8 <= file.length;) {
    const size = file.readUInt32BE(at), name = file.toString('latin1', at + 4, at + 8);
    if (name === 'IDAT') parts.push(file.subarray(at + 8, at + 8 + size));
    if (name === 'IEND') break;
    at += size + 12;
  }
  const raw = inflateSync(Buffer.concat(parts)), line = width * step, data = Buffer.alloc(line * height);
  for (let y = 0; y < height; y += 1) {
    const from = y * (line + 1), filter = raw[from], to = y * line;
    for (let x = 0; x < line; x += 1) {
      const left = x >= step ? data[to + x - step] : 0, up = y ? data[to - line + x] : 0, corner = y && x >= step ? data[to - line + x - step] : 0;
      let add = 0;
      if (filter === 1) add = left;
      else if (filter === 2) add = up;
      else if (filter === 3) add = (left + up) >> 1;
      else if (filter === 4) { const p = left + up - corner, a = Math.abs(p - left), b = Math.abs(p - up), c = Math.abs(p - corner); add = a <= b && a <= c ? left : b <= c ? up : corner; }
      data[to + x] = raw[from + 1 + x] + add;
    }
  }
  return { width, height, at: (x, y) => { const i = y * line + x * step; return [data[i], data[i + 1], data[i + 2]]; } };
}

/** The share (0 to 1) of a box's points that have this colour, `near` steps per channel forgiven. The box in the picture's own points. */
export function share(picture, { left, top, right, bottom }, colour, near = 12) {
  let all = 0, same = 0;
  for (let y = Math.max(0, Math.ceil(top)); y < Math.min(picture.height, Math.floor(bottom)); y += 1) {
    for (let x = Math.max(0, Math.ceil(left)); x < Math.min(picture.width, Math.floor(right)); x += 1) {
      all += 1;
      if (picture.at(x, y).every((value, i) => Math.abs(value - colour[i]) <= near)) same += 1;
    }
  }
  return all ? same / all : 0;
}
