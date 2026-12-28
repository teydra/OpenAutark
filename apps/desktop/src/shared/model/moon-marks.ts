// What Moonwalk writes and draws over the person's screen: a short text, a circle around a place, an arrow to it.
// Owns: the shapes, their limits and what an order from the engine may hold. Never: draws (main/moon-layer.ts) or keeps the list (runtime/moonwalk/marks.ts).
// Places are physical screen px, the same as computer.screenshot and pointer-input use.

export interface MarkPoint { x: number; y: number }
export interface MarkBox extends MarkPoint { width: number; height: number }

interface MarkLook {
  /** The MoonHandle id of the job that draws; its marks go with it. */
  job?: string;
  /** #rrggbb: the text's, the circle's or the arrow's. */
  color?: string;
  /** #rrggbb behind the words. */
  background?: string;
  /** Gone after so long; without it, it stays until its ✕, `clear` or MARK_AFTER_MS past the end of its job. */
  ms?: number;
}

export type MoonMarkOrder = MarkLook & (
  /** Without `at` it stands at the top centre, below the panel. */
  | { kind: 'text'; text: string; at?: MarkPoint }
  | { kind: 'circle'; box: MarkBox; text?: string }
  | { kind: 'arrow'; to: MarkPoint; from?: MarkPoint; text?: string }
);

export type MoonMark = MoonMarkOrder & { id: string };

/** Event payload 'moonwalk.marks': everything that stands on the screen now. */
export interface MoonMarks { at: number; marks: MoonMark[] }

export const MARK_LIMITS = { marks: 12, text: 600, label: 160, ms: 10 * 60_000 } as const;
/** A job often ends with "press here": what it drew stays this long after its end. */
export const MARK_AFTER_MS = 30_000;

const COLOR = /^#[0-9a-f]{6}$/i;

const clip = (text: string, max: number): string => {
  const words = text.trim();
  return words.length > max ? `${words.slice(0, max - 1).trimEnd()}…` : words;
};

const num = (n: number, name: string): number => {
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number of screen px`);
  return Math.round(n);
};

const spot = (point: MarkPoint, name: string): MarkPoint => ({ x: num(point.x, `${name}.x`), y: num(point.y, `${name}.y`) });

/** The order as it may stand on the screen; throws where a place or the words are missing. */
export function cleanMark(order: MoonMarkOrder): MoonMarkOrder {
  const look: MarkLook = {
    ...(order.job ? { job: order.job } : {}),
    ...(order.color && COLOR.test(order.color) ? { color: order.color } : {}),
    ...(order.background && COLOR.test(order.background) ? { background: order.background } : {}),
    ...(order.ms !== undefined && order.ms > 0 ? { ms: Math.min(order.ms, MARK_LIMITS.ms) } : {}),
  };
  if (order.kind === 'text') {
    const text = clip(order.text, MARK_LIMITS.text);
    if (!text) throw new Error('a text mark needs its words');
    return { ...look, kind: 'text', text, ...(order.at ? { at: spot(order.at, 'at') } : {}) };
  }
  const words = order.text ? clip(order.text, MARK_LIMITS.label) : '';
  const label = words ? { text: words } : {};
  if (order.kind === 'circle') {
    const width = Math.max(1, num(order.box.width, 'box.width'));
    const height = Math.max(1, num(order.box.height, 'box.height'));
    return { ...look, ...label, kind: 'circle', box: { ...spot(order.box, 'box'), width, height } };
  }
  return { ...look, ...label, kind: 'arrow', to: spot(order.to, 'to'), ...(order.from ? { from: spot(order.from, 'from') } : {}) };
}

/** The place a mark speaks of: it is drawn on the display that holds this point. Without one it stands on the person's display. */
export function markPlace(mark: MoonMarkOrder): MarkPoint | undefined {
  if (mark.kind === 'text') return mark.at;
  if (mark.kind === 'arrow') return mark.to;
  return { x: mark.box.x + mark.box.width / 2, y: mark.box.y + mark.box.height / 2 };
}

declare module '../api/methods.ts' {
  interface Methods {
    'moonwalk.marks': { params: void; result: MoonMarks };
    /** The person's ✕ on one mark; without an id all of them. */
    'moonwalk.unmark': { params: { id?: string }; result: MoonMarks };
  }
}
