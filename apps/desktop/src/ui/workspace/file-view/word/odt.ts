// An OpenDocument letter or template. Read the styles before the text, one body child at a time; the master pages' headers
// use the same paragraph reader. Deleted words live in a separate history, never in the accepted text.
// Owns: the package, its limits and the walk from the body down to a letter. Never: follows an external picture or opens an object.

import { localName, xmlTokens } from '../../../../shared/files/xml-scan.ts';
import { CannotShow } from '../view-file.ts';
import { Zip } from '../unzip.ts';
import { pictures } from './docx/parts.ts';
import { at, elems, endedEarly, kid, points, startLooking, textIn, type Elem } from './docx/xml-tree.ts';
import { addText, newDocument, paragraph, safeLink, WORD_LIMITS, type Block, type FlowDocument, type Inline, type Look, type Picture, type Row, type Table } from './model.ts';
import { Lists, Styles, type ListContext } from './odt-styles.ts';

const damaged = () => new CannotShow('The file is damaged.');
const containers = new Set(['office:automatic-styles', 'office:styles', 'office:font-face-decls', 'office:master-styles', 'office:text']);

/** Keep the tree for a single paragraph, table or style, not the whole book. Limit a single very large subtree too. */
function* items(xml: string, content: boolean): Generator<{ body: boolean; node: Elem }> {
  const path: string[] = [];
  const stack: Elem[] = [];
  let nodes = 0;
  let found = false;
  for (const token of xmlTokens(xml)) {
    const parent = stack.at(-1);
    if (token.kind === 'text') { parent?.kids.push(token.text); continue; }
    if (token.kind === 'close') {
      if (path.pop() !== token.name) throw damaged();
      if (parent) {
        stack.pop();
        if (!stack.length) yield { body: path.at(-1) === 'office:text', node: parent };
      }
      continue;
    }
    const home = path.at(-1);
    if (home === 'office:body' && token.name === 'office:text') found = true;
    if (parent || (home && containers.has(home))) {
      if (!parent) nodes = 0;
      if (++nodes > 250_000 || path.length > 100) throw new CannotShow('It is too large to show here.');
      const node: Elem = { name: token.name, attrs: token.attrs, kids: [] };
      parent?.kids.push(node);
      if (!token.empty) stack.push(node);
      else if (!parent) yield { body: home === 'office:text', node };
    }
    if (!token.empty) path.push(token.name);
    if (path.length > 100) throw new CannotShow('It is too large to show here.');
  }
  if (path.length || (content && !found)) throw damaged();
}

export async function readOdt(bytes: Uint8Array<ArrayBuffer>): Promise<FlowDocument> {
  startLooking();
  const zip = new Zip(bytes);
  const manifest = await zip.text('META-INF/manifest.xml');
  if (manifest) for (const tag of xmlTokens(manifest)) {
    if (tag.kind === 'open' && localName(tag.name) === 'encryption-data') throw new CannotShow('It is protected with a password.');
  }
  const xml = await zip.text('content.xml');
  if (!xml) throw damaged();
  const story = new Story();
  const masters: Elem[] = [];
  let since = performance.now();
  for (const part of [items(await zip.text('styles.xml') ?? '', false), items(xml, true)]) {
    for (const { body, node } of part) {
      if (body) story.block(node, story.doc.blocks, 0);
      else if (node.name === 'style:master-page') masters.push(node);
      else story.styles.add(node);
      if (story.doc.cut) break;
      if (performance.now() - since > 70) { await new Promise<void>((done) => setTimeout(done, 0)); since = performance.now(); }
    }
  }
  for (const master of masters) {
    for (const part of elems(master)) {
      if (!/^style:(?:header|footer)(?:-first|-left)?$/.test(part.name) || at(part, 'style:display') === 'false') continue;
      const side = part.name.startsWith('style:header') ? 'header' : 'footer';
      const target = story.doc[side].length ? story.doc.elsewhere : story.doc[side];
      story.children(part, target, 0);
    }
  }
  const load = pictures(zip);
  for (const [image, name] of story.pending) image.blob = await load(name);
  if (endedEarly()) story.doc.cut = true;
  return story.doc;
}

