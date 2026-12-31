// Native iPhone control on the PC, separate from the app's optional test runner.
// Owns: setup steps and the settings RPC contract. Never: credentials or a control port.
export type IphoneSetupStep = 'install' | 'connect' | 'developer' | 'prepare' | 'ready';
export interface IphoneNativeView {
  step: IphoneSetupStep;
  enabled: boolean;
  busy: boolean;
  message?: string;
  phone?: { udid: string; name: string; version: string };
  candidates: Array<{ udid: string; name: string; version: string }>;
}
export type IphoneSetupAction = 'install' | 'check' | 'select' | 'prepare' | 'enable' | 'disable' | 'wifi' | 'remove';
declare module './methods.ts' {
  interface Methods {
    'iphoneNative.state': { params: { device: string }; result: IphoneNativeView };
    'iphoneNative.setup': { params: { device: string; action: IphoneSetupAction; udid?: string }; result: IphoneNativeView };
  }
}
