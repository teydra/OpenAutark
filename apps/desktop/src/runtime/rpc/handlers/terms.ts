// RPC handlers of the terms (people/terms.ts), for whoever calls: this PC's own person in the app's window, or the person
// whose phone it is. Accepting is a person's alone and for themselves only: no agent accepts, also not in Trust AI mode or
// Full Autark, and a phone never for someone else. A phone that hears no `person` asks nobody: another PC of theirs may
// hold an acceptance this one has not heard of.
// Owns: the params and those rules. Never: the stored records or the words.

import '../../../shared/model/terms.ts'; // the method shapes (module augmentation)
import { WorkforceError } from '../../../shared/errors.ts';
import { TERMS_VERSION, type TermsState } from '../../../shared/model/terms.ts';
import { listedDevices } from '../../company/rules.ts';
import { DevicesRepo } from '../../devices/repo.ts';
import { PersonTerms } from '../../people/terms.ts';
import { stateOf, termsWaived } from '../../root/terms.ts';
import { isPersonScope } from '../../security/rpc-guard.ts';
import { input } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

type Caller = Pick<HandlerContext, 'scope' | 'services'>;

/** Whose phone calls (its number in the devices list names its user), or this PC's own person. */
function callerOf({ scope, services: s }: Caller, terms: PersonTerms): string {
  if (scope.kind !== 'device' && scope.kind !== 'person') return terms.self();
  const key = new DevicesRepo(s.db).get(scope.deviceId)?.publicKey;
  const device = key ? s.numbers?.deviceByKey(key) : undefined;
  return (device && s.numbers?.user(device.user)?.ref) ?? (scope.kind === 'person' ? scope.personId : terms.self());
}

/** Another PC of theirs is in the company: what they accepted there may not have arrived. */
function mayBeElsewhere({ services: s }: Caller, ref: string): boolean {
  const user = s.numbers?.userOf(ref)?.n;
  const here = s.numbers?.self()?.device;
  return Boolean(s.numbers && listedDevices(s.numbers).some((device) => device.kind === 'pc' && device.user === user && device.n !== here));
}

function stateFor(ctx: Caller): TermsState {
  if (termsWaived()) return { accepted: true };
  const terms = new PersonTerms(ctx.services);
  const ref = callerOf(ctx, terms);
  const record = terms.of(ref);
  if (ctx.scope.kind === 'owner' || (!record && mayBeElsewhere(ctx, ref))) return stateOf(record);
  return { ...stateOf(record), ...(record ? { version: record.version } : {}), person: ref };
}

export function register(table: HandlerTable): void {
  table.add('terms.state', { agent: 'open', person: 'member', params: { type: 'object', description: 'Whether the calling person accepted the terms.', properties: {} } },
    (_params, ctx) => stateFor(ctx));

  table.add('terms.accept', { agent: 'person', secure: true, person: 'member', params: {
    type: 'object',
    description: 'The person accepts the terms, for themselves only. Person sessions only.',
    properties: { version: { type: 'integer', minimum: 1 } }, required: ['version'], additionalProperties: false,
  } }, (params, ctx) => {
    if (!isPersonScope(ctx.scope) && ctx.scope.kind !== 'person') throw new WorkforceError('forbidden', 'The person accepts the terms themselves, in the app.');
    const version = input(params).version as number;
    // The window shows this app's own terms; a phone brings its page along, whose terms may be older or newer than these.
    if (ctx.scope.kind === 'owner' && version !== TERMS_VERSION) throw new WorkforceError('conflict', 'These terms have changed. Restart Autark to read them.');
    const terms = new PersonTerms(ctx.services);
    terms.take(callerOf(ctx, terms), { version, at: ctx.services.clock.now() });
    return stateFor(ctx);
  });
}
