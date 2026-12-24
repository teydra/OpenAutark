// A docx (docm, dotx, dotm) into the model of a flowing document (model.ts): a zip whose main part holds the text, with styles,
// lists, notes, headers and pictures in parts of their own. First the text is read from start to end, because lists and notes
// count along it; then what stands around it; pictures and charts last.
// Owns: which part is read when, sections with their headers, and the notes' numbers. Never: reads a paragraph (body.ts).

import { CannotShow } from '../../view-file.ts';
import { Zip } from '../../unzip.ts';
import { addText, isEmpty, newDocument, paragraph, paragraphsOf, WORD_LIMITS, wordsOf, type Block, type FlowDocument, type Note } from '../model.ts';
import { formatNumber } from '../numbers.ts';
import { newFlow, PLAIN, TextStory } from './body.ts';
import { numberStyle, readNumbering } from './numbering.ts';
import { openPart, pictures, sidePart, type OpenPart } from './parts.ts';
import type { Shared } from './story.ts';
import { readStyles } from './styles.ts';
import { readTheme } from './theme.ts';
import { at, elems, kid, points, rootOf, toggle, treesIn, val, type Elem } from './xml-tree.ts';

/** What headers, footers and notes may take besides the text itself. */
const AROUND = { blocks: 10_000, cells: 20_000 };
/** So long the reader works before the page may draw again. */
const SLICE_MS = 80;

export async function readDocx(bytes: Uint8Array<ArrayBuffer>): Promise<FlowDocument> {
  const zip = new Zip(bytes);
  const main = await openPart(zip, await zip.main('word/document.xml'));
  if (!main || !/<w:body[\s/>]/.test(main.xml)) throw new CannotShow('The file is damaged.');
  const beside = async (kind: string): Promise<OpenPart | undefined> => {
    const folder = main.name.slice(0, main.name.lastIndexOf('/') + 1);
    return sidePart(zip, main.byKind.get(kind) ?? `${folder}${kind}.xml`);
  };
  const theme = readTheme(rootOf((await beside('theme'))?.xml));
  const settings = rootOf((await beside('settings'))?.xml);
  const doc = newDocument();
  const notes = notesOf(doc, settings);
  const shared: Shared = {
    zip, theme, doc, styles: readStyles(rootOf((await beside('styles'))?.xml), theme), numbering: readNumbering(rootOf((await beside('numbering'))?.xml), theme),
    left: { blocks: WORD_LIMITS.blocks, cells: WORD_LIMITS.cells }, made: 0, note: notes.note, picture: pictures(zip), later: [],
  };
  const firstSection = main.xml.indexOf('<w:sectPr');
  doc.width = firstSection < 0 ? undefined : textWidth(rootOf(main.xml.slice(firstSection, firstSection + 20_000)));

  const sections = await readText(main, shared);
  const { cut } = doc; // what stands around the text is read all the same
  doc.cut = undefined;
  shared.left = { ...AROUND };
  await readMargins(sections, toggle(settings, 'w:evenAndOddHeaders') === true, main, shared);
  for (const kind of ['foot', 'end', 'comment'] as const) await readNotes(kind, await beside(kind === 'comment' ? 'comments' : `${kind}notes`), notes.places, shared);
  if (cut) doc.cut = true;
  for (const task of shared.later) await task().catch(() => undefined);
  if (isEmpty(doc.header)) doc.header = [];
  if (isEmpty(doc.footer)) doc.footer = [];
  return doc;
}

const pause = (): Promise<void> => new Promise((done) => { setTimeout(done, 0); });

/** The text itself; returns the sections, whose properties stand at their end. */
async function readText(main: OpenPart, shared: Shared): Promise<Elem[]> {
  const story = new TextStory(shared, main);
  const flow = newFlow();
  const sections: Elem[] = [];
  const flowing = new Set<Block>(); // ends of sections whose next one goes on in the same page
  let end: Block | undefined;
  const section = (properties: Elem): void => {
    if (end && val(properties, 'w:type') === 'continuous') flowing.add(end);
    end = undefined;
    sections.push(properties);
  };
  let since = performance.now();
  for (const one of treesIn(main.xml, 'w:body')) {
    if (one.name === 'w:sectPr') { section(one); continue; }
    story.block(one, flow, PLAIN);
    if (shared.doc.cut) break;
    const properties = one.name === 'w:p' ? kid(kid(one, 'w:pPr'), 'w:sectPr') : undefined;
    if (properties) {
      section(properties);
      end = { kind: 'page' };
      flow.out.push(end);
      flow.last = undefined;
    }
    if (performance.now() - since > SLICE_MS) { await pause(); since = performance.now(); }
  }
  story.end(flow);
  const blocks = flow.out.filter((block) => !flowing.has(block));
  while (blocks.length && blocks[blocks.length - 1].kind === 'page') blocks.pop();
  shared.doc.blocks = blocks;
  return sections;
}

