// Desktop and phone dictation: ui/chat/composer/pwa-conversation.ts owns mic and output. A take is uploaded,
// transcribed, then sent as a spoken line. Only after echo rejection may a consenting room use that same final.
// Each talking chat is a call on this PC (calls.start/end) unless a non-meeting page cannot start calls. Unlike realtime
// voice, the final reply is read here. Wait while an agent works (including synced streams); otherwise give it
// REPLY_TIMEOUT_MS. A later start resumes the wait. Read call system lines, even before the person speaks.
// Up to MAX_VOICE_SESSIONS chats share a mic. The last focused gets the next take and reads first, others with
// their title. Speech while waiting replaces the expected reply, never stops agent work. Queue in order behind
// transcription or a reading. The page guards against echo and can stop a reading when someone speaks.
// Taking a call reads its opening then each agent line, naming a new speaker. A change of holder or an
// agent hangup ends quietly. A lost PC or call ends with CALL_LOST; leave a remote call to free its guest leg.
// add() brings in a pin from the browser. Shapes and helpers: conversation-parts.ts.
// Owner 19/21.11.2026: every device feeds the call. Only the device that heard its person's latest line reads replies;
// another person's line leaves this choice alone. No agent reading while live voice arrives from another PC.
// Filter takes that repeat the others (echoOf), and even after the echo tail, our own readings (ownEcho, audit 20.12.).
// Guests hear only explicit fallback call lines, from the device that is actually reading them.
// Owns: the chats, the reading queue and the microphone's view (publish's first argument; every chat is its
// third). Never: touches a microphone, timer or platform global (all injected), or changes what was said.

import { HUMAN_ID } from '../ids.ts';
import { isMeeting } from '../model/meeting.ts';
import { callRecord } from '../model/call.ts';
import { DROP_GRACE_MS } from '../model/call-share.ts';
import type { ResultOf } from '../api/methods.ts';
import type { Attachment, Message } from '../model/chat.ts';
import { runsFor } from '../model/runs.ts';
import { CALL_LOST, MAX_VOICE_SESSIONS, REPLY_TIMEOUT_MS, REPEAT_HINT, SESSIONS_FULL, TRANSCRIBE_TIMEOUT_MS, UNHEARD_AFTER_MS, aloud, clearTimer, echoOf, entered, guestAtPlayback, guestLine, holdsPiece, keptQuiet, ownEcho, languageHint, lineMeta, lostCalls, noLineOut, noWordsYet, otherReads, outOf, readingAloud, recordingHeard, remember, speakable, understood, voiceAddress, VoiceTargetChanged, withdrawn } from './conversation-parts.ts';
import type { TalkingChat as Chat, Reading, VoiceSessionEntry, VoiceSessionView, VoiceSessionsDeps } from './conversation-parts.ts';

export * from './conversation-parts.ts';
const MAX_TEXT = 32_000;

export class VoiceSessions {
  private readonly deps: VoiceSessionsDeps;
  private chats: Chat[] = []; // the listening chat first
  private micId: string | null = null;
  private queue: Reading[] = [];
  private reading: Reading | null = null;
  private transcribing = false;
  private hearing: Chat | undefined; // whose take is transcribed, while transcribing: another chat may listen meanwhile
  private held: { chat: Chat; fileId: string; ticket?: string }[] = []; // takes said while the one before is heard or a reply is read, in order, each for the chat that listened when it was said
  private hint: string | undefined;
  private said = new Map<string, string>(); private readings = new Map<string, string>(); // what others said in any call, and what was read here (places of its own: it pushes no line out): none of it is the person's own
  private live = new Set<string>(); // the calls in the PC's newest list
  private cancelMissing: (() => void) | undefined;

  constructor(deps: VoiceSessionsDeps) {
    this.deps = deps;
    deps.rpc.on('message.created', (message) => this.observe(message));
    deps.rpc.on('message.updated', (message) => this.observe(message));
    deps.rpc.on('calls.live', ({ calls }) => this.listed(calls));
  }

  get active(): boolean { return this.chats.length > 0; }

