// A message's picture and recording inside a phone app (the owner, 24.12.2026: what the phone needs is stored on it, and it uses
// less data). There a file comes over the phone's link or from the phone itself (pwa/kept-files.ts), so
//  - a picture the phone holds is drawn without a loading sign, in a box of its final size, so nothing below it moves;
//  - a recording is not loaded because it is drawn: its player stands there with the length its line or the media library
//    names, and the first tap loads and plays it. One the phone holds is ready at once, with its bars;
//  - a picture over the preview limit (files.ts PREVIEW_MAX) names its size and comes on a tap, of any size. What large thing
//    was asked for can be stopped again: it costs data and the meeting server's daily budget;
//  - a recording this phone cannot play says so and offers to save it, for another app;
//  - what is not here while the phone has no connection says so in plain words and comes when it is connected again.
// A PC's window and a browser keep the ways of Attachments.tsx.
// Owns: these two views and when they load. Never: the player itself (VoicePlayer.tsx), a file's chip (its caller's), reading
// or keeping bytes (lib/files.ts, pwa/kept-files.ts).

import type { VNode } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Attachment } from '../../shared/model/chat.ts';
import { CantShow } from '../blocks/ui/media-link.tsx';
import { Spinner } from '../lib/ui.tsx';
import { fileBlob, FileTooLarge, fileUrlReady, heldFileUrl, holdFileUrl, loadProgress, loadRuns, LoadStopped, notShownWhy, PREVIEW_MAX, ANY_SIZE, stopLoad, useFileUrl } from '../lib/files.ts';
import { fileSize } from '../lib/format.ts';
import { isLocalFile } from '../lib/local-file-store.ts';
import { recordingLengths } from '../lib/media-kinds.ts';
import { playerGuard } from '../lib/media-stream.ts';
import { rpc } from '../lib/rpc.ts';
import { ON_PC, useAway, useLate, useNotHere } from '../pwa/away.ts';
import { holdsFile, onFileKept } from '../pwa/kept-files.ts';
import { VoicePlayer } from './VoicePlayer.tsx';

/** A chip in place of the view: why it cannot show itself, how to play it, or how to stop its load. */
export type AsChip = (more: { why?: string; length?: number; busy?: boolean; onOpen?: () => void; onStop?: () => void }) => VNode;

/** The box a picture alone in its message will fill (chat.css: at most 360 wide and 320 high), known from its line. */
export function pictureBox({ width, height }: Pick<Attachment, 'width' | 'height'>): { width: string; aspectRatio: string } | undefined {
  if (!width || !height) return undefined;
  return { width: `${Math.round(Math.min(width, 360, (320 * width) / height))}px`, aspectRatio: `${width} / ${height}` };
}

interface PictureView { attachment: Attachment; alone: boolean; chip: AsChip; onOpen: () => void }

export function PhonePicture(props: PictureView) {
  const { fileId, size } = props.attachment;
  const [large, setLarge] = useState(false); // its line named no size, or a wrong one
  // A picture picked here waits on this phone: whatever its size, nothing has to come.
  if ((large || size > PREVIEW_MAX) && !isLocalFile(fileId)) return <LargePicture key={fileId} {...props} />;
  return <SmallPicture {...props} onLarge={() => setLarge(true)} />;
}

function Picture(props: PictureView & { url: string | null; spin: boolean; onUndrawn: () => void }) {
  const { name } = props.attachment;
  return (
    <button type="button" class="attachment-image" title={name} style={props.alone ? pictureBox(props.attachment) : undefined} onClick={props.onOpen}>
      {props.url ? <img src={props.url} alt={name} loading="lazy" onError={props.onUndrawn} /> : props.spin ? <Spinner size={14} /> : null}
    </button>
  );
}

function SmallPicture(props: PictureView & { onLarge: () => void }) {
  const { fileId, size } = props.attachment;
  const url = useFileUrl(fileId);
  const [failed, setFailed] = useState<unknown>(null);
  const [undrawn, setUndrawn] = useState(false); // the page has no decoder for it (HEIC, TIFF): a tap still shows it
  const gone = useAway();
  const away = gone && !isLocalFile(fileId); // a picture picked here waits on this phone, never on the PC
  const onPc = useNotHere(away && !url ? fileId : null);
  const late = useLate(!url);
  useEffect(() => {
    let alive = true;
    const load = () => { fileUrlReady(fileId).then(() => { if (alive) setFailed(null); }, (error: unknown) => {
      if (!alive) return;
      if (error instanceof FileTooLarge) props.onLarge(); else setFailed(error ?? true);
    }); };
    load();
    const off = rpc.onOpen(load); // one that failed without a connection comes with it
    return () => { alive = false; off(); };
  }, [fileId]);
  if (undrawn) return props.chip({});
  if (!url && (failed || onPc)) return props.chip({ why: away ? ON_PC : notShownWhy(size, failed) });
  return <Picture {...props} url={url} spin={late} onUndrawn={() => setUndrawn(true)} />;
}

