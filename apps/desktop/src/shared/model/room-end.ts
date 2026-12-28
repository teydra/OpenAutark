// A request to end one running meeting. Only the host sees the short-lived question.
// Owns: the host's UI protocol. Never: a way to ask as an agent or supply an identity.

export interface RoomEndPrompt { requestId: string; remainingMs: number }
export interface RoomEndResult { pending?: RoomEndPrompt; ended?: true; kept?: true }
export type RoomEndChoice = { action: 'read' } | { action: 'keep' | 'end'; requestId: string };

declare module '../api/methods.ts' {
  interface Methods {
    'calls.roomEnd': {
      params: { conversationId: string; callId: string } & RoomEndChoice;
      result: RoomEndResult;
    };
  }
}
