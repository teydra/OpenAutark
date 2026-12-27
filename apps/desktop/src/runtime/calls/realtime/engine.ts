// The realtime speech-to-speech engine contract: one session takes microphone audio and answers with audio,
// detecting turns and interruptions itself, and reports both transcripts. Adapters: openai.ts, gemini-live.ts.
// Every session offers the hand-over function (work that needs the agent's tools); config.tools adds more.
// Owns: the shapes, and what a refused model is. Never: keys, chats or devices (calls/realtime/session.ts binds those).

/** A function the model may call; each adapter maps it to its provider's declaration (OpenAI: function tool; Gemini: functionDeclarations). */
export interface VoiceFunction {
  name: string;
  description: string;
  parameters: { type: 'object'; properties: Record<string, { type: 'string'; description: string; enum?: readonly string[] }>; required?: readonly string[] };
}

/** What a session is opened with. */
export interface VoiceEngineConfig {
  /** Provider model id ("gpt-realtime", "gemini-3.8-live"). */
  model: string;
  /** System instructions: who speaks and how (calls/realtime/setup.ts). */
  instructions: string;
  /** Provider voice name, when the agent has one the provider knows. */
  voice?: string;
  /** Preferred speech speed; providers may not support it. */
  speed?: number;
  /** Recent chat lines as context, oldest first. */
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  /** The person's word list as a hint for the input transcription (names, special spellings). */
  vocabulary?: string;
  /** More functions besides hand_over (the call voice's tools); their calls go to `events.toolCall`. */
  tools?: readonly VoiceFunction[];
  /** The model names who spoke each heard turn (events.speaker) – engines that can do it without another model (openai.ts). */
  speakers?: boolean;
  /** Who is in the call, as the voice's 'people' section says it (a speaker ask reads it). */
  participants?: string;
}

/** What a session reports. Every callback may come at any time until `closed`. */
export interface VoiceEngineEvents {
  /** Answer audio: PCM16 LE mono 24 kHz. */
  audio(pcm: Uint8Array): void;
  /** The person started talking (the engine's turn detection) – an answer playing must stop now. */
  speechStarted(): void;
  /** They stopped, where the engine says so: words may follow, or it was only a sound. */
  speechEnded?(): void;
  answerStarted(): void;
  answerDone(): void;
  /** What the person said (the engine's input transcription). */
  heard(text: string): void;
  /** What the person has said so far in the utterance still running (the whole text so far, not the new piece). */
  heardPartial(text: string): void;
  /** config.speakers: who spoke the turn heard as `heard` – a name or "Speaker N"; `was`: the placeholder the name replaces. */
  speaker?(label: string, heard: string, was?: string): void;
  /** A call of one of `config.tools`; resolves to the text the model reads as the function's output. */
  toolCall(name: string, args: Record<string, unknown>): Promise<string>;
  /** What the model said, complete. */
  said(text: string): void;
  /** The model asks the agent to do something that needs tools (`request` is the model's own words). */
  handOver(request: string): void;
  error(message: string): void;
  closed(reason?: string): void;
}

export interface VoiceEngineSession {
  /** Microphone audio: PCM16 LE mono 24 kHz. */
  sendAudio(pcm: Uint8Array): void;
  /** The person talked over the answer on the device: stop it; `playedMs` of it were heard. */
  interrupt(playedMs?: number): void;
  /** Something written in the chat during the call (the person's text; 'system': the agent's result to tell): context, and optionally say it. */
  addText(role: 'user' | 'assistant' | 'system', text: string, options?: { respond?: boolean }): void;
  /** A quiet fact for the model, never answered; the same `key` replaces the earlier one where the provider can (a status line, not sixty). */
  inform(text: string, key?: string): void;
  /** New standing instructions from now on. */
  redirect(instructions: string): void;
  /** true: answer only when addressed (no automatic answer to the person's speech); false: as before. */
  setQuiet(quiet: boolean): void;
  close(): void;
}

export interface VoiceEngine {
  readonly id: string;
  open(config: VoiceEngineConfig, events: VoiceEngineEvents, signal?: AbortSignal): Promise<VoiceEngineSession>;
}

/** The provider answered and did not take this model (or what we asked of it): another model may open. A refused key, no connection or a hang-up is a plain Error. */
export class ModelRefused extends Error {}

/** The socket surface an adapter needs (ws in the runtime, a fake in tests). */
export interface EngineSocket {
  send(text: string): void;
  close(code?: number, reason?: string): void;
  on(event: 'open', listener: () => void): unknown;
  on(event: 'message', listener: (data: unknown) => void): unknown;
  on(event: 'close', listener: (code: number, reason: unknown) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
}

export type SocketFactory = (url: string, headers: Record<string, string>) => EngineSocket;
