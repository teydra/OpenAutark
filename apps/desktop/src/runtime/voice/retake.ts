// A voice message (owner 20.12.2026): the fast transcript written while it was recorded is the message's text at once.
// When a model that hears runs on a free or plan account of the company, the recording is heard once more in the
// background – in every chat (2.1.84 review, from the owner's "Können wir eigentlich immer nehmen"), also where each agent
// hears and gets the sound itself beside these words – at low effort, with everything that helps (the chat's recent lines, the people's names, the learned words, the task's or
// named chat's title): bad sound, background voices that do not belong (left out) and more than one speaker. It answers
// the words and its notes apart (shared/voice/heard.ts): the words replace the stored ones, the notes stand beside them in
// meta.marks for the agent, never in the field, the shown message or a copy; both are stored with the file.
// The message's delivery waits for it up to a minute (chat/delivery.ts DictationWait, DICTATION_WAIT_MS). A model that hears gets the
// recording itself besides (context/voice-input.ts). An answer that says the same as an earlier line of the chat and not
// what the plain service heard is that line, not this recording (a model that got no sound wrote its context): the plain
// text stays (echoesContext). A take over 10 MB (about 5 min 27 s of a dictation) or in another format is heard in pieces (hear-pieces.ts). settings.voice.retake: 'auto' (default) hears
// again on any free or plan account, a $20 plan too (owner 21.12.2026: "auch im 20-Dollar-Plan"); 'off' never. A stored 'on' (the old "also on $20 plans") is 'auto' now.
// The same rule holds for every other recording (owner 20.12.2026): an attached sound file, a task's or an answer's recording,
// the float bar's, a call's – each first heard plainly (voice/transcribe.ts) – is heard again the same way (file()) when the
// model that reads it cannot hear; its words and notes replace the stored transcript (context/attachments.ts waits for it, as
// media.transcribe does); a model that hears gets the sound itself.
// 2.1.84 (owner 21.12.2026; company-8's "Verona" for "Freilassing"): the person keeps seeing the plain service's text at once;
// the hearing again asks for the strongest model that hears first (listener `best`, failover to the next account – there the
// cheapest, Antigravity's Gemini Helium without a licence, refused at once and nothing else was tried), without the plain text
// as a hint (it pulled the model toward its mistakes), and notes every unsure name, place or term. Every fresh voice message
// whose text stays the plain service's gets one info line in runtime.log: its id and why (unheard / untaken), no words.
// 2.1.114 (owner 20.12.2026: the hearing model's text everywhere he speaks): one hearing per recording, whoever asks first – a
// take ended with Stop in the field (best), the takes of a partly typed line (spoken-takes.ts), a voice message, a file.
// Owns: whether a recording is heard again and the write of its text (prompt: shared/voice/retake-prompt.ts). Never: bills a pay-per-use key, hears twice, overwrites changed words, logs a transcript.

import { existsSync } from 'node:fs';
import type { Message } from '../../shared/model/chat.ts';
import { LINE_TEXT_MAX } from '../../shared/model/task-center.ts';
import { asStored, notesOf, withNote } from '../../shared/voice/heard.ts';
import { cleanMarks, type MarkedText } from '../../shared/voice/marks.ts';
import { notesMissing } from '../../shared/voice/notes.ts';
import { piecePrompt } from '../../shared/voice/pieces.ts';
import { isNotTranscript } from '../../shared/voice/not-transcript.ts';
import { echoesContext, retakePrompt, type RetakeContext } from '../../shared/voice/retake-prompt.ts';
import { putSpan } from '../../shared/voice/span-text.ts';
import type { SpokenFrom } from '../../shared/voice/spoken-from.ts';
import type { RuntimeServices } from '../contracts.ts';
import { MessageRepo } from '../chat/message-repo.ts';
import { namesFollow } from '../tasks/spoken-title.ts';
import { chatTitleFor, memberName } from '../chat/titles.ts';
import { wordsOf } from '../../shared/text/plugin-label.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { accountCharge } from '../../shared/model/charge.ts';
import type { PlanUse } from '../../shared/model/plan-reserve.ts';
import { paidAllowed, paidCause } from '../accounts/paid-lock.ts';
import { createListener, hearsInTurn, listenOptions, type ListenInput, type Listener } from '../decision/listener.ts';
import { isCallTranscript } from '../calls/recording-text.ts';
import { dictated } from '../media/dictation.ts';
import { storedForAgent, storedHearing, storeHearing } from './hear-file.ts';
import { heardAs, inPieces, TOO_LONG } from './hear-pieces.ts';
import { BLOCKED, listenNoted, type NotedAsk } from './listen-noted.ts';
import { LISTEN_TIMEOUT_MS, listenSkip } from './listen-transcribe.ts';
import { planFirst } from './plan-hear.ts';
import { sameWords, spokenOf, typedOf, type Spoken, type Take } from './spoken-takes.ts';

