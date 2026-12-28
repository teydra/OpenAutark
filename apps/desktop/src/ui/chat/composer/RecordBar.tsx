// The composer's recorder (F23, owner 16.11.2026: "Aufnehmen … direkt angehängt an die Nachricht, also nicht
// transkribiert"). Plus › Record audio / Record video open this bar in the composer's slot above the field, like the
// schedule block: one row of fixed cells – [preview: video only] [status] [Retake | Photo] [primary, one width] [×] –,
// audio one row high, video as high as its preview, so a click moves nothing. Audio records as soon as the microphone
// is open (the menu pick was the click); video shows the camera first: Record, or Photo (a frame of the preview goes in
// as a picture). Stop attaches the take as a chip of the draft (record-take.ts) and the bar closes; the chip is the
// review (an audio chip plays inline, its × removes it). A take that could not be attached stays: "Not attached: …"
// with Attach and Retake. A take not yet in the draft (left mid-take, a reload, a failed upload) brings the bar back
// when the chat opens: "Unsent recording · 0:12"; the Plus menu waits for that look, so nothing new goes over it. One that
// lost its chip is offered once the PC's drafts are here (then the chat looks again); an open bar stays, and what was found
// behind it is offered when it closes. Two windows can show the same take: the bar goes when the other one attached, sent
// or discarded it, and a bar that came back by itself never opens the microphone – only a click does. A take
// the device could not store says so in a toast (24.12.2026). × discards – asking first while a take is at stake; Esc is ×.
// On a phone Record video and Take photo are the camera app's (<input capture>, PhoneChrome.java on Android): a video
// from it is a take like a recorded one (kept in IndexedDB until the draft holds it), a photo goes in like a picked one.
// F23: while it records, the status cell holds two lines in the bar's height – the time (and the words per minute) and
// under it the words heard so far on the same microphone (blocks/ui/live-words.ts), newest at the end.
// Owns: the bar and its slot (useRecordSlot: which bar is open, the camera app's capture, the Plus menu's three entries).
// Never: records (blocks/ui/recorder.ts) or uploads (record-take.ts) itself, or keeps the camera or microphone open
// once the bar closed.

import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { duration } from '../../blocks/ask.ts';
import { LIVE_TITLE, liveLine, useLiveWords } from '../../blocks/ui/live-words.ts';
import { canRecordLive, unsentTake, useRecorder } from '../../blocks/ui/recorder.ts';
import { CameraPicture } from '../../camera/CameraPicture.tsx';
import { mirroredForAll } from '../../camera/camera-picture.ts';
import { RecordDevice } from '../../blocks/ui/RecordDevice.tsx';
import { confirm } from '../../lib/dialog.tsx';
import { Button, Icon, IconButton } from '../../lib/ui.tsx';
import { negotiated } from '../../lib/session.ts';
import { dismissToastsWhere, pushToast, toastError } from '../../lib/toasts.ts';
import { pickFiles } from '../../lib/field/pick-files.ts';
import { pickedScope } from '../../lib/local-file-store.ts';
import { draftScope, draftsSeeded, draftTarget } from './draft.ts';
import { attachTake, attachingTake, holdsTake, phoneCamera, photoName, recordKey, recoverChips } from './record-take.ts';
import type { RecordKind } from './record-take.ts';
import { newTake, saveTake, takeGone, type TakeRef } from '../../pwa/takes.ts';

interface BarProps {
  ownerKey: string;
  conversationId: string;
  mode: RecordKind;
  /** A file of the phone's camera app: it is the take (attached at once). */
  file?: File;
  /** The take that `file` was retaken for: it goes only when the new one is stored. */
  replaces?: TakeRef;
  /** The chat brought it back for a take it found: nothing but a click opens the device. */
  recovered?: true;
  /** Counts the chat's later looks: another window may have gone on with this bar's take. */
  looked: number;
  /** Retake where the camera app records (a phone's video): `replaces` waits until a new file is there. */
  onCapture: (replaces?: TakeRef) => void;
  onPhoto: (file: File) => void;
  onClose: () => void;
}

/** A frame of the live preview as a JPEG (the true image, not the mirrored view). */
async function frameOf(video: HTMLVideoElement | null): Promise<Blob | null> {
  if (!video?.videoWidth) return null;
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext('2d')?.drawImage(video, 0, 0);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
}

