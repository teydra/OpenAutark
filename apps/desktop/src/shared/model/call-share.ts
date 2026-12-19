// Calls v3 point 4 (08.12.2026): what a device shows in a call – its screen or its camera – and how an agent sees it.
// The device tells the PC that holds the call (calls.share); nothing is sent until an agent asks (tool call.look): the PC
// emits calls.look, only the named device's page grabs the pictures and answers (calls.lookFrame). No stream, no media
// server, no picture kept.
// Owns: these shapes, limits, methods and the event. Never: a picture or a stream.

export type CallShareKind = 'screen' | 'camera';

/** How long a device whose link to its PC is down stays in its call, and keeps what it shows there. */
export const DROP_GRACE_MS = 30_000;

/** One device showing something in a call: its key, its label (what call.look's `who` takes) and what it shows. */
export interface CallShare { device: string; name: string; kind: CallShareKind }

/** One picture of a look: JPEG or PNG as base64 (no data: prefix), its size, when it was taken; `cut`: only the part the person marked. */
export interface LookFrame { mime: string; dataBase64: string; width: number; height: number; at: number; cut?: boolean }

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
    'calls.share': { params: { callId: string; kind: CallShareKind | null }; result: { device: string } };
    /** The pictures a calls.look asked this device for; taken false: nobody waits for them from this device. */
    'calls.lookFrame': { params: { requestId: number; frames: LookFrame[] }; result: { taken: boolean } };
  }
}

declare module '../api/events.ts' {
  interface EventMap {
    /** An agent (`by`) looks: the page of `device` sharing in `callId` answers with `frames` pictures (topic 'chats'). */
    'calls.look': { callId: string; requestId: number; device: string; frames: number; by: string };
  }
}
