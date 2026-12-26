// What plugins.mjs reads off the phone's page: a dashboard's own text, and whether everything one taps fits the screen.
// Owns: reading. Never: taps, or what must hold (plugins.mjs).

/** The text inside the dashboard's frame. Its sandbox gives it an origin of its own, so the page around it cannot read it; DevTools can. */
export async function inFrame(page) {
  const { frameTree } = await page.ask('Page.getFrameTree');
  const inner = (frameTree.childFrames ?? []).map((child) => child.frame.id);
  for (const frameId of inner) {
    const { executionContextId: contextId } = await page.ask('Page.createIsolatedWorld', { frameId });
    const { result } = await page.ask('Runtime.evaluate', { expression: 'document.body?.innerText ?? ""', contextId, returnByValue: true });
    if (result.value) return result.value;
  }
  // a frame in a process of its own is no child in that tree: it is reached through a session of its own
  const { targetInfos } = await page.ask('Target.getTargets');
  const frame = targetInfos.find((one) => one.type === 'iframe');
  if (!frame) return '';
  const { sessionId } = await page.ask('Target.attachToTarget', { targetId: frame.targetId, flatten: false });
  try { return await through(page, sessionId, 'document.body?.innerText ?? ""'); } finally { await page.ask('Target.detachFromTarget', { sessionId }).catch(() => undefined); }
}

function through(page, sessionId, expression) {
  return new Promise((resolve, reject) => {
    const ends = () => { clearTimeout(late); page.socket.removeEventListener('message', hears); };
    const late = setTimeout(() => { ends(); reject(new Error('the frame gave no answer within 10 s')); }, 10_000);
    const hears = ({ data }) => {
      const { method, params } = JSON.parse(data);
      if (method !== 'Target.receivedMessageFromTarget' || params.sessionId !== sessionId) return;
      const answer = JSON.parse(params.message);
      if (answer.id !== 1) return;
      ends();
      if (answer.error) reject(new Error(answer.error.message)); else resolve(answer.result.result.value);
    };
    page.socket.addEventListener('message', hears);
    page.ask('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }) }).catch((error) => { ends(); reject(error); });
  });
}

/** Run in the page: how much wider than the screen it is, and everything one taps with its place. While a dialog is open only what is in it
 *  counts, since the rest lies behind it. A radio or a tick is as large as the label around it. */
export const measured = `(() => {
  const dialog = [...document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]')].filter((el) => el.getClientRects().length).at(-1);
  const wide = document.documentElement.clientWidth, all = [], seen = new Set();
  for (const found of (dialog ?? document).querySelectorAll('button, [role="switch"], [role="combobox"], [role="tab"], select, input, summary')) {
    if (found.type === 'hidden' || found.disabled) continue;
    const el = ['radio', 'checkbox'].includes(found.type) ? found.closest('label') ?? found : found;
    if (seen.has(el) || !el.getClientRects().length || getComputedStyle(el).visibility === 'hidden') continue;
    seen.add(el);
    const box = el.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) continue; // for screen readers only
    // a finger also hits what a ::before or ::after of it lays around it
    let height = box.height;
    for (const part of ['::before', '::after']) {
      const more = getComputedStyle(el, part);
      if (more.content !== 'none' && more.position === 'absolute' && parseFloat(more.height) > height) height = parseFloat(more.height);
    }
    let strip = el.parentElement;
    while (strip && !(strip.scrollWidth > strip.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(strip).overflowX))) strip = strip.parentElement;
    const name = (found.getAttribute('aria-label') || el.innerText || found.placeholder || el.className || el.tagName).trim().replace(/\\s+/g, ' ').slice(0, 60);
    const style = getComputedStyle(el);
    all.push({ name, height: Math.round(height), width: Math.round(box.width), left: Math.round(box.left), right: Math.round(box.right),
      inStrip: Boolean(strip), cut: el.scrollWidth > el.clientWidth + 1 && style.overflowX !== 'visible' && found.tagName !== 'INPUT' });
  }
  const told = (one) => one.name + ' (' + one.left + ' to ' + one.right + ' of ' + wide + ')';
  return {
    sideways: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - wide, count: all.length,
    lowest: all.length ? Math.min(...all.map((one) => one.height)) : 0,
    outside: all.filter((one) => !one.inStrip && (one.left < -1 || one.right > wide + 1)).map(told),
    cut: all.filter((one) => one.cut).map(told),
    small: all.map(({ name, height, width }) => ({ name, height, width })),
  };
})()`;

/** What is lower than a finger needs, about 40 px. */
export const tooSmall = ({ small }, least = 38) => small.filter((one) => one.height < least).map((one) => `${one.name} (${one.width} × ${one.height})`);
