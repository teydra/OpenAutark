// The views of files the page draws by itself, for bytes that lie inside another file or came whole over a phone's link: a
// picture, a video or recording, an HTML page (the same locked frame as everywhere: HtmlPage.tsx), Markdown and text. A phone
// never lays out 50 MB of log: over TEXT_VIEW_MAX text and Markdown are plain text drawn where the person reads, and a
// web page is drawn up to what one frame holds (25.12.2026, ../long-text).
// Owns: those five and TEXT_SHOWN. Never: runs a page's scripts.

import type { ComponentChildren } from 'preact';
import { useContext, useState } from 'preact/hooks';
import { Markdown } from '../../blocks/markdown.tsx';
import { HtmlPage } from '../HtmlPage.tsx';
import { PIECE, type AskPiece } from '../long-text/bytes.ts';
import { LongPage } from '../long-text/LongPage.tsx';
import { LongText } from '../long-text/LongText.tsx';
import { TEXT_VIEW_MAX } from '../media-facts.ts';
import { BlobImage, CannotDraw, Parsed, useBlobUrl, WayToIt } from './Parsed.tsx';
import { CannotShow, textOf, type ViewFile, type ViewProps } from './view-file.ts';

/** How much of a long text is drawn at first, and by each tap on "Show more". */
export const TEXT_SHOWN = 200_000;

/** A file short enough to be here whole, as its words. */
function Written({ file, children }: { file: ViewFile; children(text: string): ComponentChildren }) {
  const parse = (bytes: Uint8Array) => {
    const text = textOf(bytes);
    if (text === null) throw new CannotShow('');
    return text;
  };
  return (
    <Parsed file={file} parse={parse}>
      {(text) => text.trim() ? children(text) : <p class="workspace-start file-view-none">This file is empty.</p>}
    </Parsed>
  );
}

/** Bytes that are here already, piece by piece. */
const askOf = (blob: Blob): AskPiece => async (offset) => ({ bytes: new Uint8Array(await blob.slice(offset, offset + PIECE).arrayBuffer()), size: blob.size });

export function ImageView({ file }: ViewProps) {
  const [failed, setFailed] = useState(false);
  if (failed) return <CannotDraw name={file.name} />;
  return <div class="file-view-picture"><BlobImage blob={file.blob} alt={file.name} onError={() => setFailed(true)} /></div>;
}

export function PlayerView({ file }: ViewProps) {
  const url = useBlobUrl(file.blob);
  const [failed, setFailed] = useState(false);
  if (failed) return <CannotDraw name={file.name} />;
  if (!url) return null;
  const sound = file.mime.startsWith('audio/') || /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac)$/i.test(file.name);
  return sound
    ? <div class="file-view-picture"><audio src={url} controls onError={() => setFailed(true)} /></div>
    : <div class="file-view-picture"><video src={url} controls playsInline onError={() => setFailed(true)} /></div>;
}

export function PageView({ file }: ViewProps) {
  const way = useContext(WayToIt);
  if (file.blob.size > TEXT_VIEW_MAX) return <LongPage here way={way} name={file.name} ask={askOf(file.blob)} notText={<CannotDraw name={file.name} />} />;
  return <Written file={file}>{(text) => <HtmlPage html={text} title={file.name} />}</Written>;
}

/** Read to its end as plain text. */
function WholeText({ file }: { file: ViewFile }) {
  return <LongText name={file.name} ask={askOf(file.blob)} notText={<CannotDraw name={file.name} />} />;
}

export function MarkdownView({ file }: ViewProps) {
  if (file.blob.size > TEXT_VIEW_MAX) return <WholeText file={file} />;
  return <Written file={file}>{(text) => <div class="file-view-page"><Markdown text={text} class="pane-media-doc" /></div>}</Written>;
}

function ShortText({ text }: { text: string }) {
  const [shown, setShown] = useState(TEXT_SHOWN);
  const more = text.length > shown;
  return (
    <div class="file-view-page">
      <pre class="pane-media-text">{more ? text.slice(0, shown) : text}</pre>
      {more && <button type="button" class="button secondary file-view-more" onClick={() => setShown((n) => n + TEXT_SHOWN)}>Show more</button>}
    </div>
  );
}

export function TextView({ file }: ViewProps) {
  if (file.blob.size > TEXT_VIEW_MAX) return <WholeText file={file} />;
  return <Written file={file}>{(text) => <ShortText text={text} />}</Written>;
}
