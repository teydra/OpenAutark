// The Team person route uses the same profile body as a chat; the existing admin menu stays here.
// Owns: The Team person route and admin menu. Never: creates a chat.
import { useEffect } from 'preact/hooks';
import { EmptyState, Spinner } from '../lib/ui.tsx';
import { Header, backCell } from '../lib/header.tsx';
import { useContextMenu } from '../lib/context-menu.tsx';
import { agentName, isMobile, loaded } from '../lib/store.ts';
import { peopleMap } from '../lib/people.ts';
import { back } from '../lib/router.ts';
import { can } from '../lib/session.ts';
import { ensureSpaces } from './org-state.ts';
import { personMenu } from './menus.ts';
import { PersonDialogs } from './person-dialogs.tsx';
import { TitleMenu } from './TitleMenu.tsx';
import { phoneFeedbackCells } from '../feedback/cell.tsx';
import { Profile } from './Profile.tsx';

export function PersonView({ personId }: { personId: string }) {
  useEffect(() => { ensureSpaces(); }, []);
  const person = peopleMap.value.get(personId);
  const menu = useContextMenu(() => person ? personMenu(person) : []);
  const name = agentName(personId);
  const waiting = !person && (!loaded.value || (can('people.list') && !peopleMap.value.size));
  const lead = isMobile.value ? backCell(back) : undefined;
  return (
    <div class="team-view person-view">
      <Header zone="main" class="person-header" lead={lead} title={person ? <TitleMenu name={name} sections={() => personMenu(person)} /> : name} cells={phoneFeedbackCells()} />
      <div class="agent-scroll">
        <div class="agent-column" {...menu}>
          {!person && (waiting || can('people.list')) ? (waiting ? <Spinner /> : <EmptyState>This person is not in the organisation.</EmptyState>)
            : <Profile key={personId} member={{ kind: 'person', id: personId }} />}
        </div>
      </div>
      {isMobile.value && <PersonDialogs />}
    </div>
  );
}
