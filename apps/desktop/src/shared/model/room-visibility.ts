// A person reviews the company audience before opening an unused meeting.
// Owns: the preview and confirmation on the wire. Never: decides who may change a meeting.

import type { RoomEntry } from './room-topics.ts';

export interface RoomVisibilityPreview {
  state: 'review';
  title: string;
  entry: RoomEntry;
  revision: string;
}

declare module '../api/methods.ts' {
  interface Methods {
    'chats.roomVisibility': {
      params: { id: string; chatRef: string } & ({ action: 'review' } | { action: 'company'; revision: string });
      result: RoomVisibilityPreview | { state: 'company' };
    };
  }
}

/** Assigned only on widening. A queued send keeps the audience at Send, not the one found at delivery. */
declare module './chat.ts' {
  interface ConversationSettings { roomPublished?: string }
  interface SendMessageInput { roomPublished?: string }
}

export const AUDIENCE_CHANGED = 'This meeting’s audience changed. Check who can see it before sending again.';
