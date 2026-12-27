// #/dashboard while no dashboard shows: what one is, for somebody who never heard of plugins, and the ways to one – pick one
// that is there, have the AI build it, add a folder. Behind the plus of the bar it also has OK, which ends the plus for good;
// later the same page stands here without it.
// Owns: these words and steps. Never: decides whether the plus shows (plugins.ts) or manages plugins (settings/PluginsPage.tsx).

import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import { bridge } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { navigate } from '../lib/router.ts';
import { can } from '../lib/session.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { Button, Icon } from '../lib/ui.tsx';
import { destinations } from '../shell/Rail.tsx';
import { navOrder } from '../shell/rail-order.ts';
import { PluginIcon } from './PluginIcon.tsx';
import { buildWithAi, introDone, mayChange, pausePlugin, plugins, plus, readPlugins, tickDashboard } from './plugins.ts';
import { DASHBOARD_READS, DASHBOARD_WEB, programQuestion, saysOfItself, secureMode } from './words.ts';

const IN_SETTINGS = 'You find plugins in Settings › Plugins';
const PROGRAM_MORE = 'A plugin with a program of its own can do far more, and Autark tells you before you add one.';

/** What picking a plugin that is there does: a paused one says so first, and that its program starts again. */
function wayText(plugin: PluginInfo): string {
  const program = !plugin.code ? '' : secureMode() ? ', and its program too once it has your yes' : ', and its program too';
  const paused = plugin.paused ? `It is paused. This starts it again${program}.` : '';
  return [paused, plugin.about ? saysOfItself(plugin.about) : ''].filter(Boolean).join(' ') || 'You already have it.';
}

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

/** Into this device's bar, beside those that stand there, and open. */
async function show(id: string): Promise<void> {
  await tickDashboard(id, true);
  navigate({ view: 'dashboard', id }, { replace: true });
}

async function pick(plugin: PluginInfo): Promise<void> {
  if (plugin.paused) await pausePlugin(plugin.id, false);
  await show(plugin.id);
}

/**
 * Adds the folder and shows its dashboard. One without a dashboard says so: here nothing would change otherwise.
 * False: it has a program and nothing was copied, because the person has not read what that can do (`read`).
 */
async function addFolder(path: string, read = false): Promise<boolean> {
  const { id } = await rpc.call('plugins.add', read ? { path, program: true } : { path });
  if (id === undefined) return false;
  await readPlugins();
  const added = plugins.value?.find((plugin) => plugin.id === id);
  if (added && added.dashboard === undefined) {
    pushToast({ title: `${added.title} was added, but has no dashboard yet`, body: added.problem, route: '#/settings/plugins' });
  } else if (mayChange()) await show(id);
  return true;
}

async function finishIntro(): Promise<void> {
  await introDone();
  destinations[navOrder.value[0]].open();
  pushToast({ title: IN_SETTINGS, route: '#/settings/plugins' });
}

/** Before a folder with a program is copied: what that program can do. */
function ProgramQuestion(props: { path: string; busy: boolean; onCancel: () => void; onYes: () => void }) {
  const { title, body, yes } = programQuestion(props.path);
  return (
    <div class="plugin-ways" role="alert">
      <h3>{title}</h3>
      <p>{body}</p>
      <div class="plugin-problem-actions">
        <Button variant="ghost" disabled={props.busy} onClick={props.onCancel}>Cancel</Button>
        <Button variant="primary" busy={props.busy} onClick={props.onYes}>{yes}</Button>
      </div>
    </div>
  );
}

export function Ways() {
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState<string>(); // a chosen folder that has a program
  const run = (work: () => Promise<unknown>, failed: string) => {
    setBusy(true);
    work().catch((error: unknown) => toastError(error, failed)).finally(() => setBusy(false));
  };
  const intro = plus.value;
  const there = mayChange() ? (plugins.value ?? []).filter((plugin) => plugin.dashboard !== undefined && !plugin.store?.out) : []; // the store switched it off: its way back is in Settings
  const canBuild = can('chats.direct');
  const canAdd = can('plugins.add');
  const pickFolder = canAdd ? bridge?.files.pickFolder : undefined; // the PC's own window: a folder dialog
  if (asked !== undefined) {
    return <ProgramQuestion path={asked} busy={busy} onCancel={() => setAsked(undefined)}
      onYes={() => run(async () => { await addFolder(asked, true); setAsked(undefined); }, 'Could not add the plugin')} />;
  }
  return (
    <div class="plugin-ways">
      <span class="plugin-ways-disc"><Icon name="squares-four" size={30} /></span>
      <h3>Make Autark your own</h3>
      <p>A dashboard is a page of your own: what you want to see first, the way you like it. It can also be a small tool that Autark doesn't have yet.</p>
      {(there.length > 0 || canBuild || pickFolder) ? (
        <ul>
          {there.map((plugin) => (
            <Way key={plugin.id} icon={<PluginIcon plugin={plugin} size={20} />} title={`Show ${plugin.title}`} busy={busy}
              text={wayText(plugin)}
              onClick={() => run(() => pick(plugin), 'Could not show the dashboard')} />
          ))}
          {canBuild && (
            <Way icon={<Icon name="sparkle" size={20} />} title="Build one with AI" text="Say what you want to see. The AI builds it for you." busy={busy}
              onClick={() => run(buildWithAi, 'Could not open the chat')} />
          )}
          {pickFolder && (
            <Way icon={<Icon name="folder" size={20} />} title="Add a folder" text="Someone gave you a plugin? Choose its folder. Autark first tells you if it has a program of its own." busy={busy}
              onClick={() => run(async () => { const path = await pickFolder('plugin'); if (path && !await addFolder(path)) setAsked(path); }, 'Could not add the plugin')} />
          )}
        </ul>
      ) : <p>There is none yet. Someone who can change this company's settings can add one.</p>}
      {canAdd && !pickFolder && <p class="plugin-ways-note">Do you have a plugin as a folder? Add it in Autark on the PC.</p>}
      <p class="plugin-ways-note">{DASHBOARD_READS} {DASHBOARD_WEB} {PROGRAM_MORE}</p>
      {intro && <Button variant="primary" disabled={busy} onClick={() => run(finishIntro, 'Could not save this')}>OK</Button>}
    </div>
  );
}
