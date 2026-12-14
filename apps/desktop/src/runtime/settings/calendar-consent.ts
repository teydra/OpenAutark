// Owns: this company's local calendar consent. Only the desktop settings RPC gets the writer.
// The verified company key can arrive after startup or change without a restart.

import { randomUUID } from 'node:crypto';
import type { ClientScope } from '../../shared/api/protocol.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Clock } from '../contracts.ts';
import type { CompanyKeys } from '../company/keys.ts';
import type { Db } from '../db/database.ts';
import type { DeviceIdentity } from '../devices/identity.ts';
import { b64url, fromB64url, verifyEd25519 } from '../devices/keys.ts';
import { RANGE_CONSENT } from '../portability/machine-bound.ts';
import { currentCaller } from '../rpc/caller.ts';
import { isPersonScope } from '../security/rpc-guard.ts';
import { KvRepo } from '../store/kv.ts';

export function calendarConsent(db: Db, identity: Pick<DeviceIdentity, 'deviceId' | 'publicKey' | 'sign'>, clock: Clock, dataDir: string) {
  const kv = new KvRepo(db);
  const message = (pub: string, nonce: string) => Buffer.from(`autark-calendar-range-sync-v2\n${identity.deviceId}\n${pub}\n${nonce}\n${dataDir}`);
  let keys: CompanyKeys | undefined;
  let decision: { pub: string; proof: string; token: symbol } | undefined;
  let failed = false;

  function enabled(): boolean {
    if (!decision) return false;
    try {
      if (keys?.verifiedPub() === decision.pub && kv.get<unknown>(...RANGE_CONSENT) === decision.proof) return true;
    } catch { /* An unreadable key or proof ends the decision. */ }
    decision = undefined;
    return false;
  }

  return {
    enabled,
    current: () => enabled() ? decision?.token : undefined,
    bind(company: CompanyKeys, changed: () => void) {
      keys = company;
      const refresh = () => {
        const before = decision;
        decision = undefined;
        try {
          const pub = company.verifiedPub();
          const proof = kv.get<unknown>(...RANGE_CONSENT);
          if (!failed && pub && typeof proof === 'string') {
            const [nonce, encoded] = proof.split('.');
            if (nonce && encoded) {
              const signature = fromB64url(encoded);
              if (`${nonce}.${b64url(signature)}` === proof && verifyEd25519(identity.publicKey, message(pub, nonce), signature)) {
                decision = { pub, proof, token: Symbol() };
              }
            }
          }
        } catch { /* No verified company or local proof. */ }
        if (before || decision) changed();
      };
      refresh();
      const off = company.onChange(refresh);
      return () => { off(); keys = undefined; decision = undefined; };
    },
    set(scope: ClientScope, value: boolean) {
      // Only entry-electron marks the window. Also refuse an invented scope outside its RPC.
      if (scope?.kind !== 'owner' || !isPersonScope(scope) || scope.desktop !== true || scope.main || currentCaller()?.scope !== scope) {
        throw new WorkforceError('forbidden', 'Only the owner can change calendar range sync in the desktop app.');
      }
      if (value === true && enabled()) return;
      decision = undefined;
      try {
        if (value === true) {
          const pub = keys?.verifiedPub();
          if (!pub) throw new WorkforceError('unavailable', 'Calendar range sync needs a verified company.');
          // Ed25519 is deterministic. A new approval must also differ on disk from a revoked one.
          const nonce = randomUUID();
          const proof = `${nonce}.${b64url(identity.sign(message(pub, nonce)))}`;
          kv.set(...RANGE_CONSENT, proof, clock.now());
          decision = { pub, proof, token: Symbol() };
        } else kv.delete(...RANGE_CONSENT);
        failed = false;
      } catch (error) {
        failed = true;
        if (error instanceof WorkforceError) throw error;
        throw new WorkforceError('unavailable', 'Calendar range sync is off for now. Could not save the change for the next start.');
      }
    },
  };
}
