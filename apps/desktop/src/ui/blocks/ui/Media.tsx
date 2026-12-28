// `media` block and the shared media source resolver. Sources: the block's fileId (stored by the
// runtime for agent outputs – works on every device), blob-store file ids, workspace paths
// (desktop: imported into the blob store, then shown) and remote URLs (click-to-load).
// X09: players stream a stored file (lib/media-stream.ts: wf-file:// on the desktop, /files on the
// PWA, with Range requests) instead of reading it through files.read, so renders over 8 MB play
// and seek; images keep the files.read object URL (a too large one: wf-file:// on the desktop). A phone app has no
// streaming route: its bytes come over the link (media-link.tsx: loads, the Load button, or the line saying why not).
// A file that cannot be shown or played says so, never a bare icon. A PWA player's URL carries the
// device token, so it gets playerGuard() (no download, casting or context menu).
// A stored image opens as a tab on a click (desktop): inside a tab area in that area, in a message in its chat's area
// (chat/side-pane.ts), else where the frame says (workspace/pages.ts openMedia); players keep their own
// controls. Owns: useMediaUrl, MediaImage, MediaPlayer, the media block. Never: auto-loads remote media
// or shows a local path on a device that cannot open it.

import { useContext, useEffect, useState } from 'preact/hooks';
import type { UiBlock } from '../../../shared/blocks/catalog.ts';
import { showMedia } from '../../chat/side-pane.ts';
import { fileUrlReady, useFileUrl } from '../../lib/files.ts';
import { playerGuard, streamUrl } from '../../lib/media-stream.ts';
import { platform } from '../../lib/platform.ts';
import { errorText, rpc } from '../../lib/rpc.ts';
import { learnKinds, videoFacts } from '../../lib/media-kinds.ts';
import { shownConversationId } from '../../lib/store.ts';
import { Icon } from '../../lib/ui.tsx';
import { filesReady, keptFor, rememberCopy } from '../../pwa/kept-files.ts';
import { onPhoneLink } from '../../pwa/phone-link.ts';
import { viewKind } from '../../workspace/media-facts.ts';
import { openMedia } from '../../workspace/pages.ts';
import { SpaceContext } from '../../workspace/space.ts';
import { isFileId, isRemoteUrl } from '../host.ts';
import { CantShow, useLinkFile, type LinkKind } from './media-link.tsx';
import { items, s } from './util.ts';

const pathIds = new Map<string, Promise<string>>();

/** The stored file a source names: a valid `preferred` id wins over `src`. */
function storedId(src: string, preferred?: string): string | null {
  return preferred && isFileId(preferred) ? preferred : isFileId(src) ? src : null;
}

/**
 * Resolves a media source to a displayable URL; a valid `preferred` file id wins over `src`.
 * Remote URLs wait for `load()`. `stream`: a stored file plays from its streaming URL where this
 * platform has one (then files.read is never called for it). While there is no URL, `note` is what
 * to show in its place (a phone app's Load button and progress, or the line saying why not).
 */
