// The memory overview on Settings › Skills & memory: every entry of <data>/memory (knowledge.list, paged through) grouped by
// whose it is – Company, each branch, each agent, each chat, References – under human names, newest first, one row per entry
// (title, description line, day, author, pin). A filter field narrows by title and description; a click opens the entry's
// file in the pane's file tab, a right click offers the system's own app. Read again on knowledge.upserted/removed (bursts
// ask once) and after every reconnect (lib/use-load.ts). (The name MemoryTree stays for SkillsPage.)
// Owns: the grouping, the rows and which groups are open. Never: reads or changes a memory file (the file tab does).

import { useEffect, useMemo, useState } from 'preact/hooks';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { KnowledgeItem } from '../../shared/model/knowledge.ts';
import { AgentAvatar } from '../lib/avatar.tsx';
import { chatTitle } from '../lib/chat-naming.ts';
import { useContextMenu } from '../lib/context-menu.tsx';
import { dayMonth, fullDate, relativeDay } from '../lib/format.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { agentName, conversationMap, ensureConversation } from '../lib/store.ts';
import { Icon } from '../lib/ui.tsx';
import { useLoad } from '../lib/use-load.ts';
import { ensureSpaces, spaces } from '../team/org-state.ts';
import { openFileTab, pathMenu } from '../workspace/file-tabs.ts';
import { Note, Row } from './controls.tsx';
import { joined } from './open-file.ts';

const PAGE = 200;
const PAGES_MAX = 50; // 10,000 entries: the runtime walks no more than that either
/** The Company group stands open when it holds this few entries. */
const SMALL = 12;

interface Group { key: string; kind: 'company' | 'space' | 'agent' | 'chat' | 'reference'; id?: string; items: KnowledgeItem[]; newest: number }

const pathOf = (item: KnowledgeItem): string[] => item.id.split(':');
/** Folders between the place and the file, "pinned" left out: company/partner/x.md → "partner". */
function subFolder(item: KnowledgeItem): string {
  const parts = pathOf(item);
  const skip = item.scope === 'global' || !item.scopeId ? 1 : item.scope === 'website' || item.scope === 'app' || item.scope === 'mode' ? 1 : 2;
  return parts.slice(skip, -1).filter((part) => part !== 'pinned').join(' / ');
}

function groupOf(item: KnowledgeItem): Pick<Group, 'key' | 'kind' | 'id'> {
  const id = item.scopeId;
  if (item.scope === 'space' && id) return { key: `space:${id}`, kind: 'space', id };
  if (item.scope === 'agent' && id) return { key: `agent:${id}`, kind: 'agent', id };
  if (item.scope === 'conversation' && id) return { key: `chat:${id}`, kind: 'chat', id };
  if (item.scope === 'reference' && id) return { key: `reference:${id}`, kind: 'reference', id };
  return { key: 'company', kind: 'company' };
}

const ORDER = { company: 0, space: 1, agent: 2, chat: 3, reference: 4 } as const;

function groups(items: readonly KnowledgeItem[]): Group[] {
  const by = new Map<string, Group>();
  for (const item of items) {
    const head = groupOf(item);
    const group = by.get(head.key) ?? { ...head, items: [], newest: 0 };
    group.items.push(item);
    group.newest = Math.max(group.newest, item.recordedAt);
    by.set(head.key, group);
  }
  for (const group of by.values()) group.items.sort((a, b) => b.recordedAt - a.recordedAt);
  // Company first; the rest by kind, then the group with the newest entry first
  return [...by.values()].sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || b.newest - a.newest);
}

function groupName(group: Group): string {
  const id = group.id ?? '';
  switch (group.kind) {
    case 'company': return 'Company';
    case 'space': return spaces.value.find((space) => space.id === id)?.name ?? id;
    case 'agent': return agentName(id) === 'Former member' ? id : agentName(id);
    case 'chat': { const chat = conversationMap.value.get(id); return chat ? chatTitle(chat) : `Chat ${id}`; }
    case 'reference': { const name = agentName(id); return name === 'Former member' ? `References of ${id}` : `References of ${name}`; }
  }
}

function author(by: string): string {
  if (by === 'subconscious') return 'Subconscious';
  if (by === HUMAN_ID) return 'You';
  const name = agentName(by);
  return name === 'Former member' ? by : name;
}

/** "Today", "Yesterday" or "30 Oct" – the day an entry was recorded. */
function day(ms: number, now = Date.now()): string {
  const word = relativeDay(ms, now);
  return /^(today|yesterday)$/i.test(word) ? word.replace(/^./, (c) => c.toUpperCase()) : dayMonth(ms);
}

