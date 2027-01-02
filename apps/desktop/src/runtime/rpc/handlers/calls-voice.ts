// Calls rebuilt (workspace DESIGN.md 07.12.2026 §6, package P4): the RPC methods of a call's voice engine and the Audio
// Port – calls.engines (the offers and Auto's pick), calls.voiceOffer (a device's SDP offer for its running call → the
// provider's answer; the runtime creates the provider call with its own credential), calls.voiceEvents (what the device
// says about a voice's connection there), calls.voiceMiss (why a device's live voice did not start), calls.voiceSound
// (the state of its audio that sends the voice on to the other people, for the log), calls.micTurn (a turn at the call's microphone, to find
// whose it is: calls/live/turn-speakers.ts), calls.audioPort (address; the token only to this PC's owner
// connection – the desktop window and wf –, never to a phone; rotate makes a new one). Shapes in shared/model/call-live.ts.
// Registered from handlers/index.ts.
// Owns: those methods' params and scope. Never: provider protocol or tokens (runtime/calls/voice).

import { WorkforceError } from '../../../shared/errors.ts';
import { audioPortInfo } from '../../calls/audio-port/wiring.ts';
import { fallbackLine } from '../../../shared/model/voice-line.ts';
import { TRANSPORT } from '../../calls/voice/engine-choice.ts';
import { callRecordOf, quiet } from '../../calls/call-row.ts';
import { lastFailure, shownWhy, voiceFailed } from '../../calls/voice/voice-failures.ts';
import { voiceAgentOf } from '../../calls/voice/voice-setup.ts';
import { voiceCallsOf } from '../../calls/voice/wiring.ts';
import { startsEmpty } from '../../calls/live/calls-chat.ts';
import { liveOf } from '../../calls/live/live-wiring.ts';
import { takeMicTurn } from '../../calls/live/mic-turns.ts';
import { roomMic } from '../../calls/topics/speech.ts';
import { MIC_LOUD, type VoiceEngineId } from '../../../shared/model/call-live.ts';
import { MIC_TURN_MAX } from '../../../shared/model/mic-turn.ts';
import { VOICE_SOUNDS } from '../../../shared/model/voice-sound.ts';
import { id, input, num, oneOf, optBool, optText, text } from '../params.ts';
import { mayCall } from '../ring-device.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';
import { callDevice } from './calls.ts';

const MAX_SDP = 20_000;
const ENGINES = Object.keys(TRANSPORT) as VoiceEngineId[];

function voice(ctx: Pick<HandlerContext, 'services'>) {
  const calls = voiceCallsOf(ctx.services);
  if (!calls) throw new WorkforceError('unavailable', 'Live voice is not available in this runtime.');
  return calls;
}

/** Whether a live voice has an agent to speak as: always outside a meeting; in one only with an agent seated in its call. */
function speaksIn(s: HandlerContext['services'], conversationId: string): boolean {
  if (!startsEmpty(s, conversationId)) return true;
  const callId = liveOf(s)?.hub.byChat(conversationId)?.callId;
  return quiet(() => !!voiceAgentOf(s, conversationId, undefined, callId), false);
}

