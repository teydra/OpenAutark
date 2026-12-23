// The sound of a circle's connections in this window: one audio element per stream, at the call's volume and on the
// speaker chosen for calls (audio-devices.ts), also when another one is picked while they play.
// Owns: those elements. Never: which stream plays (people-call.ts, agent-pictures.ts).

import { effect } from '@preact/signals';
import { chosenAudio, rememberAudio } from './audio-devices.ts';
import { followCallVolume } from './call-volume.ts';

/** Moves a player to a speaker ('': the default). One that is gone is forgotten, as the agents' leg does (media-leg.ts). */
async function playOn(player: HTMLAudioElement, output: string): Promise<void> {
  try { await player.setSinkId?.(output); } catch { if (output && chosenAudio.peek().output === output) rememberAudio({ output: undefined }); }
}

export class Players {
  private readonly all = new Map<string, HTMLAudioElement>();
  private readonly off: () => void;

  constructor() {
    this.off = effect(() => { const output = chosenAudio.value.output ?? ''; for (const player of this.all.values()) void playOn(player, output); });
  }

  /** Plays `stream` as `id` from now (null: no longer). */
  play(id: string, stream: MediaStream | null): void {
    const had = this.all.get(id);
    const player = had ?? new Audio();
    this.all.set(id, player);
    const output = chosenAudio.peek().output;
    if (!had && stream && output) void playOn(player, output);
    player.autoplay = true;
    if (player.srcObject !== stream) { player.srcObject = stream; followCallVolume(player); } // at the call's level (call-volume.ts, 8-1.18)
    if (stream) void player.play().catch(() => undefined); else this.all.delete(id);
  }

  stop(): void {
    this.off();
    for (const player of this.all.values()) player.srcObject = null;
    this.all.clear();
  }
}
