// Settings › Plugins › Discover, what the page's search field finds: in the store the newest first, and while one types what
// matches. One request goes out when the typing rests, and an answer that comes after a newer question is dropped. What was
// found stays until the next answer is here, so nothing jumps. Install leads to a question in the entry's own row
// (store-question.tsx). It can go to other devices too.
// As long as the store is not open yet, nothing of it shows until one searches; then the answer is one sentence that it is not
// open, and what is installed – here, or on the device the page is set to (SearchHits). So too where the store cannot be asked.
// Owns: these results and their rows. Never: orders what was found, or counts a number as proof of anything.

import { useEffect, useState } from 'preact/hooks';
import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import type { PluginDevice } from '../../shared/api/methods-plugin-devices.ts';
import type { StorePlugin } from '../../shared/api/methods-plugin-store.ts';
import { pluginEntryName } from '../../shared/model/plugins.ts';
import { navigate } from '../lib/router.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { useLoad } from '../lib/use-load.ts';
import { otherDevice, several } from '../plugins/devices.ts';
import { PluginIcon } from '../plugins/PluginIcon.tsx';
import { holds, listError, plugins } from '../plugins/plugins.ts';
import { saysOfItself } from '../plugins/words.ts';
import { ActionButton, Group, Note, Row, useInline } from './controls.tsx';
import { DEVICES_HINT, noPlugins, yourOrder } from './device-words.ts';
import { DeviceLines } from './InstallOn.tsx';
import type { PluginEntry } from './plugin-entry.ts';
import { foundThere } from './PluginDevices.tsx';
import { ByLine } from './PluginFromStore.tsx';
import { askForOthers, askToInstall } from './store-question.tsx';
import { asked, counts, foundText, madeOf, oldList, STORE_HINT, storeDay } from './store-words.ts';

/** So long the typing rests before the store is asked. */
const REST_MS = 250;

interface Found { text: string; at: string; total: number; plugins: StorePlugin[]; notYet?: true }

function useStore(text: string, hold: boolean) {
  const [found, setFound] = useState<Found | undefined>(undefined);
  const [error, setError] = useState('');
  const [looking, setLooking] = useState(true);
  const [attempt, setAttempt] = useState(0);
  useLoad(() => {
    if (hold) return undefined;
    let current = true;
    setLooking(true);
    const answered = (answer: Found | undefined, failure: string) => {
      if (!current) return;
      setFound(answer); setError(failure); setLooking(false);
    };
    const timer = setTimeout(() => {
      asked(rpc.call('plugins.find', text ? { query: text } : {}))
        .then((answer) => answered({ ...answer, text }, ''), (cause: unknown) => answered(undefined, errorText(cause)));
    }, text ? REST_MS : 0);
    return () => { current = false; clearTimeout(timer); };
  }, [text, hold, attempt]);
  return { found, error, looking, again: () => setAttempt((n) => n + 1) };
}

function StoreRow(props: { plugin: StorePlugin; here: boolean; entry: PluginEntry }) {
  const { plugin, here, entry } = props;
  const inline = useInline();
  const { cancel } = inline;
  useEffect(() => { if (here) cancel(); }, [here]); // installed, maybe in another window: the question is over
  const lands = plugin.id === entry.id;
  const other = otherDevice.value;
  const pc = other?.kind === 'pc' ? other : undefined; // the page is set to that one
  const had = pc ? pc.plugins.some(({ store, is }) => store === plugin.id && is !== 'absent') : here;
  const ask = () => void (here || other ? askForOthers(inline, plugin.id, other?.key) : askToInstall(inline, plugin.id));
  return (
    <Row class={`${lands ? 'plugin-here' : ''}${inline.asking ? ' plugin-wide' : ''}`} inline={inline.asking ? inline : undefined}
      label={<><PluginIcon plugin={plugin} /><span ref={lands ? entry.land : undefined} tabIndex={lands ? -1 : undefined}>{plugin.title}</span></>}
      hint={<>
        <ByLine title={plugin.title} owner={plugin.owner} url={plugin.url} />
        {plugin.about && <div>{saysOfItself(plugin.about)}</div>}
        {madeOf(plugin) && <div>{madeOf(plugin)}</div>}
        <div>{[`In the store since ${storeDay(plugin.listed)}`, counts(plugin)].filter(Boolean).join(' · ')}</div>
        {plugin.next && <div>A newer version comes out on {storeDay(plugin.next)}</div>}
        <DeviceLines plugin={plugin.id} />
        {inline.error && <div role="alert"><Note tone="error">{inline.error}</Note></div>}
      </>}>
      {had && <Note>{pc ? 'Installed there' : 'Installed'}</Note>}
      {can('plugins.install') && (had
        ? several.value && <ActionButton label="Other devices…" name={`${plugin.title} on other devices`} variant="ghost" busy={inline.busy} onClick={ask} />
        : <ActionButton label="Install" name={`Install ${plugin.title}`} busy={inline.busy} onClick={ask} />)}
    </Row>
  );
}

const countHere = (hits: number): string => (!hits ? 'None of your installed plugins matches.' : hits === 1 ? '1 installed plugin matches.' : `${hits} installed plugins match.`);

/**
 * What a device holds of the words, and what was only ordered for it. Of somebody else's PC no more is known than what was
 * ordered there for the company, so it says so.
 */
