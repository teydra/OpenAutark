// RTF describes a table as a succession of paragraphs with cell and row ends interspersed. Where the next paragraph goes
// depends on these ends, not the formatting groups: a brace does not necessarily end a paragraph or a row.
// Owns: the current line, table and paragraph controls, and plain text from a mail's embedded HTML. Never: loads HTML in a browser.

import { xmlTokens } from '../../../../shared/files/xml-scan.ts';
import { addText, paragraph, WORD_LIMITS, type Block, type FlowDocument, type Inline, type Look, type Paragraph, type Row, type Table } from './model.ts';

export interface Budget { blocks: number; cells: number; inlines: number; letters: number; pictures: number }
export const budget = (): Budget => ({ blocks: WORD_LIMITS.blocks, cells: WORD_LIMITS.cells, inlines: 200_000, letters: 8_000_000, pictures: 500 });

export class Flow {
  private readonly doc: FlowDocument;
  private readonly out: Block[];
  private readonly left: Budget;
  private line = paragraph();
  private table?: Table;
  private row?: Row;
  private cell: Block[] = [];
  private right = 0;
  private column = 0;

  constructor(doc: FlowDocument, out: Block[], left: Budget) {
    this.doc = doc;
    this.out = out;
    this.left = left;
  }

  private take(key: keyof Budget, n = 1): boolean {
    if (this.doc.cut) return false;
    this.left[key] -= n;
    if (this.left[key] < 0) { this.doc.cut = true; return false; }
    return true;
  }

  mark(text: string, look: Look): void {
    if (text.trim()) this.line.mark = { text: text.trim(), look };
  }

  text(text: string, look: Look, para: Partial<Paragraph>, link?: string): void {
    if (!text || !this.take('letters', text.length) || !this.take('inlines')) return;
    if (!this.line.inlines.length) Object.assign(this.line, para);
    addText(this.line.inlines, text, look, link);
  }

  push(inline: Inline, para: Partial<Paragraph>): void {
    if (!this.take('inlines')) return;
    if (!this.line.inlines.length) Object.assign(this.line, para);
    this.line.inlines.push(inline);
  }

  private endLine(force = false): void {
    if (!force && !this.line.inlines.length && !this.line.mark) return;
    if (!this.take('blocks')) return;
    if (this.row) this.cell.push(this.line);
    else this.out.push(this.line);
    this.line = paragraph();
  }

  private endCell(): void {
    this.endLine();
    if (!this.row) return;
    if (this.row.cells.length >= WORD_LIMITS.columns) { this.doc.cut = true; return; }
    if (!this.take('cells')) return;
    this.row.cells.push({ across: 1, down: 1, blocks: this.cell });
    this.cell = [];
  }

  finish(): void {
    this.endLine();
    if (!this.row) return;
    if (this.cell.length) this.endCell();
    this.row = undefined;
  }

  control(name: string, n: number, para: Partial<Paragraph>): void {
    switch (name) {
      case 'par': this.endLine(true); break;
      case 'line': this.push({ kind: 'break' }, para); break;
      case 'page':
        this.endLine();
        if (!this.row && this.take('blocks')) this.out.push({ kind: 'page' });
        break;
      case 'qc': para.align = 'center'; break;
      case 'qj': para.align = 'justify'; break;
      case 'qr': para.align = 'end'; break;
      case 'ql': para.align = 'start'; break;
      case 'li': para.indent = n / 20; break;
      case 'ri': para.indentEnd = n / 20; break;
      case 'fi': para.first = n / 20; break;
      case 'sb': para.before = n / 20; break;
      case 'sa': para.after = n / 20; break;
      case 'rtlpar': para.rtl = true; break;
      case 'ltrpar': para.rtl = false; break;
      case 'trowd': {
        this.finish();
        if (!this.take('blocks')) return;
        const last = this.out.at(-1);
        if (last?.kind === 'table') this.table = last;
        else { this.table = { kind: 'table', rows: [], widths: [] }; this.out.push(this.table); }
        this.row = { cells: [] };
        this.table.rows.push(this.row);
        this.right = this.column = 0;
        break;
      }
      case 'trhdr': if (this.row) this.row.header = n !== 0; break;
      case 'trleft': this.right = n; break;
      case 'cellx':
        if (this.row && this.table && this.column < WORD_LIMITS.columns) {
          this.table.widths[this.column++] ??= Math.max(0, n - this.right) / 20;
          this.right = n;
        }
        break;
      case 'cell': this.endCell(); break;
      case 'row': this.finish(); break;
    }
  }
}

const hidden = new Set(['head', 'style', 'title', 'script', 'noscript', 'template']);
const line = new Set(['address', 'article', 'div', 'p', 'br', 'li', 'tr', 'hr', 'section', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

/** A mail tagged fromhtml1 interleaves tags, visible text and an RTF fallback. Only the first two have been collected here. */
export function mailText(html: string, flow: Flow): void {
  let hiding = '';
  let pending = '';
  let hasText = false;
  for (const token of xmlTokens(html)) {
    if (token.kind === 'text') {
      if (hiding) continue;
      const text = token.text.replace(/&nbsp;/gi, ' ').replace(/[ \r\n\t]+/g, ' ');
      if (!text.trim()) { if (!pending) pending = ' '; continue; }
      if (pending === '\n' && hasText) flow.control('par', 0, {});
      else if (pending && hasText) flow.text(pending, {}, {});
      flow.text(pending === '\n' || !hasText ? text.trimStart() : text, {}, {});
      hasText = true;
      pending = '';
      continue;
    }
    const name = token.name.toLowerCase();
    if (hiding) {
      if (token.kind === 'close' && name === hiding) hiding = '';
      continue;
    }
    if (hidden.has(name) && token.kind === 'open' && !token.empty) hiding = name;
    else if (line.has(name)) pending = '\n';
    else if ((name === 'td' || name === 'th') && pending !== '\n') pending = '\t';
  }
  flow.finish();
}
