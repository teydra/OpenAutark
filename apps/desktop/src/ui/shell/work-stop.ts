// The person's emergency stop of all agent work on the PC (21.10. 17:09) as the window and the phone
// see it, plus Stop and Resume. The chat itself has no Stop button; this brake is
// reached deliberately: the chat header's live line ("Mira · …" › Stop all agent work), the command
// palette, and while stopped the status line (StatusLine.tsx) offers Resume.
// Owns: that state and the actions. Never: decides anything (the runtime's latch
// does, agents/work-stop.ts) or how the state is followed (live-state.ts).

import type { WorkStopState } from '../../shared/model/work-stop.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { liveState } from './live-state.ts';

const live = liveState<WorkStopState>({
  allowed: () => can('work.state'),
  read: () => rpc.call('work.state'),
  follow: (take) => { rpc.on('work.state', take); },
});

export const workStop = live.state;
export const watchWorkStop = live.watch;

/** Stops every agent's work on the PC now (tasks pause; nothing runs until Resume). */
export const stopAllWork = (): Promise<void> => live.send(() => rpc.call('work.stop'), 'Agent work was not stopped');
export const resumeAllWork = (): Promise<void> => live.send(() => rpc.call('work.resume'), 'Agent work was not resumed');
