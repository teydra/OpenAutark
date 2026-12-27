// Attachment rendering: image thumbnails and file chips in messages, removable chips in the composer. On the desktop
// a file with its own view opens in the side pane, where Open still uses the system app. On the phone every message
// attachment opens in the chat's area. Outside a chat, a tap saves to Android Downloads (pwa/phone-download.ts) or
// starts a browser download (a first tap waits for the bytes, lib/files.ts fileUrlReady; one too big for that read goes the
// file's own way, media-save.ts). A file the Android app saved says "Open" on its chip, and the tap opens it. While it saves the chip spins; a picture that cannot load is a chip, not a spinner. B-080: openAttachment and showAttachment (the file in its folder)
// are also the message menu's "Open <name>" and "Show <name> in folder" (MessageActions.tsx) – one click opens once.
// B-082 (nothing is lost): a draft's audio chip plays inline (one recording at a time), offers "Transcribe again"
// (onRetry; the field keeps its focus, so the text goes to its caret) and deletes (x; a chip held in this page,
// lib/take-store.ts, leaves the page's store too). A sent message whose dictation was not heard
// (meta.dictation.failed) shows "Transcribe again" beside its player (voice.retranscribe).
// 17.11.2026 (the owner via Clara): a recording plays in the draft chip before it is sent and in the message after – also the app's own takes, which the runtime
// stores as `video/webm` (it names a file by its bytes): lib/media-kinds.ts isRecording decides by the media library's kind or the take's name, not by the type alone.
// 24.12.2026: in a phone app a message's pictures and recordings are drawn by PhoneFiles.tsx (from the phone first; a recording loads when it is played).
// Owns: attachment markup and these actions. Never: uploads (lib/files.ts), hearing (composer/voice.ts) or message state.

import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import type { Attachment, Message } from '../../shared/model/chat.ts';
import { Icon, IconButton, Spinner } from '../lib/ui.tsx';
import { isLocalFile } from '../lib/local-file-store.ts';
import { fileBlob, fileUrlReady, notShownWhy, PREVIEW_MAX } from '../lib/files.ts';
import { fileSize } from '../lib/format.ts';
import { playerGuard } from '../lib/media-stream.ts';
import { platform } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { isRecording, learnFiles, learnKinds, mediaKinds, videoFacts } from '../lib/media-kinds.ts';
import { chatTarget, resolveChat } from '../lib/chat-target.ts';
import { localAuthor } from '../lib/draft-author.ts';
import { heldKey, isHeldFor, takeStore } from '../lib/take-store.ts';
import { toastError } from '../lib/toasts.ts';
import { isAndroidApp } from '../pwa/native.ts';
import { openable, openSaved } from '../pwa/phone-download.ts';
import { onPhoneLink } from '../pwa/phone-link.ts';
import { prefersViewer } from '../workspace/file-view/view-file.ts';
import { durationLabel } from '../workspace/media-facts.ts';
import { saveFile } from '../workspace/media-save.ts';
import { PhonePicture, PhoneRecording } from './PhoneFiles.tsx';
import { usePlayed, useShown } from './shown-url.ts';
import { showMedia, showVideo } from './side-pane.ts';
import { VoicePlayer } from './VoicePlayer.tsx';

/** Files a tap is saving right now: their chips spin (a big one takes a while over the link). */
const saving = signal<ReadonlySet<string>>(new Set());
const setSaving = (fileId: string, on: boolean) => {
  const next = new Set(saving.peek());
  if (on) next.add(fileId); else next.delete(fileId);
  saving.value = next;
};

async function openFile(attachment: Attachment): Promise<void> {
  if (saving.peek().has(attachment.fileId)) return;
  setSaving(attachment.fileId, true);
  try {
    if (platform === 'desktop') { await rpc.call('files.open', { id: attachment.fileId }); return; }
    if (openable.peek().has(attachment.fileId)) { await openSaved(attachment.fileId); return; }
    // 17.11.2026 (the owner: "Could not open file · Failed to fetch" on an agent's .md): the Android app no longer
    // fetch()es the preview's blob: URL – the page's CSP allowed no connect to blob: – but saves as the Media tab's
    // "Save to phone" does (media-save.ts: to Downloads – identity-sync P8: over the link in a phone app).
    if (isAndroidApp() || onPhoneLink() || attachment.size > PREVIEW_MAX) { await saveFile({ id: attachment.fileId, name: attachment.name, mime: attachment.mime, size: attachment.size, createdAt: 0 }); return; }
    const url = await fileUrlReady(attachment.fileId); // a first tap waits for the bytes
    const link = document.createElement('a');
    link.href = url;
    link.download = attachment.name;
    link.click();
  } catch (error) { toastError(error, 'Could not open file'); } finally { setSaving(attachment.fileId, false); }
}