const skipped = new Set(['text:tracked-changes', 'text:deletion', 'office:change-info', 'text:hidden-text', 'office:binary-data', 'text:sequence-decls', 'text:user-field-decls', 'text:variable-decls', 'text:index-title-template', 'text:table-of-content-source']);
const count = (raw?: string) => raw && /^\d+$/.test(raw) ? Math.max(1, Number(raw)) : 1;

class Story {
  readonly doc = newDocument();
  readonly styles = new Styles();
  private readonly lists = new Lists(this.styles);
  readonly pending = new Map<Picture, string>();
  private readonly used = { blocks: 0, cells: 0, text: 0, nodes: 0, images: 0 };
  private readonly max = { blocks: WORD_LIMITS.blocks, cells: WORD_LIMITS.cells, text: 8_000_000, nodes: 300_000, images: 500 };

  private take(key: keyof Story['used'], n = 1): boolean {
    if (this.doc.cut) return false;
    if (this.used[key] + n > this.max[key]) { this.doc.cut = true; return false; }
    this.used[key] += n;
    return true;
  }

  /** A repeated cell can itself hold a table of repeated cells. Charge every copy for everything inside it, without re-reading it. */
  private repeat<T>(into: T[], times: number, make: () => T): void {
    const before = { ...this.used };
    const one = make();
    into.push(one);
    if (times <= 1) return;
    const keys = Object.keys(before) as (keyof typeof before)[];
    const cost = keys.map((key) => this.used[key] - before[key]);
    for (let n = 1; n < times && !this.doc.cut; n++) {
      if (!keys.every((key, index) => this.take(key, cost[index]))) break;
      into.push(one);
    }
  }

  children(node: Elem | undefined, out: Block[], depth: number, list?: ListContext): void {
    for (const child of elems(node)) {
      if (this.doc.cut) break;
      this.block(child, out, depth, list);
    }
  }

  block(node: Elem, out: Block[], depth: number, list?: ListContext): void {
    if (skipped.has(node.name) || !this.take('nodes')) return;
    if (depth > WORD_LIMITS.nesting) { this.doc.cut = true; return; }
    switch (node.name) {
      case 'text:p':
      case 'text:h': {
        if (!this.take('blocks')) return;
        const style = this.styles.get('paragraph', at(node, 'text:style-name'));
        if (style.hidden) return;
        if (style.page && out.length && this.take('blocks')) out.push({ kind: 'page' });
        const line = paragraph([], style.para);
        const look = { ...style.look };
        if (node.name === 'text:h') {
          line.level = Math.min(9, count(at(node, 'text:outline-level')));
          look.bold ??= true;
          look.size ??= Math.max(12, 21 - line.level * 2);
        }
        out.push(line);
        this.inline(node, line.inlines, look, depth);
        return;
      }
      case 'text:list': {
        const next = this.lists.begin(node, list);
        for (const item of elems(node)) {
          if (this.doc.cut) break;
          if (item.name !== 'text:list-item') { this.children(item, out, depth + 1, list); continue; }
          const { context, mark } = next(item);
          const start = out.length;
          this.children(item, out, depth + 1, context);
          const first = out[start + (out[start]?.kind === 'page' ? 1 : 0)];
          if (first?.kind === 'paragraph' && !first.mark) {
            first.mark = mark;
            first.indent ??= context.numbers.length * 18;
          }
        }
        return;
      }
      case 'table:table': {
        if (!this.take('blocks')) return;
        const table: Table = { kind: 'table', rows: [], widths: [] };
        out.push(table);
        this.table(node, table, depth + 1);
        return;
      }
      case 'draw:frame': {
        if (!this.take('blocks')) return;
        const line = paragraph();
        this.frame(node, line.inlines, {}, depth);
        out.push(line);
        return;
      }
      default: this.children(node, out, depth, list);
    }
  }

