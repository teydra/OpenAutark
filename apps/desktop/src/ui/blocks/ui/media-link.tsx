// A stored video, recording, picture or other file inside a phone app (08.12.2026: a 25 MB video showed only a file icon). A phone's
// page has no streaming route, only its link (lib/media-stream.ts): the bytes come first. Up to PREVIEW_MAX they load by
// themselves; a bigger file waits for a tap ("Load video · 12.0 MB") – it costs data and the meeting server's daily budget
// – and shows how far it is, whatever its size, with a Stop; when it cannot be read or played, one line says so and what to do.
// 24.12.2026: a file the phone holds (pwa/kept-files.ts) shows at once, whatever its size and without a connection. One it
// does not hold says that it is on the PC while there is no connection, and is asked for again when that opens.
// Owns: that state and its words (MediaNote: the line in place of a player or picture, never a bare icon).
// Never: reads bytes itself (lib/files.ts), or loads a big file nobody asked for.

import type { ComponentChildren, VNode } from 'preact';
import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import { ANY_SIZE, fileBlob, fileFacts, fileUrlReady, heldFileUrl, holdFileUrl, loadProgress, loadRuns, LoadStopped, overLimit, PREVIEW_MAX, stopLoad } from '../../lib/files.ts';
import { fileSize } from '../../lib/format.ts';
import { platform } from '../../lib/platform.ts';
import { errorText } from '../../lib/rpc.ts';
import { Icon, Spinner } from '../../lib/ui.tsx';
import { ON_PC, useAgain, useAway, useLate, useNotHere } from '../../pwa/away.ts';
import { isPhoneApp } from '../../pwa/native.ts';
import { onPhoneLink } from '../../pwa/phone-link.ts';
import { cantSave } from '../../workspace/media-save.ts';
import { SaveButton } from '../../workspace/SaveButton.tsx';

export type LinkKind = 'video' | 'audio' | 'image' | 'file';
const NOUN: Record<LinkKind, string> = { video: 'video', audio: 'recording', image: 'picture', file: 'file' };

/** The most one read of a stored file brings off the phone's link (files.read READ_MAX_BYTES, runtime/rpc/handlers/files.ts); on it a file comes in pieces. */
export const READ_MAX = 25 * 1024 * 1024;
const mostHere = (): number => (onPhoneLink() ? ANY_SIZE : READ_MAX);

export function MediaNote(props: { text: string; children?: ComponentChildren }) {
  return <div class="b-media-missing b-media-note" role="status"><span>{props.text}</span>{props.children}</div>;
}

/** The loader while a file's bytes come, with the share that is here (0..1; 0: none yet) and, for a load somebody asked for, a way to end it. */
export function LoadingShare(props: { noun: string; share: number; onStop?: () => void }) {
  const { noun, share, onStop } = props;
  return (
    <MediaNote text={`Loading ${noun}…${share ? ` ${Math.round(share * 100)} %` : ''}`}>
      <Spinner />
      {onStop && <button type="button" class="button secondary" onClick={onStop}>Stop</button>}
    </MediaNote>
  );
}

/** Why nothing shows and how to get it all the same: a player that cannot play the file, a picture that cannot be shown. `save: false` where the view's own line already has the one Save button (the Video tab). */
export function CantShow(props: { kind: LinkKind; fileId?: string | null; originalSize?: number; why?: string; save?: boolean }) {
  const noun = NOUN[props.kind];
  const verb = props.kind === 'image' || props.kind === 'file' ? 'shown' : 'played';
  const desktop = platform === 'desktop';
  // Save means the original, even when the player was trying a smaller copy.
  const size = props.originalSize ?? (props.fileId ? fileBlob(props.fileId)?.size : undefined);
  const limit = size === undefined ? '' : cantSave(size);
  const way = desktop ? 'Open it with another app.' : `${isPhoneApp() ? 'Save it to your phone' : 'Download it'} and open it with another app.`;
  return (
    <MediaNote text={`This ${noun} can't be ${verb} here.${props.why ? ` ${props.why}` : ''} ${limit || way}`}>
      {!desktop && !limit && props.fileId && props.save !== false && <SaveButton fileId={props.fileId} class="b-media-save" />}
    </MediaNote>
  );
}