  /** The microphone's view; null when no chat talks. */
  view(): VoiceSessionView | null {
    const listening = this.chats[0];
    if (!listening || !this.micId) return null;
    const status = listening.starting ? 'starting' : this.reading ? 'speaking' : this.transcribing ? 'transcribing' : 'listening';
    return { id: this.micId, ...voiceAddress(listening), status, ...(this.hint ? { hint: this.hint } : {}) };
  }

  /** Every talking chat, the listening one first. */
  sessions(): VoiceSessionEntry[] {
    return this.chats.map((chat, index) => {
      const status: VoiceSessionView['status'] = chat.starting ? 'starting'
        : this.reading?.chat === chat ? 'speaking'
          : index === 0 && this.transcribing ? 'transcribing'
            : chat.awaiting || chat.sending ? 'responding' : 'listening';
      const queued = this.queue.filter((reading) => reading.chat === chat).length;
      return { id: chat.id, ...voiceAddress(chat), status, listening: index === 0, ...(queued ? { queued } : {}), ...(chat.unheard ? { unheard: true } : {}) };
    });
  }

  /** Talk in `conversationId`: a new chat that listens, or the one already talking there listens now; `callId` takes that call; `roomPublished`: who could see the chat at the tap. */
  async start(conversationId: string, callId?: string, chatRef?: string, roomPublished?: string): Promise<VoiceSessionView> {
    const running = this.chats.find((chat) => chat.conversationId === conversationId);
    if (running && running.chatRef !== chatRef) throw new VoiceTargetChanged();
    if (running && running.roomPublished !== roomPublished) throw new VoiceTargetChanged('audience');
    if (running) { this.focus(running); return this.current(); }
    if (this.chats.length >= MAX_VOICE_SESSIONS) throw new Error(SESSIONS_FULL);
    // A call it takes: every new agent line is read from now on, the opening line first (it comes as an event).
    const chat: Chat = { id: this.deps.newId(), conversationId, chatRef, roomPublished, title: '', starting: true, sentSeq: callId ? 0 : null, awaiting: false, sending: false, pending: '', spoken: new Set() };
    this.chats.unshift(chat);
    this.micId ??= this.deps.newId();
    this.hint = undefined;
    this.publish();
    try {
      const summary = await this.deps.rpc.call('chats.get', { id: conversationId }, undefined, chat);
      if (chatRef !== undefined && (summary.id !== conversationId || summary.chatRef !== chatRef)) throw new VoiceTargetChanged();
      if (chatRef !== undefined && summary.settings?.roomPublished !== roomPublished) throw new VoiceTargetChanged('audience');
      chat.title = summary.title ?? '';
      const release = await this.deps.rpc.subscribe(`chat:${conversationId}`);
      if (!this.chats.includes(chat)) { release(); throw new Error('Voice conversation was cancelled.'); }
      chat.release = release;
      const taking = { ...voiceAddress(chat), ...(callId ? { callId } : {}) };
      const call = await this.deps.rpc.call('calls.start', taking, undefined, chat).catch((error: unknown) => { if (callId || (summary.settings && isMeeting(summary.settings)) || error instanceof VoiceTargetChanged) throw error; return undefined; }); // a person's page talks without a call row
      if (!this.chats.includes(chat)) { this.endCall(call?.callId, chat); throw new Error('Voice conversation was cancelled.'); }
      entered(chat, call);
      chat.starting = false;
      this.publish();
      return this.current();
    } catch (error) {
      if (this.chats.includes(chat)) this.end(chat);
      throw error;
    }
  }

  /** 7.1.19: the call of the chat `session`, which talks since a start the link went away under; false when it is over by now. */
  called(session: string | undefined, call: ResultOf<'calls.start'>): boolean {
    const chat = this.chats.find((one) => one.id === session);
    if (chat) try { entered(chat, call); } catch (error) { chat.callId = undefined; this.end(chat, (error as Error).message); } // `own`: the call goes on, this device has no sound in it
    return chat !== undefined;
  }

