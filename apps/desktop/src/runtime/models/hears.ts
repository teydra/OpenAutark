// What a model takes in besides text and images, and what really gets there on its route (22.12.2026, 2.1.100: agents saw
// nowhere which model can take a recording). What a model can and what our engines hand over are two things: a recording
// goes out through the compatible chat adapter, Codex (localAudio) and an ACP agent that declares audio; Claude Code and the
// Anthropic and OpenAI adapters write a note in its place. A video goes to no model on any engine – media.view shows its
// frames and words –, so no text of ours names a model for video, also where the provider lists it.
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

const HEARS = 'hears audio';

/**
 * The word for what a turn on this model takes, where it is not the usual text and images: "hears audio", or "text only" for
 * one known to see no images (unknown stays unsaid). Nearly every model sees images, so that is no news in every prompt.
 */
export function inputsTag(model: Hearing): string | undefined {
  if (hearsInTurn(model)) return HEARS;
  return model.caps.vision === false ? 'text only' : undefined;
}

/** What `HEARS` means, once above the rows that carry it; '' when none of `tags` does. */
export const inputsLegend = (tags: ReadonlyArray<string | undefined>): string => (tags.some((tag) => tag?.startsWith(HEARS))
  ? `"${HEARS}": takes a recording itself, the others get its words; a video reaches no model whole, only as frames and words (media.view).` : '');
