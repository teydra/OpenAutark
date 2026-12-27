// A message's picture and recording inside a phone app (the owner, 24.12.2026: what the phone needs is stored on it, and it uses
// less data). There a file comes over the phone's link or from the phone itself (pwa/kept-files.ts), so
//  - a picture the phone holds is drawn without a loading sign, in a box of its final size, so nothing below it moves;
//  - a recording is not loaded because it is drawn: its player stands there with the length its line or the media library
//    names, and the first tap loads and plays it. One the phone holds is ready at once, with its bars;
//  - what is not here while the phone has no connection says so in plain words and comes when it is connected again.
// A PC's window and a browser keep the ways of Attachments.tsx.
// Owns: these two views and when they load. Never: the player itself (VoicePlayer.tsx), a file's chip (its caller's), reading
// or keeping bytes (lib/files.ts, pwa/kept-files.ts).

import type { VNode } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Attachment } from '../../shared/model/chat.ts';
import { Spinner } from '../lib/ui.tsx';
import { fileBlob, FileTooLarge, fileUrlReady, heldFileUrl, holdFileUrl, notShownWhy, PHONE_FILE_MAX, useFileUrl } from '../lib/files.ts';
import { fileSize } from '../lib/format.ts';
import { isLocalFile } from '../lib/local-file-store.ts';
import { recordingLengths } from '../lib/media-kinds.ts';
import { playerGuard } from '../lib/media-stream.ts';
import { rpc } from '../lib/rpc.ts';
import { ON_PC, useAway, useLate, useNotHere } from '../pwa/away.ts';
import { onFileKept } from '../pwa/kept-files.ts';
import { VoicePlayer } from './VoicePlayer.tsx';

/** A chip in place of the view: why it cannot show itself, or how to play it. */
export type AsChip = (more: { why?: string; length?: number; busy?: boolean; onOpen?: () => void }) => VNode;

/** The box a picture alone in its message will fill (chat.css: at most 360 wide and 320 high), known from its line. */
export function pictureBox({ width, height }: Pick<Attachment, 'width' | 'height'>): { width: string; aspectRatio: string } | undefined {
  if (!width || !height) return undefined;
  return { width: `${Math.round(Math.min(width, 360, (320 * width) / height))}px`, aspectRatio: `${width} / ${height}` };
}

export function PhonePicture(props: { attachment: Attachment; alone: boolean; chip: AsChip; onOpen: () => void }) {
  const { fileId, name, size } = props.attachment;
  const url = useFileUrl(fileId);
  const [failed, setFailed] = useState<unknown>(null);
  const [undrawn, setUndrawn] = useState(false); // the page has no decoder for it (HEIC, TIFF): a tap still shows it
  const gone = useAway();
  const away = gone && !isLocalFile(fileId); // a picture picked here waits on this phone, never on the PC
  const onPc = useNotHere(away && !url ? fileId : null);
  const late = useLate(!url);
  useEffect(() => {
    let alive = true;
    const load = () => { fileUrlReady(fileId).then(() => { if (alive) setFailed(null); }, (error: unknown) => { if (alive) setFailed(error ?? true); }); };
    load();
    const off = rpc.onOpen(load); // one that failed without a connection comes with it
    return () => { alive = false; off(); };
  }, [fileId]);
  if (undrawn) return props.chip({});
  if (!url && (failed || onPc)) return props.chip({ why: away && !(failed instanceof FileTooLarge) ? ON_PC : notShownWhy(size, failed) });
  return (
    <button type="button" class="attachment-image" title={name} style={props.alone ? pictureBox(props.attachment) : undefined} onClick={props.onOpen}>
      {url ? <img src={url} alt={name} loading="lazy" onError={() => setUndrawn(true)} /> : late ? <Spinner size={14} /> : null}
    </button>
  );
}

/** `voice`: a voice message, with its own player; any other recording shows the plain player once it is loaded. */
export function PhoneRecording(props: { attachment: Attachment; voice?: boolean; chip: AsChip }) {
  const { attachment } = props;
  const { fileId, size } = attachment;
  const [url, setUrl] = useState<string | null>(null);
  const [asked, setAsked] = useState(0); // the taps that asked for it
  const [failed, setFailed] = useState(false);
  const sound = useRef(false); // the last tap still wants to hear it
  const away = useAway();
  useEffect(() => holdFileUrl(fileId), [fileId]);
  useEffect(() => {
    let alive = true;
    const look = () => { void heldFileUrl(fileId).then((found) => { if (alive && found) setUrl(found); }); };
    look();
    const off = onFileKept((id) => { if (id === fileId) look(); }); // sent from this phone a moment ago
    return () => { alive = false; off(); };
  }, [fileId]);
  // Asked for once, it comes: also when the connection was away meanwhile.
  useEffect(() => {
    if (!asked || url) return undefined;
    let alive = true;
    const load = () => {
      setFailed(false);
      fileUrlReady(fileId, PHONE_FILE_MAX).then((ready) => { if (alive) setUrl(ready); }, () => { if (alive) setFailed(true); });
    };
    load();
    const off = rpc.onOpen(load);
    return () => { alive = false; off(); };
  }, [asked, url, fileId]);

  const waiting = asked > 0 && !url;
  const onPc = useNotHere(waiting && away ? fileId : null);
  const elsewhere = onPc || (waiting && away && failed);
  useLayoutEffect(() => { if (elsewhere) sound.current = false; }, [elsewhere]); // what comes minutes later does not start to sound by itself

  if (size > PHONE_FILE_MAX && !url) return props.chip({ why: notShownWhy(size, undefined, PHONE_FILE_MAX) });
  const length = attachment.durationMs ?? recordingLengths.value.get(fileId);
  const why = !waiting ? undefined : elsewhere ? ON_PC : failed ? 'Could not be loaded – tap to try again' : undefined;
  const busy = waiting && !why;
  const ask = () => { if (elsewhere) return false; sound.current = true; setAsked((times) => times + 1); return true; };
  if (props.voice) return <VoicePlayer attachment={attachment} length={length} url={url ?? undefined} bytes={url ? fileBlob(fileId) : undefined} ask={{ load: ask, busy, why, size: fileSize(size) }} />;
  if (url) return <audio class="attachment-audio" controls autoPlay={sound.current} src={url} preload="metadata" {...playerGuard(url)} />;
  return props.chip({ why, length, busy, onOpen: ask });
}
