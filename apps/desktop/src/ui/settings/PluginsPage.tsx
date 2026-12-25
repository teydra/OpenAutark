// Settings › Plugins: whether a dashboard shows, and every folder of <data>/plugins as a row – what it is, what is true of it
// now (of its own program: PluginCode.tsx), and Show, Pause, Open folder and Remove. The list, the choice and the actions are the ones the bar uses
// (plugins/plugins.ts), so both always say the same. With the switch on and nothing to show, the ways to get a dashboard
// stand right under it; otherwise they are the list's own actions. What a dashboard can read is said in plugins/words.ts.
// Owns: these rows and their words. Never: decides which dashboard shows (shared/model/plugins.ts) or reads a plugin's file.

import type { ComponentChildren } from 'preact';
import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import { bridge, os } from '../lib/platform.ts';
import type { MenuItem } from '../lib/popover.tsx';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { Spinner } from '../lib/ui.tsx';
import { PluginIcon } from '../plugins/PluginIcon.tsx';
import { buildWithAi, chooseDashboard, listError, mayChange, pausePlugin, plugins, pluginsLoad, readPlugins, ready, showDashboard, shown } from '../plugins/plugins.ts';
import { DASHBOARD_READS, DASHBOARD_WEB, programQuestion, saysOfItself } from '../plugins/words.ts';
import { act, ActionButton, Group, Note, Row, Toggle, useBusy, useInline } from './controls.tsx';
import { openPathHere } from './open-file.ts';
import { codeState, PluginCode } from './PluginCode.tsx';
import { thePc } from './place.ts';

const WHAT = 'A plugin is a folder you add to Autark. It can bring a dashboard, which is a page of your own one click away next to Tasks, and new tools for your agents.';
/** settings.plugins counts for one PC and one company (shared/model/settings-scope.ts). */
const WHERE = `What you show or pause here counts for this company on ${thePc}, not on other PCs.`;

/** What the sentences on dashboards do not cover. */
const PROGRAM_MORE = 'A plugin with a program of its own can do far more, and its row says so.';

/** The PC's own window always has a bin; a phone or a browser may be on a runtime without one (runtime/plugins/copy.ts). */
const BIN = !bridge ? 'the Recycle Bin, or to plugins/.removed on a computer without one' : os === 'windows' ? 'the Recycle Bin' : 'the Trash';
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

function PluginRow(props: { plugin: PluginInfo }) {
  const { plugin } = props;
  const inline = useInline();
  const canChange = mayChange();
  const canShow = canChange && ready.value.some((one) => one.id === plugin.id) && plugin.id !== shown.value?.id;
  const canPause = canChange && (plugin.paused || plugin.dashboard !== undefined || plugin.code !== undefined); // without either there is nothing to pause
  const canOpen = can('files.listPath');
  const canRemove = can('plugins.remove');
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
  const menu = () => {
    const items: MenuItem[] = [];
    if (canShow) items.push({ label: 'Show', onSelect: show });
    if (canPause) items.push({ label: pauseLabel, onSelect: pause });
    if (canOpen) items.push({ label: 'Open folder', onSelect: open });
    return [...(items.length ? [{ items }] : []), ...(canRemove ? [{ items: [{ label: 'Remove', danger: true, onSelect: remove }] }] : [])];
  };
  const action = (label: string, onClick: () => void, danger = false) => (
    <button type="button" class={`button ghost small${danger ? ' danger' : ''}`} aria-label={`${label} ${plugin.title}`} disabled={inline.busy} onClick={onClick}>{label}</button>
  );
  return (
    <Row label={<><PluginIcon plugin={plugin} /><span>{plugin.title}</span></>} menu={menu} inline={inline}
      hint={<>
        {plugin.about && <div>{saysOfItself(plugin.about)}</div>}
        <div>{stateLine(plugin)}</div>
        {plugin.problem && <div><Note tone="error">{told ? '' : 'Ask an agent to fix this: '}{plugin.problem}</Note></div>}
        {plugin.code && <PluginCode plugin={plugin} code={plugin.code} />}
      </>}>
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
  return mayChange() ? 'You have none yet. The first one you add shows by itself.' : 'There is none yet';
}

export function PluginsPage() {
  pluginsLoad.use();
  const switching = useInline();
  const [adding, runAdd] = useBusy();
  const program = useInline(); // a chosen folder that has a program: the question before it is copied
  const list = plugins.value;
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
        {list && !list.length && <Row label="No plugins yet" hint="Every folder in Autark's plugins folder shows here by itself" />}
        {list?.map((plugin) => <PluginRow key={plugin.id} plugin={plugin} />)}
      </Group>
    </>
  );
}
