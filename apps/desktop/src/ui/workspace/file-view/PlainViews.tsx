// The views of files the page draws by itself, for bytes that lie inside another file or came whole over a phone's link: a
// picture, a video or recording, an HTML page (the same locked frame as everywhere: HtmlPage.tsx), Markdown and text. A very
// long text shows its first part, so a phone never lays out 50 MB of log.
// Owns: those five and TEXT_SHOWN. Never: runs a page's scripts.

import { useState } from 'preact/hooks';
import { Markdown } from '../../blocks/markdown.tsx';
import { fileSize } from '../../lib/format.ts';
import { HtmlPage } from '../HtmlPage.tsx';
import { TEXT_VIEW_MAX } from '../media-facts.ts';
import { BlobImage, CannotDraw, Parsed, useBlobUrl } from './Parsed.tsx';
import { CannotShow, textOf, type ViewFile, type ViewProps } from './view-file.ts';

/** How much of a long text is drawn at first, and by each tap on "Show more". */
export const TEXT_SHOWN = 200_000;

/** A file's words, at most TEXT_VIEW_MAX of its bytes. */
async function words(file: ViewFile): Promise<{ text: string; cut: boolean }> {
  const cut = file.blob.size > TEXT_VIEW_MAX;
  const text = textOf(new Uint8Array(await file.blob.slice(0, TEXT_VIEW_MAX).arrayBuffer()), cut);
  if (text === null) throw new CannotShow('');
  return { text, cut };
}
const parseWords = (_bytes: Uint8Array, file: ViewFile) => words(file);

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
  return <Parsed file={file} parse={parseWords}>{({ text }) => <HtmlPage html={text} title={file.name} />}</Parsed>;
}

export function MarkdownView({ file }: ViewProps) {
  return <Parsed file={file} parse={parseWords}>{({ text }) => <div class="file-view-page"><Markdown text={text} class="pane-media-doc" /></div>}</Parsed>;
}

function LongText(props: { text: string; cut: boolean; size: number }) {
  const [shown, setShown] = useState(TEXT_SHOWN);
  const more = props.text.length > shown;
  return (
    <div class="file-view-page">
      <pre class="pane-media-text">{more ? props.text.slice(0, shown) : props.text}</pre>
      {more && <button type="button" class="button secondary file-view-more" onClick={() => setShown((n) => n + TEXT_SHOWN)}>Show more</button>}
      {!more && props.cut && <p class="pane-note">This is the start of the file: {fileSize(TEXT_VIEW_MAX)} of {fileSize(props.size)}.</p>}
    </div>
  );
}

export function TextView({ file }: ViewProps) {
  return <Parsed file={file} parse={parseWords}>{({ text, cut }) => <LongText text={text} cut={cut} size={file.blob.size} />}</Parsed>;
}
