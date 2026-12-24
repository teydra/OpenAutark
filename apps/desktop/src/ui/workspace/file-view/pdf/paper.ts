// A page keeps its old picture while pdf.js draws the next one off screen. A browser can hold the pixels of a detached canvas
// long after it goes out of use, so give them back explicitly on replacement, cancellation, failure and unmount.
// Owns: the handover from a drawing to the paper. Never: starts or stops pdf.js.

import type { PDFPageProxy, RenderTask } from 'pdfjs-dist';

// pdf.js 6.4.299 can resolve RenderTask even if the worker rejected a scan: _pumpOperatorList marks the list complete
// before rejecting an already started page. Observe the reader without touching its data. Remember its result for a
// zoom that reuses the same list (pdf.js clears the reader on completion); page.cleanup() drops that list's state.
const ends = new WeakMap<object, Promise<void>>();

/** Wait for both the drawing and its commands before showing a possibly incomplete page. */
export async function drawingDone(page: PDFPageProxy, drawing: RenderTask): Promise<void> {
  const pending = [drawing.promise];
  for (const state of page._intentStates?.values() ?? []) {
    const end: Promise<void> | undefined = state.streamReader?.closed ?? ends.get(state);
    if (!end) continue;
    ends.set(state, end);
    pending.push(end);
  }
  for (const result of await Promise.allSettled(pending)) {
    if (result.status === 'rejected') throw result.reason;
  }
}

function release(canvas: HTMLCanvasElement) {
  canvas.width = canvas.height = 0;
}

/** Replace the whole page, or clear it when it leaves the view. */
export function put(paper: HTMLElement, ...content: HTMLElement[]) {
  const old = paper.querySelectorAll('canvas');
  paper.replaceChildren(...content);
  for (const canvas of old) release(canvas);
}

/** Until shown, a drawing still owns its pixels. Afterwards only the paper may release them. */
export function newDrawing(paper: HTMLElement, canvas = document.createElement('canvas')) {
  let pending = true;
  return {
    canvas,
    show(words: HTMLElement) {
      if (!pending) return;
      put(paper, canvas, words);
      pending = false;
    },
    discard() {
      if (pending) release(canvas);
      pending = false;
    },
  };
}
