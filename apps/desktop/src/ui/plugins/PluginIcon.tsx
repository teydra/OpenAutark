// A plugin's icon wherever one stands (the bar, Settings › Plugins): the picture from its folder, the app icon it names, or
// the default. A picture keeps its own colours; an app icon takes the text's.
// Owns: this drawing, and that a name without an icon never leaves an empty spot. Never: reads a file (the picture comes
// with plugins.list as a data: address).

import { useEffect, useState } from 'preact/hooks';
import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import { Icon, type IconName } from '../lib/icons.tsx';
import { DEFAULT_ICON, iconKind } from './icon-kind.ts';

/** Names asked for before, and whether the app has them. */
const known = new Map<string, boolean>([[DEFAULT_ICON, true]]);

/** The name, or the default once it is clear that the app has no such icon. */
function useKnownName(name: string): IconName {
  const [, redraw] = useState(0);
  useEffect(() => {
    if (known.has(name)) return undefined;
    const probe = new Image();
    let here = true;
    const answer = (found: boolean) => { known.set(name, found); if (here) redraw((n) => n + 1); };
    probe.onload = () => answer(true);
    probe.onerror = () => answer(false);
    probe.src = `icons/${name}.svg`;
    return () => { here = false; };
  }, [name]);
  return (known.get(name) === false ? DEFAULT_ICON : name) as IconName;
}

function NamedIcon(props: { name: string; size: number }) {
  return <Icon name={useKnownName(props.name)} size={props.size} />;
}

export function PluginIcon(props: { plugin: Pick<PluginInfo, 'icon'>; size?: number }) {
  const size = props.size ?? 18;
  const kind = iconKind(props.plugin.icon);
  if ('picture' in kind) return <img class="plugin-icon" src={kind.picture} width={size} height={size} alt="" />;
  return <NamedIcon name={kind.name} size={size} />;
}
