// Consent is a person's own action, valid only while this very connection
// and device have the sound in a matching company room.
// Owns: RPC checks and revocation. Never: transcription or inviting anyone.

import { pcm16WavHead, WAV_HEADER_BYTES } from '../../../shared/voice/wav.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { callHolder, callState, type CallDevice } from '../../../shared/model/call.ts';
import { soundLeg } from '../../../shared/model/call-audio.ts';
import { useValue, USE_OFF } from '../../../shared/model/models-uses.ts';
import { roomMatching } from '../../../shared/model/room-topics.ts';
import type { SpeechOptIn, SpeechReply } from '../../../shared/model/room-speech.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { callRecordOf, joinOf, ownerPersonId } from '../../calls/call-row.ts';
import { liveOf } from '../../calls/live/live-wiring.ts';
import { severalVoices } from '../../calls/live/mic-turns.ts';
import type { RoomSpeech } from '../../calls/topics/speech-line.ts';
import { allowSpeech, confirmSpeech } from '../../calls/topics/speech.ts';
import { callLogOf } from '../../calls/wiring.ts';
import { whileHere } from '../../devices/removed-here.ts';
import { isPersonClick } from '../../security/rpc-guard.ts';
import { checkChatTarget } from '../chat-target.ts';
import { bad, fileId, id, input, num, oneOf, onlyKeys, optBool, optNum, text } from '../params.ts';
import { mayCall } from '../ring-device.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

const ACTIONS = ['allow', 'stop', 'final', 'here', 'turn'] as const;
const KEYS = { allow: ['chatRef'], stop: [], final: ['fileId'], here: ['mark', 'quiet', 'stamp'], turn: ['epoch', 'wav'] };
const WAV_MAX = 342_000;

/** Only the exact format the microphone writes. No extra chunks, metadata, alternate encodings or trailing bytes. */
function turnAudio(wav: string): Uint8Array {
  const bytes = Buffer.from(wav, 'base64');
  const size = bytes.length - WAV_HEADER_BYTES;
  if (size < 9_600 || size > 256_000 || size % 2 || bytes.toString('base64') !== wav
    || !bytes.subarray(0, WAV_HEADER_BYTES).equals(pcm16WavHead(size, 16_000))) {
    bad('wav', '0.3 to 8 seconds of mono PCM16 WAV at 16 kHz');
  }
  return bytes;
}

type Deliver = (s: RuntimeServices, line: RoomSpeech) => void;

function listen(ctx: HandlerContext, device: CallDevice, opt: SpeechOptIn, deliver: Deliver): SpeechReply {
  const { services: s, signal: connection } = ctx;
  const { personId } = device;
  if (!personId) return { active: false };
  const { conversationId, callId, chatRef } = opt;
  mayCall(ctx, conversationId);
  checkChatTarget(s, conversationId, chatRef);
  const holder = callHolder(joinOf(s, device));
  const stay = callRecordOf(s, conversationId, callId)?.stays?.[holder];
  const here = whileHere(s.db);
  const hub = liveOf(s)?.hub;
  return allowSpeech({
    runtime: s, connection, personId, holder,
    now: () => s.clock.now(),
    source() {
      if (here.aborted || ownerPersonId(s) !== personId) return;
      mayCall(ctx, conversationId);
      const chat = s.chats.get(conversationId);
      if (!chat || chat.chatRef !== chatRef || !roomMatching(chat)) return;
      const row = callRecordOf(s, conversationId, callId);
      if (!row || callState(row, s.clock.now()) !== 'running' || soundLeg(row, personId) !== holder
        || row.stays?.[holder] !== stay || !callLogOf(s)?.live(conversationId, callId, device.key)) return;
      if (hub && severalVoices(hub, callId)) return; // one person cannot allow it for the others, whoever writes the words down
      const entry = hub?.entry(callId);
      if (entry && (entry.closing || entry.state.conversationId !== conversationId)) return;
      // A joined device with its own sound is not heard by the holder's ear.
      if (entry?.session && entry.state.media.holder === holder) {
        // No unordered socket completions, no Audio Port or mixed room track.
        // Only this voice says where a person's turn ends (public gpt-live has lines alone).
        if (entry.state.media.leg === 'device' && entry.session.transport === 'webrtc'
          && entry.state.voice?.engine === 'codex-live') return entry.session;
        return;
      }
      if (useValue(s.settings.get().routing, 'stt') === USE_OFF) return;
      const voice = ctx.extras.voice;
      return !entry?.voices.size && voice.hearRoom && (voice.canHearRoom?.() ?? true) ? 'room' : 'dictation';
    },
    hear(bytes, signal) {
      return ctx.extras.voice.hearRoom!(bytes, signal);
    },
    fresh(fileId, since) {
      const file = s.files.get(fileId);
      return !!file && file.createdAt >= since && file.mime === 'audio/wav';
    },
    watch(check, stop) {
      here.addEventListener('abort', stop, { once: true });
      const off = [
        () => here.removeEventListener('abort', stop),
        s.bus.on('conversation.upserted', ({ id }) => { if (id === conversationId) check(); }),
        s.bus.on('conversation.removed', ({ id }) => { if (id === conversationId) stop(); }),
        s.bus.on('message.updated', (m) => { if (m.conversationId === conversationId && m.kind === 'status') check(); }),
        s.bus.on('message.removed', (m) => { if (m.conversationId === conversationId) check(); }),
        s.bus.on('settings.updated', check),
      ];
      if (hub) off.push(hub.onChange((state) => { if (state.callId === callId) check(); }));
      return off;
    },
    emit(line) { deliver(s, { ...line, text: s.secrets.redact(line.text) }); },
  }, opt);
}

