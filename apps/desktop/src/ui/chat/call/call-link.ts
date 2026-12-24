// Whether this device's link to its PC is down right now, for the call's two cards and its line in the chat list (else they
// say "Listening · 3:12" for a call whose PC has ended it). Immediate, no grace (connection-line.ts DOWN_GRACE_MS is for the
// quiet status line): the moment the page's socket is not open the PC's state of the call is unknown, so they say "Connection
// lost" and stop their clock. It never ends a call: the call's end (endedAt) is written by the PC alone and arrives with the
// sync after the link is back.
// Owns: this one signal. Never: writes a call record, ends a call or reconnects.

import { computed } from '@preact/signals';
import { rpc } from '../../lib/rpc.ts';

export const callLinkLost = computed(() => rpc.status.value !== 'open');
