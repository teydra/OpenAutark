// The HTML of a mail or a saved page made ready for its locked frame (24.12.2026). HtmlPage lets nothing be fetched and shows a
// picture only as a data: address, so the pictures that came in the file are put in as those, and pictures on the internet
// are left out and counted: loading one tells the sender that the mail was read. Many mails are laid out 600 px wide; on a phone
// their fixed widths give way. Links are dead in that frame, so they come back as a list.
// Owns: that preparation. Never: the lock itself (page-doc.ts and HTML_PAGE_CSP), or draws.

import { decodeEntities } from '../../../../shared/files/xml-scan.ts';
import { rewriteCss } from './css.ts';
import { lettersOf } from './letters.ts';
import { DRAWN, oneLine, type Mail, type MailFile } from './model.ts';
import { Tag, walkHtml, type Walk } from './tags.ts';

/** Elements drawn at first; "Show more" draws five times as many. */
export const ELEMENTS_SHOWN = 20_000;
/** Bytes of pictures and fonts put into the page; what goes beyond stays in the list of files. */
export const PICTURES_MAX = 12 * 1024 * 1024;
const LINKS_MAX = 1000;
const SHEETS_DEEP = 4;
/** Fixed widths from here on give way on a phone. */
const WIDE = 280;

export interface MailLink { text: string; href: string; to: string }
interface MailSheet {
  html: string;
  /** What the person can open: all files but the pictures the page shows. */
  files: MailFile[];
  /** Pictures on the internet that were left out (a 1-pixel counter is dropped without a word). */
  remote: number;
  /** Pages a saved page held in frames: they are not drawn. */
  frames: number;
  links: MailLink[];
  /** There is more of the page than this. */
  more: boolean;
}

// Zero weight (:where), so any rule of the mail itself wins.
const BASE = `:where(body){margin:16px;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1d1d1f}`;
const LEFT_OUT = `span[data-left-out]{display:inline-block;padding-inline:12px;font:12px/1.4 system-ui,sans-serif!important;color:#6b6b70!important}`;
const FIT = `@media (max-width:720px){:where([data-fit="box"],[data-fit="picture"]){width:100%!important;max-width:var(--fit)!important}`
  + `:where([data-fit="cell"]){width:auto!important}:where(table[data-fit="box"]){table-layout:fixed}:where(body,div,center,table,tr,td,th){min-width:0!important}`
  + `:where(img){max-width:100%!important}:where([data-fit="picture"]){height:auto!important}`
  + `:where(pre){white-space:pre-wrap!important}:where(body){overflow-wrap:anywhere;margin:12px}}`;

const NAMED: Record<string, string> = { nbsp: ' ', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', euro: '€', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bdquo: '„', middot: '·', bull: '•', eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç', rarr: '→', larr: '←', copy: '©', reg: '®', trade: '™', shy: '', zwnj: '' };
const wordsOf = (html: string): string => decodeEntities(html.replace(/&([A-Za-z]{2,8});/g, (whole, name: string) => NAMED[name] ?? whole));

const FONT = /^(font\/[\w+-]+|application\/(x-)?font-[\w+-]+|application\/vnd\.ms-fontobject)$/;

/** Its type as a page can draw it, by the first bytes where the mail only says "a file"; '' for none. */
function drawnType(mime: string, bytes: Uint8Array, fonts: boolean): string {
  if (DRAWN.test(mime)) return mime.replace(/^image\/(pjpeg|jpg)$/, 'image/jpeg').replace('x-png', 'png');
  if (fonts && FONT.test(mime)) return mime;
  const head = String.fromCharCode(...bytes.subarray(0, 12));
  return head.startsWith('\x89PNG') ? 'image/png' : head.startsWith('\xff\xd8\xff') ? 'image/jpeg' : head.startsWith('GIF8') ? 'image/gif' : head.startsWith('RIFF') && head.endsWith('WEBP') ? 'image/webp' : '';
}

function base64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let at = 0; at < bytes.length; at += 24_576) parts.push(btoa(String.fromCharCode(...bytes.subarray(at, at + 24_576)))); // a multiple of 3
  return parts.join('');
}

const absolute = (ref: string, base: string): string => {
  for (const from of [base, 'thismessage:///']) try { const url = new URL(ref, from); url.hash = ''; return url.href; } catch { /* the next */ }
  return ref;
};

/** The files of one mail, found by the names its page gives them, and what the page took of them. */
class Store {
  readonly used = new Set<MailFile>();
  /** Read each sheet just once: a loop or many imports of the same sheet must not multiply its size. */
  readonly sheets = new Set<MailFile>();
  /** Too much for the page, at least in one place it wants them. */
  readonly over = new Set<MailFile>();
  remote = 0;
  private left = PICTURES_MAX;
  private readonly byId = new Map<string, MailFile>();
  private readonly byPlace = new Map<string, MailFile>();
  private readonly made = new Map<MailFile, string>();
  base: string;

