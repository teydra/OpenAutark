// Computer use on this PC as the window sees it (MP7; its events come at most once per second), plus the
// person's Stop / Resume (Workspace › Screen).
// Owns: that state and the actions. Never: decides anything (the runtime's latch does) or how the state is
// followed (live-state.ts).

import type { ComputerActivityState } from '../../shared/model/computer.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { liveState } from './live-state.ts';

const live = liveState<ComputerActivityState>({
  allowed: () => can('computer.activity'),
  read: () => rpc.call('computer.activity'),
  follow: (take) => { rpc.on('computer.activity', take); },
});

export const computerActivity = live.state;
export const watchComputerActivity = live.watch;

export const stopComputerUse = (): Promise<void> => live.send(() => rpc.call('computer.stop'), 'Computer use was not stopped');
export const resumeComputerUse = (): Promise<void> => live.send(() => rpc.call('computer.resume'), 'Computer use was not resumed');