function countThere(device: PluginDevice, there: number, coming: number): string {
  if (device.kind !== 'pc') return noPlugins(device);
  const hits = there + coming;
  const on = `on “${device.name}”`;
  const unknown = device.knows ? '' : `What is ${on} is not known yet.`;
  if (unknown && !hits) return unknown;
  if (device.user !== undefined) {
    const found = !hits ? 'Nothing ordered there for the company matches.' : hits === 1 ? '1 plugin ordered there for the company matches.' : `${hits} plugins ordered there for the company match.`;
    return `${found} What ${device.user} installed is not shown.`;
  }
  if (!hits) return `No plugin ${on} matches.`;
  const where = !coming ? on : there ? `${on} or ordered for it` : `ordered for “${device.name}”`;
  return `${hits === 1 ? `1 plugin ${where} matches.` : `${hits} plugins ${where} match.`}${unknown && ` ${unknown}`}`;
}

interface Hit { id: string; title: string; about?: string; state: string; show?: () => void }

/**
 * The answer to a search that the store does not give: `why` it does not, and what holds the words among what is installed.
 * `other`: the page is set to that device, so its plugins are looked through, and `toInstalled` leads to them.
 */
export function SearchHits(props: { text: string; why?: string; other: PluginDevice | undefined; toInstalled: () => void }) {
  const { why, other } = props;
  const words = props.text.trim();
  const list = plugins.value;
  if (!words || (!why && !other && !list)) return null;
  const there = other?.kind === 'pc' ? foundThere(other, words) : undefined;
  const hits: Hit[] = there ? [
    ...there.there.map(({ plugin, title }) => ({ id: plugin.folder, title, state: 'Installed there' })),
    ...there.coming.map(({ order, plugin, title }) => ({ id: plugin, title, state: yourOrder(order, other!) })),
  ] : other ? [] : (list ?? []).filter((plugin) => holds(plugin, words)).map((plugin) => ({
    id: plugin.id, title: plugin.title, about: plugin.about, state: 'Installed',
    show: () => navigate({ view: 'settings', section: 'plugins', entry: pluginEntryName(plugin.id) }, { replace: true }),
  }));
  const count = other ? countThere(other, there?.there.length ?? 0, there?.coming.length ?? 0) : list ? countHere(hits.length) : '';
  return (
    <Group title="Search results" id="settings-plugin-hits">
      <div class="set-row">
        <div class="set-row-text"><div class="set-row-hint" role="status">{[why, count].filter(Boolean).join(' ')}</div></div>
        {there && <ActionButton label="Look in Installed" onClick={props.toInstalled} />}
      </div>
      {hits.map((hit) => (
        <Row key={hit.id} label={<><PluginIcon plugin={hit} /><span>{hit.title}</span></>}
          hint={<><div>{hit.state}</div>{hit.about && <div>{saysOfItself(hit.about)}</div>}</>}>
          {hit.show && <ActionButton label="Show" name={`Show ${hit.title}`} onClick={hit.show} />}
        </Row>
      ))}
    </Group>
  );
}

/** `text` is what stands in the page's search field, `typed` whether the person has typed there. */
export function PluginStore(props: { entry: PluginEntry; installed: readonly PluginInfo[] | undefined; text: string; typed: boolean; toInstalled: () => void }) {
  const { entry, installed, text } = props;
  const known = installed !== undefined || Boolean(listError.value);
  const { found, error, looking, again } = useStore(text.trim(), entry.id !== undefined && !known);
  const missed = found && found.text === entry.id && !found.plugins.some((plugin) => plugin.id === entry.id);
  const status = looking ? 'Looking…' : missed ? 'This plugin is not in the store. It was taken out, or the link has a mistake.' : found ? foundText(found.text, found.total, found.plugins.length) : '';
  const old = found ? oldList(found.at) : '';
  // A link may name a local folder. Even through a link, a first visit offline says nothing of a store
  // until we know it has opened: the person searched, or installed something from it.
  const expected = props.typed || installed?.some((one) => one.store);
  if (!found && !error) return null;
  if (found ? found.notYet : !expected) return <SearchHits text={text} why={found?.notYet && 'The public plugin store is not open yet.'} other={otherDevice.value} toInstalled={props.toInstalled} />;
  const here = (plugin: StorePlugin) => (installed ? installed.some((one) => one.store?.id === plugin.id) : plugin.installed !== undefined);
  return (
    <Group title="In the store" id="settings-plugin-search" hint={several.value && can('plugins.install') ? `${STORE_HINT} ${DEVICES_HINT}` : STORE_HINT} hintLast={!!text.trim()}>
      {!error && (
        <div class="set-row stack plugin-search">
          <div class="set-row-hint" role="status">{status}</div>
          {old && <div class="set-row-hint">{old}</div>}
        </div>
      )}
      {error && (
        <Row label="The store could not be opened" hint={<span role="alert"><Note tone="error">{error}</Note></span>}>
          <ActionButton label="Try again" name="Try the store again" busy={looking} onClick={again} />
        </Row>
      )}
      {found?.plugins.map((plugin) => <StoreRow key={`${otherDevice.value?.key ?? ''} ${plugin.id}`} plugin={plugin} here={here(plugin)} entry={entry} />)}
    </Group>
  );
}