/** A message older than this is not heard again (rows a linked PC brings later, old edits). */
export const RETAKE_FRESH_MS = 10 * 60_000;
/** The chat lines the listener reads as context. */
const CONTEXT_LINES = 6;

export type RetakeChoice = 'auto' | 'off';

type Retakes = Pick<RuntimeServices, 'accounts' | 'catalog' | 'settings'> & Partial<Pick<RuntimeServices, 'clock'>>;

export function retakeChoice(s: Pick<RuntimeServices, 'settings'>): RetakeChoice {
  try { return s.settings.get().voice?.retake === 'off' ? 'off' : 'auto'; } catch { return 'auto'; }
}

/**
 * The accounts kept out of a hearing-again turn, or undefined when no free or plan account may hear one now: the
 * pay-per-use keys always, everything under 'off'. `use`: 'dictation' for the person's own words (plan-reserve.ts).
 */
export function retakeAvoid(s: Retakes, use?: PlanUse): string[] | undefined {
  if (retakeChoice(s) === 'off') return undefined;
  let options: ReturnType<typeof listenOptions>;
  try { options = listenOptions(s, 'stt', use); } catch { return undefined; }
  const paid = new Set(options.paid.map((account) => account.id));
  const kept = new Set([...paid, ...(options.scoped ?? [])]);
  let open = false;
  for (const model of options.models) {
    for (const account of s.accounts.candidates(model.engine, model.model, use)) {
      if (kept.has(account.id) || account.provider !== model.provider || (model.accounts.length && !model.accounts.includes(account.id))) continue;
      open = true;
    }
  }
  return open ? [...paid] : undefined;
}

/** How long a hearing again waits for fresh quota readings of the plans that could hear it (accounts.checkNow). */
export const QUOTA_READ_MS = 8_000;

/**
 * 2.1.84: plan accounts that hear, kept out only for a missing or old quota reading (paid-lock.ts 'extra_usage_unverified'
 * while paid use is off) – a fresh one may let them hear; [] when none, or no way to read.
 */
export function unreadPlans(s: Retakes & Partial<Pick<RuntimeServices, 'clock'>>, readable = true, use?: PlanUse): string[] {
  if ((readable && !s.accounts.checkNow) || paidAllowed(s.settings)) return [];
  const now = s.clock?.now() ?? Date.now();
  let options: ReturnType<typeof listenOptions>;
  try { options = listenOptions(s, 'stt', use); } catch { return []; }
  const ids = new Set<string>();
  for (const model of options.models) {
    for (const account of s.accounts.candidates(model.engine, model.model, use)) {
      if (account.provider !== model.provider || (model.accounts.length && !model.accounts.includes(account.id))) continue;
      if (accountCharge(account) === 'plan' && paidCause(account, now, model.model) === 'extra_usage_unverified') ids.add(account.id);
    }
  }
  return [...ids];
}

/** The reason logged for a hearing that broke off (no network, a limit): the only one tried again (once). */
const FAILED = 'the hearing failed';

/** The reason logged for a recording without words. */
const SILENT = 'the hearing model heard no speech';

/** The reason logged for an answer echoesContext caught. */
const ECHOED = 'the hearing model wrote an earlier line of the chat, not this recording (the plain text stays)';

