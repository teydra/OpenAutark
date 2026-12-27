// The small layers above everything – the shared context menu (context-menu.tsx), the confirm/askText dialog
// (dialog.tsx), the share card (pwa/share.ts) and every open popover and menu (popover.tsx, the profile menu among
// them) – register here, so the phone's Back (ui/pwa/back.ts) closes them first without importing their markup.
// Owns: that list. Never: draws anything.

import { signal } from '@preact/signals';

/** `back`: what Back does instead of closing it (a menu that shows a view goes back to its rows). */
/** `under`: part of the screen itself (the header's search field), so anything open over it closes first. */
interface BackLayer { open: () => boolean; close: () => void; back?: () => void; historyChat?: string; floating?: boolean; under?: boolean }

/** A full-screen child of a chat panel also needs a browser history entry. */
export const chatHistoryLayer = signal<BackLayer | null>(null);

const layers: BackLayer[] = [];

/** Adds a layer; the returned call takes it away again (a popover closed or gone). */
export function addBackLayer(layer: BackLayer): () => void {
  layers.push(layer);
  if (layer.historyChat) chatHistoryLayer.value = layer;
  return () => {
    const at = layers.indexOf(layer);
    if (at >= 0) layers.splice(at, 1);
    if (chatHistoryLayer.peek() === layer) chatHistoryLayer.value = null;
  };
}

/** Whether a menu or a confirm is open now. */
export function backLayerOpen(): boolean {
  return layers.some((layer) => layer.open());
}

/** Closes every floating menu and popover, a covered one too; the panel, a dialog and a call stay. */
export function closeFloating(): void {
  for (const layer of [...layers]) if (layer.floating) layer.close();
}

/** The phone's Back: closes what is open (a confirm counts as cancelled) or takes its one step back inside it. */
export function closeBackLayer(): void {
  const open = layers.filter((layer) => layer.open()); // a copy: closing may take a layer away
  const over = open.filter((layer) => !layer.under);
  for (const layer of over.length ? over : open) (layer.back ?? layer.close)();
}
