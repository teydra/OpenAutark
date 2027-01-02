// Moonwalk as this window knows it: the jobs that run now (the person's own and the agents'), how to open the live
// panel, and Stop.
// The jobs come from the runtime (moonwalk.state, then its event), so the PC and the phone show the same.
// Owns: the live state, the way to the panel and which tab a job works in. Never: starts a job (the panel does) or words
// a step (runtime/browser/moon-*.ts).

import { signal, untracked } from '@preact/signals';
import { inOwnBrowser, onPhoneFor, type MoonwalkJob, type MoonwalkState } from '../../shared/model/moonwalk.ts';
import { usePhoneAgents } from '../lib/agents-phone.ts';
import { rpc } from '../lib/rpc.ts';
import { can, session } from '../lib/session.ts';
import { desktopBubble } from '../lib/bubble-handle.ts';
import { bridge } from '../lib/platform.ts';
import { onNative, sendNative } from '../pwa/native-port.ts';
import { liveState } from '../shell/live-state.ts';
import type { TabEntry } from './browser-model.ts';
import { phoneDevice } from './pages.ts';

const live = liveState<MoonwalkState>({
  allowed: () => can('moonwalk.state'),
  read: () => rpc.call('moonwalk.state'),
  follow: (take) => { rpc.on('moonwalk.state', take); },
});

export const watchMoonwalk = live.watch;

/** The app knows the moon's tap: its 'status' says moon:true (its own version may be older than this page). */
const phoneMoon = signal(false);
let heard = false;
function appHasMoon(): boolean {
  if (!heard) { heard = true; untracked(() => onNative('status', (msg) => { phoneMoon.value = msg.moon === true; })); } // the first ask may come from a computed
  return phoneMoon.value;
}

/** Moonwalk can work the apps of the phone this window is on: the full Android app. */
export function moonOnPhone(): boolean {
  const app = appHasMoon();
  return can('moonwalk.start') && usePhoneAgents() !== null && app;
}

/** The app's small bubble listens, and the app steps back; what is missing for it, it asks for on the way (Android: phoneuse/BubblePull.moon). */
export function listenOnPhone(): void {
  sendNative({ t: 'moon' });
}

/** The browser tab of this view: this PC's website, or on the phone the one its PC shows. */
export function moonTabOf(entry: TabEntry | undefined): string | undefined {
  if (entry?.kind === 'website') return entry.id;
  return entry?.kind === 'remote' && entry.device === phoneDevice() ? entry.tab : undefined;
}

/** Moonwalk's live panel can open from here: this PC's own, or the bubble of this phone. */
export function canOpenMoonwalk(): boolean {
  return can('moonwalk.start') && (moonOnPhone() || desktopBubble.value.moonKeys !== undefined);
}

/** The live panel here shows this job of the person: a phone's own job is spoken to on that phone, every other one on the PC. */
export function canShowJob(job: MoonwalkJob): boolean {
  if (!canOpenMoonwalk()) return false;
  return moonOnPhone() ? job.device !== undefined && job.device === (session.value?.device ?? job.device) : job.device === undefined; // older PCs do not say which phone this is
}

/** Every way in of a person ends here: the live panel, which listens at once. */
export function openMoonwalk(): void {
  if (moonOnPhone()) { listenOnPhone(); return; }
  bridge?.bubbleHandle?.('moonwalk');
}

/** The person's own job: running, or ended and not cleared yet. */
export function myMoonJob(): MoonwalkJob | undefined {
  return live.state.value?.jobs.find((job) => !job.agentId);
}

/** An agent's job in this tab of the side panel. */
export function moonJobOn(tab: string | undefined): MoonwalkJob | undefined {
  return tab ? live.state.value?.jobs.find((job) => job.agentId && job.tab === tab) : undefined;
}

/** An agent's job in its own browser. */
export function moonJobOf(agentId: string): MoonwalkJob | undefined {
  return live.state.value?.jobs.find((job) => inOwnBrowser(job, agentId));
}

/** The job an agent's run does on a phone. */
export function phoneJobOf(runId: string): MoonwalkJob | undefined {
  return live.state.value?.jobs.find((job) => onPhoneFor(job, runId));
}

/** False when the call did not go through (the reason is a toast). */
async function sent(call: () => Promise<MoonwalkState>, failed: string): Promise<boolean> {
  let ok = false;
  await live.send(async () => { const state = await call(); ok = true; return state; }, failed);
  return ok;
}

export function stopMoonwalk(id: string): Promise<boolean> {
  return sent(() => rpc.call('moonwalk.stop', { id }), 'Moonwalk could not be stopped');
}