  /** Ends the chat's conversation – without one the listening chat's. */
  stop(conversationId?: string, error?: string): void {
    const chat = conversationId === undefined ? this.chats[0] : this.chats.find((other) => other.conversationId === conversationId);
    if (chat) this.end(chat, error);
  }

  /**
   * The chat's call goes on here in a live voice: this conversation ends, the call does not. Returns the call – undefined when this
   * device does not hold it, and while a line is heard, sent or read, which would be lost. `patient`: a reply it waits for counts too.
   */
  handOver(conversationId: string, patient: boolean): string | undefined {
    const chat = this.handsOver(conversationId, patient);
    if (!chat) return undefined;
    const { callId } = chat;
    chat.callId = undefined; // end() leaves no call then
    this.end(chat);
    return callId;
  }

  /** Whether handOver would give the chat's call now. */
  canHandOver(conversationId: string, patient: boolean): boolean { return this.handsOver(conversationId, patient) !== undefined; }

  private handsOver(conversationId: string, patient: boolean): Chat | undefined {
    const chat = this.chats.find((one) => one.conversationId === conversationId);
    if (!chat?.callId || !chat.holder || chat.joined || chat.starting || chat.sending || !noLineOut(chat) || (patient && chat.awaiting)) return undefined;
    const busy = this.reading?.chat === chat || this.queue.some((one) => one.chat === chat)
      || this.held.some((one) => one.chat === chat) || (this.transcribing && chat === this.hearing);
    return busy ? undefined : chat;
  }

  /** The connection to the PC is back: a chat whose call ended while it was away ends here and says why. */
  async resync(): Promise<void> {
    const quiet = (chat: Chat) => noLineOut(chat) && !(this.transcribing && chat === this.hearing) && !this.held.some((take) => take.chat === chat);
    for (const chat of await lostCalls(this.deps.rpc, () => this.chats, quiet, (calls) => this.listed(calls))) this.end(chat, CALL_LOST);
  }

  /** The PC's list of running calls: a call that was in it and stays out for DROP_GRACE_MS is asked for and ends (two PCs may lose each other for a moment). */
  private listed(calls: readonly { callId: string }[]): void {
    const before = this.live;
    this.live = new Set(calls.map((call) => call.callId));
    for (const chat of this.chats) if (chat.callId && (before.has(chat.callId) || this.live.has(chat.callId))) chat.listed = true;
    this.watchMissing();
  }

  private watchMissing(): void {
    if (!this.chats.some((chat) => chat.listed && chat.callId && !this.live.has(chat.callId))) {
      this.cancelMissing?.();
      this.cancelMissing = undefined;
      return;
    }
    this.cancelMissing ??= this.deps.after(DROP_GRACE_MS, () => {
      this.cancelMissing = undefined;
      void this.resync().then(() => this.watchMissing()); // a line was on its way, or no answer came: once more
    });
  }

  /** Ends every chat (the page hid, the microphone failed, a dictation takes the microphone). */
  stopAll(error?: string): void {
    if (!this.chats.length) return;
    for (const chat of [...this.chats]) this.end(chat, undefined, false);
    this.publish(error);
  }

  /** One utterance the page cut and uploaded: transcribed, then sent in the chat that listened when it was cut (`session`, else the one that listens now); one said while the last is heard or a reply is read is the next line. */
  async utterance(micId: string, fileId: string, session = this.chats[0]?.id, ticket?: string): Promise<void> {
    const chat = this.chats.find((one) => one.id === session);
    if (micId !== this.micId || !chat) return;
    if (this.transcribing || this.reading) { this.held.push({ chat, fileId, ticket }); return; } // KI-Runde 17.11.: words said while the last line is heard or a reply is read are kept
    await this.hear(micId, chat, fileId, ticket);
    await this.drainHeld(micId);
  }

  /** The takes that waited, in the order they were said, until a reply is read again (then the reading's end drains them). */
  private async drainHeld(micId: string): Promise<void> {
    while (micId === this.micId && !this.reading && !this.transcribing && this.held.length) {
      const { chat, fileId, ticket } = this.held.shift()!;
      await this.hear(micId, chat, fileId, ticket);
    }
  }

