// PowerPoint keeps earlier saves in the same stream. Start with the last user edit and take the newest
// pointer for each id; only live slides in the presentation list count, in that list's order.
// Owns: the slide outline and text in each slide's own drawing. Never: scans stray records for deleted text.

import { deckOf, plainSlide, SLIDE_LIMITS, type Deck, type Slide } from '../slides/model.ts';
import { check, large, locked, narrow, part, u16, u32, wide, type Bytes } from './binary.ts';
import { stream, type Storage } from './cfb.ts';

interface Atom { data: Bytes; type: number; instance: number; container: boolean }
function atom(bytes: Bytes, p: number): Atom {
  const head = u16(bytes, p);
  return { type: u16(bytes, p + 2), instance: head >> 4, container: (head & 15) === 15, data: part(bytes, p + 8, u32(bytes, p + 4)) };
}

function directory(file: Bytes, current: Bytes) {
  if (u32(current, 12) === 0xf3d1c4df) locked();
  let at = u32(current, 16);
  let doc = 0;
  let left = SLIDE_LIMITS.nodes;
  const refs = new Map<number, number>();
  while (at) {
    const edit = atom(file, at);
    check(edit.type === 4085);
    if (edit.data.length >= 32 && u32(edit.data, 28)) locked();
    if (!doc) doc = u32(edit.data, 16);
    const list = atom(file, u32(edit.data, 12));
    check(list.type === 6002 || list.type === 6001);
    for (let p = 0; p < list.data.length;) {
      const header = u32(list.data, p);
      p += 4;
      const count = header >>> 20;
      const start = header & 0xfffff;
      if ((left -= count + 1) < 0) large();
      for (let i = 0; i < count; i++, p += 4) {
        const offset = u32(list.data, p);
        if (!refs.has(start + i)) refs.set(start + i, offset);
      }
    }
    const previous = u32(edit.data, 8);
    check(previous < at);
    at = previous;
  }
  const position = refs.get(doc);
  check(position !== undefined);
  return { position, refs };
}

export function readPpt(root: Storage): Deck {
  const file = stream(root, 'PowerPoint Document');
  check(file);
  const current = stream(root, 'Current User');
  const { position, refs } = current ? directory(file, current) : { position: 0, refs: new Map<number, number>() };
  const doc = atom(file, position);
  check(doc.type === 1000);
  let nodes = 0;
  let letters = 0;
  let lines = 0;
  const slides: Slide[] = [];
  const byId = new Map<number, Slide>();
  function* children(bytes: Bytes): Generator<Atom> {
    for (let p = 0; p < bytes.length;) {
      if (++nodes > SLIDE_LIMITS.nodes) large();
      const record = atom(bytes, p);
      p += 8 + record.data.length;
      yield record;
    }
  }

  function add(record: Atom, slide: Slide, notes: boolean) {
    if (record.type !== 4000 && record.type !== 4008) return;
    if ((letters += record.data.length) > 16_000_000) large();
    if (record.data.length > SLIDE_LIMITS.letters * 2) large();
    const text = record.type === 4000 ? wide(record.data) : narrow(record.data);
    const target = notes ? slide.notes : slide.words;
    for (const line of text.split(/[\r\n\v]/)) {
      if (!line.trim()) continue;
      if (++lines > 100_000 || target.length >= 5000) large();
      target.push(line);
    }
  }

  function drawing(bytes: Bytes, slide: Slide, notes = false, depth = 0) {
    if (depth > SLIDE_LIMITS.depth) large();
    for (const one of children(bytes)) {
      if (one.type === 0xf00d || one.container) drawing(one.data, slide, notes, depth + 1);
      else add(one, slide, notes);
    }
  }

  let outline: Bytes | undefined;
  let notes: Bytes | undefined;
  for (const list of children(doc.data)) {
    if (list.type !== 4080) continue;
    if (list.instance === 0) outline = list.data;
    if (list.instance === 2) notes = list.data;
  }
  check(outline);
  const pictures = !!stream(root, 'Pictures')?.length;
  let slide: Slide | undefined;
  const locations: number[] = [];
  let more = 0;
  for (const record of children(outline)) {
    if (record.type === 1011) {
      if (slides.length >= SLIDE_LIMITS.slides) { more++; slide = undefined; continue; }
      slide = plainSlide(slides.length + 1, []);
      slide.left = pictures || !current;
      slides.push(slide);
      locations.push(u32(record.data, 0));
      byId.set(u32(record.data, 12), slide);
    } else if (slide) add(record, slide, false);
  }
  check(slides.length);
  for (const one of slides) {
    const where = refs.get(locations[one.number - 1]);
    if (where === undefined) { one.left = true; continue; }
    const saved = atom(file, where);
    check(saved.type === 1006);
    drawing(saved.data, one);
    if (!one.words.length) one.left = true;
  }
  if (notes) for (const one of children(notes)) {
    if (one.type === 1011) {
      slide = undefined;
      const where = refs.get(u32(one.data, 0));
      if (where === undefined) continue;
      const saved = atom(file, where);
      if (saved.type !== 1008) continue;
      for (const child of children(saved.data)) if (child.type === 1009) {
        slide = byId.get(u32(child.data, 0));
        break;
      }
      if (slide) drawing(saved.data, slide, true);
    } else if (slide) add(one, slide, true);
  }
  return { ...deckOf(slides), more };
}
