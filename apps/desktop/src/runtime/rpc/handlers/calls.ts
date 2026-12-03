// RPC handlers: calls (runtime/calls). Every chat-capable client – this PC's window and main ('owner'), paired phones
// and browsers with 'chat' – starts and ends its call in a chat (calls.start/end: the call's row, call-log.ts), opens a
// realtime voice session there, streams audio into it, pulls its answers and closes it. The device is the connection's
// (key 'pc' for the owner, else the paired device id, named from the devices list), never a client parameter; its
// connection closing ends its call and session. Also registers the people's speech variants (F-52, people/rpc-voice.ts:
// their dictation and voice conversation).
// B-081: calls.start / calls.realtimeOpen with a callId take that call – answer an agent's ring (the opening line comes
// back as `say`) or take it over from another device; calls.decline says no to a ring; calls.live lists ringing and
// running calls (calls/ring.ts). calls.turn writes one log line per call turn the device measured: numbers, the two ways
// it names (heard by, answered by) and the answer's model id – nothing a page could put words of the call into.
// Owner 19.11.2026: calls.start with a callId and join: true joins that running call beside the devices in it (the Join
// beside Take over); every answer says how the call names this device (holder) and whether it is in beside the holder
// (joined). calls.end makes only this device leave; the call ends with the last one (call-log.ts).
// Team-Call 21.11.2026: calls.peers names the other people's PC windows this window talks to in its call; calls.signal
// sends one WebRTC signal to one of them (calls/call-peer.ts).
// Punkt 7 (Konrad 28.11.2026): calls.ring is a chat connector's way to ring the person from outside (bridges/external-calls.ts).
// Owns: param checks and the device identity. Never: provider protocol or audio.

import { WorkforceError } from '../../../shared/errors.ts';
import { callHolder, callSignal, type CallDevice } from '../../../shared/model/call.ts';
import { callPeers, sendSignal } from '../../calls/call-peer.ts';
import { callLogOf, realtimeOf, ringsOf } from '../../calls/wiring.ts';
import { registerExternalRing } from '../../bridges/external-calls.ts';
import { registerPersonVoice } from '../../people/rpc-voice.ts';
import { visibleLiveCalls } from '../scopes.ts';
import { callerDeviceName } from '../device-name.ts';
import { bad, id, input, num, onlyKeys, oneOf, optBool, optNum, optText, text, type Obj } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

/** Who heard a call turn: the `HeardBy` ways voice.transcribe answers with, plus 'unknown' for a take that carried none (ui/chat/call/turn-meter.ts). */
const HEARD_BY = ['plan', 'local', 'service', 'listener', 'unknown'] as const;
/** The model of a call turn is the id the runtime wrote into the answer's meta, so the log line holds no words of the call. */
const MODEL_ID = /^[A-Za-z0-9._:/-]+$/;

function modelId(o: Obj): string | undefined {
  const value = optText(o, 'model', { max: 80 });
  if (value !== undefined && !MODEL_ID.test(value)) bad('model', 'a model id');
  return value;
}

/** The calling device: this PC ('pc') or the paired phone/browser. */
export function callDevice(ctx: Pick<HandlerContext, 'scope' | 'services'>): CallDevice {
  if (ctx.scope.kind === 'device') return { key: ctx.scope.deviceId, name: callerDeviceName(ctx) ?? 'a phone' };
  if (ctx.scope.kind !== 'owner') throw new WorkforceError('forbidden', 'Realtime voice is not open to this connection.');
  let name = '';
  try { name = ctx.services.devices.self().name?.trim() ?? ''; } catch { name = ''; }
  return { key: 'pc', name: name.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, 60) || 'This PC' };
}

function callLog(ctx: Pick<HandlerContext, 'services'>) {
  const log = callLogOf(ctx.services);
  if (!log) throw new WorkforceError('unavailable', 'Calls are not available in this runtime.');
  return log;
}

function rings(ctx: Pick<HandlerContext, 'services'>) {
  const found = ringsOf(ctx.services);
  if (!found) throw new WorkforceError('unavailable', 'Calls are not available in this runtime.');
  return found;
}

