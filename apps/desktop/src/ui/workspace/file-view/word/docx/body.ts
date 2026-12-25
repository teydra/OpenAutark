// The text of a docx part: its paragraphs, the runs in them, and everything that wraps around text without being text – fields,
// content controls, tracked changes, two versions of the same drawing. Changes are shown as accepted: what was put in stands
// there, what was taken out does not. An element nobody knows still gives its words.
// Owns: walking a part and filling paragraphs. Never: reads tables, drawings or formulas itself (tables.ts, drawings.ts, math.ts).

import { fromSymbolFont, plainLetters } from '../symbols.ts';
import { addText, paragraph, safeLink, wordsOf, type Block, type Inline, type Look, type Paragraph } from '../model.ts';
import { drawingInto } from './drawings.ts';
import { isPage, linkOf, onlyPage } from './fields.ts';
import { mathInto } from './math.ts';
import { joinsNext, lay, lookOf, paraProps, runProps, type ParaProps } from './props.ts';
import type { Flow, Open, Part, Setting, Shared, Story } from './story.ts';
import { stack } from './styles.ts';
import { tableBlocks } from './tables.ts';
import { at, elems, isOn, kid, textIn, toggle, val, type Elem } from './xml-tree.ts';

/** Properties and deleted text: nothing to read. */
const SILENT = new Set(['w:pPr', 'w:rPr', 'w:sdtPr', 'w:sdtEndPr', 'w:del', 'w:moveFrom', 'w:customXmlPr', 'w:smartTagPr', 'w:instrText', 'w:delText', 'w:delInstrText', 'w:sectPr', 'w:fldData', 'w:tblPr', 'w:tblGrid', 'w:trPr', 'w:tcPr']);

interface Field { code: string; shown: boolean; link?: string; page: boolean }
const FIELDS = 40; // so many stand in one another at most; every word asks all of them, and a broken file may never end one

export const newFlow = (): Flow => ({ out: [], carry: [] });
export const PLAIN: Setting = { run: {}, para: {}, depth: 0, margin: false };

export class TextStory implements Story {
  readonly shared: Shared;
  readonly part: Part;
  private fields: Field[] = [];
  private spots: string[] = [];
  private held: { text: string; look: Look }[] = []; // words between a field's begin and its end: its code, unless the end never comes
  constructor(shared: Shared, part: Part) { this.shared = shared; this.part = part; }

  inner(of: Elem, setting: Setting): Block[] {
    const kept = this.fields;
    this.fields = [];
    const flow = newFlow();
    this.blocks(of, flow, setting);
    this.end(flow);
    this.fields = kept;
    return flow.out;
  }

  blocks(of: Elem, flow: Flow, setting: Setting): void {
    for (const one of elems(of)) { if (this.shared.doc.cut) return; this.block(one, flow, setting); }
  }

  block(one: Elem, flow: Flow, setting: Setting): void {
    if (SILENT.has(one.name)) return;
    switch (one.name) {
      case 'w:p': this.paragraph(one, flow, setting); return;
      case 'w:tbl':
        for (const block of tableBlocks(one, this, setting)) if (block.kind === 'table') this.push(block, flow); else flow.out.push(block); // a table that came as plain blocks: they were counted when they were read
        flow.last = undefined;
        return;
      case 'w:bookmarkStart': this.spot(one); return;
      case 'w:altChunk': this.remark('A part of this document was put in from another file and is not shown.'); return;
      case 'mc:AlternateContent': this.either(one, (version) => this.blocks(version, flow, setting)); return;
      case 'm:oMathPara': case 'm:oMath': case 'w:r': case 'w:hyperlink': this.paragraph({ name: 'w:p', attrs: '', kids: [one] }, flow, setting); return;
      default: this.blocks(one, flow, setting);
    }
  }

  /** Text whose paragraph ran on into a next one that never came. */
  end(flow: Flow): void {
    if (flow.carry.length) this.push(paragraph(flow.carry), flow);
    flow.carry = [];
  }

  private push(block: Block, flow: Flow): void {
    const { left, doc } = this.shared;
    const holds = block.kind === 'table' || block.kind === 'box'; // what holds text stays, or the text already read in it would go too
    if (left.blocks-- <= 0) { doc.cut = true; if (!holds) return; }
    if (holds) this.shared.made++;
    if (block.kind !== 'paragraph') flow.last = undefined;
    flow.out.push(block);
  }

