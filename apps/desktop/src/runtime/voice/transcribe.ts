// Speech to text – one instance, RuntimeServices.stt. Everything that turns audio into text asks the ONE job `hearFile`
// (Einfach-Runde 29.11.2026: one hearing job (hearFile) on one chain; no correction pass): the page's live dictation (RPC
// voice.transcribe, a thin door onto it), a voice message heard on arrival (media/dictation.ts) and an agent hearing a
// recording (context/attachments.ts, media.transcribe). The text is stored once with the file (hear-file.ts) and the next
// ask is answered from it – the chain runs once per file. One chain of ways (flow/ways.ts tryWays), in the order the
// person's choice (routing.stt) makes (hear-file.ts hearingOrder):
//   "local"           this device's own speech model and nothing else (the person chose it for privacy or cost);
//   "auto" / "codex"  1. the ChatGPT plan's endpoint (plan-transcribe.ts, when a plan login is here), 2. a listening
//                     (multimodal) model on a free or plan account (listen-transcribe.ts) – it understands speech and
//                     meaning, so no second model corrects it – 3. the configured speech-to-text endpoint (models/
//                     functions.ts, OpenAI-compatible /audio/transcriptions, transcribe-endpoint.ts), 4. another plan
//                     login that hears (functions.ts STT_LOGINS: Google Antigravity; before 3 when 3 bills per use),
//                     5. another online PC of the same person, with its own ways (linked-hearing.ts, 7.1.15), 6. this
//                     device's model when one is downloaded (local/service.ts; WAV/PCM itself, other formats
//                     through the desktop app's decoder, media/hear-any.ts). A listening model that bills per use comes
//                     after what is free or in a plan (hear-file.ts hearingOrder); a take only this device's model could
//                     hear is answered `fallback`, and the log names why each way before it was left out;
//   "antigravity"     that login first (the ChatGPT plan is not asked), then 2, 3, 5 and 6;
//   a model id        that endpoint first (no plan is asked), then a listening model, another PC, this device's model;
//   "off"             none.
// A way that cannot run now (not set up, cannot read the format) is skipped, a way that fails moves on to the next. When
// no way hears it the error says what is missing, in plain words; the recording stays where it is (the callers keep it).
// A dictation (text for the person's field) asks a listening model to write what it is unsure about as the likeliest word
// and the alternatives in brackets ("Kasse [oder: Tasse]", listen-transcribe.ts) and marks this device's model's weakest
// words (shared/voice/marks.ts); a file read by an agent gets neither. A dictation the recognizer heard no words in is empty
// text ({ text: '' }), not a failure (SM9); a file with no words is the error "no usable text". The silence check
// (shared/voice/voiced.ts: a WAV piece without voice – the pause before Stop, a tap, room noise – reaches no recognizer)
// happens once, at the start of hearFile. A service or a listener gets no English hint on a device whose OS speaks another
// language (local/service.ts serviceLanguage: it detects). A decode hears a recording's first 20 minutes: such a result is
// `partial`, and a file's text then starts with partialNote's line. A heard dictation take (the caller's fresh upload only)
// goes to the blob clean-up, due after a hold (files/cleanup.ts).
// B-082: voice.transcribe answers plain text with the unsure places as spans beside it. `before` (text heard earlier in the
// same take) goes along as the listener's context. `live` (a spoken conversation line) is never marked. F27 (16.11.2026):
// the answer names who heard it (`by`) and whether the plan was asked first and gave no text (`planMissed`), so the person
// learns why a dictation came back marked (ui/lib/dictation.ts). The earlier extra text-model "correction" of a local
// dictation (16.11.2026) is gone: a model that hears transcribes by itself, the local model only when the person chose it
// (or as the last way), never both against each other.
// 30.11.2026 (feedback 3EF84743): while paid use is off a speech-to-text model on an account billed per use serves no
// take, chosen in Settings or not (accounts/paid-lock.ts), checked again right before each request.
// Owns: the chain and its order, the one job with its stored text and user-safe errors. Never: logs or returns the key or
// the provider's raw error body, or sends audio anywhere but the one endpoint or listener, or the person's own other PC.

