// An old Word file does not wrap its tables: one mark ends a cell, another ends a row, and each paragraph says in how many tables it
// stands. Files of some other programs do not even say that; there an empty cell after others ends the row.
// Owns: sorting paragraphs into cells, rows and tables, also a table inside a cell. Never: reads the file or lays out columns (rows.ts).

import { WORD_LIMITS, type Block, type Cell, type Paragraph } from '../word/model.ts';
import type { Para } from './pieces.ts';
import { Draft, type Shape } from './rows.ts';

/** `blocks`: what stands in the open cell so far; on the lowest level the text itself. */
interface Level { blocks: Block[]; cells: Cell[]; draft?: Draft }

export class Flow {
  readonly blocks: Block[] = [];
  /** A table stands so deep inside others that only its words are kept. */
  deep = false;
  private readonly levels: Level[] = [{ blocks: this.blocks, cells: [] }];
  private readonly drafts: Draft[] = [];

  /** Takes a finished paragraph and the mark that ends it: 7 for a cell or row, anything else for a paragraph. */
  add(line: Paragraph, mark: number, para: Para): void {
    let { depth, row, cell } = para;
    if (mark === 7) {
      row = depth ? row : !line.inlines.length && !!this.levels[1]?.cells.length;
      cell = true;
      depth = 1;
    } else if (depth > WORD_LIMITS.nesting) {
      this.deep = true;
      row = cell = false;
      depth = WORD_LIMITS.nesting;
    }
    this.reach(depth);
    const level = this.levels[depth];
    if (row && depth) {
      this.endRow(depth, para.shape);
      if (line.inlines.length) this.levels[depth - 1].blocks.push(line);
    } else if (cell && depth) {
      // behind a table inside a cell the format demands an empty paragraph: no room is kept for it
      if (line.inlines.length || level.blocks.at(-1)?.kind !== 'table') level.blocks.push(line);
      level.cells.push({ blocks: level.blocks, across: 1, down: 1 });
      level.blocks = [];
      if (level.cells.length >= WORD_LIMITS.columns) this.endRow(depth, null);
    } else level.blocks.push(line);
  }

  /** Closes what is still open and lays out the tables. False: at least one of them does not say how its columns stand. */
  settle(cut: boolean): boolean {
    // the row at which a document too long was cut has no end: on its own it does not cost the rows above their columns
    if (cut) for (const level of this.levels) level.draft = undefined;
    this.reach(0);
    let sure = true;
    for (const draft of this.drafts) sure = draft.settle() && sure;
    return sure;
  }

  /** Opens or closes tables until the text stands in `depth` of them. A row without its end mark keeps its words. */
  private reach(depth: number): void {
    while (this.levels.length - 1 > depth) {
      this.endRow(this.levels.length - 1, undefined);
      this.levels.pop();
    }
    while (this.levels.length - 1 < depth) this.levels.push({ blocks: [], cells: [] });
  }

  private endRow(depth: number, shape: Shape | null | undefined): void {
    const level = this.levels[depth];
    const outside = this.levels[depth - 1].blocks;
    if (level.cells.length) {
      if (!level.draft || outside.at(-1) !== level.draft.table || !level.draft.takes(shape)) {
        level.draft = new Draft();
        this.drafts.push(level.draft);
        outside.push(level.draft.table);
      }
      level.draft.add({ cells: level.cells }, shape);
    }
    for (const one of level.blocks) outside.push(one);
    level.cells = [];
    level.blocks = [];
  }
}
