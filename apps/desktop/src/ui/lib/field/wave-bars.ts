// The text field island (lib/field/, Einfach-Runde 2 point 29): how the one waveform (Wave.tsx) looks and paints – its bars
// from the dictation's levels, the newest on the right, on a canvas of fixed size: the composer's spacer (WAVE_FIELD, D13).
// Owns: the look, the bar heights and the painting. Never: when to paint (Wave.tsx) or the levels (lib/dictation.ts).

/** How a wave looks: `bars` bars `bar` px wide every `pitch` px, `height` px high. */
export interface WaveLook { bars: number; pitch: number; bar: number; height: number }

/** The composer's: 56 × 24 px, thin bars close together. */
export const WAVE_FIELD: WaveLook = { bars: 28, pitch: 2, bar: 1.2, height: 24 };

/** The canvas width of a look (whole px). */
export const waveWidth = (look: WaveLook): number => Math.ceil(look.bars * look.pitch - (look.pitch - look.bar));

/** Bar heights (px) for the newest `bars` levels, oldest first; a quiet bar keeps a 2 px dot. */
export function barHeights(levels: readonly number[] | null, look: Pick<WaveLook, 'bars' | 'height'>): number[] {
  const shown = levels ? levels.slice(-look.bars) : [];
  return Array.from({ length: look.bars }, (_, index) => {
    const level = shown[index - (look.bars - shown.length)] ?? 0;
    return Math.max(2, Math.min(look.height, level * look.height));
  });
}

/** Paints `levels` (null: quiet dots) in the canvas's own colour, sharp on high-density screens. */
export function paintWave(canvas: HTMLCanvasElement, levels: readonly number[] | null, look: WaveLook): void {
  const width = waveWidth(look);
  const ratio = Math.max(1, Math.round(globalThis.devicePixelRatio || 1));
  if (canvas.width !== width * ratio) { canvas.width = width * ratio; canvas.height = look.height * ratio; }
  const context = canvas.getContext('2d');
  if (!context) return;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, look.height);
  context.fillStyle = getComputedStyle(canvas).color;
  barHeights(levels, look).forEach((bar, index) => {
    context.fillRect(index * look.pitch, (look.height - bar) / 2, look.bar, bar);
  });
}
