// 29.12.2026 (Stanislaus: "there is simply one button in a chat, and with it you cancel all work of all AIs"): the one Stop of a chat,
// a round sign at the end of the small piece above the composer (WorkView.tsx), so it never scrolls away. It ends all work of the
// chat's agents and everyone under them, on every device (messages.stop, runtime/agents/team-stop.ts). After a Stop the piece says
// that they are stopped and that writing lets them go on, and names a device that did not stop. A colleague of a shared chat sees and
// stops only what runs in this chat. One job's own Stop is in the opened job (StopRun.tsx).
// Owns: what the Stop stands at here, and its button. Never: its words (chat-stop.ts), or which agents a Stop reaches on the runtime's side.

import { signal } from '@preact/signals';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import type { AgentActivity } from '../../shared/model/runs.ts';
import { stoppedNow } from '../../shared/model/org.ts';
import { teamOf } from '../../shared/model/org-chain.ts';
import { useDevices } from '../lib/devices.ts';
import { rpc } from '../lib/rpc.ts';
import { can, session } from '../lib/session.ts';
import { activity, agentMap, agentName, agents } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { stopRow, type Press, type StopRow } from './chat-stop.ts';
import { AGAIN_MS } from './StopRun.tsx';

/** chat id → the last Stop pressed there on this device. */
const presses = signal<ReadonlyMap<string, Press>>(new Map());
const setPress = (chatId: string, press: Press | undefined) => {
  const next = new Map(presses.peek());
  if (press) next.set(chatId, press); else next.delete(chatId);
  presses.value = next;
};

export interface ChatStopState {
  row: StopRow;
  /** Everything a Stop here reaches; the chat's own agents first. */
  runs: AgentActivity[];
  stop: () => Promise<void>;
}

/** `here`: the runs of this chat itself. */
export function useChatStop(chat: Pick<ConversationSummary, 'id' | 'members'>, here: readonly AgentActivity[]): ChatStopState {
  const chatId = chat.id;
  const devices = useDevices();
  const members = chat.members.filter((member) => member.kind === 'agent' && member.leftAt === undefined && agentMap.value.has(member.memberId)).map((member) => member.memberId);
  const team = session.value?.kind === 'person' ? [] : teamOf(agents.value, members);
  const place = new Map(team.map((id, index) => [id, index]));
  const runs = [...new Set([...here, ...activity.value.filter((run) => place.has(run.agentId))])]
    .sort((a, b) => (place.get(a.agentId) ?? place.size) - (place.get(b.agentId) ?? place.size));
  const row = stopRow({
    runs, members, press: presses.value.get(chatId), name: agentName,
    stopped: members.filter((id) => stoppedNow(agentMap.value.get(id)!)),
    device: (id) => devices.find((device) => device.id === id)?.name,
  });
  const stop = async () => {
    const press: Press = { runs: new Set(runs.map((run) => run.runId)), busy: true, offline: [] };
    setPress(chatId, press);
    try {
      const { offline = [] } = await rpc.call('messages.stop', { conversationId: chatId });
      setPress(chatId, { ...press, offline });
      setTimeout(() => { const now = presses.peek().get(chatId); if (now?.runs === press.runs) setPress(chatId, { ...now, busy: false }); }, AGAIN_MS);
    } catch (error) { setPress(chatId, undefined); toastError(error, 'Could not stop'); }
  };
  return { row, runs, stop };
}

/** The round sign. Whoever pressed it with the keyboard goes on in the composer; a tap opens no keyboard. */
export function StopSign(props: { row: NonNullable<StopRow>; stop: () => Promise<void> }) {
  const { row, stop } = props;
  if (row.state === 'stopped' || !can('messages.stop')) return null;
  return (
    <button type="button" class="work-stop" disabled={row.state === 'stopping'} aria-label={row.all ? 'Stop all' : 'Stop'}
      title="Stop: ends all work of this chat's agents and everyone under them, on every device" onClick={(event) => {
        const button = event.currentTarget;
        if (button.matches(':focus-visible')) button.closest('.chat-column')?.querySelector<HTMLElement>('.composer-input')?.focus();
        void stop; // BREAK a: the press does nothing
      }}><i aria-hidden="true" /></button>
  );
}
