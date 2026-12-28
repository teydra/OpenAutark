// Call media channel: advertise the media actually sent and agree what each end can display.
// Owns: state messages and their timing. Never: opening a peer or changing its tracks (people-audio.ts).
import type { Outgoing, PeerSlots } from './people-media.ts';

/** How long the answerer waits for the far side's first word on a channel before it speaks itself (arrived()). */
export const ARRIVED_MS = 300;

export interface MediaChannel { readonly label: string; readonly readyState: string; onopen: (() => void) | null; onclose: (() => void) | null; onmessage: ((event: { data: unknown }) => void) | null; send(data: string): void; close(): void }
/** Said once on the media channel: this window takes a camera in 720p. An older app leaves the word alone and says none. */
export const LARGE = 'takes:720';
/** This window shows both slots together. Until heard, a screen goes out alone, as in older apps. */
export const BOTH = 'takes:both';
/** The spare audio slot from a guest is playable as tab sound, not an agent. */
export const TAB = 'takes:tab';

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

type VideoState = NonNullable<Outgoing['video']>['kind'] | 'both' | 'off';
type MediaState = `${'0' | '1' | 'tab'}:${VideoState}`;

export interface MediaLink {
  slots: PeerSlots;
  channel?: MediaChannel;
  published?: MediaState;
  saidMuted: boolean;
  farMuted: boolean;
  farLarge?: true;
  farBoth?: true;
  farTab?: true;
  swapping?: Promise<void>;
  saidSeen: string;
  farSeen: string[];
}

/** Never put a hidden camera or unrequested tab sound on a peer's connection, not even before the channel opens. */
export function projected(link: MediaLink, sending: Outgoing, tab?: MediaStreamTrack): Outgoing {
  const { voice, video, extraCamera } = sending;
  const out = extraCamera && !link.farBoth ? { voice, video } : sending;
  return tab && !voice && link.farTab ? { ...out, voice: tab, tabSound: true } : out;
}

interface Local {
  both: boolean;
  takesTab: boolean;
  large: boolean;
  current(): boolean;
  opened(): void;
  sync(): void;
  size(): void;
  report(): void;
}

export function bindMedia(link: MediaLink, channel: MediaChannel, local: Local): void {
  link.channel = channel;
  channel.onopen = () => {
    if (!local.current()) return;
    local.opened();
    if (local.both) try { channel.send(BOTH); } catch { /* closing */ }
    if (local.takesTab) try { channel.send(TAB); } catch { /* closing */ }
    if (local.large) try { channel.send(LARGE); } catch { /* closing */ }
  };
  channel.onmessage = (event) => {
    if (!local.current() || link.channel !== channel || channel.readyState === 'closed') return;
    if (event.data === 'mute:1' || event.data === 'mute:0') { link.farMuted = event.data === 'mute:1'; local.report(); return; }
    if (event.data === LARGE) { link.farLarge = true; local.size(); return; }
    if (event.data === BOTH) {
      if (!link.farBoth) {
        link.farBoth = true;
        local.sync();
      }
      return;
    }
    if (event.data === TAB) {
      if (!link.farTab) {
        link.farTab = true;
        local.sync();
      }
      return;
    }
    const seen = seenNames(event.data);
    if (seen) { link.farSeen = seen; local.report(); return; }
    const state = typeof event.data === 'string' ? /^([01]|tab):(off|camera|screen|both)$/.exec(event.data) : null;
    if (!state || (state[2] === 'both' && !local.both)) return;
    const tab = state[1] === 'tab';
    if (tab && (!local.takesTab || (state[2] !== 'screen' && state[2] !== 'both'))) return;
    link.slots.select(state[2] as VideoState, state[1] === '1', tab);
    local.report();
  };
  channel.onclose = () => {
    if (!local.current() || link.channel !== channel) return;
    link.slots.select('off', false);
    delete link.farLarge;
    if (link.farBoth || link.farTab) {
      delete link.farBoth;
      delete link.farTab;
      local.sync();
    }
    local.size();
    link.farSeen = [];
    local.report();
  };
}

export function publish(link: MediaLink, muted: boolean): void {
  if (muted !== link.saidMuted && link.channel?.readyState === 'open') {
    try { link.channel.send(muted ? 'mute:1' : 'mute:0'); link.saidMuted = muted; } catch { /* closing */ }
  }
  if (link.swapping) return;
  const { voice, screen, camera, tabSound } = link.slots.installed;
  const state: MediaState = `${tabSound ? 'tab' : voice ? '1' : '0'}:${screen && camera ? 'both' : screen ? 'screen' : camera ? 'camera' : 'off'}`;
  if (state === link.published || link.channel?.readyState !== 'open') return;
  try {
    link.channel.send(state);
    link.published = state;
  } catch { /* closing */ }
}

export function publishSeen(link: MediaLink, seen: readonly string[]): void {
  const names = JSON.stringify(seen.slice(0, 8).map((name) => name.slice(0, 60)));
  if (names === link.saidSeen || link.channel?.readyState !== 'open') return;
  try { link.channel.send(`${SEEN}${names}`); link.saidSeen = names; } catch { /* closing */ }
}