/** On a phone even a file of unknown type opens in the pane: the view can check its bytes and offers Save. */
export function opensInPane(attachment: Attachment, desktop = platform === 'desktop'): boolean {
  return !desktop || prefersViewer(attachment.mime, attachment.name);
}

/** A click: the side pane for what opensInPane names, else the file itself. */
export function openAttachment(attachment: Attachment, conversationId?: string): void {
  if (isLocalFile(attachment.fileId)) return; // still on this device; no PC file to open
  if (conversationId && opensInPane(attachment)) {
    if (attachment.mime.startsWith('video/') && !isRecording(attachment)) showVideo(conversationId, attachment); else showMedia(conversationId, attachment);
    return;
  }
  void openFile(attachment);
}

/** B-080: the file in its folder (desktop) – the message menu's "Show <name> in folder". */
export function showAttachment(attachment: Attachment): void {
  if (isLocalFile(attachment.fileId)) return;
  rpc.call('files.open', { id: attachment.fileId, reveal: true }).catch((error: unknown) => toastError(error, 'Could not show the file'));
}

/** A message's picture; `alone`: the only one of its message. */
function Picture(props: { attachment: Attachment; conversationId?: string; alone: boolean }) {
  const { attachment, conversationId } = props;
  if (!onPhoneLink()) return <ImageThumb attachment={attachment} conversationId={conversationId} />;
  return <PhonePicture attachment={attachment} alone={props.alone} onOpen={() => openAttachment(attachment, conversationId)} chip={(more) => <FileChip attachment={attachment} conversationId={conversationId} {...more} />} />;
}

/** A message's recording. */
function Recording(props: { attachment: Attachment; conversationId?: string; voice: boolean }) {
  const { attachment, conversationId, voice } = props;
  if (!onPhoneLink()) return <AudioPlayer {...props} />;
  return <PhoneRecording attachment={attachment} voice={voice} chip={(more) => <FileChip attachment={attachment} conversationId={conversationId} {...more} />} />;
}

function ImageThumb(props: { attachment: Attachment; conversationId?: string }) {
  const { fileId } = props.attachment;
  const { url, why } = useShown(props.attachment, 'picture');
  const [failed, setFailed] = useState<string | null>(null);
  const [undrawn, setUndrawn] = useState(false); // the page has no decoder for it (HEIC, TIFF): a tap still shows it
  useEffect(() => {
    if (props.attachment.size > PREVIEW_MAX) return undefined; // useShown says why it does not show
    let alive = true;
    fileUrlReady(fileId).catch((error: unknown) => { if (alive) setFailed(notShownWhy(props.attachment.size, error)); });
    return () => { alive = false; };
  }, [fileId]);
  if (undrawn) return <FileChip attachment={props.attachment} conversationId={props.conversationId} />;
  if ((failed || why) && !url) return <FileChip attachment={props.attachment} conversationId={props.conversationId} why={failed ?? why} />; // too large or not here: it says which, and a tap opens it
  return (
    <button type="button" class="attachment-image" title={props.attachment.name} onClick={() => openAttachment(props.attachment, props.conversationId)}>
      {url ? <img src={url} alt={props.attachment.name} loading="lazy" onError={() => setUndrawn(true)} /> : <Spinner size={14} />}
    </button>
  );
}

/** `voice`: the recording of a voice message – its own player with bars and seeking (VoicePlayer.tsx, wish 20.12.2026). */
function AudioPlayer(props: { attachment: Attachment; conversationId?: string; voice?: boolean }) {
  const { url, start, why, failed } = usePlayed(props.attachment, props.voice === true);
  if (!url) return <FileChip attachment={props.attachment} conversationId={props.conversationId} why={why} />;
  if (props.voice) return <VoicePlayer attachment={props.attachment} url={url} bytes={start ?? fileBlob(props.attachment.fileId)} onError={failed} />;
  return <audio class="attachment-audio" controls src={url} preload="metadata" onError={failed} {...playerGuard(url)} />;
}

