// Owner 20.12.2026: the call transcript names who spoke each line. Three ways in: the voice session's label for a heard
// turn (events.speaker, openai.ts asks it beside its answer, no extra model runs); the voice's tool
// rename_speaker(placeholder, name) once a "Speaker 2" said who they are; and, where the voice can do neither (GPT-Live),
// a hearing model of the plan asked beside it (turn-speakers.ts, mic-turns.ts). All land on the call's stored lines as
// meta.call.speaker (chats.setCallSpeaker); a rename also holds for labels that arrive later (renames per call).
// Owns: which stored line gets which label. Never: asking the model (openai.ts) or the label's form (shared/voice/speaker.ts).

import type { CallLineMeta } from '../../../shared/model/call.ts';
import type { CallLiveState } from '../../../shared/model/call-live.ts';
import type { Message } from '../../../shared/model/chat.ts';
import { cleanSpeakerName, isPlaceholder, renamedLines, resolvedSpeaker } from '../../../shared/voice/speaker.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { CallLive, LiveEntry } from './hub.ts';

type Chats = Pick<RuntimeServices, 'chats'>;

/** How far back a label looks for its line: a heard turn is labelled within seconds. */
const LABEL_LOOKBACK = 40;
/** How far back a rename reaches: the call's lines of the last hours. */
const RENAME_LOOKBACK = 2_000;

interface Book { renames: Map<string, string>; labels: string[] }
/** callId → its renames and the labels given so far; only the newest calls matter. */
const books = new Map<string, Book>();
function book(callId: string): Book {
  let found = books.get(callId);
  if (!found) {
    found = { renames: new Map(), labels: [] };
    books.set(callId, found);
    if (books.size > 32) books.delete(books.keys().next().value!);
  }
  return found;
}

/** The labels this call's lines carry so far, oldest first (what the voice is told, speakersNote). */
export function speakersOf(callId: string): readonly string[] {
  return books.get(callId)?.labels ?? [];
}

function remember(b: Book, label: string): boolean {
  if (b.labels.some((known) => known.toLowerCase() === label.toLowerCase())) return false;
  b.labels.push(label);
  return true;
}

const callOf = (message: Message): CallLineMeta | undefined => message.meta?.call as CallLineMeta | undefined;
const norm = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

/** The call's person lines (not the agents'), newest last. */
function personLines(s: Chats, conversationId: string, callId: string, limit: number): Message[] {
  let rows: Message[] = [];
  try { rows = s.chats.messages(conversationId, { limit }); } catch { return []; }
  return rows.filter((m) => m.kind === 'text' && m.authorKind !== 'agent' && callOf(m)?.id === callId);
}

/**
 * The voice named who spoke the turn it heard as `heard`: the newest line of the call holding those words gets the label.
 * `was`: the placeholder this name replaces – every line with it is renamed first. Returns whether a new label came up (the
 * voice is then told the labels so far).
 */
export function labelHeard(s: Chats, conversationId: string, callId: string, heard: string, label: string, was?: string): { line?: string; added: boolean } {
  const b = book(callId);
  const clean = cleanSpeakerName(label);
  if (!clean || !s.chats.setCallSpeaker) return { added: false };
  let added = false;
  if (was && isPlaceholder(was) && !isPlaceholder(clean)) { renameSpeaker(s, conversationId, callId, was, clean); added = true; }
  const name = resolvedSpeaker(clean, b.renames);
  const words = norm(heard);
  // the newest line with these words: an utterance that went on (utterance.ts) holds them inside its longer body
  const line = words ? personLines(s, conversationId, callId, LABEL_LOOKBACK).reverse().find((m) => norm(m.body).includes(words)) : undefined;
  if (!line) return { added };
  if (callOf(line)?.speaker !== name) {
    try { s.chats.setCallSpeaker(line.id, name); } catch { return { added }; }
  }
  return { line: line.id, added: remember(b, name) || added };
}

/** The label of a line known by its id (turn-speakers.ts) and when it was said, and its place among the call's labels. */
export function labelLine(s: Chats, callId: string, messageId: string | undefined, label: string, said?: { from: number; to: number }): void {
  const clean = cleanSpeakerName(label);
  if (!clean) return;
  remember(book(callId), clean);
  if (messageId) { try { s.chats.setCallSpeaker?.(messageId, clean, said); } catch { /* the line went */ } }
}

/**
 * rename_speaker: a placeholder ("Speaker 2") becomes the name it turned out to be, on every stored line of the call and for
 * every label that comes in later. Returns how many lines changed.
 */
export function renameSpeaker(s: Chats, conversationId: string, callId: string, placeholder: string, name: string): number {
  const from = cleanSpeakerName(placeholder);
  const to = cleanSpeakerName(name);
  if (!from || !to || from.toLowerCase() === to.toLowerCase() || !s.chats.setCallSpeaker) return 0;
  const b = book(callId);
  b.renames.set(from.toLowerCase(), to);
  const at = b.labels.findIndex((label) => label.toLowerCase() === from.toLowerCase());
  if (at >= 0) b.labels.splice(at, 1);
  remember(b, to);
  const lines = personLines(s, conversationId, callId, RENAME_LOOKBACK).map((m) => ({ id: m.id, speaker: callOf(m)?.speaker }));
  let changed = 0;
  for (const line of renamedLines(lines, from, to)) {
    try { s.chats.setCallSpeaker(line.id, to); changed++; } catch { /* the line went */ }
  }
  return changed;
}

