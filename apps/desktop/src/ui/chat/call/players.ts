// The sound of a circle's connections in this window: one audio element per stream, at the call's volume and on the
// speaker chosen for calls (audio-devices.ts), also when another one is picked while they play.
// Decision: an element plays only once it is on the chosen speaker, and moves one step at a time. Chromium answers a second
// setSinkId at once when it names the speaker still in effect, so a quick "headset, back to the default" would end on the headset.
// Owns: those elements. Never: which stream plays (people-call.ts, agent-pictures.ts).

import { effect } from '@preact/signals';
import { choiceNow, chosenAudio, rememberAudio } from './audio-devices.ts';
import { awaySounds } from './call-sound.ts';
import { followCallVolume } from './call-volume.ts';

/** `on`: the speaker its element was last sent to ('': the default). `moving`: until it is where it should be. */
interface Out { readonly player: HTMLAudioElement; stream: MediaStream; on: string; moving?: Promise<void> }

const wanted = (): string => choiceNow().output ?? '';

/** Moves an element until it is on the speaker chosen now. One that is gone is forgotten, as the agents' leg does (media-leg.ts). */
async function move(out: Out): Promise<void> {
  while (out.on !== wanted()) {
    const output = wanted();
    try { await out.player.setSinkId?.(output); } catch { if (output && wanted() === output) rememberAudio({ output: undefined }); }
    out.on = output;
  }
  out.moving = undefined;
}

/** What has to end before it may play; undefined: it is on the chosen speaker. */
function route(out: Out): Promise<void> | undefined {
  if (!out.moving && out.on !== wanted()) out.moving = move(out);
  return out.moving;
}

export class Players {
  private readonly all = new Map<string, Out>();
  private readonly offs: Array<() => void>;
  private readonly callId: string;
  private silent = false;

  constructor(callId: string) {
    this.callId = callId;
    this.offs = [
      effect(() => { void chosenAudio.value; for (const out of this.all.values()) void route(out); }),
      effect(() => { void awaySounds.value; this.mute(); }),
    ];
  }

  /** Not heard here: all of it while silent, and who is heard through an outside meeting (`id` begins with the peer's). */
  private muted(id: string): boolean { return this.silent || awaySounds.peek().has(`${this.callId} ${id.split(' ')[0]}`); }
  private mute(): void { for (const [id, { player }] of this.all) player.muted = this.muted(id); }

  /** Nothing of it is heard here while `on` (quiet-here.ts); the streams stay, for who speaks and for a recording. */
  silence(on: boolean): void {
    this.silent = on;
    this.mute();
  }

  /** Plays `stream` as `id` from now (null: no longer). */
  play(id: string, stream: MediaStream | null): HTMLAudioElement | undefined {
    const had = this.all.get(id);
    if (!stream) {
      if (had) had.player.srcObject = null;
      this.all.delete(id);
      return;
    }
    const out: Out = had ?? { player: new Audio(), stream, on: '' };
    out.player.autoplay = true;
    out.player.muted = this.muted(id);
    out.stream = stream;
    this.all.set(id, out);
    const start = () => {
      if (this.all.get(id) !== out || out.stream !== stream) return; // left, or another stream took its place
      if (out.player.srcObject !== stream) { out.player.srcObject = stream; followCallVolume(out.player); } // at the call's level (call-volume.ts, 8-1.18)
      void out.player.play().catch(() => undefined);
    };
    const moving = route(out);
    if (moving) void moving.then(start); else start();
    return out.player;
  }

  stop(): void {
    for (const off of this.offs) off();
    for (const { player } of this.all.values()) player.srcObject = null;
    this.all.clear();
  }
}
