// Where a message's picture or recording shows from (the owner, 25.12.2026: no more "too large to show here"). Up to
// PREVIEW_MAX the page loads the file (lib/files.ts). A larger one shows from its own address (lib/media-stream.ts), so
// a recording of any length is read only where it is heard. A page inside a phone app has no such address, only its link:
// its messages show through PhoneFiles.tsx, and a draft's larger file stays a chip.
// Owns: that choice, the first bytes of a large voice message, and the words where a recording gives no sound. Never: draws,
// plays, or loads a large recording whole.

import { useEffect, useState } from 'preact/hooks';
import type { Attachment } from '../../shared/model/chat.ts';
import { pieceAt } from '../lib/file-piece.ts';
import { notShownWhy, PREVIEW_MAX, useFileUrl } from '../lib/files.ts';
import { streamUrl } from '../lib/media-stream.ts';
import { LEVELS_WITHIN } from '../lib/ogg-opus.ts';
import { platform } from '../lib/platform.ts';

/** A larger picture waits for a click: the page holds all of a picture's bytes while it shows. */
export const PICTURE_MAX = 64 * 1024 * 1024;

/** `voice`: a voice message or a draft's recording; `sound`: any other recording, which may be hours long. */
export type ShownKind = 'picture' | 'voice' | 'sound';
type Sized = Pick<Attachment, 'fileId' | 'size'>;

/**
 * The address a file over PREVIEW_MAX shows from; null for a smaller one and where there is none. A picture has one on the
 * desktop only: in a browser the address carries the device token, and a picture's own menu would hand it out.
 */
export function ownAddress({ fileId, size }: Sized, kind: ShownKind, desktop = platform === 'desktop', address: (fileId: string) => string | null = streamUrl): string | null {
  if (size <= PREVIEW_MAX || (kind === 'picture' && (!desktop || size > PICTURE_MAX))) return null;
  return address(fileId);
}

/** Why a file without a URL stands there as a chip; undefined while it only loads. `away`: its bytes did not come. */
export function chipWhy({ size }: Sized, kind: ShownKind, own: boolean, away: boolean, desktop = platform === 'desktop'): string | undefined {
  if (away) return notShownWhy(0);
  if (own || size <= PREVIEW_MAX) return undefined;
  return desktop && kind === 'picture' ? 'Large picture – click to open' : notShownWhy(size);
}

const starts = new Map<string, Blob>();

/**
 * A stored file's first bytes, where a voice message of ours keeps its bars (lib/ogg-opus.ts). Asking for them also brings
 * a file that still lies on another of the person's PCs, which its address alone does not. 'away': they did not come.
 */
function useStart(fileId: string | null): Blob | 'away' | undefined {
  const [, redraw] = useState(0);
  const [away, setAway] = useState<string | null>(null);
  useEffect(() => {
    if (!fileId || starts.has(fileId)) return undefined;
    let alive = true;
    pieceAt(fileId, 0, () => alive).then(({ bytes }) => {
      starts.set(fileId, new Blob([bytes.slice(0, LEVELS_WITHIN)]));
      if (alive) redraw((n) => n + 1);
    }, () => { if (alive) setAway(fileId); });
    return () => { alive = false; };
  }, [fileId]);
  if (!fileId) return undefined;
  return starts.get(fileId) ?? (away === fileId ? 'away' : undefined);
}

/**
 * What an attachment shows from: `url` is null until it can show, and `why` says so when it will not. `start`: a large
 * voice message's first bytes. A large `sound` is not brought from another PC just because its message scrolls by.
 */
export function useShown(attachment: Attachment | null, kind: ShownKind): { url: string | null; start?: Blob; why?: string } {
  const own = attachment ? ownAddress(attachment, kind) : null;
  const start = useStart(attachment && own && kind !== 'sound' ? attachment.fileId : null);
  const loaded = useFileUrl(own ? null : attachment?.fileId);
  if (!attachment) return { url: null };
  if (own && kind === 'sound') return { url: own };
  if (own && start instanceof Blob) return { url: own, start };
  const why = loaded ? undefined : chipWhy(attachment, kind, own !== null, start === 'away');
  return { url: loaded, ...(why ? { why } : {}) };
}

/** The words of the panes' own line (blocks/ui/media-link.tsx CantShow). */
export const UNPLAYED = "This recording can't be played here – click to open";

/**
 * useShown for a recording's player, whose onError is `failed`: an address that gave no sound at all (no decoder for it, or
 * still on another PC) becomes the chip and says so. One that breaks off midway keeps its player.
 */
export function usePlayed(attachment: Attachment, voice: boolean): ReturnType<typeof useShown> & { failed: (event: { currentTarget: { readyState: number } }) => void } {
  const shown = useShown(attachment, voice ? 'voice' : 'sound');
  const [broken, setBroken] = useState<string | null>(null);
  const failed = (event: { currentTarget: { readyState: number } }) => { if (!event.currentTarget.readyState) setBroken(shown.url); };
  return { ...(shown.url && shown.url === broken ? { url: null, why: UNPLAYED } : shown), failed };
}
