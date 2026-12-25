// What every view of a file shares: its bytes are read and parsed once, the page's one loading sign shows meanwhile, and a file
// that cannot be drawn says so in one line. A view hands in `parse` (bytes in, a plain model out – testable without a page)
// and draws the model. Pictures inside a file (a letterhead, a slide's photo) are Blobs in that model; BlobImage shows one and
// frees its address when it leaves the page.
// Owns: that state, CannotDraw (the line), WayToIt and BlobImage. Never: knows a file format.

import { createContext, type ComponentChildren } from 'preact';
import { useContext, useEffect, useState } from 'preact/hooks';
import { Icon, Spinner } from '../../lib/ui.tsx';
import { CannotShow, type ViewFile } from './view-file.ts';

/** The object URL of `blob` while the component is on the page; null before that. */
export function useBlobUrl(blob: Blob | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) { setUrl(null); return undefined; }
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);
  return url;
}

/** A picture out of a file. Its Blob needs its type (an SVG shows only as image/svg+xml). */
export function BlobImage(props: { blob: Blob; alt?: string; class?: string; style?: Record<string, string>; onError?(): void }) {
  const url = useBlobUrl(props.blob);
  return url ? <img src={url} alt={props.alt ?? ''} class={props.class} style={props.style} onError={props.onError} /> : null;
}

/** Why `error` keeps a file from showing, for the person: the sentence of a CannotShow, nothing for a surprise in the bytes. */
export const whyNot = (error: unknown): string => (error instanceof CannotShow ? error.message : '');

/** What the person can do with a file that cannot be shown here (FileStage: save it, open it on the PC …). */
export const WayToIt = createContext('');

/** In place of a file that cannot be drawn: its name, why, and the way to it. */
export function CannotDraw(props: { name: string; why?: string; children?: ComponentChildren }) {
  const way = useContext(WayToIt);
  return (
    <div class="workspace-start file-view-none" role="status">
      <Icon name="file" size={24} />
      <p>{props.name}</p>
      <p class="pane-note">Autark can't show this file.{props.why ? ` ${props.why}` : ''}{way ? ` ${way}` : ''}</p>
      {props.children}
    </div>
  );
}

/** Reads and parses `file` once; `children` draws the model. A parser throws CannotShow with the reason, or anything else for damaged bytes. */
export function Parsed<T>(props: { file: ViewFile; parse(bytes: Uint8Array<ArrayBuffer>, file: ViewFile): Promise<T> | T; children(model: T): ComponentChildren }) {
  const { file, parse } = props;
  const [state, setState] = useState<{ blob: Blob; model?: { value: T }; failed?: unknown } | null>(null);
  useEffect(() => {
    let alive = true;
    file.blob.arrayBuffer().then((buffer) => parse(new Uint8Array(buffer), file)).then(
      (value) => { if (alive) setState({ blob: file.blob, model: { value } }); },
      (error: unknown) => {
        if (!(error instanceof CannotShow)) console.error('[file-view]', error);
        if (alive) setState({ blob: file.blob, failed: error });
      });
    return () => { alive = false; };
  }, [file.blob]);
  const own = state?.blob === file.blob ? state : null;
  if (!own) return <Spinner label="Loading file" />;
  if (!own.model) return <CannotDraw name={file.name} why={whyNot(own.failed)} />;
  return <>{props.children(own.model.value)}</>;
}
