// The screen of a terminal nobody sees: takes what a program writes and says which text stands on which row.
// It knows what Claude Code and Windows' console use: placing the cursor, clearing, inserting, scrolling a part, and which
// text is faint (the example in an empty input line is; typed and spoken words are not).
// Owns: the cells and their faint mark. Never: starts or answers a program, or writes down what it showed.

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|\p{Emoji_Presentation}/u;
const JOINS = /^[\p{M}\u200d]$/u;
const CSI = /^\x1b\[([?<>=]?)([0-9;:]*)[ -/]*([@-~])/;
/** Window titles and questions to the terminal: nothing of them stands on the screen. */
const STRING = /^\x1b[\]P_^][^\x07\x1b]*(?:\x07|\x1b\\)/;
const SHORT = /^\x1b(?:[()][A-Z0-9]|[=>78DEHMc])/;
/** A sequence cut off by the end of a chunk waits for the next one, up to this length. */
const MAX_REST = 4096;

interface Cell { text: string; faint: boolean }

export class Screen {
  private readonly cols: number;
  private readonly rows: number;
  private cells: Cell[][];
  private x = 0;
  private y = 0;
  private top = 0;
  private bottom: number;
  private faint = false;
  private rest = '';

  constructor(cols: number, rows: number) {
    this.cols = cols;
    this.rows = rows;
    this.bottom = rows - 1;
    this.cells = Array.from({ length: rows }, () => this.blankRow());
  }

  feed(chunk: string): void {
    const text = this.rest + chunk;
    this.rest = '';
    for (let i = 0; i < text.length;) {
      const char = String.fromCodePoint(text.codePointAt(i)!);
      if (char === '\x1b') {
        const tail = text.slice(i, i + MAX_REST);
        const csi = CSI.exec(tail);
        const known = csi ?? STRING.exec(tail) ?? SHORT.exec(tail);
        if (!known && tail.length < MAX_REST) { this.rest = tail; return; }
        if (csi) this.control(csi[1]!, csi[2]!.split(/[;:]/).map((part) => Number.parseInt(part, 10) || 0), csi[3]!);
        i += known ? known[0].length : 1;
        continue;
      }
      if (char === '\r') this.x = 0;
      else if (char === '\n') this.down();
      else if (char === '\b') this.x = Math.max(0, this.x - 1);
      else if (char >= ' ' && char !== '\x7f') this.put(char);
      i += char.length;
    }
  }

  /** Each row's text, without the blanks at its end. */
  lines(): string[] {
    return this.cells.map((row) => row.map((cell) => cell.text).join('').trimEnd());
  }

  /** Each row without its faint text. */
  firm(): string[] {
    return this.cells.map((row) => row.map((cell) => (cell.faint ? ' '.repeat(cell.text.length) : cell.text)).join('').trimEnd());
  }

  private blankRow(): Cell[] {
    return Array.from({ length: this.cols }, () => ({ text: ' ', faint: false }));
  }

  private put(char: string): void {
    if (JOINS.test(char)) {
      const before = this.cells[this.y]![this.x - 1];
      if (before) before.text += char;
      return;
    }
    const width = WIDE.test(char) ? 2 : 1;
    if (this.x + width > this.cols) { this.x = 0; this.down(); }
    const row = this.cells[this.y]!;
    row[this.x] = { text: char, faint: this.faint };
    if (width === 2 && this.x + 1 < this.cols) row[this.x + 1] = { text: '', faint: this.faint };
    this.x += width;
  }

  private down(): void {
    if (this.y === this.bottom) this.scroll(this.top, 1);
    else if (this.y < this.rows - 1) this.y++;
  }

  /** Moves the rows from `from` to the end of the scrolled part up by `by` (negative: down); blank rows fill the gap. */
  private scroll(from: number, by: number): void {
    const height = this.bottom - from + 1;
    if (height <= 0) return;
    const count = Math.min(height, Math.abs(by));
    const part = this.cells.slice(from, this.bottom + 1);
    const blank = Array.from({ length: count }, () => this.blankRow());
    this.cells.splice(from, height, ...(by > 0 ? [...part.slice(count), ...blank] : [...blank, ...part.slice(0, height - count)]));
  }

  private clear(row: number, from: number, to: number): void {
    for (let x = from; x < Math.min(to, this.cols); x++) this.cells[row]![x] = { text: ' ', faint: false };
  }

  private clearAll(): void {
    this.cells = Array.from({ length: this.rows }, () => this.blankRow());
  }

  private control(mark: string, n: number[], kind: string): void {
    if (mark) {
      // the program's own full screen starts and ends with an empty one
      if (mark === '?' && (kind === 'h' || kind === 'l') && n.includes(1049)) { this.clearAll(); this.x = 0; this.y = 0; }
      return;
    }
    const first = n[0] ?? 0;
    const count = Math.max(1, first);
    const row = this.cells[this.y]!;
    const right = (x: number) => Math.max(0, Math.min(this.cols - 1, x));
    const deep = (y: number) => Math.max(0, Math.min(this.rows - 1, y));
    if (kind === 'H' || kind === 'f') { this.y = deep(count - 1); this.x = right((n[1] || 1) - 1); }
    else if (kind === 'A') this.y = deep(this.y - count);
    else if (kind === 'B') this.y = deep(this.y + count);
    else if (kind === 'C') this.x = right(this.x + count);
    else if (kind === 'D') this.x = right(this.x - count);
    else if (kind === 'E') { this.y = deep(this.y + count); this.x = 0; }
    else if (kind === 'F') { this.y = deep(this.y - count); this.x = 0; }
    else if (kind === 'G') this.x = right(count - 1);
    else if (kind === 'd') this.y = deep(count - 1);
    else if (kind === 'K') this.clear(this.y, first === 0 ? this.x : 0, first === 1 ? this.x + 1 : this.cols);
    else if (kind === 'J') this.clearScreen(first);
    else if (kind === 'X') this.clear(this.y, this.x, this.x + count);
    else if (kind === 'P') { row.splice(this.x, count); row.push(...this.blankRow().slice(row.length)); }
    else if (kind === '@') { row.splice(this.x, 0, ...this.blankRow().slice(0, count)); row.length = this.cols; }
    else if (kind === 'L') this.scroll(this.y, -count);
    else if (kind === 'M') this.scroll(this.y, count);
    else if (kind === 'S') this.scroll(this.top, count);
    else if (kind === 'T') this.scroll(this.top, -count);
    else if (kind === 'r') { this.top = deep((first || 1) - 1); this.bottom = deep((n[1] || this.rows) - 1); this.x = 0; this.y = 0; }
    else if (kind === 'm') this.paint(n);
  }

  private clearScreen(what: number): void {
    if (what >= 2) { this.clearAll(); return; }
    this.clear(this.y, what === 1 ? 0 : this.x, what === 1 ? this.x + 1 : this.cols);
    for (let row = what === 1 ? 0 : this.y + 1; row < (what === 1 ? this.y : this.rows); row++) this.clear(row, 0, this.cols);
  }

  /** Of colours and weights only "faint" counts. The numbers behind 38, 48 and 58 are a colour (38;2;r;g;b, 38;5;n), not marks. */
  private paint(n: number[]): void {
    for (let i = 0; i < n.length; i++) {
      const one = n[i]!;
      if (one === 38 || one === 48 || one === 58) i += n[i + 1] === 2 ? 4 : 2;
      else if (one === 2) this.faint = true;
      else if (one === 0 || one === 22) this.faint = false;
    }
  }
}
