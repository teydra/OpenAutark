// Moonwalk as this window knows it: the jobs that run now (the person's own and the agents'), whether the strip under
// the page or the phone's own sheet is open, the text being written there, and the four things a person can do – start,
// go on, stop, clear.
// The jobs come from the runtime (moonwalk.state, then its event), so the PC and the phone show the same.
// Owns: the live state, which strip is open, the draft and which tab a job is for. Never: works a page or words a step (runtime/browser/moon-*.ts).

import { signal } from '@preact/signals';
import { GLOBAL_SPACE } from '../../shared/api/workspace-browser.ts';
import { inOwnBrowser, onPhoneFor, type MoonwalkJob, type MoonwalkStart, type MoonwalkState } from '../../shared/model/moonwalk.ts';
import { usePhoneAgents } from '../lib/agents-phone.ts';
import { rpc } from '../lib/rpc.ts';
import { can, session } from '../lib/session.ts';
import { liveState } from '../shell/live-state.ts';
import type { TabEntry } from './browser-model.ts';
import { browserPages, openSurface, phoneDevice, selectPage, shownEntry, switchToTab, tabsOf } from './pages.ts';
import { phonePaneOpen } from './phone-pane.ts';

const live = liveState<MoonwalkState>({
  allowed: () => can('moonwalk.state'),
  read: () => rpc.call('moonwalk.state'),
  follow: (take) => { rpc.on('moonwalk.state', take); },
});

export const watchMoonwalk = live.watch;

/** What is written for the next job; one text for all strips, so changing the tab loses nothing. */
export const moonDraft = signal('');

/** The space whose strip a person opened on a page; `ask` counts the requests to focus its field. */
export const moonOpen = signal<{ space: string; ask: number } | null>(null);

export function openMoon(space: string): void {
  moonOpen.value = { space, ask: (moonOpen.peek()?.ask ?? 0) + 1 };
}

export function closeMoon(): void {
  moonOpen.value = null;
}

/** The phone's own Moonwalk sheet (MoonSheet.tsx) is open. */
export const moonSheetOpen = signal(false);

/** Moonwalk can work the apps of the phone this window is on: the full Android app, which has the switch for it. */
export function moonOnPhone(): boolean {
  return can('moonwalk.start') && usePhoneAgents() !== null;
}

/** The person's own job on the phone this window is on. An app that is its own PC has no device of its own in the session. */
export function onThisPhone(job: MoonwalkJob): boolean {
  return job.device !== undefined && moonOnPhone() && (session.value?.device ?? job.device) === job.device;
}

export function openMoonSheet(): void {
  phonePaneOpen.value = false; // one full screen at a time
  moonSheetOpen.value = true;
}

/** The browser tab a job started here works in: this PC's website, or on the phone the one its PC shows. */
export function moonTabOf(entry: TabEntry | undefined): string | undefined {
  if (entry?.kind === 'website') return entry.id;
  return entry?.kind === 'remote' && entry.device === phoneDevice() ? entry.tab : undefined;
}

/** From anywhere: the phone's sheet, or the person's pane with the field ready, on a blank tab where the shown one can't take a job. */
export function openMoonwalk(): void {
  if (moonOnPhone()) { openMoonSheet(); return; }
  openSurface(GLOBAL_SPACE, moonTabOf(shownEntry(GLOBAL_SPACE)) === undefined);
  openMoon(GLOBAL_SPACE);
}

/** The space that holds a job's tab, and with it the one surface the person's own job shows in. */
export function moonHome(job: MoonwalkJob | undefined): string {
  return browserPages.value.find((page) => page.id === job?.tab)?.space ?? GLOBAL_SPACE;
}

/** Shows the tab a job works in: here its own, on the phone the PC's. A job on this phone's apps has none: its sheet. */
export function showMoonTab(job: MoonwalkJob): void {
  if (onThisPhone(job)) { openMoonSheet(); return; }
  moonSheetOpen.value = false;
  const there = tabsOf(GLOBAL_SPACE).find((entry) => entry.kind === 'remote' && entry.tab === job.tab);
  if (there) { selectPage(there.id, GLOBAL_SPACE); openSurface(GLOBAL_SPACE, false); }
  else if (job.tab && browserPages.peek().some((page) => page.id === job.tab)) switchToTab(job.tab);
  else openSurface(GLOBAL_SPACE, false); // no tab yet, or it was closed: its answer stands in the person's pane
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

/** Starts a job: in `tab`, on this `phone`, or in a tab of its own. */
export function startMoonwalk(job: string, where: Omit<MoonwalkStart, 'job'> = {}): Promise<boolean> {
  return sent(() => rpc.call('moonwalk.start', { job, ...where }), 'Moonwalk could not start');
}

export function stopMoonwalk(id: string): Promise<boolean> {
  return sent(() => rpc.call('moonwalk.stop', { id }), 'Moonwalk could not be stopped');
}

export function clearMoonwalk(): Promise<void> {
  return live.send(() => rpc.call('moonwalk.clear'), 'That could not be cleared');
}
