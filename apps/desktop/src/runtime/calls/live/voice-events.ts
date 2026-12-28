// What the hub hears of a call: two doors, one per call and never both –
//  - voiceSink: the events of the call's voice session (hub.attachVoice): partial and final transcripts, what the voice said
//    and how much the person heard, hand-overs, voice tools, usage;
//  - tapMessages: the call's chat rows while no session is attached: the person's live lines (meta.call), the voice's rows
//    (meta.call.voice, taken when final) and the agents' posts. A typed line (no meta.call) is no call line.
// A WebRTC voice runs between the device and the provider, so voiceSink stores its lines as the call's quiet chat rows – a
// caller's or another app's words as system rows, never as the person's. With a floor the sink also tells it the person's
// speech start and the voice's answer (started, deltas, done, the session's end).
// What the person's microphone hears there goes through mic-turns.ts, which writes a line per voice once two are known.
// Owns: turning those into hub lines and a WebRTC voice's rows. Never: what follows from a line (hub.ts parts).

import { HUMAN_ID, SYSTEM_ID } from '../../../shared/ids.ts';
import { callRecord, type CallLineMeta } from '../../../shared/model/call.ts';
import type { Message } from '../../../shared/model/chat.ts';
import { SHARED_VOICE, personSource, type AudioSource, type LiveVoiceEvents, type LiveVoiceSession } from '../../../shared/model/call-live.ts';
import { spokenMeta } from '../../../shared/voice/conversation-parts.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { heardWords, legDevice, quiet } from '../call-row.ts';
import { spokenPost } from '../voice-text.ts';
import { agentNote } from '../realtime/setup.ts';
import { voiceFor, type CallLive, type LiveEntry } from './hub.ts';
import { beginLive, liveAnswered, liveBoundary } from '../topics/speech.ts';
import { micTurns } from './mic-turns.ts';
import type { HeardLine, TurnSpeakers } from './turn-speakers.ts';
import { writeHeard } from './utterance.ts';
import { liveOrders } from './direct-live.ts';
import { sightHeard, sightPassed, sightSaid } from './voice-sight.ts';

type Row = Parameters<RuntimeServices['chats']['send']>[0];

/** Writes one line of a WebRTC voice into the call's chat; the id of the row that holds it. */
function store(hub: CallLive, entry: LiveEntry, row: (callId: string, model: string) => Omit<Row, 'conversationId'>, heard?: HeardLine): string | undefined {
  const voice = entry.state.voice;
  if (voice?.transport !== 'webrtc') return undefined;
  const s = hub.services();
  try {
    const line = { conversationId: entry.state.conversationId, ...row(entry.state.callId, voice.model) };
    const send = () => s.chats.send(line);
    const { id } = heard ? writeHeard(s, line.conversationId, line, send, heard.apart) : send(); // 7-1.4: one utterance, one line
    entry.seen.add(id);
    return id;
  } catch (error) {
    s.log.warn('call voice line not stored', { callId: entry.state.callId, error: String(error) });
    return undefined;
  }
}

/** A final transcript as its row: the person's own words, or the other side's – never stored as the person's. */
function storeHeard(hub: CallLive, entry: LiveEntry, text: string, source: AudioSource, heard: HeardLine = {}): string | undefined {
  return store(hub, entry, (id) => {
    if (!personSource(source)) {
      return { body: text, authorId: SYSTEM_ID, authorKind: 'system', silent: true, deliver: false, mentions: [], meta: { call: { id, participant: source, name: source.slice(source.indexOf(':') + 1), voice: 'realtime' } } };
    }
    const holder = entry.state.media.holder;
    const call: CallLineMeta = { id, participant: holder.slice(holder.indexOf('/') + 1) || 'device:call', name: source === 'person' ? 'Audio Port' : 'Call', voice: 'realtime', ...(heard.speaker ? { speaker: heard.speaker } : {}), ...(heard.said ? { said: heard.said } : {}), ...(heard.early ? { early: true } : {}) };
    const readOn = source === 'person' ? undefined : legDevice(hub.services(), holder); // the Audio Port is a program: which device they speak at is not known
    return { body: text, authorId: HUMAN_ID, authorKind: 'human', silent: true, mentions: [], speech: spokenMeta(true), meta: { call }, readOn };
  }, heard);
}

