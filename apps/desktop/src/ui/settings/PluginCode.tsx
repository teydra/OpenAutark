// Settings › Plugins, the lines of a plugin with code of its own (plugin.ts or plugin.js): what it adds, what it can do on the
// PC, and in Secure mode the person's yes to exactly the files that were shown (plugins.allow). That it rests between two
// calls is no news for a person: resting reads as running.
// Owns: these lines, their words and that yes. Never: worded as a limit – nothing holds a plugin's code back; the calls it has
// used are names for its author (plugins.list), so they do not stand here.

import { useState } from 'preact/hooks';
import type { PluginCodeInfo, PluginInfo } from '../../shared/api/methods-plugins.ts';
import { rpc } from '../lib/rpc.ts';
import { RpcError } from '../lib/rpc-error.ts';
import { can } from '../lib/session.ts';
import { readPlugins } from '../plugins/plugins.ts';
import { Note, useInline } from './controls.tsx';
import { thePc } from './place.ts';

/** True of every plugin with code, in every mode. */
const CAN_DO = `Runs code: this plugin can do everything on ${thePc} that you can. It can read all of Autark, such as every chat, task and calendar entry and what your agents are told to do, and send it out.`;
const YES_COUNTS = 'It starts when you say yes. That counts for its files as they are now: if one changes, the code stops and you are asked again.';
const CHANGED = 'Its files changed in the meantime, so nothing was allowed. A yes now counts for the new ones.';

const STATE: Record<PluginCodeInfo['status'], string> = {
  waiting: 'Its code waits for your yes',
  off: 'Its code does not run here', // the problem line says why
  starting: 'Starting',
  running: 'Running',
  resting: 'Running',
  failed: 'Stopped by an error',
};

/** How its code stands, in a few words. */
export const codeState = (code: PluginCodeInfo): string => STATE[code.status];

/** What it adds to Autark while it runs, one sentence each. */
function adds(code: PluginCodeInfo): string[] {
  if (code.status !== 'running' && code.status !== 'resting') return [];
  const { tools = [], providers = [] } = code;
  return [
    ...(tools.length ? [`Gives your agents ${tools.length === 1 ? 'a tool' : `${tools.length} tools`}: ${tools.join(', ')}`] : []),
    ...(code.turns ? ['Tells your agents something each time they start to work'] : []),
    ...(providers.length ? [`Brings the model provider${providers.length === 1 ? '' : 's'} ${providers.join(', ')}`] : []),
  ];
}

export function PluginCode(props: { plugin: PluginInfo; code: PluginCodeInfo }) {
  const { plugin, code } = props;
  const yes = useInline();
  const [changed, setChanged] = useState(false);
  const allow = () => void yes.run(async () => {
    setChanged(false);
    try {
      await rpc.call('plugins.allow', { id: plugin.id, mark: code.mark });
    } catch (error) {
      if (!(error instanceof RpcError && error.code === 'conflict')) throw error;
      await readPlugins();
      setChanged(true);
    }
  });
  return (
    <>
      {adds(code).map((line) => <div key={line}>{line}</div>)}
      <div>{CAN_DO}</div>
      {code.status === 'waiting' && (
        <div class="plugin-yes">
          <div>{changed ? CHANGED : YES_COUNTS}</div>
          {yes.error && <Note tone="error">{yes.error}</Note>}
          {can('plugins.allow')
            ? <button type="button" class="button primary small" aria-label={`Let ${plugin.title} run`} disabled={yes.busy} onClick={allow}>Let it run</button>
            : <Note>The yes is given on the PC</Note>}
        </div>
      )}
    </>
  );
}