  /** A take belongs to the chat that listened when it was said: if that call ended meanwhile, its words go nowhere (never to another chat). */
  private async hear(micId: string, chat: Chat, fileId: string, ticket?: string): Promise<void> {
    this.transcribing = true;
    this.hearing = chat;
    this.hint = undefined;
    this.publish();
    try {
      const language = languageHint(this.deps.language?.());
      const heard = await this.deps.rpc.call('voice.transcribe', { fileId, live: true, ...(ticket && chat.callId ? { roomTicket: ticket } : {}), ...(language ? { language } : {}) }, TRANSCRIBE_TIMEOUT_MS, chat);
      if (micId !== this.micId) return;
      const text = typeof heard?.text === 'string' ? heard.text.trim() : '';
      this.transcribing = false;
      if (!this.chats.includes(chat)) { this.publish(); return; }
      if (!text) { if (chat === this.chats[0]) this.hint = REPEAT_HINT; this.publish(); return; } // no words heard: say it again – to the chat that listens (7.1.9: never another one)
      const lately = [...chat.lately?.values() ?? []]; understood(chat);
      if ((otherReads(chat) || this.deps.voicedElsewhere?.(chat.conversationId)) ? echoOf(text, lately) : ownEcho(text, lately)) { this.publish(); return; } // another device of the call speaking, or this one's reading heard back
      if (ticket && chat.callId && (heard.by === 'plan' || heard.by === 'local') && !holdsPiece(text, [...this.said.values(), ...this.readings.values()])) { // others' words in it: a line of the call, but nothing for invitations
        const { conversationId, callId } = chat;
        void this.deps.rpc.call('calls.roomSpeech', { conversationId, callId, ticket, action: 'final', fileId }, undefined, chat).catch(() => undefined);
      }
      this.submit(chat, text);
    } catch (error) {
      if (micId !== this.micId) return;
      this.transcribing = false;
      if (error instanceof VoiceTargetChanged && this.chats.includes(chat)) return this.end(chat, error.message);
      if (this.chats.includes(chat)) void this.sendAudio(chat, fileId); // not heard here: the line goes as its recording, the call goes on
    } finally {
      if (micId === this.micId && this.transcribing) { this.transcribing = false; this.publish(); }
    }
  }

  /** B-082: a line this device could not hear goes out as its recording – the runtime hears it (with a retry beside it). */
  private async sendAudio(chat: Chat, fileId: string): Promise<void> {
    chat.awaiting = false;
    clearTimer(chat);
    this.publish();
    chat.out = (chat.out ?? 0) + 1; chat.recording = fileId; // before it is sent: what the runtime hears in it can be told before the send's own answer
    try {
      const speech = lineMeta(chat);
      const attachments = [{ fileId, name: 'Utterance.wav', mime: 'audio/wav', size: 0 }, ...(this.deps.shown ? await this.shown(chat) : [])]; // the runtime takes mime and size from the stored file
      if (!this.chats.includes(chat)) return; // it ended meanwhile: a late line would bring this device back into the call
      const message = await this.deps.rpc.call('messages.send', { ...voiceAddress(chat), body: '', attachments, clientId: this.deps.newId(), speech }, undefined, chat);
      if (!this.chats.includes(chat)) return;
      if (message.meta?.call?.id) chat.callId = message.meta.call.id;
      chat.sentSeq = Math.max(chat.sentSeq ?? 0, message.seq);
      this.awaitReply(chat); this.deps.after(UNHEARD_AFTER_MS, () => { if (this.chats.includes(chat) && noWordsYet(chat, fileId)) this.publish(); });
    } catch (error) {
      if (error instanceof VoiceTargetChanged && this.chats.includes(chat)) return this.end(chat, error.message);
      if (chat === this.chats[0]) this.hint = REPEAT_HINT; // not even sent: say it again
    } finally {
      chat.out = (chat.out ?? 1) - 1;
    }
    if (this.chats.includes(chat)) this.publish();
  }