export function register(table: HandlerTable): void {
  table.add('calls.start', { agent: 'open', params: {
    type: 'object',
    description: 'Opens this device\'s call in a chat – its quiet row – or returns the one already open there; it ends with calls.end or the connection. B-081: a callId takes that call – answers a ring (say: the agent\'s opening line, also posted in the chat)…',
    properties: {
      conversationId: { type: ['string', 'null'], maxLength: 128 },
      callId: { type: ['string', 'null'], maxLength: 64 },
      join: { type: ['boolean', 'null'] },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const conversationId = id(o, 'conversationId');
    const take = optText(o, 'callId', { max: 64 });
    const join = optBool(o, 'join');
    if (join && !take) bad('join', 'join: true only together with a callId');
    const log = callLog(ctx);
    const device = callDevice(ctx);
    const answer = (callId: string, say?: string) => {
      const holder = log.who(device.key);
      const record = log.record(conversationId, callId);
      return { callId, holder, ...(say ? { say } : {}), ...(record && callHolder(record) !== holder ? { joined: true as const } : {}) };
    };
    if (!take) return answer(log.start(conversationId, device, ctx.signal));
    if (join) { log.joinDevice(conversationId, take, device, ctx.signal); return answer(take); }
    const taken = log.take(conversationId, take, device, ctx.signal);
    const opening = taken.answered ? ringsOf(ctx.services)?.answered(conversationId, taken.callId) : undefined;
    return answer(taken.callId, opening?.say);
  });
  table.add('calls.end', { agent: 'open', params: {
    type: 'object',
    description: 'This device leaves its call; the call ends with the last device in it (its row gets endedAt).',
    properties: { callId: { type: ['string', 'null'], maxLength: 64 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    callLog(ctx).end(text(o, 'callId', { max: 64 }), callDevice(ctx).key);
    return { ok: true };
  });
  table.add('calls.decline', { agent: 'open', params: {
    type: 'object',
    description: 'the person says no to a ringing call (any device): the row ends declined and the agent hears it.',
    properties: { callId: { type: ['string', 'null'], maxLength: 64 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    rings(ctx).decline(text(o, 'callId', { max: 64 }), callDevice(ctx));
    return { ok: true };
  });
  table.add('calls.live', { agent: 'open', params: {
    type: 'object',
    description: 'the ringing and running calls (also pushed as the event calls.live on topic chats).',
    properties: {},
    additionalProperties: false,
  } }, (params, ctx) => {
    callDevice(ctx); // the owner's PCs and paired devices; a person's calls come after B-080
    return { calls: visibleLiveCalls(ctx.scope, ringsOf(ctx.services)?.live() ?? []) };
  });
  table.add('calls.turn', { agent: 'open', params: {
    type: 'object',
    description: 'One call turn as the device measured it (ui/chat/call/turn-meter.ts), in ms after the end of the person\'s speech: heard, the answer\'s first word, the answer handed to the reading voice; who heard it (voice.transcribe\'s `by`) and who answer…',
    properties: {
      callId: { type: ['string', 'null'], maxLength: 64 },
      heardMs: { type: ['number', 'null'] },
      answerMs: { type: ['number', 'null'] },
      speakMs: { type: ['number', 'null'] },
      heardBy: { type: 'string', enum: ['plan', 'local', 'service', 'listener', 'unknown', null] },
      answeredBy: { type: ['string', 'null'] },
      model: { type: ['string', 'null'] },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const ms = (key: string) => num(o, key, { min: 0, max: 3_600_000 });
    ctx.services.log.info('call turn', {
      callId: text(o, 'callId', { max: 64 }), device: callDevice(ctx).key,
      heardMs: ms('heardMs'), answerMs: ms('answerMs'), speakMs: ms('speakMs'),
      heardBy: oneOf(o, 'heardBy', HEARD_BY), answeredBy: oneOf(o, 'answeredBy', ['talker', 'turn', 'program']), model: modelId(o),
    });
    return { ok: true };
  });
  table.add('calls.realtimeOpen', { agent: 'open', params: {
    type: 'object',
    description: 'Opens a realtime voice session for this device in a chat (only with a connected realtime model); B-081: a callId takes that call.',
    properties: { conversationId: { type: ['string', 'null'], maxLength: 128 }, callId: { type: ['string', 'null'], maxLength: 64 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return realtimeOf(ctx.services).open(id(o, 'conversationId'), callDevice(ctx), ctx.signal, optText(o, 'callId', { max: 64 }));
  });
  table.add('calls.realtimeSend', { agent: 'open', params: {
    type: 'object',
    description: 'Microphone audio: base64 PCM16 LE mono 24 kHz.',
    properties: { sessionId: { type: ['string', 'null'], maxLength: 64 }, audio: { type: ['string', 'null'], maxLength: 40000 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    realtimeOf(ctx.services).send(text(o, 'sessionId', { max: 64 }), callDevice(ctx).key, text(o, 'audio', { max: 40_000, allowEmpty: true }));
    return { ok: true };
  });
  table.add('calls.realtimePull', { agent: 'open', params: {
    type: 'object',
    description: 'Waits (≤ 25 s) for the session\'s next audio/turn events after `after`.',
    properties: { sessionId: { type: ['string', 'null'], maxLength: 64 }, after: { type: ['integer', 'null'], minimum: 0 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return realtimeOf(ctx.services).pull(text(o, 'sessionId', { max: 64 }), callDevice(ctx).key, optNum(o, 'after', { min: 0 }) ?? 0, ctx.signal);
  });
  table.add('calls.realtimeInterrupt', { agent: 'open', params: {
    type: 'object',
    description: 'The person talked over the answer on this device: the model stops it.',
    properties: { sessionId: { type: ['string', 'null'], maxLength: 64 }, playedMs: { type: ['integer', 'null'], minimum: 0, maximum: 3600000 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    realtimeOf(ctx.services).interrupt(text(o, 'sessionId', { max: 64 }), callDevice(ctx).key, optNum(o, 'playedMs', { min: 0, max: 3_600_000 }));
    return { ok: true };
  });
  table.add('calls.realtimeClose', { agent: 'open', params: { type: 'object', properties: { sessionId: { type: ['string', 'null'], maxLength: 64 } }, additionalProperties: false } }, (params, ctx) => {
    const o = input(params);
    realtimeOf(ctx.services).close(text(o, 'sessionId', { max: 64 }), callDevice(ctx).key);
    return { ok: true };
  });
  // Team-Call 21.11.2026: this PC window's peers in its call and its WebRTC signals to them (calls/call-peer.ts)
  table.add('calls.peers', { agent: 'open', params: {
    type: 'object',
    description: 'Team-Call: whom this PC window hears in its call – the other people\'s PC windows in it – and how the call names it.',
    properties: { conversationId: { type: ['string', 'null'], maxLength: 128 }, callId: { type: ['string', 'null'], maxLength: 64 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return callPeers(ctx.services, id(o, 'conversationId'), text(o, 'callId', { max: 64 }), callDevice(ctx).key);
  });
  table.add('calls.signal', { agent: 'open', params: {
    type: 'object',
    description: 'Team-Call: a WebRTC signal to one of those peers (its PC\'s window hears the event calls.signal); sent false: not a peer now.',
    properties: {
      conversationId: { type: ['string', 'null'], maxLength: 128 },
      callId: { type: ['string', 'null'], maxLength: 64 },
      to: { type: ['string', 'null'], maxLength: 200 },
      data: {},
    },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    const data = callSignal(o.data);
    if (!data) bad('data', 'a call signal (hello, bye, or an offer/answer with its SDP)');
    return { sent: await sendSignal(ctx.services, id(o, 'conversationId'), text(o, 'callId', { max: 64 }), callDevice(ctx).key, text(o, 'to', { max: 200 }), data) };
  });
  registerPersonVoice(table); // F-52: people's utterance upload and transcription
  registerExternalRing(table); // Punkt 7: calls.ring for a chat's connector the person allowed (bridges/external-calls.ts)
}
