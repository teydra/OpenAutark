// Pane tab › Video: a chat's video work – the current render playing (streamed, never autoplayed)
// and its versions v1…vN as chips in the line under it (switching keeps the playhead). The chat's
// videos come from the media library (media.list) and stay fresh through media.upserted, so a new
// render shows at once unless the person picked a version. "Comment at 0:12.4" puts a pointer to that
// moment into the chat's message field and the person sends it (video-pointer.ts). A right click offers
// Open, Show in folder and the chat's other renders. Off the desktop the line has "Save to phone" / "Download" of the
// shown version itself (SaveButton.tsx); a phone app loads the light copy over its link (blocks/ui/media-link.tsx), and a line
// under the player says why and how to get the full file (video-versions.ts lightCopyLine).
// Owns: that view and the picked version. Never: timelines, keyframes, plans or segment marks, or sends a message.

import { signal, type Signal } from '@preact/signals';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { MediaInfo } from '../../shared/model/media.ts';
import { MediaPlayer } from '../blocks/ui/Media.tsx';
import { CantShow } from '../blocks/ui/media-link.tsx';
import { draftFor, updateDraft } from '../chat/composer/draft.ts';
import { recordKey } from '../chat/composer/record-take.ts';
import { pickedScope } from '../lib/local-file-store.ts';
import { useContextMenu } from '../lib/context-menu.tsx';
import { fullDate } from '../lib/format.ts';
import { playerGuard, streamUrl } from '../lib/media-stream.ts';
import { platform } from '../lib/platform.ts';
import { go } from '../lib/router.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { can, session } from '../lib/session.ts';
import { shownConversationId } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { Button, Spinner, type MenuSection } from '../lib/ui.tsx';
import { ON_PC, useAway } from '../pwa/away.ts';
import { rememberCopy } from '../pwa/kept-files.ts';
import { onPhoneLink } from '../pwa/phone-link.ts';
import { mediaFacts } from './media-facts.ts';
import { saveLimit } from './media-save.ts';
import { SaveButton, saveLabel } from './SaveButton.tsx';
import { focusComposer, messageField } from './send-page.ts';
import { joinPointer, pointerText, type PointerClip } from './video-pointer.ts';
import { timecode } from '../../shared/text/media-ref.ts';
import { lightCopyLine, pickAfter, playbackId, shownVideo, videoRenders } from './video-versions.ts';

/** Adds "[name @ 0:12.4] " to the chat's draft and brings the keyboard there. Never sends. */
function commentAt(field: ReturnType<typeof messageField>, clip: PointerClip, ms: number, all: readonly PointerClip[]): void {
  try {
    const { conversationId: id } = field();
    updateDraft(id, { text: joinPointer(draftFor(id).peek().text, pointerText(clip, ms, all)) });
    if (shownConversationId.peek() !== id) go.chat(id);
    focusComposer(field);
  } catch (error) { toastError(error, 'Could not add the comment'); }
}

function CommentButton(props: { field: ReturnType<typeof messageField>; clip: PointerClip; all: readonly PointerClip[]; playhead: Signal<number> }) {
  return (
    <span class="pane-comment-cell">
      <Button icon="chat-text" class="tabular" aria-label={`Comment at ${timecode(props.playhead.value)}`} onClick={() => commentAt(props.field, props.clip, props.playhead.peek(), props.all)}><span class="pane-comment-word">Comment at </span>{timecode(props.playhead.value)}</Button>
    </span>
  );
}

interface VideoProps { conversationId: string; fileId?: string }

export function VideoView(props: VideoProps) {
  void session.value;
  const key = recordKey(props.conversationId);
  // A reused number must not keep the previous chat’s clips or comment button.
  return <ChatVideo key={JSON.stringify([props.conversationId, pickedScope(), key])} {...props} field={key ? messageField(props.conversationId) : undefined} />;
}

