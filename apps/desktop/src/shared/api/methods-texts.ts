// RPC contract part: the AI texts (KI-Texte 02.12.2026) – the text feed from GitHub, an agent's whole system prompt part by
// part, and the own copies of a text for the whole company and for one agent. Every text has three levels: the standard
// (the app's own, or a newer one from the feed), the company's copy and an agent's copy; the copy highest up stands.
// Handlers: runtime/rpc/handlers/texts.ts. Merged into Methods by module augmentation. Owns: these shapes. Never: behaviour.

/** Which copy of a text stands for a reader. */
export type TextLevel = 'standard' | 'company' | 'agent';

/** One editable text as Settings › AI and an agent's prompt view show it. */
export interface TextBlock {
  /**
   * 'how' (the team's standard "How I work"), 'company-how' (the company's own lines that add to it), 'language', 'security/trust/<topic>' (a Trust AI agreement), 'system' (the
   * agent's own SYSTEM.md: its role and what it has) or 'human' (the person's lines to the agent, HUMAN.md).
   */
  id: string;
  title: string;
  /** Which copy stands for this reader. */
  level: TextLevel;
  /** The text as it is stored – placeholders like {{user_name}} unfilled. */
  text: string;
  /** The standard as it is stored: what "back to the standard" brings ('' for a text without one: system, human). */
  standard: string;
  /** Where the copy that stands lies on disk (absent: the standard). */
  file?: string;
  /** The levels this text may have an own copy on, for this reader now (an agent's security copy only in Trust AI mode). */
  levels: TextLevel[];
  /** Where the standard comes from: the app's own text or a newer one from the feed, and its version. */
  from?: 'app' | 'feed';
  v?: number;
}

/** An agent's system prompt as it reads it now. */
export interface PromptView {
  /** Part by part (its stable sections in order, placeholders filled). */
  parts: Array<{ name: string; title: string; text: string }>;
  /** The texts that can be edited, in the order they stand. */
  blocks: TextBlock[];
  /** The placeholders and what they stand for for this agent ("user_name" → "Maria"). */
  values: Record<string, string>;
  /** The file with what the app sent on the agent's last turn (last-prompt.md), when there is one. */
  lastPrompt?: string;
}

/** The text feed as Settings › AI shows it. */
export interface FeedView {
  /** This app's version (a text from the feed names the versions it is for). */
  app: string;
  checkedAt?: number;
  okAt?: number;
  /** Why the last look failed (what is here stays in use). */
  error?: string;
  /** The feed is off in this version, and why (no look happens; only an app update turns it on). */
  off?: string;
  /** Texts from the feed in use now (newer than the app's own). */
  texts: Array<{ rel: string; v: number }>;
  /** Tasks from Autark: given to the Manager (when), or waiting. */
  tasks: Array<{ rel: string; date: string; title: string; given?: number }>;
}

declare module '../api/methods.ts' {
  interface Methods {
    // ----------------------------------------------------------------- AI texts
    /** The text feed's state. */
    'texts.feed': { params: void; result: FeedView };
    /** Looks at the feed now (also within its 10 minutes), then its state. */
    'texts.check': { params: void; result: FeedView };
    /** The company's texts: the standard "How I work" and the language agreement, each with its level. */
    'texts.company': { params: void; result: TextBlock[] };
    /** Writes the company's own copy of a text (`text: null`: removes it – the standard stands again). */
    'texts.setCompany': { params: { id: string; text: string | null }; result: TextBlock };
    /** An agent's system prompt as it reads it now, with its editable texts. */
    'agents.prompt': { params: { agentId: string }; result: PromptView };
    /** Writes an agent's own copy of a text (`text: null`: removes it – the company's or the standard stands again). */
    'agents.setText': { params: { agentId: string; id: string; text: string | null }; result: TextBlock };
  }
}

export {};
