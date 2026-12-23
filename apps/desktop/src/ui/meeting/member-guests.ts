// The web guests of a call, for a leg that has no guest link of its own: a member's window that has one (guest-host.ts) tells
// over its side line who its guests are and carries their signals. Used by the hidden windows of a call: the sound into an
// outside meeting (bridge-page.ts) and an agent's picture (picture-page.ts).
// Owns: the guests per member's window, a circle of connections for each, and the frames of that line. Never: the guest link,
// or what a circle sends and plays (its maker).

import { callSignal } from '../../shared/model/call.ts';
import type { PeopleAudio } from '../chat/call/people-audio.ts';
import { guestPeople } from './guest-link.ts';

type Line = (text: string) => boolean;

/** `side` of the circle with the call's members (people-audio.ts). */
export class MemberGuests {
  private readonly make: (host: string, send: (to: string, data: unknown) => boolean) => PeopleAudio;
  private readonly lines = new Map<string, Line>();
  private readonly circles = new Map<string, { audio: PeopleAudio; names: Map<string, string> }>();

  constructor(make: (host: string, send: (to: string, data: unknown) => boolean) => PeopleAudio) { this.make = make; }

  open(host: string, send: Line | null): void {
    if (send) this.lines.set(host, send);
    else { this.lines.delete(host); this.without(host); }
  }

  /** A frame of the member's window `host`. */
  message(host: string, text: string): void {
    let frame: Record<string, unknown> | null;
    try { frame = JSON.parse(text) as Record<string, unknown> | null; } catch { return; }
    if (!frame || typeof frame !== 'object') return;
    if (frame.end === true) return this.without(host);
    const signal = frame.signal === undefined ? undefined : callSignal(frame.signal);
    if (signal && typeof frame.from === 'string') return this.circles.get(host)?.audio.receive(frame.from, signal);
    if (frame.people === undefined) return;
    const you = typeof frame.you === 'string' && /^[\w-]{6,40}$/.test(frame.you) ? frame.you : '';
    const guests = guestPeople(frame.people).filter((person) => person.guest);
    let theirs = this.circles.get(host);
    if (!theirs) this.circles.set(host, theirs = { names: new Map(), audio: this.make(host, (to, data) => this.lines.get(host)?.(JSON.stringify({ signal: data, to })) ?? false) });
    theirs.names = new Map(guests.map(({ id, name }) => [id, name]));
    theirs.audio.update(you, you ? guests.filter((guest) => guest.media).map(({ id, name }) => ({ id, name })) : []);
  }

  /** Says `text` to every member's window. */
  tell(text: string): void { for (const line of this.lines.values()) line(text); }

  names(): string[] { return [...this.circles.values()].flatMap(({ names }) => [...names.values()]); }
  name(host: string, id: string): string | undefined { return this.circles.get(host)?.names.get(id); }
  all(): PeopleAudio[] { return [...this.circles.values()].map(({ audio }) => audio); }

  private without(host: string): void { this.circles.get(host)?.audio.close(); this.circles.delete(host); }
}