/**
 * The URL of `fileId` (null: none wanted) once its bytes are here, and until then what to show in its place: a spinner,
 * the Load button, the share that arrived, or the one line saying why not.
 */
export function useLinkFile(fileId: string | null, kind: LinkKind): { url: string | null; note: VNode | null } {
  const [state, setState] = useState<{ id: string; size?: number; url?: string; error?: string; asked?: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const own = state && state.id === fileId ? state : null;
  const put = (id: string, next: { size?: number; url?: string; error?: string; asked?: boolean }) =>
    setState((old) => ({ ...(old?.id === id ? old : {}), ...next, id }));
  const waiting = !!fileId && !own?.url;
  const phone = onPhoneLink();
  const gone = useAway();
  const away = gone && phone; // the desktop and a browser hold nothing: no words of a phone without its PC there
  const onPc = useNotHere(waiting && away ? fileId : null);
  const slow = useLate(waiting);
  const late = slow || !phone;
  const again = useAgain(waiting);
  useEffect(() => (fileId ? holdFileUrl(fileId) : undefined), [fileId]);
  useEffect(() => {
    if (!fileId) return undefined;
    let alive = true;
    void heldFileUrl(fileId).then((url) => { if (alive && url) put(fileId, { url }); });
    return () => { alive = false; };
  }, [fileId]);
  // the facts first: one small call, no bytes
  useEffect(() => {
    if (!fileId) return undefined;
    let alive = true;
    if (again) put(fileId, { error: undefined }); // the connection is back
    fileFacts(fileId).then((ref) => { if (alive) put(fileId, { size: ref.size }); },
      (error: unknown) => { if (alive) put(fileId, { error: errorText(error) }); });
    return () => { alive = false; };
  }, [fileId, attempt, again]);
  const size = own?.size;
  const most = mostHere();
  // Join a running load immediately, not as a fresh tap when its size arrives: it may have been stopped by then.
  const joining = phone && !!fileId && loadRuns(fileId);
  // A late size after a failed load is not a retry. A tap or a reconnect clears the error.
  const wanted = joining || (!own?.error && size !== undefined && size <= most && (size <= PREVIEW_MAX || own?.asked === true));
  // Register before the first visible Stop, just as in PhoneFiles.
  useLayoutEffect(() => {
    if (!fileId || !wanted) return undefined;
    let alive = true;
    fileUrlReady(fileId, most).then((url) => { if (alive) put(fileId, { url }); },
      (error: unknown) => { if (alive) put(fileId, error instanceof LoadStopped ? { asked: false } : { error: errorText(error), ...(joining ? { asked: true } : {}) }); });
    return () => { alive = false; };
  }, [fileId, wanted, attempt, again]);

  if (!fileId) return { url: null, note: null };
  if (own?.url) return { url: own.url, note: null };
  const noun = NOUN[kind];
  let note: VNode;
  if (size !== undefined && size > most) note = <MediaNote text={`This ${noun} is too large to show here: ${overLimit(size, most)}.`} />;
  else if (onPc || (away && own?.error)) note = <MediaNote text={ON_PC} />;
  else if (own?.error) {
    const retry = () => { put(fileId, { error: undefined }); setAttempt((n) => n + 1); };
    note = <MediaNote text={`Couldn't load this ${noun}. ${own.error}`}><button type="button" class="button secondary" onClick={retry}>Try again</button></MediaNote>;
  } else if (!late) note = <MediaNote text="" />; // what the phone holds is here sooner than a loading sign
  else if (size === undefined || away) note = <Spinner label={`Loading ${noun}`} />; // away: the phone's own storage takes long
  else if (!wanted) {
    note = (
      <button type="button" class="b-media-load" onClick={() => put(fileId, { asked: true })}>
        <Icon name={kind === 'image' || kind === 'file' ? kind : 'play'} size={18} /><span>Load {noun} · {fileSize(size)}</span>
      </button>
    );
  } else note = <LoadingShare noun={noun} share={loadProgress(fileId).value} onStop={phone && size > PREVIEW_MAX ? () => stopLoad(fileId) : undefined} />;
  return { url: null, note };
}
