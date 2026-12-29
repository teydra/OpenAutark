// RPC contract part (27.12.2026): the work a chat shows above its text field, one job at a time. Resume is
// tasks.update with status 'open', the Stop of one run or part is runs.cancel or splits.stop. Merged into Methods by module
// augmentation (methods.ts is at its size limit). Handlers: runtime/rpc/handlers/tasks.ts and chats.ts, for a person's
// devices runtime/people/rpc-tasks.ts.
// Owns: these method shapes. Never: behaviour.

import type { TaskView } from '../model/tasks.ts';

declare module '../api/methods.ts' {
  interface Methods {
    /** This revision of this watch only. Stopping a watch leaves the task and its other ways to wake alone. */
    'tasks.stopWatch': { params: { id: string; rev: number; since: number }; result: TaskView };
    /** The hook's local address, only when the person asks to see it. */
    'tasks.watchUrl': { params: { id: string; rev: number; since: number }; result: { url: string } };
    /**
     * Pauses this one task: a turn at work on it is stopped, no new part of it starts, and it wakes nobody until it is
     * resumed. Parts already at work finish their piece. Other tasks of the same agent go on.
     */
    'tasks.pause': { params: { id: string }; result: TaskView };
    /**
     * Somebody at their device has this chat before them while work runs for it (ui/chat/glance.ts repeats it): its jobs may get
     * short progress lines now (runtime/chat/glance.ts); they come with the running runs (AgentActivity.glances).
     * `asks`: the person's open to-dos that ask something here; back come the few words known for them so far, by to-do
     * (runtime/chat/ask-words.ts). An older PC answers without them.
     */
    'chats.look': { params: { id: string; asks?: string[] }; result: { ok: true; asks?: Record<string, string> } };
  }
}

export {};
