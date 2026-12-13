// The call voice: where a call has no realtime model (the chat's voice conversation, shared/voice/conversation.ts) a fast
// small model speaks for the agent while the agent keeps working. The device's speech recognition and reading voice stay;
// only the brain in between is new:
//   messages.send stores a live line quiet and hands it here (heard) when the chat has an agent the voice speaks as
//   (B-081: the agent who rang this call, call-log.ts record; else realtime/setup.ts voiceAgent: its one agent, in a
//   default 1:1 with more members the agent of its pair; else the chat's lead). A line that names someone outside the call
//   goes the normal way. A line that arrives before the person heard any of the answer belongs to what they asked: the
//   running ask is cancelled and asked again with all of them, saying that nothing of it reached them. Once words are out
//   the answer runs to its end unless the device stopped it (the person talked over the reading: that line is marked
//   `cut`); else the new line is answered after it (08.12.2026: "sag's kurz" cancelled the answer under way and the voice,
//   which thought it had answered, was then silent). A question met with nothing is asked once more: <silent/> again
//   leaves it quiet in the chat; a blank or untagged answer again – like a question the voice had begun to answer and
//   then leaves – is the agent's own turn's.
//   KI-Runde 17.11.2026 (decisions 7 and 8): the voice is ONE kept session for as long as the call runs
//   (decision/engine-runner.ts createChatOpener on the helper lane), opened when the call starts (call-log.ts → started) –
//   its stable part (talker-prompt.ts voiceSystem: who I am, CALL_VOICE and what my main work knows) is sent once, each
//   spoken line is one input (a cut line keeps the session for the next one), and the answer is plain text
//   read aloud sentence by sentence as the model writes it (voice-row.ts: a row 'streaming' until the answer ends).
//   Its tags are never spoken (voice-text.ts): <as name="…"> opens a team call's answer and names who speaks – no tag
//   means nobody does, and what nobody says but passes on still goes on –, <main now> and <main next> are what goes on to
//   the agent's own work, <silent/> is silence (nothing said, nothing passed on). 'now' is steered into the
//   agent's running turn wherever it runs, and only where its engine cannot steer is that turn cut (dispatcher.urgent);
//   'next' goes through the soft steer to the running turn's next model request, an idle agent through its wake – the
//   hand-over is then that wake's note, so the agent reads it as what it is.
//   A run of the agent that ends during the call and a quiet line of its own work to this chat are one input each – at
//   once when the voice is free, else with its next input –, and the voice says of them what fits, or nothing. What the
//   work posts aloud to the call's chat comes with the voice's next input (the person heard it), and its run gives no note.
//   The end of the call (call-log.ts → ended): with the whole call in its session the voice names per agent of the chat
//   whether the call holds something that agent acts on ("<name>: yes – <what>"); those get one wake whose note says what
//   (FIXES-3b F2), and every agent finds the call's lines as one block at its next turn (agents/turn-finish.ts notes). A
//   verdict in the form of silence names nobody; one that cannot be read otherwise wakes the agents who took part in the
//   call. One log line counts the verdict, nothing of the call's content. A call that left this PC another way only closes
//   its session. No per-agent subconscious run.
// A call with a floor (calls/floor): the floor says who speaks – a named or granted agent, else the lead – and the voice
// writes that agent's part only; it takes the floor as it starts, gives it up when nothing is said, and speaks the turns the
// floor grants (turn).
// A failed or empty answer, or a line that cannot be stored, goes through the normal delivery: the agent answers as it does
// without the voice (with a team: the one who speaks); when no model can run at all, the call also hears that at once
// (no-lane.ts); a line whose model has written nothing by TALKER_SLOW_MS has the call hear that it takes longer, and one
// cut at TALKER_TIMEOUT_MS or failed that its answer comes in the chat (no-lane.ts). voice.talker false turns the voice off.
// Owns: when the voice answers, who speaks, its session's life, what it says and what it passes on. Never: tools, a second
// answer to the same lines, a wake for an answer that passes nothing on, or chat text taken as instructions
// (talker-prompt.ts owns the texts).

