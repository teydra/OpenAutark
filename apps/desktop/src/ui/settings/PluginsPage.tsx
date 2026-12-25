// Settings › Plugins: whether a dashboard shows, and every folder of <data>/plugins as a row – what it is, what is true of it
// now (of its own program: PluginCode.tsx), and Show, Pause, Open folder and Remove. The list, the choice and the actions are the ones the bar uses
// (plugins/plugins.ts), so both always say the same. With the switch on and nothing to show, the ways to get a dashboard
// stand right under it; otherwise they are the list's own actions. What a dashboard can read is said in plugins/words.ts.
// Those from the store have a list of their own, with what only they have (PluginFromStore.tsx), and the search in the store ends
// the page (PluginStore.tsx). The address can name one plugin (plugin-entry.ts).
// Owns: these rows and their words. Never: decides which dashboard shows (shared/model/plugins.ts) or reads a plugin's file.

import type { ComponentChildren } from 'preact';
import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import { bridge } from '../lib/platform.ts';
import type { MenuItem } from '../lib/popover.tsx';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { Spinner } from '../lib/ui.tsx';
import { PluginIcon } from '../plugins/PluginIcon.tsx';
import { buildWithAi, chooseDashboard, listError, mayChange, pausePlugin, plugins, pluginsLoad, readPlugins, ready, showDashboard, shown } from '../plugins/plugins.ts';
import { DASHBOARD_READS, DASHBOARD_WEB, programQuestion, saysOfItself } from '../plugins/words.ts';
import { act, ActionButton, Group, Note, Row, Toggle, useBusy, useInline } from './controls.tsx';
import { openPathHere } from './open-file.ts';
import { isEntry, usePluginEntry, type PluginEntry } from './plugin-entry.ts';
import { codeState, PluginCode } from './PluginCode.tsx';
import { againQuestion, ByLine, StoreLines, TakenOut } from './PluginFromStore.tsx';
import { PluginStore } from './PluginStore.tsx';
import { thePc } from './place.ts';
import { askToInstall } from './store-question.tsx';
import { BIN, FROM_STORE_HINT } from './store-words.ts';

const WHAT = 'A plugin is a folder you add to Autark. It can bring a dashboard, which is a page of your own one click away next to Tasks, and new tools for your agents.';
/** settings.plugins counts for one PC and one company (shared/model/settings-scope.ts). */
const WHERE = `What you show or pause here counts for this company on ${thePc}, not on other PCs.`;

/** What the sentences on dashboards do not cover. */
const PROGRAM_MORE = 'A plugin with a program of its own can do far more, and its row says so.';

const GOES = `Its folder goes to ${BIN}, and what it saved is deleted. What it wrote in chats and tasks stays, and so does everything it put or started elsewhere on ${thePc}.`;

const showsLine = (plugin: PluginInfo): string => plugin.id === shown.value?.id ? 'Its dashboard shows now' : 'Its dashboard is not shown';

/**
 * What a dashboard may load. "Perhaps": Autark does not keep it out of the home network, but a browser may. Secure mode holds
 * whole in the PC's own window; elsewhere it is up to the browser how much of it counts (shared/files/frame-headers.ts).
 */
function webLine(plugin: PluginInfo): string {
  const program = plugin.code !== undefined;
  if (plugin.internetHeld && !bridge) return `In Secure mode Autark blocks the internet for ${program ? 'its dashboard' : 'it'}, but a phone or browser may let some through${program ? ', and its program can use the internet' : ''}`;
  if (plugin.internetHeld) return program ? 'In Secure mode its dashboard loads nothing from the internet, but its program can use it' : 'In Secure mode it loads nothing from the internet';
  return plugin.internet ? `${program ? 'Its dashboard can' : 'Can'} use the internet, perhaps also devices in your home network` : '';
}

/** What is true of a plugin now, in one quiet line. With a program of its own, what is said of the web is said of its dashboard alone. */
function stateLine(plugin: PluginInfo): string {
  if (plugin.code) {
    const state = plugin.paused ? `Paused on ${thePc}` : codeState(plugin.code);
    if (plugin.dashboard === undefined) return state;
    return [state, plugin.paused ? '' : showsLine(plugin), webLine(plugin)].filter(Boolean).join(' · ');
  }
  const fine = !plugin.problem && plugin.id !== shown.value?.id; // it lacks nothing: only another dashboard, or none, is the one that shows
  const state = plugin.paused ? `Paused on ${thePc}` : plugin.dashboard === undefined ? 'No dashboard' : `${fine ? 'Ready · ' : ''}${showsLine(plugin)}`;
  return [state, webLine(plugin)].filter(Boolean).join(' · ');
}

