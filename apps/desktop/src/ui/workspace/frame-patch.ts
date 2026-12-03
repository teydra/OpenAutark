// Puts the changed rectangles of a remote side tab's picture onto the picture a view already has (0.3.29, task_ks3th4t1): a
// pull may answer with `patches` – small JPEGs of the rectangles that changed since the picture the view named (shared/model/
// side-view.ts SideFramePatch) – instead of the whole picture. This composer keeps, per tab, the last picture (its stamp and
// its JPEG) and – once a patch arrives – a canvas it draws the rectangles on, and gives the view the new whole picture as a
// JPEG again, so everything after the feed (BrowserSurface, zoom, input mapping) sees the frames it always did. The canvas keeps
// the pixels between patches, so the rectangles never pile up generations of JPEG loss; only the picture handed on is
// encoded once more (quality 0.92). A patch that does not follow the picture held (or a canvas that cannot be made) answers
// null: the feed then asks for a whole picture (browser-feed.ts `compose`).
// Owns: the held pictures and canvases (at most CANVASES with a canvas). Never: pulls, renders or keeps a picture of a closed tab.

import type { SideFrame } from '../../shared/model/side-view.ts';

/** The drawing the composer needs: set the picture, put a rectangle on it, read it as base64 JPEG. */
export interface PatchCanvas {
  base(data: string): Promise<void>;
  patch(data: string, x: number, y: number): Promise<void>;
  jpeg(): string;
}

/** Tabs that keep a canvas (4 bytes a pixel each): the ones pulled last; older ones are rebuilt from their JPEG when needed. */
export const CANVASES = 2;
/** The quality of the composed picture handed on. */
export const COMPOSED_QUALITY = 0.92;

const PREFIX = 'data:image/jpeg;base64,';

/** A canvas in this window (a view's own document); undefined where there is none. */
export function browserCanvas(): PatchCanvas | undefined {
  if (typeof document === 'undefined') return undefined;
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) return undefined;
  const load = async (data: string) => {
    const image = new Image();
    image.src = PREFIX + data;
    await image.decode();
    return image;
  };
  return {
    async base(data) {
      const image = await load(data);
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      context.drawImage(image, 0, 0);
    },
    async patch(data, x, y) { context.drawImage(await load(data), x, y); },
    jpeg() { return canvas.toDataURL('image/jpeg', COMPOSED_QUALITY).slice(PREFIX.length); },
  };
}

interface Held { at: number; data: string; canvas?: PatchCanvas }

export interface FrameComposer {
  /** The frame as a whole picture: itself, or (patches) the held picture with the rectangles on it; null when they do not follow the held one. */
  compose(key: string, frame: SideFrame): Promise<SideFrame | null>;
  /** The tab was closed. */
  drop(key: string): void;
}

export function createFrameComposer(make: () => PatchCanvas | undefined = browserCanvas): FrameComposer {
  const held = new Map<string, Held>();
  const touch = (key: string, entry: Held) => {
    held.delete(key);
    held.set(key, entry);
    let canvases = 0;
    for (const [, other] of [...held].reverse()) {
      if (!other.canvas) continue;
      if (++canvases > CANVASES) other.canvas = undefined;
    }
  };
  return {
    async compose(key, frame) {
      const steps = frame.patches;
      if (!steps?.length) {
        touch(key, { at: frame.at, data: frame.data });
        return frame;
      }
      const entry = held.get(key);
      if (!entry || entry.at !== steps[0]!.from) { held.delete(key); return null; }
      try {
        let canvas = entry.canvas;
        if (!canvas) {
          canvas = make();
          if (!canvas) { held.delete(key); return null; }
          await canvas.base(entry.data);
        }
        let at = entry.at;
        for (const step of steps) {
          if (step.from !== at) { held.delete(key); return null; }
          await canvas.patch(step.data, step.x, step.y);
          at = step.at;
        }
        if (at !== frame.at) { held.delete(key); return null; }
        const data = canvas.jpeg();
        touch(key, { at, data, canvas });
        const { patches: _steps, ...whole } = frame;
        return { ...whole, data };
      } catch {
        held.delete(key);
        return null;
      }
    },
    drop(key) { held.delete(key); },
  };
}