  constructor(mail: Mail) {
    this.base = mail.address;
    for (const file of mail.files) {
      if (file.id) for (const id of [file.id, file.id.toLowerCase()]) if (!this.byId.has(id)) this.byId.set(id, file);
      if (file.place) for (const place of [file.place, absolute(file.place, mail.address)]) if (!this.byPlace.has(place)) this.byPlace.set(place, file);
    }
  }

  find(ref: string, base = this.base): MailFile | 'remote' | null {
    const words = ref.replace(/[\t\n\r]/g, '').trim();
    if (!words || words.startsWith('#') || /^(data|blob|javascript|about):/i.test(words)) return null;
    if (/^cid:/i.test(words)) {
      const id = words.slice(4).replace(/^<|>$/g, '');
      let plain = id;
      try { plain = decodeURIComponent(id); } catch { /* as it is */ }
      return this.byId.get(id) ?? this.byId.get(plain) ?? this.byId.get(plain.toLowerCase()) ?? this.byPlace.get(words) ?? null;
    }
    const full = absolute(words, base);
    return this.byPlace.get(full) ?? this.byPlace.get(words) ?? (/^https?:/i.test(full) || words.startsWith('//') ? 'remote' : null);
  }

  /** The picture as an address the frame lets through; null when it is none, or too much. */
  data(file: MailFile, fonts = false): string | null {
    const made = this.made.get(file);
    let cost = made?.length ?? file.size;
    if (cost > this.left) { this.over.add(file); return null; }
    try {
      const bytes = made === undefined ? file.bytes() : null;
      if (bytes) cost = bytes.length; // the file's size was an estimate until now
      if (cost > this.left) { this.over.add(file); return null; }
      const type = bytes ? drawnType(file.mime, bytes, fonts) : '';
      const url = made ?? (type ? `data:${type};base64,${base64(bytes!)}` : '');
      this.made.set(file, url);
      if (!url) return null;
      this.left -= cost;
      this.used.add(file);
      return url;
    } catch { return null; }
  }
}

const own = (ref: string): boolean => /^\s*data:(image|font)\//i.test(ref);