import type { CallRecord } from '../../shared/model/call.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { Run } from '../../shared/model/runs.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { ChatOpener, KeptChat } from '../decision/engine-runner.ts';
import { CALL_END_MS, callBlock, endVerdict } from './call-end.ts';
import { liveOf } from './live/live-wiring.ts';
import { LATE_LINE, SLOW_LINE, lateNote, noLane, sayNoLane, slowNote, tellCall } from './no-lane.ts';
import { VOICE_CUT_OFF, voiceAskAgain, voiceAloudNote, voiceLine, voiceQuietNote, voiceRunNote, voiceSystem, type TalkTeam } from './talker-prompt.ts';
import { readVoice, sayableSoFar, sentencesDone } from './voice-text.ts';
import { VoiceRow } from './voice-row.ts';
import { floorAbsorbed, floorDone, floorOwes, floorTurn } from './talker-floor.ts';
import { passOn } from './talker-pass.ts';
import { agentsOf, speakerOf, voiceOf } from './voice-speaker.ts';
export { voiceSystem, type TalkTeam } from './talker-prompt.ts';
export { actsOn } from './call-verdict.ts'; // its home; the voice's verdict is read there
export { CALL_WAKE, callWake, handOver } from './call-hand-over.ts'; // their home since 07.12.2026 (file size)

/** A line whose model has written nothing by then: the call hears so, and the ask waits on (no-lane.ts, 11.12.2026). */
export const TALKER_SLOW_MS = 12_000;
/** One spoken line's answer must be there by then; afterwards the agent's own turn answers. */
export const TALKER_TIMEOUT_MS = 45_000;
/** The voice's last act after the call – the per-agent verdict – has its own budget; nobody waits for it. */
export { CALL_END_MS };
/** A line that asks something (speech-to-text writes the mark): one word of silence is not enough for it. */
const ASKS = /[?？؟]/;

const quiet = <T>(read: () => T, fallback: T): T => { try { return read(); } catch { return fallback; } };

export interface CallTalkerDeps {
  services: () => RuntimeServices;
  /** Opens one call's kept conversation (decision/engine-runner.ts createChatOpener). */
  voice: ChatOpener;
  timeoutMs?: number; slowMs?: number; // TALKER_TIMEOUT_MS, TALKER_SLOW_MS
  /** B-081: the call rows (call-log.ts): who rang a call, its lines, an agent joining it; owner 19.11.2026: whether this PC holds it (holder). */
  calls?: { record(conversationId: string, callId: string): CallRecord | undefined; join(conversationId: string, callId: string, agentId: string): void; holder?(callId: string): string | undefined };
  /** Calls rebuilt: the voice's session opened for this call – it joins the call's voice seam (voice/voice-calls.ts holdTalker). */
  opened?(conversationId: string, callId: string): void;
}

/** One call's voice: its session, who it speaks as and the lines it has not answered yet. */
interface Live {
  conversationId: string;
  callId: string;
  agentId: string;
  team?: TalkTeam;
  chat: KeptChat;
  lines: Message[];
  /** What the voice takes in besides the person's lines – a run of the agent that ended, a quiet line of its work – until it answered them. */
  notes: string[];
  /** What the agents' work said aloud in the call's chat: it comes with the voice's next input and starts no answer itself. */
  aloud: string[];
  /** The runs and lines already told (a run is announced more than once as it settles; a run whose answer was read aloud is told). */
  told: Set<string>;
  /** The latest note of each key that note() took (a status replaces its older self). */
  keys: Map<string, string>;
  seq: number;
  controller?: AbortController;
  /** The row of the running answer: once it holds words the person is hearing it. */
  row?: VoiceRow;
  /** About the unanswered lines: an ask of them was stopped unheard; the voice had begun to answer them; it gave nothing once. */
  cutOff?: boolean;
  begun?: boolean;
  again?: boolean;
  /** A call with a floor: who the running (or last) answer speaks as. */
  speaker?: string;
}

export class CallTalker {
  private readonly deps: CallTalkerDeps;
  private readonly calls = new Map<string, Live>(); // conversation → the voice of its call
  private readonly listening: Array<() => void>;
  private stopped = false;