/** A file's chip; `why`: the picture or recording it stands for could not show itself (7-8.1). `onOpen` and `length`: a recording that a tap plays. `onStop`: ends its load. */
function FileChip(props: { attachment: Attachment; conversationId?: string; onRemove?: () => void; onOpen?: () => void; onStop?: () => void; busy?: boolean; why?: string; length?: number }) {
  const { attachment } = props;
  const video = attachment.mime.startsWith('video/');
  const length = video ? videoFacts.value.get(attachment.fileId)?.durationMs : props.length; // 17.11.2026 (Mika): a video says it plays, and for how long
  return (
    <span class="file-chip">
      <button type="button" class="file-chip-open" title={props.why ? `${attachment.name} – ${props.why}` : attachment.name} onClick={props.onOpen ?? (() => openAttachment(attachment, props.conversationId))}>
        {props.busy || saving.value.has(attachment.fileId) ? <Spinner size={14} /> : <Icon name={attachment.mime.startsWith('image/') ? 'image' : video || props.onOpen ? 'play' : 'paperclip'} size={16} />}
        <span class="file-chip-name">{attachment.name}</span>
        {length ? <span class="file-chip-size tabular">{durationLabel(length)}</span> : null}
        {attachment.size > 0 && <span class="file-chip-size tabular">{fileSize(attachment.size)}</span>}
        {props.why && <span class="file-chip-why">{props.why}</span>}
        {openable.value.has(attachment.fileId) && <span class="file-chip-do">Open</span>}
      </button>
      {props.onStop && <IconButton icon="x" label={`Stop loading ${attachment.name}`} size="small" iconSize={14} onClick={props.onStop} />}
      {props.onRemove && <IconButton icon="x" label={`Remove ${attachment.name}`} size="small" iconSize={14} onClick={props.onRemove} />}
    </span>
  );
}

/** The recording of a message whose dictation was not heard (meta.dictation.failed), when it may be heard again. */
function unheardRecording(message: Message | undefined): string | undefined {
  const dictation = message?.meta.dictation as { fileId?: unknown; failed?: unknown } | undefined;
  return dictation?.failed === true && typeof dictation.fileId === 'string' && can('voice.retranscribe') ? dictation.fileId : undefined;
}

