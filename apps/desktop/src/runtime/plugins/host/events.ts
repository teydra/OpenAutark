// What a plugin hears of Autark: the events its code named with autark.on, straight from the runtime's bus and through the
// same gate as any other caller of the open interface (rpc/server.ts deliver). A subscription there needs a topic, for a chat
// even that chat's id; a plugin only names the event and hears it from everywhere. So another CEO's own chat (chat/own-pair.ts)
// is left out here as in a list, also for the first CEO, whose window may open such a chat by its id.
// Owns: which events go to a plugin, and in which form. Never: the pipe they go through (process.ts).

import { topicOf, type EventName } from '../../../shared/api/events.ts';
import type { ClientScope, Topic } from '../../../shared/api/protocol.ts';
import type { AgentActivity } from '../../../shared/model/runs.ts';
import type { Settings } from '../../../shared/model/system.ts';
import type { Bus } from '../../bus.ts';
import { joinEventFor } from '../../rpc/join-codes.ts';
import type { OwnEvents } from '../../rpc/own-events.ts';
import { mayReceive } from '../../rpc/scopes.ts';
import { settingsReply } from '../../rpc/settings-reply.ts';
import { seenBy } from '../../security/page-calls.ts';
import { pluginCanHear, pluginDeaf } from '../../security/plugin-calls.ts';

export class PluginEars {
  private names: ReadonlySet<string> = new Set();
  private off: (() => void) | undefined;
  private readonly bus: Pick<Bus, 'onAny'>;
  private readonly scope: ClientScope;
  private readonly tell: (event: string, data: unknown) => void;
  private readonly say: (text: string) => void;
  private readonly own: OwnEvents | undefined;
  private readonly said = new Set<string>();

  /** `say`: a line for the plugin's log, for whoever writes the plugin. `own`: whose own a chat is, asked by these ears alone. */
  constructor(bus: Pick<Bus, 'onAny'>, scope: ClientScope, tell: (event: string, data: unknown) => void, say: (text: string) => void = () => undefined, own?: OwnEvents) {
    this.bus = bus;
    this.scope = scope;
    this.tell = tell;
    this.say = say;
    this.own = own;
  }

  /** The names it listens to from now on; none ends the listening. One that never brings anything is said once. */
  hear(names: readonly string[]): void {
    this.names = new Set(names);
    for (const name of names) if (!pluginCanHear(name) && !this.said.has(name)) { this.said.add(name); this.say(pluginDeaf(name)); }
    if (!this.names.size) { this.off?.(); this.off = undefined; this.own?.forget(); return; }
    this.off ??= this.bus.onAny((event, data) => {
      this.own?.heard(event as EventName, data); // every event: any of them may change whose a chat is
      if (this.names.has(event)) this.pass(event as EventName, data);
    });
  }

  close(): void { this.hear([]); }

  private pass(event: EventName, data: unknown): void {
    const topic = topicOf(event, data as never);
    if (!mayReceive(this.scope, topic, event, data) || this.inTheirs(topic, event, data)) return;
    if (event === 'notify' && (data as { to?: string }).to === 'phone') return; // the phones' copy
    if (event === 'agent.activity') data = this.own?.work(this.scope, data as { active: AgentActivity[] }) ?? data;
    this.tell(event, event === 'settings.updated' ? settingsReply(data as Settings, this.scope) : seenBy(this.scope, event, joinEventFor(this.scope, event, data)));
  }

  /** It tells of another CEO's own chat: what the window does not hear, and a line or a notice of such a chat. */
  private inTheirs(topic: Topic, event: EventName, data: unknown): boolean {
    if (!this.own) return false;
    if (this.own.hides(this.scope, topic, event, data)) return true;
    const { conversationId } = (data ?? {}) as { conversationId?: string };
    return conversationId !== undefined && (event === 'notify' || topic.startsWith('chat:')) && this.own.theirsFor(this.scope)?.(conversationId) === true;
  }
}
