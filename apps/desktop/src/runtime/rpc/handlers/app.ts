// RPC handlers: feedback status/context, the app's look (theme.get – <data>/theme.css, runtime/root/theme.ts),
// onboarding and voice transcription.
// Owns: param checks and scope rules. Requests from a client are always authored by the human; `theme.get` is
// open to every authenticated device and to employees' devices (they all look the same). Dictation needs
// 'chat'; so do `feedback.status` (whether this build can send at all) and `feedback.context` (the window's own send asks what only the runtime knows).
// Einfach-Runde 29.11.2026: no report is created, kept, listed or sent here – each device writes its own row; the team inbox and setup are owner-only (handlers/feedback-inbox.ts).
// Onboarding stays owner-only. Local speech: voice.localModels and voice.speak need 'chat',
// voice.pullLocal (a download) is the owner's and – B-084 (D6) – the owner's phone's on a secure transport ('settings' + secure).
// Never: implements feedback/onboarding/voice behaviour (extras do), or uploads anything.

import { AUDIO_TAGGER, localSpeechIds } from '../../../shared/model/local-speech-models.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { readTheme } from '../../root/theme.ts';
import { bad, input, oneOf, onlyKeys, optBool, optId, optOneOf, optText, text, type Obj } from '../params.ts';
import type { Handler, HandlerTable } from '../table.ts';
import { register as registerVoiceRetry } from './voice-retry.ts';

const CHAT = { capability: 'chat' } as const;
/** B-084 (D6): the Models page's Download on my phone on a secure transport, like the PC. */
const SETTINGS_SECURE = { capability: 'settings', secure: true } as const;

const SHA256 = /^[0-9a-f]{64}$/;

function fileId(o: Obj, key: string): string {
  const value = o[key];
  if (typeof value !== 'string' || !SHA256.test(value)) bad(key, 'a file id');
  return value;
}

export function register(table: HandlerTable): void {
  registerVoiceRetry(table); // B-082: voice.retranscribe (handlers/voice-retry.ts)
  // ---------------------------------------------------------------- feedback
  // B-055: `receiving` (this PC holds the team's key: Settings › Feedback shows the inbox) only ever for the owner.
  table.add('feedback.status', (_params, ctx) => {
    const status = ctx.extras.feedback.status?.();
    return { sending: status?.sending === true, receiving: ctx.scope.kind === 'owner' && status?.receiving === true };
  }, CHAT);
  table.add('feedback.context', (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['text']);
    const body = text(o, 'text', { max: 20_000, multiline: true });
    return ctx.extras.feedback.context?.(body) ?? { text: body };
  }, CHAT);
  // ---------------------------------------------------------------- the app's look
  const theme: Handler<'theme.get'> = (_params, ctx) => ({ css: readTheme(ctx.services.paths.data, ctx.services.log) });
  table.add('theme.get', theme, 'any');
  table.addPerson('theme.get', theme); // an employee's device looks the same

  // ---------------------------------------------------------------- onboarding & import
  table.add('onboarding.reset', (_params, ctx) => { // "Set up team again" (owner only): the first-run layer again
    ctx.extras.onboarding.reset();
    return { ok: true };
  });
  // B-044: the first-run cards are through – the Manager's first chat and the app's start text there as the person's line (owner only).
  table.add('onboarding.start', (params, ctx) => {
    onlyKeys(input(params), []);
    return ctx.extras.onboarding.start();
  });

  // ---------------------------------------------------------------- voice
  table.add('voice.transcribe', (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['fileId', 'language', 'chatId', 'before', 'live']);
    const language = optText(o, 'language', { max: 16 });
    const chatId = optText(o, 'chatId', { max: 64 }); // the chat dictated into: its last agent message helps a listening model
    if (language !== undefined && !/^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$/.test(language)) bad('language', 'a language code like "de" or "en-US"');
    const before = optText(o, 'before', { max: 2_000, multiline: true, allowEmpty: true }); // B-082: the take's earlier text, context
    if (o.live !== undefined && o.live !== true) bad('live', 'true or left out');
    return ctx.extras.voice.transcribe({ fileId: fileId(o, 'fileId'), language, ...(chatId ? { chatId } : {}), ...(before ? { before } : {}), ...(o.live === true ? { live: true } : {}) });
  }, CHAT);
  // B-047 D14: local speech – the list and the voice for every chat device (the phone reads answers through
  // the PC's voice), the download (it writes to disk and chooses the model) for the owner and my phone on a secure transport.
  table.add('voice.localModels', (params, ctx) => {
    onlyKeys(input(params), []);
    return ctx.extras.voice.localModels();
  }, CHAT);
  table.add('voice.pullLocal', (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['id']);
    const id = text(o, 'id', { max: 80 });
    // B-058 (T7): also the sound tagger (only downloaded, never chosen)
    if (!localSpeechIds('stt').includes(id) && !localSpeechIds('tts').includes(id) && id !== AUDIO_TAGGER.id) bad('id', 'a local speech model id from voice.localModels');
    return ctx.extras.voice.pullLocal(id);
  }, SETTINGS_SECURE);
  table.add('voice.speak', (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['text', 'voice', 'language']);
    const voice = optText(o, 'voice', { max: 8 });
    if (voice !== undefined && !/^\d{1,2}$/.test(voice)) bad('voice', 'a speaker number like "0"');
    const language = optText(o, 'language', { max: 16 });
    if (language !== undefined && !/^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$/.test(language)) bad('language', 'a language code like "de" or "en-US"');
    return ctx.extras.voice.speak({ text: text(o, 'text', { max: 2_000, multiline: true }), voice, language });
  }, CHAT);
}
