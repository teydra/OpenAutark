// What an agent shows of itself in a call: its look (nothing runs then), or one source – a screen, an app's window, an area of the
// screen, an image or a video. The runtime (calls/pictures.ts) opens a hidden window for it in Electron main (picture-window.ts),
// whose page (ui/meeting/picture-page.ts) sends the source as that agent's own video to every device in the call.
// Owns: the shapes those three share. Never: captures, sends or decides who may show what.

import type { ScreenRect } from '../api/host-bridge.ts';
import type { CallSignal } from './call.ts';

/** A part of this PC's screens: one whole screen (its number), one app's window (words of its title) or an area in the pixels computer.act takes. */
export interface ScreenChoice { screen?: number; window?: string; area?: ScreenRect }

/** A part of a captured picture, each number a share of its full size (0–1). */
export interface PictureCrop { x: number; y: number; width: number; height: number }

/** The one source an agent shows. A file is an image or a video on this PC, `loop`: the video starts again at its end. */
export type PictureSource = { choice: ScreenChoice } | { file: string; mime: string; name: string; loop?: boolean };

/** Whom a hidden window of a call is connected with: its own leg, the legs beside it (calls.peers), the STUN servers as a window of the call uses them, and what the legs signalled since the last time. */
export interface LegPeople { me: string; peers: Array<{ id: string; name: string }>; ice: readonly string[]; signals: Array<{ from: string; data: CallSignal }> }

/** What the runtime asks of the picture `id`. `news` is answered when there is something to tell, at the latest after NEWS_MS. */
export type PictureAsk = { id: string } & (
  | { do: 'show'; source: PictureSource }
  | { do: 'meet'; people: LegPeople }
  | { do: 'news' }
  | { do: 'close' }
);

/** Why a picture is over by itself: its video has ended, or what it showed is no longer there. */
export type PictureOver = 'played' | 'closed';

export interface PictureNews {
  sends: Array<{ to: string; data: CallSignal }>;
  /** Who is connected to the picture now, by name: the call's devices and the guests of their links. */
  linked: string[];
  over?: PictureOver;
}

/** `shown`: what is shown, in words, with its size (after `show`). */
export interface PictureTell extends Partial<PictureNews> { shown?: string }

export const NEWS_MS = 25_000;

/** What main calls in the picture's page. A source without `file` is what the page may capture just then. */
export interface PicturePage {
  show(source: { shown: string; file?: { url: string; video: boolean; loop: boolean }; crop: PictureCrop | null }): Promise<{ width: number; height: number }>;
  meet(people: LegPeople): void;
  news(): Promise<PictureNews>;
}