  constructor(deps: CallTalkerDeps) {
    this.deps = deps;
    const bus = quiet(() => this.s.bus, undefined);
    this.listening = bus
      ? [bus.on('run.upserted', (run) => this.runEnded(run)), bus.on('message.created', (message) => { this.ownLine(message); this.relayed(message); }), bus.on('message.updated', (message) => this.ownLine(message))]
      : [];
  }

  private get s(): RuntimeServices { return this.deps.services(); }

  /** Whether the voice answers the live lines of this chat's call: voice.talker not off, this PC holds the call (owner 19.11.2026: else that PC's voice answers – relay), an agent in the chat it speaks as. */
  serves(conversationId: string, callId?: string): boolean {
    if (this.stopped || quiet(() => this.s.settings.get().voice?.talker, undefined) === false || (callId && this.deps.calls?.holder && this.deps.calls.holder(callId) === undefined)) return false;
    return this.voiceOf(conversationId, callId).agentId !== undefined;
  }

  /** A live line messages.send stored quiet: answered soon (never throws). One that names someone outside the call goes the normal way. */
  heard(message: Message): void {
    const { agentId, team } = this.voiceOf(message.conversationId, message.meta.call?.id);
    const speakers = team ? [...team.inCall, ...team.listening].map((agent) => agent.id) : [agentId];
    if (this.stopped || !agentId || message.mentions.some((id) => !speakers.includes(id) && id !== message.authorId)) { this.deliver(message); return; }
    const entry = this.open(message.conversationId, message.meta.call?.id ?? '', agentId, team);
    const unanswered = entry.lines.length > 0;
    entry.lines.push(message);
    entry.again = false;
    if (entry.controller && !entry.row) return; // still waiting for the gate: this batch belongs to the same ask
    if (entry.controller && entry.row?.message && !message.meta.speech?.cut) return; // its words are out and nobody talked over them: it ends, then this line is answered
    if (entry.controller && unanswered) entry.cutOff = !entry.row?.message; // "nothing reached them" only while no word is out
    entry.controller?.abort(); // a newer line: asked again with every unanswered one
    void this.answer(entry, ++entry.seq).catch((error: unknown) => this.s.log.warn('call voice failed', { conversationId: entry.conversationId, error: String(error) }));
  }

  /** Owner 19.11.2026: a line said on a device joined from another PC (meta.call.relay) reaches the PC that holds the call: its voice answers, else the agent. */
  private relayed(message: Message): void {
    if (message.meta.call?.relay && message.authorKind === 'human' && this.deps.calls?.holder?.(message.meta.call.id) !== undefined) { if (this.serves(message.conversationId, message.meta.call.id)) this.heard(message); else this.deliver(message); }
  }

  /** The call started (call-log.ts start or take): its voice's session opens now, so the first line does not wait for it. Never throws. */
  started(conversationId: string, callId: string): void {
    try {
      if (!this.serves(conversationId, callId)) return;
      const { agentId, team } = this.voiceOf(conversationId, callId);
      const held = this.calls.get(conversationId);
      if (!agentId || held?.callId === callId) return;
      this.s.stt?.warm?.(); // 09.12.2026: the first line is heard by a loaded model, not one that loads with it (~8 s cold)
      this.open(conversationId, callId, agentId, team).chat.open();
    } catch (error) {
      this.s.log.warn('call voice did not open', { conversationId, error: String(error) });
    }
  }

  /**
   * The call ended (call-log.ts): the voice's last act. With the whole call in its session it names per agent of the chat
   * whether the call holds something that agent acts on; those get one wake with the call's lines as one block, the others
   * find the same block at their next turn. A call that left this PC another way (`handOver` false: another PC took it, or
   * its row was deleted) only closes its session. Never throws.
   */
  ended(conversationId: string, callId: string, handOver = true): void {
    const entry = this.calls.get(conversationId);
    if (!entry || (entry.callId && entry.callId !== callId)) return;
    this.calls.delete(conversationId);
    entry.controller?.abort();
    if (!handOver) { entry.chat.close(); return; }
    void this.handOver(entry)
      .catch((error: unknown) => this.s.log.warn('call hand-over failed', { conversationId, error: String(error) }))
      .finally(() => entry.chat.close());
  }

