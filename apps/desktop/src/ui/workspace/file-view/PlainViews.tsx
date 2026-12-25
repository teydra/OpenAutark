// The views of files the page draws by itself, for bytes that lie inside another file or came whole over a phone's link: a
// picture, a video or recording, an HTML page (the same locked frame as everywhere: HtmlPage.tsx), Markdown and text. A phone
// never lays out 50 MB of log: over TEXT_VIEW_MAX text and Markdown are plain text drawn where the person reads
// (25.12.2026, ../long-text), and a web page shows its first part.
// Owns: those five and TEXT_SHOWN. Never: runs a page's scripts.

import type { ComponentChildren } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { Markdown } from '../../blocks/markdown.tsx';
import { fileSize } from '../../lib/format.ts';
import { HtmlPage } from '../HtmlPage.tsx';
import { PIECE } from '../long-text/bytes.ts';
import { LongText } from '../long-text/LongText.tsx';
import { TEXT_VIEW_MAX } from '../media-facts.ts';
import { BlobImage, CannotDraw, Parsed, useBlobUrl } from './Parsed.tsx';
import { CannotShow, textOf, type ViewFile, type ViewProps } from './view-file.ts';

/** How much of a long text is drawn at first, and by each tap on "Show more". */
export const TEXT_SHOWN = 200_000;

/** Slice before Parsed reads the bytes, not after reading the whole file into memory. */
function Written({ file, children }: { file: ViewFile; children(text: string, cut: boolean): ComponentChildren }) {
  const cut = file.blob.size > TEXT_VIEW_MAX;
  const part = useMemo(() => cut ? { ...file, blob: file.blob.slice(0, TEXT_VIEW_MAX) } : file, [file]);
  const parse = (bytes: Uint8Array) => {
    const text = textOf(bytes, cut);
    if (text === null) throw new CannotShow('');
    return text;
  };
  return (
    <Parsed file={part} parse={parse}>
      {(text) => text.trim() || cut ? children(text, cut) : <p class="workspace-start file-view-none">This file is empty.</p>}
    </Parsed>
  );
}

function StartOnly({ size }: { size: number }) {
  return <p class="pane-note">This is the start of the file: {fileSize(TEXT_VIEW_MAX)} of {fileSize(size)}.</p>;
}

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
  return <Written file={file}>{(text, cut) => <>{cut && <StartOnly size={file.blob.size} />}<HtmlPage html={text} title={file.name} /></>}</Written>;
}

/** Bytes that are here already, read to their end as plain text. */
function WholeText({ file }: { file: ViewFile }) {
  const { blob } = file;
  const ask = async (offset: number) => ({ bytes: new Uint8Array(await blob.slice(offset, offset + PIECE).arrayBuffer()), size: blob.size });
  return <LongText name={file.name} ask={ask} notText={<CannotDraw name={file.name} />} />;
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
