// Settings › Plugins, what the page shows of the public store: the newest first, and while one types what matches. One request
// goes out when the typing rests, and an answer that comes after a newer question is dropped. What was found stays until the next
// answer is here, so nothing jumps. Install leads to a question in the entry's own row (store-question.tsx). It can go to other
// devices too.
// As long as the store is not open yet, nothing of it shows, and a search that finds nothing installed says what was searched
// (NotFound). So too where the store cannot be asked. Once it opens, this page shows it without an update of the app.
// Owns: these results and their rows. Never: orders what was found, or counts a number as proof of anything.

import { useEffect, useState } from 'preact/hooks';
import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import type { StorePlugin } from '../../shared/api/methods-plugin-store.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { useLoad } from '../lib/use-load.ts';
import { otherDevice, several } from '../plugins/devices.ts';
import { PluginIcon } from '../plugins/PluginIcon.tsx';
import { listError } from '../plugins/plugins.ts';
import { saysOfItself } from '../plugins/words.ts';
import { ActionButton, Group, Note, Row, useInline } from './controls.tsx';
import { DeviceLines } from './InstallOn.tsx';
import type { PluginEntry } from './plugin-entry.ts';
import { thePc } from './place.ts';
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

/** A search that found nothing. It says where it looked, not what is missing: the row under it offers to build it. */
export const NotFound = ({ words }: { words: string }) => (
  <Group id="settings-plugin-hits">
    <Row label={`No plugin found for “${words}”`} hint={`Only the plugins on ${thePc} are searched for now`} />
  </Group>
);

/** `text` is what stands in the page's search field, `typed` whether the person has typed there, `none` whether nothing installed matches it. */
export function PluginStore(props: { entry: PluginEntry; installed: readonly PluginInfo[] | undefined; text: string; typed: boolean; none: boolean }) {
  const { entry, installed, text } = props;
  const words = text.trim();
  const known = installed !== undefined || Boolean(listError.value);
  const { found, error, looking, again } = useStore(words, entry.id !== undefined && !known);
  const missed = found && found.text === entry.id && !found.plugins.some((plugin) => plugin.id === entry.id);
  const status = looking ? 'Looking…' : missed ? 'This plugin is not in the store. It was taken out, or the link has a mistake.' : found ? foundText(found.text, found.total, found.plugins.length) : '';
  const old = found ? oldList(found.at) : '';
  // Who only opens the page is told nothing of a store that does not answer. Who came by a link may mean a local folder, so for
  // them too, unless something installed shows that the store has opened.
  const expected = words !== '' && (props.typed || installed?.some((one) => one.store));
  if (!found && !error) return null;
  if (found ? found.notYet : !expected) return props.none ? <NotFound words={words} /> : null;
  const here = (plugin: StorePlugin) => (installed ? installed.some((one) => one.store?.id === plugin.id) : plugin.installed !== undefined);
  return (
    <Group title="In the store" id="settings-plugin-search" hint={STORE_HINT} hintLast={words !== ''}>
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