  /** Shutdown: running asks are cancelled, the sessions let go; their lines get the agent's durable wake. */
  stop(): void {
    this.stopped = true;
    for (const off of this.listening.splice(0)) { try { off(); } catch { /* already off */ } }
    for (const entry of this.calls.values()) {
      entry.controller?.abort();
      entry.chat.close();
      const last = entry.lines.at(-1);
      if (last) this.deliver(last, entry.team ? entry.agentId : undefined);
    }
    this.calls.clear();
  }

  private voiceOf(conversationId: string, callId: string | undefined): { agentId?: string; team?: TalkTeam } {
    return voiceOf(this.s, this.deps.calls, conversationId, callId);
  }

  /** The call's voice, opened with its stable part at the first line; a new call in that chat opens a new session. */
  private open(conversationId: string, callId: string, agentId: string, team: TalkTeam | undefined): Live {
    const held = this.calls.get(conversationId);
    if (held && held.callId === callId) { held.agentId = agentId; held.team = team; return held; }
    if (held) { held.controller?.abort(); held.chat.close(); }
    const entry: Live = {
      conversationId, callId, agentId, team, lines: [], notes: [], aloud: [], told: new Set(), keys: new Map(), seq: 0,
      chat: this.deps.voice({ purpose: 'call voice', system: voiceSystem(this.s, agentId, conversationId, team), effort: 'low' }), // decision 7.5; TALK 19.11.2026: Luna thinks 0 tokens on a line at low – 'none' and the fast tier measured no sooner first word
    };
    this.calls.set(conversationId, entry);
    if (callId) quiet(() => this.deps.opened?.(conversationId, callId), undefined);
    return entry;
  }

