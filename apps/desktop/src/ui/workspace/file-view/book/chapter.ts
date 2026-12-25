// Reflow a single chapter. Rebuild the reading elements so that the only resource addresses reaching HtmlPage
// are embedded pictures. Its usual sanitiser, policy and sandbox still apply.
// Owns: the chapter's HTML and its picture budget. Never: creates DOM, fetches anything or unlocks a book.

import { sniffBinary } from '../../../../shared/files/mime.ts';
import { attr, localName, xmlTokens } from '../../../../shared/files/xml-scan.ts';
import { CannotShow } from '../view-file.ts';
import { relative, textPart, type Book } from './book.ts';
import { attributes, readingStyle, stylesheet } from './style.ts';

const tags = new Set(('article section aside header footer nav div span p h1 h2 h3 h4 h5 h6 br hr b strong i em s u small sup sub cite abbr ' +
  'mark ruby rt rp pre code kbd blockquote figure figcaption ol ul li dl dt dd table thead tbody tfoot tr th td caption').split(' '));
const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

function encoded(data: Uint8Array): string {
  let binary = '';
  for (let at = 0; at < data.length; at += 16_384) binary += String.fromCharCode(...data.subarray(at, at + 16_384));
  return btoa(binary);
}

export async function chapterHtml(book: Book, index: number): Promise<string> {
  const { zip, chapters } = book;
  const { path, picture } = chapters[index];
  const missing = () => new CannotShow('This part of the book is missing or damaged.');
  if (!path || !zip.has(path)) throw missing();
  let images = 0;
  let left = 8 * 1024 * 1024;
  let omitted = false;
  const image = async (name: string, alt: string) => {
    const size = zip.items.get(name)?.size;
    if (size && size <= left && ++images <= 48) {
      left -= size;
      const data = await zip.read(name).catch(() => undefined);
      const mime = data && sniffBinary(data);
      if (data && mime?.startsWith('image/') && mime !== 'image/heic') {
        return `<img${picture ? ' class="cover"' : ''} alt="${escape(alt)}" src="data:${mime};base64,${encoded(data)}">`;
      }
    }
    omitted = true;
    return escape(alt);
  };

  let css = '';
  const wrap = (body: string) => `<html><head><style>${readingStyle}${css}</style></head><body>${body}</body></html>`;
  if (picture && !/\.svg$/i.test(path)) {
    const cover = await image(path, book.title);
    if (omitted) throw new CannotShow('This picture cannot be shown here.');
    return wrap(cover);
  }

  const xml = await textPart(zip, path);
  if (!xml) throw missing();
  let head = false;
  let skip = '';
  let links = 0;
  let count = 0;
  let depth = 0;
  let content = false;
  const body: string[] = [];
  for (const token of xmlTokens(xml)) {
    if (++count > 60_000 || depth > 96) throw new CannotShow('This part of the book is too large to show here.');
    if (token.kind === 'text') {
      if (skip === 'style' && css.length < 65536) css += stylesheet(token.text);
      if (!head && !skip) {
        if (token.text.trim()) content = true;
        body.push(escape(token.text).replaceAll('&amp;nbsp;', '&nbsp;'));
      }
      continue;
    }
    const tag = localName(token.name).toLowerCase();
    if (skip) {
      if (token.kind === 'close' && tag === skip) skip = '';
      continue;
    }
    if (token.kind === 'close') {
      if (tag === 'head') head = false;
      if (!head && tags.has(tag)) {
        body.push('</' + tag + '>');
        depth = Math.max(0, depth - 1);
      }
      continue;
    }
    if (tag === 'head') head = !token.empty;
    if (tag === 'body') head = false;
    const { attrs, empty } = token;
    if (tag === 'link' && attr(attrs, 'rel') === 'stylesheet' && ++links <= 8 && css.length < 65536) {
      const file = relative(path, attr(attrs, 'href'));
      if (file) css += stylesheet(await textPart(zip, file, 256 * 1024).catch(() => '') ?? '');
    }
    if (['script', 'style', 'title', 'iframe', 'object'].includes(tag) && !empty) skip = tag;
    if (head || skip) continue;
    if (tag === 'img' || tag === 'image') {
      const src = attr(attrs, 'src') ?? attr(attrs, 'xlink:href') ?? attr(attrs, 'href');
      body.push(await image(relative(path, src), attr(attrs, 'alt') ?? ''));
      content = true;
    } else if (tags.has(tag)) {
      body.push('<' + tag + attributes(attrs) + '>');
      if (tag === 'br' || tag === 'hr') continue;
      if (empty) body.push('</' + tag + '>');
      else depth++;
    }
  }
  if (!content) throw missing();
  if (omitted) body.push('<p class="omitted">Some pictures could not be shown.</p>');
  return wrap(body.join(''));
}
