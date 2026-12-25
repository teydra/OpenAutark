// An EPUB's package names its parts and the order in which to read them. Follow references only inside this zip.
// Owns: protection notice, cover and reading order, EPUB 2 and 3 contents labels. Never: reads a chapter ahead of the reader.

import { attr, localName, resolvePart, xmlTokens } from '../../../../shared/files/xml-scan.ts';
import { Zip } from '../unzip.ts';
import { CannotShow, type ViewFile } from '../view-file.ts';

export interface Chapter { path: string; label: string; picture: boolean }
export interface Book { zip: Zip; title: string; chapters: Chapter[] }
const damaged = () => new CannotShow('The book is incomplete or damaged.');
const large = () => new CannotShow('This part of the book is too large to show here.');

export function relative(part: string, href = ''): string {
  if (!href || href.length > 2048) return '';
  try {
    const path = decodeURIComponent(href.split(/[?#]/, 1)[0]);
    if (!path || path.startsWith('//') || path.includes(':') || path.includes('\\')) return '';
    return resolvePart(part.slice(0, Math.max(0, part.lastIndexOf('/'))), path);
  } catch { return ''; }
}

export async function textPart(zip: Zip, name: string, limit = 2 * 1024 * 1024) {
  if ((zip.items.get(name)?.size ?? 0) > limit) throw large();
  return zip.text(name);
}

async function checkProtection(zip: Zip) {
  const locked = () => new CannotShow('This book is copy-protected.');
  if (zip.has('META-INF/rights.xml')) throw locked();
  if (!zip.has('META-INF/encryption.xml')) return;
  const xml = await textPart(zip, 'META-INF/encryption.xml');
  // Books commonly mark only the embedded fonts. They are not needed to read the chapters.
  let found = false;
  for (const token of xmlTokens(xml ?? '')) {
    if (token.kind !== 'open' || localName(token.name) !== 'CipherReference') continue;
    const name = relative('', attr(token.attrs, 'URI'));
    if (!/\.(ttf|otf|woff2?|ttc)$/i.test(name)) throw locked();
    found = true;
  }
  if (!found) throw locked();
}

/** One label per spine entry. For a chapter with several subheadings, keep the first one. */
async function labels(zip: Zip, part: string) {
  const names = new Map<string, string>();
  if (!part) return names;
  const xml = await textPart(zip, part).catch(() => undefined);
  let link = '';
  let label = '';
  let reading = false;
  let nav = false;
  const save = () => {
    const text = label.trim().replace(/\s+/g, ' ');
    if (link && text && !names.has(link)) names.set(link, text);
    link = label = '';
  };
  for (const token of xmlTokens(xml ?? '')) {
    if (names.size >= 4096) break;
    if (token.kind === 'text') {
      if (reading && label.length < 180) label += token.text.slice(0, 180);
      continue;
    }
    const tag = localName(token.name);
    if (token.kind === 'open') {
      if (tag === 'nav') nav = (attr(token.attrs, 'epub:type') ?? 'toc').split(/\s+/).includes('toc');
      if (tag === 'a' && nav) { link = relative(part, attr(token.attrs, 'href')); reading = true; label = ''; }
      if (tag === 'navLabel') { reading = true; label = ''; }
      if (tag === 'content') { link = relative(part, attr(token.attrs, 'src')); save(); }
    } else {
      if (tag === 'nav') nav = false;
      if (tag === 'a' && nav) { reading = false; save(); }
      if (tag === 'navLabel') reading = false;
    }
  }
  return names;
}

interface Item { path: string; picture: boolean }

export async function parseBook(bytes: Uint8Array<ArrayBuffer>, file: Pick<ViewFile, 'name'>): Promise<Book> {
  const zip = new Zip(bytes);
  await checkProtection(zip);
  let opf = '';
  for (const token of xmlTokens(await textPart(zip, 'META-INF/container.xml') ?? '')) {
    if (token.kind === 'open' && localName(token.name) === 'rootfile') {
      opf = relative('', attr(token.attrs, 'full-path'));
      if (opf && zip.has(opf)) break;
    }
  }
  const xml = await textPart(zip, opf);
  if (!xml) throw damaged();
  const items = new Map<string, Item>();
  const spine: string[] = [];
  let title = '';
  let inTitle = false;
  let cover = '';
  let nav = '';
  let ncx = '';
  for (const token of xmlTokens(xml)) {
    if (token.kind === 'text') {
      if (inTitle && title.length < 300) title += token.text.slice(0, 300);
      continue;
    }
    const tag = localName(token.name);
    if (token.kind === 'close') {
      if (tag === 'title') inTitle = false;
      continue;
    }
    const attrs = token.attrs;
    if (tag === 'title' && !title) inTitle = !token.empty;
    if (tag === 'meta' && attr(attrs, 'name') === 'cover') cover = attr(attrs, 'content') ?? '';
    if (tag === 'itemref') {
      if (spine.length >= 4096) throw large();
      spine.push(attr(attrs, 'idref') ?? '');
    }
    if (tag !== 'item') continue;
    if (items.size >= 20_000) throw large();
    const id = attr(attrs, 'id');
    if (!id) continue;
    const path = relative(opf, attr(attrs, 'href'));
    const type = attr(attrs, 'media-type') ?? '';
    const properties = (attr(attrs, 'properties') ?? '').split(/\s+/);
    items.set(id, { path, picture: type.startsWith('image/') });
    if (properties.includes('cover-image')) cover = id;
    if (properties.includes('nav')) nav = path;
    if (type === 'application/x-dtbncx+xml') ncx = path;
  }
  if (!spine.length) throw damaged();
  const toc = await labels(zip, nav || ncx);
  const chapters = spine.map((id, i) => {
    const item = items.get(id) ?? { path: '', picture: false };
    return { ...item, label: toc.get(item.path) || 'Chapter ' + (i + 1) };
  });
  const image = items.get(cover);
  if (image?.path && zip.has(image.path) && image.path !== chapters[0].path && !/cover/i.test(spine[0])) {
    chapters.unshift({ path: image.path, picture: true, label: 'Cover' });
  }
  return { zip, title: title.trim() || file.name.replace(/\.epub$/i, ''), chapters };
}