import type { RuntimeServices, SpeechToText, SpeechToTextState } from '../contracts.ts';
import type { VoiceApi } from '../rpc/extras.ts';
import type { ClaudeHearing } from './claude/hearing.ts';
import { NO_TRANSCRIPTION, type Account } from '../../shared/model/providers.ts';
import type { FileRef } from '../../shared/model/system.ts';
import { toErrorData, WorkforceError } from '../../shared/errors.ts';
import { vocabularyPrompt } from '../../shared/voice/vocabulary.ts';
import { accountTerms, isOnlyAccountName, withoutAccounts } from '../../shared/voice/hint.ts';
import { markUncertainWords } from '../../shared/voice/marks.ts';
import { endpointFor } from '../engines/http/common.ts';
import { reclaimerOf } from '../files/cleanup.ts';
import { functionStatus } from '../models/functions.ts';
import { assertChargeAllowed, paidOffError } from '../accounts/paid-lock.ts';
import type { LocalSpeechModels } from '../../shared/model/local-speech-models.ts';
import type { HeardBy } from '../../shared/api/methods-app.ts';
import { canHearRoom, hearRoom } from './hear-room.ts';
import { planHears, USE_LOCAL, useValue } from '../../shared/model/models-uses.ts';
import { readsTake, serviceLanguage, type LocalSpeech } from './local/service.ts';
import { systemEnvironment } from '../settings/defaults.ts';
import { NO_TEXT, spokenText } from '../../shared/voice/not-transcript.ts';
import { listenerReady, listenSkip, listenTranscript, transcriptionAsk } from './listen-transcribe.ts';
import { audioExtension, endpointHeard, uploadOf, uploadWay, type FetchFn, type Heard } from './transcribe-endpoint.ts';
import type { Listener } from '../decision/listener.ts';
import { planMissing, planReady, planTranscribe, type PlanTranscription } from './plan-transcribe.ts';
import { missOf, NoWay, tryWays, type Miss, type WaysResult, type Way } from '../flow/ways.ts';
import { LinkedHearing, NO_LINKED_PC } from './linked-hearing.ts';
import { HEARD_TAKE_HOLD_MS, recognitionFile } from './recognition-file.ts';
import {
  chainReason, doubtedHearing, hearerRests, hearingLogin, hearingWays, shapeHearing, storedHearing, storeHearing, withPartialNote, type HearingWay, type Hearing, type HearOptions,
} from './hear-file.ts';

export { audioExtension, languageCode, MAX_AUDIO_BYTES } from './transcribe-endpoint.ts';
export { HEARD_TAKE_HOLD_MS, VOICE_CHECK_MAX_BYTES } from './recognition-file.ts';
export type { FetchFn, Heard, HeardPart } from './transcribe-endpoint.ts';
export type { HearOptions, Hearing } from './hear-file.ts';

const NOT_SET_UP = 'Speech to text is not set up yet: nothing here can turn speech into text – no ChatGPT or Google Antigravity login, no model that listens, no transcription service and no downloaded speech model. Ask the AI to download a speech model, or connect an OpenAI or OpenAI-compatible account with a transcription model (Settings › Models).';
const LOCAL_MISSING = 'You chose this device\'s own speech model for speech to text, and none is downloaded yet. Ask the AI to download one or to choose another way.';
/** Why a way is left out when nothing for it is connected here: no reason to tell the person. */
const NOTHING_THERE: ReadonlySet<string> = new Set(['no_plan_login', 'no plan transcription', 'no plan login that hears', 'no speech-to-text model chosen', 'no connected model hears audio', NO_LINKED_PC]);
/** Other PCs were asked and none of them can hear at all (linked-hearing.ts): as if there were none. */
const nobodyHears = (miss: Miss): boolean => miss.way === 'linked' && miss.error !== undefined && toErrorData(miss.error).code === 'not_found';
/** A way before the local model that was there but failed or was left out (not: one nothing is connected for). */
const betterWayMissed = (miss: Miss): boolean => miss.way !== 'local' && !nobodyHears(miss) && (miss.error !== undefined || (miss.skipped !== undefined && !NOTHING_THERE.has(miss.skipped)));
/** Only successful original takes still fresh at completion qualify for cleanup. */
export const FRESH_TAKE_MS = 5 * 60_000;

