// B-081: where a pin from the browser's Pin button goes (shared/model/page-pick.ts pickText) – where the person's words
// go: the chat of the tab's chat area, else a chat that talks on this device (the open one first), else the open chat.
// In a voice conversation it is a line of the call (addToCall: the agent's live voice answers it like speech); in a
// realtime call a typed line of the chat (the session takes typed lines as context); otherwise it is appended to that
// chat's draft on a line of its own, the keyboard staying where it is. With no chat, a short notice says so.
// Owns: that routing. Never: reads the page, or sends anything but the pin's lines.

import { newId } from '../../shared/ids.ts';
import { pickText, type PagePick } from '../../shared/model/page-pick.ts';
import { realtimeChat, realtimeTarget } from '../chat/call/realtime-call.ts';
import { draftFor, updateDraft } from '../chat/composer/draft.ts';
import { addToCall } from '../chat/composer/voice.ts';
import { chatTarget, checkChatTarget, type ChatTarget } from '../lib/chat-target.ts';
import { localAuthor } from '../lib/draft-author.ts';
import { rpc } from '../lib/rpc.ts';
import { voiceSessions } from '../lib/shell-state.ts';
import { shownConversationId } from '../lib/store.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { browserPages } from './pages.ts';
import { sameArea } from './pin-area.ts';
import { withLine } from './send-page.ts';

/** What talks on this device and which chat is open. */
export interface PinState { open?: string | null; talking: readonly string[]; realtime?: string | null }
export interface PinRoute { chatId: string; via: 'call' | 'realtime' | 'draft' }

/** The chat a pin from a tab of `tab.space` goes to and how (pure); null without any chat. */
export function pinTarget(tab: { space?: string }, state: PinState): PinRoute | null {
  const area = tab.space?.startsWith('chat:') ? tab.space.slice('chat:'.length) : undefined;
  const live = [...state.talking, ...(state.realtime ? [state.realtime] : [])];
  const chatId = area || (state.open && live.includes(state.open) ? state.open : live[0]) || state.open;
  if (!chatId) return null;
  return { chatId, via: state.realtime === chatId ? 'realtime' : state.talking.includes(chatId) ? 'call' : 'draft' };
}

interface Destination { target: ChatTarget; author: string; space: string; via: PinRoute['via'] }
const armed = new Map<string, Destination>();
const changed = () => new Error('Open the page again in the chat you want to pin into.');

function destination(tabId: string): Destination | undefined {
  const page = browserPages.peek().find((tab) => tab.id === tabId);
  if (!page) throw changed();
  const voices = voiceSessions.peek();
  const route = pinTarget(page, { open: shownConversationId.peek(), talking: voices.map((chat) => chat.conversationId), realtime: realtimeChat.peek() });
  if (!route) return;
  const author = localAuthor();
  const target = chatTarget(route.chatId);
  if (!author || !target || !sameArea(tabId, page.space, author, target.chatRef)) throw changed();
  if (route.via === 'realtime') {
    const live = realtimeTarget();
    if (live?.author !== author || live.chatRef !== target.chatRef || live.conversationId !== route.chatId) throw changed();
  }
  if (route.via === 'call' && voices.find((voice) => voice.conversationId === route.chatId)?.chatRef !== target.chatRef) throw changed();
  return { target, author, space: page.space, via: route.via };
}

/** Bind at the button, before main enables the picker. It can return several pins. */
export function armPin(tabId: string, on: boolean): boolean {
  armed.delete(tabId);
  for (const id of armed.keys()) if (!browserPages.peek().some((page) => page.id === id)) armed.delete(id);
  if (!on) return true;
  try {
    const to = destination(tabId);
    if (!to) { pushToast({ title: 'Open a chat to pin into', tone: 'info' }); return false; }
    armed.set(tabId, to);
    return true;
  } catch (error) { toastError(error, 'Pin unavailable'); return false; }
}

/** A late event must not follow a change of tab, chat, call or author. */
export function pinToChat(tabId: string, pick: PagePick): void {
  try {
    if (!browserPages.peek().some((tab) => tab.id === tabId && tab.picking)) throw changed();
    const to = armed.get(tabId);
    const now = destination(tabId);
    if (!to || !now || pick.tab !== tabId || now.author !== to.author || now.space !== to.space || now.via !== to.via
      || now.target.chatRef !== to.target.chatRef || now.target.conversationId !== to.target.conversationId) throw changed();
    const text = pickText(pick);
    const { conversationId, chatRef } = to.target;
    if (to.via === 'draft') {
      const draft = draftFor(conversationId).peek();
      updateDraft(conversationId, { text: withLine(draft.text.replace(/[ \t]+$/, ''), text) });
      return;
    }
    checkChatTarget(to.target);
    if (to.via === 'call') {
      if (!addToCall(conversationId, text, chatRef)) throw changed();
      return;
    }
    void rpc.call('messages.send', { conversationId, chatRef, body: text, clientId: newId('msg') }).catch((error: unknown) => toastError(error, 'Pin not sent'));
  } catch (error) { armed.delete(tabId); toastError(error, 'Pin not sent'); }
}
