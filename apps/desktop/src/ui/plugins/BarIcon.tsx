// The dashboard's place in the bar: the first button of the rail on the PC (above Tasks) and the first of the tabs on the
// phone (left of Tasks). It is the dashboard's own icon, the plus that explains the idea once, or nothing. It is no
// destination of the bar's order (shell/nav-order.ts): it always stands first.
// Owns: these two buttons. Never: decides between dashboard, plus and nothing (plugins.ts) or draws the page (DashboardView.tsx).

import type { ComponentChildren } from 'preact';
import { firstRunActive } from '../onboarding/first-run.ts';
import { navigate } from '../lib/router.ts';
import { route } from '../lib/store.ts';
import { Icon } from '../lib/ui.tsx';
import { PluginIcon } from './PluginIcon.tsx';
import { barIcon, pluginsLoad, shown } from './plugins.ts';

const PLUS_LABEL = 'Your own dashboard';

/** While somebody sets Autark up, the plus waits: one new thing at a time. */
const shows = (): 'dashboard' | 'plus' | undefined => (barIcon.value === 'plus' && firstRunActive() ? undefined : barIcon.value);

/** How many tabs it adds to the phone's bar. */
export const barTabs = (): number => (shows() ? 1 : 0);

const open = (): void => navigate({ view: 'dashboard' });

function useBar(): { label: string; current: boolean; icon: (size: number) => ComponentChildren } | undefined {
  pluginsLoad.use();
  const what = shows();
  if (!what) return undefined;
  const plugin = shown.value;
  return {
    label: plugin?.title ?? PLUS_LABEL,
    current: route.value.view === 'dashboard',
    icon: (size) => (plugin ? <PluginIcon plugin={plugin} size={size} /> : <Icon name="plus" size={size} />),
  };
}

export function RailDashboard() {
  const bar = useBar();
  if (!bar) return null;
  return (
    <div class="rail-item">
      <button type="button" class={`icon-button${bar.current ? ' selected' : ''}`} aria-label={bar.label} title={bar.label} aria-pressed={bar.current}
        aria-current={bar.current ? 'page' : undefined} onClick={open}>{bar.icon(20)}</button>
    </div>
  );
}

export function TabDashboard() {
  const bar = useBar();
  if (!bar) return null;
  return (
    <button type="button" class={`tab tab-dashboard${bar.current ? ' active' : ''}`} aria-label={bar.label} aria-current={bar.current ? 'page' : undefined} onClick={open}>
      <span class="tab-icon">{bar.icon(22)}</span>
    </button>
  );
}