/** "Transcribe again" beside a recording; spins while `hear` runs. A click leaves the focus in the field: a draft's text goes to its caret. */
function HearAgain(props: { hear: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  if (busy) return <span class="icon-button small"><Spinner size={14} label="Transcribing" /></span>; // the button's own size: nothing moves
  return (
    <IconButton icon="arrow-clockwise" label="Transcribe again" size="small" iconSize={14} onMouseDown={(event) => event.preventDefault()}
      onClick={() => { setBusy(true); void props.hear().finally(() => setBusy(false)); }} />
  );
}

/** The runtime hears a sent recording again and writes the message's text. */
const retranscribe = (messageId: string): Promise<unknown> => rpc.call('voice.retranscribe', { messageId })
  .catch((error: unknown) => toastError(error, 'Dictation not transcribed'));

/**
 * A message's attachments; with its chat a supported file opens in the side pane. `message`: the caller's own message
 * (MessageItem) – its recording that was not heard gets "Transcribe again". `spoken`: a voice message's recording (message-rows.ts spokenFile).
 */
export function AttachmentList(props: { attachments: Attachment[]; conversationId?: string; message?: Message; spoken?: string | undefined }) {
  useEffect(() => { learnKinds(props.conversationId); }, [props.conversationId]);
  // the same bytes sent in another chat belong to that chat's library row: ask for this message's own files by id
  useEffect(() => { learnFiles(props.attachments.filter((attachment) => !isLocalFile(attachment.fileId) && /^(video|audio)\//i.test(attachment.mime)).map((attachment) => attachment.fileId)); }, [props.attachments]);
  const kinds = mediaKinds.value; // a probe that finishes later turns a file chip into a player
  const images = props.attachments.filter((attachment) => attachment.mime.startsWith('image/'));
  const audio = props.attachments.filter((attachment) => isRecording(attachment, kinds));
  const files = props.attachments.filter((attachment) => !attachment.mime.startsWith('image/') && !isRecording(attachment, kinds));
  const { message } = props;
  const unheard = unheardRecording(message);
  return (
    <div class="attachments">
      {images.length > 0 && <div class="attachment-images">{images.map((attachment) => <Picture key={attachment.fileId} attachment={attachment} conversationId={props.conversationId} alone={images.length === 1} />)}</div>}
      {audio.map((attachment) => (attachment.fileId === unheard && message
        ? <div key={attachment.fileId} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><Recording attachment={attachment} conversationId={props.conversationId} voice={attachment.fileId === props.spoken} /><HearAgain hear={() => retranscribe(message.id)} /></div>
        : <Recording key={attachment.fileId} attachment={attachment} conversationId={props.conversationId} voice={attachment.fileId === props.spoken} />))}
      {files.length > 0 && <div class="attachment-files">{files.map((attachment) => <FileChip key={attachment.fileId} attachment={attachment} conversationId={props.conversationId} />)}</div>}
    </div>
  );
}

// One recording plays at a time (a chip's play button).
const playing = signal<string | null>(null);
let player: HTMLAudioElement | null = null;

function togglePlay(fileId: string, url: string): void {
  const same = playing.peek() === fileId;
  player?.pause();
  player = null;
  playing.value = null;
  if (same) return;
  const audio = new Audio(url);
  const done = () => { if (player === audio) { player = null; playing.value = null; } };
  audio.onended = done;
  audio.onerror = done;
  player = audio;
  playing.value = fileId;
  void audio.play().catch(done);
}

/** A draft's recording: play/stop, name and size, "Transcribe again" (a dictation take: lib/take-name.ts), remove. */
function AudioChip(props: { attachment: Attachment; conversationId?: string; onRemove: () => void; onRetry?: (attachment: Attachment) => void | Promise<void> }) {
  const { attachment } = props;
  const held = heldKey(attachment.fileId);
  const stored = useShown(held ? null : attachment, 'voice').url;
  const [local, setLocal] = useState<string | null>(null);
  const author = localAuthor(), id = props.conversationId;
  const chatRef = id && chatTarget(id)?.chatRef;
  const here = () => author === localAuthor() && (!id || id.startsWith('local:') ||
    (!!chatRef && resolveChat(chatRef)?.conversationId === id && (!held || isHeldFor(held, author, chatRef))));
  useEffect(() => {
    let alive = true;
    setLocal(null);
    if (held && here()) void takeStore.url(held, chatRef).then((url) => { if (alive && here()) setLocal(url ?? null); });
    return () => { alive = false; };
  }, [held, author, chatRef, id]);
  // A chip that goes (heard again, sent, swapped for its upload) stops its recording.
  useEffect(() => () => { if (playing.peek() === attachment.fileId) togglePlay(attachment.fileId, ''); }, [attachment.fileId]);
  const url = held ? here() && local : stored;
  const on = playing.value === attachment.fileId;
  const remove = () => {
    if (on) togglePlay(attachment.fileId, '');
    if (!here()) return;
    if (held) void takeStore.drop(held, author, chatRef);
    props.onRemove();
  };
  return (
    <span class="file-chip">
      <IconButton icon={on ? 'stop' : 'play'} label={on ? 'Stop playing' : `Play ${attachment.name}`} size="small" iconSize={14} disabled={!url}
        onClick={() => { if (url && here()) togglePlay(attachment.fileId, url); }} />
      <span class="file-chip-open" title={attachment.name}>
        <span class="file-chip-name">{attachment.name}</span>
        {attachment.size > 0 && <span class="file-chip-size tabular">{fileSize(attachment.size)}</span>}
      </span>
      {props.onRetry && (held || attachment.name.startsWith('Dictation ')) && <HearAgain hear={async () => props.onRetry?.(attachment)} />}
      <IconButton icon="x" label={`Remove ${attachment.name}`} size="small" iconSize={14} onClick={remove} />
    </span>
  );
}

/** 17.12.2026 (the CEO): a draft's picture is a tiny thumbnail in the field, with an x to remove it. */
function ComposerThumb(props: { attachment: Attachment; conversationId?: string; onRemove: () => void }) {
  const { url, why } = useShown(props.attachment, 'picture');
  const [undrawn, setUndrawn] = useState(false);
  if (undrawn || why) return <FileChip {...props} />;
  return (
    <span class="composer-thumb" title={props.attachment.name}>
      {url ? <img src={url} alt={props.attachment.name} onError={() => setUndrawn(true)} /> : <Spinner size={14} />}
      <IconButton icon="x" label={`Remove ${props.attachment.name}`} size="small" iconSize={12} onClick={props.onRemove} />
    </span>
  );
}

/** Composer chips: picture thumbnails, uploaded files (a recording plays inline and can be heard again). */
export function ComposerAttachments(props: { attachments: Attachment[]; conversationId?: string; onRemove: (fileId: string) => void; onRetry?: (attachment: Attachment) => void | Promise<void> }) {
  useEffect(() => { learnKinds(props.conversationId); }, [props.conversationId]);
  const kinds = mediaKinds.value;
  if (!props.attachments.length) return null;
  return (
    <div class="composer-attachments">
      {props.attachments.map((attachment) => (isRecording(attachment, kinds)
        ? <AudioChip key={attachment.fileId} attachment={attachment} conversationId={props.conversationId} onRemove={() => props.onRemove(attachment.fileId)} onRetry={props.onRetry} />
        : attachment.mime.startsWith('image/') ? <ComposerThumb key={attachment.fileId} attachment={attachment} conversationId={props.conversationId} onRemove={() => props.onRemove(attachment.fileId)} />
        : <FileChip key={attachment.fileId} attachment={attachment} conversationId={props.conversationId} onRemove={() => props.onRemove(attachment.fileId)} />))}
    </div>
  );
}
