// 29.12.2026 (Stanislaus: "there is simply one button in a chat, and with it you cancel all work of all AIs"): one quiet line right
// above the composer, so it never scrolls away: who works among the chat's agents and everyone under them, on any device, and one
// Stop for all of it (messages.stop, runtime/agents/team-stop.ts). Nobody works: no line. After a Stop it says that they are stopped
// and that writing lets them go on, and names a device that did not stop. A colleague of a shared chat sees and stops only what runs
// in this chat. One job's own Stop is in the opened job (StopRun.tsx).
// Owns: that line and its button. Never: its words (chat-stop.ts), or which agents a Stop reaches on the runtime's side.

import { signal } from '@preact/signals';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { stoppedNow } from '../../shared/model/org.ts';
import { teamOf } from '../../shared/model/org-chain.ts';
import { useDevices } from '../lib/devices.ts';
import { rpc } from '../lib/rpc.ts';
import { can, session } from '../lib/session.ts';
import { activity, agentMap, agentName, agents } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { Icon } from '../lib/ui.tsx';
import { runsIn } from '../lib/working.ts';
import { stopRow, type Press } from './chat-stop.ts';
import { AGAIN_MS } from './StopRun.tsx';

/** chat id → the last Stop pressed there on this device. */
const presses = signal<ReadonlyMap<string, Press>>(new Map());
const setPress = (chatId: string, press: Press | undefined) => {
  const next = new Map(presses.peek());
  if (press) next.set(chatId, press); else next.delete(chatId);
  presses.value = next;
};

export function ChatStop(props: { chat: Pick<ConversationSummary, 'id' | 'members'> }) {
  const chatId = props.chat.id;
  const devices = useDevices();
  const members = props.chat.members.filter((member) => member.kind === 'agent' && member.leftAt === undefined && agentMap.value.has(member.memberId)).map((member) => member.memberId);
  const here = runsIn(chatId);
  const team = session.value?.kind === 'person' ? [] : teamOf(agents.value, members);
  const place = new Map(team.map((id, index) => [id, index]));
  const runs = [...new Set([...here, ...activity.value.filter((run) => place.has(run.agentId))])]
    .sort((a, b) => (place.get(a.agentId) ?? place.size) - (place.get(b.agentId) ?? place.size));
  const row = stopRow({
    runs, members, press: presses.value.get(chatId), name: agentName,
    stopped: members.filter((id) => stoppedNow(agentMap.value.get(id)!)),
    device: (id) => devices.find((device) => device.id === id)?.name,
  });
  if (!row) return null;
  const stop = async () => {
    const press: Press = { runs: new Set(runs.map((run) => run.runId)), busy: true, offline: [] };
    setPress(chatId, press);
    try {
      const { offline = [] } = await rpc.call('messages.stop', { conversationId: chatId });
      setPress(chatId, { ...press, offline });
      setTimeout(() => { const now = presses.peek().get(chatId); if (now?.runs === press.runs) setPress(chatId, { ...now, busy: false }); }, AGAIN_MS);
    } catch (error) { setPress(chatId, undefined); toastError(error, 'Could not stop'); }
  };
  const label = row.all ? 'Stop all' : 'Stop';
  return (
    <div class="chat-stop" data-state={row.state}>
      {row.state === 'works' ? <i class="work-dot" aria-hidden="true" /> : null}
      <span class="chat-stop-words" role={row.state === 'works' ? undefined : 'status'}>{row.words}</span>
      {row.state !== 'stopped' && can('messages.stop') && (
        <button type="button" class="button secondary small" disabled={row.state === 'stopping'} title="Ends all work of this chat's agents and everyone under them, on every device" onClick={() => void stop()}>
          <Icon name="stop-circle" size={16} /><span>{label}</span>
        </button>
      )}
    </div>
  );
}