  /** The page finished reading aloud: the next reply, or listen again. */
  spokenDone(micId: string): void {
    if (micId !== this.micId || !this.reading) return;
    this.reading = null;
    if (!this.readNext()) this.publish();
    if (!this.reading && !this.transcribing && this.held.length) void this.drainHeld(micId);
  }

  /** The person talks over the reading (the page's echo-cancelled microphone): it stops, the queued replies go, and the next line says so. */
  bargeIn(micId: string): boolean {
    if (micId !== this.micId || !this.reading) return false;
    const over = this.reading.chat;
    over.cut = true;
    this.reading = null;
    this.queue = [];
    this.deps.silence();
    this.publish();
    if (!this.transcribing && this.held.length) void this.drainHeld(micId);
    return true;
  }

  /** B-081: a pin (not speech) as a line of `conversationId`'s call, sent like an utterance; false when that chat does not talk here. */
  add(conversationId: string, text: string, chatRef?: string): boolean {
    const chat = text.trim() ? this.chats.find((entry) => entry.conversationId === conversationId && entry.chatRef === chatRef && !entry.starting) : undefined;
    if (chat) this.submit(chat, text.trim());
    return Boolean(chat);
  }

  /** Owner 19.11.2026: the picture this device shows on the chat's call goes with the line; one that fails stays behind, the line goes. */
  private async shown(chat: Chat): Promise<Attachment[]> {
    try { return (await this.deps.shown?.(chat.conversationId, chat.chatRef)) ?? []; } catch { return []; }
  }

  private submit(chat: Chat, text: string): void {
    chat.pending = [chat.pending, text].filter(Boolean).join('\n');
    if (chat.pending.length > MAX_TEXT) { this.end(chat, 'The spoken message is too long. Start another conversation.'); return; }
    // New speech supersedes the reply still awaited and what of this chat waits to be read – but not the rest of the
    // reply already being heard (08.12.2026: "sag's kurz" cut the answer under way; talking over it still stops it, bargeIn).
    chat.awaiting = false;
    clearTimer(chat);
    const under = this.reading?.chat === chat ? this.reading.row : undefined;
    this.queue = this.queue.filter((reading) => reading.chat !== chat || (under !== undefined && reading.row === under));
    void this.drain(chat);
  }

  private async drain(chat: Chat): Promise<void> {
    if (chat.sending || !chat.pending || chat.awaiting || !this.chats.includes(chat)) return;
    const body = chat.pending;
    chat.pending = '';
    chat.sending = true;
    chat.out = (chat.out ?? 0) + 1;
    this.publish();
    try {
      const speech = lineMeta(chat);
      const attachments = this.deps.shown ? await this.shown(chat) : []; // no extra wait where nothing can be shown
      if (!this.chats.includes(chat)) return; // it ended meanwhile: a late line would bring this device back into the call
      const message = await this.deps.rpc.call('messages.send', { ...voiceAddress(chat), body, clientId: this.deps.newId(), speech, ...(attachments.length ? { attachments } : {}) }, undefined, chat);
      if (!this.chats.includes(chat)) return;
      const call = message.meta?.call?.id;
      if (call) chat.callId = call; // the runtime's call for this line – a new one when the device's connection had closed meanwhile or calls.start failed – so the end reaches it
      chat.sentSeq = message.seq;
      this.awaitReply(chat);
    } catch (error) {
      if (this.chats.includes(chat)) this.end(chat, (error as Error).message);
    } finally {
      chat.sending = false;
      chat.out = (chat.out ?? 1) - 1;
      if (chat.pending) { chat.awaiting = false; clearTimer(chat); void this.drain(chat); } // said meanwhile: out at once
      else if (this.chats.includes(chat)) this.publish();
    }
  }

