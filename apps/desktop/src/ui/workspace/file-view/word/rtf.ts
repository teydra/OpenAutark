// RTF is a stream of formatting changes and groups. A group inherits the current writing and may redirect it to a font name,
// an instruction, a picture or a special destination to be ignored. Popping restores the writing, not the position on the page.
// Owns: this stack, the character controls and destinations. Never: executes a field, draws an object or turns mail into live HTML.

import { CannotShow } from '../view-file.ts';
import { newDocument, safeLink, WORD_LIMITS, type FlowDocument, type Look, type Paragraph } from './model.ts';
import { budget, Flow, mailText } from './rtf-flow.ts';
import { Drawing, fontPages, Run, tokens } from './rtf-stream.ts';
import { plainLetters } from './symbols.ts';

const SKIP = new Set(('stylesheet info filetbl listtable listoverridetable revtbl rsidtbl generator datastore latentstyles xmlnstbl themedata colorschememapping ' +
  'object objdata datafield nonshppict shpinst shprslt sp sn sv private pn pnseclvl pntextbefore pntextafter listpicture ' +
  'annotation atnid atnauthor atnref bookmarkend bkmkend xe tc txe index toc ftnsep ftnsepc aftnsep aftnsepc docvar userprops ' +
  'pgptbl pgp do dptxbxtext formfield ffname ffdeftext protusertbl mmathpr xmlopen xmlclose flddata').split(' '));
const chars = new Map(Object.entries({
  '\\': '\\', '{': '{', '}': '}', '~': '\u00a0', '_': '‑', '-': '\u00ad', '\t': '\t', tab: '\t', emdash: '—', endash: '–',
  emspace: ' ', enspace: ' ', qmspace: ' ', bullet: '•', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”',
  zwj: '\u200d', zwnj: '\u200c', ltrmark: '\u200e', rtlmark: '\u200f',
}));

type Destination = 'body' | 'skip' | 'fonts' | 'colours' | 'instruction' | 'mark' | 'bookmark' | 'drawing' | 'html';
interface Capture { text: string }
interface State {
  dest: Destination;
  flow: Flow;
  look: Look;
  para: Partial<Paragraph>;
  font?: number;
  uc: number;
  hidden?: boolean;
  deleted?: boolean;
  link?: string;
  star?: boolean;
  fallback?: boolean;
  capture?: Capture;
  drawing?: Drawing;
}

/** Instructions are not the visible text. Only a safe HYPERLINK changes the way the stored result is drawn. */
function field(instruction: string): string | undefined {
  const match = /^\s*HYPERLINK\s+(?:(\\l)\s+)?(?:"([^"]+)"|([^\s"]+))/i.exec(instruction);
  return match ? safeLink((match[1] ? '#' : '') + (match[2] ?? match[3])) : undefined;
}

function change(s: State, key: string, n: number, colours: (string | undefined)[]): void {
  const on = n !== 0;
  switch (key) {
    case 'b': s.look.bold = on; break;
    case 'i': s.look.italic = on; break;
    case 'ul': case 'uldb': case 'uld': case 'ulw': s.look.underline = on; break;
    case 'ulnone': s.look.underline = false; break;
    case 'strike': case 'striked': s.look.strike = on; break;
    case 'super': s.look.raise = 'super'; break;
    case 'sub': s.look.raise = 'sub'; break;
    case 'nosupersub': s.look.raise = undefined; break;
    case 'scaps': s.look.caps = on ? 'small' : undefined; break;
    case 'caps': s.look.caps = on ? 'all' : undefined; break;
    case 'v': s.hidden = on; break;
    case 'fs': if (n > 0) s.look.size = n / 2; break;
    case 'cf': s.look.colour = colours[n]; break;
    case 'chcbpat': case 'highlight': case 'cb': s.look.ground = colours[n]; break;
    case 'pard': s.para = {}; break;
    case 'plain': s.look = {}; s.font = undefined; s.hidden = false; break;
    default: s.flow.control(key, n, s.para);
  }
}

