// Pane tab › Media: one stored file (a media library row or a chat file, by its id) or a file on this
// PC (by its path, stored first) – an image fitted into the page area, a video or recording in a
// player (streamed, never autoplayed; a phone app loads it over its link, blocks/ui/media-link.tsx), a PDF in Chromium's viewer on the desktop (issue #1, 07.12.2026), a text or Markdown file as its text (17.11.2026), an HTML file as its page (08.12.2026, with Print from 09.12.2026: PrintButton.tsx), every
// other kind – a phone's PDF, Office files, a mail, a zip … – in its own view (24.12.2026: file-view/FileStage.tsx). One
// line under it: the name, its facts ("1280×720 · 0:42 · 3.2 MB") and Open on the PC. A right click
// offers Open and Show in folder. B-076: a file of a linked PC (`device`) is stored there and its bytes
// come here (one line says so while that PC is offline); a video's second follows the same tab
// elsewhere when someone seeks or pauses (view-sync.ts). B-084: a stored file (by id, or one of a linked PC) also has
// Open and "Save" on the desktop (files.open with reveal: a named copy here, shown in its folder – files.open fetches
// bytes still on the other PC first); off the desktop "Save to phone" in a phone app, else "Download" (SaveButton.tsx).
// B-081: a path that holds nothing on its PC is the not-found page (PathMissing.tsx: that PC's similar paths, no Create)
// and is not asked for again – only an unreachable PC is.
// Owns: that view. Never: describes, tags, segments or deletes files (an agent does that on request).

import { useEffect, useRef, useState } from 'preact/hooks';
import type { PathEntry } from '../../shared/api/methods-files.ts';
import { PACE, againIn } from '../../shared/flow/again.ts';
import type { FileRef } from '../../shared/model/system.ts';
import { openPath } from '../blocks/host.ts';
import { Markdown } from '../blocks/markdown.tsx';
import { MediaImage, MediaPlayer } from '../blocks/ui/Media.tsx';
import { MediaNote } from '../blocks/ui/media-link.tsx';
import { base64Bytes } from '../lib/base64.ts';
import { useContextMenu } from '../lib/context-menu.tsx';
import { pieceAt } from '../lib/file-piece.ts';
import { platform } from '../lib/platform.ts';
import { streamUrl } from '../lib/media-stream.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { toastError } from '../lib/toasts.ts';
import { Spinner, type MenuSection } from '../lib/ui.tsx';
import { fileFacts, readStored } from '../lib/files.ts';
import { ON_PC, useAgain, useAway, useLate, useNotHere } from '../pwa/away.ts';
import { keptFile, keptRef } from '../pwa/kept-files.ts';
import { isPhoneApp } from '../pwa/native.ts';
import { onPhoneLink } from '../pwa/phone-link.ts';
import { FileStage } from './file-view/FileStage.tsx';
import { viewFor } from './file-view/view-file.ts';
import { onPc } from './file-tabs.ts';
import { HtmlPage } from './HtmlPage.tsx';
import { LongPage } from './long-text/LongPage.tsx';
import { LongText } from './long-text/LongText.tsx';
import { mediaFacts, TEXT_VIEW_MAX, textKind, viewKind, type TextKind } from './media-facts.ts';
import { cantSave } from './media-save.ts';
import { nameTab } from './pages.ts';
import { PathMissing } from './PathMissing.tsx';
import { PrintButton } from './PrintButton.tsx';
import { SaveButton } from './SaveButton.tsx';
import { useSpace } from './space.ts';
import { useTimePosition } from './view-sync.ts';

/** What to do with a file this view cannot show (a phone's too large one: why it cannot be saved either). */
function wayToIt(file: FileRef): string {
  if (platform === 'desktop') return 'Open it with the button below.';
  return cantSave(file.size) || `${isPhoneApp() ? 'Save it to your phone' : 'Download it'} to open it.`;
}

