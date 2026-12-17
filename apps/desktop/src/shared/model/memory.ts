// Memory model (01.11.2026): memory is a folder tree of Markdown files under <data>/memory – company/, branches/<space>/,
// agents/<agent>/, references/<subject>/, chats/<chat>/ and free topic subfolders; a file
// in a pinned/ subfolder is always in its readers' prompt (small, hard-capped).
// Owns: the shapes of one memory file and of a write, and how much of a file's description is shown. Never: a list or index
// that goes into an agent's context (searching is knowledge.find).

export type MemoryKind = 'fact' | 'preference' | 'experience' | 'procedure' | 'plan' | 'note' | 'reference';

/** One memory entry = one Markdown file (frontmatter + text). `path` is relative to <data>/memory, '/'-separated. */
export interface MemoryFile {
  path: string;
  title: string;
  /** Optional: one line on when the file helps (frontmatter `description:`). */
  description?: string;
  kind?: MemoryKind;
  tags?: string[];
  /** Last change (ms). */
  updated: number;
  /** Where it came from: a chat, run, file, URL or 'human'. */
  source?: string;
  text: string;
  /** World time the entry starts / stops being true (ms). */
  validFrom?: number;
  validTo?: number;
}

export interface MemoryWriteInput {
  /** An existing file to update (relative to <data>/memory). */
  path?: string;
  /** The folder a new file goes to (relative); default company/ (the memory.write tool: the caller's own folder). */
  folder?: string;
  title: string;
  text: string;
  /** One line on when the file helps (optional); '' removes it. */
  description?: string;
  kind?: MemoryKind;
  tags?: string[];
  source?: string;
  validTo?: number;
  /** The caller pins or unpins it next: a move that cannot happen refuses the write. */
  pinned?: boolean;
}

export interface MemoryWriteResult {
  path: string;
  outcome: 'created' | 'updated' | 'unchanged';
  /** The text an update replaced, when the text changed. */
  replaced?: string;
}