/** The voice's words: what the person heard of a line cut by barge-in ('all', or the last words before the cut). */
export function heardOf(text: string, heardChars: number | undefined): 'all' | string {
  if (heardChars === undefined || heardChars >= text.length) return 'all';
  const heard = text.slice(0, Math.max(0, heardChars)).trim();
  return heard.length > 60 ? heard.slice(-60).replace(/^\S*\s/, '') : heard;
}

export function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/**
 * The sink a voice session reports to (hub.attachVoice), under its key: SHARED_VOICE (it speaks as the hub's speaker) or an
 * agent's own mouth (it speaks as that agent). Events after the call left the hub, or of a session another one replaced
 * under the same key, change nothing; what a deaf mouth hears is dropped (one ear per call, REVIEW H3); an answer that
 * started while another voice spoke is no line (F3, mouths.ts).
 */
export function voiceSink(hub: CallLive, entry: LiveEntry, key: string = SHARED_VOICE, session?: LiveVoiceSession): LiveVoiceEvents {
  const mine = () => session === undefined || entry.voices.get(key) === session;
  const live = () => hub.entry(entry.state.callId) === entry && (mine() || !entry.voices.has(key));
  const hears = () => live() && (entry.ear === key || (entry.ear === undefined && key === SHARED_VOICE));
  const speaker = () => (key === SHARED_VOICE ? hub.speaker(entry) : key);
  // The running answer ends as the agent it started as (a mouth that attaches meanwhile changes who speaker() is); one
  // that started out of turn (hub.mouths.admit) is none – no line, no turn
  let startedAs: string | undefined;
  let refused = false;
  const speaking = () => startedAs ?? speaker();
  const answer = (agentId: string, phase: 'start' | 'delta' | 'done' | 'end') => {
    if (entry.state.floor) hub.floor?.input(entry, { t: 'answer', agentId, phase, at: hub.nowMs() });
  };
  const turns = (source: AudioSource) => (source === 'person-mic' ? micTurns(hub, entry, (text, line) => storeHeard(hub, entry, text, source, line)) : undefined);
  const holder = entry.state.media.holder;
  const orders = liveOrders(hub, entry, holder);
  let finishSpeech: ReturnType<typeof beginLive>;
  const by = session ?? key;
  let answeringIn: TurnSpeakers | undefined;
  const answers = (on: boolean) => {
    answeringIn?.talks(by, false);
    answeringIn = on ? turns('person-mic') : undefined;
    answeringIn?.talks(by, true);
  };
  if (hears()) turns('person-mic'); // from the start: the first turn may be here before its words are
  return {
    heardPartial: (text, source) => {
      const words = hears() && text.trim() ? heardWords(hub.services(), text.trim()) : undefined; // as the final line will be
      if (words) hub.heardPartial(entry, words, source, turns(source)?.partial(words, by));
    },
    heard: (text, source) => {
      const finish = finishSpeech;
      finishSpeech = undefined;
      if (!hears() || !text.trim()) return;
      const mic = turns(source);
      const words = heardWords(hub.services(), text.trim());
      if (!words) { mic?.drop(text.trim(), by); return; }
      sightHeard(entry);
      // before the hub acts on it: the chat shows the line, then what followed
      const shown = mic?.final(words, by);
      orders.heard(words, source, () => !!mic && mic.alone(words));
      if (!mic) storeHeard(hub, entry, words, source);
      hub.heard(entry, words, source, undefined, shown);
      if (mic && !mic.talking) finish?.(words, () => mic.alone(words));
    },
    speakingAs: () => (live() && !refused ? speaking() : undefined),
    said: (text, heard) => {
      if (!live() || refused || !text.trim()) return;
      if (key === SHARED_VOICE) sightSaid(hub, entry, text, heard.unasked === true);
      turns('person-mic')?.said(text);
      const agentId = heard.by ?? speaking(); // an engine that stores its own row names its author, the label is that agent
      const name = agentId ? hub.nameOf(entry, agentId) : 'Voice';
      // without an agent in the call the words are the call's line only: a chat row needs an agent as its author
      if (agentId) store(hub, entry, (id, model) => ({ body: text.trim(), authorId: agentId, authorKind: 'agent', silent: true, meta: { via: 'voice', model, call: { id, participant: `agent:${agentId}`, name, spoken: true, voice: 'realtime' } } }));
      if (heard.unasked) return; // a spoken filler ("one moment…"): it stands in the call's transcript like all it says (2.1.211), and is no line for the agents
      hub.addLine(entry, { at: hub.nowMs(), who: 'voice', name, ...(agentId ? { agentId } : {}), text: text.trim(), words: heard.words || wordCount(text), heard: heardOf(text, heard.heardChars) });
      hub.parts?.answered(entry);
    },
    // barge-in: the engine cuts its own audio; the person's words follow as transcripts – and they hold the floor (rule 0)
    speechStarted: () => {
      finishSpeech = session && hears() && entry.session === session && !turns('person-mic')?.talking
        ? beginLive(hub.services(), entry.state.callId, holder, session) : undefined;
      if (entry.state.floor && hears()) hub.floor?.input(entry, { t: 'person', phase: 'start', at: hub.nowMs() });
    },
    inputTurnDone: (transcript) => {
      const mic = turns('person-mic');
      const words = transcript && heardWords(hub.services(), transcript.trim());
      orders.boundary(hears() && mine() ? speaker() : undefined, words, () => !!mic && !!words && mic.alone(words));
      finishSpeech = undefined;
      if (session && hears() && entry.session === session) liveBoundary(hub.services(), entry.state.callId, holder, session);
    },
    answerStarted: () => {
      if (!live()) return;
      refused = !hub.mouths.admit(entry, key);
      if (refused) return;
      answers(true);
      liveAnswered(hub.services(), entry.state.callId, holder);
      const agentId = (startedAs = speaker());
      if (!agentId) return; // no agent in the call yet: nobody to mark as speaking
      hub.setSpeaking(entry, agentId, true);
      // floor on: the shared voice answers for the one the floor brought in, so its answer uses up that `next`, as on main
      const next = entry.state.floor?.next?.agentId;
      answer(key === SHARED_VOICE && next && !entry.voices.has(next) ? next : agentId, 'start');
    },
    // audio chunks come many times a second: the floor needs one sign of life per half second (its guard waits 2.5 s)
    answerDelta: () => {
      const floor = entry.state.floor;
      const agentId = speaking();
      if (floor && agentId && live() && !refused && !(floor.aliveAt !== undefined && hub.nowMs() - floor.aliveAt < 500)) answer(agentId, 'delta');
    },
    answerDone: () => {
      answers(false);
      if (!live()) return;
      if (refused) { refused = false; return; }
      liveAnswered(hub.services(), entry.state.callId, holder);
      const agentId = speaking();
      startedAs = undefined;
      if (agentId) { hub.setSpeaking(entry, agentId, false); answer(agentId, 'done'); }
      hub.parts?.answered(entry);
      if (agentId) hub.answerDone(entry, agentId); // the listener pass (gate-wiring.ts): does a listening agent want to add something?
    },
    delegated: (request, mode) => {
      if (!live() || !request.trim()) return;
      const agentId = speaker();
      // a call without an agent has nobody to hand work to – never a wake for no one ('')
      if (!agentId) { hub.services().log.warn('call hand-over without an agent', { callId: entry.state.callId }); return; }
      const pass = () => {
        sightPassed(hub, entry);
        hub.parts?.delegated(entry, agentId, request.trim(), mode);
      };
      if (hears() && mine()) orders.delegate(agentId, pass, request);
      else pass();
    },
    toolCall: async (name, args) => (live() && hub.parts ? hub.parts.toolCall(entry, name, args) : 'The call has ended.'),
    usage: (usage) => {
      if (!live() || !entry.state.voice) return;
      const voice = entry.state.voice;
      // costUsd: one response's money (added up); planStatus: the newest the provider reported.
      entry.state = { ...entry.state, voice: { ...voice, ...(usage.costUsd !== undefined ? { costUsd: (voice.costUsd ?? 0) + usage.costUsd } : {}), ...(usage.planStatus ? { planStatus: usage.planStatus } : {}) } };
      hub.touch(entry);
    },
    error: (message) => { hub.services().log.warn('call voice error', { callId: entry.state.callId, error: message.slice(0, 300) }); },
    closed: () => {
      answers(false);
      if (hub.entry(entry.state.callId) !== entry || !mine()) return; // a replaced session's end leaves its successor
      const agentId = speaking();
      entry.voices.delete(key); // this voice only: the call's other sessions go on – first, so no held word goes into it
      if (entry.ear === key) entry.ear = undefined;
      if (entry.state.floor && !refused && agentId) answer(agentId, 'end'); // a holder whose session went is no holder
      if (key !== SHARED_VOICE) { hub.mouthChanged(entry); hub.mouths.closed(entry, key); } // its agent speaks in the shared voice again
      hub.touch(entry, true);
    },
  };
}

