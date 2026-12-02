// The small layers above everything – the shared context menu (context-menu.tsx), the confirm/askText dialog
// (dialog.tsx), the share card (pwa/share.ts) and every open popover and menu (popover.tsx, the profile menu among
// them) – register here, so the phone's Back (ui/pwa/back.ts) closes them first without importing their markup.
// Owns: that list. Never: draws anything.

interface BackLayer { open: () => boolean; close: () => void }

const layers: BackLayer[] = [];

/** Adds a layer; the returned call takes it away again (a popover closed or gone). */
export function addBackLayer(layer: BackLayer): () => void {
  layers.push(layer);
  return () => { const at = layers.indexOf(layer); if (at >= 0) layers.splice(at, 1); };
}

/** Whether a menu or a confirm is open now. */
export function backLayerOpen(): boolean {
  return layers.some((layer) => layer.open());
}

/** Closes what is open (a confirm counts as cancelled). */
export function closeBackLayer(): void {
  for (const layer of [...layers]) if (layer.open()) layer.close(); // a copy: closing may take a layer away
}
