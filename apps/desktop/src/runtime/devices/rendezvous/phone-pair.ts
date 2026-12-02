// B-078 (D5): the owner's phone pairs like a PC – by this PC's Remote ID (the QR beside My ID only carries it) or by
// My ID typed in the Android app (two IDs 24.11.2026: remote/requests.ts decided() takes either; the phone asks
// one of my PCs that is online – the meeting server names it, no PC is first), the same 4-digit code on both screens, Accept on the PC. The phone sends the normal connect request
// (remote1…remote3, remote/sas.ts) with role 'phone' and its own key; this file keeps those requests in a TargetRequests of
// their own (roles ['phone']) beside the PCs' and shows them in the same list (remote.state incoming, remote.decide).
// On Accept the phone is stored as a phone with its key (pwa/service.ts pairPhone) – the meeting server then pins it
// (rendezvous/service.ts), the roster carries it to my other PCs (devices/sync/roster.ts) – and its device token rides
// in the accepted answer, which travels sealed. Access exists exactly while that device row exists; Remove ends it.
// F1: Accept names whose phone it is (remote.decide personId; Me = none): an employee's phone gets that person's token,
// my own phone the device token as before. F13: or a new person (newPerson), made when the phone collects its answer.
// F17: the phones' requests are this PC's own, so they show on my other PCs too (remote/mirror.ts) and are decided here.
// Owns: routing the phone's request steps, merging them into the PCs' request list, the phone's linked notice.
// Never: links a phone without the person's Accept, gives an employee's phone my access, or hands a phone a PC link.

import type { RemoteIncoming } from '../../../shared/model/remote.ts';
import type { Decision } from '../../remote/mirror.ts';
import { TargetRequests, type Timers } from '../../remote/requests.ts';
import { RemoteService, type RemoteDeps } from '../../remote/service.ts';
import type { Reply } from '../pair-proof.ts';

export interface PhonePairDeps {
  /**
   * Stores the accepted phone with its key and issues its token (pwa/service.ts pairPhone): mine, or with `personId` that
   * employee's person token (`person` = their name).
   */
  pair(input: { id: string; name: string; publicKey: string; personId?: string; replace?: boolean }): { token: string; deviceId: string; person?: string };
  /** 2.12.2026: older rows of a phone with this name that a pairing could replace (pwa/service.ts twinsOf); none = no offer. */
  twins?(name: string): NonNullable<RemoteIncoming['replaces']>;
}

const realTimers: Timers = {
  set: (fn, ms) => { const timer = setTimeout(fn, ms); timer.unref?.(); return timer; },
  clear: (handle) => { if (handle) clearTimeout(handle as ReturnType<typeof setTimeout>); },
};

/** The notice once a phone is linked: which phone, whose, what it reaches, where to remove it. */
export function phoneLinkedNote(name: string, person?: string): { title: string; body: string } {
  if (person) return {
    title: `${name} is now linked as ${person}'s phone`,
    body: `The phone ${name} belongs to ${person}: it opens this company with ${person}'s access, not yours. Remove it in Settings › Devices.`,
  };
  return {
    title: `${name} is now linked`,
    body: `The phone ${name} is linked as your phone: it reaches this company's chats, tasks, settings and secrets on each of your PCs. Remove it in Settings › Devices.`,
  };
}

/** True when a connect request step belongs to the phones' side (remote1 with role phone, or one of its sessions). */
export function isPhoneStep(body: Record<string, unknown>, phones: Pick<TargetRequests, 'owns'>): boolean {
  return (body.kind === 'remote1' && body.role === 'phone') || (body.kind !== 'remote1' && phones.owns(body.session));
}

/** RemoteService with the phones' requests in the same list and the same decide. */
export class RemoteWithPhones extends RemoteService {
  readonly phones: TargetRequests;
  /** The phones whose Accept ticked "Replace the old …" (by device id, until their link runs). */
  private readonly replacing = new Set<string>();
  private readonly twins?: PhonePairDeps['twins'];

  constructor(deps: RemoteDeps & PhonePairDeps) {
    super(deps);
    this.twins = deps.twins;
    this.phones = new TargetRequests({
      now: () => deps.clock.now(), timers: deps.timers ?? realTimers, log: deps.log, signer: deps.identity, roles: ['phone'],
      findable: () => { try { return deps.findable(); } catch { return false; } },
      self: () => deps.mesh.selfInfo(),
      link: (info, picked, newPerson) => {
        const personId = this.personFor(picked, newPerson);
        const replace = this.replacing.delete(info.id);
        const issued = deps.pair({ id: info.id, name: info.name, publicKey: info.pub, ...(personId ? { personId } : {}), ...(replace ? { replace } : {}) });
        deps.linked?.(phoneLinkedNote(info.name, issued.person));
        if (personId && issued.person) {
          try { deps.admitted?.(personId); } catch (error) { deps.log.warn('employee welcome not sent', { personId, error: String((error as Error)?.message ?? error) }); }
        }
        return { token: issued.token, deviceId: issued.deviceId };
      },
      shown: (view) => deps.notify?.(view),
      changed: () => this.changed(),
    });
  }

  // `this.phones` is set after super(): the base constructor never asks for the list.
  protected override ownIncoming(): RemoteIncoming[] {
    return [...super.ownIncoming(), ...(this.phones ? this.phones.incoming().map((row) => this.withReplaces(row)) : [])];
  }

  private withReplaces(row: RemoteIncoming): RemoteIncoming {
    const replaces = this.twins?.(row.name) ?? [];
    return replaces.length ? { ...row, replaces } : row;
  }

  protected override holdsHere(id: string): boolean { return super.holdsHere(id) || Boolean(this.phones?.holds(id)); }

  protected override decideHere(decision: Decision): void {
    if (!this.phones.holds(decision.id)) return super.decideHere(decision);
    const deviceId = this.phones.incoming().find((row) => row.id === decision.id)?.deviceId;
    if (deviceId) { if (decision.accept && decision.replace) this.replacing.add(deviceId); else this.replacing.delete(deviceId); }
    this.phones.decide(decision.id, decision.accept, decision.personId, decision.newPerson);
  }

  override handle(body: Record<string, unknown>, remote: { address?: string }): Promise<Reply> {
    return isPhoneStep(body, this.phones) ? this.phones.handle(body, remote) : super.handle(body, remote);
  }

  override refresh(): void {
    super.refresh();
    try { if (!(this.wellKnown().findable)) this.phones?.closeAll(); } catch { /* not ready */ }
  }
}
