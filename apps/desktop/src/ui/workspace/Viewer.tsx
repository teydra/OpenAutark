// A picture or video large over the app (viewer.ts says which): a click in a chat opens it at once. The arrows, the arrow keys or a
// swipe go through the chat's others, two fingers or Ctrl and the wheel zoom (file-view/pdf/zoom.ts). What a person does with
// a file stands in its bar: copy and show it in its folder on the PC, save and share elsewhere, a video's comments in its tab.
// The cross, Escape, the phone's Back or another screen close it.
// Owns: this view and its bar. Never: how a file is loaded, saved or shared (Media.tsx, SaveButton.tsx, viewer-share.ts).

import { useEffect, useRef, useState } from 'preact/hooks';
import type { FileRef } from '../../shared/model/system.ts';
import { MediaPlayer, useMediaUrl } from '../blocks/ui/Media.tsx';
import { showVideo } from '../chat/side-pane.ts';
import { addBackLayer } from '../lib/back-layers.ts';
import { fileFacts } from '../lib/files.ts';
import { platform } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { route } from '../lib/store.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { IconButton, Spinner } from '../lib/ui.tsx';
import { useZoom } from './file-view/pdf/zoom.ts';
import { SaveButton } from './SaveButton.tsx';
import { canShare, copyPicture, shareFile } from './viewer-share.ts';
import { closeViewer, stepViewer, viewer, type OpenViewer, type Viewed } from './viewer.ts';

/** How far a finger goes sideways before it means the next picture. */
const SWIPE = 60;

function Picture(props: { file: Viewed }) {
  const media = useMediaUrl(props.file.fileId, props.file.fileId);
  const [undrawn, setUndrawn] = useState(false); // the page has no decoder for it (HEIC, TIFF)
  if (undrawn) return <p class="viewer-note">This picture can't be shown here. {platform === 'desktop' ? 'Open it' : 'Save it'} to see it.</p>;
  if (media.url) return <img src={media.url} alt={props.file.name ?? ''} draggable={false} onError={() => setUndrawn(true)} />;
  return media.note ?? <Spinner label="Loading picture" />;
}

function Stage(props: { file: Viewed; video: boolean }) {
  const view = useRef<HTMLDivElement>(null);
  const from = useRef<{ x: number; y: number } | null>(null);
  useZoom(view);
  const zoomed = () => Number(view.current?.style.getPropertyValue('--zoom') || 1) > 1;
  const start = (event: TouchEvent) => { const [one, two] = event.touches; from.current = one && !two && !zoomed() ? { x: one.clientX, y: one.clientY } : null; };
  const end = (event: TouchEvent) => {
    const [begun, last] = [from.current, event.changedTouches[0]];
    from.current = null;
    if (!begun || !last) return;
    const [x, y] = [last.clientX - begun.x, last.clientY - begun.y];
    if (Math.abs(x) > SWIPE && Math.abs(x) > 2 * Math.abs(y)) stepViewer(x < 0 ? 1 : -1);
  };
  // beside the picture a click closes, as everywhere such a view opens
  const beside = (event: MouseEvent) => { if ((event.target as Element).matches('.viewer-stage, .viewer-room')) closeViewer(); };
  return (
    <div class="viewer-stage" ref={view} onClick={beside} onTouchStart={start} onTouchEnd={end} onTouchCancel={() => { from.current = null; }}>
      <div class="viewer-room">
        {props.video ? <MediaPlayer src={props.file.fileId} fileId={props.file.fileId} originalSize={props.file.size} kind="video" /> : <Picture file={props.file} />}
      </div>
    </div>
  );
}