function textWidth(section: Elem): number | undefined {
  const side = (name: string): number => Math.abs(points(at(kid(section, 'w:pgMar'), name)) ?? 72);
  const page = points(at(kid(section, 'w:pgSz'), 'w:w'));
  const width = page === undefined ? 0 : page - side('w:left') - side('w:right');
  return width > 50 && width < 3_000 ? width : undefined;
}

/** Headers and footers: the first page's stand above and below the text, what only other pages carry comes once at the end. */
async function readMargins(sections: Elem[], evenPages: boolean, main: OpenPart, shared: Shared): Promise<void> {
  const { doc } = shared;
  const read = async (target: string | undefined): Promise<Block[]> => {
    const part = await sidePart(shared.zip, target);
    return part ? new TextStory(shared, part).inner(rootOf(part.xml), { ...PLAIN, margin: true }) : [];
  };
  const words = (blocks: Block[]): string => [...paragraphsOf(blocks)].map(wordsOf).join('\n').trim();
  const known = new Set<string>();
  const targets = new Set<string>();
  for (const [index, section] of sections.slice(0, 200).entries()) {
    const ownFirst = toggle(section, 'w:titlePg') === true;
    for (const side of ['header', 'footer'] as const) {
      const named = (type: string): string | undefined => { // some programs write "odd" for the usual one
        const typeOf = (one: Elem): string => { const said = at(one, 'w:type'); return said === 'first' || said === 'even' ? said : 'default'; };
        for (const one of elems(section, `w:${side}Reference`)) if (typeOf(one) === type) return main.files.get(at(one, 'r:id') ?? '');
        return undefined;
      };
      const first = index === 0 ? named(ownFirst ? 'first' : 'default') : undefined;
      if (first) { targets.add(first); doc[side] = await read(first); known.add(words(doc[side])); }
      for (const type of ['default', 'first', 'even']) {
        const target = (type === 'first' && !ownFirst) || (type === 'even' && !evenPages) ? undefined : named(type);
        if (!target || targets.has(target)) continue;
        targets.add(target);
        const blocks = await read(target);
        const text = words(blocks);
        if (text && !known.has(text)) { known.add(text); doc.elsewhere.push(...blocks); }
      }
    }
  }
}

/** Notes get their place and number when the text refers to them; what they say is read after it. */
function notesOf(doc: FlowDocument, settings: Elem): { note: Shared['note']; places: Map<string, number> } {
  const places = new Map<string, number>();
  const counts = { foot: 0, end: 0, comment: 0 };
  const styles = { foot: numberStyle(val(kid(settings, 'w:footnotePr'), 'w:numFmt')) ?? 'decimal', end: numberStyle(val(kid(settings, 'w:endnotePr'), 'w:numFmt')) ?? 'roman', comment: 'decimal' } as const;
  const note = (kind: Note['kind'], id: string, mark?: string): number => {
    const known = places.get(`${kind} ${id}`);
    if (known !== undefined) return known;
    if (doc.notes.length >= WORD_LIMITS.notes) { doc.cut = true; return doc.notes.length - 1; }
    places.set(`${kind} ${id}`, doc.notes.length);
    return doc.notes.push({ kind, mark: mark ?? formatNumber(++counts[kind], styles[kind]), blocks: [] }) - 1;
  };
  return { note, places };
}

async function readNotes(kind: Note['kind'], part: OpenPart | undefined, places: Map<string, number>, shared: Shared): Promise<void> {
  if (!part) return;
  const story = new TextStory(shared, part);
  for (const one of treesIn(part.xml, kind === 'comment' ? 'w:comments' : `w:${kind}notes`)) {
    const place = places.get(`${kind} ${at(one, 'w:id') ?? ''}`);
    if (place === undefined) continue; // the line above the notes, or a note nothing refers to any more
    const blocks = story.inner(one, PLAIN);
    const lead = blocks[0]?.kind === 'paragraph' ? blocks[0].inlines[0] : undefined;
    if (lead?.kind === 'text') lead.text = lead.text.trimStart(); // the gap after its number, which the page draws itself
    const author = kind === 'comment' ? at(one, 'w:author')?.trim() : undefined;
    if (author) {
      const start = blocks[0]?.kind === 'paragraph' ? blocks[0] : paragraph();
      if (start !== blocks[0]) blocks.unshift(start);
      const inlines = start.inlines;
      start.inlines = [];
      addText(start.inlines, `${author}: `, { bold: true });
      start.inlines.push(...inlines);
    }
    shared.doc.notes[place].blocks = blocks;
  }
}
