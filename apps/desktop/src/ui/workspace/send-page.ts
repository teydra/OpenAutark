// "Send page to chat" (the page's right-click menu, main/workspace-page-menu.ts; “Add page to message” in the pane menu): the page's address
// goes into the open chat's message field and a picture of the visible page (main's capture) is
// attached to it – the person sends the message. Without a picture the address goes alone. Mark a region
// (RegionDialog.tsx) and Comment at (VideoView.tsx) put their part into the message field through the same steps; a pin
// (pin.ts) uses withLine.
// Owns: that hand-over. Never: sends a message or reads the page beyond its picture.

import { draftFor, updateDraft } from '../chat/composer/draft.ts';
import { chatUploadGuard, recordKey } from '../chat/composer/record-take.ts';
import { base64Bytes } from '../lib/base64.ts';
import { uploadFile } from '../lib/files.ts';
import { bridge } from '../lib/platform.ts';
import { shownConversationId } from '../lib/store.ts';
import { pushToast } from '../lib/toasts.ts';
import { hostOf } from './browser-model.ts';
import { browserPages } from './pages.ts';

const jpeg = (dataUrl: string): Blob => new Blob([base64Bytes(dataUrl.slice(dataUrl.indexOf(',') + 1))], { type: 'image/jpeg' });

/** Whose message field it is, asked before the first await; the check it gives refuses once another person is here: their field takes nothing of this. */
function fieldOf(chatId: string): () => void {
  const author = recordKey(chatId);
  return () => { if (recordKey(chatId) !== author) throw new Error('The active user changed. Nothing was added to the message.'); };
}

/** The page of tab `id` into the open chat's message field. */
export async function sendPageToChat(id: string): Promise<void> {
  const page = browserPages.peek().find((item) => item.id === id);
  const chatId = shownConversationId.peek();
  if (!page?.url) return;
  if (!chatId) { pushToast({ title: 'Open a chat to send the page to', tone: 'info' }); return; }
  const stillTheirs = fieldOf(chatId);
  let attachment;
  try {
    const beforeCall = chatUploadGuard(chatId);
    const shot = await bridge!.workspaceBrowser!.capture(id);
    attachment = await uploadFile(jpeg(shot.dataUrl), `${hostOf(page.url) || 'page'}.jpg`, { conversationId: chatId, beforeCall });
  } catch { /* the address alone */ }
  stillTheirs();
  const draft = draftFor(chatId).peek();
  updateDraft(chatId, { text: withLine(draft.text, page.url), attachments: attachment ? [...draft.attachments, attachment] : draft.attachments });
  focusComposer();
}

/** The draft's text with `line` added: alone, after trailing whitespace, else on a new line; the caret goes behind it. */
export function withLine(text: string, line: string): string {
  return text ? `${text}${/\s$/.test(text) ? '' : '\n'}${line} ` : `${line} `;
}

/** The keyboard into the open chat's message field, behind its text. */
export function focusComposer(): void {
  requestAnimationFrame(() => {
    const input = document.querySelector<HTMLTextAreaElement>('.composer-input');
    if (!input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });
}

/** A picture into the message field of chat `chatId`, with the page's address when it has one. */
export async function putIntoDraft(chatId: string, picture: Blob, name: string, address?: string): Promise<void> {
  const stillTheirs = fieldOf(chatId);
  const attachment = await uploadFile(picture, name, { conversationId: chatId, beforeCall: chatUploadGuard(chatId) });
  stillTheirs();
  const draft = draftFor(chatId).peek();
  updateDraft(chatId, { text: address ? withLine(draft.text, address) : draft.text, attachments: [...draft.attachments, attachment] });
  focusComposer();
}