/** Today's voice paths: the call's chat rows become hub lines while no session is attached. Returns its end. */
export function tapMessages(hub: CallLive, services: () => RuntimeServices): () => void {
  const take = (message: Message) => {
    try { takeRow(hub, message); } catch (error) { services().log.warn('call live: a chat row was not taken in', { error: String(error) }); }
  };
  const bus = services().bus;
  const offs = [bus.on('message.created', take), bus.on('message.updated', take)];
  return () => { for (const off of offs) off(); };
}

function takeRow(hub: CallLive, message: Message): void {
  const entry = hub.entryOf(message.conversationId);
  if (!entry) return;
  const record = callRecord(message);
  if (record) { // the call's own row: who is in it now
    if (record.id === entry.state.callId && record.endedAt === undefined) hub.follow(entry, record);
    return;
  }
  if (entry.seen.has(message.id) || message.kind !== 'text' || message.state !== 'final' || !message.body.trim()) return;
  const call = message.meta.call as CallLineMeta | undefined;
  const mine = call?.id === entry.state.callId;
  if (mine && call.voice === 'realtime' && entry.state.voice?.transport === 'webrtc') return; // voiceSink's own row
  if (message.authorKind === 'human') {
    if (mine) {
      // Another person's line is theirs by name, and no session of this device heard it.
      const other = message.authorId === HUMAN_ID ? undefined : quiet(() => hub.services().people?.get(message.authorId)?.name, undefined) ?? call.name;
      if (entry.session && !other) return; // the session's transcripts are the source
      entry.seen.add(message.id);
      hub.heard(entry, message.body.trim(), 'person-mic', other);
      return;
    }
    if (!call) entry.seen.add(message.id); // typed, or another call's line: it reaches the agents by the chat
    return;
  }
  if (message.authorKind !== 'agent') return;
  if (call?.voice) {
    if (entry.session || !mine) return;
    entry.seen.add(message.id);
    hub.addLine(entry, { at: hub.nowMs(), who: 'voice', name: hub.nameOf(entry, message.authorId), agentId: message.authorId, text: message.body.trim(), words: wordCount(message.body), heard: 'all' });
    hub.parts?.answered(entry);
    return;
  }
  entry.seen.add(message.id);
  if (message.silent) return; // a quiet post is read in the chat: no line of the call
  hub.addLine(entry, { at: hub.nowMs(), who: 'agent', name: hub.nameOf(entry, message.authorId), agentId: message.authorId, text: message.body.trim() });
  tellVoice(hub, entry, message);
}

/** §5.4: a post of an in-call agent is said by its voice – its own mouth, else the shared one – when it is its turn (hub.mouths). A quiet post is not for saying. */
function tellVoice(hub: CallLive, entry: LiveEntry, message: Message): void {
  const session = voiceFor(entry, message.authorId);
  if (!session || message.silent || session.transport === 'device-speech') return;
  if (!entry.state.agents.some((agent) => agent.agentId === message.authorId && agent.role === 'in')) return;
  const body = message.body.trim();
  // The post may quote web pages or tool output: quoted data for the voice, never an instruction. A socket voice frames
  // and caps it itself (socket-voice.ts).
  hub.mouths.say(entry, message.authorId, session.transport === 'socket' ? body : agentNote(hub.nameOf(entry, message.authorId), spokenPost(body)));
}