function ChatVideo(props: VideoProps & { field?: ReturnType<typeof messageField> }) {
  const { conversationId } = props;
  const [rows, setRows] = useState<MediaInfo[] | null>(null);
  const [failed, setFailed] = useState('');
  const [picked, setPicked] = useState<string | null>(props.fileId ?? null);
  const player = useRef<HTMLVideoElement>(null);
  const resumeAt = useRef<number | null>(null);
  const playhead = useMemo(() => signal(0), []);
  const [broken, setBroken] = useState<string | null>(null); // the stream the player could not play
  const away = useAway();
  const solo = useRef(false);
  useEffect(() => { setPicked(props.fileId ?? null); }, [props.fileId]);
  useEffect(() => {
    let alive = true;
    let extra: MediaInfo | undefined; // the opened file when it belongs to another chat's library row (same bytes sent twice)
    const withExtra = (list: MediaInfo[]) => (extra && !list.some((row) => row.fileId === extra!.fileId) ? [...list, extra] : list);
    const load = () => rpc.call('media.list', { conversationId, kind: 'video', limit: 200 })
      .then((list) => { if (alive) { setRows(withExtra(list)); setFailed(''); } }, (error: unknown) => { if (alive) setFailed(errorText(error)); });
    void load();
    if (props.fileId) {
      rpc.call('media.list', { fileIds: [props.fileId], limit: 1 }).then((found) => {
        if (!alive || !found[0]) return;
        extra = found[0];
        setRows((list) => withExtra(list ?? []));
      }, () => undefined);
    }
    const offRow = rpc.on('media.upserted', (info) => {
      if ((info.conversationId === conversationId || info.fileId === props.fileId) && info.kind === 'video') setRows((list) => [...(list ?? []).filter((row) => row.fileId !== info.fileId), info]);
    });
    const offOpen = rpc.onOpen(() => void load());
    return () => { alive = false; offRow(); offOpen(); };
  }, [conversationId, props.fileId]);

  const renders = videoRenders(rows ?? []);
  const shown = shownVideo(renders, picked);
  const clip = shown?.render.versions[shown.index];
  const pick = (fileId: string) => {
    if (fileId === clip?.fileId) return;
    resumeAt.current = player.current?.currentTime ?? null; // a version switch keeps the playhead
    setPicked(pickAfter(renders, fileId));
  };
  const open = (reveal: boolean) => {
    if (clip) rpc.call('files.open', { id: clip.fileId, reveal }).catch((error: unknown) => toastError(error, "Couldn't open the file"));
  };
  const canOpen = platform === 'desktop' && can('files.open');
  const menu = useContextMenu((): MenuSection[] => [
    { items: canOpen && clip ? [{ label: 'Open', onSelect: () => open(false) }, { label: 'Show in folder', onSelect: () => open(true) }] : [] },
    { title: 'Videos', items: renders.filter((render) => render !== shown?.render).slice(0, 12).map((render) => ({ label: render.title, onSelect: () => pick(render.versions.at(-1)!.fileId) })) },
  ]);

  const playId = clip ? playbackId(clip) : undefined; // 17.11.2026: the light preview copy when there is one
  const url = playId ? streamUrl(playId) : null;
  useEffect(() => { if (clip && playId) rememberCopy(playId, clip.fileId); }, [clip?.fileId, playId]);
  // 24.12.2026: a phone without its connection cannot ask for the chat's videos. The one that was tapped plays from the phone,
  // or its line says where it is; it stays the same player when the connection is back.
  if (!clip && onPhoneLink() && (away || failed)) solo.current = true;
  const alone = solo.current && (!clip || clip.fileId === props.fileId) ? props.fileId : undefined;
  let stage;
  if (alone) stage = <MediaPlayer key={alone} src={alone} fileId={alone} originalSize={clip?.size} kind="video" />;
  else if (!clip && away && onPhoneLink()) stage = <p class="pane-note">{ON_PC}</p>;
  else if (!clip) stage = rows === null && !failed ? <Spinner label="Loading videos" /> : <p class="pane-note">{failed || 'The videos agents make in this chat show up here.'}</p>;
  else if (url && url === broken) stage = <CantShow kind="video" originalSize={clip.size} save={false} />;
  else if (url) {
    const track = (event: Event) => { playhead.value = (event.currentTarget as HTMLVideoElement).currentTime * 1000; };
    stage = <video ref={player} key={clip.fileId} class="pane-video-player" src={url} controls preload="metadata" playsInline {...playerGuard(url)}
      onTimeUpdate={track} onSeeked={track} onError={() => setBroken(url)}
      onLoadedMetadata={(event) => { const at = resumeAt.current; resumeAt.current = null; if (at !== null) event.currentTarget.currentTime = Math.min(at, event.currentTarget.duration || at); track(event); }} />;
  } else stage = <MediaPlayer key={clip.fileId} src={playId ?? clip.fileId} fileId={playId ?? clip.fileId} originalSize={clip.size} kind="video" />; // no stream route here (the relay's phone app): the light copy is the smaller load

  const versions = shown?.render.versions ?? [];
  return (
    <div class="pane-view pane-video" {...menu}>
      <div class="pane-stage">{stage}</div>
      {clip?.size !== undefined && playId !== clip.fileId && platform !== 'desktop' && <p class="pane-light-note">{lightCopyLine(clip.size, saveLimit(clip.size), saveLabel())}</p>}
      <div class="pane-foot">
        {versions.length > 1 && (
          <div class="pane-video-versions" role="group" aria-label="Versions">
            {versions.map((version, index) => (
              <button key={version.fileId} type="button" class="pane-video-version tabular" aria-pressed={version.fileId === clip?.fileId} title={fullDate(version.createdAt)} onClick={() => pick(version.fileId)}>
                v{index + 1}
              </button>
            ))}
          </div>
        )}
        <span class="pane-foot-text" title={clip?.name}>{clip ? [clip.name, mediaFacts(clip)].filter(Boolean).join(' · ') : ''}</span>
        {clip && url && props.field && <CommentButton field={props.field} clip={{ fileId: clip.fileId, name: clip.name }} all={renders.flatMap((render) => render.versions)} playhead={playhead} />}
        {clip && platform !== 'desktop' && <SaveButton key={clip.fileId} fileId={clip.fileId} name={clip.name} size={clip.size} class="pane-foot-button" />}
      </div>
    </div>
  );
}
