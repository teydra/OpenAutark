// What the person said here in the last ten minutes (My ID, 24.12.2026). An agent may type the two digits of a new device, or
// the number of another My ID, only when the person gave them to that agent.
// - A line counts when it came from this very window, typed or dictated, or from this PC's microphone in a call. Not a paired
//   phone's or a linked PC's: a press from there lets nobody in either. Not while another device works this screen or an
//   agent works in Autark's window, or right after an agent of this PC typed on it.
// - It is kept in memory as it was said. The row in the database does not count. After a restart the person says it once more.
// - It was said to an agent when that agent is the only one in the chat or is mentioned in the line.
// - With digits it counts for what asked before it was said, and for one try (join/desk.ts looks at both).
// Owns: that memory and its rules. Never: how digits are read out of words (said-digits.ts), what the agent does with them.

import { HUMAN_ID } from '../../shared/ids.ts';
import type { ClientScope } from '../../shared/api/protocol.ts';
import type { Message } from '../../shared/model/chat.ts';
import { drivenBy } from '../chat/driven-input.ts';
import { handsOnScreen } from '../computer/outside.ts';
import type { Clock, RuntimeServices } from '../contracts.ts';
import { DevicesRepo } from '../devices/repo.ts';
import { inThisWindow } from './own-screen.ts';

export const SAID_MS = 10 * 60_000;
/** More lines than a person says in ten minutes. */
const MOST = 200;

/** `at`: when it was said, or begun. `used`: digits in it were tried; it stays so when the line goes on. */
export interface SaidLine { readonly at: number; body: string; used?: true }
interface Line extends SaidLine { id: string; chat: string; mentions: readonly string[] }
type Services = Pick<RuntimeServices, 'chats' | 'settings'>;
type Here = Pick<RuntimeServices, 'db' | 'myId'>;

export class Said {
  readonly #clock: Pick<Clock, 'now'>;
  #lines: Line[] = [];

  constructor(clock: Pick<Clock, 'now'>) { this.#clock = clock; }

  /** A line of the person as it was just said; one that goes on (a call's) keeps its beginning's time. */
  hear({ id, conversationId, body, mentions }: Pick<Message, 'id' | 'conversationId' | 'body' | 'mentions'>): void {
    const now = this.#clock.now();
    const before = this.#lines.find((line) => line.id === id);
    if (before) { before.body = body; return; }
    this.#lines = [...this.#lines.filter(({ at }) => fresh(at, now)), { id, chat: conversationId, body, at: now, mentions }].slice(-MOST);
  }

  /** The last thing the person said to this agent that `has` it. */
  to(agentId: string, s: Services, has: (body: string) => boolean): SaidLine | undefined {
    const now = this.#clock.now();
    return this.#lines.findLast((line) => fresh(line.at, now) && has(line.body) && addressed(line, agentId, s) && !anothersVoice(line.id, s));
  }
}

/** Not one that was said later than now: then the clock was set back, and nobody knows how old it is. */
const fresh = (at: number, now: number): boolean => at <= now && now - at <= SAID_MS;

function addressed({ chat, mentions }: Line, agentId: string, s: Services): boolean {
  const agents = s.chats.members(chat).filter(({ kind, leftAt }) => kind === 'agent' && leftAt === undefined).map(({ memberId }) => memberId);
  return agents.includes(agentId) && (agents.length === 1 || mentions.includes(agentId));
}

/** A call's line that was heard as somebody else's voice, or as one nobody knows yet, although this microphone took it. */
function anothersVoice(id: string, s: Services): boolean {
  const speaker = s.chats.message(id)?.meta.call?.speaker;
  return speaker !== undefined && speaker.trim().toLowerCase() !== s.settings.get().profile.name.trim().toLowerCase();
}

const own = ({ authorId, authorKind, kind }: Message): boolean => authorId === HUMAN_ID && authorKind === 'human' && kind === 'text';

/** The person's line came in through a connection of this PC. */
export function saidHere(s: Here, scope: ClientScope, line: Message): void {
  if (s.myId && inThisWindow(scope) && own(line) && !drivenBy('pc', Date.now()) && !handsOnScreen()) s.myId.said.hear(line);
}

/** The person's words in a call; `readOn`: the device whose microphone took them. */
export function saidInCall(s: Partial<Here>, line: Message, readOn: string | undefined): void {
  if (!s.myId || !s.db || !readOn || !own(line)) return;
  if (readOn === new DevicesRepo(s.db).self()?.id) s.myId.said.hear(line);
}
