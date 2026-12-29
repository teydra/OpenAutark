// RPC handlers: what a device shows in its call (shared/model/call-share.ts). calls.share says it – the state is the
// call's leg (calls/call-log.ts share) –, calls.videos what it receives from the others (calls/live/seen.ts), and
// calls.lookFrame answers a look (calls/call-look.ts); calls.voiceVideo says that the live voice gets the chosen ones too
// (calls/live/voice-sight.ts). The device is the
// connection's (calls.ts callDevice), never a parameter, so no device answers for another.
// Owns: the param checks. Never: stores or logs a picture, or decides who may look (tools/builtin/call-look.ts).

import { WorkforceError } from '../../../shared/errors.ts';
import { CALL_VIDEOS_MAX, LOOK_FRAME_CHARS, LOOK_FRAMES_MAX, SEEN_MAX, type CallVideo, type LookFrame, type VoiceVideo } from '../../../shared/model/call-share.ts';
import { answerFrames } from '../../calls/call-look.ts';
import { liveOf } from '../../calls/live/live-wiring.ts';
import { receives } from '../../calls/live/seen.ts';
import { voiceVideo } from '../../calls/live/voice-sight.ts';
import { callLogOf } from '../../calls/wiring.ts';
import { input, num, oneOf, optBool, optText, text } from '../params.ts';
import type { HandlerTable } from '../table.ts';
import { callDevice } from './calls.ts';

const KINDS = ['screen', 'camera'] as const;
const SHARING = [...KINDS, 'both'] as const;

function frame(raw: unknown): LookFrame {
  const o = input(raw);
  return {
    mime: text(o, 'mime', { max: 40 }),
    dataBase64: text(o, 'dataBase64', { max: LOOK_FRAME_CHARS }),
    width: num(o, 'width', { min: 1, max: 10_000 }),
    height: num(o, 'height', { min: 1, max: 10_000 }),
    at: num(o, 'at', { min: 0 }),
    ...(optBool(o, 'cut') ? { cut: true } : {}),
    ...(o['kind'] === undefined ? {} : { kind: oneOf(o, 'kind', KINDS) }),
    ...(Array.isArray(o['drawn']) ? { drawn: o['drawn'].slice(0, SEEN_MAX).filter((one): one is number => Number.isInteger(one)) } : {}),
  };
}

function video(raw: unknown): CallVideo {
  const o = input(raw);
  const name = optText(o, 'name', { max: 120 })?.replace(/\s+/g, ' ').trim().slice(0, 60);
  return { from: text(o, 'from', { max: 200 }), kind: oneOf(o, 'kind', KINDS), ...(name ? { name } : {}) };
}