  private remark(sentence: string): void { if (!this.shared.doc.remarks.includes(sentence)) this.shared.doc.remarks.push(sentence); }

  private spot(one: Elem): void {
    const name = at(one, 'w:name');
    if (name && name !== '_GoBack') this.spots.push(name);
  }

  private paragraph(p: Elem, flow: Flow, setting: Setting): void {
    const { styles, numbering, theme } = this.shared;
    const pPr = kid(p, 'w:pPr');
    const own = paraProps(pPr, theme);
    const styleId = val(pPr, 'w:pStyle');
    const style = styles.paragraph(styleId);
    const open: Open = { pieces: [flow.carry], boxes: [], paraRun: style.run, setting, paged: false };
    flow.carry = [];
    for (const name of this.spots) open.pieces[0].push({ kind: 'spot', name });
    this.spots = [];
    this.inlines(p, open);
    for (const field of this.fields) field.shown = true; // a code never runs past its paragraph; if its end is missing, the text after it is still text
    for (const { text, look } of this.held) this.text(open, text, look);
    this.held = [];

    if (joinsNext(pPr)) { flow.carry = open.pieces.length > 1 ? open.pieces.flat() : open.pieces[0]; for (const box of open.boxes) this.push(box, flow); return; }
    if (/^(?:drop|margin)$/.test(at(kid(pPr, 'w:framePr'), 'w:dropCap') ?? '')) { flow.carry = open.pieces.flat().map(asUsualSize); return; }
    if (setting.margin && open.paged && !open.boxes.length && !open.pieces.flat().some((inline) => inline.kind === 'picture') && onlyPage(wordsOf(paragraph(open.pieces.flat())))) return;

    const list = own.list ?? style.para.list;
    const mark = list !== undefined && list !== '0' ? numbering.next(list, own.depth ?? style.para.depth, styleId) : undefined;
    const under = lay(styles.base.para, setting.para);
    const para = lay(own.list !== undefined ? lay(lay(under, style.para), mark?.para ?? {}) : lay(lay(under, mark?.para ?? {}), style.para), own);
    if (para.newPage && flow.out.length) this.push({ kind: 'page' }, flow);

    const shape = shapeOf(para);
    const level = style.level ?? (own.outline !== undefined && own.outline < 9 ? own.outline + 1 : undefined);
    if (level) shape.level = level;
    const markLook = mark?.text ? lookOf({ ...stack(styles.base.run, setting.run, style.run, {}, lay(runProps(kid(pPr, 'w:rPr'), theme), mark.run)), underline: mark.run.underline }) : {};
    const alone = open.pieces.length === 1 && open.boxes.length === 0;
    open.pieces.forEach((inlines, index) => {
      if (index) this.push({ kind: 'page' }, flow);
      const first = index === 0;
      if (!alone && !mark?.text && inlines.every((inline) => inline.kind === 'spot')) { this.spots.push(...inlines.flatMap((inline) => (inline.kind === 'spot' ? [inline.name] : []))); return; }
      const next = paragraph(farTabs(inlines, para.far ?? 0), { ...shape });
      if (first && mark?.text) next.mark = { text: mark.text, look: markLook };
      const now = { paragraph: next, style: styleId, close: para.close === true, frame: next.edges ? JSON.stringify(next.edges) : undefined };
      join(flow.last, now);
      this.push(next, flow);
      flow.last = now;
    });
    for (const box of open.boxes) this.push(box, flow);
  }

  private inlines(of: Elem, open: Open): void {
    for (const one of elems(of)) {
      if (SILENT.has(one.name)) continue;
      switch (one.name) {
        case 'w:r': this.run(one, open); break;
        case 'w:bookmarkStart': { const name = at(one, 'w:name'); if (name && name !== '_GoBack') last(open).push({ kind: 'spot', name }); break; }
        case 'w:hyperlink': {
          const anchor = at(one, 'w:anchor');
          const target = this.part.links.get(at(one, 'r:id') ?? '');
          this.linked(target ? safeLink(anchor && !target.includes('#') ? `${target}#${anchor}` : target) : anchor ? `#${anchor}` : undefined, one, open);
          break;
        }
        case 'w:fldSimple': {
          const code = at(one, 'w:instr') ?? '';
          this.fields.push({ code, shown: true, page: isPage(code) });
          this.linked(linkOf(code), one, open);
          this.fields.pop();
          break;
        }
        case 'm:oMath': case 'm:oMathPara': mathInto(one, (text, raise) => this.text(open, text, raise ? { ...this.look(undefined, open), raise } : this.look(undefined, open))); break;
        case 'mc:AlternateContent': this.either(one, (version) => this.inlines(version, open)); break;
        default: this.inlines(one, open);
      }
    }
  }

