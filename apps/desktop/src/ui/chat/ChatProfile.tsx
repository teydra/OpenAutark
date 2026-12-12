// Owns: The 1:1 profile frame and keyboard dismissal. Never: loads chat messages.

import { useEffect, useRef } from 'preact/hooks';
import type { Member } from '../../shared/model/chat.ts';
import { Profile } from '../team/Profile.tsx';
import { useAgent } from '../team/AgentView.tsx';
import { profileWords } from '../team/profile-words.ts';
import { isMobile } from '../lib/store.ts';
import { EmptyState, IconButton, Spinner } from '../lib/ui.tsx';
import { backLayerOpen } from '../lib/back-layers.ts';

type Props = { partner: Member; conversationId: string; onClose: () => void };

function AgentChatProfile(props: Props) {
  const { agent, missing } = useAgent(props.partner.memberId);
  const words = profileWords();
  if (!agent) {
    return <>
      <div class={`profile-top${isMobile.value ? ' phone' : ''}`}>
        <IconButton icon={isMobile.value ? 'arrow-left' : 'x'} label={isMobile.value ? words.back : words.close} onClick={props.onClose} />
      </div>
      {missing ? <EmptyState>This agent no longer exists.</EmptyState> : <Spinner />}
    </>;
  }
  return <Profile member={{ kind: 'agent', agent }} conversationId={props.conversationId} onClose={props.onClose} />;
}

export function ChatProfile(props: Props) {
  const phone = isMobile.value;
  const frame = useRef<HTMLElement>(null);
  const close = useRef(props.onClose);
  close.current = props.onClose;
  useEffect(() => {
    const opener = document.activeElement;
    if (phone) frame.current?.querySelector('button')?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || backLayerOpen()) return;
      event.preventDefault();
      close.current();
    };
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('keydown', escape);
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [phone]);
  return (
    <aside ref={frame} class={`chat-profile${phone ? ' phone' : ''}`} aria-label={profileWords().profile}>
      {props.partner.kind === 'agent' ? <AgentChatProfile {...props} /> :
        <Profile member={{ kind: 'person', id: props.partner.memberId }} conversationId={props.conversationId} onClose={props.onClose} />}
    </aside>
  );
}