export function register(table: HandlerTable): void {
  table.add('calls.share', { agent: 'open', params: {
    type: 'object',
    description: 'What this device shows in its call (screen, camera, both, null: nothing). It ends when the device leaves the call; nothing is sent until an agent looks.',
    properties: { callId: { type: 'string', maxLength: 64 }, kind: { type: ['string', 'null'], enum: [...SHARING, null] } },
    required: ['callId'], additionalProperties: false,
  } }, (params, ctx) => {
    const device = callDevice(ctx);
    const o = input(params);
    const kind = o['kind'] === undefined || o['kind'] === null ? null : oneOf(o, 'kind', SHARING);
    const log = callLogOf(ctx.services);
    if (!log) throw new WorkforceError('unavailable', 'Calls are not available in this runtime.');
    const callId = text(o, 'callId', { max: 64 });
    log.share(callId, device.key, kind);
    liveOf(ctx.services)?.shown(callId);
    return { device: device.key };
  });
  table.add('calls.videos', { agent: 'open', params: {
    type: 'object',
    description: 'The videos this device receives from the others in its call, the whole list each time; an agent in the call can choose to see them.',
    properties: {
      callId: { type: 'string', maxLength: 64 },
      videos: {
        type: 'array', maxItems: CALL_VIDEOS_MAX,
        items: {
          type: 'object',
          properties: { from: { type: 'string', maxLength: 200 }, kind: { type: 'string', enum: [...KINDS] }, name: { type: 'string', maxLength: 120 } },
          required: ['from', 'kind'], additionalProperties: false,
        },
      },
    },
    required: ['callId', 'videos'], additionalProperties: false,
  } }, (params, ctx) => {
    const device = callDevice(ctx);
    const o = input(params);
    const callId = text(o, 'callId', { max: 64 });
    const live = liveOf(ctx.services);
    const entry = live?.hub.entry(callId);
    if (entry) receives(entry, device.key, (o['videos'] as unknown[]).map(video));
    live?.shown(callId);
    return { device: device.key };
  });
  table.add('calls.voiceVideo', { agent: 'open', params: {
    type: 'object',
    description: 'This window sends the call\'s live voice the videos an agent chose (videos: how many are in the picture, 0: no longer; check: the words in it; changed: it has just become another picture; sent: what left).',
    properties: {
      callId: { type: 'string', maxLength: 64 }, revision: { type: 'string', maxLength: 40 }, videos: { type: 'integer', minimum: 0, maximum: SEEN_MAX }, check: { type: 'string', maxLength: 40 }, changed: { type: 'boolean' },
      width: { type: 'integer', minimum: 1, maximum: 10_000 }, height: { type: 'integer', minimum: 1, maximum: 10_000 },
      sent: { type: 'object', properties: { frames: { type: 'integer' }, keyframes: { type: 'integer' }, kB: { type: 'integer' }, codec: { type: 'string', maxLength: 120 } }, required: ['frames', 'keyframes', 'kB', 'codec'], additionalProperties: false },
    },
    required: ['callId', 'videos'], additionalProperties: false,
  } }, (params, ctx) => {
    const device = callDevice(ctx);
    const o = input(params);
    const live = liveOf(ctx.services);
    const entry = live?.hub.entry(text(o, 'callId', { max: 64 }));
    if (!live || !entry || !entry.state.media.holder.endsWith(`/device:${device.key}`)) return { taken: false };
    const size = o['width'] === undefined ? {} : { width: num(o, 'width', { min: 1 }), height: num(o, 'height', { min: 1 }) };
    voiceVideo(live.hub, entry, { revision: optText(o, 'revision', { max: 40 }), videos: num(o, 'videos', { min: 0 }), check: optText(o, 'check', { max: 40 }), ...(optBool(o, 'changed') ? { changed: true } : {}), ...size, ...(o['sent'] ? { sent: o['sent'] as VoiceVideo['sent'] } : {}) });
    return { taken: true };
  });
  table.add('calls.lookFrame', { agent: 'open', params: {
    type: 'object',
    description: 'The pictures a calls.look event asked this device for (JPEG or PNG as base64).',
    properties: {
      requestId: { type: 'integer', minimum: 1 },
      frames: {
        type: 'array', maxItems: LOOK_FRAMES_MAX,
        items: {
          type: 'object',
          properties: { mime: { type: 'string', maxLength: 40 }, dataBase64: { type: 'string', maxLength: LOOK_FRAME_CHARS }, width: { type: 'integer' }, height: { type: 'integer' }, at: { type: 'number' }, cut: { type: 'boolean' }, drawn: { type: 'array', maxItems: SEEN_MAX, items: { type: 'integer' } }, kind: { type: 'string', enum: [...KINDS] } },
          required: ['mime', 'dataBase64', 'width', 'height', 'at'], additionalProperties: false,
        },
      },
    },
    required: ['requestId', 'frames'], additionalProperties: false,
  } }, (params, ctx) => {
    const device = callDevice(ctx);
    const o = input(params);
    const frames = (o['frames'] as unknown[]).map(frame);
    return { taken: answerFrames(ctx.services, num(o, 'requestId', { min: 1 }), device.key, frames) };
  });
}
