// RPC handlers: what a device shows in its call (shared/model/call-share.ts). calls.share says it – the state is the
// call's leg (calls/call-log.ts share) – and calls.lookFrame answers a look (calls/call-look.ts). The device is the
// connection's (calls.ts callDevice), never a parameter, so no device answers for another.
// Owns: the param checks. Never: stores or logs a picture, or decides who may look (tools/builtin/call-look.ts).

import { WorkforceError } from '../../../shared/errors.ts';
import { LOOK_FRAME_CHARS, LOOK_FRAMES_MAX, type LookFrame } from '../../../shared/model/call-share.ts';
import { answerFrames } from '../../calls/call-look.ts';
import { liveOf } from '../../calls/live/live-wiring.ts';
import { callLogOf } from '../../calls/wiring.ts';
import { input, num, oneOf, optBool, text } from '../params.ts';
import type { HandlerTable } from '../table.ts';
import { callDevice } from './calls.ts';

const KINDS = ['screen', 'camera'] as const;

function frame(raw: unknown): LookFrame {
  const o = input(raw);
  return {
    mime: text(o, 'mime', { max: 40 }),
    dataBase64: text(o, 'dataBase64', { max: LOOK_FRAME_CHARS }),
    width: num(o, 'width', { min: 1, max: 10_000 }),
    height: num(o, 'height', { min: 1, max: 10_000 }),
    at: num(o, 'at', { min: 0 }),
    ...(optBool(o, 'cut') ? { cut: true } : {}),
  };
}

export function register(table: HandlerTable): void {
  table.add('calls.share', { agent: 'open', params: {
    type: 'object',
    description: 'What this device shows in its call (screen, camera, null: nothing). It ends when the device leaves the call; nothing is sent until an agent looks.',
    properties: { callId: { type: 'string', maxLength: 64 }, kind: { type: ['string', 'null'], enum: [...KINDS, null] } },
    required: ['callId'], additionalProperties: false,
  } }, (params, ctx) => {
    const device = callDevice(ctx);
    const o = input(params);
    const kind = o['kind'] === undefined || o['kind'] === null ? null : oneOf(o, 'kind', KINDS);
    const log = callLogOf(ctx.services);
    if (!log) throw new WorkforceError('unavailable', 'Calls are not available in this runtime.');
    const callId = text(o, 'callId', { max: 64 });
    log.share(callId, device.key, kind);
    liveOf(ctx.services)?.shown(callId);
    return { device: device.key };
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
          properties: { mime: { type: 'string', maxLength: 40 }, dataBase64: { type: 'string', maxLength: LOOK_FRAME_CHARS }, width: { type: 'integer' }, height: { type: 'integer' }, at: { type: 'number' }, cut: { type: 'boolean' } },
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
