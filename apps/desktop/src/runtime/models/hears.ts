// What a model takes in beside text, and what really gets there on its route (22.12.2026, 2.1.100: agents saw nowhere which
// model can take a recording; 27.12.2026: "multimodal" hid whether a model hears or only reads the words). What a model can and what our engines hand over are two things: a recording
// goes out through the compatible chat adapter, Codex (localAudio) and an ACP agent that declares audio; Claude Code and the
// Anthropic and OpenAI adapters write a note in its place. OpenRouter can take a clip (takesClip). Else media.view gives frames and words; a model that
// hears in its turn (hearsInTurn) can also get the original sound of a chosen part. Provider support alone is not enough.
// Only the recordings of people's lines go along by themselves (context/voice-input.ts); any other sound file, also one an
// agent made or was given for a part, is heard through media.listen alone, and the legend says so.
// Who says a model hears: its account's own listing (OpenRouter's architecture.input_modalities, Codex's inputModalities, an
// ACP agent's audio capability), else our prior (caps.audioIn), else, for chat completions, a family known to hear.
// The rules stood in decision/listener.ts, which still hands them on; routing reads them here without the listening turn.
// Owns: these rules and the words for them. Never: picks a model or sends a recording.

import type { EngineId, ModelInfo } from '../../shared/model/providers.ts';

/** Engines whose models reach the compatible chat adapter (OpenAI: the same chat completions API). */
const LISTEN_ENGINES: ReadonlySet<EngineId> = new Set(['compatible', 'openai']);
/** B-058 G7: plan CLI engines that send a recording themselves – only for a model the catalog says hears audio. */
const OWN_AUDIO_ENGINES: ReadonlySet<EngineId> = new Set(['codex', 'acp']);

/** Families that hear audio through chat completions, for models whose catalog entry has no audioIn flag. */
const KNOWN_LISTENERS = /(?:^|[/:])(?:gpt-4o(?:-mini)?-audio|gpt-audio|gemini-(?![\w.-]*(?:embed|tts|image|live|omni|nano-banana))|voxtral|qwen[\w.-]*omni|phi-4-multimodal)/i;

type Hearing = Pick<ModelInfo, 'engine' | 'model' | 'caps' | 'functions'>;

/** Can this model hear a recording (input_audio, or its CLI engine's own audio input)? Media function specialists (FN1) never chat. */
export function hearsAudio(model: Hearing): boolean {
  if (model.functions?.length) return false;
  if (OWN_AUDIO_ENGINES.has(model.engine)) return model.caps.audioIn === true;
  if (!LISTEN_ENGINES.has(model.engine)) return false;
  return model.caps.audioIn ?? KNOWN_LISTENERS.test(model.model);
}

/**
 * The model hears a recording inside its own turn (context/voice-input.ts, voice/retake.ts): its engine passes audio
 * through – the compatible adapter's input_audio, Codex's and ACP's own audio input. The OpenAI adapter renders it as a
 * note (its models listen through the compatible one, listenEngine), so its turns count as not hearing.
 */
export const hearsInTurn = (model: Hearing): boolean => model.engine !== 'openai' && hearsAudio(model);

/** The engine a listening turn runs on: the CLI's own for Codex/ACP models, else the compatible chat adapter. */
export function listenEngine(model: Pick<ModelInfo, 'engine'>): EngineId {
  return OWN_AUDIO_ENGINES.has(model.engine) ? model.engine : 'compatible';
}

/**
 * What a turn on this model gets beside text, as its route hands it on – for the model table and models.list, so both say
 * the same; undefined while nobody told whether it sees images and it hears nothing.
 */
export function takesIn(model: Hearing): string | undefined {
  const ordinary = stillInputs(model);
  if (!takesClip(model)) return ordinary;
  return ordinary && ordinary !== 'text only' ? ordinary + ', video' : 'video';
}

/** Only an engine with a video wire format, on a route with explicit input metadata (catalog-merge.ts). */
export function takesClip(model: Hearing): boolean {
  return model.engine === 'compatible' && !model.functions?.length && model.caps.videoIn === true;
}

function stillInputs(model: Hearing): string | undefined {
  const sees = model.caps.vision;
  if (hearsInTurn(model)) return sees ? 'pictures, sound' : sees === false ? 'sound, no pictures' : 'sound';
  return sees === undefined ? undefined : sees ? 'pictures' : 'text only';
}

/** What `takesIn`'s words mean, once above the rows, and how to check a sound on a model that hears nothing. */
export const INPUTS_LEGEND = '"takes in" = what reaches the model here. With "sound" it hears a person’s recording, otherwise it reads the words. media.view shows a video first as a preview: frames, saved words and sound tags. With video:true it gives the complete video, piece by piece: the video itself where "video" stands, timed pictures (about one per second, fps for more) and the actual audio together where "pictures" and "sound" stand, else pictures and sound tags. start and end (up to 60 s) give one part closely. For other recordings or a second ear: media.listen (file id or path).';
