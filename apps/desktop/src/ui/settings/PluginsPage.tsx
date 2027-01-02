// Settings › Plugins, one page: a search, under it what is installed, and one row to build a plugin with AI. The search looks
// through what is installed and, once the public store is open, through the store (PluginStore.tsx), whose newest plugins then
// stand last on the page. Everything few people need is one click away and not on the page: in the ⋯ beside the search the other
// devices, each with its own bar and list (PluginDevices.tsx), and the copy of a folder (PluginAdd.tsx); in the ⋯ of a plugin's
// row whether it stands in the bar, Pause, Open folder and Remove. What a plugin can read or do is said where one decides on it:
// in the store's question (store-question.tsx), before a folder is chosen, and in the row of one that has a program.
// A row says what is true of its plugin now (of its own program: PluginCode.tsx) and what it asks for (PluginSettings.tsx).
// The list, the choice and the actions are the ones the bar uses (plugins/plugins.ts), so both always say the same.
// While words stand in the field, what they find comes directly under it and all else after that: a phone's keyboard leaves room
// for little more than the first match.
// Owns: these rows and their words. Never: decides what stands in a bar (shared/model/plugins.ts) or reads a plugin's file.

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import { NEARBY } from '../../shared/model/plugin-access.ts';
import { pluginEntryName } from '../../shared/model/plugins.ts';
import { bridge } from '../lib/platform.ts';
import type { MenuItem, MenuSection } from '../lib/popover.tsx';
import { navigate } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { pushToast } from '../lib/toasts.ts';
import { down } from '../shell/connection-line.ts';
import { Spinner } from '../lib/ui.tsx';
import { devicesLoad, otherDevice } from '../plugins/devices.ts';
import { PluginIcon } from '../plugins/PluginIcon.tsx';
import { allFor, bar, holds, listError, mayChange, pausePlugin, plugins, pluginsLoad, readPlugins, tickDashboard } from '../plugins/plugins.ts';
import { saysOfItself } from '../plugins/words.ts';
import { ActionButton, Group, Note, Row, useInline } from './controls.tsx';
import { openPathHere } from './open-file.ts';
import { isEntry, usePluginEntry, type PluginEntry } from './plugin-entry.ts';
import { AddFolder, BuildWithAi, canAddFolder } from './PluginAdd.tsx';
import { codeState, PluginCode } from './PluginCode.tsx';
import { againQuestion, ByLine, StoreLines, TakenOut } from './PluginFromStore.tsx';
import { PluginMore } from './PluginMore.tsx';
import { PluginSettings, useSettingsOpen } from './PluginSettings.tsx';
import { stays } from './plugin-settings-draft.ts';
import { deviceChoices, OtherDevice, OtherDeviceLine } from './PluginDevices.tsx';
import { PluginAsks, PluginOrders } from './PluginOrders.tsx';
import { thePc } from './place.ts';
import { askToInstall } from './store-question.tsx';
import { NotFound, PluginStore } from './PluginStore.tsx';
import { BIN } from './store-words.ts';

/** For somebody who never heard the word. */
const WHAT = 'A plugin adds a page of your own to Autark, or new tools for your AI';
const SIGHT_ONLY = 'This device can see the plugins but not change them.';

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

