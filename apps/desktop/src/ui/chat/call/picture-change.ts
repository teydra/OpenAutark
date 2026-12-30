// Whether the picture that goes to the live voice has really changed: another page, another window. Compared are small grey
// copies, so a mouse pointer, a blinking cursor or a clock counts as nothing. A film or a moving camera changes all the time:
// that is one change when it begins and one when it rests, not one per picture.
// Owns: that comparison and when it is worth a word. Never: the picture itself, or who hears of it (voice-sight.ts).

const WIDTH = 64;
const HEIGHT = 36;
/** So much lighter or darker (of 255) is a spot another one; video noise stays below it. */
const SPOT = 12;
/** So many of the spots make another picture. */
const SHARE = 0.015;

/** A small grey copy of the part below `top` (the check words stand above it); undefined where it cannot be read. */
export type Shrink = (canvas: HTMLCanvasElement, top: number) => Uint8Array | undefined;

export function shrinker(): Shrink {
  let small: CanvasRenderingContext2D | null | undefined;
  return (canvas, top) => {
    small ??= Object.assign(document.createElement('canvas'), { width: WIDTH, height: HEIGHT }).getContext('2d', { willReadFrequently: true });
    if (!small?.getImageData || canvas.height <= top) return undefined;
    small.drawImage(canvas, 0, top, canvas.width, canvas.height - top, 0, 0, WIDTH, HEIGHT);
    const { data } = small.getImageData(0, 0, WIDTH, HEIGHT);
    return Uint8Array.from({ length: WIDTH * HEIGHT }, (_, i) => (data[i * 4] * 3 + data[i * 4 + 1] * 6 + data[i * 4 + 2]) / 10);
  };
}

function differs(a: Uint8Array, b: Uint8Array): boolean {
  let spots = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > SPOT) spots++;
  return spots >= a.length * SHARE;
}

export class PictureChange {
  private before: Uint8Array | undefined;
  private moving = 0;

  /** The next picture. True: it has just become another one, or it rests after it went on changing. */
  next(now: Uint8Array | undefined): boolean {
    const { before } = this;
    this.before = now;
    if (!now || !before) return false;
    if (differs(before, now)) return ++this.moving === 1;
    const moved = this.moving;
    this.moving = 0;
    return moved > 1;
  }
}
