// Owns: the single video selected by Live and its viewer notice. Never: starts a camera,
// asks another model, or substitutes another source when the selected one ends.
import { randomUUID } from 'node:crypto';
import type { CallShare, VoiceFocus } from '../../../shared/model/call-share.ts';
import type { CallLive, LiveEntry } from './hub.ts';
import { sharesNamed } from './seen.ts';
import { resetSight } from './voice-sight.ts';

const LIVE = 'Live voice';

/** Only a feed the holder already shows or receives. No look on another PC's behalf. */
export function sharedFeed(entry: LiveEntry, device: string, feed: CallShare['kind'], who?: string): CallShare | undefined {
  const sources = (entry.state.shares ?? []).filter((share) => share.kind === feed);
  const candidates = who === 'my' ? sources.filter((share) => !share.person && share.device === device)
    : who ? sharesNamed(sources, who, '') : sources;
  if (candidates.length !== 1) return;
  const [share] = candidates;
  if (share.person ? share.via?.includes(device) : share.device === device) return share;
}

function mark(shares: CallShare[], focus: VoiceFocus): boolean {
  const selected = shares.find((share) => share.device === focus.device && share.kind === focus.tile?.kind);
  if (!selected) return false;
  if (!!focus.tile?.from !== !!selected.person) return false;
  (selected.seenBy ??= []).push(LIVE);
  return true;
}

/** Refresh the watcher on a new share list. Don't reselect a later video from the same device. */
export function refreshFocus(entry: LiveEntry, shares: CallShare[]): void {
  const focus = entry.state.voiceFocus;
  if (!focus?.device) return;
  const device = entry.state.media.holder.split('device:').pop()!;
  const active = shares.some((share) => share.device === focus.device && share.kind === focus.tile?.kind &&
    (share.person ? share.via?.includes(device) : share.device === device));
  if (!active || !mark(shares, focus)) {
    resetSight(entry);
    entry.state = { ...entry.state, voiceFocus: { revision: randomUUID() } };
  }
}

export function focusVideo(hub: CallLive, entry: LiveEntry, tile?: VoiceFocus['tile'], device?: string): string {
  resetSight(entry);
  const voiceFocus = { tile, device, revision: randomUUID() };
  const shares = (entry.state.shares ?? []).map((share) => {
    const { seenBy, ...rest } = share;
    const names = seenBy?.filter((name) => name !== LIVE);
    return names?.length ? { ...rest, seenBy: names } : rest;
  });
  if (device) mark(shares, voiceFocus);
  entry.state = { ...entry.state, voiceFocus, shares };
  hub.touch(entry, true);
  return voiceFocus.revision;
}

export function watchFeed(hub: CallLive, entry: LiveEntry, share: CallShare): void {
  focusVideo(hub, entry, { kind: share.kind, name: share.name, ...(share.person ? { from: share.device } : {}) }, share.device);
  entry.session?.tell('Selected the shared ' + share.kind + '. Use only its new live video. If not visible, say so.');
}
