// RPC contract part: the delivery receipts of chat lines and the pull of changes (handlers runtime/rpc/handlers/receipts.ts)
// – a line is on a device when that device has asked for what comes after it. Merged into Methods by module augmentation.
// Owns: these method shapes. Never: behaviour.

/** One thing as it travels: its kind and id, its version (logical time, clock, writing device) and state (null: gone). */
export interface FeedRow { k: string; id: string; l: number; at: number; by: string; s: Record<string, unknown> | null; o?: string }
/** An answer to feed.pull: the rows, the position to ask after next, whether more follows, and the list's id; `skipped`: lines the PC could not read now – ask for them again (`retry`). */
export interface FeedPage { rows: FeedRow[]; next: number; more: boolean; epoch: string; skipped?: Array<[string, string]> }

declare module '../api/methods.ts' {
  interface Methods {
    /**
     * Per line of `ids` (at most 200, lines of that chat): the other devices that hold it (their names) and the chat's
     * members whose device holds it (an agent where it runs, a person on any of their devices), and `seen`: the
     * agents that had the line in a model call – from the moment the call went out for one that runs on this device, and as
     * far as its PC has answered for one that runs elsewhere (asking for this starts that question; `sync.seen` follows).
     * `seen` is absent from a device older than this field. A line this device does not know as synced is left out.
     */
    'sync.receipts': { params: { conversationId: string; ids: string[] }; result: Record<string, { on: string[]; members: string[]; seen?: string[] }> };
    /** The changes after `after` of the list `epoch` (another list: from the start); `retry`: rows to send again. */
    'feed.pull': { params: { after?: number; epoch?: string; retry?: Array<[string, string]> }; result: FeedPage };
  }
}

declare module './events.ts' {
  interface EventMap {
    /** A device has taken more of this device's changes, or an agent (here or on a linked PC) has had more of a chat in a model call – the chat's ticks read their receipts again. Topic: system. */
    'sync.seen': Record<string, never>;
  }
}