/** The reason logged when a plan that hears is kept out only because its quota has not been read (paid-lock.ts). */
const QUOTA_UNREAD = 'a plan that hears is kept out until its quota is read (no fresh reading yet)';

/** What one recording's hearing again gave: its words with their notes, or why there is none (for the log, no words). */
interface Heard { better?: MarkedText; reason?: string; data?: Record<string, unknown> }
/** A recording's one hearing again: running, or done with what it gave (no `better`: it gave no text). */
interface Job { heard: Promise<Heard>; done?: true; failed?: true; better?: MarkedText }
/** What its hearing is told beside the sound; `use` 'dictation': the person's own words, else an agent's use of a plan. */
interface Ask { fast: string; signal?: AbortSignal; conversationId?: string; beforeSeq?: number; what?: string; typed?: string; from?: SpokenFrom; use?: PlanUse }

/** How long a turn waits for a recording's hearing-again before it reads the fast transcript (the hearing goes on). */
export const FILE_RETAKE_WAIT_MS = 60_000;
/** The newest recordings whose hearing again is remembered (never twice; a draft's words are known when its line comes). */
const JOBS_KEPT = 300;

const retakes = new WeakMap<object, VoiceRetake>();
/** The runtime's hearing-again (chat/delivery.ts waits for it), or undefined (tests, headless setups). */
export const retakeOf = (services: object): VoiceRetake | undefined => retakes.get(services);
/** The hearing-again for a reader on `model` when it cannot hear audio; undefined when it hears (it gets the sound itself). */
export const retakeFor = (services: object, model: Parameters<typeof hearsInTurn>[0]): VoiceRetake | undefined =>
  (hearsInTurn(model) ? undefined : retakeOf(services));

/** Waits for hearings-again (VoiceRetake.file) at most `ms`; they go on after it. */
export async function awaitRetakes(jobs: readonly Promise<unknown>[], ms = FILE_RETAKE_WAIT_MS): Promise<void> {
  if (!jobs.length) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((done) => { timer = setTimeout(done, ms); (timer as { unref?: () => void }).unref?.(); });
  await Promise.race([Promise.all(jobs), late]).finally(() => clearTimeout(timer));
}

export class VoiceRetake {
  private readonly services: () => RuntimeServices;
  private readonly listener?: Listener;
  private readonly running = new Map<string, Array<(message?: Message) => void>>();
  /** 2.1.114: every recording's one hearing again (fileId), whoever asked first – a draft, its sent line, a turn that reads the file. */
  private readonly jobs = new Map<string, Job>();
  /** Messages whose hearing again ran (or was tried): never twice. */
  private readonly tried = new Set<string>();
  /** Voice messages whose "not from the hearing model" line is in the log already: once each. */
  private readonly told = new Set<string>();

  constructor(services: () => RuntimeServices, listener?: Listener) {
    this.services = services;
    this.listener = listener;
    const s = services();
    retakes.set(s, this);
    for (const event of ['message.created', 'message.updated'] as const) s.bus.on(event, (message) => { this.start(message); }); // updated: a recording's body written by media/dictation.ts
  }

  /** The message would be heard again here and now (cheap, no network): its delivery may wait for it. */
  wants(message: Message): boolean {
    if (this.running.has(message.id)) return true;
    return !this.tried.has(message.id) && this.open(message) !== undefined && this.unheard(message) === undefined;
  }

  /** The line's takes that still hold the plain service's words, or miss the notes on them: not those whose better words stood in the draft already. */
  private open(message: Message): Spoken | undefined {
    const spoken = spokenOf(message);
    const noted = notesOf({ text: message.body, marks: message.meta?.marks });
    const takes = spoken?.takes.filter((take) => !this.had(take) || notesOf(this.had(take)!).some((note) => !noted.includes(note)));
    return takes?.length ? { ...spoken!, takes } : undefined;
  }

  /** The take's better words when they stand in its line already, in the line's own letters: at most their notes are missing there. */
  private had({ fileId, words }: Take): MarkedText | undefined {
    const better = this.jobs.get(fileId)?.better;
    return better && sameWords(better.text, words) ? { ...better, text: words } : undefined;
  }