  private async answer(entry: Live, run: number): Promise<void> {
    const controller = new AbortController();
    entry.controller = controller;
    // On relay the gate hears this row later in the same dispatch. Let it pick a non-lead before we claim the floor.
    if (entry.lines.at(-1)?.meta.call?.relay && liveOf(this.s)?.hub.state(entry.callId)?.floor) {
      entry.row = undefined;
      await Promise.resolve();
      if (controller.signal.aborted) return;
    }
    const lines = [...entry.lines];
    const notes = [...entry.notes];
    const aloud = [...entry.aloud];
    const limitMs = this.deps.timeoutMs ?? TALKER_TIMEOUT_MS, slowMs = this.deps.slowMs ?? TALKER_SLOW_MS; // chat.say's deadline is the ask's one limit
    const floor = floorTurn(this.s, entry, lines.length, limitMs, (id) => this.nameOf(id));
    const forced = (entry.speaker = floor.speaker);
    const startedAt = lines.length && forced ? liveOf(this.s)?.hub.nowMs() : undefined;
    if (lines.length || floor.granted) floor.claim(); // a note alone takes the floor only with its first words
    const speaker = (text: string) => (forced ? { known: true, id: forced } : speakerOf(entry, text));
    const row = new VoiceRow(this.deps.services, { conversationId: entry.conversationId, callId: entry.callId, agentId: entry.agentId, name: this.nameOf(entry.agentId) });
    entry.row = row;
    let raw = '';
    let spoken = '';
    let nobody = false;
    const onText = (delta: string) => {
      raw += delta;
      if (nobody || this.stopped || entry.seq !== run) return;
      const who = speaker(raw);
      if (!who.known) return;
      if (!who.id) { nobody = true; return; } // no opening tag: nobody speaks
      if (lines.length && sayableSoFar(raw).trim()) entry.begun = true;
      const piece = sentencesDone(sayableSoFar(raw));
      if (piece.length <= spoken.length) return;
      if (!spoken && !lines.length && !floor.granted) floor.claim();
      spoken = piece;
      row.speaks(who.id, this.nameOf(who.id));
      this.keep(row, piece); // decision 7.3: each finished sentence goes to the reader at once
    };
    // The line runs once more (its session was gone, another account): its text starts anew; what the reader already has
    // stays, so the new text is read on only past it and the opening is never heard twice.
    const onRestart = () => { raw = ''; nobody = false; };
    let failed: unknown;
    const before = !lines.length ? [] : entry.again ? [voiceAskAgain(entry.team !== undefined)] : entry.cutOff ? [VOICE_CUT_OFF] : [];
    const input = [...aloud, ...notes, ...before, ...(lines.length ? [voiceLine(this.s, lines)] : []), ...floor.note].join('\n\n');
    const slow = setTimeout(() => { if (lines.length && !raw && !this.stopped && entry.seq === run && this.calls.get(entry.conversationId) === entry) { const route = quiet(() => entry.chat.route?.(), undefined); tellCall(this.s, entry, SLOW_LINE, slowNote(slowMs, route?.local ? route.model : undefined)); } }, slowMs);
    const cut = AbortSignal.timeout(limitMs); // only a mark, set before chat.say's own deadline timer: it has fired when that one cuts – Date.now() after a busy loop turn can say otherwise
    const said = await entry.chat.say({ input, signal: controller.signal, deadlineMs: limitMs, onText, onRestart })
      .catch((error: unknown) => { failed = error; return undefined; }).finally(() => clearTimeout(slow));
    if (this.stopped || entry.seq !== run) { this.keep(row, spoken, true); return; } // a newer line asked again: that run answers these too
    // The call ended while the voice wrote: what it said stands, and the end's hand-over carries the call's lines.
    if (this.calls.get(entry.conversationId) !== entry) { this.keep(row, spoken, true); return; }
    entry.controller = undefined;
    // Neither words nor a hand-over for lines of theirs (a team call's answer without its tag says nothing either).
    const left = said !== undefined && lines.length > 0 && !spoken && this.saysNothing(entry, said.text || raw, forced);
    if (left && !entry.again && (entry.begun || lines.some((line) => ASKS.test(line.body)))) {
      entry.again = true;
      entry.notes = entry.notes.slice(notes.length); // the session holds them: the second ask is about their lines
      entry.aloud = entry.aloud.slice(aloud.length);
      this.keep(row, '', true);
      void this.answer(entry, ++entry.seq).catch(() => undefined);
      return;
    }
    // asked twice, nothing either time: the agent's turn – unless the voice chose <silent/> again for a line it never began
    const handOn = left && entry.again === true && (entry.begun === true || readVoice(said!.text || raw).silent !== true);
    entry.lines = entry.lines.slice(lines.length);
    if (lines.length) { entry.cutOff = false; entry.begun = false; entry.again = false; }
    entry.notes = entry.notes.slice(notes.length);
    if (said) entry.aloud = entry.aloud.slice(aloud.length); // the voice knows it now
    const last = lines.at(-1);
    if (handOn) {
      this.keep(row, '', true);
      this.turnOver(entry, row, forced, startedAt);
      if (last) this.deliver(last, entry.team ? entry.agentId : undefined);
      return;
    }
    if (!said) {
      if (noLane(failed)) sayNoLane(this.s, entry.conversationId, entry.callId || undefined, failed); // no model can run: the call hears it at once
      else if (last) tellCall(this.s, entry, LATE_LINE, lateNote(cut.aborted ? limitMs : undefined)); // cut at the limit, mid-sentence too, or failed: never silent
      this.keep(row, spoken, true);
      this.turnOver(entry, row, forced, startedAt);
      if (last) this.deliver(last, entry.team ? entry.agentId : undefined);
      return;
    }
    const text = said.text || raw;
    const who = speaker(text);
    const answer = readVoice(text);
    if (!who.id) { // nobody speaks: the lines stay quiet in the chat, the agents read them next turn – and what the voice passes on goes on
      this.keep(row, spoken, true);
      this.turnOver(entry, row, forced, startedAt);
      if (answer.now || answer.next) await passOn(this.s, entry, lines, { ...answer, say: '' }, entry.agentId, this.deliver);
      return;
    }
    if (entry.team && !entry.team.inCall.some((agent) => agent.id === who.id)) quiet(() => this.deps.calls?.join(entry.conversationId, entry.team!.callId, who.id), undefined);
    row.speaks(who.id, this.nameOf(who.id));
    // FIXES-3 E1 (review R1): silence written out before its tag – the row goes; what the reader already read cannot be taken back
    const stored = this.keep(row, answer.silent ? '' : answer.say || spoken, true, said.by);
    this.turnOver(entry, row, forced, startedAt);
    if (answer.say && !stored) { if (last) this.deliver(last, entry.team ? entry.agentId : undefined); return; }
    await passOn(this.s, entry, lines, answer, who.id, this.deliver);
  }

