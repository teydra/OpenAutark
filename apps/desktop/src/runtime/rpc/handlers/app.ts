// RPC handlers: feedback status/context, the app's look (theme.get – <data>/theme.css, runtime/root/theme.ts),
// onboarding and voice transcription.
// Owns: param checks and scope rules. Requests from a client are always authored by the human; `theme.get` is
// open to every authenticated device and to employees' devices (they all look the same). Dictation needs
// 'chat'; so do `feedback.status` (whether this build can send at all) and `feedback.context` (the window's own send asks what only the runtime knows).
// No report is created, kept, listed or sent here – each device writes its own row; the team inbox and setup are owner-only (handlers/feedback-inbox.ts).
// Onboarding stays owner-only. Local speech: voice.localModels and voice.speak need 'chat',
// voice.pullLocal (a download) is the owner's and – B-084 (D6) – the owner's phone's on a secure transport ('settings' + secure).
// Never: implements feedback/onboarding/voice behaviour (extras do), or uploads anything.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { AUDIO_TAGGER, localSpeechIds } from '../../../shared/model/local-speech-models.ts';
import { OLD_PROFILE_FILE, parseOldProfileNote } from '../../../shared/model/old-profile.ts';
import { readTheme } from '../../root/theme.ts';
import { bad, input, onlyKeys, optText, text, type Obj } from '../params.ts';
import type { HandlerTable } from '../table.ts';
import { register as registerVoiceRetry } from './voice-retry.ts';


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
  table.add('feedback.status', { agent: 'open', params: {
    type: 'object',
    description: '\'chat\' devices too (they may create and send reports): whether sending is set up in this build.',
    properties: {},
  } }, (_params, ctx) => {
    const status = ctx.extras.feedback.status?.();
    return { sending: status?.sending === true, receiving: ctx.scope.kind === 'owner' && status?.receiving === true };
  });
  table.add('feedback.context', { agent: 'message', params: {
    type: 'object',
    description: 'What only the runtime adds to a report the window seals itself (see FeedbackContext); never saves or sends anything.',
    properties: { text: { type: ['string', 'null'], maxLength: 20000 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const body = text(o, 'text', { max: 20_000, multiline: true });
    return ctx.extras.feedback.context?.(body) ?? { text: body };
  });
  // ---------------------------------------------------------------- the app's look
  table.add('theme.get', { agent: 'open', person: 'member', params: { // an employee's device looks the same
    type: 'object', description: 'The CSS of <data>/theme.css (\'\' = none); open to every device – phones look the same.', properties: {},
  } }, (_params, ctx) => ({ css: readTheme(ctx.services.paths.data, ctx.services.log) }));

  // ---------------------------------------------------------------- onboarding & import
  table.add('onboarding.reset', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'Owner only, "Set up team again": onboarding is open again (step \'ai\') – the first-run layer returns.',
    properties: {},
  } }, (_params, ctx) => { // "Set up team again" (owner only): the first-run layer again
    ctx.extras.onboarding.reset();
    return { ok: true };
  });
  // 04.12.2026: the desktop start set an old profile aside (main/old-profile.ts) – the first run says where it lies.
  table.add('onboarding.movedData', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'Owner only: where the earlier data lies when this start set an old profile aside (<data>/old-profile.json; null: nothing was moved).',
    properties: {},
    additionalProperties: false,
  } }, (_params, ctx) => {
    try {
      return { moved: parseOldProfileNote(readFileSync(path.join(ctx.services.paths.data, OLD_PROFILE_FILE), 'utf8')) ?? null };
    } catch {
      return { moved: null };
    }
  });
  // B-044: the first-run cards are through – the Manager's first chat and the app's start text there as the person's line (owner only).
  table.add('onboarding.start', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'Owner only: the first-run cards are through – step \'done\', the Manager\'s first chat (made when there is none) and the app\'s start text posted there as the person\'s own line (one ordinary message).',
    properties: {},
    additionalProperties: false,
  } }, (params, ctx) => {
    return ctx.extras.onboarding.start();
  });

  // ---------------------------------------------------------------- voice
  table.add('voice.transcribe', { agent: 'open', params: {
    type: 'object',
    description: 'Transcribes an uploaded recording (keys stay in the runtime); a local model also gives segment and word times. B-082: `text` is plain; `marks` – the unsure places as spans in it (shared/voice/marks.ts). `before` (≤ 2000 chars): text heard…',
    properties: {
      fileId: { type: ['string', 'null'], minLength: 64, maxLength: 64 },
      language: { type: ['string', 'null'], maxLength: 16 },
      chatId: { type: ['string', 'null'], maxLength: 64 },
      before: { type: ['string', 'null'], maxLength: 2000 },
      voicedWindow: { type: ['boolean', 'null'] },
      live: { type: ['boolean', 'null'] },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const language = optText(o, 'language', { max: 16 });
    const chatId = optText(o, 'chatId', { max: 64 }); // the chat dictated into: its last agent message helps a listening model
    if (language !== undefined && !/^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$/.test(language)) bad('language', 'a language code like "de" or "en-US"');
    const before = optText(o, 'before', { max: 2_000, multiline: true, allowEmpty: true }); // B-082: the take's earlier text, context
    if (o.voicedWindow !== undefined && o.voicedWindow !== true) bad('voicedWindow', 'true or left out');
    if (o.live !== undefined && o.live !== true) bad('live', 'true or left out');
    return ctx.extras.voice.transcribe({ fileId: fileId(o, 'fileId'), language, ...(chatId ? { chatId } : {}), ...(before ? { before } : {}), ...(o.voicedWindow === true ? { voicedWindow: true } : {}), ...(o.live === true ? { live: true } : {}) });
  });
  // B-047 D14: local speech – the list and the voice for every chat device (the phone reads answers through
  // the PC's voice), the download (it writes to disk and chooses the model) for the owner and my phone on a secure transport.
  table.add('voice.localModels', { agent: 'open', params: {
    type: 'object',
    description: 'this PC\'s local speech models (fitted to its memory and cores) and whether the local engine runs here.',
    properties: {},
    additionalProperties: false,
  } }, (params, ctx) => {
    return ctx.extras.voice.localModels();
  });
  table.add('voice.pullLocal', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'downloads a local speech model (sha256-checked) and chooses it; progress arrives as `voice.pull`.',
    properties: { id: { type: ['string', 'null'], maxLength: 80 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const id = text(o, 'id', { max: 80 });
    // B-058 (T7): also the sound tagger (only downloaded, never chosen)
    if (!localSpeechIds('stt').includes(id) && !localSpeechIds('tts').includes(id) && id !== AUDIO_TAGGER.id) bad('id', 'a local speech model id from voice.localModels');
    return ctx.extras.voice.pullLocal(id);
  });
  table.add('voice.speak', { agent: 'open', params: {
    type: 'object',
    description: 'one line spoken by the chosen local voice (`voice`: the speaker number) – base64 PCM16 mono.',
    properties: {
      text: { type: ['string', 'null'], maxLength: 2000 },
      voice: { type: ['string', 'null'], maxLength: 8 },
      language: { type: ['string', 'null'], maxLength: 16 },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const voice = optText(o, 'voice', { max: 8 });
    if (voice !== undefined && !/^\d{1,2}$/.test(voice)) bad('voice', 'a speaker number like "0"');
    const language = optText(o, 'language', { max: 16 });
    if (language !== undefined && !/^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$/.test(language)) bad('language', 'a language code like "de" or "en-US"');
    return ctx.extras.voice.speak({ text: text(o, 'text', { max: 2_000, multiline: true }), voice, language });
  });
}
