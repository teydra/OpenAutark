// RPC handlers: calls (runtime/calls). Every chat-capable client – this PC's window and main ('owner'), paired phones
// and browsers with 'chat' – starts and ends its call in a chat (calls.start/end: the call's row, call-log.ts), opens a
// realtime voice session there, streams audio into it, pulls its answers and closes it. The device is the connection's
// (key 'pc' for the owner, else the paired device id, named from the devices list), never a client parameter; its
// connection closing ends its call and session. Also registers the people's speech variants (F-52, people/rpc-voice.ts:
// their dictation and voice conversation).
// B-081: calls.start / calls.realtimeOpen with a callId come into that call (call-log.ts attach) – answer an agent's ring
// (the opening line comes back as `say`), take the person's own call from their other device, or join it beside its
// devices (call-attach.ts decides – 3.1.182: no "Move call here", the join is the way); calls.decline says no to a ring;
// calls.live lists ringing and running calls (calls/ring.ts) with their roster. calls.turn writes one log line per call turn the device measured: numbers, the two ways
// it names (heard by, answered by) and the answer's model id – nothing a page could put words of the call into.
// Owner 19.11.2026: calls.start with a callId joins that running call beside the devices in it (`join: true` says so
// outright; since calls v3 it is the default, since 3.1.182 it changes nothing); every answer says how the call names this device (holder) and whether it is in beside the holder
// (joined). calls.end makes only this device leave; the call ends with the last one (call-log.ts).
// Team-Call 21.11.2026: calls.peers names whom this device talks to in its call (the other people's PC windows; in a
// meeting room every joined leg, phones too); calls.signal sends one WebRTC signal to exactly one of them (calls/call-peer.ts).
// Calls rebuilt (DESIGN 07.12.2026 §2.3): calls.start's `scope` – chat, pick or system – sets where the call lives (a
// system call and a pick beyond this chat in the standing "Calls" chat) and who is in or listening (calls/live/
// start-scope.ts); an answered ring starts with its agents in. The answer carries the live state (`live`, whose
// conversationId says where the call lives) and the engine offer (`voice`, P4).
// Calls v3 (08.12.2026): the device carries the person the connection proves (CallDevice.personId – the PC's owner for its
// window and its paired devices; an agent's `wf` or the launch token is no call leg), checked before anything else. The way
// in is call-log.ts start/attach, which hold membership and the chat's running call (call-door.ts): join by default, answer
// a ring, take the call for the holder's own person. `join` and `takeover` (an older page's Move call here) are accepted
// and change nothing: the person's own join takes the call anyway. They can go (params and these checks) once no page older
// than 0.3.48 is left – the PCs' pages update with their runtime, the phones' pages with the PC they connect to.
// Owns: param checks and the device identity. Never: provider protocol or audio.

import { WorkforceError } from '../../../shared/errors.ts';
import { callHolder, callSignal, type CallDevice } from '../../../shared/model/call.ts';
import type { CallLiveState, CallScope, VoiceEngineId } from '../../../shared/model/call-live.ts';
import type { ClientScope } from '../../../shared/api/protocol.ts';
import { autoCall } from '../../calls/auto-target.ts';
import { callMeansJoin, soundOnOther } from '../../calls/call-attach.ts';
import { callPeers, sendSignal } from '../../calls/call-peer.ts';
import { ownerPersonId } from '../../calls/call-row.ts';
import { spokenCommand } from '../../calls/spoken-command.ts';
import { saidAfter } from '../../calls/spoken-after.ts';
import { afterModel, nameModel, spokenModel, type ReadSpoken } from '../../calls/spoken-model.ts';
import { isNamed } from '../../calls/spoken-name.ts';
import { STAY_MAX, stayIn } from '../../calls/stay.ts';
import { callHub } from '../../calls/live/hub-of.ts';
import { ringColleague } from '../../calls/live/ring-person.ts';
import { configureCall, ringRoles, startPlace } from '../../calls/live/start-scope.ts';
import { relayLogin } from '../../calls/relay/relay-wiring.ts';
import { voiceOffer, voiceReached } from '../../calls/voice/wiring.ts';
import { callLogOf, realtimeOf, recordingsOf, ringsOf } from '../../calls/wiring.ts';
import { whileHere } from '../../devices/removed-here.ts';
import { registerPersonVoice } from '../../people/rpc-voice.ts';
import { isPersonScope } from '../../security/rpc-guard.ts';
import { liveForDevice } from '../ring-device.ts';
import { callSignalKey } from '../call-signal.ts';
import { callerDeviceName } from '../device-name.ts';
import { base64Length, decodeBase64 } from '../uploads.ts';
import { bad, id, input, num, oneOf, optBool, optNum, optText, text, type Obj } from '../params.ts';
import { readerDevice } from '../actor.ts';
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

