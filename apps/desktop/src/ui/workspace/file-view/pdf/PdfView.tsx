// A PDF in the Media tab where the page has no PDF viewer of its own (24.12.2026, the owner about an invoice on his phone: "das nervt,
// dass es das nicht zeigen kann"): its pages one under another, as wide as the screen, drawn as they come near. Two fingers zoom,
// text can be marked and copied, web links open, and a locked file asks for its password. The password stays in this view.
// Owns: the pages on the screen, the zoom, that question. Never: reads the file itself (open-pdf.ts), or keeps a password.

import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Icon, Spinner } from '../../../lib/ui.tsx';
import { CannotDraw } from '../Parsed.tsx';
import type { ViewProps } from '../view-file.ts';
import { openPdf, pdfJs } from './open-pdf.ts';
import { drawScale, scrollAfter, zoomWithin, type PageSize } from './pages.ts';

/** The widest a page is laid out at zoom 1 (a wide window reads better with a page of a sheet's size). */
const WIDEST = 900;
const EDGE = 10; // beside, above and between the pages, at zoom 1 (file-view-pdf.css --pdf-edge)

interface Question { give(password: string): void; wrong: boolean }

export default function PdfView({ file }: ViewProps) {
  const [doc, setDoc] = useState<{ pdf: PDFDocumentProxy; first: PageSize } | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    let close = () => {};
    void (async () => {
      const opening = openPdf(new Uint8Array(await file.blob.arrayBuffer()), (give, wrong) => { if (alive) setQuestion({ give, wrong }); });
      close = opening.close;
      if (!alive) { close(); return; }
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
  return <Pages pdf={doc.pdf} first={doc.first} />;
}

function Locked(props: { question: Question; onSend(password: string): void }) {
  const [password, setPassword] = useState('');
  return (
    <form class="workspace-start file-view-none pdf-locked" onSubmit={(event) => { event.preventDefault(); if (password) props.onSend(password); }}>
      <Icon name="lock-simple" size={24} />
      <label for="pdf-password">{props.question.wrong ? 'That password is wrong. Try again.' : 'This PDF needs a password.'}</label>
      <input id="pdf-password" class="input" type="password" autocomplete="off" spellcheck={false} value={password} onInput={(event) => setPassword(event.currentTarget.value)} />
      <button type="submit" class="button" disabled={!password}>Open</button>
    </form>
  );
}

function Pages({ pdf, first }: { pdf: PDFDocumentProxy; first: PageSize }) {
  const view = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0); // a page's width at zoom 1
  const [zoom, setZoom] = useState(1);
  const [sharp, setSharp] = useState(1); // the zoom the pages are drawn for; follows once the fingers rest
  const anchor = useRef<{ left: number; top: number } | null>(null);
  const now = useRef(zoom);
  now.current = zoom;

  useLayoutEffect(() => {
    const host = view.current!;
    const measure = () => setRoom(Math.max(120, Math.min(WIDEST, host.clientWidth - 2 * EDGE)));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(host);
    return () => watch.disconnect();
  }, []);

  // The new zoom is on the page: scroll so that the point between the fingers stays under them.
  useLayoutEffect(() => {
    if (anchor.current) view.current!.scrollTo(anchor.current);
    anchor.current = null;
  }, [zoom]);
  useEffect(() => {
    if (zoom === sharp) return undefined;
    const timer = setTimeout(() => setSharp(zoom), 180);
    return () => clearTimeout(timer);
  }, [zoom, sharp]);

  useEffect(() => {
    const host = view.current!;
    const zoomAt = (next: number, x: number, y: number) => {
      const to = zoomWithin(next);
      const ratio = to / now.current;
      if (ratio === 1) return;
      const box = host.getBoundingClientRect();
      anchor.current = { left: scrollAfter(host.scrollLeft, x - box.left, ratio), top: scrollAfter(host.scrollTop, y - box.top, ratio) };
      now.current = to;
      setZoom(to);
    };
    let last = 0; // the fingers' distance; 0 while there are not two
    const apart = (touches: TouchList) => Math.hypot(touches[0]!.clientX - touches[1]!.clientX, touches[0]!.clientY - touches[1]!.clientY);
    const start = (event: TouchEvent) => { last = event.touches.length === 2 ? apart(event.touches) : 0; };
    const move = (event: TouchEvent) => {
      if (event.touches.length !== 2 || !last) return;
      event.preventDefault(); // the app's page stays as it is; only the PDF grows
      const distance = apart(event.touches);
      zoomAt(now.current * (distance / last), (event.touches[0]!.clientX + event.touches[1]!.clientX) / 2, (event.touches[0]!.clientY + event.touches[1]!.clientY) / 2);
      last = distance;
    };
    const wheel = (event: WheelEvent) => { // Ctrl and the wheel, and two fingers on a touchpad
      if (!event.ctrlKey) return;
      event.preventDefault();
      zoomAt(now.current * Math.exp(-event.deltaY / 300), event.clientX, event.clientY);
    };
    host.addEventListener('touchstart', start, { passive: true });
    host.addEventListener('touchend', start, { passive: true });
    host.addEventListener('touchmove', move, { passive: false });
    host.addEventListener('wheel', wheel, { passive: false });
    return () => {
      host.removeEventListener('touchstart', start);
      host.removeEventListener('touchend', start);
      host.removeEventListener('touchmove', move);
      host.removeEventListener('wheel', wheel);
    };
  }, []);

  return (
    <div class="pdf-pages" ref={view} style={{ '--pdf-zoom': String(zoom) }} role="document" aria-label={`PDF, ${pdf.numPages} ${pdf.numPages === 1 ? 'page' : 'pages'}`}>
      {room > 0 && <div class="pdf-sheets">
        {Array.from({ length: pdf.numPages }, (_, at) => <Page key={at} pdf={pdf} number={at + 1} guess={first} width={room * zoom} sharpWidth={room * sharp} view={view} />)}
      </div>}
    </div>
  );
}

function Page(props: { pdf: PDFDocumentProxy; number: number; guess: PageSize; width: number; sharpWidth: number; view: { current: HTMLDivElement | null } }) {
  const { pdf, number, width, sharpWidth } = props;
  const box = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [size, setSize] = useState(props.guess); // the first page's until this one is read
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const watch = new IntersectionObserver((seen) => setNear(seen[seen.length - 1]!.isIntersecting), { root: props.view.current, rootMargin: '100% 0px' });
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    const host = paper.current!;
    if (!near) { host.replaceChildren(); return undefined; } // far away its pixels are freed
    let stop = () => {};
    let alive = true;
    void (async () => {
      const [lib, page] = await Promise.all([pdfJs(), pdf.getPage(number)]);
      if (!alive) return;
      const own = page.getViewport({ scale: 1 });
      if (own.width !== size.width || own.height !== size.height) setSize({ width: own.width, height: own.height });
      const viewport = page.getViewport({ scale: drawScale(own, sharpWidth, window.devicePixelRatio || 1) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const drawing = page.render({ canvas, viewport });
      stop = () => drawing.cancel();
      await drawing.promise;
      if (!alive) return;
      const words = document.createElement('div');
      words.className = 'pdf-words';
      const layer = new lib.TextLayer({ textContentSource: page.streamTextContent(), container: words, viewport: own });
      stop = () => layer.cancel();
      host.replaceChildren(canvas, words); // only now: until then the old drawing stays, stretched
      setFailed(false);
      await layer.render();
      if (!alive) return;
      for (const note of await page.getAnnotations()) {
        if (!alive || note.subtype !== 'Link' || typeof note.url !== 'string' || !/^(https?|mailto|tel):/i.test(note.url)) continue;
        const [x1, y1, x2, y2] = own.convertToViewportRectangle(note.rect) as [number, number, number, number];
        const link = document.createElement('a');
        link.className = 'pdf-link';
        link.href = note.url;
        link.target = '_blank';
        link.rel = 'noreferrer noopener';
        link.title = note.url;
        link.style.cssText = `left:${(Math.min(x1, x2) / own.width) * 100}%;top:${(Math.min(y1, y2) / own.height) * 100}%;width:${(Math.abs(x2 - x1) / own.width) * 100}%;height:${(Math.abs(y2 - y1) / own.height) * 100}%`;
        host.append(link);
      }
    })().catch((error: unknown) => {
      if (!alive) return;
      console.error('[file-view] pdf page', number, error);
      if (!host.firstChild) setFailed(true);
    });
    return () => { alive = false; stop(); };
  }, [near, sharpWidth, pdf]);

  return (
    <div class="pdf-page" ref={box} style={{ width: `${width}px`, height: `${(width * size.height) / size.width}px`, '--total-scale-factor': String(width / size.width) }}>
      <div class="pdf-paper" ref={paper} />
      {failed && <p class="pane-note">Autark can't show page {number}.</p>}
    </div>
  );
}
