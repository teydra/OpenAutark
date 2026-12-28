// Whose video an agent sees in a call (tool call.look, 22.12.2026). What this PC's own devices show is on their legs
// (call-members.ts); what the other people and guests show, a device of this PC receives over the people's connection and
// reports (calls.videos). Each agent's choice names everyone it wants to see. Who stops showing drops out of it, and so
// does an agent that leaves; the choice hangs on the call, not on a voice, so a renewed voice changes nothing.
// The live voice gets the chosen videos on its own line too (voice-sight.ts), but the agent looks in any case.
// Owns: those reports and choices while the call runs, and which device draws the picture. Never: a picture, or who may look.

import type { CallShare, CallShareKind, CallVideo, LookTile } from '../../../shared/model/call-share.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { callPeers, type LiveLegs } from '../call-peer.ts';
import { thisPc } from '../call-row.ts';
import type { CallSource, LiveEntry } from './hub.ts';

/** How long an agent's choice lasts after its last look (shown.ts sight). */
export const SEEN_IDLE_MS = 120_000;

/** `chosen`: agent → CallShare.device → what it showed when it was chosen; a camera that becomes a screen is chosen anew. */
interface Kept { videos: Map<string, CallVideo[]>; chosen: Map<string, Map<string, CallShareKind | undefined>>; away: Map<string, readonly string[]> }
const calls = new WeakMap<LiveEntry, Kept>();

function keptOf(entry: LiveEntry): Kept {
  let found = calls.get(entry);
  if (!found) calls.set(entry, found = { videos: new Map(), chosen: new Map(), away: new Map() });
  return found;
}

/** What this PC's device receives from the others now: the whole list, as each choice is. */
export function receives(entry: LiveEntry, device: string, videos: readonly CallVideo[]): void {
  keptOf(entry).videos.set(device, [...videos]);
}

/** Whom the agent sees from now on, by CallShare.device; who is not named is no longer seen. `away`: linked members it asked over their PC (linked-look.ts), no share of this call's. */
export function choose(entry: LiveEntry, agentId: string, devices: readonly string[], away: readonly string[] = []): void {
  if (away.length) keptOf(entry).away.set(agentId, away);
  else calls.get(entry)?.away.delete(agentId);
  const kind = (device: string) => entry.state.shares?.find((share) => share.device === device)?.kind;
  if (devices.length) keptOf(entry).chosen.set(agentId, new Map(devices.map((device) => [device, kind(device)])));
  else calls.get(entry)?.chosen.delete(agentId);
}

/** Whom the agent sees now, by CallShare.device. */
export const chosenBy = (entry: LiveEntry, agentId: string): readonly string[] => [...calls.get(entry)?.chosen.get(agentId)?.keys() ?? []];

/** The linked members' windows the agent asked last, by AwayLeg.id. */
export const awayChosenBy = (entry: LiveEntry, agentId: string): readonly string[] => calls.get(entry)?.away.get(agentId) ?? [];

/** The key of a device of this PC inside a peer's id, or the id itself. */
function shareKey(services: RuntimeServices, from: string): string {
  const own = `${thisPc(services) ?? ''}/device:`;
  return from.startsWith(own) ? from.slice(own.length) : from;
}

/** Every video shown in the call with who sees it; choices that no longer hold are dropped here. */
export function sharesNow(services: RuntimeServices, log: CallSource & Partial<LiveLegs>, entry: LiveEntry): CallShare[] {
  const { conversationId, callId, agents } = entry.state;
  const all: CallShare[] = log.shares(callId).map((share) => ({ ...share }));
  const kept = calls.get(entry);
  if (!kept) return all;
  const label = (name: string): string => {
    let free = name;
    for (let nth = 2; all.some((share) => share.name.toLowerCase() === free.toLowerCase()); nth++) free = `${name} (${nth})`;
    return free;
  };
  for (const [device, videos] of kept.videos) {
    if (!log.live?.(conversationId, callId, device)) continue; // it is out of the call; back in, it still receives them
    const { peers } = callPeers(services, conversationId, callId, device, log as LiveLegs);
    for (const video of videos) {
      const peer = peers.find((one) => one.id === video.from && !one.agent); // what an agent shows is no person's video
      const guest = video.from.startsWith('guest:');
      if (!peer && !guest) continue;
      const key = shareKey(services, video.from);
      let share = all.find((one) => one.device === key);
      if (!share) {
        if (key !== video.from) continue; // this PC's own device says itself what it shows (calls.share)
        const person = peer?.name || (video.name ? `${video.name} (guest)` : 'Guest'); // a guest may type anybody's name
        all.push(share = { device: key, name: label(person), kind: video.kind, person });
      }
      (share.via ??= []).push(device);
    }
  }
  for (const [agentId, chosen] of kept.chosen) {
    const agent = agents.find((one) => one.agentId === agentId);
    const seen = agent?.role === 'in' || agent?.role === 'listening' ? all.filter((share) => chosen.get(share.device) === share.kind) : [];
    if (seen.length) kept.chosen.set(agentId, new Map(seen.map((share) => [share.device, share.kind])));
    else kept.chosen.delete(agentId);
    for (const share of seen) (share.seenBy ??= []).push(agent!.name);
  }
  return all;
}

/** The videos meant by `who`: a video's label, else a person's name (all they show), else the start of one person's name. */
export function sharesNamed(shares: readonly CallShare[], who: string, ownName: string): CallShare[] {
  const wanted = who.trim().toLowerCase();
  const person = (share: CallShare) => (share.person ?? ownName).toLowerCase();
  const labelled = shares.filter((share) => share.name.toLowerCase() === wanted);
  if (labelled.length) return labelled;
  const named = shares.filter((share) => person(share) === wanted);
  if (named.length) return named;
  const begins = shares.filter((share) => wanted && person(share).startsWith(`${wanted} `));
  return new Set(begins.map(person)).size === 1 ? begins : [];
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
  const drawers = (share: CallShare) => [...(share.person ? [] : [share.device]), ...(share.via ?? [])];
  const devices = [...new Set(shares.flatMap(drawers))].sort((a, b) => Number(b === 'pc') - Number(a === 'pc'));
  const tile = (device: string, share: CallShare): LookTile => {
    const from = share.device === device ? undefined : calls.get(entry)?.videos.get(device)?.find((video) => shareKey(services, video.from) === share.device)?.from;
    return { ...(from ? { from } : {}), name: `${share.person ? '' : `${ownName} · `}${share.name} · ${share.kind}` };
  };
  const pictures: SeenPicture[] = [];
  for (let left = [...shares]; left.length;) {
    const most = devices.map((device) => ({ device, shares: left.filter((share) => drawers(share).includes(device)) }))
      .reduce((best, one) => one.shares.length > best.shares.length ? one : best);
    left = left.filter((share) => !most.shares.includes(share));
    const alone = most.shares.length === 1 && most.shares[0].device === most.device; // its own share alone: the picture it always gave
    pictures.push({ ...most, ...(alone ? {} : { tiles: most.shares.map((share) => tile(most.device, share)) }) });
  }
  return pictures;
}
