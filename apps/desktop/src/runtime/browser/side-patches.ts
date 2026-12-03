// The rectangles that changed between a side tab's pictures (0.3.29, task_ks3th4t1), kept by runtime/browser/side-view.ts per
// watched tab: main numbers each picture it passes on and attaches the one changed rectangle (main/side-driver/frame-diff.ts);
// this log chains them by frame stamp. A viewer whose last picture is the start of a chain gets the rectangles instead of the
// whole picture when that is clearly less (slim); any break in the chain – a picture without a patch, a lost update, a new
// size, a viewer that was further behind than the log reaches – and it gets the whole picture, as before.
// Owns: the checks of what main sent, the chain and its bounds. Never: reads a picture's pixels or sends anything.

import type { SideFrame, SideFramePatch } from '../../shared/model/side-view.ts';

/** The log holds at most this many steps and characters (a viewer further behind gets the whole picture). */
export const MAX_STEPS = 16;
export const MAX_STEP_CHARS = 384 * 1024;
/** The rectangles of a chain must be under this share of the whole picture's characters, else the whole picture goes. */
export const SLIM_SHARE = 0.6;
/** One patch from main may hold at most this many characters (it is far below a frame; a bigger one is not one of ours). */
const MAX_PATCH_CHARS = 256 * 1024;

/** What main sent with a picture, as far as this log trusts it. */
export interface PatchInput { seq?: unknown; patch?: unknown }

const whole = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 100_000;

export class PatchLog {
  private steps: SideFramePatch[] = [];
  private seq: number | undefined;

  /**
   * A picture arrived: `next` is the frame now held, `prev` the one before it (undefined: none), `changed` whether its pixels
   * are new (an identical picture only moves the number on). The patch is taken only when it follows exactly the picture
   * held before (its base is the number of that one) and both have the same size; any other picture starts the chain anew.
   */
  note(input: PatchInput, prev: SideFrame | undefined, next: SideFrame, changed: boolean): void {
    const seq = typeof input.seq === 'number' && Number.isFinite(input.seq) ? input.seq : undefined;
    if (changed) {
      const patch = input.patch as Partial<Record<'base' | 'x' | 'y' | 'width' | 'height' | 'data', unknown>> | undefined;
      const ok = prev && seq !== undefined && this.seq !== undefined && patch && typeof patch === 'object' && patch.base === this.seq
        && prev.width === next.width && prev.height === next.height
        && whole(patch.x) && whole(patch.y) && whole(patch.width) && whole(patch.height) && patch.width > 0 && patch.height > 0
        && typeof patch.data === 'string' && patch.data.length > 0 && patch.data.length <= MAX_PATCH_CHARS;
      if (ok) {
        this.steps.push({ from: prev.at, at: next.at, x: patch.x as number, y: patch.y as number, width: patch.width as number, height: patch.height as number, data: patch.data as string });
        this.trim();
      } else this.steps = [];
    }
    this.seq = seq;
  }

  /** Nothing is held (the tab's cast ended or restarted). */
  clear(): void {
    this.steps = [];
    this.seq = undefined;
  }

  /**
   * `frame` (the newest) for a viewer whose last picture is the one stamped `after`: the chain of rectangles from it, when there is
   * one and it is clearly smaller than the whole picture; else undefined.
   */
  slim(frame: SideFrame, after: number | undefined): SideFrame | undefined {
    const last = this.steps.at(-1);
    if (after === undefined || !last || last.at !== frame.at) return undefined;
    const start = this.steps.findIndex((step) => step.from === after);
    if (start < 0) return undefined;
    const chain = this.steps.slice(start);
    if (chain.reduce((sum, step) => sum + step.data.length, 0) > frame.data.length * SLIM_SHARE) return undefined;
    return { tab: frame.tab, data: '', width: frame.width, height: frame.height, at: frame.at, patches: chain };
  }

  private trim(): void {
    let chars = this.steps.reduce((sum, step) => sum + step.data.length, 0);
    while (this.steps.length > MAX_STEPS || (chars > MAX_STEP_CHARS && this.steps.length > 1)) chars -= this.steps.shift()!.data.length;
  }
}
