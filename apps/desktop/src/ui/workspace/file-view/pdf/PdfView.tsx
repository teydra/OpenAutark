// A PDF in the Media tab where the page has no PDF viewer of its own (24.12.2026, the owner about an invoice on his phone: "das nervt,
// dass es das nicht zeigen kann"): its pages one under another, as wide as the screen, drawn as they come near. Two fingers zoom,
// text can be marked and copied, links work, and a locked file asks for its password. The password stays in this view.
// Owns: the pages on the screen and that question. Never: reads the file itself (open-pdf.ts), or keeps a password.

import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Icon, IconButton, Spinner } from '../../../lib/ui.tsx';
import { CannotDraw, WayToIt } from '../Parsed.tsx';
import type { ViewProps } from '../view-file.ts';
import { pageLinks, type Place } from './links.ts';
import { openPdf, pdfJs } from './open-pdf.ts';
import { brokenOff, drawScale, PAGES_AT_ONCE, pageWindow, type PageSize } from './pages.ts';
import { drawingDone, newDrawing, put } from './paper.ts';
import { useZoom } from './zoom.ts';

/** The widest a page is laid out at zoom 1 (a wide window reads better with a page of a sheet's size). */
const WIDEST = 900;
const EDGE = 10; // beside, above and between the pages, at zoom 1 (file-view-pdf.css --pdf-edge)

interface Question { give(password: string): void; wrong: boolean }

export default function PdfView({ file }: ViewProps) {
  const [doc, setDoc] = useState<{ pdf: PDFDocumentProxy; first: PageSize } | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [failed, setFailed] = useState(false);
  const [partly, setPartly] = useState(false); // something on a page can't be drawn
  const [cut, setCut] = useState(false); // the file ends too early
  const way = useContext(WayToIt);
  useEffect(() => {
    let alive = true;
    let close = () => {};
    setDoc(null); setQuestion(null); setFailed(false); setPartly(false); setCut(false); // another file came
    void (async () => {
      const bytes = new Uint8Array(await file.blob.arrayBuffer());
      if (!alive) return;
      setCut(brokenOff(bytes)); // before pdf.js takes the bytes over
      const opening = openPdf(bytes, (give, wrong) => { if (alive) setQuestion({ give, wrong }); }, () => { if (alive) setPartly(true); });
      close = opening.close;
      const pdf = await opening.ready;
      const { width, height } = (await pdf.getPage(1)).getViewport({ scale: 1 });
      if (alive) { setQuestion(null); setDoc({ pdf, first: { width, height } }); }
    })().catch((error: unknown) => {
      if (!alive) return;
      console.error('[file-view] pdf', error);
      setFailed(true);
    });
    return () => { alive = false; close(); };
  }, [file.blob]);
  if (failed) return <CannotDraw name={file.name} why="It may be damaged." />;
  if (question) return <Locked question={question} onSend={(password) => { setQuestion(null); question.give(password); }} />;
  if (!doc) return <Spinner label="Loading file" />;
  return (
    <>
      <Pages pdf={doc.pdf} first={doc.first} />
      {(cut || partly) && <p class="pdf-partly pane-note" role="status">{cut ? 'This PDF is incomplete. Parts of it may be missing.' /* another app has no more of it */ : `A part of this PDF can't be shown.${way ? ` ${way}` : ''}`}</p>}
    </>
  );
}

function Locked(props: { question: Question; onSend(password: string): void }) {
  const [password, setPassword] = useState('');
  return (
    <form class="workspace-start file-view-none pdf-locked" onSubmit={(event) => { event.preventDefault(); if (password) props.onSend(password); }}>
      <Icon name="lock-simple" size={24} />
      <label for="pdf-password">{props.question.wrong ? 'That password is wrong. Try again.' : 'This PDF needs a password.'}</label>
      <input id="pdf-password" class="input" type="password" autocomplete="off" spellcheck={false} value={password} onInput={(event) => setPassword(event.currentTarget.value)} />
      <button type="submit" class="button primary" disabled={!password}>Open</button>
    </form>
  );
}

