// Split from dictation.ts (file size limit): the notes a take says once (F27 fallbackNote, SMALL_MODEL_NOTE, TOO_LONG_NOTE) and
// whether this page can dictate now (recordingProblem, dictationNote: blocked, no microphone, the first speech model downloading).
// Owns: these words and the checks behind them. Never: opens a microphone or calls the runtime.
import { iosStoreTextOnly } from './store-text-only.ts';
import type { HeardBy } from '../../shared/api/methods-app.ts';
import { localSpeechModel } from '../../shared/model/local-speech-models.ts';
import { functionCandidates } from '../../shared/model/providers.ts';
import { useValue } from '../../shared/model/models-uses.ts';
import { pullPercent, running } from '../settings/speech-models-text.ts';
import { speechPulls, watchSpeechPulls } from '../settings/speech-models.ts';
import { nativeDictationMic } from './phone-audio.ts';
import { blockedNote } from './session.ts';
import { models, settings } from './store.ts';

/** F27: what finish() says once per take when the ChatGPT plan's dictation gave no text and `by` heard the take. */
export function fallbackNote(by: Exclude<HeardBy, 'plan'>): { title: string; body: string } {
  const who = by === 'local' ? 'This PC\'s speech model wrote it' : by === 'service' ? 'The transcription service wrote it' : by === 'linked' ? 'Another PC of yours wrote it' : 'A listening model wrote it';
  return { title: 'ChatGPT dictation was not reachable', body: by === 'service' || by === 'linked' ? `${who}.` : `${who}; unsure words are highlighted.` };
}

/** Said once per take when this PC's small model wrote it because no better way could (voice.transcribe `fallback`). */
export const SMALL_MODEL_NOTE = { title: 'Only the small local model wrote this', body: 'No better speech to text could run; unsure words are highlighted.' } as const;

/** Said when a voice message was asked for and the take is larger than a file of a message may be. */
export const TOO_LONG_NOTE = { title: 'Too long for a voice message', body: 'The recording is over 300 MB, so only its words go out.' } as const;

/** Why this app cannot record (the iPhone Store build never does), or undefined. */
export function recordingProblem(): string | undefined {
  return iosStoreTextOnly() ? 'Dictation is unavailable in this app.' : microphoneProblem();
}

/** Why this browser has no microphone for a call, or undefined. */
export function microphoneProblem(): string | undefined {
  const supported = typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof AudioContext !== 'undefined';
  if (supported) return undefined;
  if (typeof isSecureContext === 'boolean' && !isSecureContext) return 'Open the HTTPS address to dictate: browsers allow the microphone only there.';
  return 'This browser cannot record audio.';
}

/** "Speech model downloading NN %" while this PC's first speech model downloads and no transcription service could hear meanwhile. */
function downloadNote(): string | undefined {
  watchSpeechPulls();
  const current = settings.value;
  if (current?.voice?.localStt) return undefined;
  if (functionCandidates('stt', useValue(current?.routing, 'stt'), models.value).length) return undefined; // a service hears meanwhile
  const pull = Object.values(speechPulls.value).find((entry) => running(entry) && localSpeechModel(entry.id)?.purpose === 'stt');
  if (!pull) return undefined;
  return pull.state === 'unpacking' ? 'Speech model unpacking…' : `Speech model downloading ${pullPercent(pull)} %`;
}

/** Why the mic gives no text on this page right now (reactive), or undefined when it can dictate. */
export function dictationNote(): string | undefined {
  return blockedNote('voice.transcribe') ?? blockedNote('files.upload') ?? dictationProblem() ?? downloadNote();
}

// Native mic-only dictation does not require Web Audio. Calls and recorders still do.
export function dictationProblem(): string | undefined {
  return nativeDictationMic() ? undefined : recordingProblem();
}
