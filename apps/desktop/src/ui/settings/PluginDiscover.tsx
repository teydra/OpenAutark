// Settings › Plugins › Discover (#/settings/plugins/discover): what the search finds (PluginStore.tsx), then the ways to a new
// plugin – build one with AI, or copy a folder that is on the PC in. What is installed is the other page (PluginsPage.tsx), and an added plugin opens it.
// Owns: these rows and their words. Never: copies or reads a folder itself (runtime/plugins).

import { useRef } from 'preact/hooks';
import { pluginLink } from '../../shared/model/plugins.ts';
import { bridge } from '../lib/platform.ts';
import { route } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { NOTICE_ONLY_MS, pushToast } from '../lib/toasts.ts';
import { otherDevice } from '../plugins/devices.ts';
import { buildWithAi, plugins, readPlugins } from '../plugins/plugins.ts';
import { DASHBOARD_READS, DASHBOARD_WEB, programQuestion } from '../plugins/words.ts';
import { act, ActionButton, Group, Note, Row, useBusy, useInline } from './controls.tsx';
import type { PluginEntry } from './plugin-entry.ts';
import { PluginStore, SearchHits } from './PluginStore.tsx';
import { thePc } from './place.ts';

interface DiscoverProps {
  offline: boolean; what: string; entry: PluginEntry; text: string; typed: boolean;
  /** To the other page, with what was typed. */
  toInstalled: () => void;
  /** A plugin was added: to its row. */
  added: (id: string) => void;
}

export function PluginDiscover(props: DiscoverProps) {
  const { offline, text } = props;
  const words = text.trim() === props.entry.id ? '' : text.trim(); // a link's plugin id is not what somebody wants to see
  const [adding, runAdd] = useBusy();
  const program = useInline(); // a chosen folder that has a program: the question before it is copied
  const other = !offline && otherDevice.value;
  const canBuild = can('chats.direct');
  const mayAdd = can('plugins.add');
  const pickFolder = mayAdd ? bridge?.files.pickFolder : undefined; // the PC's own window: a folder dialog
  const field = useRef(text); // what stands in the search field now, also for a copy that began earlier
  field.current = text;
  const copy = async (path: string, withProgram?: true) => {
    const start = route.peek(), sought = field.current;
    const answer = await runAdd(() => rpc.call('plugins.add', { path, ...(withProgram ? { program: true } : {}) }), 'Could not add the plugin');
    if (answer?.id === undefined) return answer;
    const added = () => plugins.peek()?.find((one) => one.id === answer.id);
    if (!added()) await readPlugins(); // the list has it before the page goes there
    // Whoever went elsewhere during a long copy, chose another device or began another search stays with that; a notice leads to the plugin.
    const at = route.peek();
    if (at === start && at.view === 'settings' && at.section === 'plugins' && at.entry !== undefined && !otherDevice.peek() && field.current === sought) props.added(answer.id);
    else pushToast({ title: `${added()?.title ?? answer.id} was added`, route: pluginLink(answer.id) }, NOTICE_ONLY_MS);
    return answer;
  };
  const add = async () => {
    const path = pickFolder && await act(() => pickFolder('plugin'), 'Could not choose a folder');
    if (!path) return;
    program.cancel();
    const answer = await copy(path);
    if (answer?.program !== undefined) program.ask({ ...programQuestion(path), calm: true, run: () => copy(path, true) });
  };
  return (
    <>
      {!offline && can('plugins.find')
        ? <PluginStore entry={props.entry} installed={plugins.value} text={text} typed={props.typed} toInstalled={props.toInstalled} />
        : <SearchHits text={text} other={other || undefined} toInstalled={props.toInstalled}
          why={offline ? `Not connected to ${thePc}, so the store cannot be searched.` : 'This device cannot search the plugin store.'} />}
      <Group title="Get a new plugin" id="settings-plugins-discover" hint={`${props.what} ${DASHBOARD_READS} ${DASHBOARD_WEB} A plugin with a program of its own can do far more.`}>
        {offline && <Row label={<Note>Not connected to {thePc}. Adding a plugin needs the connection.</Note>} />}
        {other && <Row label="Other ways to add a plugin" hint="For local options, select this device in the list above" />}
        {!other && canBuild && (
          <Row label="Build one with AI" hint="Opens a chat with your request begun: say what you want to see and send it">
            <ActionButton label="Build" disabled={offline} onClick={() => void buildWithAi(words)} />
          </Row>
        )}
        {!other && (pickFolder ? (
          <Row label="Add a folder" inline={program} hint="A plugin you already have on this PC. Autark copies it, without node_modules, .git and links, and first tells you if it has a program of its own.">
            <ActionButton label="Choose…" busy={adding} disabled={offline} onClick={() => void add()} />
          </Row>
        ) : (
          <Row label={mayAdd || canBuild ? 'Add a folder' : "This device can't add plugins"}
            hint={`A plugin you already have as a folder is added in Autark's window on ${thePc}.`} />
        ))}
      </Group>
    </>
  );
}