/**
 * 24.12.2026: while a file is `missing` in a phone app – its PC cannot be reached and the phone does not hold `fileId` either
 * (`away`; no id: only the first), it takes long enough for a loading sign (`late`), the connection is back, so ask once more
 * (`again` counts up). Elsewhere the sign shows at once, as before.
 */
function usePhoneWait(missing: boolean, fileId?: string, ask: (id: string) => Promise<unknown> = keptFile): { away: boolean; late: boolean; again: number } {
  const gone = useAway();
  const notHere = useNotHere(missing && gone && fileId ? fileId : null, ask);
  const away = fileId ? notHere : gone;
  const late = useLate(missing);
  const again = useAgain(missing);
  return onPhoneLink() ? { away, late, again } : { away: false, late: true, again: 0 };
}

/** 17.11.2026: a stored text file's words – Markdown rendered, other text as it is (files.read, at most TEXT_VIEW_MAX); a longer file of any size as plain text, read while the person scrolls, or as its page (25.12.2026, LongText, LongPage). */
function TextStage(props: { file: FileRef; kind: TextKind }) {
  const { file, kind } = props;
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState('');
  const { away, late, again } = usePhoneWait(text === null, failed ? undefined : file.id);
  const large = file.size > TEXT_VIEW_MAX;
  useEffect(() => {
    if (large) return undefined;
    let alive = true;
    const words = onPhoneLink() // 24.12.2026: a phone keeps what was opened on it
      ? readStored(file.id, TEXT_VIEW_MAX).then((blob) => blob.text())
      : rpc.call('files.read', { id: file.id, maxBytes: TEXT_VIEW_MAX }).then(({ dataBase64 }) => new TextDecoder('utf-8').decode(base64Bytes(dataBase64)));
    words.then((read) => { if (alive) setText(read); }, (error: unknown) => { if (alive) setFailed(errorText(error)); });
    return () => { alive = false; };
  }, [file.id, large, again]);
  if (large) {
    const same = { name: file.name, ask: (offset: number, wanted: () => boolean) => pieceAt(file.id, offset, wanted), notText: <MediaNote text={`This file is not text. ${wayToIt(file)}`} /> };
    return kind === 'html' ? <LongPage key={file.id} way={wayToIt(file)} {...same} /> : <LongText key={file.id} {...same} />;
  }
  if (text === null) return away || failed ? <p class="pane-note">{away ? ON_PC : failed}</p> : late ? <Spinner label="Loading file" /> : null;
  if (kind === 'html') return <HtmlPage html={text} title={file.name} />;
  return kind === 'markdown' ? <Markdown text={text} class="pane-media-doc" /> : <pre class="pane-media-text">{text}</pre>;
}

