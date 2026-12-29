// Calls v3 point 4 (08.12.2026): what a device shows in a call – its screen or its camera – and how an agent sees it.
// The device tells the PC that holds the call (calls.share); nothing is sent until an agent asks (tool call.look): the PC
// emits calls.look, only the named device's page grabs the pictures and answers (calls.lookFrame). No stream, no media
// server, no picture kept. 22.12.2026: also what the other people and guests show – a device of this PC receives it over the
// people's connection, says so (calls.videos) and draws it; several chosen ones go into one picture (ui seen-layout.ts).
// Owns: these shapes, limits, methods and the event. Never: a picture or a stream.

export type CallShareKind = 'screen' | 'camera';

/** An agent chooses a source, not a whole device. Peer ids and RPC targets stay unchanged. */
export function sourceKey(device: string, kind: CallShareKind): string { return JSON.stringify([device, kind]); }

/** How long a device whose link to its PC is down stays in its call, and keeps what it shows there. */
export const DROP_GRACE_MS = 30_000;

/**
 * One video shown in a call. `device`: the key of the device of this PC that shows it; for anyone else's the id of their
 * end, `<pc>/device:<key>` or `guest:<id>`. `name`: its label, one per video (call.look's `who` takes it). `person`: whose
 * it is, when no device of this PC shows it. `via`: the devices of this PC that receive it from another and can draw it.
 * `seenBy`: the agents who chose to see it, by name – as long as they do.
 */
export interface CallShare { device: string; name: string; kind: CallShareKind; person?: string; via?: string[]; seenBy?: string[] }
/** The videos of a running call, part of its live state (CallLiveState). */
export interface CallVideos {
  /** Who shows a screen or camera now, as call.look reads it (live/shown.ts): a device ends a share named here no longer. */
  shares?: CallShare[];
  /** The live voice gets the chosen ones too; seen: it said the words in the picture (live/voice-sight.ts). */
  voiceFocus?: VoiceFocus;
  voiceVideo?: 'sent' | 'seen';
}

/** A video a device receives in its call: the peer or guest it comes from; `name` only for a guest (members' names are the PC's to say). */
export interface CallVideo { from: string; kind: CallShareKind; name?: string }
/** One video of a composed picture: whom the drawing device receives it from (none: its own share) and the label above it. */
export interface VoiceFocus {
  /** No tile means stopped: never fall back to another agent's selection. */
  tile?: LookTile;
  revision: string;
  /** A particular active share, as opposed to a PC display that Live started itself. */
  device?: string;
}
export interface LookTile { pictureAgent?: string; kind?: CallShareKind; from?: string; name: string }
/**
 * The chosen videos on their way to the call's live voice, as its window says it (calls.voiceVideo): how many are in the
 * picture (0: none goes out any more), its size, `check`: the two words at its top edge – never told to the voice, so only
 * one that sees the picture can say them –, and at the end what left (getStats). `changed`: the same videos have just become
 * another picture (another page, another window).
 */
export interface VoiceVideo { revision?: string; videos: number; check?: string; changed?: boolean; width?: number; height?: number; sent?: { frames: number; keyframes: number; kB: number; codec: string } }
/** The ChatGPT plan route. The public route also needs a video-enabled model and explicit opt-in. */
export const VOICE_VIDEO_ENGINE = 'codex-live';

/** The most videos an agent sees at once: more would be too small to read. */
export const SEEN_MAX = 8;
/** The most videos a device reports. */
export const CALL_VIDEOS_MAX = 32;

/** One picture of a look: JPEG or PNG as base64 (no data: prefix), its size, when it was taken; `cut`: only the part the person marked; `drawn`: which of the asked tiles are in it. */
export interface LookFrame { mime: string; dataBase64: string; width: number; height: number; at: number; cut?: boolean; drawn?: number[]; kind?: CallShareKind }

/** The most pictures one look takes (one a second). */
export const LOOK_FRAMES_MAX = 5;
/**
 * The longest base64 of one picture (about 900 KB of JPEG; 1280 px screens are 100–400 KB). LOOK_FRAMES_MAX of these
 * stay under the 6 MiB a phone's or browser's socket takes in one message (runtime/http/ws.ts CLIENT_MAX_PAYLOAD).
 */
export const LOOK_FRAME_CHARS = 1_200_000;

declare module '../api/methods.ts' {
  interface Methods {
    /** What this device shows in its call (null: nothing). Returns the key calls.look names this device by. */
    'calls.share': { params: { callId: string; kind: CallShareKind | 'both' | null }; result: { device: string } };
    /** The videos this device receives from the others in its call, the whole list each time. Returns the key calls.look names this device by. */
    'calls.videos': { params: { callId: string; videos: CallVideo[] }; result: { device: string } };
    /** This window sends the call's live voice the chosen videos, or no longer; taken false: the voice's connection is not this device's. */
    'calls.voiceVideo': { params: { callId: string } & VoiceVideo; result: { taken: boolean } };
    /** The pictures a calls.look asked this device for; taken false: nobody waits for them from this device. */
    'calls.lookFrame': { params: { requestId: number; frames: LookFrame[] }; result: { taken: boolean } };
  }
}

declare module '../api/events.ts' {
  interface EventMap {
    /** One request, not replayed with call state. Only the phone holding this call may prompt. */
    'calls.startPhoneScreen': { callId: string; device: string; revision: string };
    /** An agent (`by`) looks: the page of `device` in `callId` answers with `frames` pictures of what it shows, or of the `tiles` in one picture (topic 'chats'); `away`: the PC holding the meeting asks for a member's own share. */
    'calls.look': { callId: string; requestId: number; device: string; frames: number; by: string; kind?: CallShareKind; tiles?: LookTile[]; away?: true };
  }
}