function PluginRow(props: { plugin: PluginInfo; entry: PluginEntry }) {
  const { plugin, entry } = props;
  const { store } = plugin;
  const out = store?.out; // taken out of the store: switched off until the person says otherwise, so nothing else is offered
  const inline = useInline();
  const canChange = mayChange();
  const canShow = !out && canChange && ready.value.some((one) => one.id === plugin.id) && plugin.id !== shown.value?.id;
  const canPause = !out && canChange && (plugin.paused || plugin.dashboard !== undefined || plugin.code !== undefined); // without either there is nothing to pause
  const canOpen = can('files.listPath');
  const canRemove = can('plugins.remove');
  const canUpdate = store?.update !== undefined && !out && can('plugins.install');
  const canAgain = out !== undefined && can('plugins.again');
  /** No fault in a file that an agent could mend: what this PC does not run, or what waits for the person's click. */
  const told = !plugin.paused && (plugin.code?.status === 'off' || plugin.code?.status === 'waiting');
  const pauseLabel = plugin.paused ? 'Resume' : 'Pause';
  const show = () => void inline.run(() => chooseDashboard(plugin.id));
  const pause = () => void inline.run(() => pausePlugin(plugin.id, !plugin.paused));
  const open = () => void openPathHere(plugin.path);
  const remove = () => inline.ask({
    title: `Remove ${plugin.title}?`, body: GOES, yes: 'Remove',
    run: () => rpc.call('plugins.remove', { id: plugin.id }),
  });
  const update = () => void askToInstall(inline, store!.id);
  const again = () => inline.ask(againQuestion(plugin, store!, out!));
  const lands = isEntry(plugin, entry.id);
  const menu = () => {
    const items: MenuItem[] = [];
    if (canUpdate) items.push({ label: 'New version', onSelect: update });
    if (canAgain) items.push({ label: 'Switch on again', onSelect: again });
    if (canShow) items.push({ label: 'Show', onSelect: show });
    if (canPause) items.push({ label: pauseLabel, onSelect: pause });
    if (canOpen) items.push({ label: 'Open folder', onSelect: open });
    return [...(items.length ? [{ items }] : []), ...(canRemove ? [{ items: [{ label: 'Remove', danger: true, onSelect: remove }] }] : [])];
  };
  const action = (label: string, onClick: () => void, danger = false) => (
    <button type="button" class={`button ghost small${danger ? ' danger' : ''}`} aria-label={`${label} ${plugin.title}`} disabled={inline.busy} onClick={onClick}>{label}</button>
  );
  return (
    <Row class={`${lands ? 'plugin-here' : ''}${store && (inline.asking || (plugin.code && !out)) ? ' plugin-wide' : ''}`} menu={menu} inline={inline}
      label={<><PluginIcon plugin={plugin} /><span ref={lands ? entry.land : undefined} tabIndex={lands ? -1 : undefined}>{plugin.title}</span></>}
      hint={<>
        {store && <ByLine title={plugin.title} owner={store.owner} url={store.url} />}
        {plugin.about && <div>{saysOfItself(plugin.about)}</div>}
        {out ? <TakenOut out={out} /> : <div>{stateLine(plugin)}</div>}
        {!out && plugin.problem && <div><Note tone="error">{told ? '' : 'Ask an agent to fix this: '}{plugin.problem}</Note></div>}
        {!out && plugin.code && <PluginCode plugin={plugin} code={plugin.code} />}
        {store && <StoreLines plugin={plugin} store={store} inline={inline} />}
      </>}>
      {canUpdate && <ActionButton label="New version" name={`New version of ${plugin.title}`} busy={inline.busy} onClick={update} />}
      {canAgain && action('Switch on again', again)}
      {canShow && action('Show', show)}
      {canPause && action(pauseLabel, pause)}
      {canOpen && action('Open folder', open)}
      {canRemove && action('Remove', remove, true)}
    </Row>
  );
}