function Entry(props: { item: KnowledgeItem; root: string }) {
  const { item } = props;
  const file = joined(props.root, pathOf(item).join('/'));
  const menu = useContextMenu(() => pathMenu(file));
  const sub = subFolder(item);
  const hint = [sub, item.description].filter(Boolean).join(' · ');
  return (
    <button type="button" class="set-row reserve file-open-row memory-entry" title={file} {...menu} onClick={() => openFileTab(file)}>
      <div class="set-row-text">
        <div class="set-row-label">{item.title}{item.pinned && <span class="memory-pin" title="Pinned"><Icon name="push-pin" size={12} /></span>}</div>
        <div class="set-row-hint reserved">{hint}</div>
      </div>
      <div class="set-row-control memory-meta" title={fullDate(item.recordedAt)}>{day(item.recordedAt)} · {author(item.createdBy)}</div>
    </button>
  );
}

function GroupView(props: { group: Group; root: string; open: boolean; onToggle: () => void }) {
  const { group, open } = props;
  useEffect(() => { if (open && group.kind === 'chat' && group.id && !conversationMap.value.has(group.id)) void ensureConversation(group.id).catch(() => undefined); }, [open, group.key]);
  return (
    <section class="memory-group">
      <button type="button" class="memory-group-head" aria-expanded={open} onClick={props.onToggle}>
        <span class="memory-caret" aria-hidden="true"><Icon name={open ? 'caret-down' : 'caret-right'} size={14} /></span>
        {group.kind === 'agent' && group.id && <AgentAvatar agentId={group.id} size={20} />}
        <span class="memory-group-name">{groupName(group)}</span>
        <span class="memory-count tabular">{group.items.length}</span>
      </button>
      {open && group.items.map((item) => <Entry key={item.id} item={item} root={props.root} />)}
    </section>
  );
}

export function MemoryTree(props: { root: string }) {
  const [items, setItems] = useState<KnowledgeItem[] | null>(null);
  const [failed, setFailed] = useState('');
  const [query, setQuery] = useState('');
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  useEffect(ensureSpaces, []);
  useLoad(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let asking = false;
    let again = false;
    const read = async (): Promise<void> => {
      if (asking) { again = true; return; }
      asking = true;
      try {
        const all: KnowledgeItem[] = [];
        let cursor: string | undefined;
        for (let page = 0; page < PAGES_MAX; page++) {
          const answer = await rpc.call('knowledge.list', { limit: PAGE, ...(cursor ? { cursor } : {}) });
          all.push(...answer.items.filter((item) => /\.md$/i.test(item.id)));
          cursor = answer.next;
          if (!cursor) break;
        }
        if (alive) { setItems(all); setFailed(''); }
      } catch (error) { if (alive) setFailed(errorText(error)); } finally {
        asking = false;
        if (again && alive) { again = false; void read(); }
      }
    };
    const soon = (): void => { clearTimeout(timer); timer = setTimeout(() => void read(), 600); }; // agents write many notes in a burst
    const offs = [rpc.on('knowledge.upserted', soon), rpc.on('knowledge.removed', soon)];
    void read();
    return () => { alive = false; clearTimeout(timer); for (const off of offs) off(); };
  }, []);
  const needle = query.trim().toLowerCase();
  const shown = useMemo(() => {
    const fit = needle ? (items ?? []).filter((item) => `${item.title}\n${item.description ?? ''}`.toLowerCase().includes(needle)) : (items ?? []);
    return groups(fit);
  }, [items, needle, spaces.value, conversationMap.value]);
  if (failed && !items) return <Row label="Unavailable" hint={failed} reserve />;
  if (!items) return null;
  if (!items.length) return <Row label={<Note>No memories yet.</Note>} reserve />;
  const isOpen = (group: Group): boolean => needle ? true : opened[group.key] ?? (group.kind === 'company' && group.items.length <= SMALL);
  return (
    <div class="memory-overview">
      <input class="set-input wide memory-filter" type="search" aria-label="Filter memories" placeholder={`Filter ${items.length} memories`} value={query} spellcheck={false}
        onInput={(event) => setQuery((event.currentTarget as HTMLInputElement).value)} />
      {!shown.length && <Row label={<Note>Nothing matches.</Note>} reserve />}
      {shown.map((group) => <GroupView key={group.key} group={group} root={props.root} open={isOpen(group)} onToggle={() => setOpened({ ...opened, [group.key]: !isOpen(group) })} />)}
    </div>
  );
}