/** What the voice is told of the voices so far, so its rename_speaker names a placeholder it gave. */
export function speakersNote(labels: readonly string[]): string {
  const placeholders = labels.filter(isPlaceholder);
  if (!labels.length) return '';
  return `Voices heard in this call so far: ${labels.join(', ')}.${placeholders.length ? ` When one of ${placeholders.join(', ')} says or is called by their name, I call rename_speaker with that placeholder and the name.` : ''}`;
}

/**
 * Who is in the call, by name (Owner 20.12.2026: the names go in as a section of their own beside the voice's text, never in
 * its place – voice-context.ts 'people'; a change of people comes as the 'participants' inform, followParticipants). A voice not
 * known by name is "Speaker N" until it is. `shows`: who shows a screen or camera and which agent sees it (22.12.2026); `sight`:
 * whether the voice gets those videos itself, and has proven that it sees them (voice-sight.ts).
 */
export function participantsText(people: readonly string[], agents: readonly string[], shows: readonly string[] = [], sight?: CallLiveState['voiceVideo']): string {
  const clean = (names: readonly string[]) => [...new Set(names.map((name) => name.replace(/\s+/g, ' ').trim()).filter(Boolean))].map((name) => name.slice(0, 80)).slice(0, 20);
  const humans = clean(people);
  const ais = clean(agents);
  if (!humans.length && !ais.length) return '';
  return [
    '## Who is in this call',
    humans.length ? `People: ${humans.join(', ')}.` : '',
    ais.length ? `Agents: ${ais.join(', ')}.` : '',
    shows.length ? `Show a video: ${shows.join(', ')}. ${SIGHT[sight ?? 'none']} "Stop looking" is not the "Stop" that ends my talking: they still see until my full turn has ended it.` : '',
    'More people may speak through one microphone than are listed. A voice whose name is not known yet is "Speaker 1", "Speaker 2" …; once that person says their name or is addressed by it, that name is theirs.',
  ].filter(Boolean).join('\n');
}

const HAND_OVER = 'I hand over each time. Then I say only that I am looking, in their language ("Let me look."; asked to stop looking, "Okay."), and stay silent until the answer comes. No yes or no before it, also not to "Do you see my screen?": I do not know yet whether the video is there or what it shows, and could only make something up; then I say what it says and no more. What it leaves out I do not know: asked for that, I hand over again and never say it is not there.';
/** How the voice deals with a video. 'sent': only the words in the picture tell whether it reaches the voice – asked for a view it may not have, a voice guesses (22.12.2026). */
const SIGHT = {
  none: `My voice sees none of it, my full turns do: whose video to look at, every question about it, and also to stop looking, ${HAND_OVER}`,
  sent: `My full turns see it. The picture may reach my voice too: then two words stand large at its top edge. Asked about a video, I say those two words first and answer from the picture; when I do not read them there, no picture reached me, and I hand the question over. Whose video to look at, and also to stop looking, ${HAND_OVER}`,
  seen: `I see the picture myself: asked what it shows, I answer from it at once, without the words at its top edge. What I cannot make out there, whose video to look at, and also to stop looking, ${HAND_OVER}`,
};

const showing = (state: Pick<CallLiveState, 'shares'>, person: string): string[] => (state.shares ?? [])
  .map((share) => `${share.person ? share.name : person} (${share.kind}${share.seenBy ? `, seen by ${share.seenBy.join(' and ')}` : ''})`);

/** The call's participants now: the people in it (else the person whose call it is), the agents in it and who shows what. */
export function callParticipants(state: Pick<CallLiveState, 'people' | 'agents' | 'shares' | 'voiceVideo'>, person: string): string {
  const people = state.people.filter((one) => one.state === 'in').map((one) => one.name);
  return participantsText(people.length ? people : [person], state.agents.filter((agent) => agent.role === 'in').map((agent) => agent.name), showing(state, person), state.voiceVideo);
}

/** Only who is in the call, for the model that tells the voices apart: how the voice deals with a video is not for it. */
export function callNames(state: Pick<CallLiveState, 'people' | 'agents'>, person: string): string {
  return callParticipants({ people: state.people, agents: state.agents }, person);
}

/**
 * The people of a call or what they show changed: each of its voices hears the new list beside its text (inform 'participants', never a new
 * system text – owner 20.12.2026). A role change already sends the whole brief (live-wiring.ts roles). Returns the off switch.
 */
export function followParticipants(hub: Pick<CallLive, 'onChange' | 'entry' | 'person'>): () => void {
  const seen = new WeakMap<LiveEntry, string>();
  return hub.onChange((state) => {
    const entry = hub.entry(state.callId);
    if (!entry) return;
    const people = JSON.stringify([state.people.filter((one) => one.state === 'in').map((one) => one.name), showing(state, hub.person()), state.voiceVideo]);
    const before = seen.get(entry);
    seen.set(entry, people);
    if (before === undefined || before === people) return; // the voice's brief at its start holds the first list
    const text = callParticipants(state, hub.person());
    if (text) for (const session of entry.voices.values()) { try { session.inform(text, 'participants'); } catch { /* a closed voice */ } }
  });
}

/** Tests: forget the calls' renames and labels. */
export function resetSpeakers(): void {
  books.clear();
}
