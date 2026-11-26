// RPC contract part (wave 3): an agent's core folder – the state of its SYSTEM.md (the instructions
// agents.update edits) and its Main Skills. B-044: its home project (agents.setHome – the person's set or clear; agents
// set their own through the agents.update tool). Owner 15.11.2026: agents.setHuman – the person's own HUMAN.md.
// Handlers: runtime/rpc/handlers/agent-core.ts. Merged into Methods by module augmentation (methods.ts is at its size
// limit). Owns: these method shapes. Never: behaviour.

import type { AgentCoreInfo, AgentHome } from '../model/agent-core.ts';

declare module '../api/methods.ts' {
  interface Methods {
    /** 'chat': SYSTEM.md's state (notice), the Main Skills, the home project; `folder` and the home's path only for the person on the PC. */
    'agents.core': { params: { agentId: string }; result: AgentCoreInfo };
    /** B-044, owner (a folder of this PC): sets (an absolute folder) or clears (null / '') the agent's home project. */
    'agents.setHome': { params: { agentId: string; home: string | null }; result: { home?: AgentHome } };
    /** 'manage': writes the agent's HUMAN.md – the person's own lines, last in its system prompt ('' empties it); returns its text. */
    'agents.setHuman': { params: { agentId: string; text: string }; result: { human: string } };
  }
}

export {};
