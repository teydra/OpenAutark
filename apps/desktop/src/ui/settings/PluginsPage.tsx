// Settings › Plugins: which dashboards stand in this device's bar (PluginBar.tsx), and every folder of <data>/plugins as a row –
// what it is, what is true of it now (of its own program: PluginCode.tsx), what it asks for (PluginSettings.tsx), and Pause, Open folder and Remove. The list, the
// choice and the actions are the ones the bar uses (plugins/plugins.ts), so both always say the same. Without a dashboard the
// ways to get one stand right under that; otherwise they are the list's own actions. What a dashboard can read is said in plugins/words.ts.
// Those from the store have a list of their own, with what only they have (PluginFromStore.tsx), and the search in the store ends
// the page (PluginStore.tsx). The address can name one plugin (plugin-entry.ts).
// Owns: these rows and their words. Never: decides what stands in a bar (shared/model/plugins.ts) or reads a plugin's file.

import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import { NEARBY } from '../../shared/model/plugin-access.ts';
import { bridge } from '../lib/platform.ts';
import type { MenuItem } from '../lib/popover.tsx';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { pushToast } from '../lib/toasts.ts';
import { Spinner } from '../lib/ui.tsx';
import { PluginIcon } from '../plugins/PluginIcon.tsx';
import { bar, buildWithAi, choicesOf, listError, mayChange, pausePlugin, plugins, pluginsLoad, readPlugins } from '../plugins/plugins.ts';
import { DASHBOARD_READS, DASHBOARD_WEB, programQuestion, saysOfItself } from '../plugins/words.ts';
import { act, ActionButton, Group, Note, Row, useBusy, useInline } from './controls.tsx';
import { openPathHere } from './open-file.ts';
import { isEntry, usePluginEntry, type PluginEntry } from './plugin-entry.ts';
import { PluginBar } from './PluginBar.tsx';
import { codeState, PluginCode } from './PluginCode.tsx';
import { againQuestion, ByLine, StoreLines, TakenOut } from './PluginFromStore.tsx';
import { PluginSettings, useSettingsOpen } from './PluginSettings.tsx';
import { PluginStore } from './PluginStore.tsx';
import { thePc } from './place.ts';
import { askToInstall } from './store-question.tsx';
import { BIN, FROM_STORE_HINT } from './store-words.ts';

const WHAT = 'A plugin is a folder you add to Autark. It can bring a dashboard, which is a page of your own one click away next to Tasks, and new tools for your agents.';
/** Every device has its own bar; a pause counts for one PC and one company (shared/model/settings-scope.ts). */
const BAR = 'Every dashboard stands in the bar with its own icon. Switch off what you do not want to see there; its plugin goes on working. Each device has its own bar, so this counts for this device alone.';
const PAUSE = `What you pause here counts for this company on ${thePc}, not on other PCs.`;

/** What the sentences on dashboards do not cover. */
const PROGRAM_MORE = 'A plugin with a program of its own can do far more, and its row says so.';

/** What Remove takes along. Only a plugin that asks for something, or whose code can save a key, may leave one behind. */
function goes(plugin: PluginInfo): string {
  return [
    `Its folder goes to ${BIN}, and what it saved is deleted${plugin.needs ? ', with what you filled in for it' : ''}.`,
    ...(plugin.needs || plugin.code ? ['A key stays in Settings › Secrets when you chose it there or something else may still use it.'] : []),
    `What it wrote in chats and tasks stays, and so does everything it put or started elsewhere on ${thePc}.`,
  ].join(' ');
}

const KEYS_MS = 15_000; // names to read

/** The keys that stayed, by name, once it is gone: nobody would look for them otherwise. */
function tellKeys(title: string, keys: readonly string[] = []): void {
  if (!keys.length) return;
  const [stay, them] = keys.length === 1 ? ['stays', 'it'] : ['stay', 'them'];
  pushToast({ title: `${title} is removed`, body: `${keys.join(', ')} ${stay} in Settings › Secrets: something else may still use ${them}.`, route: '#/settings/secrets' }, KEYS_MS);
}

const showsLine = (plugin: PluginInfo): string => `Its dashboard is ${bar.value.some(({ id }) => id === plugin.id) ? '' : 'not '}in the bar`;

/**
 * What a dashboard may load. "Perhaps": Autark does not keep it out of what is nearby, but a browser may. Secure mode holds
 * whole in the PC's own window; elsewhere it is up to the browser how much of it counts (shared/files/frame-headers.ts).
 */
function webLine(plugin: PluginInfo): string {
  const program = plugin.code !== undefined;
  if (plugin.internetHeld && !bridge) return `In Secure mode Autark blocks the internet for ${program ? 'its dashboard' : 'it'}, but a phone or browser may let some through${program ? ', and its program can use the internet' : ''}`;
  if (plugin.internetHeld) return program ? 'In Secure mode its dashboard loads nothing from the internet, but its program can use it' : 'In Secure mode it loads nothing from the internet';
  return plugin.internet ? `${program ? 'Its dashboard can' : 'Can'} use the internet, perhaps also ${NEARBY}` : '';
}