export function MediaView(props: { id: string; fileId?: string; path?: string; device?: string }) {
  const { id, fileId, path, device } = props;
  const space = useSpace();
  const stageRef = useRef<HTMLDivElement>(null);
  const [file, setFile] = useState<FileRef | null>(null);
  const [failed, setFailed] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [near, setNear] = useState<readonly PathEntry[] | null>(null);
  const wait = usePhoneWait(!file && !near, failed ? undefined : fileId, keptRef);
  useEffect(() => {
    let alive = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = fileId ? fileFacts(fileId) : rpc.call('files.uploadPath', { path: path ?? '', ...onPc(device) });
    // A file of a linked PC that could not be had is asked for again on the one waiting rule (1 s doubling to 30 s): that PC may be back by then
    const again = () => { if (alive && device) retry = setTimeout(() => setAttempt((n) => n + 1), againIn(attempt + 1, PACE.link)); };
    load.then((ref) => { if (!alive) return; setFailed(''); setFile(ref); nameTab(id, ref.name, space, viewKind(ref.mime, ref.name) === 'video'); }, (error: unknown) => {
      if (!alive) return;
      setFailed(errorText(error));
      if (!path) { again(); return; }
      // B-081: nothing at the path there is the not-found page with that PC's similar paths, and no new ask
      rpc.call('files.readPath', { path, ...onPc(device) }).then((read) => { if (!alive) return; if (read.state === 'missing') setNear(read.near ?? []); else again(); }, again);
    });
    return () => { alive = false; if (retry) clearTimeout(retry); };
  }, [fileId, path, device, attempt, wait.again]); // a tab's file never changes (its id names it): the view is drawn anew for another
  useTimePosition(id, stageRef);

  // A path of this PC opens in place; anything else is a stored file, whose bytes files.open brings here first.
  const local = Boolean(path) && !device;
  const desktop = platform === 'desktop';
  const canOpen = desktop && (local ? can('files.openPath') : can('files.open'));
  const open = (reveal: boolean) => {
    const done = local && path ? openPath(path, reveal) : file ? rpc.call('files.open', { id: file.id, reveal }) : Promise.resolve();
    void Promise.resolve(done).catch((error: unknown) => toastError(error, "Couldn't open the file"));
  };
  const menu = useContextMenu((): MenuSection[] => canOpen && file ? [{ items: [
    { label: 'Open', onSelect: () => open(false) },
    { label: 'Show in folder', onSelect: () => open(true) },
  ] }] : [], { touchByButton: true }); // a finger's long press marks the file's text, as everywhere; "Open" is a button below

  if (near) return <div class="pane-view"><div class="new-tab"><PathMissing id={id} path={path ?? ''} device={device} near={near} /></div></div>;
  const kind = file ? viewKind(file.mime, file.name) : 'file';
  const text = file && kind === 'file' ? textKind(file.mime, file.name) : null;
  // Issue #1: on the desktop a PDF shows whole in Chromium's viewer (pages, zoom, search, print) from wf-file://; a phone draws its pages itself (file-view/pdf)
  const pdfFrame = file && kind === 'pdf' && desktop ? streamUrl(file.id) : null;
  const long = file !== null && text !== null && file.size > TEXT_VIEW_MAX; // it scrolls itself, edge to edge
  // 24.12.2026: what this tab does not draw by itself has its view in file-view; a kind neither name nor type says is found by the first bytes there
  const view = file ? viewFor(file.mime, file.name) : null;
  const viewed = file !== null && !pdfFrame && (view === 'text' ? !desktop : !['image', 'video', 'audio', 'html', 'markdown'].includes(view ?? ''));
  let stage;
  if (!file) stage = wait.away || failed ? <p class="pane-note">{wait.away ? ON_PC : failed}</p> : wait.late ? <Spinner label="Loading file" /> : null;
  else if (viewed) stage = <FileStage file={file} way={wayToIt(file)} />;
  else if (kind === 'image') stage = <MediaImage src={file.id} fileId={file.id} alt={file.name} />;
  else if (kind === 'video' || kind === 'audio') stage = <MediaPlayer src={file.id} fileId={file.id} kind={kind} />;
  else if (pdfFrame) stage = <iframe class="pane-media-pdf" src={pdfFrame} title={file.name} />;
  else if (text) stage = <TextStage file={file} kind={text} />;

  return (
    <div class={`pane-view pane-media kind-${viewed || long ? 'view' : text === 'html' ? 'html' : text ? 'text' : pdfFrame ? 'pdf-frame' : kind}`} {...menu}>
      <div class="pane-stage" ref={stageRef}>{stage}</div>
      <div class="pane-foot">
        <span class="pane-foot-text" title={file?.name}>{file ? [file.name, mediaFacts(file)].filter(Boolean).join(' · ') : ''}</span>
        {desktop && file && text === 'html' && <PrintButton source={{ id: file.id }} disabled={file.size > TEXT_VIEW_MAX} />}
        {canOpen && <button type="button" class="button secondary pane-foot-button" disabled={!file} onClick={() => open(false)}>Open</button>}
        {canOpen && !local && <button type="button" class="button secondary pane-foot-button" disabled={!file} onClick={() => open(true)}>Save</button>}
        {!desktop && <SaveButton file={file} class="pane-foot-button" />}
      </div>
    </div>
  );
}
