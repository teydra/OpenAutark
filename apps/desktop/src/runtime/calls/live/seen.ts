// Whose video an agent sees in a call (tool call.look, 22.12.2026). What this PC's own devices show is on their legs
// (call-members.ts); what the other people and guests show, a device of this PC receives over the people's connection and
// reports (calls.videos). Each agent's choice names everyone it wants to see. Who stops showing drops out of it, and so
// does an agent that leaves; the choice hangs on the call, not on a voice, so a renewed voice changes nothing.
// The live voice gets the chosen videos on its own line too (voice-sight.ts), but the agent looks in any case.
// Owns: those reports and choices while the call runs, and which device draws the picture. Never: a picture, or who may look.

import { sourceKey, type CallShare, type CallVideo, type LookTile } from '../../../shared/model/call-share.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { callPeers, type LiveLegs } from '../call-peer.ts';
import { thisPc } from '../call-row.ts';
import type { CallSource, LiveEntry } from './hub.ts';

/** How long an agent's choice lasts after its last look (shown.ts sight). */
export const SEEN_IDLE_MS = 120_000;

/** Keep an empty choice when the last source stops: the next look must not default to a different source. */
interface Choice { sources: Set<string>; away: readonly string[] }
interface Kept { videos: Map<string, CallVideo[]>; chosen: Map<string, Choice> }
const keyOf = (share: CallShare) => sourceKey(share.device, share.kind);
const calls = new WeakMap<LiveEntry, Kept>();

function keptOf(entry: LiveEntry): Kept {
  let found = calls.get(entry);
  if (!found) calls.set(entry, found = { videos: new Map(), chosen: new Map() });
  return found;
}

/** What this PC's device receives from the others now: the whole list, as each choice is. */
export function receives(entry: LiveEntry, device: string, videos: readonly CallVideo[]): void {
  keptOf(entry).videos.set(device, [...videos]);
}

/** Whole choice, by sourceKey. A legacy device id is safe only while it names a single source. */
export function choose(entry: LiveEntry, agentId: string, sources: readonly string[], away: readonly string[] = []): void {
  if (!sources.length && !away.length) { calls.get(entry)?.chosen.delete(agentId); return; }
  const shares = entry.state.shares ?? [];
  const exact = new Set(shares.map(keyOf));
  const selected = new Set<string>();
  for (const key of sources) {
    if (exact.has(key)) selected.add(key);
    else {
      const matches = shares.filter((share) => share.device === key);
      if (matches.length === 1) selected.add(keyOf(matches[0]));
    }
  }
  keptOf(entry).chosen.set(agentId, { sources: selected, away });
}

/** Exact sources received here, and those asked over linked PCs (linked-look.ts), respectively. */
export const chosenBy = (entry: LiveEntry, agentId: string): readonly string[] => [...calls.get(entry)?.chosen.get(agentId)?.sources ?? []];
export const awayChosenBy = (entry: LiveEntry, agentId: string): readonly string[] => calls.get(entry)?.chosen.get(agentId)?.away ?? [];

export function needsChoice(entry: LiveEntry, agentId: string): boolean {
  const choice = calls.get(entry)?.chosen.get(agentId);
  return !!choice && !choice.sources.size && !choice.away.length;
}

/** Even a choice made only over another PC has to end when the agent leaves. */
export const hasChoices = (entry: LiveEntry): boolean => !!calls.get(entry)?.chosen.size;

/** The key of a device of this PC inside a peer's id, or the id itself. */
function deviceOf(services: RuntimeServices): (from: string) => string {
  const own = `${thisPc(services) ?? ''}/device:`;
  return (from) => from.startsWith(own) ? from.slice(own.length) : from;
}

