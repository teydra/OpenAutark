// The renderer no longer offers manual topic/group creation. Keep the boundary narrow:
// meetings still need a room, agents their tool, and direct callers their existing 1:1.
// The desktop and phone window tests cover the rendered Chats list and command palette.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const source = (path: string) => readFileSync(new URL('../../../src/' + path, import.meta.url), 'utf8');

test('manual chat commands are absent even for a session allowed to create rooms', () => {
  for (const path of [
    'chat/ChatList.tsx', 'chat/details/Members.tsx', 'chat/direct.ts', 'shell/CommandPalette.tsx',
    'shell/Shell.tsx', 'team/menus.ts', 'team/Profile.tsx', 'team/AgentView.tsx', 'team/PersonView.tsx',
  ]) {
    assert.doesNotMatch(source('ui/' + path), /New chat|Start a group with them|newChatOpen|mod\+n|['"]chats\.create['"]/, path);
  }
  assert.match(source('ui/chat/details/Members.tsx'), /!chat\.settings\.direct && <AddMember/);
});

test('direct chats, setup and meeting creation remain separate from manual commands', () => {
  for (const path of ['ui/chat/direct.ts', 'ui/team/set-up-with-ai.ts', 'ui/onboarding/security-mode.ts', 'main/float-bar.ts']) {
    assert.match(source(path), /rpc\.call\('chats\.direct'/, path);
  }
  assert.match(source('ui/onboarding/first-run.ts'), /rpc\.call\('onboarding\.start'/);
  const meetings = source('ui/calls/CallsPage.tsx');
  assert.match(meetings, /newMeeting\.value = \{ access: group\.access \}/);
  assert.match(meetings, /<NewMeeting \/>/);
  const form = source('ui/meeting/NewMeeting.tsx');
  assert.match(form, /useState<MeetingAccess>\(given\?\.access \?\? 'company'\)/); // a new meeting is for everyone unless chosen otherwise
  assert.match(form, /rpc\.call\('chats\.create'/);
  assert.match(source('runtime/tools/builtin/chat-rooms.ts'), /name: 'chat\.open'[\s\S]*room: \{ type: 'boolean'/, 'an agent opens a voice room too');
});
