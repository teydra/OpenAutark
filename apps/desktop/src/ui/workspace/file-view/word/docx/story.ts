// What the readers of one docx share: the file, its styles and lists, the document being filled, and how much still fits in. A
// "story" is one part with text in it (the body, a header, a note); each has its own list of pictures and links.
// Owns: these shapes and the work that waits until the text is read (pictures, charts). Never: reads an element.

import type { Zip } from '../../unzip.ts';
import type { Block, FlowDocument, Inline, Look, Note, Paragraph } from '../model.ts';
import type { Numbering } from './numbering.ts';
import type { ParaProps, RunProps } from './props.ts';
import type { Styles } from './styles.ts';
import type { Theme } from './theme.ts';
import type { Elem } from './xml-tree.ts';

export interface Shared {
  zip: Zip;
  theme: Theme;
  styles: Styles;
  numbering: Numbering;
  doc: FlowDocument;
  /** What still fits (WORD_LIMITS); at 0 the document is cut. */
  left: { blocks: number; cells: number };
  /** Everything put on the page so far: tells whether a piece of the file gave anything to see. */
  made: number;
  /** The place of a note in doc.notes; its text is read later. */
  note(kind: Note['kind'], id: string, mark?: string): number;
  picture(target: string): Promise<Blob | undefined>;
  /** Runs once the text is read, one after the other. */
  later: (() => Promise<void>)[];
}

/** A part and what it refers to, by relationship id: files inside the package, and addresses. */
export interface Part { name: string; files: Map<string, string>; links: Map<string, string> }

/** Where a block stands: the look its table gives it, how deep it is, and whether on a header or footer. */
export interface Setting { run: RunProps; para: ParaProps; depth: number; margin: boolean }

/** A list of blocks being filled, and what waits for the next paragraph of it. */
export interface Flow {
  out: Block[];
  carry: Inline[];
  last?: { paragraph: Paragraph; style: string | undefined; close: boolean; frame?: string };
}

/** The paragraph being filled. A page break inside it starts a new piece. */
export interface Open {
  pieces: Inline[][];
  /** Text boxes and the like: they stand below the paragraph they hang on. */
  boxes: Block[];
  paraRun: RunProps;
  setting: Setting;
  link?: string;
  /** Whether a page number stands in it. */
  paged: boolean;
}

export interface Story {
  readonly shared: Shared;
  readonly part: Part;
  /** The blocks inside `of`, in a list of their own. */
  inner(of: Elem, setting: Setting): Block[];
  put(open: Open, inline: Inline): void;
  text(open: Open, text: string, look: Look): void;
}