/** What is true of a plugin now, in one quiet line. With a program of its own, what is said of the web is said of its dashboard alone. */
function stateLine(plugin: PluginInfo): string {
  if (plugin.code) {
    const state = plugin.paused ? `Paused on ${thePc}` : codeState(plugin.code, Boolean(plugin.needs?.length));
    if (plugin.dashboard === undefined) return state;
    return [state, plugin.paused ? '' : showsLine(plugin), webLine(plugin)].filter(Boolean).join(' · ');
  }
  const state = plugin.paused ? `Paused on ${thePc}` : plugin.dashboard === undefined ? 'No dashboard' : showsLine(plugin);
  return [state, webLine(plugin)].filter(Boolean).join(' · ');
}

function PluginRow(props: { plugin: PluginInfo; entry: PluginEntry }) {
  const { plugin, entry } = props;
  const { store } = plugin;
  const out = store?.out; // taken out of the store: switched off until the person says otherwise, so nothing else is offered
  const inline = useInline();
  const asks = !out && plugin.needs !== undefined;
  const missing = asks ? plugin.needs! : [];
  const [settingsOpen, toggleSettings] = useSettingsOpen(missing.length > 0);
  const canChange = mayChange();
  const canPause = !out && canChange && (plugin.paused || plugin.dashboard !== undefined || plugin.code !== undefined); // without either there is nothing to pause
  const canOpen = can('files.listPath');
  const canRemove = can('plugins.remove');
  const canUpdate = store?.update !== undefined && !out && can('plugins.install');
  const canAgain = out !== undefined && can('plugins.again');
  /** No fault in a file that an agent could mend: what this PC does not run, or what waits for the person's click. */
  const told = !plugin.paused && (plugin.code?.status === 'off' || plugin.code?.status === 'waiting');
  const pauseLabel = plugin.paused ? 'Resume' : 'Pause';
  const pause = () => void inline.run(() => pausePlugin(plugin.id, !plugin.paused));
  const open = () => void openPathHere(plugin.path);
  const remove = () => inline.ask({
    title: `Remove ${plugin.title}?`, body: goes(plugin), yes: 'Remove',
    run: async () => tellKeys(plugin.title, (await rpc.call('plugins.remove', { id: plugin.id })).kept),
  });
  const update = () => void askToInstall(inline, store!.id);
  const again = () => inline.ask(againQuestion(plugin, store!, out!));
  const lands = isEntry(plugin, entry.id);
  const menu = () => {
    const items: MenuItem[] = [];
    if (asks) items.push({ label: 'Settings', onSelect: toggleSettings });
    if (canUpdate) items.push({ label: 'New version', onSelect: update });
    if (canAgain) items.push({ label: 'Switch on again', onSelect: again });
    if (canPause) items.push({ label: pauseLabel, onSelect: pause });
    if (canOpen) items.push({ label: 'Open folder', onSelect: open });
    return [...(items.length ? [{ items }] : []), ...(canRemove ? [{ items: [{ label: 'Remove', danger: true, onSelect: remove }] }] : [])];
  };
  const action = (label: string, onClick: () => void, danger = false) => (
    <button type="button" class={`button ghost small${danger ? ' danger' : ''}`} aria-label={`${label} ${plugin.title}`} disabled={inline.busy} onClick={onClick}>{label}</button>
  );
  return (
    <>
      <Row class={`${lands ? 'plugin-here' : ''}${store && (inline.asking || (plugin.code && !out)) ? ' plugin-wide' : ''}`} menu={menu} inline={inline}
        label={<><PluginIcon plugin={plugin} /><span ref={lands ? entry.land : undefined} tabIndex={lands ? -1 : undefined}>{plugin.title}</span></>}
        hint={<>
          {store && <ByLine title={plugin.title} owner={store.owner} url={store.url} />}
          {plugin.about && <div>{saysOfItself(plugin.about)}</div>}
          {out ? <TakenOut out={out} /> : <div>{stateLine(plugin)}</div>}
          {missing.length > 0 && <div><Note tone="error">Needs: {missing.join(', ')}</Note></div>}
          {!out && plugin.problem && <div><Note tone="error">{told ? '' : 'Ask an agent to fix this: '}{plugin.problem}</Note></div>}
          {!out && plugin.code && <PluginCode plugin={plugin} code={plugin.code} />}
          {store && <StoreLines plugin={plugin} store={store} inline={inline} />}
        </>}>
        {asks && action('Settings', toggleSettings)}
        {canUpdate && <ActionButton label="New version" name={`New version of ${plugin.title}`} busy={inline.busy} onClick={update} />}
        {canAgain && action('Switch on again', again)}
        {canPause && action(pauseLabel, pause)}
        {canOpen && action('Open folder', open)}
        {canRemove && action('Remove', remove, true)}
      </Row>
      {asks && settingsOpen && <PluginSettings key={plugin.id} plugin={plugin} />}
    </>
  );
}

export function PluginsPage() {
  pluginsLoad.use();
  const [adding, runAdd] = useBusy();
  const program = useInline(); // a chosen folder that has a program: the question before it is copied
  const entry = usePluginEntry();
  const list = plugins.value;
  const own = list?.filter((plugin) => !plugin.store);
  const fromStore = list?.filter((plugin) => plugin.store) ?? [];
  const missing = list !== undefined && !choicesOf().length; // nothing that could stand in the bar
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
      <Group title="Dashboards in the bar" id="settings-dashboard" hint={mayChange() ? `${WHAT} ${BAR}` : WHAT}>
        <PluginBar />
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
      <Group title="Your plugins" id="settings-plugins" hint={`${DASHBOARD_READS} ${DASHBOARD_WEB} ${PROGRAM_MORE}${mayChange() ? ` ${PAUSE}` : ''}`}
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
