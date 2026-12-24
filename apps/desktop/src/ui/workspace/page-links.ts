// Where a link of a view from <data>/pages goes (wf.open, wf.openChat, wf.openTask): an address of this app ('#/chat/<id>',
// '#/tasks/<id>' …) opens in the main zone, through the same doors as every other surface; any other link is a website and
// opens as a tab beside the page. What cannot be opened is said to the page, never swallowed: a button that does nothing
// leaves whoever built it guessing (24.12.2026).
// Owns: that choice and its messages. Never: parses an address (lib/router.ts) or answers for a chat's mini-tool (blocks/app-tools.ts).

import { appAddress, navigate, type Route } from '../lib/router.ts';
import { ensureConversation } from '../lib/store.ts';
import { canOpenChat, openTask } from '../tasks/jump.ts';
import { fetchTask } from '../tasks/task-cache.ts';
import { fullView } from './full-view.ts';
import { openWebsite } from './pages.ts';

/** Opens a page's link; `space` is the area the page is in. Rejects with why it could not. */
export async function openFromPage(url: string, space: string): Promise<void> {
  const to = appAddress(url);
  if (!to) { await openWebsite(url, { space }); return; }
  const show = await doorOf(to);
  if (fullView.peek() === space) fullView.value = null; // the page covers the main zone: what it opens would stay hidden under it
  show();
}

/** The step that shows `to`, once it is known that there is something to show. */
async function doorOf(to: Route): Promise<() => void> {
  if (to.view === 'tasks' && to.task) return taskDoor(to.task);
  const id = to.view === 'chat' ? to.id : to.view === 'meeting' ? to.chat : to.view === 'calls' ? to.chat ?? to.settings : undefined;
  if (!id) return () => navigate(to);
  const chat = await ensureConversation(id);
  if (chat?.task) return taskDoor(id); // a task's room opens as its task
  if (!chat || !canOpenChat(id)) throw new Error(`There is no chat ${id} that this window can open.`);
  return () => navigate(to);
}

async function taskDoor(id: string): Promise<() => void> {
  if (!(await fetchTask(id))) throw new Error(`There is no task ${id} that this window can open.`);
  return () => openTask(id);
}