  private table(node: Elem, table: Table, depth: number, header = false): void {
    for (const entry of elems(node)) {
      if (this.doc.cut) break;
      if (entry.name === 'table:table-column') {
        const width = this.styles.get('table-column', at(entry, 'table:style-name')).width;
        const copies = Math.min(WORD_LIMITS.columns - table.widths.length, count(at(entry, 'table:number-columns-repeated')));
        for (let i = 0; i < copies; i++) table.widths.push(width ?? 0);
      } else if (entry.name === 'table:table-row') {
        const copies = count(at(entry, 'table:number-rows-repeated'));
        this.repeat(table.rows, copies, () => {
          const row: Row = { cells: [], header };
          if (!this.take('blocks')) return row;
          let column = 0;
          for (const cell of elems(entry, 'table:table-cell')) {
            if (this.doc.cut) break;
            const across = count(at(cell, 'table:number-columns-spanned'));
            const down = count(at(cell, 'table:number-rows-spanned'));
            const times = count(at(cell, 'table:number-columns-repeated'));
            const fits = Math.floor((WORD_LIMITS.columns - column) / across);
            if (fits > 0) this.repeat(row.cells, Math.min(times, fits), () => {
              const blocks: Block[] = [];
              if (this.take('cells')) this.children(cell, blocks, depth);
              return { ...this.styles.get('table-cell', at(cell, 'table:style-name')).cell, across, down: Math.min(down, 10_000), blocks };
            });
            if (times > fits || down > 10_000) { this.doc.cut = true; break; }
            column += times * across;
          }
          return row;
        });
      } else if (/^table:table-(?:header-|column-|row-)?(?:columns|rows|group)$/.test(entry.name)) {
        this.table(entry, table, depth, header || entry.name === 'table:table-header-rows');
      }
    }
  }

  private inline(node: Elem, out: Inline[], look: Look, depth: number, link?: string): void {
    if (depth > WORD_LIMITS.nesting) { this.doc.cut = true; return; }
    const put = (text: string) => { if (this.take('text', text.length)) addText(out, text, look, link); };
    for (const part of node.kids) {
      if (!this.take('nodes')) break;
      if (typeof part === 'string') { put(part.replace(/[ \t\r\n]+/g, ' ')); continue; }
      if (skipped.has(part.name)) continue;
      switch (part.name) {
        case 'text:s': {
          const n = count(at(part, 'text:c'));
          put(' '.repeat(Math.min(n, 4096)));
          if (n > 4096) this.doc.cut = true;
          break;
        }
        case 'text:tab': put('\t'); break;
        case 'text:line-break': out.push({ kind: 'break' }); break;
        case 'text:bookmark':
        case 'text:bookmark-start': out.push({ kind: 'spot', name: at(part, 'text:name') ?? '' }); break;
        case 'text:note':
        case 'office:annotation': {
          if (this.doc.notes.length >= WORD_LIMITS.notes) { this.doc.cut = true; break; }
          const comment = part.name === 'office:annotation';
          const kind = comment ? 'comment' : at(part, 'text:note-class') === 'endnote' ? 'end' : 'foot';
          const mark = textIn(kid(part, 'text:note-citation')) || String(this.doc.notes.length + 1);
          const blocks: Block[] = [];
          out.push({ kind: 'note', note: this.doc.notes.push({ mark, kind, blocks }) - 1 });
          this.children(comment ? part : kid(part, 'text:note-body'), blocks, depth + 1);
          break;
        }
        case 'draw:frame': this.frame(part, out, look, depth, link); break;
        default: {
          const style = this.styles.get('text', at(part, 'text:style-name'));
          const href = part.name === 'text:a' || part.name === 'draw:a' ? safeLink(at(part, 'xlink:href')) : link;
          if (!style.hidden) this.inline(part, out, { ...look, ...style.look }, depth, href);
        }
      }
    }
  }

  private frame(node: Elem, out: Inline[], look: Look, depth: number, link?: string): void {
    const box = kid(node, 'draw:text-box');
    if (box) {
      for (const line of elems(box)) {
        if (out.length) out.push({ kind: 'break' });
        this.inline(line, out, look, depth + 1, link);
        if (this.doc.cut) break;
      }
      return;
    }
    if (!this.take('images')) return;
    const image: Picture = { width: points(at(node, 'svg:width')), height: points(at(node, 'svg:height')), alt: textIn(kid(node, 'svg:title')) || textIn(kid(node, 'svg:desc')) || at(node, 'draw:name') };
    out.push({ kind: 'picture', picture: image, link });
    const path = at(kid(node, 'draw:image'), 'xlink:href')?.replace(/^\.\//, '');
    if (!path) return;
    try { this.pending.set(image, decodeURIComponent(path)); } catch { this.pending.set(image, path); }
  }
}
