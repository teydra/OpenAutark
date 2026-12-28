// Owns: starting a private display and selecting its live stream. Never: reads a frame or opens a camera.
import { picturesOf } from '../pictures.ts';
import type { DirectOrder } from './direct-order.ts';
import type { CallLive, LiveEntry } from './hub.ts';
import { focusVideo, sharedFeed, watchFeed } from './voice-focus.ts';

export async function directScreen(hub: CallLive, entry: LiveEntry, agentId: string,
  order: Extract<DirectOrder, { kind: 'look' | 'share' }>, device: string, current: () => boolean): Promise<boolean> {
  const s = hub.services();
  const { callId, conversationId, voiceFocus } = entry.state;
  const session = entry.session!;
  if (order.kind === 'look') {
    // A question isn't permission to start (or restart) screen sharing.
    if (voiceFocus?.tile?.kind === 'screen' && !order.phone) {
      session.tell('Answer from the current live screen only. If it is not visible, say so.');
      return true;
    }
    const active = sharedFeed(entry, device, 'screen', order.phone ? 'my' : undefined);
    if (!active || (order.phone && device === 'pc')) { session.tell('No unambiguous shared screen here. Ask which one to share.'); return false; }
    watchFeed(hub, entry, active);
    return true;
  }
  if (order.phone) {
    if (device === 'pc') { session.tell('Please call from the phone to share its screen.'); return false; }
    const active = sharedFeed(entry, device, 'screen', 'my');
    if (active) { watchFeed(hub, entry, active); return true; }
    session.tell('Android needs your confirmation to share the screen.');
    const revision = focusVideo(hub, entry);
    const off = hub.onChange((state) => {
      if (state.callId !== callId) return;
      const valid = current() && state.voiceFocus?.revision === revision;
      const share = valid && sharedFeed(entry, device, 'screen', 'my');
      if (valid && !share) return;
      off();
      clearTimeout(timer);
      if (share) watchFeed(hub, entry, share);
    });
    const timer = setTimeout(off, 30_000);
    s.bus.emit('calls.startPhoneScreen', { callId, device, revision });
    return true;
  }
  const pictures = picturesOf(s);
  if (!pictures) { session.tell('There is no PC display here.'); return false; }
  const pending = focusVideo(hub, entry);
  const active = () => current() && entry.state.voiceFocus?.revision === pending;
  const shown = await pictures.show({ callId, conversationId }, { id: agentId, name: hub.nameOf(entry, agentId) },
    { choice: { screen: order.display } }, entry.state.media.holder, active);
  if (!active()) return false;
  if (!shown.linked.length) {
    pictures.look(callId, agentId);
    session.tell('No viewer connected. Screen sharing stopped.');
    return false;
  }
  const revision = focusVideo(hub, entry, { name: 'Screen', kind: 'screen', from: 'picture', pictureAgent: agentId });
  pictures.onEnd(callId, agentId, () => {
    if (!entry.closing && entry.state.voiceFocus?.revision === revision) focusVideo(hub, entry);
  });
  session.tell('PC screen sharing started. Use only its new live video. If not visible, say so.');
  return true;
}