  /** Why a fresh line's recordings are not heard again here (undefined: one is). 2.1.84: said once per message in the log
   * (start), so a case like company-8's "Verona" reads from runtime.log – never with words of the recording. */
  private unheard(message: Message): string | undefined {
    const spoken = this.open(message);
    if (!spoken) return 'no voice message';
    const s = this.services();
    if (s.clock.now() - message.createdAt > RETAKE_FRESH_MS) return 'older than 10 minutes';
    const why = spoken.takes.map((take) => this.skip(s, take.fileId, 'dictation'));
    return why.includes(undefined) ? undefined : why[0];
  }

  /** Why this recording is not heard again here (undefined: it is, or was). */
  private skip(s: RuntimeServices, fileId: string, use?: PlanUse): string | undefined {
    const job = this.jobs.get(fileId);
    if (job && !job.failed) return undefined;
    try {
      if (retakeChoice(s) === 'off') return 'hearing again is off (Settings › Voice)';
      const file = s.files.get(fileId);
      // only the PC the recording was made on hears it again: its bytes are here
      if (!file || !existsSync(s.files.path(fileId))) return 'the recording is not on this PC';
      const as = heardAs(s, file);
      if (!as) return 'this PC cannot decode the recording';
      if (as === 'pieces' && isCallTranscript(storedHearing(s.db, fileId))) return 'a call\'s recording: its transcript was heard turn by turn and knows who spoke';
      const skip = listenSkip(s, as === 'whole' ? file : { mime: 'audio/wav', name: 'piece.wav', size: 1 }, false, use);
      // 2.1.84 review: say what happened – a plan whose quota was not read is no pay-per-use key
      if (skip) return !/pay-per-use/.test(skip) ? skip : unreadPlans(s, false, use).length ? QUOTA_UNREAD : 'only a pay-per-use key hears, and hearing again never bills one';
      if (!retakeAvoid(s, use)) return unreadPlans(s, false, use).length ? QUOTA_UNREAD : 'no free or plan account may hear it';
      return undefined; // 2.1.84 review: also when every agent of the chat hears – the text is the hearing model's there too
    } catch (error) { return `the check failed: ${String((error as Error)?.message ?? error).slice(0, 80)}`; }
  }

  /** The one info line for a voice message whose text stays the plain service's (2.1.84): its id and why. */
  private untaken(s: RuntimeServices, messageId: string, reason: string, data: Record<string, unknown> = {}): void {
    if (this.told.has(messageId)) return;
    this.told.add(messageId);
    if (this.told.size > 500) this.told.delete(this.told.values().next().value!);
    s.log.info('voice message text not from the hearing model', { messageId, reason, ...data });
  }

  /** Calls `done` once the message's hearing-again ended (with the updated message when its text changed); false: none runs. */
  whenDone(messageId: string, done: (message?: Message) => void): boolean {
    const waiting = this.running.get(messageId);
    if (!waiting) return false;
    waiting.push(done);
    return true;
  }

  /** Starts the message's hearing-again when it wants one and calls `done` at its end; false: none runs (nothing to wait for). */
  hold(message: Message, done: (message?: Message) => void): boolean {
    this.start(message);
    return this.whenDone(message.id, done);
  }

  /** Starts the hearing-again of a message that wants one; true when it runs. */
  start(message: Message): boolean {
    if (this.running.has(message.id)) return false;
    if (!this.wants(message)) {
      const why = !this.tried.has(message.id) && this.open(message) ? this.unheard(message) : undefined;
      if (why && this.afterReading(message, why)) return true;
      if (why && why !== 'older than 10 minutes') this.untaken(this.services(), message.id, why);
      return false;
    }
    this.running.set(message.id, []);
    this.remember(message.id);
    void this.hear(message).then((updated) => this.finish(message.id, updated), () => this.finish(message.id));
    return true;
  }

