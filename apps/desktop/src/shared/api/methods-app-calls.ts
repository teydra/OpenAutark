// RPC contract part: incoming phone and app calls in Meetings. appCalls.report and .here only from the person's linked phone
// app; list, missing, choose, set, helper and act only from the person's own window or device. Handlers: runtime/rpc/handlers/app-calls.ts.
// Merged into Methods by module augmentation.
// Owns: these method shapes. Never: behaviour.

import type { AppCallAction, AppCallChoice, AppCallMissing, AppCallMode, AppCallReport, AppCallResult, AppCallRule, AppCallTalkAction } from '../model/app-calls.ts';

declare module '../api/methods.ts' {
  interface Methods {
    'appCalls.report': { params: AppCallReport; result: AppCallResult };
    /** The keys of the calls the phone shows now: its other open ones ended unreported. */
    'appCalls.here': { params: { keys: string[] }; result: void };
    'appCalls.list': {
      params: void;
      result: {
        apps: AppCallRule[]; helpers?: Array<{ id: string; name: string }>; helperId?: string; helperUnavailable?: true;
        choice: AppCallChoice;
        /** What is set per app or caller and differs from the choice, one line each. */
        exceptions: string[];
        /** What holds for apps without a choice of their own. */
        others: AppCallChoice;
      };
    };
    /** Asks the person's phone what an agent still needs to talk on its calls; may take as long as the phone needs to start Full access again. */
    'appCalls.missing': { params: void; result: { missing?: AppCallMissing } };
    /** The one choice for incoming calls; an agent only by the owner's secure window or device. */
    'appCalls.choose': { params: { choice: AppCallChoice; /** only for apps without a choice of their own */ others?: boolean }; result: void };
    /** The owner's own secure window or device. An empty agentId withdraws permission. */
    'appCalls.helper': { params: { agentId: string }; result: void };
    /** `title` absent keeps the stored one, '' removes it. `agentId` with mode 'agent': this agent answers the app's calls. */
    'appCalls.set': { params: { app: string; mode: AppCallMode; title?: string; agentId?: string; company?: boolean }; result: { apps: AppCallRule[] } };
    /** Answers, declines or ends the call of this meeting on the person's phone. Only one of the meeting's source.can.
     *  'talk' lets the owner's AI talk on the answered call, 'myself' gives it back (source.talk). */
    'appCalls.act': { params: { meetingId: string; action: AppCallAction | AppCallTalkAction }; result: void };
  }
}