export function useMediaUrl(src: string, preferred?: string, options: { stream?: boolean; kind?: LinkKind } = {}) {
  const kind = options.kind ?? 'image';
  const stored = storedId(src, preferred);
  const remote = !stored && isRemoteUrl(src);
  const [clicked, setClicked] = useState(false);
  const [imported, setImported] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [problem, setProblem] = useState<{ id: string; why: string } | null>(null);
  useEffect(() => {
    if (stored || remote || !src || src.startsWith('data:')) return;
    // A workspace path without a stored file: import once (content-addressed, deduplicated) and show by id.
    let promise = pathIds.get(src);
    if (!promise) {
      promise = rpc.call('files.uploadPath', { path: src }).then(ref => ref.id);
      pathIds.set(src, promise);
      promise.catch(() => pathIds.delete(src));
    }
    let alive = true;
    promise.then(id => { if (alive) setImported(id); }, () => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [src, stored]);
  const id = stored ?? imported;
  const streamed = options.stream && id ? streamUrl(id) : null;
  const link = onPhoneLink();
  const linked = useLinkFile(link && !streamed ? id : null, kind);
  const preview = !link && !streamed ? id : null;
  const blobUrl = useFileUrl(preview);
  useEffect(() => {
    if (!preview) return undefined;
    let alive = true;
    fileUrlReady(preview).catch((error: unknown) => { if (alive) setProblem({ id: preview, why: errorText(error) }); });
    return () => { alive = false; };
  }, [preview]);
  const why = preview && problem?.id === preview && !blobUrl ? problem.why : '';
  // the desktop streams a stored picture the preview reads refused (its size)
  const whole = why && platform === 'desktop' ? streamUrl(preview!) : null;
  const url = remote ? (clicked ? src : null) : !stored && src.startsWith('data:image/') ? src : streamed ?? (link ? linked.url : blobUrl ?? whole);
  const note = url || remote ? null : linked.note ?? (why ? <CantShow kind={kind} fileId={preview} why={why} /> : null);
  return { url, remote, load: () => setClicked(true), failed, note, id };
}

function fileName(src: string): string {
  return src.split(/[\\/]/).pop()?.split('?')[0] || src;
}

/** In place of media without a URL: the Load button of a remote one, the note, or the line saying what is missing. */
function NotShown(props: { media: ReturnType<typeof useMediaUrl>; src: string; kind: 'image' | 'audio' | 'video' }) {
  const { media, src, kind } = props;
  if (media.remote) {
    return (
      <button type="button" class="b-media-load" onClick={media.load} title={src}>
        <Icon name={kind === 'image' ? 'image' : kind === 'audio' ? 'speaker-high' : 'monitor'} size={18} /><span>Load {kind}</span>
      </button>
    );
  }
  if (media.note) return media.note;
  return <div class="b-media-missing"><Icon name={kind === 'image' ? 'image' : 'file'} size={18} /><span>{media.failed ? `${fileName(src)} could not be opened.` : `Loading ${kind === 'image' ? 'picture' : kind}…`}</span></div>;
}

export function MediaImage(props: { src: string; fileId?: string; alt?: string }) {
  const media = useMediaUrl(props.src, props.fileId);
  const area = useContext(SpaceContext); // drawn in a tab area: that area's space
  const stored = storedId(props.src, props.fileId);
  if (media.url && stored && platform === 'desktop') {
    const open = () => {
      const file = { fileId: stored, ...(props.alt ? { name: props.alt } : {}) };
      const chat = shownConversationId.peek();
      if (!area && chat) showMedia(chat, file); else openMedia(file, area);
    };
    return <img class="b-media-img openable" src={media.url} alt={props.alt ?? ''} loading="lazy" onClick={open} />;
  }
  if (media.url) return <img class="b-media-img" src={media.url} alt={props.alt ?? ''} loading="lazy" />;
  return <NotShown media={media} src={props.src} kind="image" />;
}

export function MediaPlayer(props: { src: string; fileId?: string; originalSize?: number; kind: 'audio' | 'video' }) {
  // 17.11.2026: a stored heavy video plays its light copy (the library's previewFileId); the file itself stays what "Open" and downloads give
  const stored = storedId(props.src, props.fileId);
  const conversationId = shownConversationId.value;
  useEffect(() => { if (props.kind === 'video' && stored) learnKinds(conversationId ?? undefined); }, [props.kind, stored, conversationId]);
  const named = props.kind === 'video' && stored ? videoFacts.value.get(stored)?.previewFileId : undefined;
  const [held, setHeld] = useState<{ of: string; copy?: string } | null>(null); // 24.12.2026: the copy a phone keeps, known without the library
  useEffect(() => {
    if (props.kind !== 'video' || !stored || !onPhoneLink()) return undefined;
    if (named) { rememberCopy(named, stored); return undefined; }
    let alive = true;
    void filesReady().then(() => { if (alive) setHeld({ of: stored, copy: keptFor(stored).find((id) => id !== stored) }); });
    return () => { alive = false; };
  }, [props.kind, stored, named]);
  const copy = named ?? (held && held.of === stored ? held.copy : undefined);
  const media = useMediaUrl(props.src, copy ?? props.fileId, { stream: true, kind: props.kind });
  const [broken, setBroken] = useState<string | null>(null); // the URL the player could not play
  if (media.url && media.url === broken) return <CantShow kind={props.kind} fileId={stored ?? media.id} originalSize={props.originalSize} />;
  if (media.url) {
    const guard = playerGuard(media.url);
    const failed = () => setBroken(media.url);
    return props.kind === 'audio'
      ? <audio class="b-media-audio" src={media.url} controls preload="metadata" onError={failed} {...guard} />
      : <video class="b-media-video" src={media.url} controls preload="metadata" playsInline onError={failed} {...guard} />;
  }
  return <NotShown media={media} src={props.src} kind={props.kind} />;
}

/** image | audio | video from the declared kind or the file extension. */
export function mediaKind(src: string, declared?: string): 'image' | 'audio' | 'video' {
  if (declared === 'image' || declared === 'audio' || declared === 'video') return declared;
  const kind = viewKind('', /\.[a-z0-9]{2,5}(?=\?|#|$)/i.exec(src)?.[0] ?? ''); // the extension alone: an address may go on after it
  return kind === 'audio' || kind === 'video' ? kind : 'image';
}

function One(props: { src: string; fileId?: string; kind?: string; caption?: string }) {
  const kind = mediaKind(props.src, props.kind);
  return (
    <figure class="b-media">
      {kind === 'image'
        ? <MediaImage src={props.src} fileId={props.fileId} alt={props.caption} />
        : <MediaPlayer src={props.src} fileId={props.fileId} kind={kind} />}
      {props.caption && <figcaption>{props.caption}</figcaption>}
    </figure>
  );
}

export function Media(props: { block: UiBlock }) {
  const list = items(props.block.items);
  return (
    <div class="b-media-block">
      {props.block.title && <div class="b-title">{props.block.title}</div>}
      {props.block.src !== undefined && (
        <One src={s(props.block.src)} fileId={s(props.block.fileId) || undefined} kind={s(props.block.kind)} caption={s(props.block.caption) || undefined} />
      )}
      {list.length > 0 && (
        <div class="b-media-grid">
          {list.map((item, i) => (
            <One key={i} src={s(item.src ?? item.url)} fileId={s(item.fileId) || undefined} kind={s(item.kind) || undefined} caption={s(item.caption) || undefined} />
          ))}
        </div>
      )}
    </div>
  );
}
