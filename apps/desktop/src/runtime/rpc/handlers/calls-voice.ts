// Calls rebuilt (workspace DESIGN.md 07.12.2026 §6, package P4): the RPC methods of a call's voice engine and the Audio
// Port – calls.engines (the offers and Auto's pick), calls.voiceOffer (a device's SDP offer for its running call → the
// provider's answer; the runtime creates the provider call with its own credential), calls.voiceEvents (the device relays
// its data channel when the runtime has no sideband), calls.audioPort (address; the token only to this PC's owner
// connection – the desktop window and wf –, never to a phone; rotate makes a new one). Shapes in shared/model/call-live.ts.
// Registered from handlers/index.ts.
// Owns: those methods' params and scope. Never: provider protocol or tokens (runtime/calls/voice).

import { WorkforceError } from '../../../shared/errors.ts';
import { audioPortInfo } from '../../calls/audio-port/wiring.ts';
import { voiceCallsOf } from '../../calls/voice/wiring.ts';
import { id, input, optBool, text } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';
import { callDevice } from './calls.ts';

const MAX_SDP = 20_000;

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
    description: 'A WebRTC engine: this device\'s SDP offer for its running call → the provider\'s answer SDP. renew: a fresh offer for its mute voice (autark.voice_renew) – the call and its voice go on.',
    properties: { callId: { type: ['string', 'null'], maxLength: 64 }, sdp: { type: ['string', 'null'], maxLength: MAX_SDP }, renew: { type: ['boolean', 'null'] } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    const callId = text(o, 'callId', { max: 64 });
    const sdp = text(o, 'sdp', { max: MAX_SDP });
    if (!sdp.startsWith('v=0')) throw new WorkforceError('bad_request', 'Invalid parameter sdp: expected an SDP offer.', { details: { param: 'sdp' } });
    const answer = await voice(ctx).connect(callId, callDevice(ctx).key, sdp, optBool(o, 'renew') === true ? { renew: true } : {});
    return { sdp: answer.sdp };
  });
  table.add('calls.voiceEvents', { agent: 'person', params: {
    type: 'object',
    description: 'Fallback when the runtime has no sideband: the provider\'s data-channel events, relayed by the device that holds the call.',
    properties: { callId: { type: ['string', 'null'], maxLength: 64 }, events: { type: ['array', 'null'], maxItems: 200 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const events = Array.isArray(o.events) ? o.events : [];
    voice(ctx).relayed(text(o, 'callId', { max: 64 }), callDevice(ctx).key, events);
    return { ok: true as const };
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