function Bar(props: { shown: OpenViewer; file: Viewed; video: boolean }) {
  const { shown, file, video } = props;
  const [facts, setFacts] = useState<FileRef | null>(null);
  const [sharing, setSharing] = useState(false);
  useEffect(() => { // a picture in an agent's block comes with its id alone
    let alive = true;
    fileFacts(file.fileId).then((ref) => { if (alive) setFacts(ref); }, () => undefined);
    return () => { alive = false; };
  }, [file.fileId]);
  const known = facts && file.name ? { ...facts, name: file.name } : facts;
  const open = (reveal: boolean) => { rpc.call('files.open', { id: file.fileId, reveal }).catch((error: unknown) => toastError(error, "Couldn't open the file")); };
  const copy = () => {
    copyPicture(document.querySelector<HTMLImageElement>('.viewer-room > img')).then(() => pushToast({ title: 'Copied', tone: 'info' }, 1500), (error: unknown) => toastError(error, 'Copy failed'));
  };
  const share = () => {
    if (!known) return;
    setSharing(true);
    shareFile(known).catch((error: unknown) => toastError(error, "Couldn't share the file")).finally(() => setSharing(false));
  };
  const name = file.name ?? facts?.name ?? '';
  return (
    <div class="viewer-bar">
      <IconButton icon="x" label="Close" onClick={closeViewer} />
      <span class="viewer-name" title={name}>{name}</span>
      {shown.items.length > 1 && <span class="viewer-count" aria-live="polite">{shown.at + 1} of {shown.items.length}</span>}
      {video && shown.chat && <IconButton icon="chat-text" label="Comments and versions" onClick={() => { const chat = shown.chat!; closeViewer(); showVideo(chat, { fileId: file.fileId }); }} />}
      {platform === 'desktop' && !video && <IconButton icon="copy" label="Copy picture" onClick={copy} />}
      {platform === 'desktop' && can('files.open') && <IconButton icon="folder" label="Save and show in folder" onClick={() => open(true)} />}
      {platform === 'desktop' && can('files.open') && <button type="button" class="button secondary" onClick={() => open(false)}>Open</button>}
      {platform !== 'desktop' && known && canShare(known) && <IconButton icon="share" label="Share" busy={sharing} disabled={sharing} onClick={share} />}
      {platform !== 'desktop' && <SaveButton key={file.fileId} file={known} />}
    </div>
  );
}

function Open(props: { shown: OpenViewer }) {
  const { shown } = props;
  const whole = useRef<HTMLDivElement>(null);
  const file = shown.items[shown.at]!;
  const video = file.mime?.startsWith('video/') === true;
  useEffect(() => {
    const before = document.activeElement;
    whole.current?.focus({ preventScroll: true });
    const away = addBackLayer({ open: () => true, close: closeViewer });
    const from = route.peek();
    const off = route.subscribe((now) => { if (now !== from) closeViewer(); });
    return () => { away(); off(); if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true }); };
  }, []);
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (event.key === 'Tab') { // stays in this view
        const stops = [...whole.current!.querySelectorAll<HTMLElement>('button:not(:disabled), video')];
        const at = stops.indexOf(document.activeElement as HTMLElement);
        const next = event.shiftKey ? (at <= 0 ? stops.length - 1 : at - 1) : (at + 1) % stops.length;
        stops[next]?.focus();
      } else if (event.key === 'Escape') closeViewer();
      else if (step && !(event.target instanceof HTMLVideoElement)) stepViewer(step); // in a player they seek
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('keydown', keys, true); // before the panels' own Escape
    return () => window.removeEventListener('keydown', keys, true);
  }, []);
  return (
    <div class="viewer" ref={whole} tabIndex={-1} role="dialog" aria-modal="true" aria-label={file.name ?? (video ? 'Video' : 'Picture')}>
      <Bar shown={shown} file={file} video={video} />
      <Stage key={file.fileId} file={file} video={video} />
      {shown.at > 0 && <IconButton icon="caret-left" label="Previous" class="viewer-step back" onClick={() => stepViewer(-1)} />}
      {shown.at < shown.items.length - 1 && <IconButton icon="caret-right" label="Next" class="viewer-step on" onClick={() => stepViewer(1)} />}
    </div>
  );
}

/** Mounted once by the app. */
export function ViewerHost() {
  const shown = viewer.value;
  return shown ? <Open shown={shown} /> : null;
}
