// A page keeps its old picture while pdf.js draws the next one off screen. A browser can hold the pixels of a detached canvas
// long after it goes out of use, so give them back explicitly on replacement, cancellation, failure and unmount.
// Owns: the handover from a drawing to the paper. Never: starts or stops pdf.js.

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