  private linked(link: string | undefined, of: Elem, open: Open): void {
    const kept = open.link;
    open.link = link ?? kept;
    this.inlines(of, open);
    open.link = kept;
  }

  /** The first version of a piece of the file that gives anything to see; both say the same, so never two. */
  private either(one: Elem, read: (version: Elem) => void): void {
    for (const version of elems(one)) {
      const before = this.shared.made;
      read(version);
      if (this.shared.made > before) return;
    }
  }

  private look(rPr: Elem | undefined, open: Open): Look & { hidden?: boolean } {
    const { styles, theme } = this.shared;
    const own = runProps(rPr, theme);
    const props = stack(styles.base.run, open.setting.run, open.paraRun, styles.character(val(rPr, 'w:rStyle')), own);
    const look: Look & { hidden?: boolean } = lookOf(props);
    if (props.hidden) look.hidden = true;
    return look;
  }

  private run(r: Elem, open: Open): void {
    const { hidden, ...look } = this.look(kid(r, 'w:rPr'), open);
    const all = [...elems(r)];
    for (let index = 0; index < all.length; index++) {
      const one = all[index];
      if (one.name === 'w:fldChar') { this.field(one, open, look); continue; }
      const field = this.fields[this.fields.length - 1];
      if (one.name === 'w:instrText') { if (field && !field.shown && field.code.length < 4_000) field.code += textIn(one); continue; }
      if (hidden || SILENT.has(one.name)) continue;
      if (this.inCode()) { if (one.name === 'w:t') this.held.push({ text: textIn(one), look }); continue; }
      switch (one.name) {
        case 'w:t': case 'w:sym': this.text(open, lettersOf(one, look), look); break;
        case 'w:tab': this.text(open, '\t', look); break;
        case 'w:ptab': this.put(open, { kind: 'gap' }); break;
        case 'w:noBreakHyphen': this.text(open, '\u2011', look); break;
        case 'w:softHyphen': this.text(open, '\u00ad', look); break;
        case 'w:cr': this.put(open, { kind: 'break' }); break;
        case 'w:br': if (at(one, 'w:type') === 'page') open.pieces.push([]); else this.put(open, { kind: 'break' }); break;
        case 'w:pgNum': open.paged = true; break;
        case 'w:footnoteReference': case 'w:endnoteReference': {
          const custom = at(one, 'w:customMarkFollows');
          let mark: string | undefined;
          if (custom !== undefined && isOn(custom)) { // the letters behind it are its mark, and it takes no number
            mark = '';
            while (index + 1 < all.length && !all[index + 1].name.endsWith('Reference')) mark += lettersOf(all[++index], look);
            mark = mark.trim() || '*';
          }
          this.put(open, { kind: 'note', note: this.shared.note(one.name === 'w:footnoteReference' ? 'foot' : 'end', at(one, 'w:id') ?? '', mark) });
          break;
        }
        case 'w:commentReference': this.put(open, { kind: 'note', note: this.shared.note('comment', at(one, 'w:id') ?? '') }); break;
        case 'w:drawing': case 'w:pict': case 'w:object': drawingInto(one, this, open); break;
        case 'mc:AlternateContent': this.either(one, (version) => { for (const inner of elems(version)) if (inner.name === 'w:r') this.run(inner, open); else this.run({ name: 'w:r', attrs: '', kids: [inner] }, open); }); break;
        case 'w:ruby': {
          this.inlines(kid(one, 'w:rubyBase') ?? one, open);
          const above = textIn(kid(one, 'w:rt')).trim();
          if (above) this.text(open, ` (${above})`, look);
          break;
        }
        default: this.inlines(one, open);
      }
    }
  }

