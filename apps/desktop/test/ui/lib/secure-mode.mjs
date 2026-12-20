// Secure mode for a window test, switched the way the person does it (Settings › Security: Edit, "Yes, change it",
// Secure), and the wait that belongs to it. The switch first posts the app's line to the Manager's first chat
// (ui/onboarding/security-mode.ts), and the Manager answers it in a turn of that chat. A line the test sends while that
// turn still runs joins it mid-turn ("New lines while I work"): its step is then held in that turn – in the Manager's
// 1:1, with no task – and not in the chat or task the test asked in (CI 20.12.2026: secure-waiting and approval window
// tests, on main as on a branch). So this returns once that turn has ended and no other turn of the Manager runs.
// Owns: that switch and that wait. Never: starts the app, connects, or sends a line of its own (the test does).

const LINE = /^Automatic message from the app, not typed by me: I switched this company to Secure mode\./;
const BUSY = new Set(['queued', 'running']);

/** Secure mode on in Settings › Security, once the Manager has answered the app's line about it; returns the Manager. */
export async function switchToSecure({ page, rpc, until }) {
  await page.evaluate(() => { location.hash = '#/settings/security'; });
  const mode = page.locator('.sec-mode');
  await mode.waitFor({ timeout: 15_000 });
  await mode.locator('button:not([role="radio"])').click(); // Edit
  await mode.locator('button:not([role="radio"])', { hasText: 'Yes' }).click(); // "Yes, change it"
  await mode.getByRole('radio', { name: 'Secure' }).click();
  await until(async () => (await rpc.call('settings.get')).security?.mode === 'secure', 'Secure mode is on');

  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  let told;
  await until(async () => (told = await lineChat(rpc)) !== undefined, 'the app told the Manager');
  await until(async () => {
    const runs = await rpc.call('agents.runs', { id: manager.id, limit: 20 });
    return runs.some((run) => run.conversationId === told && !BUSY.has(run.status)) && !runs.some((run) => BUSY.has(run.status));
  }, 'the Manager answered the app\'s line');
  return manager;
}

/** The chat that holds the app's Secure-mode line, if it is there yet. */
async function lineChat(rpc) {
  for (const chat of await rpc.call('chats.list')) {
    const lines = await rpc.call('messages.list', { conversationId: chat.id, limit: 20 });
    if (lines.some((line) => LINE.test(line.body ?? ''))) return chat.id;
  }
  return undefined;
}