export function register(table: HandlerTable): void {
  table.add('calls.engines', { agent: 'open', params: {
    type: 'object',
    description: 'Which voice engines can run for a call in this chat now (each with its label, price and why not), and which Auto picks.',
    properties: { conversationId: { type: ['string', 'null'], maxLength: 128 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const conversationId = id(input(params), 'conversationId');
    const offers = voice(ctx).engines();
    // A meeting without an agent has nobody a live voice could speak as: none is named, and none is missed.
    return speaksIn(ctx.services, conversationId) ? offers : { engines: offers.engines };
  });
  table.add('calls.voiceOffer', { agent: 'person', params: {
    type: 'object',
    description: 'A WebRTC engine: this device\'s SDP offer for its running call → the provider\'s answer SDP. renew: a fresh offer for its mute voice (autark.voice_renew) – the call and its voice go on. agentId: that agent\'s own voice beside the call\'s (autark.mouth).',
    properties: { callId: { type: ['string', 'null'], maxLength: 64 }, sdp: { type: ['string', 'null'], maxLength: MAX_SDP }, renew: { type: ['boolean', 'null'] }, agentId: { type: ['string', 'null'], maxLength: 128 } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    const callId = text(o, 'callId', { max: 64 });
    const sdp = text(o, 'sdp', { max: MAX_SDP, multiline: true }); // an SDP is lines by definition
    if (!sdp.startsWith('v=0')) throw new WorkforceError('bad_request', 'Invalid parameter sdp: expected an SDP offer.', { details: { param: 'sdp' } });
    const agentId = optText(o, 'agentId', { max: 128 });
    const answer = await voice(ctx).connect(callId, callDevice(ctx).key, sdp, optBool(o, 'renew') === true ? { renew: true } : agentId ? { agentId } : {});
    return { sdp: answer.sdp };
  });
  table.add('calls.voiceEvents', { agent: 'person', params: {
    type: 'object',
    description: 'Fallback when the runtime has no sideband: the provider\'s data-channel events, relayed by the device that holds the call. agentId: of that agent\'s own voice only (session.closed: its connection on this device is gone). autark.playback: the voice\'s sound no longer comes out on this device, or does again. autark.voice_arrival: this device can say whether an answer had sound, or (ms) how long ago the last was. autark.mic_loud: somebody speaks into this device\'s microphone right now. autark.phone_sound: how the phone\'s sound stands (focus, mode, route, volumes), for the log.',
    properties: { callId: { type: ['string', 'null'], maxLength: 64 }, events: { type: ['array', 'null'], maxItems: 200 }, agentId: { type: ['string', 'null'], maxLength: 128 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const events = Array.isArray(o.events) ? o.events : [];
    const callId = text(o, 'callId', { max: 64 });
    voice(ctx).relayed(callId, callDevice(ctx).key, events, optText(o, 'agentId', { max: 128 }));
    if (!o.agentId && events.some((event) => event?.type === MIC_LOUD)) roomMic(ctx.signal, callId);
    return { ok: true as const };
  });
  // 3.1.100 (07.12.2026: the ChatGPT voice was switched on, the call stayed silent and nothing said why): the device
  // whose live voice did not start says why; the call gets the one fallback line (VoiceCalls.note) and the log the reason.
  table.add('calls.voiceMiss', { agent: 'person', params: {
    type: 'object',
    description: 'The live voice a call should run on did not start on this device (why: its reason, kept in the log and the call\'s record): one plain line in the call.',
    properties: { conversationId: { type: ['string', 'null'], maxLength: 128 }, callId: { type: ['string', 'null'], maxLength: 64 },
      engine: { type: ['string', 'null'], enum: [...ENGINES, null] }, why: { type: ['string', 'null'], maxLength: 300 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const conversationId = id(o, 'conversationId');
    const callId = optText(o, 'callId', { max: 64 });
    const engine = oneOf(o, 'engine', ENGINES);
    const why = text(o, 'why', { max: 300 }).trim() || 'no reason given'; // one line (text() refuses line breaks)
    mayCall(ctx, conversationId);
    const call = { callId: callId ?? '', conversationId };
    // the line's reason is the runtime's own, never the device's text: what it saw fail in this call, else why its offer cannot run now
    const seen = lastFailure(ctx.services, call, engine);
    let offer;
    try { offer = seen ? undefined : voice(ctx).engines().engines.find((one) => one.id === engine); } catch { /* no accounts to ask */ }
    const line = fallbackLine(engine, undefined, seen ? shownWhy(seen) : offer && !offer.available ? offer.why : undefined);
    voiceFailed(ctx.services, 'call live voice missed', call, engine, why, { device: callDevice(ctx).name });
    // the connect's own fallback may have put this very line into the call already; one that is over (hung up while its voice opened) gets none (2.1.255)
    const record = callRecordOf(ctx.services, call.conversationId, call.callId);
    if (record?.endedAt === undefined && !record?.lines.some((one) => one.text === line)) voice(ctx).note(call, line);
    return { line };
  });
  // a call whose other people hear no agent leaves no trace on any PC unless the device says how its audio stands
  table.add('calls.voiceSound', { agent: 'person', params: {
    type: 'object',
    description: 'The state of this device\'s audio that sends the live voice on to the other people in the call, at the start and at each change: one line in the log.',
    properties: { conversationId: { type: ['string', 'null'], maxLength: 128 }, callId: { type: ['string', 'null'], maxLength: 64 },
      state: { type: ['string', 'null'], enum: [...VOICE_SOUNDS, null] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const conversationId = id(o, 'conversationId');
    const callId = optText(o, 'callId', { max: 64 });
    const state = oneOf(o, 'state', VOICE_SOUNDS);
    ctx.services.log.info('call voice to the others', { callId, conversationId, state, device: callDevice(ctx).name });
    return { ok: true as const };
  });
  table.add('calls.micTurn', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'One turn at the microphone of this device\'s running call (16 kHz PCM16 mono as base64; whole: false – a long one\'s first and last seconds), begun and ended so many ms ago, so that the PC finds which of the people there spoke. more: false – no further turns are needed; holdMs: none for so long.',
    properties: { callId: { type: ['string', 'null'], maxLength: 64 }, beganMs: { type: ['number', 'null'] }, endedMs: { type: ['number', 'null'] }, whole: { type: ['boolean', 'null'] }, dataBase64: { type: ['string', 'null'], maxLength: MIC_TURN_MAX } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const callId = text(o, 'callId', { max: 64 });
    voice(ctx).relayed(callId, callDevice(ctx).key, []); // only the device that holds this call's audio
    const ms = (key: string) => num(o, key, { min: 0, max: 3_600_000 });
    const [began, ended] = [ms('beganMs'), ms('endedMs')];
    if (began <= ended) throw new WorkforceError('bad_request', 'Invalid parameter beganMs: a turn begins before it ends.', { details: { param: 'beganMs' } });
    const pcm = new Uint8Array(Buffer.from(text(o, 'dataBase64', { max: MIC_TURN_MAX }), 'base64'));
    const hub = liveOf(ctx.services)?.hub;
    if (!hub) return { more: false };
    return takeMicTurn(hub, callId, { began, ended, whole: optBool(o, 'whole') === true, pcm: pcm.subarray(0, pcm.byteLength - (pcm.byteLength % 2)) });
  });
  table.add('calls.audioPort', { agent: 'person', params: {
    type: 'object',
    description: 'The Audio Port\'s address (ws://127.0.0.1…/calls/audio) and, for this PC\'s own window or wf, its token; rotate: a new token.',
    properties: { rotate: { type: ['boolean', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const rotate = optBool(input(params), 'rotate') === true;
    const owner = ctx.scope.kind === 'owner';
    if (rotate && !owner) throw new WorkforceError('forbidden', 'Only this PC can make a new Audio Port token.');
    return audioPortInfo(ctx.services, { rotate, withToken: owner });
  });
}