export interface TranscriberDeps {
  services: () => RuntimeServices;
  fetch?: FetchFn;
  timeoutMs?: number; // per request, default 120 s
  /** This device's local speech models (absent: the plan, a listener and the service only). */
  local?: LocalSpeech;
  /** The listening turn (default: decision/listener.ts createListener over the services; tests). */
  listener?: Listener;
  /** The OS locale (default: Intl, settings/defaults.ts systemEnvironment). */
  systemLocale?: () => string;
  /** The longest decoded piece one request uploads (default transcribe-endpoint.ts PIECE_MS; tests). */
  pieceMs?: number;
  /** B-088: the plan's transcription (default: plan-transcribe.ts, when a plan login is here; tests). */
  plan?: PlanTranscription;
  /** Claude Code at this PC's microphone: no way of this chain, only carried for its own RPC methods and the settings. */
  claude?: ClaudeHearing;
}

/** voice.transcribe's input (B-082: `before` – text heard earlier in this take, context; `live` – a spoken conversation line). */
export interface TranscribeInput { fileId: string; language?: string; chatId?: string; before?: string; voicedWindow?: boolean; live?: boolean }

/** What a way answers; `fallback` comes along when another PC's small model heard it. */
type Answer = Heard & Pick<Hearing, 'fallback'>;

export class Transcriber implements VoiceApi, SpeechToText {
  private readonly deps: TranscriberDeps;
  private readonly hearing = new Map<string, Promise<Hearing>>(); // fileId → the job running now (everyone who asks shares it)
  private queue: Promise<unknown> = Promise.resolve(); // files read by agents are heard one at a time
  private readonly linked = new LinkedHearing(); // the person's other PCs, asked when this one cannot

  constructor(deps: TranscriberDeps) {
    this.deps = deps;
  }

  state(): SpeechToTextState {
    const own = this.ownState();
    if (own !== 'missing') return own;
    try {
      const s = this.deps.services();
      return useValue(s.settings.get().routing, 'stt') !== USE_LOCAL && this.linked.near(s).length ? 'ready' : own; // another PC of the person hears it
    } catch {
      return own;
    }
  }

  /** Whether this PC hears with what is set up on it. */
  ownState(): SpeechToTextState {
    try {
      const s = this.deps.services();
      const status = functionStatus(s, 'stt');
      if (status.off) return 'off';
      if (this.deps.local?.sttModel()) return 'ready'; // this device's own model (also the only way when it is chosen)
      const routing = s.settings.get().routing;
      if (useValue(routing, 'stt') === USE_LOCAL) return 'missing'; // chosen, and none is downloaded
      if (planHears(routing) && (this.deps.plan || planReady(s))) return 'ready';
      if (hearingLogin(s)) return 'ready';
      if (!status.choice) return listenerReady(s) ? 'ready' : 'missing';
      const account = s.accounts.get(status.choice.accountId);
      return account?.enabled && !NO_TRANSCRIPTION.has(account.provider) ? 'ready' : 'missing';
    } catch {
      return 'missing';
    }
  }

  /**
   * The one job: the text of a stored recording. Answered from the text stored with the file when there is one (the chain
   * runs once per file); else one hearing – shared by everyone who asks for the same file meanwhile, files for agents one
   * at a time – whose text is stored. A dictation is plain text with its unsure places as `marks`, '' when no words were
   * heard; a file is plain text, and rejects with "no usable text" when nothing was said. Rejects with a user-safe
   * WorkforceError that says what is missing when no way hears it.
   */
  hearFile(fileId: string, options: HearOptions): Promise<Hearing> {
    const known = storedHearing(this.deps.services().db, fileId);
    const raw = known ? Promise.resolve<Hearing>({ text: known }) : this.job(fileId, options);
    return raw.then((heard) => shapeHearing(heard, options));
  }

  /**
   * Dictation and conversations (RPC voice.transcribe) – a thin door onto hearFile; '' when no words were heard. A heard take
   * only carried its words, so it goes to the blob clean-up – due after the hold, since the runtime cannot tell
   * whether the answer arrived – and only the caller's fresh upload (a chat device may name any file here). The
   * clean-up keeps what a draft or a message uses; a failed take stays: the composer may attach it.
   */
  async transcribe(input: TranscribeInput): Promise<Hearing> {
    const heard = await this.hearFile(input.fileId, {
      purpose: 'dictation', language: input.language, chatId: input.chatId, before: input.before, voicedWindow: input.voicedWindow, ...(input.live ? { live: true } : {}),
    });
    this.release(input.fileId);
    return heard;
  }

