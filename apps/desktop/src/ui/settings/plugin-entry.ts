// The address #/settings/plugins/<id> opens the Plugins page at one plugin: an installed one, named by its folder or by its id in
// the store, or else an entry of the store, which the search then looks up. An agent gives such a link.
// Owns: which plugin the address means, and that the page goes to it once. Never: installs, asks or changes anything.

import { useCallback, useRef } from 'preact/hooks';
import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import { route } from '../lib/router.ts';

export interface PluginEntry {
  id: string | undefined;
  /** The ref of the entry's name: the first time it is there, the page scrolls to it and it takes the focus. */
  land: (name: HTMLElement | null) => void;
}

export const isEntry = (plugin: PluginInfo, id: string | undefined): boolean => id !== undefined && (plugin.id === id || plugin.store?.id === id);

export function usePluginEntry(): PluginEntry {
  const at = route.value;
  const id = at.view === 'settings' ? at.entry : undefined;
  const reached = useRef<string | undefined>(undefined);
  const land = useCallback((name: HTMLElement | null) => {
    if (!name || !id || reached.current === id) return;
    reached.current = id;
    requestAnimationFrame(() => { // after Settings.tsx put the new page at its top
      name.scrollIntoView({ block: 'center' });
      name.focus({ preventScroll: true });
    });
  }, [id]);
  return { id, land };
}