  /**
   * An answer ended. The floor hears how – words out are read aloud until the device says so, none ends the turn – and then
   * what came while the voice wrote is next: a line, a note, or a turn the floor gave meanwhile.
   */
  private turnOver(entry: Live, row: VoiceRow, agentId: string | undefined, startedAt: number | undefined): void {
    floorDone(this.s, entry.callId, agentId, row.message);
    if (agentId && startedAt !== undefined && !entry.lines.length && !entry.notes.length) floorAbsorbed(this.s, entry.callId, agentId, startedAt);
    this.due(entry);
  }

  /** Answers what waits, unless an answer runs already. */
  private due(entry: Live): void {
    if (entry.controller || this.stopped || this.calls.get(entry.conversationId) !== entry) return;
    if (!entry.lines.length && !entry.notes.length && !floorOwes(this.s, entry)) return;
    void this.answer(entry, ++entry.seq).catch((error: unknown) => this.s.log.warn('call voice failed', { conversationId: entry.conversationId, error: String(error) }));
  }

  /** The floor gave a turn in a call this voice speaks for (live-wiring.ts grant): it says it, now or after the running answer. False: not this voice's call. */
  turn(conversationId: string, callId: string): boolean {
    const entry = this.calls.get(conversationId);
    if (this.stopped || !entry?.team || entry.callId !== callId) return false;
    this.due(entry);
    return true;
  }

  /** The words into the voice's row – growing while it writes, final when the answer ends; false when the row could not be stored. */
  private keep(row: VoiceRow, text: string, done = false, model?: string): boolean {
    try {
      if (done) row.close(text, model); else row.write(text);
      return true;
    } catch (error) {
      this.s.log.warn('call voice line not stored', { error: String(error) });
      return false;
    }
  }

  /** Whether an answer gives the person nothing and the agent's work nothing. */
  private saysNothing(entry: Live, text: string, forced?: string): boolean {
    const answer = readVoice(text);
    return !answer.now && !answer.next && (!answer.say || !(forced || speakerOf(entry, text).id));
  }

  private nameOf(agentId: string): string {
    return quiet(() => this.s.org.get(agentId)?.name, undefined) ?? 'Agent';
  }

  /** The line goes the normal way after all: the delivery's wake (with a task that waits on the person); `to`: that agent only. */
  private deliver = (line: Message, to?: string): void => {
    try { this.s.delivery.onMessage({ ...line, silent: false, ...(to ? { mentions: [to] } : {}) }); } catch (error) {
      this.s.log.warn('call voice: delivery failed', { conversationId: line.conversationId, error: String(error) });
    }
  };

  /**
   * A run of the agent that ended while the call runs: one short input for the voice (decision 7.2). A run that ended
   * without words tells it nothing (real run 18.11.2026: the voice filled such a note with an answer the person had heard).
   * A run in this call chat may end with private closing text: it remains in the run log, not an input to the voice.
   */
  private runEnded(run: Run): void {
    if (this.stopped || run.endedAt === undefined || run.splitId || !run.summary?.trim()) return;
    for (const entry of [...this.calls.values()]) {
      if (entry.told.has(run.id) || run.conversationId === entry.conversationId || !this.speaksFor(entry, run.agentId)) continue;
      entry.told.add(run.id);
      this.take(entry, voiceRunNote(this.s, run.agentId, run.summary));
    }
  }

