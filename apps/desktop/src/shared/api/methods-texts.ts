// RPC contract part: the AI texts (KI-Texte 02.12.2026) – the text feed from GitHub, an agent's whole system prompt part by
// part, and the own copies of a text for the whole company and for one agent. Every text has three levels: the standard
// (the app's own, or a newer one from the feed), the company's copy and an agent's copy; the copy highest up stands.
// Handlers: runtime/rpc/handlers/texts.ts. Merged into Methods by module augmentation. Owns: these shapes. Never: behaviour.

/** Which copy of a text stands for a reader. */
export type TextLevel = 'standard' | 'company' | 'agent';

/** One editable text as Settings › AI and an agent's prompt view show it. */
export interface TextBlock {
  /**
   * 'company-how' (the company page "What we settled here"), 'how' (Autark's "How I work", or an own copy from before),
   * 'system' (the agent's own SYSTEM.md: who it is); 'language' and 'security/trust/<topic>' only while a copy from before stands.
   */
  id: string;
  title: string;
  /** Which copy stands for this reader. */
  level: TextLevel;
  /** The text as it is stored – placeholders like {{user_name}} unfilled. */
  text: string;
  /** The standard as it is stored: what "back to the standard" brings ('' for a text without one: system). */
  standard: string;
  /** Where the copy that stands lies on disk (absent: the standard). */
  file?: string;
  /** Where this text can be edited for this reader now; empty: Autark's own text, only to read. */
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
  /** Optional company template. Separate from blocks so old clients cannot accidentally overwrite it. */
  instructions?: TextBlock & { problem?: string };
  /** Agent editor starts with the inherited template unless a separate file exists. */
  agentInstructions?: TextBlock & { problem?: string };
  /** The placeholders and what they stand for for this agent ("user_name" → "Maria"). */
  values: Record<string, string>;
}

declare module '../api/methods.ts' {
  interface Methods {
    // ----------------------------------------------------------------- AI texts
    /** Writes the company's own copy of a text (`text: null`: removes it – the standard stands again). */
    'texts.setCompany': { params: { id: string; text: string | null }; result: TextBlock };
    /** An agent's system prompt as it reads it now, with its editable texts. */
    'agents.prompt': { params: { agentId: string }; result: PromptView };
    /** Writes an agent's own copy of a text (`text: null`: removes it – the company's or the standard stands again). */
    'agents.setText': { params: { agentId: string; id: string; text: string | null }; result: TextBlock };
  }
}

export {};