  /** The three marks around a field: its code, then what it last came to, then its end. */
  private field(one: Elem, open: Open, look: Look): void {
    const kind = at(one, 'w:fldCharType');
    if (kind === 'begin') {
      const form = kid(one, 'w:ffData');
      const box = kid(form, 'w:checkBox');
      const choices = kid(form, 'w:ddList');
      if (!this.inCode()) {
        if (box) this.text(open, toggle(box, 'w:checked') ?? toggle(box, 'w:default') ? '☒' : '☐', look);
        if (choices) this.text(open, at([...elems(choices, 'w:listEntry')][Number(val(choices, 'w:result') ?? 0)], 'w:val') ?? '', look);
      }
      this.fields.push({ code: '', shown: false, page: false });
      if (this.fields.length > FIELDS) this.fields.shift();
    } else if (kind === 'separate') {
      const field = this.fields[this.fields.length - 1];
      if (!field) return;
      field.shown = true;
      field.link = linkOf(field.code);
      field.page = isPage(field.code);
      if (field.page) open.paged = true;
    } else if (kind === 'end') { const field = this.fields.pop(); if (field && isPage(field.code)) open.paged = true; }
    if (!this.inCode()) this.held = []; // it ended as it should: those words belonged to the code
  }

  private inCode(): boolean { return this.fields.some((field) => !field.shown); }

  private link(open: Open): string | undefined {
    for (let index = this.fields.length - 1; index >= 0; index--) if (this.fields[index].link) return this.fields[index].link;
    return open.link;
  }

  text(open: Open, text: string, look: Look): void {
    if (!text) return;
    if (this.fields.some((field) => field.page)) open.paged = true;
    this.shared.made++;
    addText(last(open), text, look, this.link(open));
  }

  put(open: Open, inline: Inline): void {
    if (inline.kind === 'picture' || inline.kind === 'note') this.shared.made++;
    const link = inline.kind === 'picture' ? inline.link ?? this.link(open) : undefined;
    last(open).push(inline.kind === 'picture' && link ? { ...inline, link } : inline);
  }
}

/** Neighbours of one style can do without the room between them, and those with the same frame stand in one. */
function join(before: Flow['last'], now: NonNullable<Flow['last']>): void {
  if (!before) return;
  if (before.style === now.style) {
    if (now.close) now.paragraph.before = 0;
    if (before.close) before.paragraph.after = 0;
  }
  if (now.frame !== undefined && now.frame === before.frame) {
    before.paragraph.edges = { ...before.paragraph.edges, bottom: undefined };
    now.paragraph.edges = { ...now.paragraph.edges, top: undefined };
  }
}

/** The letters a piece of a run gives: typed ones, or a symbol put in by hand. */
function lettersOf(one: Elem, look: Look): string {
  if (one.name === 'w:t') { const text = textIn(one); return plainLetters(at(one, 'xml:space') === 'preserve' ? text : text.trim(), look.font); }
  const code = one.name === 'w:sym' ? parseInt(at(one, 'w:char') ?? '', 16) : 0;
  return code > 0 && code < 0x11_0000 ? fromSymbolFont(at(one, 'w:font'), code) ?? plainLetters(String.fromCodePoint(code), undefined) : '';
}

const last = (open: Open): Inline[] => open.pieces[open.pieces.length - 1];
const asUsualSize = (inline: Inline): Inline => (inline.kind === 'text' ? { ...inline, look: { ...inline.look, size: undefined } } : inline);

/** The last tabs of a line lead to its middle or far side when the paragraph has such stops; the ones before are only room. */
function farTabs(inlines: Inline[], stops: number): Inline[] {
  if (stops <= 0) return inlines;
  const out: Inline[] = [];
  let left = stops;
  for (let index = inlines.length - 1; index >= 0; index--) {
    const inline = inlines[index];
    if (inline.kind !== 'text' || left <= 0 || !inline.text.includes('\t')) { out.push(inline); continue; }
    let rest = inline.text;
    for (let tab = rest.lastIndexOf('\t'); tab >= 0 && left > 0; tab = rest.lastIndexOf('\t')) {
      if (tab < rest.length - 1) out.push({ ...inline, text: rest.slice(tab + 1) });
      out.push({ kind: 'gap' });
      rest = rest.slice(0, tab);
      left--;
    }
    if (rest) out.push({ ...inline, text: rest });
  }
  return out.reverse();
}

function shapeOf(para: ParaProps): Partial<Paragraph> {
  const out: Partial<Paragraph> = {};
  if (para.align && para.align !== 'start') out.align = para.align;
  if (para.rtl) out.rtl = true;
  if (para.start) out.indent = para.start;
  if (para.first) out.first = para.first;
  if (para.end) out.indentEnd = para.end;
  if (para.before) out.before = para.before;
  if (para.after) out.after = para.after;
  if (para.lines) out.lines = para.lines;
  if (para.ground && para.ground !== 'none') out.ground = para.ground;
  if (para.edges) out.edges = para.edges;
  return out;
}