/** Every video shown in the call with who sees it; choices that no longer hold are dropped here. */
export function sharesNow(services: RuntimeServices, log: CallSource & Partial<LiveLegs>, entry: LiveEntry): CallShare[] {
  const { conversationId, callId, agents } = entry.state;
  const all: CallShare[] = log.shares(callId).map((share) => ({ ...share }));
  const kept = calls.get(entry);
  if (!kept) return all;
  const shareKey = deviceOf(services);
  const received: CallShare[] = [];
  const labels = new Set(all.map((share) => share.name.toLowerCase()));
  const label = (name: string, suffix: string): string => {
    let free = name + suffix;
    for (let nth = 2; labels.has(free.toLowerCase()); nth++) free = `${name} (${nth})` + suffix;
    labels.add(free.toLowerCase());
    return free;
  };
  for (const [device, videos] of kept.videos) {
    if (!log.live?.(conversationId, callId, device)) continue; // it is out of the call; back in, it still receives them
    const { peers } = callPeers(services, conversationId, callId, device, log as LiveLegs);
    for (const video of videos) {
      const peer = peers.find((one) => one.id === video.from && !one.agent); // what an agent shows is no person's video
      const guest = video.from.startsWith('guest:');
      if (!peer && !guest) continue;
      const key = shareKey(video.from);
      let share = all.find((one) => one.device === key && one.kind === video.kind);
      if (!share) {
        if (key !== video.from) continue; // this PC's own device says itself what it shows (calls.share)
        const person = peer?.name || (video.name ? `${video.name} (guest)` : 'Guest'); // a guest may type anybody's name
        all.push(share = { device: key, name: person, kind: video.kind, person });
        received.push(share);
      }
      if (!share.via?.includes(device)) (share.via ??= []).push(device);
    }
  }
  // Only a second kind changes the label. Number collisions, not the two kinds of one person.
  for (const share of received) {
    const dual = received.some((other) => other.device === share.device && other.kind !== share.kind);
    share.name = label(share.person!, dual ? ' · ' + share.kind : '');
  }
  const available = new Set(all.map(keyOf));
  for (const [agentId, chosen] of kept.chosen) {
    const agent = agents.find((one) => one.agentId === agentId);
    if (agent?.role !== 'in' && agent?.role !== 'listening') { kept.chosen.delete(agentId); continue; }
    for (const key of chosen.sources) if (!available.has(key)) chosen.sources.delete(key);
    for (const share of all) if (chosen.sources.has(keyOf(share))) (share.seenBy ??= []).push(agent.name);
  }
  return all;
}

/** A video label, or a person's (possibly shortened) name. Never broaden one name to multiple sources. */
export function sharesNamed(shares: readonly CallShare[], who: string, ownName: string): CallShare[] {
  const wanted = who.trim().toLowerCase();
  const kind = /\s*·\s*(camera|screen)$/.exec(wanted);
  const base = kind ? wanted.slice(0, kind.index).trim() : wanted;
  if (!base) return [];
  const eligible = kind ? shares.filter((share) => share.kind === kind[1]) : shares;
  const person = (share: CallShare) => (share.person ?? ownName).toLowerCase();
  const unique = (matches: CallShare[]) => matches.length === 1 ? matches : [];
  const labelled = eligible.filter((share) => share.name.toLowerCase() === wanted);
  if (labelled.length) return unique(labelled);
  if (kind) {
    const device = eligible.filter((share) => share.name.toLowerCase() === base);
    if (device.length) return unique(device);
  }
  const named = eligible.filter((share) => person(share) === base);
  if (named.length) return unique(named);
  return unique(eligible.filter((share) => person(share).startsWith(base + ' ')));
}

/** What "## Live call" says of them: who shows what, by the label `who` takes, and which agents see it. */
export function sharesLine(shares: readonly CallShare[], ownName: string): string {
  const shown = new Map<string, string[]>();
  for (const { person = ownName, kind, name, seenBy } of shares) {
    shown.set(person, [...(shown.get(person) ?? []), `${kind} (${name}${seenBy ? `, seen by ${seenBy.join(' and ')}` : ''})`]);
  }
  return `${[...shown].map(([person, what], index) => `${person}${index ? '' : ' shares'}: ${what.join(', ')}`).join('; ')} – call.look sees it.`;
}

export interface SeenPicture { device: string; shares: CallShare[]; tiles?: LookTile[] }

/** Who draws which of `shares`: as few devices as can, each one picture; the PC's window before a phone. */
export function drawnBy(services: RuntimeServices, entry: LiveEntry, shares: readonly CallShare[], ownName: string): SeenPicture[] {
  const shareKey = deviceOf(services);
  const from = (device: string, share: CallShare) => calls.get(entry)?.videos.get(device)?.find(
    (video) => video.kind === share.kind && shareKey(video.from) === share.device,
  )?.from;
  // A stale route must not become a tile with no sender (the drawer's own video).
  const drawers = (share: CallShare) => [...(share.person ? [] : [share.device]), ...(share.via ?? []).filter((device) => from(device, share))];
  const devices = [...new Set(shares.flatMap(drawers))].sort((a, b) => Number(b === 'pc') - Number(a === 'pc'));
  const tile = (device: string, share: CallShare): LookTile => {
    const sender = share.device === device ? undefined : from(device, share);
    const suffix = ' · ' + share.kind;
    const label = share.name.endsWith(suffix) ? share.name : share.name + suffix;
    return { ...(sender ? { from: sender } : {}), kind: share.kind, name: share.person ? label : ownName + ' · ' + label };
  };
  const pictures: SeenPicture[] = [];
  for (let left = shares.filter((share) => drawers(share).length); left.length;) {
    const most = devices.map((device) => ({ device, shares: left.filter((share) => drawers(share).includes(device)) }))
      .reduce((best, one) => one.shares.length > best.shares.length ? one : best);
    left = left.filter((share) => !most.shares.includes(share));
    const alone = most.shares.length === 1 && most.shares[0].device === most.device; // its own share alone: the picture it always gave
    pictures.push({ ...most, ...(alone ? {} : { tiles: most.shares.map((share) => tile(most.device, share)) }) });
  }
  return pictures;
}