/** Said only of one that is not where its like are: that a plugin stands in the bar, the bar shows. */
const showsLine = (plugin: PluginInfo): string => bar.value.some(({ id }) => id === plugin.id) ? '' : 'Not in the bar';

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
  const canShow = !out && !offline && !plugin.paused && allFor().some(({ id }) => id === plugin.id); // also one that is not in the bar
  const canBar = canShow && canChange;
  const inBar = bar.value.some(({ id }) => id === plugin.id);
  const canPause = !out && canChange && (plugin.paused || plugin.dashboard !== undefined || plugin.code !== undefined); // without either there is nothing to pause
  const canOpen = can('files.listPath') && !offline;
  const canRemove = can('plugins.remove') && !offline;
  const canUpdate = store?.update !== undefined && !out && can('plugins.install') && !offline;
  const canAgain = out !== undefined && can('plugins.again') && !offline;
  /** No fault in a file that an agent could mend: what this PC does not run, or what waits for the person's click. */
  const told = !plugin.paused && (plugin.code?.status === 'off' || plugin.code?.status === 'waiting');
  const pauseLabel = plugin.paused ? 'Resume' : 'Pause';
  const pause = () => void inline.run(() => pausePlugin(plugin.id, !plugin.paused));
  const tick = () => void inline.run(() => tickDashboard(plugin.id, !inBar));
  const open = () => void openPathHere(plugin.path);
  const remove = () => inline.ask({
    title: `Remove ${plugin.title}?`, body: goes(plugin), yes: 'Remove',
    run: async () => tellKeys(plugin.title, (await rpc.call('plugins.remove', { id: plugin.id })).kept),
  });
  const update = () => void askToInstall(inline, store!.id);
  const again = () => inline.ask(againQuestion(plugin, store!, out!));
  const lands = isEntry(plugin, entry.id);
  const state = stateLine(plugin);
  const menu = (): MenuSection[] => {
    const items: MenuItem[] = [];
    if (settings) items.push({ label: 'Settings', onSelect: settings.toggle });
    if (canUpdate) items.push({ label: 'New version', onSelect: update });
    if (canAgain) items.push({ label: 'Switch on again', onSelect: again });
    if (canBar) items.push({ label: inBar ? 'Take out of the bar' : 'Show in the bar', onSelect: tick });
    if (canPause) items.push({ label: pauseLabel, onSelect: pause });
    if (canOpen) items.push({ label: 'Open folder', onSelect: open });
    return [...(items.length ? [{ items }] : []), ...(canRemove ? [{ items: [{ label: 'Remove', danger: true, onSelect: remove }] }] : [])];
  };
  const action = (label: string, onClick: () => void, expanded?: boolean) => (
    <button type="button" class="button ghost small" aria-label={`${label} ${plugin.title}`} aria-expanded={expanded} disabled={inline.busy} onClick={onClick}>{label}</button>
  );
  return (
    <Row class={`plugin-row${lands ? ' plugin-here' : ''}${store && inline.asking ? ' plugin-wide' : ''}`} menu={menu} inline={inline}
      label={<><PluginIcon plugin={plugin} /><span ref={lands ? entry.land : undefined} tabIndex={lands ? -1 : undefined}>{plugin.title}</span></>}
      hint={<>
        {store && <ByLine title={plugin.title} owner={store.owner} url={store.url} />}
        {plugin.about && <div>{store ? saysOfItself(plugin.about) : plugin.about}</div>}
        {out ? <TakenOut out={out} /> : state && <div>{state}</div>}
        {missing.length > 0 && <div><Note tone="error">Needs: {missing.join(', ')}</Note></div>}
        {!out && plugin.problem && <div><Note tone="error">{told ? '' : 'Ask an agent to fix this: '}{plugin.problem}</Note></div>}
        {!out && plugin.code && <PluginCode offline={offline} plugin={plugin} code={plugin.code} />}
        {store && <StoreLines offline={offline} plugin={plugin} store={store} inline={inline} />}
      </>}>
      {/* In sight only what this plugin waits for, and its page; all else is in the menu. */}
      {settings && (missing.length > 0 || settings.open) && action('Settings', settings.toggle, settings.open)}
      {canUpdate && <ActionButton label="New version" name={`New version of ${plugin.title}`} busy={inline.busy} onClick={update} />}
      {canAgain && action('Switch on again', again)}
      {canPause && plugin.paused && action(pauseLabel, pause)}
      {canShow && <button type="button" class="button ghost small plugin-open" aria-label={`Open ${plugin.title}`} onClick={() => navigate({ view: 'dashboard', id: plugin.id })}>Open</button>}
      {menu().length > 0 && <PluginMore label={`More for ${plugin.title}`} sections={menu} disabled={inline.busy} />}
    </Row>
  );
}

/**
 * The field at the top of the page, with the ⋯ for what few people need; it stays in view while the plugins scroll under it. A
 * search begun far down starts at the first match. The list follows each letter, so Enter only puts the phone's keyboard away.
 */
function Search(props: { value: string; onInput: (text: string) => void; more: () => MenuSection[] }) {
  const box = useRef<HTMLDivElement>(null);
  const input = (text: string) => { box.current?.closest('.settings-body')?.scrollTo({ top: 0 }); props.onInput(text); };
  return (
    <div class="plugin-find" ref={box}>
      <input class="set-input wide" type="search" enterKeyHint="search" aria-label="Search plugins" placeholder="Search plugins" maxLength={200} autocomplete="off" spellcheck={false}
        value={props.value} onInput={(event) => input(event.currentTarget.value)}
        onKeyDown={(event) => { if (event.key === 'Enter' && !event.isComposing) event.currentTarget.blur(); }} />
      {props.more().length > 0 && <PluginMore label="More ways and devices" sections={props.more} />}
    </div>
  );
}