  private observe(message: Message): void {
    const chat = this.chats.find((entry) => entry.conversationId === message.conversationId);
    if (chat?.spoken.has(message.id)) {
      this.queue = this.queue.filter((entry) => !withdrawn(entry, message));
      if (this.micId && withdrawn(this.reading, message)) { this.deps.silence(); this.spokenDone(this.micId); }
    }
    if (chat && recordingHeard(chat, message)) this.publish(); // before personSaid: that one knows the line already
    const record = chat?.callId ? callRecord(message) : undefined;
    if (chat && record && record.id === chat.callId && chat.holder) {
      if (outOf(chat, record)) { // taken over, or over
        if (keptQuiet(chat, record)) this.deps.takenOver?.(chat.conversationId, record.id);
        chat.callId = undefined; this.end(chat); return;
      }
      // Ended at the PC, not by this device. With a line on its way the chat stays: the runtime answers it with a new call.
      if (record.endedAt !== undefined && noLineOut(chat)) { chat.callId = undefined; this.end(chat, record.hungUp ? undefined : CALL_LOST); return; }
    }
    const ofMyCall = chat?.callId !== undefined && message.meta.call?.id === chat.callId;
    const human = message.authorKind === 'human';
    if (ofMyCall && human && message.authorId === HUMAN_ID && message.kind !== 'status') { this.personSaid(chat, message); return; }
    const voice = message.authorKind === 'agent' || (message.authorKind === 'system' && ofMyCall); // a system line of my call: the program speaks (runtime/calls/no-lane.ts)
    const elsewhere = chat !== undefined && this.deps.voicedElsewhere?.(chat.conversationId) === true;
    if (chat && message.kind !== 'status' && (human ? ofMyCall : voice && (!message.silent || (elsewhere && message.meta.call?.spoken)))) remember(this.said, message.id, message.body, chat); // another person's too: its sound may reach my microphone (echoOf)
    else if (aloud(message)) remember(this.said, message.id, message.body);
    // 23.1.102: a line of my call itself – the program speaking in it (call.say) – is read before the person said anything here
    // too; other agent lines still wait for the person's first line.
    if (!chat || (chat.sentSeq === null && !ofMyCall) || !voice || (chat.sentSeq !== null && message.seq <= chat.sentSeq) || message.kind === 'status' || message.silent || otherReads(chat)) return;
    if (message.state === 'streaming') { this.working(chat); return; }
    if (chat.spoken.has(message.id)) return;
    chat.spoken.add(message.id);
    if (chat.spoken.size > 200) chat.spoken = new Set([...chat.spoken].slice(-100));
    const whole = message.state === 'final' ? speakable(message.body) : '';
    chat.awaiting = false; clearTimer(chat);
    // 3.4.68: a failed answer (the model's HTTP 500 …) is a line of the chat with its Retry, not the call's end: nothing is
    // awaited any more, the person speaks again in the same call.
    if (message.state === 'failed') { this.publish(); return; }
    if (chat.pending) { void this.drain(chat); return; } // the person already spoke again
    if (whole) { this.read(chat, message, whole); return; }
    this.publish();
  }

  /** Owner 19.11.2026: a person's line of my call, here or on another device; said there, this device goes quiet: the other one reads. */
  private personSaid(chat: Chat, message: Message): void {
    if (message.seq <= (chat.heard ?? -1)) return;
    chat.heard = message.seq;
    if (chat.out || !otherReads(chat)) return; // a line of mine on its way
    remember(this.said, message.id, message.body, chat);
    this.queue = this.queue.filter((reading) => reading.chat !== chat);
    chat.awaiting = false; clearTimer(chat);
    if (this.reading?.chat === chat) { this.reading = null; this.deps.silence(); this.readNext(); }
    this.publish();
    if (this.micId && !this.reading && !this.transcribing && this.held.length) void this.drainHeld(this.micId);
  }

  /** A line of this device went out: its reply is awaited – unless another device heard a newer line meanwhile. */
  private awaitReply(chat: Chat): void {
    chat.awaiting = !otherReads(chat);
    if (chat.awaiting) this.armTimer(chat);
  }

  /** One piece of an agent's answer into the reading queue, with the speaker's name when it changed. */
  private read(chat: Chat, message: Message, text: string): void {
    understood(chat); if (message.authorKind === 'agent' && this.deps.voicedElsewhere?.(chat.conversationId)) { this.publish(); return; } // heard already, over the call
    const changed = chat.speaker !== undefined && chat.speaker !== message.authorId;
    chat.speaker = message.authorId;
    const name = changed ? speakable(this.deps.nameOf?.(message.authorId) ?? message.meta.call?.name ?? '', 60) : '';
    this.enqueue({ chat, text, row: message.id, guest: guestLine(chat, message, text), ...(name ? { name } : {}) });
  }

