// A document of flowing text as one page to read (24.12.2026), whatever file it came out of (model.ts): its header, the text, the
// notes, the footer. It flows to the width of the screen instead of standing on sheets of paper. The page is white in both themes,
// as a PDF is: the document's own colours, its shaded cells and its logo were chosen for paper, and turning them round would guess.
// A long document is drawn part by part as the reader comes near the end of what is there.
// Owns: that page, its parts and the way to a spot in it. Never: reads a file, or cuts something without a line that says so.

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Blocks } from './Blocks.tsx';
import { PAPER, fontOf, usualOf, type Style } from './looks.ts';
import { isEmpty, type FlowDocument } from './model.ts';
import { markKey, noteKey, notesIn, partWith, partsOf, tidy } from './parts.ts';
import { Jump, Page, type PageFacts } from './Words.tsx';

/** How far below the screen the next part is drawn already, in pixels. */
const AHEAD = 1_500;

function Notes({ doc, shown, comments }: { doc: FlowDocument; shown: number[]; comments: boolean }) {
  const notes = shown.filter((index) => doc.notes[index] && (doc.notes[index].kind === 'comment') === comments);
  if (!notes.length) return null;
  return (
    <section class="word-notes">
      {comments && <h2 class="word-title">Comments</h2>}
      {notes.map((index) => (
        <div key={index} class="word-foot" data-spot={noteKey(index)}>
          <Jump to={markKey(index)} class="word-foot-mark" label={`Back to ${comments ? 'comment' : 'note'} ${doc.notes[index].mark} in the text`}>{doc.notes[index].mark}</Jump>
          <div class="word-foot-words"><Blocks blocks={doc.notes[index].blocks} ground={PAPER} inside /></div>
        </div>
      ))}
    </section>
  );
}

/** `doc` keeps its identity while it is shown (Parsed.tsx does that). */
export function FlowPage({ doc }: { doc: FlowDocument }) {
  const root = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const waiting = useRef<string | null>(null); // a spot to go to as soon as it is drawn
  const [shown, setShown] = useState(1);
  const parts = useMemo(() => partsOf(tidy(doc.blocks)), [doc]);
  const page = useMemo<PageFacts>(() => {
    const go = (key: string): void => {
      const place = [...root.current?.querySelectorAll<HTMLElement>('[data-spot]') ?? []].find((one) => one.dataset.spot === key);
      if (place && root.current) root.current.scrollTop += place.getBoundingClientRect().top - root.current.getBoundingClientRect().top - 24;
      const part = place ? -1 : partWith(parts, key);
      if (part >= 0 && waiting.current !== key) { waiting.current = key; setShown((n) => Math.max(n, part + 1)); } else waiting.current = null;
    };
    return { usual: usualOf(doc), doc, go };
  }, [doc, parts]);
  // the same elements as long as the document is the same: the next part leaves those before it alone
  const drawn = useMemo(() => parts.map((blocks, index) => <div key={index} class="word-part"><Blocks blocks={blocks} ground={PAPER} /></div>), [parts]);
  const whole = shown >= parts.length;
  const notes = useMemo(() => (whole ? doc.notes.map((_note, index) => index) : [...new Set([doc.header, ...parts.slice(0, shown)].flatMap(notesIn))]), [doc, parts, shown, whole]);

  useEffect(() => { if (waiting.current) page.go(waiting.current); }, [shown, page]);
  useEffect(() => {
    if (!more.current || !root.current) return undefined;
    const watcher = new IntersectionObserver((seen) => { if (seen.some((one) => one.isIntersecting)) setShown((n) => n + 1); }, { root: root.current, rootMargin: `0px 0px ${AHEAD}px 0px` });
    watcher.observe(more.current);
    return () => watcher.disconnect();
  }, [shown, whole]);

  const font = fontOf(page.usual.font);
  const style: Style = { '--word-usual': String(page.usual.size), ...(font ? { fontFamily: font } : {}), ...(doc.width ? { '--word-sheet': String(Math.round(Math.min(Math.max(doc.width, 200), 1_200))) } : {}) };
  const empty = !parts.length && !doc.notes.length && [doc.header, doc.footer, doc.elsewhere].every(isEmpty);
  const remarks = [...(empty ? ['This document is empty.'] : []), ...(whole && doc.cut ? ['This is only the beginning: the document is too long to show all of it here.'] : []), ...doc.remarks];
  return (
    <div ref={root} class="file-view-page word-view">
      <Page.Provider value={page}>
        {!empty && (
          <article class="word-sheet" style={style}>
            {!isEmpty(doc.header) && <header class="word-head"><Blocks blocks={doc.header} ground={PAPER} /></header>}
            {drawn.slice(0, shown)}
            <Notes doc={doc} shown={notes} comments={false} />
            {whole && !isEmpty(doc.footer) && <footer class="word-tail"><Blocks blocks={doc.footer} ground={PAPER} /></footer>}
            {whole && !isEmpty(doc.elsewhere) && <section class="word-tail"><h2 class="word-title">On other pages</h2><Blocks blocks={doc.elsewhere} ground={PAPER} /></section>}
            <Notes doc={doc} shown={notes} comments />
          </article>
        )}
      </Page.Provider>
      {(!whole || remarks.length > 0) && (
        <div class="word-below">
          {!whole && <button ref={more} type="button" class="button secondary" onClick={() => setShown((n) => n + 1)}>Show more</button>}
          {remarks.map((line) => <p key={line} class="pane-note">{line}</p>)}
        </div>
      )}
    </div>
  );
}
