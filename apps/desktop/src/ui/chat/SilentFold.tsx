// A silent message an agent chose (chat-marks.ts isNote): the line its first sentence ends on stays clear, what follows gets
// blurred, darker and is gone; a click there or a jump to the message opens it in place, "Show less" closes it again. A message
// that would hide less than a line stands whole. The text itself is one piece, so formatting, links and blocks stay as in every
// other message.
// Owns: where the fold lies and whether it is open (kept while the app runs). Never: which message folds, or its text.

import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { effect, signal } from '@preact/signals';
import { sentenceEnd } from '../../shared/text/chat-marks.ts';
import { focusMessage } from '../lib/shell-state.ts';
import { Icon } from '../lib/ui.tsx';

/** How far the text fades below the first sentence (the same px as --mask-fade-fold in styles/tokens.css), and how much must be hidden
 *  below that before it folds (about two lines and one). */
const FADE = 46;
const HIDDEN_MIN = 20;
/** Where a message without a sentence at its start (a table, a picture) folds. */
const NO_SENTENCE = 66;

const opened = signal<ReadonlySet<string>>(new Set());

function setOpened(id: string, open: boolean): void {
  const next = new Set(opened.peek());
  if (open) next.add(id); else next.delete(id);
  opened.value = next;
}

// A jump to a message (a search hit, a link) shows its whole text, before the list looks for its place and forgets the jump.
effect(() => { const id = focusMessage.value?.messageId; if (id) setOpened(id, true); });

/** The height at which the fade begins, or null when the message stands whole. */
export function foldAt(height: number, end: number | undefined): number | null {
  const from = Math.ceil(end ?? NO_SENTENCE);
  return height > from + FADE + HIDDEN_MIN ? from : null;
}

/** Bottom of the line on which the first sentence ends, from the top of `root` (undefined: it does not begin with text). */
function firstSentenceBottom(root: HTMLElement): number | undefined {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let block: Element | null | undefined;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (!node.data.trim()) continue;
    const own = node.parentElement?.closest('p, li, h1, h2, h3, h4, h5, h6');
    if (block === undefined) block = own;
    if (!own || own !== block) break;
    nodes.push(node);
  }
  if (!nodes.length) return undefined;
  let left = sentenceEnd(nodes.map((node) => node.data).join('').trimEnd());
  let last = nodes[nodes.length - 1];
  for (const node of nodes) {
    if (left <= node.data.length) { last = node; break; }
    left -= node.data.length;
  }
  const at = Math.min(Math.max(left, 1), last.data.length);
  const range = document.createRange();
  range.setStart(last, at - 1);
  range.setEnd(last, at);
  const box = root.getBoundingClientRect();
  const scale = box.height ? root.offsetHeight / box.height : 1; // the app's zoom
  return (range.getBoundingClientRect().bottom - box.top) * scale;
}

export function SilentFold(props: { id: string; children: ComponentChildren }) {
  const text = useRef<HTMLDivElement>(null);
  const [from, setFrom] = useState<number | null>(null);
  useLayoutEffect(() => {
    const node = text.current;
    if (!node) return;
    const measure = () => setFrom(foldAt(node.offsetHeight, firstSentenceBottom(node)));
    measure();
    const watch = new ResizeObserver(measure); // the text's own height: a new width, a picture that loaded, an edit
    watch.observe(node);
    return () => watch.disconnect();
  }, [props.id]);
  const open = opened.value.has(props.id);
  const folded = from !== null && !open;
  /** A link behind the fold that gets the keyboard opens it. */
  const onFocus = (event: FocusEvent) => {
    const node = text.current;
    if (!folded || !node || !(event.target instanceof HTMLElement)) return;
    if (event.target.getBoundingClientRect().top - node.getBoundingClientRect().top >= from) setOpened(props.id, true);
  };
  return (
    <>
      <div class={`silent-fold${folded ? ' folded' : ''}`} style={folded ? { '--clear': `${from}px`, '--fade': `${FADE}px` } : undefined}>
        <div class="silent-fold-text" ref={text} onFocusCapture={onFocus}>{props.children}</div>
        {folded && <span class="silent-fold-blur" aria-hidden="true" />}
        {folded && <div class="silent-fold-open" aria-hidden="true" onClick={() => setOpened(props.id, true)} />}
      </div>
      {from !== null && (
        <button type="button" class="silent-fold-more" aria-expanded={open} onClick={() => setOpened(props.id, !open)}>
          <Icon name={open ? 'caret-up' : 'caret-down'} size={11} /><span>{open ? 'Show less' : 'Show more'}</span>
        </button>
      )}
    </>
  );
}