  /**
   * A finished line of an agent's own work in the call's chat (not the voice's). A quiet one is the voice's next input, said in
   * its own words when it fits (decision 8.2). One the device reads aloud comes with the voice's next input, so the voice
   * knows what the person heard and says nothing twice; the run that wrote it gives no run note. A call turn's answer carries
   * the call in its meta and is such a line; only the voice's own rows (meta.call.voice) are not.
   */
  private ownLine(message: Message): void {
    if (this.stopped || message.authorKind !== 'agent' || message.kind !== 'text' || message.state !== 'final' || message.meta.call?.voice !== undefined || !message.body.trim()) return;
    const entry = this.calls.get(message.conversationId);
    if (!entry || entry.told.has(message.id)) return;
    if (!message.silent) {
      entry.told.add(message.id);
      if (message.runId) entry.told.add(message.runId);
      entry.aloud.push(voiceAloudNote(this.s, message.authorId, message.body));
      return;
    }
    if (!this.speaksFor(entry, message.authorId)) return;
    entry.told.add(message.id);
    if (message.runId) entry.told.add(message.runId);
    this.take(entry, voiceQuietNote(this.s, message.authorId, message.body));
  }

  /** Whether the call's voice speaks for that agent. */
  private speaksFor(entry: Live, agentId: string): boolean {
    return entry.team ? entry.team.inCall.some((agent) => agent.id === agentId) : entry.agentId === agentId;
  }

  /** A note from the rest of the system (voice/talker-voice.ts) for the voice's next input; `say` answers it at once, `key` replaces its older note; false: no such call here. */
  note(conversationId: string, callId: string, text: string, how: { say?: boolean; key?: string } = {}): boolean {
    const entry = this.calls.get(conversationId);
    if (this.stopped || !entry || (callId && entry.callId !== callId) || !text.trim()) return false;
    const older = how.key ? entry.keys.get(how.key) : undefined;
    if (older === text) return true;
    entry.aloud = entry.aloud.filter((line) => line !== older);
    entry.notes = entry.notes.filter((line) => line !== older);
    if (how.key) entry.keys.set(how.key, text);
    if (how.say) this.take(entry, text); else entry.aloud.push(text);
    return true;
  }

  /** The running answer ends here (a stop): what it said stays, the rest is dropped; its lines wait for the next one. */
  cut(conversationId: string, callId: string): void {
    const entry = this.calls.get(conversationId);
    if (!entry?.controller || (callId && entry.callId !== callId)) return;
    entry.seq += 1;
    entry.controller.abort();
    entry.controller = undefined;
    floorDone(this.s, entry.callId, entry.speaker);
  }

  /** One input of the agent's own work: answered at once when the voice is free, else with what it answers next – said in its words, or nothing. */
  private take(entry: Live, note: string): void {
    entry.notes.push(note);
    if (entry.controller) return;
    void this.answer(entry, ++entry.seq).catch((error: unknown) => this.s.log.warn('call voice failed', { conversationId: entry.conversationId, error: String(error) }));
  }

  /** Decision 8.4: the voice's per-agent verdict of the ended call, the wakes it causes and the block every agent gets. */
  private async handOver(entry: Live): Promise<void> {
    const s = this.s;
    const agents = agentsOf(this.s, entry.conversationId);
    const block = callBlock(entry.callId ? quiet(() => this.deps.calls?.record(entry.conversationId, entry.callId), undefined) : undefined);
    if (!agents.length || !block) return;
    const bridge = entry.callId ? liveOf(s)?.bridge : undefined;
    await endVerdict(s, {
      conversationId: entry.conversationId, callId: entry.callId, agents,
      fallback: entry.team ? entry.team.inCall.map((agent) => agent.id) : [entry.agentId],
      keep: (agentId) => { const own = bridge?.endBlock(entry.callId, agentId); return own === undefined ? block : own; }, // P2: from the agent's cursor (null: it read every line)
      skip: (agentId) => bridge?.decided(entry.callId, agentId) === true,
    }, (ask) => entry.chat.say({ input: `${ask}\n\n${block}`, deadlineMs: CALL_END_MS })); // this call's lines, with the ask that is about them only
  }
}

