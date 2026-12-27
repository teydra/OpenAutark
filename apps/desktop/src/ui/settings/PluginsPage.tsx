// Settings › Plugins, two pages. Installed: which dashboards stand in this device's bar (PluginBar.tsx), and every folder of
// <data>/plugins as a row – what it is, what is true of it now (of its own program: PluginCode.tsx), what it asks for
// (PluginSettings.tsx), and Pause, Open folder and Remove, with a filter once there are several. Discover (PluginDiscover.tsx):
// the ways to a new one. The list, the choice and the actions are the ones the bar uses (plugins/plugins.ts), so both always say
// the same. What a dashboard can read is said in plugins/words.ts.
// The device choice applies to both pages; another device has its own bar and list (PluginDevices.tsx).
// Owns: these rows and their words. Never: decides what stands in a bar (shared/model/plugins.ts) or reads a plugin's file.

import { useState } from 'preact/hooks';
import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import { NEARBY } from '../../shared/model/plugin-access.ts';
import { bridge } from '../lib/platform.ts';
import type { MenuItem } from '../lib/popover.tsx';
import { navigate } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { pushToast } from '../lib/toasts.ts';
import { down } from '../shell/connection-line.ts';
import { Spinner } from '../lib/ui.tsx';
import { devicesLoad, otherDevice } from '../plugins/devices.ts';
import { PluginIcon } from '../plugins/PluginIcon.tsx';
import { allFor, bar, listError, mayChange, pausePlugin, plugins, pluginsLoad, readPlugins } from '../plugins/plugins.ts';
import { DASHBOARD_READS, DASHBOARD_WEB, saysOfItself } from '../plugins/words.ts';
import { ActionButton, Group, Note, Row, Segmented, useInline } from './controls.tsx';
import { openPathHere } from './open-file.ts';
import { DISCOVER, isEntry, usePluginEntry, type PluginEntry } from './plugin-entry.ts';
import { PluginBar } from './PluginBar.tsx';
import { codeState, PluginCode } from './PluginCode.tsx';
import { againQuestion, ByLine, StoreLines, TakenOut } from './PluginFromStore.tsx';
import { PluginSettings, useSettingsOpen } from './PluginSettings.tsx';
import { stays } from './plugin-settings-draft.ts';
import { OtherDevice, WhichDevice } from './PluginDevices.tsx';
import { PluginAsks, PluginOrders } from './PluginOrders.tsx';
import { thePc } from './place.ts';
import { askToInstall } from './store-question.tsx';
import { BIN, FROM_STORE_HINT } from './store-words.ts';
import { PluginDiscover } from './PluginDiscover.tsx';

const WHAT = 'A plugin is a folder you add to Autark. It can bring a dashboard, which is a page of your own one click away next to Tasks, and new tools for your agents.';
/** A list this long gets a field to narrow it. */
const FILTER_FROM = 5;
const SIGHT_ONLY = 'This device can see the plugins but not change them.';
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
  if (keys.length) pushToast({ title: `${title} is removed`, body: stays(keys), route: '#/settings/secrets' }, KEYS_MS);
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

interface RowProps { plugin: PluginInfo; entry: PluginEntry; offline: boolean }

/** A plugin and, under it, the form for what it asks for. A question asked before the connection went is gone with it; what was typed into the form is not. */
function PluginRow(props: RowProps) {
  const { plugin, offline } = props;
  const asks = !plugin.store?.out && plugin.needs !== undefined;
  const [open, toggle] = useSettingsOpen(asks && plugin.needs!.length > 0);
  return (
    <>
      <PluginLine key={offline ? 'offline' : 'here'} {...props} settings={asks ? { open, toggle } : undefined} />
      {asks && open && <PluginSettings key={`settings of ${plugin.id}`} plugin={plugin} />}
    </>
  );
}

function PluginLine(props: RowProps & { settings?: { open: boolean; toggle: () => void } }) {
  const { plugin, entry, offline, settings } = props;
  const { store } = plugin;
  const out = store?.out; // taken out of the store: switched off until the person says otherwise, so nothing else is offered
  const inline = useInline();
  const missing = settings ? plugin.needs! : [];
  const canChange = mayChange() && !offline;
  const canPause = !out && canChange && (plugin.paused || plugin.dashboard !== undefined || plugin.code !== undefined); // without either there is nothing to pause
  const canOpen = can('files.listPath') && !offline;
  const canRemove = can('plugins.remove') && !offline;
  const canUpdate = store?.update !== undefined && !out && can('plugins.install') && !offline;
  const canAgain = out !== undefined && can('plugins.again') && !offline;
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
    if (settings) items.push({ label: 'Settings', onSelect: settings.toggle });
    if (canUpdate) items.push({ label: 'New version', onSelect: update });
    if (canAgain) items.push({ label: 'Switch on again', onSelect: again });
    if (canPause) items.push({ label: pauseLabel, onSelect: pause });
    if (canOpen) items.push({ label: 'Open folder', onSelect: open });
    return [...(items.length ? [{ items }] : []), ...(canRemove ? [{ items: [{ label: 'Remove', danger: true, onSelect: remove }] }] : [])];
  };
  const action = (label: string, onClick: () => void, danger = false, expanded?: boolean) => (
    <button type="button" class={`button ghost small${danger ? ' danger' : ''}`} aria-label={`${label} ${plugin.title}`} aria-expanded={expanded} disabled={inline.busy} onClick={onClick}>{label}</button>
  );
  return (
    <Row class={`${lands ? 'plugin-here' : ''}${store && (inline.asking || (plugin.code && !out)) ? ' plugin-wide' : ''}`} menu={menu} inline={inline}
      label={<><PluginIcon plugin={plugin} /><span ref={lands ? entry.land : undefined} tabIndex={lands ? -1 : undefined}>{plugin.title}</span></>}
      hint={<>
        {store && <ByLine title={plugin.title} owner={store.owner} url={store.url} />}
        {plugin.about && <div>{saysOfItself(plugin.about)}</div>}
        {out ? <TakenOut out={out} /> : <div>{stateLine(plugin)}</div>}
        {missing.length > 0 && <div><Note tone="error">Needs: {missing.join(', ')}</Note></div>}
        {!out && plugin.problem && <div><Note tone="error">{told ? '' : 'Ask an agent to fix this: '}{plugin.problem}</Note></div>}
        {!out && plugin.code && <PluginCode offline={offline} plugin={plugin} code={plugin.code} />}
        {store && <StoreLines offline={offline} plugin={plugin} store={store} inline={inline} />}
      </>}>
      {settings && action('Settings', settings.toggle, false, settings.open)}
      {canUpdate && <ActionButton label="New version" name={`New version of ${plugin.title}`} busy={inline.busy} onClick={update} />}
      {canAgain && action('Switch on again', again)}
      {canPause && action(pauseLabel, pause)}
      {canOpen && action('Open folder', open)}
      {canRemove && action('Remove', remove, true)}
    </Row>
  );
}

