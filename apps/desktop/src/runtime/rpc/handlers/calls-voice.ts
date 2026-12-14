// Calls rebuilt (workspace DESIGN.md 07.12.2026 §6, package P4): the RPC methods of a call's voice engine and the Audio
// Port – calls.engines (the offers and Auto's pick), calls.voiceOffer (a device's SDP offer for its running call → the
// provider's answer; the runtime creates the provider call with its own credential), calls.voiceEvents (the device relays
// its data channel when the runtime has no sideband), calls.voiceMiss (why a device's live voice did not start), calls.audioPort (address; the token only to this PC's owner
// connection – the desktop window and wf –, never to a phone; rotate makes a new one). Shapes in shared/model/call-live.ts.
// Registered from handlers/index.ts.
// Owns: those methods' params and scope. Never: provider protocol or tokens (runtime/calls/voice).

import { WorkforceError } from '../../../shared/errors.ts';
import { audioPortInfo } from '../../calls/audio-port/wiring.ts';
import { floorOf } from '../../calls/live/live-wiring.ts';
import { fallbackLine, TRANSPORT } from '../../calls/voice/engine-choice.ts';
import { lastFailure, recordNow, shownWhy, voiceFailed } from '../../calls/voice/voice-failures.ts';
import { voiceCallsOf } from '../../calls/voice/wiring.ts';
import type { VoiceEngineId } from '../../../shared/model/call-live.ts';
import { VOICE_READ_OUT } from '../../../shared/model/call-voice-keys.ts';
import { id, input, oneOf, optBool, optText, text } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';
import { callDevice } from './calls.ts';

const MAX_SDP = 20_000;
const ENGINES = Object.keys(TRANSPORT) as VoiceEngineId[];

function voice(ctx: Pick<HandlerContext, 'services'>) {
  const calls = voiceCallsOf(ctx.services);
  if (!calls) throw new WorkforceError('unavailable', 'Live voice is not available in this runtime.');
  return calls;
}

export function register(table: HandlerTable): void {
  table.add('calls.engines', { agent: 'open', params: {
    type: 'object',
    description: 'Which voice engines can run for a call in this chat now (each with its label, price and why not), and which Auto picks.',
    properties: { conversationId: { type: ['string', 'null'], maxLength: 128 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    id(input(params), 'conversationId');
    return voice(ctx).engines();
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
    description: 'Fallback when the runtime has no sideband: the provider\'s data-channel events, relayed by the device that holds the call. autark.read_out {messageId}: the device read that line of the free voice to its end. agentId: of that agent\'s own voice only (session.closed: its connection on this device is gone).',
    properties: { callId: { type: ['string', 'null'], maxLength: 64 }, events: { type: ['array', 'null'], maxItems: 200 }, agentId: { type: ['string', 'null'], maxLength: 128 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const events = Array.isArray(o.events) ? o.events : [];
    const callId = text(o, 'callId', { max: 64 });
    // the free voice's line read to its end on the device: the floor hears it, no voice session does
    const rest = events.filter((event) => {
      const read = event as { type?: unknown; messageId?: unknown } | null;
      if (read?.type !== VOICE_READ_OUT) return true;
      if (typeof read.messageId === 'string') floorOf(ctx.services)?.readOut(callId, read.messageId);
      return false;
    });
    if (rest.length || !events.length) voice(ctx).relayed(callId, callDevice(ctx).key, rest, optText(o, 'agentId', { max: 128 }));
    return { ok: true as const };
  });
  // 3.1.100 (07.12.2026: the ChatGPT voice was switched on, the call ran on the free voice and nothing said why): the device
  // whose live voice did not start says why; the call gets the one fallback line (VoiceCalls.note) and the log the reason.
  table.add('calls.voiceMiss', { agent: 'person', params: {
    type: 'object',
    description: 'The live voice a call should run on did not start on this device (why: its reason, kept in the log and the call\'s record): one plain line in the call; the free voice speaks instead.',
    properties: { conversationId: { type: ['string', 'null'], maxLength: 128 }, callId: { type: ['string', 'null'], maxLength: 64 },
      engine: { type: ['string', 'null'], enum: [...ENGINES, null] }, why: { type: ['string', 'null'], maxLength: 300 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const conversationId = id(o, 'conversationId');
    const callId = optText(o, 'callId', { max: 64 });
    const engine = oneOf(o, 'engine', ENGINES);
    const why = text(o, 'why', { max: 300 }).trim() || 'no reason given'; // one line (text() refuses line breaks)
    const call = { callId: callId ?? '', conversationId };
    // the line's reason is the runtime's own, never the device's text: what it saw fail in this call, else why its offer cannot run now
    const seen = lastFailure(ctx.services, call, engine);
    let offer;
    try { offer = seen ? undefined : voice(ctx).engines().engines.find((one) => one.id === engine); } catch { /* no accounts to ask */ }
    const line = fallbackLine(engine, 'talker', seen ? shownWhy(seen) : offer && !offer.available ? offer.why : undefined);
    voiceFailed(ctx.services, 'call live voice missed', call, engine, why, { device: callDevice(ctx).name });
    // the connect's own fallback may have put this very line into the call already
    if (!recordNow(ctx.services, call)?.lines.some((one) => one.text === line)) voice(ctx).note(call, line);
    return { line };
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