  /**
   * 7.1.15: a recording another PC of the person could not hear (linked-hearing.ts serveHearing): this PC's own ways only,
   * so the question ends here. Its own hearing, not the shared one of `job`: that one may be waiting for the PC that asks.
   */
  async hearAlone(fileId: string, options: HearOptions): Promise<Hearing> {
    if (!storedHearing(this.deps.services().db, fileId) && this.ownState() !== 'ready') throw new WorkforceError('not_found', 'Nothing on this PC turns speech into text now.');
    return this.hearOnce(fileId, options, true);
  }

  /** Queues the caller's fresh take for the blob clean-up, due after HEARD_TAKE_HOLD_MS (see transcribe). */
  private release(fileId: string): void {
    const s = this.deps.services();
    try {
      const now = s.clock.now();
      const take = s.files.get(fileId);
      if (!take || now - take.createdAt > FRESH_TAKE_MS) return;
      reclaimerOf(s.files)?.reclaim([fileId], { notBefore: now + HEARD_TAKE_HOLD_MS });
    } catch { /* the clean-up logs its own failures */ }
  }

  private job(fileId: string, options: HearOptions): Promise<Hearing> {
    const running = this.hearing.get(fileId);
    if (running) return running;
    const start = () => this.hearOnce(fileId, options);
    const agent = options.purpose === 'file';
    const job = agent ? this.queue.then(start) : start();
    if (agent) this.queue = job.catch(() => undefined);
    this.hearing.set(fileId, job);
    const done = () => { this.hearing.delete(fileId); };
    job.then(done, done);
    return job;
  }

  /** One hearing: the silence check, the chain (`alone`: without another PC), the secret clean-up and the stored text. Its text still holds inline marks. */
  private async hearOnce(fileId: string, options: HearOptions, alone = false): Promise<Hearing> {
    const s = this.deps.services();
    const known = storedHearing(s.db, fileId); // an earlier caller in the queue may have heard it already
    if (known) return { text: known };
    const ref = s.files.get(fileId);
    if (!ref) throw new WorkforceError('not_found', 'The recording was not found. Record again.');
    if (!ref.size) throw new WorkforceError('bad_request', 'The recording is empty. Record again.');
    const audio = await recognitionFile(s, ref, options);
    if (!audio) return { text: '' };
    let heard: Hearing;
    try {
      options.signal?.throwIfAborted();
      heard = await this.chain(audio.ref, options, alone);
    } finally {
      // Only the derived copy is disposable on failure. Cache and release by the original id.
      audio.release?.();
    }
    let text = heard.text;
    if (isOnlyAccountName(text, this.accountTerms(s))) { // 08.12.2026: a recognizer's made-up login name is no speech
      s.log?.info?.('transcript was only an account name', { by: heard.by }); // never the words
      text = '';
    }
    try { text = s.secrets.redact(text); } catch { /* vault locked: the context redacts again before any engine sees it */ }
    const raw: Hearing = { ...heard, text };
    storeHearing(s, fileId, withPartialNote(raw));
    return raw;
  }