  /** 2.1.84: a line no plan may hear only for a missing quota reading waits for that reading (quota), as for a hearing. True: that runs. */
  private afterReading(message: Message, why: string): boolean {
    const s = this.services();
    const read = why === QUOTA_UNREAD ? this.quota(s, 'dictation') : undefined;
    if (!read) return false;
    this.running.set(message.id, []);
    this.remember(message.id);
    void read.then(async () => {
      const still = this.unheard(message);
      if (still) { this.untaken(s, message.id, `${still} (the plans' quota was read again first)`); return undefined; }
      return this.hear(message);
    }).then((updated) => this.finish(message.id, updated), () => this.finish(message.id));
    return true;
  }

  /** The plans kept out only because their quota readings are missing or old are read now, at most QUOTA_READ_MS; undefined: none is. */
  private quota(s: RuntimeServices, use?: PlanUse): Promise<void> | undefined {
    let plans: string[];
    try { plans = unreadPlans(s, true, use); } catch { plans = []; }
    return plans.length ? awaitRetakes(plans.map((id) => s.accounts.checkNow!(id).catch(() => undefined)), QUOTA_READ_MS) : undefined;
  }

  busy(): boolean { return this.running.size > 0 || [...this.jobs.values()].some((job) => !job.done); }

  /**
   * Rule 3 for a recording that is no voice message (owner 20.12.2026: "the same voice system applies everywhere"): a file
   * a person attached, a to-do's or an answer's recording, the float bar's takes. Cheap, no network: it would be heard again
   * here and now – being heard, or not yet tried, not part of a line's words (start() hears those), its bytes on this PC, a
   * format it decodes (hear-pieces.ts), a free or plan account allowed. Its reader's ears are the caller's check (context/attachments.ts).
   */
  wantsFile(fileId: string): boolean {
    const s = this.services();
    if (dictated(s.db, fileId)) return false;
    const job = this.jobs.get(fileId);
    return job ? !job.done : this.skip(s, fileId) === undefined;
  }

  /**
   * Hears the recording again and stores its words and notes with the file (storeHearing: every later reader
   * gets them), once; resolves true when a text was stored. `conversationId`: the chat it was posted in (its lines and
   * people are the context). The caller bounds its wait (FILE_RETAKE_WAIT_MS); the hearing goes on without it.
   */
  async file(fileId: string, conversationId?: string): Promise<boolean> {
    if (!this.wantsFile(fileId)) return false;
    const s = this.services();
    return (await this.worded(s, fileId, { fast: storedForAgent(s.db, fileId) ?? '', conversationId, what: 'recording' })).better !== undefined;
  }

  /**
   * 2.1.114 (owner 20.12.2026: a take ended with Stop gets the hearing model's words in the field too): the better words of a
   * take in a draft or a task's line, with their notes; no `better`: the plain ones stay. The line sent later finds this
   * hearing (jobs). `missed`: nothing here could hear it now – the person's phone may still ask; not for silence, a stopped answer or 'off'.
   */
  async best(fileId: string, ask: Pick<Ask, 'fast' | 'conversationId' | 'typed' | 'from' | 'what' | 'signal' | 'use'>): Promise<{ better?: MarkedText; missed?: true }> {
    const s = this.services();
    if (this.skip(s, fileId, ask.use) === QUOTA_UNREAD) await this.quota(s, ask.use);
    if (ask.signal?.aborted) return {};
    const { better, reason } = await this.worded(s, fileId, ask);
    if (ask.signal?.aborted) return {};
    if (better) return { better };
    return reason === SILENT || reason === BLOCKED || retakeChoice(s) === 'off' ? {} : { missed: true };
  }

  /** The recording's hearing; none is one log line with the reason, never words. */
  private async worded(s: RuntimeServices, fileId: string, ask: Ask): Promise<Heard> {
    const heard = await this.once(s, fileId, ask);
    if (!ask.signal?.aborted && !heard.better) s.log.info('recording not heard again', { fileId, reason: heard.reason, ...heard.data });
    return heard;
  }

