// A chat's face as the caller sees it (B-050 K2/K9): a custom image or emoji, else its partner (an agent
// square, a person round – AgentAvatar), else the initials of its title. The names, the partner and the
// second line are lib/chat-naming.ts (plain data; re-exported here for the views that draw a face too). Its working ring:
// a running run works for the chat (lib/working.ts).
// 04.12.2026: a task's room is its task's chat – its second line is the task's state (tasks/waiting.ts roomLine: "Yours ·
// from Mara", "Waiting on Ben since 10:14", "Done 09:12"), not its members.
// Owns: the chat's picture and the second line a header shows. Never: stores or derives stored titles (the runtime does).

import type { ConversationSummary } from '../../shared/model/chat.ts';
import { askFor, waitsForYou } from '../tasks/asks.ts';
import { roomLine } from '../tasks/waiting.ts';
import { AgentAvatar, Avatar } from './avatar.tsx';
import { chatPartner, chatTitle, chatSubtitle as membersLine } from './chat-naming.ts';
import { dayZone } from './day-store.ts';
import { agentName, messagesFor } from './store.ts';
import { modelLimitLine } from '../chat/model-limit.ts';
import { taskViews } from './task-map.ts';
import { heldTask, runsIn } from './working.ts';

export { chatPartner, chatTitle, chatTopic, memberName, partnerPage } from './chat-naming.ts';

/** The header's resting line: a task room's task state, else the chat's members (chat-naming.ts). */
export function chatSubtitle(chat: ConversationSummary): string {
  const task = chat.task ? taskViews.value.get(chat.id) : undefined;
  // A pending permission ask is the task's current state: it wins over an old model-limit failure (#478 merged with the model-limit line).
  const asking = task !== undefined && askFor(task.id) !== undefined;
  if (task) {
    // A newer question or answer makes the old failure history, not the current task state.
    const limit = modelLimitLine(task, messagesFor(chat.id).value.findLast((message) => message.kind === 'text' && !message.silent), asking);
    if (limit) return limit;
  }
  return task ? roomLine(task, agentName, Date.now(), dayZone.value, heldTask(task), asking && waitsForYou()) : membersLine(chat);
}

/** The chat's picture: custom image or emoji, else its partner's avatar, else its title's initials; with `onClick` a button. */
export function ChatFace(props: { chat: ConversationSummary; size?: number; onClick?: (event: MouseEvent) => void }) {
  const { chat } = props;
  const working = runsIn(chat.id).length > 0;
  const image = chat.settings.image;
  if (image) {
    const isFile = /^[0-9a-f]{64}$/.test(image);
    return <Avatar name={chatTitle(chat)} avatar={isFile ? { kind: 'image', value: image } : { kind: 'emoji', value: image }} seed={chat.id} size={props.size} working={working} onClick={props.onClick} />;
  }
  const partner = chatPartner(chat);
  if (partner) return <AgentAvatar agentId={partner.memberId} size={props.size} working={working} onClick={props.onClick} />;
  return <Avatar name={chatTitle(chat)} seed={chat.id} size={props.size} working={working} onClick={props.onClick} />;
}