function Installed(props: { offline: boolean; entry: PluginEntry; words: string }) {
  const { offline, entry, words } = props;
  const list = plugins.value;
  const shown = words ? list?.filter((plugin) => holds(plugin, words)) : list;
  const counted = !words || !shown ? '' : shown.length === 1 ? '1 installed plugin matches' : `${shown.length || 'No'} installed plugins match`;
  return (
    <>
      <p class="sr-only" role="status">{counted}</p>
      {!(words && shown && !shown.length) && <Group title="Installed" id="settings-plugins" hint={list?.length && !mayChange() ? SIGHT_ONLY : undefined} hintLast={!!words}>
        {offline && !!list && <Row label={<Note>Not connected to {thePc}. This is the list as it was read last; changes need the connection.</Note>} />}
        {!list && offline && <Row label={`Not connected to ${thePc}`} hint="Your plugins show here once this device is connected again" />}
        {!list && !offline && !listError.value && <Row label={<Note><Spinner inline /></Note>} reserve />}
        {!list && !offline && listError.value && (
          <Row label="Your plugins could not be read" hint={<Note tone="error">{listError.value}</Note>}>
            <ActionButton label="Try again" onClick={() => void readPlugins()} />
          </Row>
        )}
        {list && !list.length && <Row label="Nothing installed yet" hint={WHAT} />}
        {shown?.map((plugin) => <PluginRow key={plugin.id} plugin={plugin} entry={entry} offline={offline} />)}
      </Group>}
    </>
  );
}

export function PluginsPage() {
  pluginsLoad.use();
  devicesLoad.use();
  const entry = usePluginEntry(plugins.value, can('plugins.find'));
  const offline = down.value; // only after the app's grace: a short drop shows nothing
  const other = offline ? undefined : otherDevice.value;
  const list = plugins.value;
  const known = list !== undefined || Boolean(listError.value);
  /** The address names a plugin that is not installed: the search begins with it. */
  const begun = useMemo(() => (entry.id && known && !list?.some((plugin) => isEntry(plugin, entry.id)) ? entry.id : ''), [entry.id, known]);
  const [typed, setTyped] = useState<{ at: string | undefined; text: string } | undefined>(undefined);
  const [folder, setFolder] = useState(false); // the row for a folder was asked for
  const text = typed && typed.at === entry.id ? typed.text : entry.discover ? begun : '';
  const words = text.trim();
  const none = words !== '' && !other && list !== undefined && !list.some((plugin) => holds(plugin, words));
  // Gone to one plugin, as by a notice: the words typed before are done with and do not come back later.
  useEffect(() => { if (entry.id) setTyped((now) => (now && now.at !== entry.id ? undefined : now)); }, [entry.id]);
  /** To the row of a plugin that was added, with nothing left in the field that could hide it. */
  const added = (id: string) => {
    setTyped(undefined);
    navigate({ view: 'settings', section: 'plugins', ...(plugins.peek()?.some((plugin) => plugin.id === id) ? { entry: pluginEntryName(id) } : {}) }, { replace: true });
  };
  const more = (): MenuSection[] => [
    ...(!other && canAddFolder() ? [{ items: [{ label: 'Add a folder…', description: 'For a plugin you have as files', onSelect: () => setFolder(true) }] }] : []),
    ...(offline ? [] : deviceChoices()),
  ];
  // Keyed, so that a question open in one of them stays when they change places.
  const asks = !offline && <PluginAsks key="asks" />;
  const which = other && <OtherDeviceLine key="which" device={other} />;
  const main = other ? <OtherDevice key="other" device={other} find={{ words, clear: () => setTyped({ at: entry.id, text: '' }) }} />
    : <Installed key={`installed ${entry.id ?? ''}`} entry={entry} offline={offline} words={words} />;
  const store = !offline && can('plugins.find') ? <PluginStore key="store" entry={entry} installed={list} text={text} typed={typed !== undefined} none={none} />
    : none && <NotFound key="store" words={words} />;
  const build = !other && <BuildWithAi key="build" words={words === entry.id ? '' : words} offline={offline} />; // a link's plugin id is not what somebody wants to see
  const orders = !offline && <PluginOrders key="orders" />;
  return (
    <>
      <Search value={text} more={more} onInput={(next) => setTyped({ at: entry.id, text: next })} />
      {folder && !other && <AddFolder offline={offline} text={text} close={() => setFolder(false)} added={added} />}
      {words ? [main, store, build, asks, which, orders] : [asks, which, main, build, orders, store]}
    </>
  );
}
