// RPC handlers: the app's look (theme.get – <data>/theme.css, runtime/root/theme.ts),
// onboarding and voice transcription.
// Owns: param checks and scope rules. Requests from a client are always authored by the human; `theme.get` is
// open to every authenticated device and to employees' devices (they all look the same). Dictation needs
// 'chat'.
// Onboarding stays owner-only. Local speech: voice.localModels needs 'chat',
// voice.pullLocal (a download) is the owner's and – B-084 (D6) – the owner's phone's on a secure transport ('settings' + secure).
// Never: implements onboarding/voice behaviour (extras do), or uploads anything.

import { WorkforceError } from '../../../shared/errors.ts';
import { AUDIO_TAGGER, localSpeechIds } from '../../../shared/model/local-speech-models.ts';
import { beginDictation } from '../../calls/topics/speech.ts';
import { inHome } from '../../onboarding/user-home.ts';
import { claimByHand } from '../../remote/profile-pc.ts';
import { readTheme } from '../../root/theme.ts';
import { bad, fileId, input, optLanguage, optText, text } from '../params.ts';
import type { HandlerTable } from '../table.ts';
import { register as registerVoiceBest } from './voice-best.ts';
import { register as registerVoiceRetry } from './voice-retry.ts';


export function register(table: HandlerTable): void {
  registerVoiceRetry(table); // B-082: voice.retranscribe (handlers/voice-retry.ts)
  registerVoiceBest(table); // 2.1.114: voice.best (handlers/voice-best.ts)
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
  // B-044: the first-run cards are through – the Manager's first chat and the app's start text there as the person's line (owner only).
  table.add('onboarding.start', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'Owner only: the first-run cards are through – step \'done\', the Manager\'s first chat (made when there is none) and the app\'s start text posted there as the person\'s own line (one ordinary message).',
    properties: {},
    additionalProperties: false,
  } }, (params, ctx) => {
    // one folder becomes one company: a home that asks to join one makes no other meanwhile
    if (inHome(ctx.services.db) && ctx.extras.remote.joining()) throw new WorkforceError('conflict', 'This device is joining a company. Cancel that first.');
    if (ctx.services.host.app?.companies) {
      const { name, company } = ctx.services.settings.get().profile;
      if (!name.trim() || !company.trim()) throw new WorkforceError('bad_request', 'Enter your name and company name.');
      claimByHand(ctx.services.host.app);
    }
    return ctx.extras.onboarding.start();
  });
  table.add('onboarding.waiting', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'Owner only: the names of the PCs whose agents this one still waits for after it joined a company; none once an agent is here.',
    properties: {},
    additionalProperties: false,
  } }, (_params, ctx) => ctx.extras.onboarding.waiting());
  table.add('onboarding.startWithout', { agent: 'setup', secure: true, params: {
    type: 'object',
    description: 'Owner only: this PC waits no longer for the agents of the company\'s other PCs and gets a Manager of its own. When theirs come later, the company has two Managers.',
    properties: {},
    additionalProperties: false,
  } }, (_params, ctx) => ctx.extras.onboarding.startWithout());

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
      roomTicket: { type: 'string', maxLength: 64 },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const language = optLanguage(o, 'language');
    const chatId = optText(o, 'chatId', { max: 64 }); // the chat dictated into: its last agent message helps a listening model
    const before = optText(o, 'before', { max: 2_000, multiline: true, allowEmpty: true }); // B-082: the take's earlier text, context
    if (o.voicedWindow !== undefined && o.voicedWindow !== true) bad('voicedWindow', 'true or left out');
    if (o.live !== undefined && o.live !== true) bad('live', 'true or left out');
    const take = fileId(o, 'fileId');
    const ticket = optText(o, 'roomTicket', { max: 64 });
    const finish = ticket && o.live === true ? beginDictation(ctx.signal, ticket, take) : undefined;
    const result = ctx.extras.voice.transcribe({ fileId: take, language, ...(chatId ? { chatId } : {}), ...(before ? { before } : {}), ...(o.voicedWindow === true ? { voicedWindow: true } : {}), ...(o.live === true ? { live: true } : {}) });
    return finish ? result.then((heard) => { finish(heard); return heard; }) : result;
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
  table.add('voice.hearWake', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'reads one short take of this PC\'s "Hey Autark" listener with the local speech model; nothing is stored or sent anywhere.',
    properties: { wav: { type: ['string', 'null'], maxLength: 700_000 } },
    additionalProperties: false,
  } }, async (params, ctx) => {
    if (ctx.scope.kind === 'device') throw new WorkforceError('forbidden', 'Only Autark on this PC listens for its own words.');
    return { text: await ctx.extras.voice.hearLocal(Buffer.from(text(input(params), 'wav', { max: 700_000 }), 'base64')) };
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
    if (!localSpeechIds('stt').includes(id) && id !== AUDIO_TAGGER.id) bad('id', 'a local speech model id from voice.localModels');
    return ctx.extras.voice.pullLocal(id);
  });
}
