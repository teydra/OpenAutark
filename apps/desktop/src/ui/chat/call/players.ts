// The sound of a circle's connections in this window: one audio element per stream, at the call's volume.
// Owns: those elements. Never: which stream plays (people-call.ts, agent-pictures.ts).

import { followCallVolume } from './call-volume.ts';

export class Players {
  private readonly all = new Map<string, HTMLAudioElement>();

  /** Plays `stream` as `id` from now (null: no longer). */
  play(id: string, stream: MediaStream | null): void {
    const player = this.all.get(id) ?? new Audio();
    this.all.set(id, player);
    player.autoplay = true;
    if (player.srcObject !== stream) { player.srcObject = stream; followCallVolume(player); } // at the call's level (call-volume.ts, 8-1.18)
    if (stream) void player.play().catch(() => undefined); else this.all.delete(id);
  }

  stop(): void {
    for (const player of this.all.values()) player.srcObject = null;
    this.all.clear();
  }
}