const VOICE_ENGINES: readonly VoiceEngineId[] = ['codex-live', 'gpt-live', 'gpt-realtime', 'gemini-live'];

/** Calls rebuilt §2.3: whom the call reaches – chat (default), pick {members}, system. */
function callScope(o: Obj): CallScope | undefined {
  const raw = o['scope'];
  if (raw === undefined || raw === null) return undefined;
  const scope = input(raw);
  const kind = oneOf(scope, 'kind', ['chat', 'pick', 'system'] as const);
  if (kind !== 'pick') return { kind };
  const members = scope['members'];
  if (!Array.isArray(members) || members.length === 0 || members.length > 40 || !members.every((m) => typeof m === 'string' && m.length > 0 && m.length <= 128)) bad('scope', 'pick: members, 1–40 ids');
  return { kind, members: members as string[] };
}

/** The key of the call leg a connection is: its paired device's id, 'pc' for this PC's own window, nothing for anyone else. */
export const callLegKey = (scope: ClientScope): string | undefined => !isPersonScope(scope) ? undefined : scope.kind === 'device' ? scope.deviceId : 'pc';

/** Connections whose page said that it shows when a meeting is recorded (calls.showsRecording). Only the page knows: it can be older than this PC. */
const drawsSign = new WeakSet<AbortSignal>();

/**
 * The calling device: this PC ('pc') or the paired phone/browser, with the person the connection proves (the PC's owner –
 * its paired devices are theirs). An agent's own `wf` and the launch token of runtime.json name nobody: no call leg.
 */
export function callDevice(ctx: Pick<HandlerContext, 'scope' | 'services'> & { signal?: AbortSignal }): CallDevice {
  if (!isPersonScope(ctx.scope)) throw new WorkforceError('forbidden', 'Calls are open to the person\'s own window and devices; an agent joins a call with call.ring.');
  const personId = ownerPersonId(ctx.services), signs = ctx.signal && drawsSign.has(ctx.signal) ? { signs: true as const } : {};
  if (ctx.scope.kind === 'device') return { key: ctx.scope.deviceId, name: callerDeviceName(ctx) ?? 'a phone', personId, ...signs };
  let name = '';
  try { name = ctx.services.devices.self().name?.trim() ?? ''; } catch { name = ''; }
  return { key: 'pc', name: name.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, 60) || 'This PC', personId, ...signs };
}

function requireCallSignalKey(scope: ClientScope): string {
  const key = callSignalKey(scope);
  if (!key) throw new WorkforceError('forbidden', 'Call signaling is only for the desktop window and securely connected paired devices.');
  return key;
}

function callLog(ctx: Pick<HandlerContext, 'services'>) {
  const log = callLogOf(ctx.services);
  if (!log) throw new WorkforceError('unavailable', 'Calls are not available in this runtime.');
  return log;
}

/**
 * C38: the recordings, for the person's own window or device in the call. Owner 20.12.2026: a phone records too – its page
 * mixes what it hears as the PC's window does and sends it here, so the recording is made and kept on this PC (recording.ts
 * ends it when the phone falls silent). An agent's connection or a guest's is no call leg (callDevice).
 */
function recordings(ctx: Pick<HandlerContext, 'scope' | 'services'>) {
  const device = callDevice(ctx);
  const found = recordingsOf(ctx.services);
  if (!found) throw new WorkforceError('unavailable', 'Calls are not available in this runtime.');
  return { device, found };
}
/** One piece of a recording's sound: a few seconds, so this is far more than one ever holds. */
const SOUND_PIECE = base64Length(2 * 1024 * 1024);

function rings(ctx: Pick<HandlerContext, 'services'>) {
  const found = ringsOf(ctx.services);
  if (!found) throw new WorkforceError('unavailable', 'Calls are not available in this runtime.');
  return found;
}

