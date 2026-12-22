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
export type PictureSource = { choice: ScreenChoice } | { file: string; mime: string; loop?: boolean };

/** Whom the picture goes to: its own leg, the legs beside it and what they signalled since the last time. */
export interface PicturePeople { me: string; peers: Array<{ id: string; name: string }>; ice: Array<{ urls: string | string[]; username?: string; credential?: string }>; signals: Array<{ from: string; data: CallSignal }> }

/** What the runtime asks of the picture `id`. `news` is answered when there is something to tell, at the latest after NEWS_MS. */
export type PictureAsk = { id: string } & (
  | { do: 'show'; source: PictureSource }
  | { do: 'meet'; people: PicturePeople }
  | { do: 'news' }
  | { do: 'close' }
);

/** Why a picture is over by itself: its video has ended, or what it showed is no longer there. */
export type PictureOver = 'played' | 'closed';

export interface PictureTell {
  /** After `show`: what is shown, in words, and its size. */
  shown?: string; width?: number; height?: number;
  sends?: Array<{ to: string; data: CallSignal }>;
  /** The legs that have the picture's connection now. */
  linked?: string[];
  over?: PictureOver;
}

export const NEWS_MS = 25_000;