/** Whether a plugin's name, its own line about itself or its folder holds what was typed. */
const holds = (plugin: PluginInfo, wanted: string): boolean => [plugin.title, plugin.about ?? '', plugin.id].some((text) => text.toLowerCase().includes(wanted));

function Installed(props: { offline: boolean; entry: PluginEntry }) {
  const { offline, entry } = props;
  const [typed, setTyped] = useState('');
  const list = plugins.value;
  const filtering = (list?.length ?? 0) >= FILTER_FROM;
  const wanted = filtering ? typed.trim().toLowerCase() : '';
  const shown = wanted ? list?.filter((plugin) => holds(plugin, wanted)) : list;
  const fromStore = shown?.filter((plugin) => plugin.store) ?? [];
  return (
    <>
      {!!allFor().length && (
        <Group title="Dashboards in the bar" id="settings-dashboard" hint={mayChange() ? BAR : undefined}>
          <PluginBar offline={offline} />
        </Group>
      )}
      <Group title="Your plugins" id="settings-plugins" hint={list?.length ? `${DASHBOARD_READS} ${DASHBOARD_WEB} ${PROGRAM_MORE} ${mayChange() ? PAUSE : SIGHT_ONLY}` : WHAT}>
        {offline && !!list && <Row label={<Note>Not connected to {thePc}. This is the list as it was read last; changes need the connection.</Note>} />}
        {!list && offline && <Row label={`Not connected to ${thePc}`} hint="Your plugins show here once this device is connected again" />}
        {!list && !offline && !listError.value && <Row label={<Note><Spinner inline /></Note>} reserve />}
        {!list && !offline && listError.value && (
          <Row label="Your plugins could not be read" hint={<Note tone="error">{listError.value}</Note>}>
            <ActionButton label="Try again" onClick={() => void readPlugins()} />
          </Row>
        )}
        {list && !list.length && (
          <Row label="No plugins installed" hint="Discover shows the ways to a new one. A folder put into Autark's plugins folder shows here by itself.">
            <ActionButton label="Discover" onClick={() => navigate({ view: 'settings', section: 'plugins', entry: DISCOVER }, { replace: true })} />
          </Row>
        )}
        {filtering && (
          <Row label="Filter">
            <input class="set-input wide" type="search" aria-label="Filter installed plugins" placeholder="Name or description"
              value={typed} onInput={(event) => setTyped((event.currentTarget as HTMLInputElement).value)} />
          </Row>
        )}
        {shown?.filter((plugin) => !plugin.store).map((plugin) => <PluginRow key={plugin.id} plugin={plugin} entry={entry} offline={offline} />)}
        {!!wanted && !shown?.length && (
          <Row label={`No installed plugin matches “${typed.trim()}”`}>
            <ActionButton label="Show all" onClick={() => setTyped('')} />
          </Row>
        )}
      </Group>
      {fromStore.length > 0 && (
        <Group title="From the store" id="settings-plugins-store" hint={FROM_STORE_HINT}>
          {fromStore.map((plugin) => <PluginRow key={plugin.id} plugin={plugin} entry={entry} offline={offline} />)}
        </Group>
      )}
    </>
  );
}

export function PluginsPage() {
  pluginsLoad.use();
  devicesLoad.use();
  const entry = usePluginEntry(plugins.value, can('plugins.find'));
  const page = entry.discover ? DISCOVER : 'installed';
  const offline = down.value; // only after the app's grace: a short drop shows nothing
  const other = offline ? undefined : otherDevice.value;
  return (
    <>
      <div class="plugin-tabs">
        <Segmented label="Plugins" value={page} options={[{ value: 'installed', label: 'Installed' }, { value: DISCOVER, label: 'Discover' }]}
          onChange={(next) => navigate({ view: 'settings', section: 'plugins', ...(next === DISCOVER ? { entry: DISCOVER } : {}) }, { replace: true })} />
      </div>
      {!offline && !entry.discover && <PluginAsks />}
      {!offline && <WhichDevice />}
      {page === DISCOVER ? <PluginDiscover offline={offline} what={WHAT} entry={entry} />
        : other ? <OtherDevice device={other} /> : <Installed key={entry.id} entry={entry} offline={offline} />}
      {!offline && !entry.discover && <PluginOrders />}
    </>
  );
}
