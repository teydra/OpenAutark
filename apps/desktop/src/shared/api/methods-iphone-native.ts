// iPhone control from this PC, with nothing of ours on the phone.
// Owns: setup steps and the settings RPC contract. Never: credentials or a control port.
/** `missing`: this build carries no iPhone program (not Windows, or built without it). */
export type IphoneSetupStep = 'missing' | 'connect' | 'prepare' | 'ready';
export interface IphoneNativeView {
  step: IphoneSetupStep;
  enabled: boolean;
  busy: boolean;
  message?: string;
  phone?: { udid: string; name: string; version: string };
  candidates: Array<{ udid: string; name: string; version: string }>;
}
export type IphoneSetupAction = 'check' | 'select' | 'enable' | 'disable' | 'wifi' | 'remove';
declare module './methods.ts' {
  interface Methods {
    'iphoneNative.state': { params: { device: string }; result: IphoneNativeView };
    'iphoneNative.setup': { params: { device: string; action: IphoneSetupAction; udid?: string }; result: IphoneNativeView };
  }
}
