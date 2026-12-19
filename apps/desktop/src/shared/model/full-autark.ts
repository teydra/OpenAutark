// Full Autark's shape for the window and the runtime (runtime/security/full-autark.ts): its state, the drawing and the
// words the person signs. Owns: these. Never: reads or stores anything.

/** One line of the drawing: x, y, x, y … as shares (0–1) of the field. */
export type Stroke = number[];

export interface FullAutarkState {
  on: boolean;
  /** When the person last signed, the drawing (a person's session only) and the words they signed. */
  signedAt?: number;
  signature?: Stroke[];
  words?: string;
}

export const MAX_STROKES = 200;
export const MAX_POINTS = 5000;

/** What stands above the signature field, and is kept with the signature. */
export const FULL_AUTARK_WORDS = 'In Full Autark, managers keep working until they decide to stop or you stop them. They act on this PC and in your accounts without asking first, except where a switch says Ask. They can make mistakes, use up your plan and cause damage. You are responsible for what they do. As far as the law allows, the makers of Autark are not liable for it.';

/** A signature, not a click or a dot: enough points, and some width. */
export function drawnEnough(strokes: readonly Stroke[]): boolean {
  const xs = strokes.flatMap((line) => line.filter((_, i) => i % 2 === 0));
  return xs.length >= 8 && Math.max(...xs) - Math.min(...xs) >= 0.1;
}
