// Consent is a person's own action, valid only while this very connection
// and device have the sound in a matching company room.
// Owns: RPC checks and revocation. Never: transcription or inviting anyone.

import { WorkforceError } from '../../../shared/errors.ts';
import { callHolder, callState, type CallDevice } from '../../../shared/model/call.ts';
import { soundLeg } from '../../../shared/model/call-audio.ts';
import { useValue, USE_OFF } from '../../../shared/model/models-uses.ts';
import { roomMatching } from '../../../shared/model/room-topics.ts';
import type { SpeechOptIn } from '../../../shared/model/room-speech.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { callRecordOf, joinOf, ownerPersonId } from '../../calls/call-row.ts';
import { liveOf } from '../../calls/live/live-wiring.ts';
import type { RoomSpeech } from '../../calls/topics/speech-line.ts';
import { allowSpeech, confirmSpeech } from '../../calls/topics/speech.ts';
import { callLogOf } from '../../calls/wiring.ts';
import { whileHere } from '../../devices/removed-here.ts';
import { isPersonClick } from '../../security/rpc-guard.ts';
import { checkChatTarget } from '../chat-target.ts';
import { bad, fileId, id, input, oneOf, onlyKeys, text } from '../params.ts';
import { mayCall } from '../ring-device.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

type Deliver = (s: RuntimeServices, line: RoomSpeech) => void;

function listen(ctx: HandlerContext, device: CallDevice, opt: SpeechOptIn, deliver: Deliver): boolean {
  const { services: s, signal: connection } = ctx;
  const { personId } = device;
  if (!personId) return false;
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
      const chat = s.chats.get(conversationId);
      if (!chat || chat.chatRef !== chatRef || !roomMatching(chat)) return;
      const row = callRecordOf(s, conversationId, callId);
      if (!row || callState(row, s.clock.now()) !== 'running' || soundLeg(row, personId) !== holder
        || row.stays?.[holder] !== stay || !callLogOf(s)?.live(conversationId, callId, device.key)) return;
      const entry = hub?.entry(callId);
      if (entry && (entry.closing || entry.state.conversationId !== conversationId)) return;
      // A joined device with its own sound is not heard by the holder's ear.
      if (entry?.session && entry.state.media.holder === holder) {
        // No unordered socket completions, no Audio Port or mixed room track.
        const engine = entry.state.voice?.engine;
        if (entry.state.media.leg === 'device' && entry.session.transport === 'webrtc'
          && (engine === 'codex-live' || engine === 'gpt-live')) return entry.session;
        return;
      }
      return useValue(s.settings.get().routing, 'stt') === USE_OFF ? undefined : 'dictation';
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
  table.add('calls.roomSpeech', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'Share new spoken turns for topic invitations in this room, stop, or confirm a take after the echo check.',
    properties: {
      conversationId: { type: 'string', maxLength: 128 },
      callId: { type: 'string', maxLength: 64 },
      chatRef: { type: 'string', maxLength: 128 },
      action: { type: 'string', enum: ['allow', 'stop', 'final'] },
      ticket: { type: 'string', maxLength: 64 },
      fileId: { type: 'string', maxLength: 64 },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    if (!ctx.follow || !ctx.secure || !isPersonClick(ctx.scope)) {
      throw new WorkforceError('forbidden', 'Only your own connected call can share speech.');
    }
    const o = input(params);
    const action = oneOf(o, 'action', ['allow', 'stop', 'final'] as const);
    onlyKeys(o, ['conversationId', 'callId', 'action', 'ticket', ...(action === 'allow' ? ['chatRef'] : action === 'final' ? ['fileId'] : [])]);
    const ticket = text(o, 'ticket', { max: 64 });
    if (!/^[a-zA-Z0-9_-]{12,64}$/.test(ticket)) bad('ticket', 'a new consent id');
    const opt: SpeechOptIn = { conversationId: id(o, 'conversationId'), callId: text(o, 'callId', { max: 64 }), ticket, action };
    if (action === 'allow') {
      opt.chatRef = text(o, 'chatRef', { max: 128 });
      return { active: listen(ctx, callDevice(ctx), opt, deliver) };
    }
    if (action === 'final') opt.fileId = fileId(o);
    return { active: confirmSpeech(ctx.signal, opt) };
  });
}
