// The channels between two devices of a call, beside the sound and the pictures (people-audio.ts opens them): their names, the
// words said on the media channel and when a channel the far side made counts as open.
// Owns: those words. Never: what follows from one (people-audio.ts), a connection.

import type { Outgoing } from './people-media.ts';

export interface MediaChannel { readonly label: string; readonly readyState: string; onopen: (() => void) | null; onclose: (() => void) | null; onmessage: ((event: { data: unknown }) => void) | null; send(data: string): void; close(): void }
export const MEDIA_CHANNEL = 'autark-media-state-v1';
export const SIDE_CHANNEL = 'autark-guests-v1';
/** Said once on the media channel: this window takes a camera in 720p. An older app leaves the word alone and says none. */
export const LARGE = 'takes:720';
export type VideoState = NonNullable<Outgoing['video']>['kind'] | 'off';
export type MediaState = `${'0' | '1'}:${VideoState}`;

export const SEEN = 'seen:';
/** The agents' names in a "seen:" message, fit to show; undefined: it is none. */
export function seenNames(data: unknown): string[] | undefined {
  if (typeof data !== 'string' || !data.startsWith(SEEN) || data.length > 1_000) return undefined;
  try {
    const names: unknown = JSON.parse(data.slice(SEEN.length));
    if (!Array.isArray(names)) return undefined;
    return names.filter((name) => typeof name === 'string').map((name) => name.replace(/\s+/g, ' ').trim().slice(0, 60)).filter(Boolean).slice(0, 8);
  } catch { return undefined; }
}

/**
 * A channel the far side made. Chromium calls it open while `datachannel` fires, a moment before it can send, and a word
 * said in that moment is lost without an error: the video came, and nobody was told to show it. So it counts as open once
 * the far side is heard on it (who made it speaks first), or after `quiet`.
 */
export function arrived(channel: MediaChannel, quiet: Promise<void>): MediaChannel {
  let sure = false;
  const line: MediaChannel = {
    label: channel.label,
    get readyState() { return sure || channel.readyState !== 'open' ? channel.readyState : 'connecting'; },
    onopen: null, onclose: null, onmessage: null,
    send: (data) => channel.send(data),
    close: () => channel.close(),
  };
  const open = () => {
    if (sure || channel.readyState !== 'open') return;
    sure = true;
    line.onopen?.();
  };
  channel.onmessage = (event) => { open(); line.onmessage?.(event); };
  channel.onclose = () => line.onclose?.();
  void quiet.then(() => { channel.onopen = open; open(); });
  return line;
}