export async function readRtf(bytes: Uint8Array<ArrayBuffer>): Promise<FlowDocument> {
  const doc = newDocument();
  const left = budget();
  const body = new Flow(doc, doc.blocks, left);
  const stack: State[] = [];
  let s: State = { dest: 'body', flow: body, look: {}, para: {}, uc: 1 };
  let excess = 0;
  let page = 1252;
  let defaultFont = 0;
  const fonts = new Map<number, { name: string; page?: number }>();
  const colours: (string | undefined)[] = [];
  const rgb = new Map<string, number>();
  let skip = 0;
  let html = '';
  let fromHtml = false;
  const run = new Run();

  const write = (text: string): void => {
    if (!text || s.dest === 'skip') return;
    if (s.dest === 'colours') {
      for (const letter of text) {
        if (letter !== ';' || colours.length >= 16_384) continue;
        const hex = (key: string) => (rgb.get(key) ?? 0).toString(16).padStart(2, '0');
        colours.push(rgb.size ? '#' + hex('red') + hex('green') + hex('blue') : undefined);
        rgb.clear();
      }
      return;
    }
    if (s.dest === 'fonts' && s.font !== undefined) {
      const current = fonts.get(s.font);
      if (current && current.name.length < 100) current.name += text.split(';', 1)[0].slice(0, 100);
      return;
    }
    if (s.capture) {
      if (s.capture.text.length < 8192) s.capture.text += text.slice(0, 8192);
      return;
    }
    if (s.hidden || s.deleted || s.dest === 'drawing') return;
    if (fromHtml) {
      if (!s.fallback || s.dest === 'html') {
        if (html.length + text.length > 8_000_000) doc.cut = true;
        else html += text;
      }
      return;
    }
    const font = fonts.get(s.font ?? defaultFont)?.name.trim() || undefined;
    s.flow.text(plainLetters(text, font), { ...s.look, font }, s.para, s.link);
  };

  const close = (): void => {
    const parent = stack.pop();
    if (!parent) throw new CannotShow('The file is damaged.');
    if (s.capture && parent.capture !== s.capture) {
      const text = s.capture.text;
      if (s.dest === 'instruction') parent.link = field(text);
      if (s.dest === 'mark') s.flow.mark(plainLetters(text, fonts.get(s.font ?? defaultFont)?.name), { ...s.look });
      if (s.dest === 'bookmark') s.flow.push({ kind: 'spot', name: text.trim() }, s.para);
    }
    if (s.drawing && parent.drawing !== s.drawing) s.flow.push({ kind: 'picture', picture: s.drawing.done(), link: s.link }, s.para);
    if (s.flow !== parent.flow) s.flow.finish();
    s = parent;
  };

  const word = (key: string, n: number): void => {
    if (key === '*') { s.star = true; return; }
    const star = s.star;
    s.star = false;
    if (star && key !== 'fldinst' && key !== 'bkmkstart' && key !== 'shppict' && key !== 'ud' && !(fromHtml && key === 'htmltag')) {
      s.dest = 'skip';
      return;
    }
    if (s.dest === 'drawing') { s.drawing?.word(key, n); return; }
    if (key === 'uc') { s.uc = Math.max(0, n); return; }
    if (key === 'u') { write(String.fromCharCode(n & 0xffff)); skip = s.uc; return; }
    const letter = chars.get(key);
    if (letter) { write(letter); return; }
    if (s.dest === 'colours') {
      if (key === 'red' || key === 'green' || key === 'blue') rgb.set(key, n & 255);
      return;
    }
    if (s.dest === 'fonts') {
      if (key === 'f') {
        if (fonts.size >= 16_384) { doc.cut = true; return; }
        s.font = n;
        fonts.set(n, { name: '' });
      }
      const font = fonts.get(s.font ?? -1);
      if (font && key === 'fcharset') font.page = fontPages.get(n);
      if (font && key === 'cpg') font.page = n;
      return;
    }
    if (s.dest === 'instruction' || s.dest === 'bookmark') return;
    if (SKIP.has(key)) { s.dest = 'skip'; return; }
    switch (key) {
      case 'deleted': s.deleted = n !== 0; return;
      case 'fonttbl': s.dest = 'fonts'; return;
      case 'colortbl': s.dest = 'colours'; return;
      case 'ansicpg': page = n; return;
      case 'mac': page = 10000; return;
      case 'deff': defaultFont = n; return;
      case 'f': s.font = n; return;
      case 'fromhtml': fromHtml = n === 1; return;
      case 'htmltag': s.dest = fromHtml ? 'html' : 'skip'; return;
      case 'htmlrtf': s.fallback = n !== 0; return;
      case 'fldinst': s.dest = 'instruction'; s.capture = { text: '' }; return;
      case 'bkmkstart': s.dest = 'bookmark'; s.capture = { text: '' }; return;
      case 'pntext': case 'listtext': s.dest = 'mark'; s.capture = { text: '' }; return;
      case 'pict':
        if (fromHtml || s.hidden || s.deleted) { s.dest = 'skip'; return; }
        if (--left.pictures < 0) { doc.cut = true; return; }
        s.dest = 'drawing';
        s.drawing = new Drawing();
        return;
      case 'header': case 'headerf': case 'headerr': case 'headerl':
      case 'footer': case 'footerf': case 'footerr': case 'footerl': {
        const blocks = key.startsWith('h') ? doc.header : doc.footer;
        s.flow = new Flow(doc, blocks.length ? doc.elsewhere : blocks, left);
        return;
      }
      case 'footnote': {
        const note = doc.notes.length;
        if (note >= WORD_LIMITS.notes) { doc.cut = true; return; }
        doc.notes.push({ mark: String(note + 1), kind: 'foot', blocks: [] });
        s.flow.push({ kind: 'note', note }, s.para);
        s.flow = new Flow(doc, doc.notes[note].blocks, left);
        return;
      }
    }
    if (fromHtml) {
      if (key === 'par' || key === 'line') write('<br>');
      return;
    }
    change(s, key === '\n' || key === '\r' ? 'par' : key, n, colours);
  };

  let steps = 0;
  let since = performance.now();
  for (const token of tokens(bytes)) {
    if (doc.cut) break;
    if (++steps > 4_000_000) { doc.cut = true; break; }
    if (!(steps % 4096) && performance.now() - since > 70) {
      await new Promise<void>((done) => setTimeout(done, 0));
      since = performance.now();
    }
    if (excess) {
      if (token.kind === 'open') excess++;
      if (token.kind === 'close') excess--;
      continue;
    }
    if (token.kind === 'open' || token.kind === 'close') {
      write(run.finish());
      skip = 0;
      if (token.kind === 'close') close();
      else if (stack.length >= 256) {
        excess = 1;
        if (!doc.remarks.length) doc.remarks.push('Some deeply nested text could not be shown.');
      } else {
        stack.push(s);
        s = { ...s, look: { ...s.look }, para: { ...s.para } };
      }
      continue;
    }
    if (s.dest === 'skip') continue;
    if (skip && token.kind !== 'raw') { skip--; continue; }
    if (token.kind === 'word') {
      write(run.finish());
      word(token.name, token.value ?? 1);
    } else if (s.dest === 'drawing') {
      if (token.kind !== 'byte') s.drawing?.add(token.data, token.kind === 'bin');
    } else if (token.kind !== 'bin') {
      const encoding = fonts.get(s.font ?? defaultFont)?.page ?? page;
      if (token.kind === 'byte') write(run.append(token.value, encoding));
      else {
        const ignored = Math.min(skip, token.data.length);
        skip -= ignored;
        if (ignored < token.data.length) write(run.append(token.data.subarray(ignored), encoding));
      }
    }
  }
  // A limit may have been reached inside the first paragraph. Keep its beginning.
  const cut = doc.cut;
  doc.cut = false;
  if (fromHtml) mailText(html, body);
  else body.finish();
  if (cut) doc.cut = true;
  return doc;
}
