// Knowledge model: memory notes, what a search finds, skills and modes.
// Owns: shapes for what agents know and how they are configured for a kind of work.
// Never: treats retrieved knowledge as an instruction or a permission (it is a hint).

// 'mode' (CTX3): a mode's knowledge area (scopeId = mode key) – every agent reads it, tips prefer the turn's own mode.
// 'reference': a person's own words, reasons and corrections (scopeId = 'human' or a person's 'per_…'); every agent finds them.
export type KnowledgeScope = 'global' | 'space' | 'agent' | 'conversation' | 'website' | 'app' | 'mode' | 'reference';

export type KnowledgeKind =
  | 'fact' // something true about the world/user/company (with validity)
  | 'preference' // how the user likes things
  | 'experience' // a learned tip from past work ("last time X failed because …")
  | 'procedure' // a reusable way of doing something (may become a skill)
  | 'plan' // explicit project knowledge / plans
  | 'note' // free note
  | 'reference'; // a person's words, reasons or corrections

export interface KnowledgeSource {
  kind: 'user' | 'message' | 'run' | 'web' | 'file' | 'agent' | 'import';
  ref?: string;
  trusted: boolean; // false for web pages, foreign chats, feedback reports …
}

export interface KnowledgeItem {
  id: string;
  scope: KnowledgeScope;
  scopeId?: string; // space/agent/conversation id, or site host / app name
  kind: KnowledgeKind;
  title: string;
  /** A memory file's own description line (files only). */
  description?: string;
  body: string;
  tags: string[];
  source: KnowledgeSource;
  confidence: number; // 0..1
  pinned: boolean; // always in the agent's prompt (small, hard-capped)
  validFrom?: number; // world time the fact starts being true
  validTo?: number; // world time it stops being true
  recordedAt: number; // when we learned it
  createdBy: string;
}

/** Filter of the paged knowledge list (current rows only, newest first). */
export interface KnowledgeListFilter {
  scope?: string;
  scopeId?: string;
  kind?: string;
  pinned?: boolean; // true = only pinned items, false = only unpinned ones
  limit?: number;
  offset?: number;
  /** B-044: only items saved before this time (Settings › Knowledge "Older than"). */
  before?: number;
}

/** Who searches: the agent, and the chat it is in. */
export interface SearchBy {
  agentId: string;
  conversationId?: string;
}

/** One find of the one search (runtime/knowledge/search.ts); knowledge.open opens its id. */
export interface SearchHit {
  id: string;
  kind: 'note' | 'skill' | 'document' | 'secret' | 'chat' | 'turn';
  title: string;
  /** Its summary line, or the words around the match. */
  line: string;
  /** When it was written. */
  when?: number;
  /** Behind so many results that passed a check or a person confirmed (runtime/knowledge/opened.ts); from two on. */
  checked?: number;
  score: number;
}

/** A chat line a recalled piece shows (runtime/knowledge/recall.ts); `key`: one of its range's key lines. */
export interface RecallLine { messageId: string; conversationId: string; seq: number; key?: boolean }

/** One earlier piece a fresh turn starts with (runtime/knowledge/recall.ts): a tagged chat range with its lines, a runtime range
 *  with its best turns, a note, a skill or skill page, a document, or a lone chat line. */
export interface RecallPiece {
  /** What knowledge.open opens it by. */
  id: string;
  kind: 'range' | 'runtime' | 'note' | 'skill' | 'document' | 'line';
  title: string;
  /** Its summary, description or the words around the match; never a chat line itself (those are `lines`, rendered by the caller). */
  text: string;
  lines: RecallLine[];
  when?: number;
  score: number;
}

/** A skill in the agentskills.io format (SKILL.md with name + description front matter). */
export interface SkillInfo {
  /** Concrete library copy, not its name: the key of skills.open. Set by the skill library on every copy it finds. */
  id?: string;
  readOnly?: boolean;
  name: string; // lowercase-hyphen, matches folder
  description: string; // what + when (shown in the skills index)
  source: 'builtin' | 'user' | 'agent';
  ownerAgentId?: string; // for agent-authored skills
  path: string; // absolute folder path
  modes: string[]; // modes that load it by default
  updatedAt: number;
  /** Changes with every write of its SKILL.md, also one that keeps the timestamp: search indexes the copy again. */
  rev?: string;
  /** Wave 3: one of its owner agent's Main Skills (<data>/agents/<id>/skills, shared/model/agent-core.ts). */
  main?: true;
  /** B-066: `metadata.always: true` – name and description stand in every prompt its route reaches. */
  always?: true;
  /** 2.1.89 `metadata.replaces`: old skill names this one took in → the page each became ('' = the skill itself). */
  replaces?: Record<string, string>;
}

/** A mode: declarative bundle that turns an agent into a specialist for one kind of work. */
export interface ModeInfo {
  key: string; // general, manager, video, web, computer, browser, research, writing, social, secretary, harness …
  name: string;
  description: string;
  skills: string[];
  tools: string[]; // tool name patterns allowed in this mode ('*' = all)
  category: string; // routing task category, e.g. 'video-animation'
  workspace?: 'video' | 'web' | 'computer' | 'browser' | 'docs';
  verifier?: string; // rubric used to verify task completion in this mode
  instructions: string; // mode prompt section
}

/** Portable checkpoint handed between agents/modes (no opaque reasoning). */
export interface Handoff {
  goal: string;
  verified: string[]; // what is done and how it was verified
  open: string[]; // what remains
  next: string; // the next concrete step
  artifacts: Array<{ label: string; ref: string }>;
  constraints?: string[];
}

/**
 * Addition (CTX8): merged into ModeInfo above – where a mode comes from. 'builtin' = shipped
 * (<resources>/modes); 'user' = <data>/modes, saved by the person or an agent (modes.save).
 * A user mode replaces the built-in mode of the same key (`overrides`). Absent = built-in.
 */
export interface ModeInfo {
  source?: 'builtin' | 'user';
  overrides?: boolean;
}

/**
 * Addition (CTX8): what modes.save stores as <data>/modes/<key>.md. Fields left out keep the
 * values of the mode saved under `key` – or of `from` when given (a copy) – else the defaults; ''
 * clears workspace and verifier. A new mode needs a description and instructions.
 */
export interface ModeSaveInput {
  key: string;
  from?: string;
  name?: string;
  description?: string;
  instructions?: string;
  skills?: string[];
  tools?: string[];
  category?: string;
  workspace?: NonNullable<ModeInfo['workspace']> | '';
  verifier?: string;
}

/** Addition (CTX8): the saved mode and the skills it names that no skill folder provides (saved anyway). */
export interface ModeSaveResult {
  mode: ModeInfo;
  unknownSkills: string[];
}

/** Addition (CTX5, merged here by CTX3): `kinds` narrows the list to several kinds. */
export interface KnowledgeListFilter {
  kinds?: readonly string[];
}