  /**
   * The recording's one hearing again: the running or finished one, else a new one – its text is stored with the file. One that
   * failed on the way (no network, a limit) while its words stood in a draft gets its second try when the line is sent.
   */
  private once(s: RuntimeServices, fileId: string, ask: Ask): Promise<Heard> {
    const known = this.jobs.get(fileId);
    if (known && !(known.failed && ask.beforeSeq !== undefined)) return known.heard;
    const why = this.skip(s, fileId, ask.use);
    if (why) return Promise.resolve({ reason: why });
    const job: Job = { heard: this.listenTo(s, fileId, ask).catch((): Heard => ({ reason: FAILED })).then((heard) => {
      if (!ask.signal?.aborted && heard.better) { storeHearing(s, fileId, asStored(heard.better)); job.better = heard.better; }
      if (heard.reason === FAILED) job.failed = true;
      job.done = true;
      return heard;
    }) };
    this.jobs.set(fileId, job);
    if (this.jobs.size > JOBS_KEPT) for (const [id, old] of this.jobs) if (old.done) { this.jobs.delete(id); break; }
    return job.heard;
  }
  private remember(messageId: string): void {
    this.tried.add(messageId);
    if (this.tried.size > 500) this.tried.delete(this.tried.values().next().value!);
  }
  private finish(id: string, updated?: Message): void {
    const waiting = this.running.get(id) ?? [];
    this.running.delete(id);
    for (const done of waiting) { try { done(updated); } catch { /* a waiter's own trouble */ } }
  }

  private async hear(message: Message): Promise<Message | undefined> {
    const s = this.services();
    const spoken = this.open(message)!;
    const ask = { use: 'dictation' as const, conversationId: message.conversationId, beforeSeq: message.seq, typed: spoken.whole ? '' : typedOf(message), from: message.meta?.speech?.from ?? (message.meta?.via === 'phone' ? { way: 'bubble' as const } : undefined) };
    const heard = await Promise.all(spoken.takes.map(async (take) => ({ take, ...(this.had(take) ? { better: this.had(take) } : await this.once(s, take.fileId, { ...ask, fast: take.words })) })));
    const missed = heard.find((one) => !one.better);
    if (missed) this.untaken(s, message.id, missed.reason ?? FAILED, missed.data);
    if (heard.every((one) => !one.better)) return undefined;
    const written = this.write(s, message.id, spoken, heard);
    if (!written) this.untaken(s, message.id, 'the words were changed meanwhile (kept as they are)');
    return written;
  }

  /**
   * The one hearing-again (a voice message's, a draft take's, a recording's; a long one in pieces): the plan's hearing model
   * directly (plan-hear.ts), else the listener at low effort, the strongest model that hears first, no pay-per-use key.
   */
  private async listenTo(s: RuntimeServices, fileId: string, ask: Ask): Promise<Heard> {
    const file = s.files.get(fileId)!;
    const context = this.context(s, ask);
    const avoid = retakeAvoid(s, ask.use) ?? [];
    const listen = this.listener ?? planFirst(s, createListener({ engines: s.engines, router: s.router, accounts: s.accounts, catalog: s.catalog, paths: s.paths, clock: s.clock, settings: s.settings, notifications: s.notifications, timeoutMs: LISTEN_TIMEOUT_MS }), {}, ask.use);
    const hear = async (audio: ListenInput['audio'], prompt: NotedAsk['prompt'], part?: number): Promise<MarkedText> => {
      const better = await listenNoted(listen, { input: { audio, signal: ask.signal, allowPaid: false, use: 'stt', avoid, effort: 'low', best: true }, prompt, fast: ask.fast, part });
      // before it is stored: an echo of the chat is neither the line's words nor the file's (review n2)
      if (echoesContext(better.text, context.lines, ask.fast)) throw new WorkforceError('unavailable', ECHOED);
      return better;
    };
    try {
      const prompt: NotedAsk['prompt'] = (form) => retakePrompt(context, form);
      const better = heardAs(s, file) === 'pieces'
        ? await inPieces(s, fileId, ({ audio, index, before }) => hear(audio, (form) => piecePrompt(prompt(form), index, before), index + 1))
        : await hear({ path: await s.files.local(fileId), name: file.name, mime: file.mime }, prompt);
      return better.text.trim() ? { better } : { reason: SILENT };
    } catch (error) {
      const said = String((error as Error)?.message ?? error);
      if (said === BLOCKED && ask.fast.trim()) return { better: withNote({ text: ask.fast.trim() }, notesMissing()), reason: said }; // the plain words, and the agent knows that no notes came
      if (said === ECHOED || said === TOO_LONG || said === BLOCKED) return { reason: said };
      const details = error instanceof WorkforceError ? error.details ?? {} : {};
      return { reason: isNotTranscript(error) ? 'the hearing model gave no transcript' : FAILED, data: {
        fileId, error: said.slice(0, 160), code: (error as WorkforceError)?.code,
        ...(typeof details.modelId === 'string' ? { modelId: details.modelId } : {}), ...(typeof details.accountId === 'string' ? { accountId: details.accountId } : {}),
        ...(Array.isArray(details.tried) ? { tried: details.tried } : {}),
      } };
    }
  }

