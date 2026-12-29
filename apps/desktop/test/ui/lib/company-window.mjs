// A fresh demo profile has no My ID service to answer the first user question.
// For tests of an open company without their own runtime connection, finish setup
// in the isolated profile and wait for its desktop or narrow layout before navigating.
import { connect } from '../../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './runtime-info.mjs';

export async function showCompany(page, profile) {
  const info = await runtimeInfo(profile);
  const rpc = await connect(info.port, info.token, 'cli');
  try { await rpc.call('settings.update', { onboarding: { step: 'done' } }); }
  finally { rpc.close(); }
  await page.locator('.rail, .mobile-shell').waitFor();
}

// For tests of company setup itself, leave onboarding and the terms untouched.
// An isolated profile has no My ID service: answer as a PC with a company folder
// (no user home), before the renderer captures the port methods.
export const OFFLINE_MY_ID = `(() => {
  const post = MessagePort.prototype.postMessage;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const answers = {
    'myId.get': { is: 'in', waits: 'offline', companies: 1, devices: [{ key: 'k-here', name: 'This PC', kind: 'pc', here: true }], news: [] },
    'myId.companies': [],
    'myId.loads': { loads: [], waiting: [] },
  };
  MessagePort.prototype.postMessage = function (frame, ...rest) {
    const method = frame && typeof frame === 'object' ? frame.method : undefined;
    if (!Object.hasOwn(answers, method ?? '')) return post.call(this, frame, ...rest);
    setTimeout(() => dispatch.call(this, new MessageEvent('message', { data: { id: frame.id, result: answers[method] } })), 0);
  };
})();`;
