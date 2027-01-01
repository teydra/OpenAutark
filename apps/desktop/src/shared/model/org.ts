// Organization model: spaces (life areas), agents and their place in the company.
// Owns: the plain-data shapes shared by runtime, UI, PWA and peers.
// Never: contains behaviour; validation lives in the runtime services.

import type { ModelPolicy } from './providers.ts';

/** A life area the person manages: their company, personal brand, private life … */
export interface Space {
  id: string;
  name: string;
  kind: 'company' | 'brand' | 'private' | 'custom';
  color?: string; // token name or #rrggbb
  sort: number;
  createdAt: number;
  archivedAt?: number;
}

export interface Avatar {
  kind: 'initials' | 'emoji' | 'image';
  value: string; // initials/emoji text, or a file id for an image
  color?: number; // palette index 0..5 (UI maps to the Codex-like avatar palette)
  chosen?: true; // initials or an emoji put in a picture's place on purpose: no portrait is made for them (org/own-face.ts)
}

/**
 * What a person (or a managing agent) set: 'paused' holds the agent's work, 'idle' lets it run. Whether the agent works
 * right now is never stored here – it works exactly while it has a running run (AgentActivity, runtime/chat/live.ts).
 */
export type AgentStatus = 'idle' | 'paused';

/** A long-lived AI colleague. Identity survives model/engine changes. */
export interface Agent {
  id: string;
  name: string;
  role: string; // job title, e.g. "Video editor"
  avatar: Avatar;
  spaceId?: string;
  managerId?: string; // reports to; undefined = reports to the human
  team?: string; // free text team name, e.g. "Marketing"
  mode: string; // default mode key (resources/modes)
  skills: string[]; // extra skill names beyond the mode's skills
  modelPolicy: ModelPolicy;
  deviceId?: string; // device whose engines/tools this agent uses by default (undefined = home)
  /** Umzug 21.11.2026: the PCs (device ids) the agent is also at home on besides `deviceId`; only among them does it go on by itself while its PC cannot be reached (migration 113). Absent/empty: it waits for its PC. */
  homes?: string[];
  status: AgentStatus;
  template?: string; // template key it was hired from
  /** Speaking voice of the speech model (e.g. "nova"), the default of media.speak (MM3); undefined = the model's default. */
  voice?: { name?: string; speed?: number };
  /** The agent's own look line (3.4.24): what stands out at thumbnail size – hair outline, face shape, collar. The team's lines are read for the mix-up check. */
  look?: string;
  createdBy: string; // 'human' or an agent id
  createdAt: number;
  updatedAt: number;
  archivedAt?: number;
  /** 29.12.2026: when a person last pressed Stop in a chat for it, and when one last asked it for something again (migration 163, runtime/agents/team-stop.ts). Read through stoppedNow and restsNow. */
  stoppedAt?: number;
  goesOnAt?: number;
}

/** Stopped by a person's Stop in a chat and not asked for anything since. */
export const stoppedNow = (agent: Pick<Agent, 'stoppedAt' | 'goesOnAt'>): boolean => (agent.stoppedAt ?? 0) > (agent.goesOnAt ?? 0);

/** Starts nothing: paused, or stopped. */
export const restsNow = (agent: Pick<Agent, 'status' | 'stoppedAt' | 'goesOnAt'>): boolean => agent.status === 'paused' || stoppedNow(agent);

/**
 * An edit of an agent (agents.update): its fields, and `instructions` – the whole new text of its SYSTEM.md, the one
 * place an agent's instructions live (runtime/agent-core; read with agents.instructions, never part of the Agent).
 */
export type AgentPatch = Partial<Agent> & { instructions?: string };

/** Template used by managers to hire agents (resources/agents/<key>.md front matter). */
export interface AgentTemplate {
  key: string;
  name: string; // default display name
  role: string;
  description: string;
  mode: string;
  skills: string[];
  spaceKind?: Space['kind'];
  instructions: string;
  /** 'human': hired agents report to the person, never into the hiring manager's branch (the secretary). */
  reportsTo?: 'human';
}

/** Org tree node returned to the UI (agents nested under their manager). */
export interface OrgNode {
  agent: Agent;
  reports: OrgNode[];
}
