// RPC contract part: the company's security mode (owner 19.11.2026) – topic texts and approval requests. The mode and
// its switches themselves are settings.json `security` (settings.get / settings.update; runtime/rpc/table.ts lets only
// the person's own sessions change that section). Handlers: runtime/rpc/handlers/security-mode.ts.
// Merged into Methods and EventMap by module augmentation. Owns: these method shapes and the event of a changed text.
// Never: behaviour.

import type { FullAutarkState, Stroke } from '../model/full-autark.ts';
import type { ApprovalAnswer, ApprovalPlace, JobKind, SecurityMode, SecuritySwitch, SecurityTopic } from '../model/security-settings.ts';

/** One topic text as Settings › Security shows it: the file's text, or the default with `{{name}}` filled in. */
export interface TopicText {
  topic: SecurityTopic;
  text: string;
  /** No file of its own: `text` is the default. */
  isDefault: boolean;
  /** Autark ships a default for this topic (absent: none – an emptied field then has no text and no file). */
  hasDefault?: boolean;
}

/** An agent needs something a switch keeps closed; the person answers it (once, always the setting, always the place, decline). */
export interface ApprovalRequest {
  id: string;
  agentId: string;
  agentName: string;
  at: number;
  /** The switch that holds it closed. */
  capability: SecuritySwitch;
  /** What the agent would do, one line: "Read C:\Users\…\taxes.pdf", "Run: npm install", "Open Excel". */
  summary: string;
  /** The plain sentence the person reads first, in their language (shared/text/permission-words.ts). */
  sentence: string;
  /** The exact step, whole – the command with its line breaks – behind "Details". */
  detail: string;
  /** Allowed for the whole job (the run that asked), not for one step: "once" covers that run's steps of this kind. */
  job?: JobKind;
  /** Offered for "always allow this place": a folder (the file's folder), an app (process name) or a site (web 'chosen'). */
  place?: ApprovalPlace;
  /** The chat the agent was working for, when there is one. */
  chatId?: string;
  /** The to-do that asks it (tasks/approval-todo.ts). */
  todoId?: string;
  /** Secure mode alone holds it: Trust AI mode would let this step run now, so its card offers the switch. Read live. */
  trustOpens?: true;
  /** Only the person's click opens it, in every mode, and "once" does the thing itself; no "Always". 'paid': paid use is switched on. */
  click?: 'paid';
}

declare module '../api/methods.ts' {
  interface Methods {
    // ----------------------------------------------------------------- security mode
    /** Every topic text of a mode (files or defaults). */
    'security.topics': { params: { mode: SecurityMode }; result: TopicText[] };
    /**
     * Writes one topic file; `text: null` deletes it (back to the default). Person sessions only. `base`: the text the edit
     * began from (TopicText.text) – changed meanwhile, the save is refused with 'conflict' and details.now holds the TopicText of now.
     */
    'security.saveTopic': { params: { mode: SecurityMode; topic: SecurityTopic; text: string | null; base?: string }; result: TopicText };
    /** Changes one Trust AI agreement from a runtime-bound agent session, with that agent in the change log. */
    'security.saveTrustAgreement': { params: { topic: SecurityTopic; text: string | null }; result: TopicText };
    /** The approval requests still waiting for the person. */
    'security.requests': { params: void; result: ApprovalRequest[] };
    /** The person's answer; 'setting' opens the switch, 'place' adds the folder or app to its list. Person sessions only. */
    'security.answer': { params: { id: string; answer: ApprovalAnswer }; result: { ok: true } };
    /** Apps with a window on this PC right now (process names), for the computer-use list. */
    'security.apps': { params: void; result: string[] };
    /** Full Autark of this company on this PC; the drawing only for a person's session. */
    'security.fullAutark': { params: void; result: FullAutarkState };
    /** The person's drawn signature switches it on (Trust AI mode only). Person sessions only. */
    'security.signFullAutark': { params: { signature: Stroke[] }; result: FullAutarkState };
    /** Off again, without a signature. Person sessions only. */
    'security.endFullAutark': { params: void; result: FullAutarkState };
  }
}

declare module '../api/events.ts' {
  interface EventMap {
    /** A topic text of this mode was saved, reset, taken over from its file, put back or brought by a linked PC (no text in it). */
    'securityTexts.changed': { mode: SecurityMode };
  }
}

export {};
