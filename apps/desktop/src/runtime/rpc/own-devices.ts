// Open connections of phones and browsers with scope 'device' act as this PC's own user (devices/phones/whose.ts). When the
// lists or a person change, every one that is not that user's any more ends – once the change is written, and one look for
// several changes; the device comes back with its own user's rights or is refused.
// Owns: that look. Never: decides whose a device is, or ends a link of the mesh or a phone (devices/phones/links.ts).

import type { ClientScope } from '../../shared/api/protocol.ts';
import type { Logger, RuntimeServices } from '../contracts.ts';
import { ownDevice } from '../devices/phones/whose.ts';

export class OwnDevices<C extends { scope: ClientScope }> {
  private readonly clients: ReadonlySet<C>;
  private readonly services: () => RuntimeServices;
  private readonly drop: (client: C) => void;
  private readonly log: () => Logger | undefined;
  private due = false;

  constructor(clients: ReadonlySet<C>, services: () => RuntimeServices, drop: (client: C) => void, log: () => Logger | undefined) {
    this.clients = clients;
    this.services = services;
    this.drop = drop;
    this.log = log;
  }

  look(): void {
    if (this.due || !this.clients.size) return;
    this.due = true;
    queueMicrotask(() => {
      this.due = false;
      try {
        const { db, numbers } = this.services();
        if (!db || !numbers) return;
        const deps = { db, numbers: () => numbers };
        for (const client of [...this.clients]) if (client.scope.kind === 'device' && !ownDevice(deps, client.scope.deviceId)) this.drop(client);
      } catch (error) {
        this.log()?.warn('rpc device check failed', { error: error instanceof Error ? error.message : String(error) });
      }
    });
  }
}
