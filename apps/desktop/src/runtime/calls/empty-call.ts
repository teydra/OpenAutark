// A call this PC holds that nobody is in by its row although no leave ended it (5.1.33): its last phone is on its way to another
// PC of its person that does not tell of it, or the PC its last device was on left the company. A hang-up is none of these: the
// call waits as long as for a closed connection (DROP_GRACE_MS), then the one rule (leave-rule.ts) is asked, and the call ends
// as a lost one. Whoever is in by then – by any PC, or back at the holder – keeps it. The stay it waits by is not forgotten
// (heard-notes.ts): a hang-up of it still ends a call of two.
// For a move the grace starts at the move itself, not when the other devices leave or the same note comes again (7.1.35).
// The devices of a PC that left the company go out of the calls held here at once; nobody else would tell of them.
// Owns: that wait and those devices. Never: a leave that ends the call at once or the end itself (call-log.ts), closed connections (call-members.ts).

import { callHolder, callRecord } from '../../shared/model/call.ts';
import { DROP_GRACE_MS } from '../../shared/model/call-share.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { Timers } from '../flow/timers.ts';
import type { CallLog } from './call-log.ts';
import type { RunningCall } from './call-members.ts';
import { pcLeft } from './call-peer.ts';
import { callRecordOf, callRowId, notedDevice, thisPc, withoutDevices, writeCallRow } from './call-row.ts';
import { onAgain } from './heard-notes.ts';
import { leaveChat, leaveEnds, notedLeave } from './leave-rule.ts';

/** Watches the calls of `log`, which is made before: it writes a note into the row first. Returns the end of the watch. */
export function watchEmpty(s: RuntimeServices, log: CallLog, timers: Timers): () => void {
  /** The running wait of a call, by its id. */
  const waits = new Map<string, { timer: unknown; until: number }>();
  const stop = (callId: string): void => { timers.clear(waits.get(callId)?.timer); waits.delete(callId); };

  const empty = ({ conversationId, callId }: RunningCall): boolean => {
    const record = callRecordOf(s, conversationId, callId);
    return record !== undefined && leaveEnds(notedLeave(record, { device: {}, hungUp: false }), leaveChat(s, conversationId));
  };

  /** Wait from the move, or from the first empty row for a PC that left the company. */
  const look = (call: RunningCall): void => {
    const { callId } = call;
    if (!empty(call)) return stop(callId);
    const now = s.clock.now(), moving = log.waitingUntil(callId), pending = waits.get(callId);
    const until = moving > now ? moving : pending?.until ?? now + DROP_GRACE_MS;
    if (pending?.until === until) return;
    stop(callId);
    const timer = timers.set(() => {
      waits.delete(callId);
      if (log.running(true).some((held) => held.callId === callId) && empty(call)) log.end(callId, undefined, true);
    }, until - now);
    waits.set(callId, { timer, until });
  };

  /** The holder can leave while the phone is already moving: that writes the row without a note. */
  const updated = (message: Message): void => {
    const row = callRecord(message);
    if (!row || (!row.holderOut && !waits.has(row.id))) return;
    const call = log.running(true).find((held) => held.callId === row.id && held.conversationId === message.conversationId);
    if (call && row.endedAt === undefined) look(call);
    else stop(row.id);
  };

  /** The devices of `pc` go out of the calls held here, once it left the company; their person may come in by another PC. This PC's own end is not meant (end-here.ts). */
  const without = (pc: string | undefined): void => {
    if (!pc || pc === thisPc(s) || !pcLeft(s, pc)) return;
    for (const call of log.running(true)) {
      const out = (callRecordOf(s, call.conversationId, call.callId)?.joined ?? []).filter((leg) => leg.pc === pc).map(callHolder);
      const rowId = out.length ? callRowId(s, call.conversationId, call.callId) : undefined;
      if (rowId && writeCallRow(s, rowId, (record) => withoutDevices(record, out))) look(call);
    }
  };

  const noted = (message: Message): void => {
    const note = notedDevice(message);
    const call = note && log.running(true).find((held) => held.callId === note.callId && held.conversationId === message.conversationId);
    if (!call) return;
    without(note.device.pc); // a note from before that comes here late
    look(call);
  };

  log.reserved = look; // a member may disconnect before the first join note: the first row is already empty
  const offs = [() => { delete log.reserved; }, s.bus.on('message.updated', updated), s.bus.on('message.created', noted), onAgain(s.bus, noted), s.bus.on('device.upserted', ({ id }) => without(id))];
  return () => { for (const off of offs) off(); for (const callId of [...waits.keys()]) stop(callId); };
}
