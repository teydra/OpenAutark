// #/dashboard while no dashboard shows: what one is, for somebody who never heard of plugins, and the ways to one – pick one
// that is there, have the AI build it, add a folder. Behind the plus of the bar it also has OK, which ends the plus for good;
// later the same page stands here without it.
// Owns: these words and steps. Never: decides whether the plus shows (plugins.ts) or manages plugins (settings/PluginsPage.tsx).

import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import { bridge } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { Button, Icon } from '../lib/ui.tsx';
import { destinations } from '../shell/Rail.tsx';
import { navOrder } from '../shell/rail-order.ts';
import { PluginIcon } from './PluginIcon.tsx';
import { barIcon, buildWithAi, chooseDashboard, introDone, mayChange, pausePlugin, plugins, readPlugins } from './plugins.ts';
import { DASHBOARD_READS, DASHBOARD_WEB } from './words.ts';

const IN_SETTINGS = 'You find plugins in Settings › Plugins';

function Way(props: { icon: ComponentChildren; title: string; text: string; busy: boolean; onClick: () => void }) {
  return (
    <li>
      <button type="button" class="plugin-way" disabled={props.busy} onClick={props.onClick}>
        <span class="plugin-way-icon">{props.icon}</span>
        <span class="plugin-way-text"><b>{props.title}</b><span>{props.text}</span></span>
        <Icon name="caret-right" size={16} />
      </button>
    </li>
  );
}

async function pick(plugin: PluginInfo): Promise<void> {
  if (plugin.paused) await pausePlugin(plugin.id, false);
  await chooseDashboard(plugin.id);
}

/** Adds the folder and shows its dashboard. One without a dashboard says so: here nothing would change otherwise. */
async function addFolder(path: string): Promise<void> {
  const { id } = await rpc.call('plugins.add', { path });
  await readPlugins();
  const added = plugins.value?.find((plugin) => plugin.id === id);
  if (added && added.dashboard === undefined) {
    pushToast({ title: `${added.title} was added, but has no dashboard yet`, body: added.problem, route: '#/settings/plugins' });
  } else if (mayChange()) await chooseDashboard(id);
}

async function finishIntro(): Promise<void> {
  await introDone();
  destinations[navOrder.value[0]].open();
  pushToast({ title: IN_SETTINGS, route: '#/settings/plugins' });
}

export function Ways() {
  const [busy, setBusy] = useState(false);
  const run = (work: () => Promise<unknown>, failed: string) => {
    setBusy(true);
    work().catch((error: unknown) => toastError(error, failed)).finally(() => setBusy(false));
  };
  const intro = barIcon.value === 'plus';
  const there = mayChange() ? (plugins.value ?? []).filter((plugin) => plugin.dashboard !== undefined) : [];
  const canBuild = can('chats.direct');
  const canAdd = can('plugins.add');
  const pickFolder = canAdd ? bridge?.files.pickFolder : undefined; // the PC's own window: a folder dialog
  return (
    <div class="plugin-ways">
      <span class="plugin-ways-disc"><Icon name="squares-four" size={30} /></span>
      <h3>Make Autark your own</h3>
      <p>A dashboard is a page of your own: what you want to see first, the way you like it. It can also be a small tool that Autark doesn't have yet.</p>
      {(there.length > 0 || canBuild || pickFolder) ? (
        <ul>
          {there.map((plugin) => (
            <Way key={plugin.id} icon={<PluginIcon plugin={plugin} size={20} />} title={`Show ${plugin.title}`} busy={busy}
              text={plugin.about ?? (plugin.paused ? 'It is paused. This starts it again.' : 'You already have it.')}
              onClick={() => run(() => pick(plugin), 'Could not show the dashboard')} />
          ))}
          {canBuild && (
            <Way icon={<Icon name="sparkle" size={20} />} title="Build one with AI" text="Say what you want to see. The AI builds it for you." busy={busy}
              onClick={() => run(buildWithAi, 'Could not open the chat')} />
          )}
          {pickFolder && (
            <Way icon={<Icon name="folder" size={20} />} title="Add a folder" text="Someone gave you a plugin? Choose its folder." busy={busy}
              onClick={() => run(async () => { const path = await pickFolder('plugin'); if (path) await addFolder(path); }, 'Could not add the plugin')} />
          )}
        </ul>
      ) : <p>There is none yet. Someone who can change this company's settings can add one.</p>}
      {canAdd && !pickFolder && <p class="plugin-ways-note">Do you have a plugin as a folder? Add it in Autark on the PC.</p>}
      <p class="plugin-ways-note">{DASHBOARD_READS} {DASHBOARD_WEB}</p>
      {intro && <Button variant="primary" disabled={busy} onClick={() => run(finishIntro, 'Could not save this')}>OK</Button>}
    </div>
  );
}