  private async chain(ref: FileRef, options: HearOptions, alone: boolean): Promise<Hearing & { by: HeardBy }> {
    const s = this.deps.services();
    const dictation = options.purpose === 'dictation';
    const local = this.deps.local;
    const model = local?.sttModel();
    const decodes = local?.hostDecodes() ?? false;
    const status = functionStatus(s, 'stt');
    const order = hearingWays(s).filter((way) => way !== 'linked' || !alone);
    const login = hearingLogin(s);
    const plan = order.includes('plan') ? this.deps.plan ?? (planReady(s) ? planTranscribe : undefined) : undefined;
    const upload = { bytes: ref.size, format: audioExtension(ref.mime, ref.name) ?? 'other' };
    const hint = serviceLanguage(options.language, this.systemLocale()); // no 'en' for speech of another language
    /** What a hearing model gets along with a dictation (a file: nothing). */
    const context = () => (dictation ? { ...this.dictationContext(s, options.chatId, options.before), alternatives: !options.live && !options.wordsOnly } : undefined);
    /** No words heard: '' for a dictation, a failure for a file (the next way is asked). */
    const worded = (text: string): Heard => {
      if (!text && !dictation) throw new WorkforceError('unavailable', NO_TEXT);
      return { text };
    };
    // Each way keeps its own limit inside (plan 45 s, the endpoint's timeoutMs 120 s, the listener 120 s, another PC 20 s).
    const all: Record<HearingWay, Way<Answer>> = {
      plan: { // B-088: whenever the plan's login is here, one request; its text is the text
        name: 'plan',
        skip: () => (plan ? undefined : planMissing(s) ?? 'no plan transcription'),
        run: async (signal) => {
          signal.throwIfAborted();
          const asked = Date.now();
          try {
            const heard = await plan!(s, ref, hint, this.deps.fetch, signal);
            s.log.info('plan transcription heard', { ms: Date.now() - asked, chars: heard.text.length, ...upload }); // measured, never the words
            return heard;
          } catch (error) {
            signal.throwIfAborted();
            s.log.info('plan transcription falls back', { code: error instanceof WorkforceError ? error.code : 'internal', ms: Date.now() - asked, ...upload });
            throw error;
          }
        },
      },
      listener: { // a model that hears: it transcribes by itself – nothing corrects it afterwards
        name: 'listener',
        skip: () => listenSkip(s, ref, !options.live),
        run: async (signal) => worded(await listenTranscript(s, ref, hint, this.deps.listener, context(), !options.live, signal)),
      },
      login: { // a plan login that hears (Google Antigravity): asked like a listening model, in its CLI
        name: 'login',
        skip: () => (!login ? 'no plan login that hears' : audioExtension(ref.mime, ref.name) && ref.size <= login.login.maxBytes ? undefined : 'cannot read this recording'),
        run: async (signal) => {
          const take = { path: await s.files.local(ref.id), extension: audioExtension(ref.mime, ref.name)!, ...transcriptionAsk(hint, context()) };
          signal.throwIfAborted();
          return worded(spokenText(await login!.login.run(s, login!.account, take, { signal })));
        },
      },
      service: {
        name: 'service',
        skip: () => (status.off ? 'turned off' : status.choice ? undefined : 'no speech-to-text model chosen'),
        run: (signal) => this.endpoint(s, ref, status.choice!, hint, dictation, signal),
      },
      linked: { // 7.1.15: the same recording, heard by another PC of the person with its own ways
        name: 'linked',
        skip: () => this.linked.skip(s, ref),
        run: (signal) => this.linked.hear(s, ref, options, signal),
      },
      local: {
        name: 'local',
        skip: () => (local && model ? undefined : 'no local speech model'),
        run: async (signal) => {
          signal.throwIfAborted();
          if (!readsTake(model!, ref.mime, ref.name, decodes)) {
            throw new WorkforceError('bad_request', decodes ? "This device's speech model cannot read this recording format." : "This device's speech model reads WAV recordings only; this recording is compressed.");
          }
          try {
            return await local!.hear({ fileId: ref.id, mime: ref.mime, name: ref.name, language: options.language, dictation });
          } catch (error) {
            if (error instanceof WorkforceError) s.log.info('local transcription falls back', { code: error.code });
            throw error;
          }
        },
      },
    };
    // 3.4.73: flow/ways.ts logs each way that was asked – which login or model heard it, or failed (the code only).
    const route = (name: string) => (name === 'plan' ? 'codex' : name === 'login' ? 'antigravity' : name === 'service' && status.choice ? `${status.choice.provider}:${status.choice.model}` : name);
    // A hearing that leaves ways out says why, in one line: a weak transcript is otherwise unexplained (16.11.2026, 12.12.2026).
    const skipped = (misses: readonly Miss[]) => {
      const out = misses.filter((miss) => miss.skipped !== undefined);
      if (out.length) s.log?.info?.('transcription ways skipped', Object.fromEntries(out.map((miss) => [miss.way, miss.skipped!]))); // ?.: service stubs without a log
    };
    let won: WaysResult<Answer>;
    try {
      // The local model answering with a non-WorkforceError (a bug) ends the chain; every other failure moves on.
      won = await tryWays(order.map((name) => all[name]), { signal: options.signal, log: { info: (message, data) => s.log?.info?.(message, data), line: (way) => `transcribe via ${route(way)}` }, movesOn: (error, way) => way !== 'local' || error instanceof WorkforceError });
    } catch (error) {
      options.signal?.throwIfAborted();
      if (!(error instanceof NoWay)) throw error;
      skipped(error.misses);
      const doubted = doubtedHearing(error.misses); // 2.1.84: no other way heard it again – a person may have said these words
      if (doubted !== undefined) return { text: doubted, by: 'listener' };
      const failed = missOf(error.misses, 'local'); // the local model's reason (memory, blocked engine) is the one the person can act on
      if (failed) throw failed;
      const last = chainReason(error.misses); // the plan's miss is told by the log and `planMissed`, not as the reason nothing is set up
      if (last !== undefined) throw last;
      if (status.off) throw new WorkforceError('unavailable', 'Speech to text is turned off (routing.stt in settings.json).');
      if (order[0] === 'local') throw new WorkforceError('unavailable', LOCAL_MISSING);
      if (status.locked) throw paidOffError(`speech to text here (routing.stt in settings.json) runs only on an account billed per use`, { purpose: 'transcription' });
      throw new WorkforceError('unavailable', status.settingUnavailable
        ? 'The chosen speech-to-text model is not available. Connect its account again or choose another one (routing.stt in settings.json).'
        : NOT_SET_UP);
    }
    const heard = won.value;
    skipped(won.misses);
    if (won.by === 'plan') return { ...heard, by: 'plan' };
    /** The answer of another way than the plan, named (and whether the plan was asked first). */
    const by = (way: HeardBy, answer: Answer) => ({ ...answer, by: way, ...(missOf(won.misses, 'plan') !== undefined ? { planMissed: true as const } : {}) });
    if (won.by !== 'local') return by(won.by === 'login' ? 'listener' : won.by as HeardBy, heard); // a login hears like a listening model
    // No words heard is no failure to fall back after (silence must not go on to a paid service).
    if (!heard.text && !dictation) throw new WorkforceError('unavailable', NO_TEXT);
    if (!dictation || !heard.text || options.live) return by('local', heard);
    // this device's model shows its weakest words; `fallback`: nobody chose it and a better way was there but left out or
    // failed (the page says so) – on a PC where nothing else is connected, the note would only be noise
    return { ...by('local', { ...heard, text: markUncertainWords(heard.text, heard.words) }), ...(order[0] !== 'local' && won.misses.some(betterWayMissed) ? { fallback: true as const } : {}) };
  }