  /** The listening chat's replies go before other chats' waiting ones (never before the one being read). */
  private enqueue(reading: Reading): void {
    const at = reading.chat === this.chats[0] ? this.queue.findIndex((other) => other.chat !== reading.chat) : -1;
    if (at < 0) this.queue.push(reading); else this.queue.splice(at, 0, reading);
    if (!this.readNext()) this.publish();
  }

  private readNext(): boolean {
    if (this.reading || !this.micId) return false;
    const next = this.queue.shift(); if (!next) return false;
    this.reading = next;
    this.publish();
    const words = readingAloud(next, this.chats); remember(this.readings, words, words); // as it sounds: with the title and name in front
    this.deps.speak(this.micId, words, () => guestAtPlayback(next, this.reading, this.deps));
    return true;
  }

  private focus(chat: Chat): void {
    if (this.chats[0] === chat) return;
    this.chats = [chat, ...this.chats.filter((other) => other !== chat)];
    this.hint = undefined;
    this.publish();
  }

  /** An agent started its answer after the line: the chat waits for it (again). */
  private working(chat: Chat): void {
    if (chat.awaiting || chat.sending || chat.pending) return;
    chat.awaiting = true;
    this.armTimer(chat);
    this.publish();
  }

  /** The wait ends after the reply time – unless an agent still works for the chat (a running run: agents.activity): then it goes on. */
  private armTimer(chat: Chat): void {
    clearTimer(chat);
    chat.cancelTimer = this.deps.after(this.deps.replyTimeoutMs ?? REPLY_TIMEOUT_MS, () => {
      chat.cancelTimer = undefined;
      if (chat.awaiting) void this.waitOn(chat);
    });
  }

  private async waitOn(chat: Chat): Promise<void> {
    const working = await this.deps.rpc.call('agents.activity').then((runs) => Array.isArray(runs) && runsFor(runs, chat.conversationId).length > 0, () => false);
    if (!chat.awaiting || chat.cancelTimer || !this.chats.includes(chat)) return;
    if (working) { this.armTimer(chat); return; }
    chat.awaiting = false; // no reply at all (nobody was addressed): listen again
    this.publish();
  }

  /** Leaves the call. `unawaited`: only the late answer of a cancelled start there named it – a chat the person started there since leaves it when it ends. */
  private endCall(callId: string | undefined, unawaited?: Chat): void {
    const next = unawaited === undefined ? undefined : this.chats.find((chat) => chat.conversationId === unawaited.conversationId && chat.chatRef === unawaited.chatRef);
    if (next) next.callId ??= callId; else if (callId) void this.deps.rpc.call('calls.end', { callId }).catch(() => undefined);
  }

  private end(chat: Chat, error?: string, publish = true): void {
    this.chats = this.chats.filter((other) => other !== chat);
    this.queue = this.queue.filter((reading) => reading.chat !== chat);
    this.held = this.held.filter((take) => take.chat !== chat);
    clearTimer(chat);
    this.endCall(chat.callId);
    try { chat.release?.(); } catch { /* already released */ }
    if (this.reading?.chat === chat) { this.reading = null; this.deps.silence(); }
    if (!this.chats.length) {
      this.micId = null;
      this.queue = [];
      this.transcribing = false;
      this.hint = undefined;
    } else if (!this.reading) this.readNext();
    const mic = this.micId;
    if (mic && this.held.length) void Promise.resolve().then(() => this.drainHeld(mic)); // its reading is over; not at once: a line being heard can end its own chat
    this.watchMissing(); // nothing waits for a chat that is gone
    if (publish) this.publish(error);
  }

  private current(): VoiceSessionView {
    const view = this.view(); if (!view) throw new Error('Voice conversation was cancelled.');
    return view;
  }

  private publish(error?: string): void { this.deps.publish(this.view(), error, this.sessions()); }
}