function RecordBar(props: BarProps) {
  const { conversationId, mode, onClose } = props;
  const key = props.ownerKey;
  const rec = useRecorder(mode, { draftKey: key });
  const [progress, setProgress] = useState<number | null>(null); // attaching (0..1)
  const [failed, setFailed] = useState<string | null>(null);
  /** The take was just recorded or captured: it goes into the draft at once (a resumed one waits for Attach). */
  const fresh = useRef(false);
  const alive = useRef(true);
  const holding = useRef(rec.take);
  holding.current = rec.take;
  const preview = useRef<HTMLVideoElement>(null);
  const live = !props.file && canRecordLive(mode) && !(mode === 'video' && phoneCamera());
  const recording = rec.state === 'recording';
  const here = () => alive.current && !!key && recordKey(conversationId) === key;
  const chatRef = draftTarget(conversationId)?.chatRef;
  const words = useLiveWords(live && chatRef && here() ? rec.stream : null, recording && rec.started, { author: draftScope(), chatRef: chatRef ?? '' });

  useEffect(() => () => { alive.current = false; }, []);
  // Opened: a captured file is the take; else a take of this chat that waits comes back first, or the device opens.
  useEffect(() => {
    if (props.file) { fresh.current = true; void rec.takeFile(props.file, props.replaces); return; }
    void rec.waits().then((stored) => {
      if (!here() || stored) return; // the recorder offers it (rec.resumable): resumed below
      if (props.recovered) { onClose(); return; } // another window attached, sent or discarded it since the chat found it
      fresh.current = true;
      void rec.prepare();
    });
  }, []);
  useEffect(() => { if (rec.resumable && !fresh.current) rec.resume(); }, [rec.resumable]);
  useEffect(() => { if (here() && mode === 'audio' && rec.state === 'ready') rec.start(); }, [rec.state]);
  useEffect(() => {
    const el = preview.current;
    if (!el) return;
    el.srcObject = rec.stream;
    if (rec.stream) void el.play().catch(() => undefined);
  }, [rec.stream]);

  /** Another window attached, sent or discarded the take shown here: the bar goes. Its rows are that window's, so nothing is dropped. */
  const goneElsewhere = async (say = false): Promise<boolean> => {
    const take = rec.take;
    if (!take || !(await takeGone(key, take)) || holding.current !== take) return false;
    if (!here()) return true;
    if (say) pushToast({ title: 'This recording is no longer here', body: 'Another window attached, sent or discarded it.', tone: 'info' }, 4000);
    onClose();
    return true;
  };
  useEffect(() => {
    if (!rec.take || progress !== null) return undefined;
    void goneElsewhere();
    if (typeof window === 'undefined' || typeof document.addEventListener !== 'function') return undefined;
    const shown = () => { if (document.visibilityState !== 'hidden') void goneElsewhere(); };
    window.addEventListener('focus', shown);
    document.addEventListener('visibilitychange', shown);
    return () => {
      window.removeEventListener('focus', shown);
      document.removeEventListener('visibilitychange', shown);
    };
  }, [rec.take, progress === null, props.looked]);

  const attach = async () => {
    const take = rec.take;
    if (!take || progress !== null || !alive.current || recordKey(conversationId) !== key) return;
    setFailed(null);
    setProgress(0);
    try {
      await attachTake(conversationId, take, { onProgress: (ratio) => { if (here()) setProgress(ratio); } });
      if (!here()) return;
      rec.reset();
      onClose();
    } catch (error) {
      if (here() && await goneElsewhere(true)) return;
      if (recordKey(conversationId) !== key) return;
      if (!alive.current) { toastError(error, 'Recording not attached'); return; } // it waits for the chat's next visit
      setProgress(null);
      setFailed(error instanceof Error && error.message ? error.message : 'The upload failed.');
    }
  };
  useEffect(() => { if (rec.take && fresh.current) { fresh.current = false; void attach(); } }, [rec.take]);

  const retake = () => {
    if (!here()) return;
    if (!live) {
      const current = rec.take;
      if (current) props.onCapture({ id: current.id, at: current.at });
      return;
    }
    setFailed(null);
    fresh.current = true;
    void rec.retake();
  };
  const photo = async () => {
    const blob = await frameOf(preview.current);
    if (!blob || !alive.current || recordKey(conversationId) !== key) return;
    props.onPhoto(new File([blob], photoName(new Date()), { type: 'image/jpeg' }));
    rec.reset();
    onClose();
  };
  const close = async () => {
    if (progress !== null) return; // an attach ends by itself
    if ((recording || rec.take) && !(await confirm({ title: 'Discard recording?', body: 'It is not attached yet.', confirmLabel: 'Discard', danger: true }))) return;
    if (!alive.current || recordKey(conversationId) !== key) return;
    rec.discard();
    onClose();
  };

  const attaching = progress !== null || (rec.take !== null && fresh.current);
  // The device had no room for the take: it is in memory only, so the person hears it while it is not in the draft.
  useEffect(() => {
    const why = attaching ? null : rec.unkept;
    if (!why) return undefined;
    pushToast({ title: 'Recording not saved', body: why, tone: 'error' }, 0);
    return () => dismissToastsWhere((toast) => toast.body === why);
  }, [rec.unkept, attaching]);
  let status: ComponentChildren;
  let tone = '';
  if (attaching) status = `Attaching… ${Math.round((progress ?? 0) * 100)} %`;
  else if (failed) { status = `Not attached: ${failed}`; tone = ' error'; }
  else if (rec.take) status = `Unsent recording${rec.take.seconds > 0 ? ` · ${duration(rec.take.seconds)}` : ''}`;
  else if (recording) {
    status = (
      <span class="record-live">
        <span class="record-clock">
          <span class={`w-record-dot${rec.started ? '' : ' is-starting'}`} aria-hidden="true" />
          {rec.started ? duration(rec.elapsed) : 'Starting…'}
          {words.wpm && <span class="muted" title="Words per minute"> · {words.wpm} wpm</span>}
        </span>
        <span class="w-live-words" title={LIVE_TITLE}><span>{liveLine(words, rec.started)}</span></span>
      </span>
    );
  }
  else if (rec.state === 'error') { status = rec.error; tone = ' error'; }
  else if (rec.state === 'ready') status = <RecordDevice mode={mode} choice={rec.devices} onChoose={rec.chooseDevice} />;
  else status = props.file ? 'Attaching…' : mode === 'audio' ? 'Starting microphone…' : 'Starting camera…';

  let primary: { label: string; onClick?: () => void };
  if (attaching || rec.take) primary = { label: 'Attach', onClick: attaching ? undefined : () => void attach() };
  else if (recording) primary = { label: 'Stop', onClick: rec.stop };
  else if (rec.state === 'error') primary = { label: 'Try again', onClick: () => { fresh.current = true; void rec.prepare(); } };
  else if (rec.state === 'ready' && mode === 'video') primary = { label: 'Record', onClick: rec.start };
  else primary = { label: props.file ? 'Attach' : mode === 'audio' ? 'Stop' : 'Record' }; // the device is opening
  const secondary = rec.take && !attaching ? { label: 'Retake', onClick: retake }
    : rec.state === 'ready' && mode === 'video' ? { label: 'Photo', onClick: () => void photo() } : null;
  const mirrored = (rec.facing ? rec.facing === 'user' : true) && !(rec.stream && mirroredForAll(rec.stream)); // a selfie view; a camera facing away is not mirrored

  return (
    <div class={`record-bar mode-${mode}`} role="group" aria-label={mode === 'audio' ? 'Record audio' : 'Record video'}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); void close(); } }}>
      {mode === 'video' && (
        <div class="record-preview">
          <video ref={preview} class={mirrored ? 'is-mirrored' : undefined} muted playsInline autoplay hidden={!rec.stream} />
          {!rec.stream && <Icon name="camera" size={20} />}
        </div>
      )}
      <div class={`record-status tabular${tone}`} role="status">{typeof status === 'string' ? <span class="record-status-text" title={status}>{status}</span> : status}</div>
      {rec.state === 'ready' && mode === 'video' && !attaching && <CameraPicture stream={rec.stream} says="This is how it is recorded." />}
      {secondary && <Button variant="secondary" onClick={secondary.onClick}>{secondary.label}</Button>}
      <Button variant="primary" class="record-primary" icon={primary.label === 'Stop' && recording ? 'stop' : undefined}
        busy={!primary.onClick} onClick={primary.onClick}>{primary.label}</Button>
      <IconButton icon="x" label={recording || rec.take ? 'Discard recording' : 'Close'} size="small" iconSize={16} disabled={attaching} onClick={() => void close()} />
    </div>
  );
}

