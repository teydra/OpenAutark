// Read one chapter at a time in the same locked frame as a web page. The title and controls belong to the app,
// so a damaged chapter can't hide the way to the next one.
// Owns: the current place in the book. Never: injects a book's text into the app's HTML.

import { useEffect, useState } from 'preact/hooks';
import { Spinner } from '../../../lib/ui.tsx';
import { HtmlPage } from '../../HtmlPage.tsx';
import { CannotDraw, Parsed, whyNot } from '../Parsed.tsx';
import { ZIP_VIEW_LIMITS } from '../unzip.ts';
import type { ViewProps } from '../view-file.ts';
import { parseBook, type Book } from './book.ts';
import { chapterHtml } from './chapter.ts';

function Chapter({ book, index }: { book: Book; index: number }) {
  const [page, setPage] = useState<{ html?: string; why?: string } | null>(null);
  useEffect(() => {
    let alive = true;
    chapterHtml(book, index).then(
      (html) => { if (alive) setPage({ html }); },
      (error: unknown) => { if (alive) setPage({ why: whyNot(error) }); },
    );
    return () => { alive = false; };
  }, [book, index]);
  if (!page) return <Spinner label="Loading chapter" />;
  if (!page.html) return <p class="pane-note">{page.why || 'This part of the book cannot be shown.'}</p>;
  return <HtmlPage html={page.html} title={book.chapters[index].label} />;
}

function Reader({ book }: { book: Book }) {
  const [index, go] = useState(0);
  const last = book.chapters.length - 1;
  return (
    <div class="book-reader">
      <strong class="book-title" title={book.title}>{book.title}</strong>
      <div class="book-controls">
        <button type="button" class="button secondary" onClick={() => go(index - 1)} disabled={!index}>Back</button>
        <select aria-label="Table of contents" value={index} onChange={(event) => go(event.currentTarget.selectedIndex)}>
          {book.chapters.map(({ label }, i) => <option key={i} value={i}>{label}</option>)}
        </select>
        <button type="button" class="button secondary" onClick={() => go(index + 1)} disabled={index === last}>Next</button>
      </div>
      <Chapter key={index} book={book} index={index} />
    </div>
  );
}

export default function BookView({ file }: ViewProps) {
  if (file.blob.size > ZIP_VIEW_LIMITS.totalBytes) return <CannotDraw name={file.name} why="The book is too large to open here." />;
  return <Parsed file={file} parse={parseBook}>{(book) => <Reader book={book} />}</Parsed>;
}