/** The line under the switch: what shows, or why nothing does. */
function dashboardLine(on: boolean, list: readonly PluginInfo[] | undefined): ComponentChildren {
  if (!on) return 'No dashboard shows';
  if (!list) return listError.value ? 'Your plugins could not be read' : <Spinner inline />;
  if (shown.value) return `${shown.value.title} shows now`;
  if (list.some((plugin) => plugin.paused && plugin.dashboard !== undefined)) return mayChange() ? 'Paused. Resume one in the list below, or get a new one.' : 'Paused';
  if (list.some((plugin) => plugin.store?.out && plugin.dashboard !== undefined)) return 'Switched off, because the store took it out. Its row below says more.';
  return mayChange() ? 'You have none yet. The first one you add shows by itself.' : 'There is none yet';
}

export function PluginsPage() {
  pluginsLoad.use();
  const switching = useInline();
  const [adding, runAdd] = useBusy();
  const program = useInline(); // a chosen folder that has a program: the question before it is copied
  const entry = usePluginEntry();
  const list = plugins.value;
  const own = list?.filter((plugin) => !plugin.store);
  const fromStore = list?.filter((plugin) => plugin.store) ?? [];
  const on = shown.value !== undefined || !ready.value.length; // off: every dashboard there is was unticked
  const missing = on && list !== undefined && !shown.value; // the switch is on and there is nothing to show
  const canBuild = can('chats.direct');
  const pickFolder = can('plugins.add') ? bridge?.files.pickFolder : undefined; // the PC's own window: a folder dialog
  const add = async () => {
    const path = pickFolder && await act(() => pickFolder('plugin'), 'Could not choose a folder');
    if (!path) return;
    program.cancel();
    const answer = await runAdd(() => rpc.call('plugins.add', { path }), 'Could not add the plugin');
    if (answer?.program === undefined) return;
    program.ask({ ...programQuestion(path), calm: true, run: () => runAdd(() => rpc.call('plugins.add', { path, program: true }), 'Could not add the plugin') });
  };
  return (
    <>
      <Group title="Dashboard" id="settings-dashboard" hint={mayChange() ? `${WHAT} ${WHERE}` : WHAT}>
        <Row label="Show a dashboard" hint={dashboardLine(on, list)} inline={switching}>
          {mayChange() && <Toggle label="Show a dashboard" checked={on} onChange={(next) => void switching.run(() => showDashboard(next))} />}
        </Row>
        {missing && canBuild && (
          <Row label="Build one with AI" hint="Opens a chat with your request begun: say what you want to see and send it">
            <ActionButton label="Build" onClick={() => void buildWithAi()} />
          </Row>
        )}
        {missing && pickFolder && (
          <Row label="Add a folder" inline={program} hint="A plugin you already have on this PC. Autark copies it, without node_modules, .git and links, and first tells you if it has a program of its own.">
            <ActionButton label="Choose…" busy={adding} onClick={() => void add()} />
          </Row>
        )}
      </Group>
      <Group title="Your plugins" id="settings-plugins" hint={`${DASHBOARD_READS} ${DASHBOARD_WEB} ${PROGRAM_MORE}`}
        actions={!missing && (canBuild || pickFolder) ? (
          <>
            {canBuild && <button type="button" class="button ghost small" onClick={() => void buildWithAi()}>Build one with AI</button>}
            {pickFolder && <button type="button" class="button ghost small" disabled={adding} onClick={() => void add()}>Add a folder…</button>}
          </>
        ) : undefined}>
        {!missing && program.asking && <Row label="Add a folder" inline={program} />}
        {!list && !listError.value && <Row label={<Note><Spinner inline /></Note>} reserve />}
        {!list && listError.value && (
          <Row label="Your plugins could not be read" hint={<Note tone="error">{listError.value}</Note>}>
            <ActionButton label="Try again" onClick={() => void readPlugins()} />
          </Row>
        )}
        {own && !own.length && <Row label={fromStore.length ? 'None of your own yet' : 'No plugins yet'} hint="Every folder in Autark's plugins folder shows here by itself" />}
        {own?.map((plugin) => <PluginRow key={plugin.id} plugin={plugin} entry={entry} />)}
      </Group>
      {fromStore.length > 0 && (
        <Group title="From the store" id="settings-plugins-store" hint={FROM_STORE_HINT}>
          {fromStore.map((plugin) => <PluginRow key={plugin.id} plugin={plugin} entry={entry} />)}
        </Group>
      )}
      {can('plugins.find') && <PluginStore entry={entry} installed={list} />}
    </>
  );
}