function LargePicture(props: PictureView) {
  const { url, looking, busy, why, share, ask, stop } = useOnAsk(props.attachment.fileId);
  const [undrawn, setUndrawn] = useState(false);
  const late = useLate(looking);
  if (undrawn) return props.chip({});
  if (url || looking) return <Picture {...props} url={url} spin={late} onUndrawn={() => setUndrawn(true)} />;
  return props.chip({ why: why ?? (busy ? `${share} %` : 'Tap to load'), busy, onOpen: ask, onStop: busy ? stop : undefined });
}

/** A stored file of any size that comes when it is asked for, and at once when this phone holds it. */
function useOnAsk(fileId: string) {
  const [url, setUrl] = useState<string | null>(null);
  const [looked, setLooked] = useState(false);
  const [asked, setAsked] = useState(() => (loadRuns(fileId) ? 1 : 0)); // the taps that asked for it: one from before this view was drawn again counts
  const [failed, setFailed] = useState(false);
  const away = useAway();
  useEffect(() => holdFileUrl(fileId), [fileId]);
  useEffect(() => {
    let alive = true;
    const look = () => { void heldFileUrl(fileId).then((found) => { if (alive) { if (found) setUrl(found); setLooked(true); } }); };
    look();
    const off = onFileKept((id) => { if (id === fileId) look(); }); // sent from this phone a moment ago
    return () => { alive = false; off(); };
  }, [fileId]);
  // Register before Stop can be tapped: a deferred effect could start the load *after* Stop.
  useLayoutEffect(() => {
    if (!asked || url) return undefined;
    let alive = true;
    const load = () => {
      setFailed(false);
      fileUrlReady(fileId, ANY_SIZE).then((ready) => { if (alive) setUrl(ready); },
        (error: unknown) => { if (!alive) return; if (error instanceof LoadStopped) setAsked(0); else setFailed(true); });
    };
    load();
    const off = rpc.onOpen(load);
    return () => { alive = false; off(); };
  }, [asked, url, fileId]);

  const waiting = asked > 0 && !url;
  const onPc = useNotHere(waiting && away ? fileId : null);
  const elsewhere = onPc || (waiting && away && failed);
  const why = !waiting ? undefined : elsewhere ? ON_PC : failed ? 'Could not be loaded – tap to try again' : undefined;
  const busy = waiting && !why;
  return {
    url, elsewhere, why, busy,
    looking: !url && !looked && holdsFile(fileId),
    share: busy ? Math.round(loadProgress(fileId).value * 100) : 0,
    ask: () => { if (elsewhere) return false; setAsked((times) => times + 1); return true; },
    stop: () => { stopLoad(fileId); setAsked(0); },
  };
}

/** `voice`: a voice message, with its own player; any other recording shows the plain player once it is loaded. */
export function PhoneRecording(props: { attachment: Attachment; voice?: boolean; chip: AsChip }) {
  const { attachment } = props;
  const { fileId, size } = attachment;
  const { url, why, busy, share, ask: load, stop } = useOnAsk(fileId);
  const large = size > PREVIEW_MAX;
  const sound = useRef(false); // the last tap still wants to hear it
  const [unplayed, setUnplayed] = useState<string | null>(null); // the address that gave no sound at all: no decoder for it here
  const failed = (event: { currentTarget: { readyState: number } }) => { if (!event.currentTarget.readyState) setUnplayed(url); };
  useLayoutEffect(() => { if (!busy && !url) sound.current = false; }, [busy]); // stopped, or not here: what comes minutes later does not start to sound by itself

  const length = attachment.durationMs ?? recordingLengths.value.get(fileId);
  const ask = () => { const goes = load(); if (goes) sound.current = true; return goes; };
  // One picked here has no file to save yet: its chip stands until it is sent.
  if (url && url === unplayed) return isLocalFile(fileId) ? props.chip({ why: "Can't be played here", length }) : <CantShow kind="audio" fileId={fileId} />;
  if (props.voice) return <VoicePlayer attachment={attachment} length={length} url={url ?? undefined} bytes={url ? fileBlob(fileId) : undefined} ask={{ load: ask, busy, why, size: fileSize(size), share: large ? `${share} %` : undefined, stop: large ? stop : undefined }} onError={failed} />;
  if (url) return <audio class="attachment-audio" controls autoPlay={sound.current} src={url} preload="metadata" onError={failed} {...playerGuard(url)} />;
  return props.chip({ why: why ?? (busy && large ? `${share} %` : undefined), length, busy, onOpen: ask, onStop: busy && large ? stop : undefined });
}
