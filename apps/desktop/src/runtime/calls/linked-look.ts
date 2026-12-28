// call.look at a linked member's screen or camera in a meeting. Their window sends both straight to the people and tells
// its PC nothing (ui/chat/call/share-link.ts), so a PC holding the meeting with no window in it knows of no picture: it asks
// the member's PC, whose window in the call takes one of its own share and sends it back. No stream, nothing kept.
// Owns: the peer method 'calls.peerLook' both ways and who is asked. Never: who may look (tools/builtin/call-look.ts) or
// the picture itself (the member's window).

import { WorkforceError } from '../../shared/errors.ts';
import { callDevices, callHolder, callMember } from '../../shared/model/call.ts';
import { LOOK_FRAME_CHARS, LOOK_FRAMES_MAX, type CallShareKind, type LookFrame } from '../../shared/model/call-share.ts';
import { isMeeting } from '../../shared/model/meeting.ts';
import type { RuntimeServices } from '../contracts.ts';
import { EVERY_LINK } from '../devices/mesh-methods.ts';
import { askFrames, LOOK_WAIT_MS } from './call-look.ts';
import { lost, roomLeg, runningHere, takesPart, type LiveLegs } from './call-peer.ts';
import { thisPc } from './call-row.ts';

export const PEER_LOOK = 'calls.peerLook';
/** The way there and back, beside the window's own time for its pictures. */
const LINK_MS = 6_000;

/** A linked member's window in the call: its peer id and whose it is. */
export interface AwayLeg { id: string; name: string }

const meeting = (s: RuntimeServices, conversationId: string): boolean => {
  try {
    const chat = s.chats.get(conversationId);
    return !!chat && isMeeting(chat.settings);
  } catch { return false; }
};

/** The linked members' windows in a meeting this PC holds. */
export function awayLegs(s: RuntimeServices, conversationId: string, callId: string): AwayLeg[] {
  const pc = thisPc(s), record = runningHere(s, conversationId, callId);
  if (!pc || record?.pc !== pc || !meeting(s, conversationId) || lost(s, conversationId)) return [];
  return callDevices(record).filter((leg) => leg.pc !== pc && roomLeg(leg) && takesPart(s, conversationId, leg.pc))
    .map((leg) => ({ id: callHolder(leg), name: leg.person || leg.name }));
}

/** Another PC's words: only pictures of the shape a window of ours sends. */
function received(reply: unknown, wanted?: CallShareKind): LookFrame[] {
  const frames = (reply as { frames?: unknown } | null | undefined)?.frames;
  const side = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0 && (value as number) <= 10_000;
  const valid = (Array.isArray(frames) ? frames : []).slice(0, LOOK_FRAMES_MAX).flatMap((raw): LookFrame[] => {
    const { mime, dataBase64, width, height, at, cut, kind } = (raw ?? {}) as Partial<Record<keyof LookFrame, unknown>>;
    if (typeof mime !== 'string' || typeof dataBase64 !== 'string' || dataBase64.length > LOOK_FRAME_CHARS || !side(width) || !side(height) || typeof at !== 'number' || (kind !== 'screen' && kind !== 'camera')) return [];
    return [{ mime, dataBase64, width, height, at, kind, ...(cut === true ? { cut: true } : {}) }];
  });
  return oneSource(valid, wanted);
}

// The old unqualified look is for a single share, not permission to switch between two while capturing.
function oneSource(frames: LookFrame[], wanted = frames[0]?.kind): LookFrame[] {
  return wanted && frames.every((frame) => frame.kind === wanted) ? frames : [];
}

/** The pictures of what the window `leg` shows now; none when it shows nothing, or its PC is away or has an older app. */
export async function askAway(s: RuntimeServices, ask: { conversationId: string; callId: string; leg: AwayLeg; kind?: CallShareKind; seconds: number; by: string }, signal?: AbortSignal): Promise<LookFrame[]> {
  const { conversationId, callId, leg, kind, seconds, by } = ask;
  try {
    const reply = await s.devices.call(leg.id.slice(0, leg.id.indexOf('/')), PEER_LOOK, { conversationId, callId, to: leg.id, seconds, by, ...(kind ? { kind } : {}) }, signal, LOOK_WAIT_MS + seconds * 1_000 + LINK_MS);
    return awayLegs(s, conversationId, callId).some((one) => one.id === leg.id) ? received(reply, kind) : []; // left or lost the meeting meanwhile
  } catch (error) {
    s.log.info('call look: the member\'s PC sent nothing', { callId, error: String(error).slice(0, 120) });
    return [];
  }
}

/** The key of this PC's window `to`, when the PC `from` may be shown what it shows: `from` holds this meeting and the window is in it. */
function shownTo(s: RuntimeServices, log: LiveLegs, from: string, conversationId: string, callId: string, to: string): string | undefined {
  const pc = thisPc(s), mine = `${pc}/device:`, record = runningHere(s, conversationId, callId);
  if (!record || record.pc !== from || from === pc || !to.startsWith(mine) || !callMember(record, to)) return undefined;
  const key = to.slice(mine.length);
  return log.live(conversationId, callId, key) && meeting(s, conversationId) && takesPart(s, conversationId, from) && !lost(s, conversationId) ? key : undefined;
}

/** 'calls.peerLook' from the linked PC `from`: this PC's window answers (calls.look with `away`). */
export async function serveLook(s: RuntimeServices, params: unknown, from: string, log: LiveLegs): Promise<{ frames: LookFrame[] }> {
  const { conversationId, callId, to, kind, seconds, by } = (params ?? {}) as Record<string, unknown>;
  if (typeof conversationId !== 'string' || typeof callId !== 'string' || typeof to !== 'string' || typeof by !== 'string') throw new WorkforceError('bad_request', 'A call, a device and who looks are needed.');
  if (kind !== undefined && kind !== 'camera' && kind !== 'screen') throw new WorkforceError('bad_request', 'Choose camera or screen.');
  const device = shownTo(s, log, from, conversationId, callId, to);
  if (device === undefined) throw new WorkforceError('forbidden', 'Only the PC holding the meeting looks, at a window that is in it.');
  const wait = Math.min(LOOK_FRAMES_MAX, Math.max(0, Math.round(Number(seconds) || 0)));
  const frames = await askFrames(s, { callId, device, seconds: wait, by: by.slice(0, 80), away: true, ...(kind ? { kind } : {}) }).catch(() => [] as LookFrame[]);
  return { frames: shownTo(s, log, from, conversationId, callId, to) === device ? oneSource(frames, kind) : [] };
}

/** Opens 'calls.peerLook' to every link kind on the mesh (a fake without a registry: nothing). */
export function registerPeerLook(s: RuntimeServices, log: LiveLegs): void {
  const mesh = s.devices as unknown as { register?: (method: string, handler: (params: unknown, from: string) => Promise<unknown>, kinds?: readonly string[]) => void } | undefined;
  if (typeof mesh?.register !== 'function') return;
  mesh.register(PEER_LOOK, (params, from) => serveLook(s, params, from, log), EVERY_LINK);
}
