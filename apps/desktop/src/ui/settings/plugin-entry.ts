// The address #/settings/plugins/<id> opens the Plugins page at one plugin: an installed one, named by its folder or by its id in
// the store, or else an entry of the store, which the search then looks up. An agent gives such a link.
// #/settings/plugins/discover, an older address, is the same page.
// Owns: which plugin the address means, and that the page goes to it once. Never: installs, asks or changes anything.

import { useMemo } from 'preact/hooks';
import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import { route } from '../lib/router.ts';

export const DISCOVER = 'discover';

export interface PluginEntry {
  discover: boolean;
  id: string | undefined;
  /** The ref of the entry's name: the first time it is there, the page scrolls to it and it takes the focus. */
  land: (name: HTMLElement | null) => void;
}

export const isEntry = (plugin: PluginInfo, id: string | undefined): boolean => id !== undefined && (plugin.id === id || plugin.store?.id === id);

export function usePluginEntry(list: PluginInfo[] | undefined, mayFind: boolean): PluginEntry {
  const at = route.value;
  const path = at.view === 'settings' ? at.entry : undefined;
  const id = path === DISCOVER ? undefined : path === '/' + DISCOVER ? DISCOVER : path;
  const discover = path === DISCOVER || Boolean(id && mayFind && list && !list.some((plugin) => isEntry(plugin, id)));
  const land = useMemo(() => {
    let reached = false;
    return (name: HTMLElement | null) => {
      if (!name || !id || reached) return;
      reached = true;
      requestAnimationFrame(() => { // after Settings.tsx put the new page at its top
        if (name.isConnected === false) return;
        name.scrollIntoView({ block: 'center' });
        name.focus({ preventScroll: true });
      });
    };
  }, [id, discover]);
  return { discover, id, land };
}
