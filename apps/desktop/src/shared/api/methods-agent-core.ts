// RPC contract part: B-044 an agent's home project (agents.setHome – the person's set or clear; agents set their own
// through the agents.update tool). Handler: runtime/rpc/handlers/agent-core.ts. Merged into Methods by module
// augmentation (methods.ts is at its size limit). Owns: this method shape. Never: behaviour.

import type { AgentHome } from '../model/agent-core.ts';

declare module '../api/methods.ts' {
  interface Methods {
    /** B-044, owner (a folder of this PC): sets (an absolute folder) or clears (null / '') the agent's home project. */
    'agents.setHome': { params: { agentId: string; home: string | null }; result: { home?: AgentHome } };
  }
}

export {};