  /** The take heard by the speech-to-text function model's transcription endpoint. */
  private async endpoint(s: RuntimeServices, ref: FileRef, choice: { accountId: string; model: string }, language: string | undefined, dictation: boolean, signal: AbortSignal): Promise<Heard> {
    const account: Account | undefined = s.accounts.get(choice.accountId);
    if (!account || !account.enabled) throw new WorkforceError('unavailable', 'The speech-to-text account is not available. Turn it on or connect another one (Settings › Models).');
    if (NO_TRANSCRIPTION.has(account.provider)) throw new WorkforceError('bad_request', 'This account offers no transcription endpoint. Connect an OpenAI or OpenAI-compatible account (Settings › Models).');
    const deepgram = account.provider === 'deepgram'; // its own request (transcribe-endpoint.ts)
    let url: string;
    try { url = deepgram ? `${endpointFor(account)}/listen?${new URLSearchParams({ model: choice.model, language: language ?? 'multi', smart_format: 'true', mip_opt_out: 'true' })}` : `${endpointFor(account)}/audio/transcriptions`; } catch (error) {
      throw new WorkforceError('bad_request', error instanceof Error ? error.message : 'The transcription account has no valid server URL.');
    }
    const way = uploadWay(s, ref); // as it is, or decoded (over 25 MB, a format the endpoint does not take)
    // the setting and the account as they are right before each request; first before the key is read
    const check = () => {
      signal.throwIfAborted();
      assertChargeAllowed(s.settings, s.accounts.get(account.id) ?? account, 'transcription', { now: s.clock?.now() ?? Date.now(), model: choice.model });
    };
    check();
    let key: string | undefined;
    try { key = await s.accounts.apiKey(account.id); } catch { key = undefined; }
    let prompt: string | undefined;
    try { prompt = vocabularyPrompt(s.settings.get().voice?.vocabulary, undefined, this.accountTerms(s)); } catch { prompt = undefined; }
    try {
      const upload = await uploadOf(s, ref, way, this.deps.pieceMs);
      return await endpointHeard({ url, key, model: choice.model, language, prompt, dictation, fetch: this.deps.fetch ?? fetch, timeoutMs: this.deps.timeoutMs ?? 120_000, before: check, ...(deepgram ? { deepgram: true as const } : {}) }, upload);
    } catch (error) {
      if (error instanceof WorkforceError) throw error;
      throw new WorkforceError('unavailable', 'The transcription failed.');
    }
  }

