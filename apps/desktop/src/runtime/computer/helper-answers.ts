// What the Windows helper (and a linked PC's preview) answers, as the types the computer service hands on.
// Owns: the shape of a window, of a window's elements for a Moonwalk job and of a preview, and what a broken answer becomes.
// Never: calls the helper or keeps a window (service.ts).

import { WorkforceError } from '../../shared/errors.ts';
import { parseNodes, type UiNode } from './tree.ts';

export interface WindowInfo {
  hwnd: number;
  title: string;
  process: string;
  pid: number;
  rect?: [number, number, number, number];
  minimized: boolean;
  foreground: boolean;
  /** A window of the Workforce app itself. */
  app: boolean;
  /** The kind of window, as its program calls it. */
  cls?: string;
}

/** A window as a Moonwalk job reads it. The rows of a menu or a list that dropped down follow the window's own, from `from` on.
 *  `beside`: a small window of a browser over its page (moon-windows.ts); the page goes on working next to it. */
export interface WindowNodes { hwnd: number; title: string; nodes: UiNode[]; popups: { hwnd: number; from: number; beside?: string }[]; truncated: boolean }

/** The window a tree/search answer belongs to (refs are keyed by it). */
export function windowId(answered: unknown, asked: number | undefined): number {
  if (typeof answered === 'number' && Number.isFinite(answered)) return answered;
  return asked ?? 0;
}

export function parseWindowNodes(value: unknown, asked: number): WindowNodes {
  const answer = (value ?? {}) as { hwnd?: unknown; title?: unknown; nodes?: unknown; popups?: unknown; truncated?: unknown };
  const popups = (Array.isArray(answer.popups) ? answer.popups as { hwnd?: unknown; from?: unknown }[] : [])
    .flatMap((one) => (typeof one?.hwnd === 'number' && typeof one.from === 'number' ? [{ hwnd: one.hwnd, from: one.from }] : []));
  return { hwnd: windowId(answer.hwnd, asked), title: typeof answer.title === 'string' ? answer.title : '', nodes: parseNodes(answer.nodes), popups, truncated: answer.truncated === true };
}

export function parseWindow(value: unknown): WindowInfo | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const item = value as Record<string, unknown>;
  if (typeof item.hwnd !== 'number') return undefined;
  const rect = Array.isArray(item.rect) && item.rect.length === 4 ? item.rect as [number, number, number, number] : undefined;
  return {
    hwnd: item.hwnd, title: String(item.title ?? ''), process: String(item.process ?? ''), pid: Number(item.pid ?? 0), rect,
    minimized: item.minimized === true, foreground: item.foreground === true, app: item.app === true,
    ...(typeof item.cls === 'string' && item.cls ? { cls: item.cls } : {}),
  };
}

export function parsePreview(value: unknown): { dataUrl: string; width: number; height: number; at: number } {
  const item = (value ?? {}) as Record<string, unknown>;
  if (typeof item.dataUrl !== 'string' || !/^data:image\/(png|jpeg);base64,/.test(item.dataUrl)) {
    throw new WorkforceError('unavailable', 'The linked PC returned no screen image.');
  }
  return { dataUrl: item.dataUrl, width: Number(item.width) || 0, height: Number(item.height) || 0, at: Number(item.at) || Date.now() };
}