export function registerRoomSpeech(table: HandlerTable, deliver: Deliver, callDevice: (ctx: HandlerContext) => CallDevice): void {
  table.add('calls.roomSpeech', { agent: 'person', secure: true, quick: (params) => (params as { action?: unknown } | null)?.action === 'stop', params: {
    type: 'object',
    description: 'Share new spoken turns for topic invitations in this room, stop, submit a short microphone turn under its turnEpoch, confirm a take after the echo check, or say that this page still shares (here; stamp: the newest reply it has read, mark: the newest sentence it was told of, quiet: its microphone was quiet since the tap).',
    properties: {
      conversationId: { type: 'string', maxLength: 128 },
      callId: { type: 'string', maxLength: 64 },
      chatRef: { type: 'string', maxLength: 128 },
      action: { type: 'string', enum: [...ACTIONS] },
      ticket: { type: 'string', maxLength: 64 },
      fileId: { type: 'string', maxLength: 64 },
      mark: { type: 'integer', minimum: 1 },
      stamp: { type: 'integer', minimum: 1 },
      quiet: { type: 'boolean' },
      epoch: { type: 'integer', minimum: 1 },
      wav: { type: 'string', maxLength: WAV_MAX },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    if (!ctx.follow || !ctx.secure || !isPersonClick(ctx.scope)) {
      throw new WorkforceError('forbidden', 'Only your own connected call can share speech.');
    }
    const o = input(params);
    const action = oneOf(o, 'action', ACTIONS);
    onlyKeys(o, ['conversationId', 'callId', 'action', 'ticket', ...KEYS[action]]);
    const ticket = text(o, 'ticket', { max: 64 });
    if (!/^[a-zA-Z0-9_-]{12,64}$/.test(ticket)) bad('ticket', 'a new consent id');
    const opt: SpeechOptIn = { conversationId: id(o, 'conversationId'), callId: text(o, 'callId', { max: 64 }), ticket, action };
    if (action === 'allow') {
      opt.chatRef = text(o, 'chatRef', { max: 128 });
      return listen(ctx, callDevice(ctx), opt, deliver);
    }
    if (action === 'turn') {
      opt.epoch = num(o, 'epoch', { min: 1, max: Number.MAX_SAFE_INTEGER });
      return confirmSpeech(ctx.signal, opt, turnAudio(text(o, 'wav', { max: WAV_MAX })));
    }
    if (action === 'final') opt.fileId = fileId(o);
    if (action === 'here') Object.assign(opt, { mark: optNum(o, 'mark', { min: 1 }), stamp: optNum(o, 'stamp', { min: 1 }), quiet: optBool(o, 'quiet') });
    return confirmSpeech(ctx.signal, opt);
  });
}