export function register(table: HandlerTable): void {
  table.add('calls.start', { agent: 'open', params: {
    type: 'object',
    description: 'Opens this device\'s call in a chat – its quiet row – or returns the one already open there; it ends with calls.end or the connection. A callId (or the chat\'s running call) is joined: a ring is answered (say: the agent\'s opening line), the person\'s own call on another device comes here with its voice and that device stays in quiet (mic off, no playback, its screen or camera still shown), anyone else joins beside its devices with their own sound; their second device brings the person\'s sound over only with this explicit join – handoff false joins it quiet. join and takeover are older flags and change nothing.',
    properties: {
      conversationId: { type: ['string', 'null'], maxLength: 128 },
      callId: { type: ['string', 'null'], maxLength: 64 },
      join: { type: ['boolean', 'null'] },
      takeover: { type: ['boolean', 'null'] },
      handoff: { type: ['boolean', 'null'] },
      there: { type: ['boolean', 'null'], description: 'With a callId that rings: answer it only on the PC that rang – while that PC is reachable another PC refuses (conflict, details.rang = that PC), so the phone\'s page can move there. Absent: answered here.' },
      scope: { type: ['object', 'null'] },
      engine: { type: ['string', 'null'], enum: [...VOICE_ENGINES, null] },
      stay: { type: ['string', 'null'], maxLength: STAY_MAX, description: 'This device\'s stay in the call: a new id for each Join, said again by its spoken lines and by calls.end.' },
    },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    const device = { ...callDevice(ctx), ...stayIn(o['stay']) };
    const requested = id(o, 'conversationId');
    let take = optText(o, 'callId', { max: 64 });
    const there = optBool(o, 'there') === true;
    optBool(o, 'join'); optBool(o, 'takeover'); // older pages' flags: checked, no meaning (3.1.182)
    const handoff = optBool(o, 'handoff'); // Meetings 10.12.2026: false joins a person's second device without taking its sound (the one explicit action is Join, absent or true)

    const scope = callScope(o);
    const engine = o['engine'] === undefined || o['engine'] === null ? undefined : oneOf(o, 'engine', VOICE_ENGINES);
    const log = callLog(ctx);
    const hub = callHub(ctx.services);
    // Calls rebuilt §2.3: a system call and a pick beyond this chat live in the standing "Calls" chat – only with the live
    // hub, which tells the device where (live.conversationId); without it every call is today's call in this chat.
    const place = !take && hub ? startPlace(ctx.services, requested, scope) : { conversationId: requested, scope: 'chat' as const, people: [] as string[] };
    const conversationId = place.conversationId;
    const answer = (callId: string, say?: string, live?: CallLiveState) => {
      const holder = log.who(device.key);
      const record = log.record(conversationId, callId);
      const voice = voiceOffer(ctx.services, engine);
      return {
        callId, holder, ...(say ? { say } : {}), ...(record && callHolder(record) !== holder ? { joined: true as const, ...(soundOnOther(record, device, holder) ? { own: true as const } : {}) } : {}),
        ...(live ?? hub?.state(callId) ? { live: live ?? hub!.state(callId)! } : {}), ...(voice ? { voice } : {}),
      };
    };
    if (!take) {
      let opened = false;
      const callId = log.start(conversationId, device, ctx.signal, undefined, { opened: () => { opened = true; }, handoff: handoff !== false });
      if (opened) {
        const live = place.scope === 'chat' ? undefined : configureCall(hub, callId, place, ctx.services.log);
        for (const person of place.people) {
          const state = hub?.state(callId);
          if (state) await ringColleague(ctx.services, state, state.lead, person, 'The person calls you into a call', { byPerson: true }).catch(() => undefined);
        }
        return answer(callId, undefined, live);
      }
      // The chat's running call: this device is in it, its roles stay. 8.1.22: out of a PC that is out of reach it brings the call
      // back like a Join – it only heard "you are in", so the button did nothing.
      const { clock, devices } = ctx.services;
      if (handoff === false || !callMeansJoin(log.record(conversationId, callId), clock.now(), device, log.who(device.key), (pc) => devices.online(pc))) return answer(callId);
      take = callId;
    }
    // call-log.ts attachKind decides: answer a ring, take the person's own call (their other device stays in, quiet), or join
    // beside another person's devices.
    if (handoff !== false) {
      await voiceReached(ctx.services, log.record(conversationId, take), device); // 8.1.22: the voice there ends with the take, so first the way to a new one
      if (ctx.signal?.aborted) throw new WorkforceError('unavailable', 'The connection closed before the call moved.');
    }
    const attached = log.attach(conversationId, take, device, { signal: ctx.signal, handoff: handoff !== false, ...(there ? { there } : {}) });
    if (attached.kind === 'join') return answer(attached.callId);
    const taken = attached.taken!;
    if (taken.answered) ctx.services.log.info('call answered here', { callId: taken.callId, device: device.key }); // 21.1.69: the Accept arrived on this PC
    const opening = taken.answered ? ringsOf(ctx.services)?.answered(conversationId, taken.callId) : undefined;
    const ringed = taken.answered ? ringRoles(taken.record) : undefined;
    const live = ringed ? configureCall(hub, taken.callId, { scope: 'chat', ...ringed }, ctx.services.log) : undefined;
    return answer(taken.callId, opening?.say, live);
  });
  // CEO 15.12.2026 (#83): the bubble's Auto call – the chat the spoken words pick, the words posted there (calls/auto-target.ts).
  table.add('calls.auto', { agent: 'person', params: {
    type: 'object',
    description: 'The bubble\'s Auto call: the chat the spoken words pick (an agent, a group, a meeting room), the words posted there as the person\'s quiet line, except in a room; null when nothing is picked (the device asks back or calls the chat it shows).',
    properties: { words: { type: ['string', 'null'], maxLength: 4000 } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    callDevice(ctx); // the person's own window or device only
    const words = text(input(params), 'words', { max: 4000, multiline: true }).trim();
    if (!words) bad('words', 'the spoken words');
    const running = new Set(callLogOf(ctx.services)?.running().map((call) => call.conversationId) ?? []);
    return (await autoCall(ctx.services, words, ctx.services.chats.list(), running, readerDevice(ctx), whileHere(ctx.services.db))) ?? null;
  });
  // Stanislaus, 22.12.2026: what the words after "Hey Autark" ask for (calls/spoken-command.ts); it only reads, the phone acts.
  table.add('calls.said', { agent: 'person', params: {
    type: 'object',
    description: 'What the words after "Hey Autark" ask for: a chat to call, a meeting to join, a finished request (the end word was said), a note (something to note, to do or to pass on; sent once the person stays quiet), stop, a question back, or more (nothing sure yet, listen on). final: the person has been quiet for long. asked: the question back these words answer, with the text it was about. places: the caller can send to a chat or a task, so the answer names it, and the time of a reminder. unsure: only says whether the words begin with a "Hey Autark" that was written down wrong. doubt: the phone could not make out its name in these words, which start where the take does; the answer says in meant whether they are for it, and names a deed only with a yes. called: the phone knows its name by the sound, but these words, which start where the take does, hold only what a recognizer made of it; it is left out of the answer. locked: anybody may have spoken, so a request or a note that asks for something risky or strange comes with hold and waits for the person. amid: somebody is still speaking, so the words are cut off somewhere and an order may stand in the middle of them. after: the line the phone said before these words, without a new "Hey Autark"; when they do not go on with it, the answer is other. Nothing is started or posted.',
    properties: {
      words: { type: ['string', 'null'], maxLength: 20000 },
      final: { type: ['boolean', 'null'] },
      asked: { type: ['object', 'null'], properties: { action: { type: 'string', enum: ['call', 'join', 'tell'] }, among: { type: 'array', maxItems: 5, items: { type: 'string', maxLength: 128 } }, text: { type: ['string', 'null'], maxLength: 20000 } }, additionalProperties: false },
      places: { type: ['boolean', 'null'] },
      unsure: { type: ['boolean', 'null'] },
      doubt: { type: ['boolean', 'null'] },
      called: { type: ['boolean', 'null'] },
      locked: { type: ['boolean', 'null'] },
      amid: { type: ['boolean', 'null'] },
      after: { type: ['string', 'null'], maxLength: 200 },
    },
    additionalProperties: false,
  } }, async (params, ctx) => {
    callDevice(ctx); // the person's own window or device only
    const o = input(params);
    const words = text(o, 'words', { max: 20_000, multiline: true });
    if (optBool(o, 'unsure')) return { kind: 'named', named: await isNamed(words, nameModel(ctx.services)) };
    const back = o.asked ? input(o.asked) : undefined;
    const about = back?.text ? text(back, 'text', { max: 20_000, multiline: true }) : '';
    const asked = back ? { action: oneOf(back, 'action', ['call', 'join', 'tell'] as const), among: (Array.isArray(back.among) ? back.among : []).filter((entry): entry is string => typeof entry === 'string'), ...(about ? { text: about } : {}) } : undefined;
    const running = new Set(callLogOf(ctx.services)?.running().map((call) => call.conversationId) ?? []);
    const after = optText(o, 'after', { max: 200 });
    const read = (model: ReadSpoken) => spokenCommand(ctx.services, { words, final: optBool(o, 'final') ?? false, places: optBool(o, 'places') ?? false, doubt: optBool(o, 'doubt') ?? false, called: optBool(o, 'called') ?? false, locked: optBool(o, 'locked') ?? false, amid: optBool(o, 'amid') ?? false, ...(asked ? { asked } : {}) }, ctx.services.chats.list(), running, model);
    const model = spokenModel(ctx.services);
    return after ? saidAfter(after, words, afterModel(ctx.services), model, read) : read(model);
  });
  table.add('calls.end', { agent: 'open', params: {
    type: 'object',
    description: 'This device leaves its call; the call ends with the last device in it (its row gets endedAt).',
    properties: { callId: { type: ['string', 'null'], maxLength: 64 }, stay: { type: ['string', 'null'], maxLength: STAY_MAX, description: 'The stay that is over (calls.start); a newer one of this device stays in.' }, dropped: { type: ['boolean', 'null'], description: 'Nobody hung up: the start of this device failed, so it goes out as one whose connection closed.' } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const leave = [text(o, 'callId', { max: 64 }), callDevice(ctx).key, stayIn(o['stay']).stay] as const;
    if (optBool(o, 'dropped')) callLog(ctx).dropStart(...leave); else callLog(ctx).hangUp(...leave);
    return { ok: true };
  });
  table.add('calls.showsRecording', { agent: 'person', params: {
    type: 'object',
    description: 'This page shows when a meeting is recorded; said first on every connection. While someone in a call is on a page that does not say it, nothing is recorded.',
    properties: {},
    additionalProperties: false,
  } }, (_params, ctx) => {
    callDevice(ctx); // the person's own window or device only
    drawsSign.add(ctx.signal);
    callLogOf(ctx.services)?.showsRecording(callDevice(ctx));
    return { ok: true };
  });
  table.add('calls.recordStart', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'Records the call this PC is in, once everyone in it can see that; wish: what the summary should hold.',
    properties: { conversationId: { type: ['string', 'null'], maxLength: 128 }, callId: { type: ['string', 'null'], maxLength: 64 }, wish: { type: ['string', 'null'], maxLength: 2000 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const { device, found } = recordings(ctx);
    return found.start(id(o, 'conversationId'), text(o, 'callId', { max: 64 }), device, optText(o, 'wish', { max: 2000, multiline: true }));
  });
  table.add('calls.recordAudio', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'The next bytes of a recording\'s mixed sound, in order.',
    properties: { id: { type: ['string', 'null'], maxLength: 64 }, data: { type: ['string', 'null'], maxLength: SOUND_PIECE } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    const { device, found } = recordings(ctx);
    await found.audio(text(o, 'id', { max: 64 }), device.key, decodeBase64(text(o, 'data', { max: SOUND_PIECE }), 'data'));
    return { ok: true };
  });
  table.add('calls.recordSpeech', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'The next sound of one person\'s turn in a recording (16 kHz PCM16), at ms into it; done closes the turn.',
    properties: {
      id: { type: ['string', 'null'], maxLength: 64 },
      turn: { type: ['number', 'null'] },
      name: { type: ['string', 'null'], maxLength: 120 },
      at: { type: ['number', 'null'] },
      data: { type: ['string', 'null'], maxLength: SOUND_PIECE },
      done: { type: ['boolean', 'null'] },
    },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const o = input(params);
    const { device, found } = recordings(ctx);
    const data = optText(o, 'data', { max: SOUND_PIECE });
    await found.speech(text(o, 'id', { max: 64 }), device.key, {
      turn: num(o, 'turn', { min: 1, max: 1_000_000 }), name: text(o, 'name', { max: 120 }), at: num(o, 'at', { min: 0, max: 86_400_000 }),
      data: data ? decodeBase64(data, 'data') : new Uint8Array(0), done: optBool(o, 'done') === true,
    });
    return { ok: true };
  });
  table.add('calls.recordStop', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'Ends a recording; its sound, transcript and summary come into the call\'s chat.',
    properties: { id: { type: ['string', 'null'], maxLength: 64 } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    const { device, found } = recordings(ctx);
    await found.stop(text(input(params), 'id', { max: 64 }), device.key);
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
    description: 'the ringing and running calls (also pushed as the event calls.live on topic chats); a running one with its roster (members, display only).',
    properties: {},
    additionalProperties: false,
  } }, (params, ctx) => {
    callDevice(ctx); // the owner's PCs and paired devices; a person's calls come after B-080
    return { calls: liveForDevice(ctx.services, ctx.scope, ringsOf(ctx.services)?.live() ?? []) };
  });
  table.add('calls.turn', { agent: 'open', params: {
    type: 'object',
    description: 'One call turn as the device measured it (ui/chat/call/turn-meter.ts), in ms after the end of the person\'s speech: heard, the answer\'s first word, the answer handed to the reading voice; who heard it (voice.transcribe\'s `by`) and who answer…',
    properties: {
      callId: { type: ['string', 'null'], maxLength: 64 },
      heardMs: { type: ['number', 'null'] },
      answerMs: { type: ['number', 'null'] },
      speakMs: { type: ['number', 'null'] },
      heardBy: { type: 'string', enum: [...HEARD_BY, null] },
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
      heardBy: oneOf(o, 'heardBy', HEARD_BY), answeredBy: oneOf(o, 'answeredBy', ['turn', 'program']), model: modelId(o),
    });
    return { ok: true };
  });
  table.add('calls.realtimeOpen', { agent: 'open', params: {
    type: 'object',
    description: 'Opens a realtime voice session for this device in a chat (only with a connected realtime model); a callId answers its ring or brings the person\'s own call here with its voice; another person\'s voice already running in the call is not replaced. takeover is an older flag and changes nothing.',
    properties: { conversationId: { type: ['string', 'null'], maxLength: 128 }, callId: { type: ['string', 'null'], maxLength: 64 }, takeover: { type: ['boolean', 'null'] }, there: { type: ['boolean', 'null'], description: 'With a callId that rings: answer it only on the PC that rang – as calls.start `there`.' } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const device = callDevice(ctx);
    const o = input(params);
    optBool(o, 'takeover'); // an older page's flag (3.1.182): checked, no meaning
    return realtimeOf(ctx.services).open(id(o, 'conversationId'), device, ctx.signal, optText(o, 'callId', { max: 64 }), optBool(o, 'there') === true);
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
  // Team-Call: the call endpoints this authenticated device can hear, and WebRTC signals to them (calls/call-peer.ts).
  table.add('calls.peers', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'Team-Call: the peers this device hears in its call, and how the call names this device.',
    properties: { conversationId: { type: ['string', 'null'], maxLength: 128 }, callId: { type: ['string', 'null'], maxLength: 64 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return callPeers(ctx.services, id(o, 'conversationId'), text(o, 'callId', { max: 64 }), requireCallSignalKey(ctx.scope), callLog(ctx));
  });
  table.add('calls.relay', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'The login at the relay of the call this device is in (a PC of the company, else the meeting server\'s), for devices with no direct way to each other.',
    properties: { guests: { type: ['array', 'null'], maxItems: 8, items: { type: 'string', maxLength: 40 } } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const { guests } = input(params);
    return relayLogin(ctx.services, requireCallSignalKey(ctx.scope), Array.isArray(guests) ? guests.map(String) : undefined, () => ctx.extras.relay.media());
  });
  table.add('calls.signal', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'Team-Call: a WebRTC signal to one peer (only that endpoint hears calls.signal); sent false: not a peer now.',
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
    return { sent: await sendSignal(ctx.services, id(o, 'conversationId'), text(o, 'callId', { max: 64 }), requireCallSignalKey(ctx.scope), text(o, 'to', { max: 200 }), data, callLog(ctx)) };
  });
  registerPersonVoice(table); // F-52: people's utterance upload and transcription
}
