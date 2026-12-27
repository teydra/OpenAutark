// An archive as the folders and files in it, or the document it stands for: a tap goes into a folder or unpacks that one file and
// opens it in the same place; back from there the list stands where it stood. Nothing is unpacked before it is asked for, and
// nothing is written anywhere.
// Owns: that list and the place in it. Never: writes to disk.

import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { mimeForPath } from '../../../../shared/files/mime.ts';
import { fileSize } from '../../../lib/format.ts';
import { toastError } from '../../../lib/toasts.ts';
import { Icon, Spinner } from '../../../lib/ui.tsx';
import { OneFile } from '../FileStage.tsx';
import { CannotDraw, Parsed } from '../Parsed.tsx';
import { ZIP_VIEW_LIMITS } from '../unzip.ts';
import { remaining } from './budget.ts';
import { Comic } from './Comic.tsx';
import { parseArchive } from './packed.ts';
import type { ViewFile, ViewProps } from '../view-file.ts';
import { folderRows, type Archive, type ArchiveRow } from './rows.ts';

/** Rows drawn at first, and by each tap on "Show more". */
const ROWS_SHOWN = 300;

/** Where a zip's list stood when a file of it was opened: this view goes then, and comes anew with Back. */
const places = new WeakMap<Blob, { folder: string; shown: number; top: number }>();

function Listing(props: { zip: Archive; file: ViewFile; onOpen(inner: ViewFile): void }) {
  const { zip, file, onOpen } = props;
  const { blob } = file;
  const list = useRef<HTMLDivElement>(null);
  const [folder, setFolder] = useState(places.get(blob)?.folder ?? ''); // '' or 'a/b/'
  const [shown, setShown] = useState(places.get(blob)?.shown ?? ROWS_SHOWN);
  const [busy, setBusy] = useState<string | null>(null);
  const rows = folderRows(zip.items.values(), folder);
  useLayoutEffect(() => {
    list.current!.scrollTop = places.get(blob)?.top ?? 0;
    places.delete(blob); // once: opened again from the chat, it starts at the top
  }, [folder]);
  const enter = (next: string) => { setFolder(next); setShown(ROWS_SHOWN); };
  const open = (row: ArchiveRow) => {
    if (row.folder) { enter(row.path); return; }
    try {
      if (row.size > remaining(file)) { toastError(new Error('Together these files are too large to open here.'), "Couldn't open the file"); return; }
    } catch (error) { toastError(error, "Couldn't open the file"); return; }
    setBusy(row.path);
    zip.read(row.path).then((bytes) => {
      const mime = mimeForPath(row.name);
      if (!bytes) return;
      places.set(blob, { folder, shown, top: list.current?.scrollTop ?? 0 });
      onOpen({ name: row.name, mime, blob: new Blob([bytes], { type: mime }) });
    }).catch((error: unknown) => toastError(error, "Couldn't open the file")).finally(() => setBusy(null));
  };
  return (
    <div class="file-view-page file-view-archive" ref={list}>
      {!!zip.skipped && !folder && <p class="pane-note">Links and other special or repeated entries are not shown ({zip.skipped}).</p>}
      {folder && (
        <button type="button" class="archive-row" onClick={() => enter(folder.slice(0, folder.lastIndexOf('/', folder.length - 2) + 1))}>
          <Icon name="arrow-left" size={18} /><span class="archive-name">{folder.slice(0, -1)}</span>
        </button>
      )}
      {rows.slice(0, shown).map((row) => (
        <button key={row.path} type="button" class="archive-row" disabled={busy !== null} onClick={() => open(row)}>
          <Icon name={row.folder ? 'folder' : 'file'} size={18} />
          <span class="archive-name">{row.name}</span>
          {busy === row.path ? <Spinner size={14} label="Opening file" /> : <span class="archive-size">{row.folder ? `${row.files} ${row.files === 1 ? 'file' : 'files'}` : fileSize(row.size)}</span>}
        </button>
      ))}
      {!rows.length && <p class="pane-note">This folder is empty.</p>}
      {rows.length > shown && <button type="button" class="button secondary file-view-more" onClick={() => setShown((n) => n + ROWS_SHOWN)}>Show more</button>}
    </div>
  );
}

export default function ArchiveView({ file, onOpen }: ViewProps) {
  if (/\.(7z|rar)$/i.test(file.name)) return <CannotDraw name={file.name} why="This kind of archive needs another app." />;
  if (file.blob.size > ZIP_VIEW_LIMITS.totalBytes) return <CannotDraw name={file.name} why="It is too large to unpack here." />;
  return (
    <Parsed file={file} parse={parseArchive}>
      {(packed) => {
        if (packed.kind === 'listing') return <Listing zip={packed.archive} file={file} onOpen={onOpen} />;
        if (packed.kind === 'comic') return <Comic zip={packed.zip} pages={packed.pages} />;
        return (
          <>
            {packed.kind === 'preview' && <p class="archive-note pane-note">This is the preview saved in the file.</p>}
            <OneFile file={packed.file} onOpen={onOpen} />
          </>
        );
      }}
    </Parsed>
  );
}