interface Open { key: string; mode: RecordKind; file?: File; replaces?: TakeRef; recovered?: true; slot: number }

/**
 * The composer's record slot for one chat: the bar (or null) and the Plus menu's entries (the camera app through lib/field/pick-files.ts).
 * `addPhotos`: a photo of the camera (app or preview) goes in like a picked picture.
 */
export function useRecordSlot(conversationId: string, addPhotos: (files: File[]) => void) {
  const key = recordKey(conversationId);
  const mounted = useRef(key);
  mounted.current = key;
  useEffect(() => () => { mounted.current = ''; }, []);
  const here = () => !!key && mounted.current === key && recordKey(conversationId) === key;
  const [open, setOpen] = useState<Open | null>(null);
  /** The bar that is up, also between a change and its render: a look answers at any time. */
  const up = useRef<Open | null>(null);
  const put = (next: Open | null) => { up.current = next; setOpen(next); };
  const sequence = useRef(0); // a new file always gets a new bar, even within the same clock tick
  const show = (mode: RecordKind, file?: File, replaces?: TakeRef) => put({ key, mode, file, replaces, slot: ++sequence.current });
  /** The look for this chat's unsent take, until it answered: whether there is one (then its bar is up). */
  const looking = useRef<Promise<boolean> | null>(null);
  /** Looks again in the open chat. */
  const look = useRef<() => void>(() => undefined);
  /** The connection whose drafts the last look knew (null: none yet). */
  const knew = useRef<unknown>(null);
  /** A look found a take while a bar was open: it is offered when that bar closes. */
  const behind = useRef(false);
  const [looked, setLooked] = useState(0);

  // The chat opens: its take that is not in the draft yet (left mid-take, a reload, a failed upload) brings the bar back.
  useEffect(() => {
    if (up.current?.key !== key) put(null);
    behind.current = false;
    if (!key) return;
    let current = true;
    const again = () => {
      if (!current || !here()) return;
      knew.current = draftsSeeded.peek() ? negotiated.peek() : null;
      const running = attachingTake(conversationId);
      if (running) { void running.then(again, again); return; }
      const asked = recoverChips(conversationId).then(() => unsentTake(key)).then((take) => {
        if (looking.current === asked) looking.current = null;
        if (!current || !here()) return true; // another chat is open meanwhile: nothing starts here
        if (up.current) setLooked((count) => count + 1);
        if (!take) return false;
        if (up.current) { behind.current = true; return false; } // the open bar stays; start() knows what it holds
        const mode: RecordKind = take.mime.startsWith('video/') ? 'video' : 'audio';
        put({ key, mode, recovered: true, slot: ++sequence.current });
        return true;
      });
      looking.current = asked;
    };
    look.current = again;
    again();
    return () => { current = false; looking.current = null; look.current = () => undefined; };
  }, [key, conversationId]);
  // On the owner's devices a chip can still come with the PC's drafts, so a take that seems to have lost its chip is offered
  // only once they are here. They came over this connection after the last look: look once more, in the open chat too.
  const drafts = draftsSeeded.value ? negotiated.value : null;
  useEffect(() => {
    if (!drafts) knew.current = null;
    else if (knew.current !== drafts) look.current();
  }, [drafts]);
  const closed = (slot: number) => {
    if (up.current?.slot !== slot) return;
    put(null);
    if (!behind.current) return;
    behind.current = false;
    look.current();
  };

  /** The camera app (photo, a phone's video) or, where nothing records live, the system's recorder or picker. */
  const capture = (what: 'image' | RecordKind, replaces?: TakeRef) => {
    if (!here()) return;
    const owner = pickedScope(); // the camera can stay open while this page changes to another chat, person or PC
    void pickFiles({ accept: `${what}/*`, ...(what === 'audio' ? {} : { capture: 'environment' as const }) }).then(([file]) => {
      if (!file) return;
      if (what === 'image') addPhotos([file]); // Composer's addFiles adds it to the draft of its chat, or says why not
      else if (here() && pickedScope() === owner) show(what, file, replaces);
      else void keep(file, replaces);
    });
  };
  /** A finished recording whose chat, person or PC is not the one on the page any more: it waits for its author. */
  const keep = async (file: File, replaces?: TakeRef) => {
    const why = await saveTake(key, newTake(file, file.type, 0), replaces);
    if (why) pushToast({ title: 'Recording not saved', body: why, tone: 'error' }, 0);
    look.current(); // the author still has this chat open, on another PC: offered here, attached only by a click
  };
  const start = (mode: RecordKind) => {
    if (!here()) return;
    if (looking.current) { void looking.current.then((found) => { if (!found) start(mode); }); return; } // a take that waits comes first
    if (holdsTake(conversationId)) {
      pushToast({ title: attachingTake(conversationId) ? 'The recording is still being attached' : 'Attach or discard the recording first', tone: 'info' }, 4000);
      return;
    }
    if ((mode === 'video' && phoneCamera()) || !canRecordLive(mode)) capture(mode);
    else show(mode);
  };

  const slot = open?.key === key ? open.slot : undefined;
  const bar = open && slot !== undefined
    ? <RecordBar key={slot} ownerKey={key} conversationId={conversationId} mode={open.mode} file={open.file} replaces={open.replaces}
        recovered={open.recovered} looked={looked} onCapture={(replaces) => capture(open.mode, replaces)}
        onPhoto={(file) => addPhotos([file])} onClose={() => closed(slot)} />
    : null;
  return {
    bar,
    /** Recording, attaching or holding a take of this chat: Send waits. */
    held: holdsTake(conversationId),
    actions: { recordAudio: () => start('audio'), recordVideo: () => start('video'), takePhoto: phoneCamera() ? () => capture('image') : undefined },
  };
}
