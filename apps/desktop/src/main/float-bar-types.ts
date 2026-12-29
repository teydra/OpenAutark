// What the bubble's parts agree on (split from float-bar.ts 18.12.2026): its kept place, what the window (float-bar-window.ts)
// and desktop.ts give the logic (float-bar.ts), the actions the page sends and the view it gets back.
// Owns: these types. Never: code.

import type { NavigateRequest } from '../shared/api/desktop.ts';
import type { MethodName, ParamsOf, ResultOf } from '../shared/api/methods.ts';
import type { FloatLook, Rect } from './float-bar-place.ts';
import type { QuickLine } from './float-quick.ts';

export interface FloatPlace { x: number; y: number; look: 'dot' | 'tab'; hidden?: boolean }
export interface FloatShot { data: Uint8Array; mime: string; thumb: string }

export interface FloatRpc {
  call<M extends MethodName>(method: M, params?: ParamsOf<M>, timeoutMs?: number): Promise<ResultOf<M>>;
}

/** What the window gives the logic (float-bar-window.ts, a fake in tests). */
export interface FloatWindow {
  bounds(): Rect;
  setBounds(rect: Rect): void;
  /** The work area of the display holding `point` (DIP). */
  workArea(point: { x: number; y: number }): Rect;
  /** The look changed: the page redraws (and the panel gets the keyboard). */
  show(look: FloatLook, focus: boolean): void;
  /** The bubble is hidden: nothing shows until the next show. */
  hide(): void;
  /** The view changed without a new look: the page redraws, nothing moves or takes focus. */
  redraw(): void;
  /** Where the pointer is on the screen (DIP) – the rail icon's pull follows it. */
  cursor(): { x: number; y: number };
}

export interface FloatDeps {
  rpc: FloatRpc;
  /** A screenshot of the display holding `point`, as JPEG with a small thumbnail. */
  shot(point: { x: number; y: number }): Promise<FloatShot>;
  load(): FloatPlace | null;
  save(place: FloatPlace): void;
  /** Shows the app window at a chat or task (desktop.ts: the window's navigate). */
  open(request: NavigateRequest): void;
  /** Starts the chat's call in the app's page; the window stays as it is (hidden, minimized or behind). */
  call(conversationId: string, chatRef?: string): void;
  /** Ends the page's call in that chat. */
  endCall(conversationId: string): void;
  /** Opens the live Moonwalk panel (moon-window.ts); left out where there is none, and then there is no moon. */
  moon?(): void;
  /** The bubble shows (true) or was hidden (false): the tray's Show/Hide entry. */
  shownChanged?(shown: boolean): void;
  /** A timer (default setTimeout); returns its cancel. */
  after?(ms: number, fn: () => void): () => void;
  /** The bubble's home spot: the middle of the app's sidebar icon on the screen (DIP), or null while it does not show. */
  home?(): { x: number; y: number } | null;
  /** The primary display's work area – where a first start puts the dot. */
  primaryArea(): Rect;
  log(line: string): void;
}

/** What the page sees after every action. */
export interface FloatView {
  look: FloatLook;
  shots: string[];
  text: string;
  note?: string;
  done?: boolean;
  /** A post is on its way: the field waits. */
  sending?: true;
  /** The icon was clicked while it is out: pulse, so the person sees where it is. */
  here?: boolean;
  /** "Hey Autark" is on: the page listens and shows it (float-hey.ts). */
  ear?: true;
  /** Words "Hey Autark" just added to the text, numbered: a field being typed in is not redrawn, so the page adds them itself. */
  add?: { n: number; words: string };
  /** The page's call (the pill; a folded tab shows it as its colour); `title` is "Calling…" until the page reports it. */
  call?: { title: string };
  /** The moon beside the call button. */
  moon?: true;
  quick?: QuickLine[]; // the panel's quick area, open: the phone's rows (float-quick.ts)
}

export type FloatAction =
  | { act: 'view' }
  | { act: 'open' }
  | { act: 'close' }
  | { act: 'fold' }
  | { act: 'unfold' }
  | { act: 'shot' }
  | { act: 'drop'; index: number }
  | { act: 'move'; x: number; y: number }
  | { act: 'moved' }
  | { act: 'text'; text: string }
  | { act: 'take'; on: boolean } // the page has a recording main has not heard yet, or no longer
  | { act: 'hear'; wav: string }
  | { act: 'unhear' }
  | { act: 'send'; text: string; call?: boolean; bare?: boolean } // bare: only the words (float-hey.ts)
  | { act: 'hold' }
  | { act: 'quick'; wav: string }
  | { act: 'ear'; pcm: string } // a piece of the listening microphone (float-hey.ts), never a take
  | { act: 'hide' } | { act: 'app' } | { act: 'moon' }
  | { act: 'hangup' } | { act: 'details' } | { act: 'go'; to: string };