  /** What a listening model gets along with a dictation: the take's earlier text, the chat's last agent message (redacted) and the learned words. */
  private dictationContext(s: RuntimeServices, chatId: string | undefined, before?: string): { lastReply?: string; vocabulary?: string; before?: string } {
    const terms = this.accountTerms(s);
    let lastReply: string | undefined;
    if (chatId) {
      try {
        const row = s.db.get<{ body: string }>(`SELECT body FROM messages WHERE conversation_id = ? AND author_kind = 'agent' AND kind = 'text'
          AND state = 'final' AND body <> '' ORDER BY seq DESC LIMIT 1`, [chatId]);
        // 25.11.2026: no account address or name in a hint (shared/voice/hint.ts) – the recognizer wrote one for a piece without speech
        if (row?.body) lastReply = withoutAccounts(s.secrets.redact(row.body), terms) || undefined;
      } catch { lastReply = undefined; } // a locked vault or a missing chat: no context, never the raw text
    }
    let vocabulary: string | undefined;
    try { vocabulary = vocabularyPrompt(s.settings.get().voice?.vocabulary, undefined, terms); } catch { vocabulary = undefined; }
    const earlier = before?.trim() ? withoutAccounts(before.trim(), terms) : '';
    return { ...(earlier ? { before: earlier } : {}), ...(lastReply ? { lastReply } : {}), ...(vocabulary ? { vocabulary } : {}) };
  }

  /** What names this device's accounts – their addresses, name parts and labels – for the hints a recognizer is given (hint.ts). */
  private accountTerms(s: RuntimeServices): string[] {
    try { return accountTerms(s.accounts.list()); } catch { return []; }
  }

  private systemLocale(): string | undefined {
    try { return this.deps.systemLocale?.() ?? systemEnvironment().locale; } catch { return undefined; }
  }

  canHearRoom(): boolean { return canHearRoom(this.deps); }
  hearRoom(bytes: Uint8Array, signal: AbortSignal): Promise<string> { return hearRoom(this.deps, bytes, signal); }
  get claude(): ClaudeHearing | undefined { return this.deps.claude; }
  localModels(): LocalSpeechModels {
    const state = this.state(), claude = this.claude?.state();
    return { ...this.localSpeech().models(), hears: state === 'missing' && hearerRests(this.deps.services()) ? 'ready' : state, ...(claude ? { claude } : {}) };
  }
  hearLocal(bytes: Uint8Array): Promise<string> { return this.localSpeech().hearWav(bytes); }
  /**
   * SpeechToText.warm: when this PC's model is one of the ways that hear (not with hearing off or another choice without it).
   * It may come after a plan or service that hears first – the chain decides per take –, and then it loaded for nothing:
   * it leaves memory after the engine's idle time, as after any use, and the memory gate (engine.ts) still decides the load.
   */
  warm(): void {
    void this.deps.local?.ensureTurn(); // the call page's turn models (9 MB), once per PC data folder, when a call first starts
    try {
      if (!hearingWays(this.deps.services()).includes('local')) return;
      void this.deps.local?.warmHearing().catch(() => undefined); // a failure says nothing here – the first line's hearing does
    } catch { /* a stub without settings: nothing to warm */ }
  }
  pullLocal(id: string, options?: { choose?: () => boolean }): Promise<{ ok: true }> { return this.localSpeech().pull(id, options); }

  private localSpeech(): LocalSpeech {
    if (!this.deps.local) throw new WorkforceError('unavailable', 'Local speech is not available in this runtime.');
    return this.deps.local;
  }
}
