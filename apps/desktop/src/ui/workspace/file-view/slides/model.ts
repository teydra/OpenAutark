// A presentation as plain data (24.12.2026): what a reader (parse.ts) makes of a file and SlideDrawing.tsx draws. All
// inheritance is settled in it – a shape knows its own place, colours and letters, so the drawing asks nobody else. Lengths are
// points (1/72 inch), angles degrees clockwise, colours "#rrggbb" with their own alpha. A slide is read when it comes near the
// screen, and so is a picture: a deck may hold hundreds of both.
// Owns: the shape of that data and its limits. Never: reads a file, or draws.

/** How much of one file is taken in; what lies beyond is said on the page (Slide.left). */
export const SLIDE_LIMITS = {
  slides: 2_000,
  /** Elements of one part's XML. */
  nodes: 300_000,
  /** Shapes on one slide, those inside groups too. */
  shapes: 2_500,
  /** Groups inside groups. */
  depth: 16,
  cells: 4_000,
  /** Letters on one slide. */
  letters: 200_000,
};

/** What may still be taken in of one slide; `left`: something was not. */
export interface Room { shapes: number; letters: number; cells: number; left: boolean }
export const roomOf = (left: boolean): Room => ({ shapes: SLIDE_LIMITS.shapes, letters: SLIDE_LIMITS.letters, cells: SLIDE_LIMITS.cells, left });

export interface Paint { color: string; alpha: number }

/** What is cut off a picture at each side, as shares of it (0.1: a tenth); below 0 the picture leaves room there. */
export interface Crop { left: number; top: number; right: number; bottom: number }

export type Fill =
  | ({ kind: 'color' } & Paint)
  /** `angle`: where the colours run to (0: to the right, 90: down). `round`: from the middle outwards. */
  | { kind: 'gradient'; stops: ({ at: number } & Paint)[]; angle: number; round: boolean }
  /** `part`: what Deck.picture knows the picture by. `cover`: it fills the shape in its own proportions instead of being stretched. */
  | { kind: 'picture'; part: string; crop: Crop; cover: boolean; alpha: number };

export type LineEnd = 'triangle' | 'open' | 'oval' | 'diamond';
export interface Line extends Paint {
  width: number;
  /** Lengths of dash and gap, in line widths; none: a plain line. */
  dash?: number[];
  start?: LineEnd;
  end?: LineEnd;
}

export interface Shadow extends Paint { x: number; y: number; blur: number }

/** Where something lies on the slide, or inside its group. `turn`: around its middle. */
export interface Box { x: number; y: number; w: number; h: number; turn: number; flipX: boolean; flipY: boolean }

/** Letters of one look. A line break is a "\n" in the text. */
export interface Run extends Paint {
  text: string;
  size: number;
  /** A finished CSS font-family list (fonts.ts), safe to use as it is. */
  font: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  caps?: 'all' | 'small';
  /** Above (+) or below (–) the line, as a share of the size. */
  raise?: number;
  /** Extra room between letters. */
  spacing?: number;
  /** http, https, mailto or tel. */
  link?: string;
  mark?: Paint;
}

export interface Bullet extends Paint { text: string; size: number; font: string }

export interface Paragraph {
  runs: Run[];
  align: 'left' | 'center' | 'right' | 'justify';
  rtl: boolean;
  /** Room at its start, and the first line's own offset from there (below 0: the bullet hangs in it). */
  margin: number;
  indent: number;
  before: number;
  after: number;
  /** A share of a usual line, or points. */
  line: { share: number } | { points: number };
  bullet?: Bullet;
  /** The size of an empty paragraph, and the least height of its lines. */
  size: number;
}

export interface TextBody {
  paragraphs: Paragraph[];
  /** Left, top, right, bottom. */
  pad: [number, number, number, number];
  anchor: 'top' | 'middle' | 'bottom';
  /** The whole text stands in the middle, however its lines are set. */
  centered: boolean;
  wrap: boolean;
  /** Its size was made smaller by the program so that it fits (1: not). `fits`: it always fits there, so it may shrink further here. */
  scale: number;
  fits: boolean;
  /** Reads downwards (90) or upwards (270). */
  turn: 0 | 90 | 270;
  columns: number;
}

export interface Cell {
  text: TextBody;
  across: number;
  down: number;
  fill?: Fill | null;
  /** Left, top, right, bottom. */
  lines: (Line | null)[];
}

/** A chart's numbers. A form nothing here draws is 'words': shown as a small table. */
export interface Chart {
  form: 'column' | 'bar' | 'line' | 'area' | 'pie' | 'ring' | 'words';
  stacked: 'no' | 'yes' | 'full';
  title: string;
  labels: string[];
  /** A second value axis may count orders where the first shows a percentage. */
  series: { name: string; color: string; values: (number | null)[]; percent: boolean }[];
  /** A pie's slices, in the order of the labels. */
  slices: string[];
}

interface Placed { box: Box; alt?: string }
export type Shape =
  | (Placed & {
    kind: 'shape';
    /** The outline as an SVG path in points from the box's corner. `open`: a line, never filled. */
    path: string;
    open: boolean;
    fill: Fill | null;
    line: Line | null;
    shadow?: Shadow;
    text?: TextBody;
    link?: string;
    /** A video or a sound: what Deck.media knows it by. */
    media?: string;
  })
  | (Placed & { kind: 'table'; columns: number[]; rows: { height: number; cells: Cell[] }[] })
  | (Placed & { kind: 'chart'; chart: Chart; text: Run })
  /** The boxes in `shapes` count from the group's corner. */
  | (Placed & { kind: 'group'; shapes: Shape[] });

export interface Slide {
  /** The number people see, which need not be its place in the deck. */
  number: number;
  /** Left out when the presentation is shown. */
  hidden: boolean;
  ground: Fill | null;
  shapes: Shape[];
  /** Text without a place (an old file gives no more than that): drawn as plain lines. */
  words: string[];
  /** The speaker's notes, one line each. */
  notes: string[];
  /** Not everything of it is here (SLIDE_LIMITS). */
  left: boolean;
}

export interface Deck {
  width: number;
  height: number;
  count: number;
  /** Slides beyond SLIDE_LIMITS, which are not here. */
  more: number;
  /** Slide `index` from 0; read when it is asked for, then kept. */
  slide(index: number): Promise<Slide>;
  /** A picture with its type; null when a page cannot draw it, or the file does not hold it. */
  picture(part: string): Promise<Blob | null>;
  /** A video or a sound inside the file, to open on its own; throws CannotShow for one that is too large. */
  media(part: string): Promise<{ name: string; mime: string; blob: Blob } | null>;
}

export const NO_CROP: Crop = { left: 0, top: 0, right: 0, bottom: 0 };

/** A slide of plain lines, for a file that says no more than that. */
export const plainSlide = (number: number, words: string[], notes: string[] = []): Slide => ({ number, hidden: false, ground: null, shapes: [], words, notes, left: false });

/** A deck that is already read as a whole (an old file): its slides in their order, pictures by their names. */
export function deckOf(slides: Slide[], size = { width: 720, height: 540 }, pictures: ReadonlyMap<string, Blob> = new Map()): Deck {
  return {
    ...size, count: slides.length, more: 0,
    slide: (index) => Promise.resolve(slides[index]!),
    picture: (part) => Promise.resolve(pictures.get(part) ?? null),
    media: () => Promise.resolve(null),
  };
}