function Pages({ pdf, first }: { pdf: PDFDocumentProxy; first: PageSize }) {
  const view = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0); // a page's width at zoom 1
  const [target, go] = useState<Place | null>(null);
  const { start, end } = pageWindow(pdf.numPages, target?.page ?? 0);
  const { settled } = useZoom(view, 1, WIDEST + 2 * EDGE);

  useLayoutEffect(() => {
    const host = view.current!;
    const measure = () => setRoom(Math.max(120, Math.min(WIDEST, host.clientWidth - 2 * EDGE)));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(host);
    return () => watch.disconnect();
  }, []);

  // A link may lead outside the current range. Scroll once its page is in the DOM, not again on zoom or resize.
  useLayoutEffect(() => {
    if (!target) return;
    const host = view.current!;
    const page = host.querySelectorAll('.pdf-page')[target.page - start]?.getBoundingClientRect();
    if (page) host.scrollTo({ top: host.scrollTop + page.top - host.getBoundingClientRect().top + page.height * target.down - EDGE });
  }, [target]);

  const sheets = useMemo(() => Array.from({ length: end - start }, (_, at) => (
    <Page key={start + at} pdf={pdf} number={start + at + 1} guess={first} room={room} zoom={settled} view={view} go={go} />
  )), [pdf, first, room, settled, start, end]);

  return (
    <>
      <div class="pdf-pages" ref={view} role="document" aria-label={`PDF, ${pdf.numPages} ${pdf.numPages === 1 ? 'page' : 'pages'}`}>
        {room > 0 && <div class="pdf-sheets">{sheets}</div>}
      </div>
      {pdf.numPages > PAGES_AT_ONCE && (
        <div class="pdf-range">
          <IconButton icon="caret-left" label="Previous pages" disabled={!start} onClick={() => go({ page: start - PAGES_AT_ONCE, down: 0 })} />
          <span aria-live="polite">Pages {start + 1}–{end} of {pdf.numPages}</span>
          <IconButton icon="caret-right" label="Next pages" disabled={end === pdf.numPages} onClick={() => go({ page: end, down: 0 })} />
        </div>
      )}
    </>
  );
}

interface PageProps {
  pdf: PDFDocumentProxy;
  number: number;
  /** The first page's size, until this one is read. */
  guess: PageSize;
  /** A page's width on the screen at zoom 1. */
  room: number;
  /** The zoom to draw for: the view's, once the fingers rest. */
  zoom: number;
  view: { current: HTMLDivElement | null };
  go(place: Place): void;
}

function Page({ pdf, number, guess, room, zoom, view, go }: PageProps) {
  const box = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const read = useRef<PDFPageProxy | null>(null);
  // Start the first sheet immediately. A mobile observer may not answer until several paints later.
  const [near, setNear] = useState(number === 1);
  const [size, setSize] = useState(guess);
  const [shows, setShows] = useState<'nothing' | 'page' | 'failed'>('nothing');

  useEffect(() => {
    const host = paper.current!;
    const watch = new IntersectionObserver((seen) => setNear(seen[seen.length - 1]!.isIntersecting), { root: view.current, rootMargin: '100% 0px' });
    watch.observe(box.current!);
    return () => {
      watch.disconnect();
      put(host);
      read.current?.cleanup();
    };
  }, []);

  useEffect(() => {
    const host = paper.current!;
    if (!near) { // far away its pixels and its pictures are freed
      put(host);
      read.current?.cleanup();
      setShows('nothing');
      return undefined;
    }
    let next: ReturnType<typeof newDrawing> | undefined;
    let stop = () => {};
    let alive = true;
    void (async () => {
      const [lib, page] = await Promise.all([pdfJs(), pdf.getPage(number)]);
      if (!alive) return;
      read.current = page;
      const own = page.getViewport({ scale: 1 });
      if (own.width !== size.width || own.height !== size.height) setSize({ width: own.width, height: own.height });
      const viewport = page.getViewport({ scale: drawScale(own, room * zoom, window.devicePixelRatio || 1) });
      next = newDrawing(host);
      const { canvas } = next;
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const drawing = page.render({ canvas, viewport });
      stop = () => drawing.cancel();
      await drawingDone(page, drawing);
      if (!alive) return;
      const words = document.createElement('div');
      words.className = 'pdf-words';
      const layer = new lib.TextLayer({ textContentSource: page.streamTextContent(), container: words, viewport: own });
      stop = () => layer.cancel();
      // pdf.js lays the words out on the page as it was before it was turned; the styles turn them with it
      const turned = own.rotation % 180 !== 0;
      words.style.width = turned ? `${(own.height / own.width) * 100}%` : '100%';
      words.style.height = turned ? `${(own.width / own.height) * 100}%` : '100%';
      next.show(words); // only now: until then the old drawing stays, stretched
      setShows('page');
      await layer.render();
      const links = alive ? await pageLinks(pdf, page, own, go) : [];
      if (alive) host.append(...links);
    })().catch((error: unknown) => {
      next?.discard();
      if (!alive) return;
      console.error('[file-view] pdf page', number, error);
      if (!host.firstChild) setShows('failed');
    });
    return () => { alive = false; stop(); next?.discard(); };
  }, [near, room, zoom, pdf]);

  const waits = near && shows === 'nothing';
  return (
    <div class="pdf-page" ref={box} aria-busy={waits} style={{ '--pdf-room': `${room}px`, '--pdf-scale': String(room / size.width), aspectRatio: `${size.width} / ${size.height}` }}>
      {waits && <span class="pdf-waits"><Spinner label={`Loading page ${number}`} /></span>}
      <div class="pdf-paper" ref={paper} />
      {shows === 'failed' && <p class="pane-note">Autark can't show page {number}.</p>}
    </div>
  );
}
