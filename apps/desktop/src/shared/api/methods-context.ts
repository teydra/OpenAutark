// Owns: the Context viewer RPC types and provenance labels. Never: grants access or transports headers.
import type { EngineId } from '../model/providers.ts';

export type ContextLabel = 'outgoing' | 'input-sent' | 'unavailable';
export type ContextReason = 'empty' | 'codex-partial' | 'claude-tap' | 'claude-no-body' | 'too-large' | 'unreadable';
export interface ContextRecord {
  engine: EngineId;
  agentId: string;
  runId: string;
  at: number;
  label: ContextLabel;
  reason?: ContextReason;
  masked?: boolean;
  tokensPerBlock?: { key: string; chars: number; tokens: number }[];
}
export interface ContextRead {
  id: string;
  revision?: number;
  /** No part: only metadata. 'body' is the complete export; 'block' addresses a top-level field by index. */
  part?: 'body' | 'block' | 'search';
  block?: number;
  offset?: number;
  query?: string;
}
export interface ContextResult {
  record: ContextRecord | null;
  revision?: number;
  chunk?: string;
  nextOffset?: number;
  matches?: number[];
}

declare module './methods.ts' {
  interface Methods {
    'agents.contextInspect': { params: ContextRead; result: ContextResult };
  }
}
