// Settings › Plugins, the two ways to a plugin that is in no store: the AI builds one, or a folder that is on the PC is copied in.
// Building is for everybody and has its row on the page. A folder is for people who write plugins: its row comes when they choose
// it in the menu beside the search (PluginsPage.tsx), and says there what a plugin can read, before the folder is chosen.
// Owns: these rows and their words. Never: copies or reads a folder itself (runtime/plugins).

import { useEffect, useRef } from 'preact/hooks';
import { pluginLink } from '../../shared/model/plugins.ts';
import { bridge } from '../lib/platform.ts';
import { route } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { NOTICE_ONLY_MS, pushToast } from '../lib/toasts.ts';
import { otherDevice } from '../plugins/devices.ts';
import { buildWithAi, plugins, readPlugins } from '../plugins/plugins.ts';
import { DASHBOARD_READS, DASHBOARD_WEB, programQuestion } from '../plugins/words.ts';
import { act, ActionButton, Group, Row, useBusy, useInline } from './controls.tsx';
import { thePc } from './place.ts';

/** `words`: what was searched, so that nobody has to write it again. */
export function BuildWithAi({ words, offline }: { words: string; offline: boolean }) {
  if (!can('chats.direct')) return null;
  return (
    <Group id="settings-plugins-build">
      <Row label="Build with AI" hint={offline ? `Needs the connection to ${thePc}` : words ? `Your AI can make a page for “${words}”` : 'Say what you want to see, and your AI makes a page for it'}>
        <ActionButton label="Build" disabled={offline} onClick={() => void buildWithAi(words)} />
      </Row>
    </Group>
  );
}

/** A folder can be chosen only in the PC's own window. */
export const canAddFolder = (): boolean => can('plugins.add') && bridge?.files.pickFolder !== undefined;

interface AddFolderProps {
  offline: boolean;
  /** What stands in the search field. */
  text: string;
  close: () => void;
  /** A plugin was added: to its row. */
  added: (id: string) => void;
}

export function AddFolder(props: AddFolderProps) {
  const { offline, text } = props;
  const [adding, runAdd] = useBusy();
  const program = useInline(); // a chosen folder that has a program: the question before it is copied
  const box = useRef<HTMLDivElement>(null);
  const field = useRef(text); // what stands in the search field now, also for a copy that began earlier
  field.current = text;
  useEffect(() => { // after the menu gave the focus back to its button
    const soon = setTimeout(() => box.current?.querySelector<HTMLElement>('button')?.focus());
    return () => clearTimeout(soon);
  }, []);
  const copy = async (path: string, withProgram?: true) => {
    const start = route.peek(), sought = field.current;
    const answer = await runAdd(() => rpc.call('plugins.add', { path, ...(withProgram ? { program: true } : {}) }), 'Could not add the plugin');
    if (answer?.id === undefined) return answer;
    const added = () => plugins.peek()?.find((one) => one.id === answer.id);
    if (!added()) await readPlugins(); // the list has it before the page goes there
    // Whoever went elsewhere during a long copy, chose another device or began another search stays with that; a notice leads to the plugin.
    if (route.peek() === start && !otherDevice.peek() && field.current === sought) props.added(answer.id);
    else pushToast({ title: `${added()?.title ?? answer.id} was added`, route: pluginLink(answer.id) }, NOTICE_ONLY_MS);
    props.close();
    return answer;
  };
  const add = async () => {
    const path = await act(async () => bridge?.files.pickFolder?.('plugin'), 'Could not choose a folder');
    if (!path) return;
    program.cancel();
    const answer = await copy(path);
    if (answer?.program !== undefined) program.ask({ ...programQuestion(path), calm: true, run: () => copy(path, true) });
  };
  return (
    <div ref={box}>
      <Group id="settings-plugins-add">
        <Row label="Add a folder" inline={program} hint={<>
          <div>For a plugin that is a folder on this PC. Autark copies it, and asks first if it has a program of its own.</div>
          <div>{DASHBOARD_READS} {DASHBOARD_WEB}</div>
        </>}>
          <ActionButton label="Choose…" name="Choose a folder" busy={adding} disabled={offline} onClick={() => void add()} />
          <ActionButton label="Cancel" name="Cancel adding a folder" variant="ghost" disabled={adding} onClick={props.close} />
        </Row>
      </Group>
    </div>
  );
}
