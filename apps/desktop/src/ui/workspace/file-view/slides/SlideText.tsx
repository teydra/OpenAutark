// The words of a slide's shape (24.12.2026). The phone has other fonts than the PC the deck was made on, mostly wider ones, and a
// title that ran over the picture below it would be read as our mistake. So text is measured once it lies there and made smaller
// until it fits: far where the file asks for that itself, a little where it does not.
// Owns: paragraphs, bullets and letters. Never: where a shape lies, or what it is filled with.

import { useContext, useLayoutEffect, useRef } from 'preact/hooks';
import type { Paragraph, Run, TextBody } from './model.ts';
import { backgroundOf, colorCss, nextFit, px, textPlace } from './looks.ts';
import { Live } from './live.ts';

/** The smallest a text gets: where the file says it always fits, and where it does not say so. */
const LEAST = { fits: 0.4, plain: 0.82 };

/** Shrinks `el` (its --fit) until it is no higher than `room`. */
export function useFit(ref: { current: HTMLElement | null }, room: number, least: number, on: boolean): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !on) return;
    let fit = 1;
    for (let round = 0; round < 12; round++) {
      const next = nextFit(fit, el.offsetHeight, room, least);
      if (next === fit) return;
      fit = next;
      el.style.setProperty('--fit', String(fit));
    }
  }, []);
}

const letters = (size: number): string => `calc(${px(size)} * var(--fit, 1))`;

function Letters({ run, scale }: { run: Run; scale: number }) {
  const live = useContext(Live);
  const style: Record<string, string> = { color: colorCss(run), fontFamily: run.font, fontSize: letters(run.size * scale * (run.raise ? 0.66 : 1)) };
  if (run.bold) style.fontWeight = '700';
  if (run.italic) style.fontStyle = 'italic';
  if (run.underline || run.strike) style.textDecoration = [run.underline && 'underline', run.strike && 'line-through'].filter(Boolean).join(' ');
  if (run.caps === 'all') style.textTransform = 'uppercase';
  if (run.caps === 'small') style.fontVariant = 'small-caps';
  if (run.spacing) style.letterSpacing = px(run.spacing);
  if (run.raise) { style.verticalAlign = `${Math.round((run.raise / 0.66) * 100) / 100}em`; style.lineHeight = '0'; }
  if (run.mark) style.background = backgroundOf({ kind: 'color', ...run.mark })!;
  return run.link && live
    ? <a href={run.link} target="_blank" rel="noreferrer noopener" style={style}>{run.text}</a>
    : <span style={style}>{run.text}</span>;
}

function Line({ paragraph, scale, first }: { paragraph: Paragraph; scale: number; first: boolean }) {
  const { runs, bullet, line, margin, indent } = paragraph;
  const style: Record<string, string> = {
    textAlign: paragraph.align, fontSize: letters(paragraph.size * scale), paddingInlineStart: px(Math.max(0, margin)), textIndent: px(indent),
    marginTop: first ? '0' : letters(paragraph.before * scale), marginBottom: letters(paragraph.after * scale),
    lineHeight: 'points' in line ? letters(line.points * scale) : String(Math.round(line.share * 120) / 100),
  };
  const text = runs.map((run) => run.text).join('');
  return (
    <p style={style} dir={paragraph.rtl ? 'rtl' : 'ltr'}>
      {bullet && <span class="slides-bullet" style={{ minWidth: px(Math.max(0, -indent)), color: colorCss(bullet), fontFamily: bullet.font, fontSize: letters(bullet.size * scale) }}>{bullet.text}{indent < 0 ? '' : '\u00a0'}</span>}
      {runs.map((run, at) => <Letters key={at} run={run} scale={scale} />)}
      {/* An empty line, and one after a last break, keep their height. */}
      {(!text || text.endsWith('\n')) && '\u200b'}
    </p>
  );
}

/** A text's lines, without a place of their own (a table's cell). */
export const Lines = ({ text }: { text: TextBody }) => <>{text.paragraphs.map((one, at) => <Line key={at} paragraph={one} scale={text.scale} first={at === 0} />)}</>;

const DOWN = { top: 'flex-start', middle: 'center', bottom: 'flex-end' };
const ACROSS = { left: 'flex-start', justify: 'flex-start', center: 'center', right: 'flex-end' };

/** A shape's text in a box of `w` × `h`; `over`: the shape is upside down, and its words with it. */
export function SlideText({ text, w, h, over }: { text: TextBody; w: number; h: number; over: boolean }) {
  const words = useRef<HTMLDivElement>(null);
  const { box, high } = textPlace(text, w, h);
  const plain = text.columns < 2;
  useFit(words, high, text.fits ? LEAST.fits : LEAST.plain, plain);
  const inner: Record<string, string> = plain ? {} : { columnCount: String(text.columns), height: '100%' };
  const loose = !text.wrap || text.centered;
  if (!text.wrap) inner.whiteSpace = 'pre';
  const place = {
    ...box,
    justifyContent: DOWN[text.anchor],
    alignItems: text.centered ? 'center' : text.wrap ? 'stretch' : ACROSS[text.paragraphs[0]?.align ?? 'left'],
  };
  const lines = <div class={loose ? 'slides-words' : 'slides-words wide'} style={inner} ref={words}><Lines text={text} /></div>;
  return over
    ? <div class="slides-over"><div class="slides-text" style={place}>{lines}</div></div>
    : <div class="slides-text" style={place}>{lines}</div>;
}