/** Rules with their pictures and imported sheets put in; `base`: where they lie themselves. */
function styled(css: string, store: Store, base = store.base, deep = 0): string {
  return rewriteCss(css, {
    picture(ref) {
      if (own(ref)) return ref.replace(/[\\\n]/g, '').replace(/"/g, '%22').replace(/</g, '%3C');
      const found = store.find(ref, base);
      if (found === 'remote') { if (!/\.(woff2?|ttf|otf|eot)([?#]|$)/i.test(ref)) store.remote++; return null; } // a font is not missed
      return found && store.data(found, true);
    },
    sheet: (ref) => sheetOf(ref, store, base, deep + 1),
  });
}

function sheetOf(ref: string, store: Store, base = store.base, deep = 0): string | null {
  const found = store.find(ref, base);
  if (!found || found === 'remote' || deep > SHEETS_DEEP || store.sheets.has(found)) return null;
  store.sheets.add(found);
  store.used.add(found);
  try { return styled(lettersOf(found.bytes()), store, absolute(found.place || ref, base), deep); } catch { return null; }
}

/** The fixed width an element asks for in px, 0 for none. */
function widthOf(tag: Tag): number {
  const set = /(?:^|[;\s])(?:min-)?width\s{0,9}:\s{0,9}(\d{2,5})(?:\.\d{1,9})?(px|pt)/i.exec(tag.get('style'));
  if (set) return Math.round(Number(set[1]) * (set[2]!.toLowerCase() === 'pt' ? 4 / 3 : 1));
  return Number(/^\s{0,9}(\d{2,5})(px)?\s{0,9}$/i.exec(tag.get('width'))?.[1] ?? 0);
}

const LINKS = new Set(['http:', 'https:', 'mailto:', 'tel:']);
function linkOf(href: string, base: string): MailLink | null {
  if (!href.trim() || href.trim().startsWith('#')) return null;
  try {
    const url = new URL(href.trim(), /^https?:/i.test(base) ? base : undefined);
    if (!LINKS.has(url.protocol)) return null;
    return { text: '', href: url.href, to: url.protocol.startsWith('http') ? url.host : decodeURIComponent(url.pathname) };
  } catch { return null; }
}

/** `most`: elements to draw. */
export function pageOf(mail: Mail, most = ELEMENTS_SHOWN): MailSheet {
  const store = new Store(mail);
  const links = new Map<string, MailLink>();
  let frames = 0;
  let link: MailLink | null = null;
  let offered: string | null = null; // the copy of a <picture> that came with the file

  const picture = (refs: string[]): { url: string | null; remote: boolean } => {
    let remote = false;
    for (const ref of refs) {
      if (own(ref)) return { url: ref.trim(), remote: false };
      const found = store.find(ref);
      if (found === 'remote') remote = true;
      else if (found) { const url = store.data(found); if (url) return { url, remote: false }; }
    }
    return { url: null, remote };
  };
  const several = (srcset: string): string[] => srcset.split(/,\s|\s+/).filter((word) => word.length > 3 && !/^[\d.]+[wx],?$/.test(word)).slice(0, 12);
  const pixel = (tag: Tag): boolean => ['width', 'height'].some((side) => /^[0-3](px)?$/.test(tag.get(side).trim())) || /(?:^|[;\s])(?:max-)?(?:width|height)\s{0,9}:\s{0,9}[0-3](px|[;\s]|$)|display\s{0,9}:\s{0,9}none/i.test(tag.get('style'));

  const image = (tag: Tag): string | null | undefined => {
    const { url, remote } = picture([tag.get('src'), ...several(tag.get('srcset')), ...(offered ? [offered] : [])]);
    offered = null;
    tag.drop('srcset'); tag.drop('sizes'); tag.drop('loading');
    const alt = oneLine(wordsOf(tag.get('alt')), 500);
    if (link && !link.text.trim()) link.text = oneLine(alt, 120);
    if (url) tag.set('src', url);
    else {
      tag.drop('src');
      if (remote && !pixel(tag)) store.remote++;
      if (!alt || pixel(tag)) return null;
      // The words in place of a picture, without the browser's broken picture sign or its empty rectangle.
      return `<span data-left-out="">${alt.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</span>`;
    }
    return undefined;
  };

  const walk: Walk = {
    listening: false,
    words(text: string) { if (link && link.text.length < 200) link.text += text.slice(0, 400); },
    style: (css: string) => styled(css, store),
    tag(tag: Tag): string | null | undefined {
      if (tag.name === 'a') {
        if (link) { link.text = oneLine(wordsOf(link.text), 120); const seen = links.get(link.href); if (!seen) { if (links.size < LINKS_MAX) links.set(link.href, link); } else seen.text ||= link.text; }
        link = tag.closes ? null : linkOf(tag.get('href'), store.base);
        walk.listening = link !== null;
      }
      if (tag.name === 'picture') offered = null; // one without an <img> hands its copy to no other
      if (tag.closes) return undefined;
      if (tag.has('style')) {
        const css = tag.get('style');
        if (/url\(|<|@/i.test(css)) tag.set('style', styled(css, store));
      }
      if (tag.has('background')) {
        const { url, remote } = picture([tag.get('background')]);
        if (remote) store.remote++;
        tag.drop('background');
        if (url) tag.style(`background-image:url("${url}")`);
      }
      if (mail.kind === 'mail' && widthOf(tag) > WIDE) {
        tag.set('data-fit', tag.name === 'img' ? 'picture' : /^(td|th|col|colgroup)$/.test(tag.name) ? 'cell' : 'box');
        tag.style(`--fit:${widthOf(tag)}px`);
      }
      switch (tag.name) {
        case 'img': return image(tag);
        case 'source': { const { url } = picture([tag.get('src'), ...several(tag.get('srcset'))]); offered ??= url; return null; }
        case 'base': if (mail.kind === 'page' && tag.has('href')) store.base = absolute(tag.get('href'), store.base); return null;
        case 'iframe': case 'frame': { const found = store.find(tag.get('src')); if (found && found !== 'remote') { store.used.add(found); frames++; } return null; }
        case 'link': {
          if (!/(^|\s)stylesheet(\s|$)/i.test(tag.get('rel')) || /alternate/i.test(tag.get('rel'))) return null;
          const css = sheetOf(tag.get('href'), store);
          return css ? `<style${/^[\w\s():,.-]{1,300}$/.test(tag.get('media')) ? ` media="${tag.get('media')}"` : ''}>${css}</style>` : null;
        }
        default: return undefined;
      }
    },
  };

  const { html, cut } = walkHtml(mail.html ?? '', walk, most);
  if (walk.listening) walk.tag(new Tag('a', true)); // a link never closed
  const mine = mail.kind === 'mail' ? `<style>${BASE}</style>` : '';
  return {
    html: `${mine}${html}<style>${LEFT_OUT}${mail.kind === 'mail' ? FIT : ''}</style>`,
    // a saved page's parts are its own insides, no files somebody sent: of them only what it wanted and could not take
    files: mail.files.filter((file) => store.over.has(file) || (mail.kind === 'mail' && (file.listed || !store.used.has(file)))),
    remote: store.remote, frames, links: [...links.values()], more: cut,
  };
}
