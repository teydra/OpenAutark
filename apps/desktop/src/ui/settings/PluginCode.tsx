// Settings › Plugins, the lines of a plugin with a program of its own (plugin.ts or plugin.js): what it adds, what it can do on the
// PC, and in Secure mode the person's yes to exactly the files that were shown (plugins.allow). That it rests between two
// calls is no news for a person: resting reads as running.
// Owns: these lines, their words and that yes. Never: worded as a limit – nothing holds a plugin's code back; the calls it has
// used are names for its author (plugins.list), so they do not stand here.

import { useState } from 'preact/hooks';
import type { PluginCodeInfo, PluginInfo } from '../../shared/api/methods-plugins.ts';
import { rpc } from '../lib/rpc.ts';
import { RpcError } from '../lib/rpc-error.ts';
import { can } from '../lib/session.ts';
import { mayChange, readPlugins } from '../plugins/plugins.ts';
import { PROGRAM_CAN, secureMode } from '../plugins/words.ts';
import { Note, useInline } from './controls.tsx';

const YES_COUNTS = 'Its program starts when you say yes. Your yes is for the files in its folder as they are now: if one of them changes, the program stops and you are asked again. What it loads from anywhere else is not checked. What it adds to Autark shows here once it runs.';
const CHANGED = 'Its files changed in the meantime, so nothing was allowed. A yes now counts for the new ones.';

const STATE: Record<PluginCodeInfo['status'], string> = {
  waiting: 'Its program waits for your yes',
  off: 'Its program does not run here', // the problem line says why
  starting: 'Starting',
  running: 'Running',
  resting: 'Running',
  failed: 'Stopped',
};

/** How its program stands, in a few words. `needs`: something it cannot do without is missing, which its row names. */
export const codeState = (code: PluginCodeInfo, needs: boolean): string => (needs && code.status === 'off' ? 'Starts when it has what it needs' : STATE[code.status]);

/** What it adds to Autark while it runs, one sentence each. */
function adds(code: PluginCodeInfo): string[] {
  if (code.status !== 'running' && code.status !== 'resting') return [];
  const { tools = [], providers = [] } = code;
  return [
    ...(tools.length ? [`Gives your agents ${tools.length === 1 ? 'a tool' : `${tools.length} tools`}: ${tools.join(', ')}`] : []),
    ...(code.turns ? ['Can add a note for your agents when they start to work'] : []),
    ...(providers.length === 1 ? [`Connects the AI service ${providers[0]}. Agents that use it send it what they read and write.`] : []),
    ...(providers.length > 1 ? [`Connects the AI services ${providers.join(', ')}. Agents that use them send them what they read and write.`] : []),
  ];
}

/** While it is paused: what that stopped, what it leaves, and what Resume starts. */
function pausedLine(): string {
  const again = !mayChange() ? '' : secureMode() ? ' Resume starts it again once it has your yes.' : ' Resume starts it again.';
  return `Its program is stopped, and what it saved stays. What it started separately may go on.${again}`;
}

export function PluginCode(props: { plugin: PluginInfo; code: PluginCodeInfo; offline?: boolean }) {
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
      {plugin.paused && <div>{pausedLine()}</div>}
      <div>{PROGRAM_CAN}</div>
      {code.status === 'waiting' && (
        <div class="plugin-yes">
          <div>{changed ? CHANGED : YES_COUNTS}</div>
          {yes.error && <Note tone="error">{yes.error}</Note>}
          {can('plugins.allow')
            ? <button type="button" class="button primary small" aria-label={`Let ${plugin.title} run`} disabled={yes.busy || props.offline} onClick={allow}>Let it run</button>
            : <Note>The yes can't be given on this device, but in Autark's window on the PC it can.</Note>}
        </div>
      )}
    </>
  );
}