  /** What helps the listener: the chat's last lines before `beforeSeq` (the newest without), its people, the learned words. */
  private context(s: RuntimeServices, { fast, conversationId, beforeSeq, what, typed, from }: Ask): RetakeContext {
    const name = (id: string) => memberName(s, id) ?? (id === 'human' ? 'the person' : id);
    let lines: string[] = [];
    let people: string[] = [];
    if (conversationId) {
      try {
        lines = new MessageRepo(s.db).page(conversationId, { ...(beforeSeq !== undefined ? { beforeSeq } : {}), limit: CONTEXT_LINES })
          .filter((line) => line.kind === 'text' && line.body.trim())
          .map((line) => `${name(line.authorId)}: ${wordsOf(line.authorId, line.body).replace(/\s+/g, ' ').slice(0, 300)}`);
        people = s.chats.members(conversationId).filter((member) => !member.leftAt).map((member) => name(member.memberId));
      } catch { /* no context */ }
    }
    let vocabulary: string | undefined;
    try { vocabulary = s.settings.get().voice?.vocabulary?.join(', '); } catch { /* none */ }
    // a task's title, or a title someone gave the chat – a derived one may be this very message's plain text
    let topic = '';
    try {
      const chat = conversationId ? s.chats.get(conversationId) : undefined;
      topic = conversationId && s.tasks?.get(conversationId) ? chatTitleFor(s, conversationId, HUMAN_ID) : chat?.titleNamed ? chat.title ?? '' : '';
    } catch { /* no title */ }
    return { fast, lines, people: [...new Set(people)], ...(vocabulary ? { vocabulary } : {}), ...(topic.trim() ? { topic } : {}), ...(what ? { what } : {}), ...(typed ? { typed } : {}), ...(from ? { from } : {}) };
  }

  /** The better words with their notes in place of the fast ones, take by take – only while nobody changed the body they were heard for. */
  private write(s: RuntimeServices, id: string, spoken: Spoken, heard: ReadonlyArray<Heard & { take: Take }>): Message | undefined {
    const repo = new MessageRepo(s.db);
    const message = repo.get(id);
    if (!message || message.body !== spoken.body) return undefined;
    const { marks: fast, dictation, ...meta } = message.meta ?? {};
    let next: MarkedText = { text: message.body, marks: fast };
    for (const { take, better } of [...heard].sort((a, b) => b.take.start - a.take.start)) // from the last on: the offsets before it hold
      if (better) next = spoken.whole ? better : putSpan(next.text, next.marks, { start: take.start, end: take.end, file: take.fileId }, better);
    const body = next.text.length > LINE_TEXT_MAX ? `${next.text.slice(0, LINE_TEXT_MAX)}…` : next.text;
    const kept = next.marks ? cleanMarks(body, next.marks) : undefined;
    // whom the new words name, else the agent it replies to (as send and edit decide); a name only the plain text had goes
    if (body !== message.body) message.mentions = s.chats.addressedBy(message, body);
    message.body = body;
    message.meta = { ...meta, ...(dictation ? { dictation: { ...(dictation as object), retake: true } } : {}), ...(kept ? { marks: kept } : {}) } as Message['meta'];
    repo.update(message);
    namesFollow(s, message, spoken.body);
    s.bus.emit('message.updated', message);
    return message;
  }
}
