// A plugin's icon wherever one stands (the bar, Settings › Plugins): the picture from its folder, the app icon it names, or
// the first letter of its title. A picture keeps its own colours; an app icon and a letter take the text's.
// Owns: this drawing, and that a name without an icon never leaves an empty spot. Never: reads a file (the picture comes
// with plugins.list as a data: address).

import { useEffect, useState } from 'preact/hooks';
import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import { Icon, type IconName } from '../lib/icons.tsx';
import { DEFAULT_ICON, iconKind, letterOf } from './icon-kind.ts';

/** Names asked for before, and whether the app has them. */
const known = new Map<string, boolean>();

/** Whether the app has this icon; true until it is clear that it has none. */
function useKnown(name: string): boolean {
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
  return known.get(name) !== false;
}

function Letter(props: { title?: string; size: number }) {
  const letter = letterOf(props.title);
  if (!letter) return <Icon name={DEFAULT_ICON} size={props.size} />;
  return <span class="plugin-letter" aria-hidden="true" style={{ '--size': `${props.size}px` }}>{letter}</span>;
}

function NamedIcon(props: { name: string; title?: string; size: number }) {
  if (!useKnown(props.name)) return <Letter title={props.title} size={props.size} />;
  return <Icon name={props.name as IconName} size={props.size} />;
}

/** Without a title, the neutral sign of all plugins stands where a letter would. */
export function PluginIcon(props: { plugin: Pick<PluginInfo, 'icon'> & Partial<Pick<PluginInfo, 'title'>>; size?: number }) {
  const { icon, title } = props.plugin;
  const size = props.size ?? 18;
  const kind = iconKind(icon);
  if (!kind) return <Letter title={title} size={size} />;
  // Not to be dragged by itself: a finger resting on a picture would start that and end the long press (the bar's menu).
  if ('picture' in kind) return <img class="plugin-icon" src={kind.picture} width={size} height={size} alt="" draggable={false} />;
  return <NamedIcon name={kind.name} title={title} size={size} />;
}
