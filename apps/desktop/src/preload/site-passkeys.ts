// What every website tab of the person's browser, and every frame in it, runs before the site's own code (23.12.2026): a
// site may open the system's passkey window only after a click or a key press in it. Electron opens that window for any
// request – while the page loads, for a tab out of sight, and also for the request that should wait quietly for a name
// field's suggestions ('conditional'), which Electron cannot show there. On Windows it locks Autark's whole window.
// Owns: the two requests of navigator.credentials and what a site hears about quiet requests.
// Never: reads anything outside itself – Electron sends this one function into the page as text (preload/site.ts) –,
// touches a request that is not about a passkey, or changes one it lets through.

export function sitePasskeys(): void {
  if (typeof CredentialsContainer === 'undefined' || typeof PublicKeyCredential === 'undefined') return; // not a secure page
  type Ask = (options?: CredentialRequestOptions & CredentialCreationOptions) => Promise<Credential | null>;
  const container = CredentialsContainer.prototype as unknown as { get: Ask; create: Ask };
  for (const kind of ['get', 'create'] as const) {
    const real = container[kind];
    container[kind] = function (this: CredentialsContainer, options) {
      if (!options?.publicKey) return real.call(this, options);
      if (options.mediation === 'conditional') return quiet(options.signal);
      if (navigator.userActivation.isActive) return real.call(this, options);
      return Promise.reject(new DOMException('A passkey window opens only after a click on the page.', 'NotAllowedError'));
    };
  }
  // A quiet request waits, as in a browser where nobody picks a suggestion, until the site takes it back.
  function quiet(signal?: AbortSignal | null): Promise<never> {
    return new Promise((_, reject) => {
      if (signal?.aborted) reject(signal.reason);
      else signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  }
  // A site that asks first hears that there are no quiet requests here, and shows its passkey button instead.
  const passkey = PublicKeyCredential as unknown as {
    isConditionalMediationAvailable?: () => Promise<boolean>;
    getClientCapabilities?: () => Promise<Record<string, boolean>>;
  };
  if (passkey.isConditionalMediationAvailable) passkey.isConditionalMediationAvailable = () => Promise.resolve(false);
  const can = passkey.getClientCapabilities;
  if (can) passkey.getClientCapabilities = async () => ({ ...await can.call(PublicKeyCredential), conditionalGet: false, conditionalCreate: false });
}
