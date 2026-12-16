// Global keyboard shortcuts. Combos are written like "mod+k", "mod+shift+o", "mod+,".
// `mod` is Cmd on macOS and Ctrl elsewhere.
// A shortcut names itself where it is registered, so the Keyboard shortcuts list (shell/ShortcutsDialog.tsx) reads this
// registry instead of keeping its own copy.
// Owns: one keydown listener and the shortcut registry. Never: handles keys inside inputs
// unless the combo uses mod (plain letters always belong to the focused field).

import { isMobile, os, platform } from './platform.ts';

type Handler = (event: KeyboardEvent) => void;
/** What the shortcuts list says; `shown` false leaves it out where the key does nothing. */
export interface HotkeyInfo { label: string; shown?: () => boolean }
const registry = new Map<string, { handler: Handler; info?: HotkeyInfo }>();
let installed = false;

function comboOf(event: KeyboardEvent): string {
  const parts: string[] = [];
  const mod = os === 'mac' ? event.metaKey : event.ctrlKey;
  if (mod) parts.push('mod');
  if (event.altKey) parts.push('alt');
  if (event.shiftKey) parts.push('shift');
  parts.push(event.key.length === 1 ? event.key.toLowerCase() : event.key.toLowerCase());
  return parts.join('+');
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing) return;
  const combo = comboOf(event);
  const handler = registry.get(combo)?.handler;
  if (!handler) return;
  const target = event.target as HTMLElement | null;
  const typing = !!target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
  if (typing && !combo.startsWith('mod')) return;
  event.preventDefault();
  handler(event);
}

/** Registers a shortcut; returns an unregister function. */
export function hotkey(combo: string, handler: Handler, info?: HotkeyInfo): () => void {
  if (!installed) {
    installed = true;
    window.addEventListener('keydown', onKeyDown);
  }
  registry.set(combo, { handler, info });
  return () => { if (registry.get(combo)?.handler === handler) registry.delete(combo); };
}

/** The registered shortcuts that work here, in the order they were registered. */
export function listHotkeys(): Array<{ combo: string; label: string }> {
  return [...registry].flatMap(([combo, { info }]) => (info && (info.shown?.() ?? true) ? [{ combo, label: info.label }] : []));
}

/** Human-readable label, e.g. "Ctrl+K" / "⌘K". */
export function comboLabel(combo: string, mac = os === 'mac'): string {
  return combo.split('+').map((part) => {
    if (part === 'mod') return mac ? '⌘' : 'Ctrl';
    if (part === 'shift') return mac ? '⇧' : 'Shift';
    if (part === 'alt') return mac ? '⌥' : 'Alt';
    return part.length === 1 ? part.toUpperCase() : part;
  }).join(mac ? '' : '+');
}

/** A menu's shortcut label, only where there is a keyboard: a phone shows none (S9, 16.12.2026: "Ctrl+," beside Settings). */
export const shortcutHint = (combo: string): string | undefined => platform === 'desktop' || !isMobile.value ? comboLabel(combo) : undefined;
