// AccountService's input and dependency shapes, its additions to the AccountService contract and the
// default account labels per provider (split from service.ts, B-044 integration).
// Owns: these shapes. Never: behaviour – the service is accounts/service.ts – or the names themselves (shared/model/providers.ts).

import type { Clock, EngineRegistry, Logger, Paths } from '../contracts.ts';
import type { Bus } from '../bus.ts';
import type { Db } from '../db/database.ts';
import type { Numbers } from '../numbers/types.ts';
import type { Account, ProviderId } from '../../shared/model/providers.ts';
import type { Supervisor } from '../system/supervisor.ts';
import type { CliInstallDeps } from './cli-installs.ts';
import type { AwaySignIn, ResetOutcome } from '../../shared/api/methods-providers.ts';
import type { SignInOptions, SignInStart } from './sign-in-flows.ts';
import type { ExecutableFinder } from './executables.ts';
import type { DetectDeps } from './detect.ts';
import type { SignInDeps } from './sign-in.ts';
import type { SecretPort } from './connect.ts';
import type { EndpointTestInput } from './endpoint-test.ts';
import type { ProviderSettings } from './provider-file.ts';
import type { EndpointTestDeps, EndpointTestResult } from './endpoint-test.ts';

export interface AddAccountInput {
  provider: ProviderId; label?: string; apiKey?: string; baseUrl?: string;
  /** PR5: use the provider key in this environment variable (ENV_KEY_PROVIDERS) – read when needed, never stored. */
  envVar?: string;
  /** PR5 "Add again": the dismissed login in the provider's default CLI home that detection found on this PC. */
  detected?: boolean;
  /** A key shown under this plan account (ProviderEntry.planAccountId) – display only. */
  planAccountId?: string;
  /** The fake engine's own row (runtime/main.ts): no connection of settings.json, so demo profiles keep "compatible:<model>". */
  demoEngine?: boolean;
}

declare module '../contracts/models.ts' {
  interface AccountService {
    /** Addition (PR5): `envVar` connects a key from the environment, `detected` adds a dismissed login found on this PC again. B-051: `signInUrl` = the page a CLI sign-in printed (never stored). */
    /** `fresh`: the person's own click – a CLI sign-in of the picked entry still running ends and a new one opens the browser (sign-in.ts). */
    add(input: AddAccountInput, options?: Omit<SignInOptions, 'page'> & { as?: string }): Promise<Account & { signInUrl?: string } & AwaySignIn>;
    /**
     * B-051 L4: `page` – also the sign-in page the CLI printed (the person's own UI only; agent tools never ask for it).
     * B-091 `away`: the person is on another device (their phone) and finishes the sign-in there (`code`/`paste`/`confirm`, sign-in.ts);
     * 2.1.110 `returns`: their phone app takes the page's answer itself, so no code is needed; `device`: that phone.
     */
    login(id: string, options?: SignInOptions): Promise<SignInStart>;
    /** B-091 (optional so simple fakes stay valid): the code the sign-in page showed, handed to the running away sign-in; `device`: who hands it over (none: this PC). */
    loginCode?(id: string, code: string, device?: string): Promise<{ ok: boolean }>;
    /** 2.1.110 (optional like loginCode): the page's answer the phone app took, on to the CLI that waits for it. */
    loginReturn?(id: string, query: string, device?: string): Promise<{ ok: boolean }>;
    /** 2.1.110 (optional like loginCode): the away sign-in this device started that still waits for the person. */
    pendingLogin?(device: string): ({ id: string; url: string } & AwaySignIn) | undefined;
    /** 3.1.93 (optional like loginCode): the person closed the sheet; `ended`: the program ended with it. */
    cancelLogin?(id: string, device?: string): Promise<{ ended: boolean }>;
    /** B-044 (optional so simple fakes stay valid): redeems one banked Codex reset after the person confirmed (resets.ts). */
    useReset?(id: string, creditId?: string): Promise<ResetOutcome>;
    /** B-044 (optional like useReset): an API endpoint's models and one tiny chat turn, before it is saved (endpoint-test.ts). */
    test?(input: EndpointTestInput, as?: string): Promise<EndpointTestResult>;
  }
}

export interface AccountServiceDeps {
  /** Desktop: other companies with the same local profile may still have pre-shared plan homes. */
  app?: Pick<import('../../shared/api/host-bridge.ts').AppInfo, 'dataDir' | 'companies'>;
  /**
   * `accounts`: this PC's logins folder (the plans' homes); `data` → the empty engine folder CLIs start in (system/paths.ts
   * engineCwd); without it temp, else the OS temp.
   */
  db: Db; bus: Bus; clock: Clock; paths: Pick<Paths, 'accounts'> & Partial<Pick<Paths, 'data' | 'temp'>>; log?: Logger;
  engines: () => EngineRegistry; // lazy: the registry also depends on this service (apiKey)
  finder: ExecutableFinder; supervisor: Supervisor; secrets: SecretPort;
  /** Users and devices by number: whose device a login was signed in on (signer.ts); absent (tests): this person's. */
  numbers?: Numbers;
  /** One call into another company on this PC (removed-logins.ts; default root/companies.ts callCompany). */
  callCompany?: typeof import('../root/companies.ts').callCompany;
  /** settings.json: its `providers` section is where API connections live (provider-file.ts); absent (tests): they stay in the table. */
  settings?: ProviderSettings;
  detectDeps?: Partial<DetectDeps>;
  env?: NodeJS.ProcessEnv;
  /** The user's home folder, where the CLIs' default homes are (default os.homedir(); tests: a folder without logins). */
  homeDir?: string;
  version?: string; // what ACP sign-in probes report as the client version
  mkdir?: (dir: string) => Promise<void>;
  /** Demo/test mode: the deterministic fake engine serves 'compatible' accounts; real logins are never detected. */
  demo?: boolean;
  /** The model a chat would take on a tested endpoint (routing/test-model.ts). */
  chatModel?: EndpointTestDeps['chatModel'];
  /** An isolated test profile installs no CLI by itself (default: the runtime's WORKFORCE_TEST_DATA, like engines/cli-update.ts). */
  testProfile?: boolean;
  /** Task 2.1.101: this runtime is Autark's Linux on a phone (HostApi.noScreen) – where its own CLI copies live (accounts/phone-install.ts). */
  phone?: CliInstallDeps['phone'];
  /** Platform and PATH lookup of the sign-in terminal window (tests). */
  terminal?: SignInDeps['terminal'];
  /** B-051 L4: how long add()/login() wait for the sign-in page a CLI prints (default sign-in.ts URL_WAIT_MS; tests 0). */
  signInUrlMs?: number;
  /** B-049 F3: the folder for ACP plan CLIs' replacement system prompts (system/paths.ts enginePromptDir); none = no CLI's own prompt is replaced. */
  enginePrompts?: string;
}

