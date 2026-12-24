// The Media tab's page area for every file that is no plain picture, player, web page or text (24.12.2026): the bytes come
// first (a phone's over its link, a big file after a tap: blocks/ui/media-link.tsx), then the view of its kind. Each view
// is a chunk of its own, loaded when the first such file opens. A file found inside another (a zip's entry, a mail's
// attachment) opens in the same place, with a line above it: back, its name, and its own Save.
// Owns: loading the bytes, the views' list, that line. Never: parses a file, or runs anything a file brings.

import type { ComponentType } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { FileRef } from '../../../shared/model/system.ts';
import { retrying } from '../../blocks/mermaid.ts';
import { useLinkFile } from '../../blocks/ui/media-link.tsx';
import { fileBlob } from '../../lib/files.ts';
import { platform } from '../../lib/platform.ts';
import { toastError } from '../../lib/toasts.ts';
import { IconButton, Spinner } from '../../lib/ui.tsx';
import { isAndroidApp } from '../../pwa/native.ts';
import { hasNativePort } from '../../pwa/native-port.ts';
import { saveToPhone } from '../../pwa/phone-download.ts';
import { saveBlob } from '../media-save.ts';
import { saveLabel } from '../SaveButton.tsx';
import { nested } from './archive/budget.ts';
import { CannotDraw, WayToIt } from './Parsed.tsx';
import { viewOf, type ViewFile, type ViewName, type ViewProps } from './view-file.ts';

type View = ComponentType<ViewProps>;
const plain = (pick: (views: typeof import('./PlainViews.tsx')) => View) => retrying(() => import('./PlainViews.tsx').then((views) => ({ default: pick(views) })));
const VIEWS: Record<ViewName, () => Promise<{ default: View }>> = {
  image: plain((views) => views.ImageView),
  video: plain((views) => views.PlayerView),
  audio: plain((views) => views.PlayerView),
  html: plain((views) => views.PageView),
  markdown: plain((views) => views.MarkdownView),
  text: plain((views) => views.TextView),
  pdf: retrying(() => import('./pdf/PdfView.tsx')),
  word: retrying(() => import('./word/WordView.tsx')),
  sheet: retrying(() => import('./sheet/SheetView.tsx')),
  slides: retrying(() => import('./slides/SlidesView.tsx')),
  'old-office': retrying(() => import('./old-office/OldOfficeView.tsx')),
  mail: retrying(() => import('./mail/MailView.tsx')),
  cards: retrying(() => import('./cards/CardsView.tsx')),
  book: retrying(() => import('./book/BookView.tsx')),
  font: retrying(() => import('./book/FontView.tsx')),
  archive: retrying(() => import('./archive/ArchiveView.tsx')),
  picture: retrying(() => import('./picture/PictureView.tsx')),
};

/** One file's view, by its kind. */
export function OneFile(props: { file: ViewFile; onOpen(inner: ViewFile): void }) {
  const { file } = props;
  const [state, setState] = useState<{ file: ViewFile; view: View | null; failed?: boolean } | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const name = await viewOf(file);
      const view = name ? (await VIEWS[name]()).default : null;
      if (alive) setState({ file, view });
    })().catch(() => { if (alive) setState({ file, view: null, failed: true }); });
    return () => { alive = false; };
  }, [file]);
  if (state?.file !== file) return <Spinner label="Loading file" />;
  const { view: Shown, failed } = state;
  if (!Shown) return <CannotDraw name={file.name} why={failed ? "Its viewer didn't load. Open it again." : ''} />;
  const open = (child: ViewFile) => {
    try { props.onOpen(nested(file, child)); }
    catch (error) { toastError(error, "Couldn't open the file"); }
  };
  return <Shown file={file} onOpen={open} />;
}

/** Saves bytes that lie inside another file: into the phone's Downloads through its app, else as a download. */
async function saveInner(file: ViewFile): Promise<void> {
  if (hasNativePort() && await saveToPhone(file.blob, file.name)) return;
  if (isAndroidApp()) throw new Error("This file can't be saved here.");
  saveBlob(file.blob, file.name);
}

/** `way`: what to do with this file when it cannot be shown. */
export function FileStage(props: { file: FileRef; way: string }) {
  const { file, way } = props;
  const { url, note } = useLinkFile(file.id, 'file');
  const blob = url ? fileBlob(file.id) : undefined;
  const outer = useMemo<ViewFile | null>(() => (blob ? { name: file.name, mime: file.mime, blob } : null), [blob, file.id]);
  const [inside, setInside] = useState<ViewFile[]>([]); // opened one inside the other, the shown one last
  useEffect(() => setInside([]), [file.id]);
  if (!outer) return note ?? <Spinner label="Loading file" />;
  const inner = inside[inside.length - 1];
  const shown = inner ?? outer;
  return (
    <div class="file-view">
      {inner && (
        <div class="file-view-inner">
          <IconButton icon="arrow-left" label={`Back to ${(inside[inside.length - 2] ?? outer).name}`} size="small" onClick={() => setInside((all) => all.slice(0, -1))} />
          <span class="file-view-inner-name" title={inner.name}>{inner.name}</span>
          <button type="button" class="button secondary pane-foot-button" onClick={() => { saveInner(inner).catch((error: unknown) => toastError(error, "Couldn't save the file")); }}>
            {platform === 'desktop' ? 'Save' : saveLabel()}
          </button>
        </div>
      )}
      <WayToIt.Provider value={inner ? 'Save it to open it with another app.' : way}>
        <OneFile key={inside.length} file={shown} onOpen={(next) => setInside((all) => [...all, next])} />
      </WayToIt.Provider>
    </div>
  );
}
