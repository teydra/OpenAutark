// "Send page to chat" (the page's right-click menu, main/workspace-page-menu.ts; “Add page to message” in the pane menu): the page's address
// goes into the open chat's message field and a picture of the visible page (main's capture) is
// attached to it – the person sends the message. Without a picture the address goes alone. Mark a region
// (RegionDialog.tsx) and Comment at (VideoView.tsx) put their part into the message field through the same steps; a pin
// (pin.ts) uses withLine.
// Owns: that hand-over. Never: sends a message or reads the page beyond its picture.

import { draftFor, draftTarget, updateDraft } from '../chat/composer/draft.ts';
import { chatUploadGuard, recordKey } from '../chat/composer/record-take.ts';
import { base64Bytes } from '../lib/base64.ts';
import { resolveChat, type ChatTarget } from '../lib/chat-target.ts';
import { pickedScope } from '../lib/local-file-store.ts';
import { uploadFile } from '../lib/files.ts';
import { bridge } from '../lib/platform.ts';
import { shownConversationId } from '../lib/store.ts';
import { pushToast } from '../lib/toasts.ts';
import { hostOf } from './browser-model.ts';
import { browserPages } from './pages.ts';

const jpeg = (dataUrl: string): Blob => new Blob([base64Bytes(dataUrl.slice(dataUrl.indexOf(',') + 1))], { type: 'image/jpeg' });

/** Bind before asking for the picture. The same field can have a new address by the time the person marks it. */
export function messageField(chatId: string): () => ChatTarget {
  const ref = draftTarget(chatId)?.chatRef, key = recordKey(chatId), scope = pickedScope();
  if (!ref || !key) throw new Error('Waiting for this chat to reconnect.');
  const field = draftFor(chatId);
  return () => {
    const target = resolveChat(ref);
    if (!target) throw new Error('Waiting for this chat to reconnect.');
    if (scope !== pickedScope() || recordKey(target.conversationId) !== key || draftFor(target.conversationId) !== field) {
      throw new Error('The active user changed. Nothing was added to the message.');
    }
    return target;
  };
}

/** The page of tab `id` into the open chat's message field. */
export async function sendPageToChat(id: string): Promise<void> {
  const page = browserPages.peek().find((item) => item.id === id);
  const chatId = shownConversationId.peek();
  if (!page?.url) return;
  if (!chatId) { pushToast({ title: 'Open a chat to send the page to', tone: 'info' }); return; }
  const field = messageField(chatId), address = page.url;
  let attachment;
  try {
    chatUploadGuard(chatId);
    const shot = await bridge!.workspaceBrowser!.capture(id);
    const target = field();
    const beforeCall = chatUploadGuard(target.conversationId);
    attachment = await uploadFile(jpeg(shot.dataUrl), `${hostOf(address) || 'page'}.jpg`, { ...target, beforeCall });
  } catch { /* the address alone */ }
  const { conversationId } = field();
  const draft = draftFor(conversationId).peek();
  updateDraft(conversationId, { text: withLine(draft.text, address), attachments: attachment ? [...draft.attachments, attachment] : draft.attachments });
  focusComposer(field);
}

/** The draft's text with `line` added: alone, after trailing whitespace, else on a new line; the caret goes behind it. */
export function withLine(text: string, line: string): string {
  return text ? `${text}${/\s$/.test(text) ? '' : '\n'}${line} ` : `${line} `;
}

/** The keyboard into the open chat's message field, behind its text. */
export function focusComposer(field?: () => ChatTarget): void {
  requestAnimationFrame(() => {
    try { if (field && field().conversationId !== shownConversationId.peek()) return; } catch { return; }
    const input = document.querySelector<HTMLTextAreaElement>('.composer-input');
    if (!input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });
}

/** A picture into the captured field, with the page's address when it has one. */
export async function putIntoDraft(into: string | (() => ChatTarget), picture: Blob, name: string, address?: string): Promise<void> {
  const field = typeof into === 'string' ? messageField(into) : into;
  const target = field();
  const beforeCall = chatUploadGuard(target.conversationId);
  const attachment = await uploadFile(picture, name, { ...target, beforeCall });
  beforeCall();
  const { conversationId } = field();
  const draft = draftFor(conversationId).peek();
  updateDraft(conversationId, { text: address ? withLine(draft.text, address) : draft.text, attachments: [...draft.attachments, attachment] });
  focusComposer(field);
}
