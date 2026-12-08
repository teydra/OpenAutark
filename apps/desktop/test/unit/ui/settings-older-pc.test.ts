// Settings against a PC older than the interface (a phone's own page, lib/pc-floor.ts lets it in from OLDEST_PC): what
// that PC cannot save is not offered – on a 0.3.35 PC, Settings › AI has neither "your own lines" nor "Parts at once", and
// Settings › Models offers no install of Grok Build or Kimi Code. The real AiPage.tsx and ModelSetup.tsx are bundled with
// esbuild and called as functions; the elements they return are read, what they only read from is stubbed.
// Owns: these assertions. Never: renders or lays anything out.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');

const nothing = (names: string) => names.split(' ').map((name) => `export const ${name} = () => null;`).join(' ');

/** The modules replaced, by their path under src/ui. */
const STUBS: Record<string, string> = {
  'lib/store.ts': `export const systemInfo = { value: null }; export const settings = { value: undefined }; export const accounts = { value: [] };
    export const updateSettings = () => {}; export const loadModels = () => {};`,
  'lib/rpc.ts': 'export const rpc = { call: () => new Promise(() => {}) };',
  'lib/session.ts': `export const canEditOwnerSettings = () => true; export const settingsLockNote = () => '';`,
  'lib/people.ts': 'export const isPersonSession = () => false;',
  'lib/format.ts': `export const relative = () => '';`,
  'lib/dialog.tsx': nothing('choose'),
  'lib/toasts.ts': nothing('pushToast'),
  'lib/ui.tsx': nothing('Button'),
  'settings/controls.tsx': `${nothing('ActionButton Group Note PxField Row Segmented act')}
    export const useAsync = () => ({ reload: () => {} }); export const useBusy = () => [false, () => {}];`,
  'settings/ai-text-edit.tsx': nothing('TextEditor'),
  'settings/ai-texts.ts': nothing('companyLine'),
  'settings/account-actions.ts': nothing('signInStarted'),
  'settings/account-forms.tsx': nothing('ConnectionForm'),
  'settings/AccountRow.tsx': nothing('AccountRow'),
  'settings/accounts-running.ts': 'export const useAccountsRunning = () => ({});',
  'settings/SignInSheet.tsx': nothing('SignInSheet'),
  'settings/providers.ts': `export const PC_CLIS = ['claude', 'grok-cli', 'kimi-cli']; export const PROVIDER_NAMES = {};
    export const groupAccounts = () => []; ${nothing('cliRowView needsSignIn stateLabel')}`,
  'settings/extra-usage.ts': nothing('foundText'),
  'onboarding/plan-actions.tsx': `${nothing('PlanAgain PlanButtons reopenPlan usePlanRescan')}`,
  'onboarding/plan-status.ts': 'export const planFlow = { value: {} };',
  'onboarding/plan-setup.ts': `export const PLAN_PROVIDERS = ['claude'];`,
  'onboarding/sign-in-link.tsx': nothing('SignInLink'),
};

const bundle = await build({
  stdin: {
    resolveDir: UI, loader: 'ts',
    contents: `export { AiPage } from './settings/AiPage.tsx'; export { ModelSetup } from './settings/ModelSetup.tsx';
      export { systemInfo } from './lib/store.ts';`,
  },
  bundle: true, write: false, format: 'iife', globalName: 'page', jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent',
  plugins: [{
    name: 'stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /^preact\/hooks$/ }, () => ({ path: 'hooks', namespace: 'stub' }));
      esbuild.onResolve({ filter: /^\.\.?\/.*\.tsx?$/ }, (args) => {
        const file = path.resolve(args.resolveDir, args.path);
        const name = path.relative(UI, file).split(path.sep).join('/');
        return name in STUBS ? { path: name, namespace: 'stub' } : { path: file };
      });
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({
        contents: args.path === 'hooks' ? 'export const useState = (value) => [value, () => {}]; export const useEffect = () => {};' : STUBS[args.path]!,
        loader: 'js', resolveDir: UI,
      }));
    },
  }],
});

interface Element { key?: unknown; props?: Record<string, unknown> }
interface Page { AiPage(): unknown; ModelSetup(props: { everyPlan?: boolean }): unknown; systemInfo: { value: { version: string } | null } }

const context: Record<string, unknown> = {};
vm.runInNewContext(`${bundle.outputFiles[0]!.text}; globalThis.page = page;`, context);
const page = context.page as Page;

/** Every element of what a component returned, in order. */
function elements(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  const element = node as Element;
  return [element, ...elements(element.props?.children)];
}

const onPc = (version: string | null) => { page.systemInfo.value = version === null ? null : { version }; };
const groups = () => elements(page.AiPage()).map((element) => element.props?.title).filter((title): title is string => typeof title === 'string');
const rows = (everyPlan: boolean) => elements(page.ModelSetup({ everyPlan })).map((element) => element.key).filter((key): key is string => typeof key === 'string');

test('Settings › AI on a 0.3.35 PC: no "your own lines", no "Parts at once" – it cannot save them', () => {
  onPc('0.3.35');
  assert.deepEqual(groups(), ['How your team works', 'Language']);
  for (const version of ['0.3.36', '0.3.38']) {
    onPc(version);
    assert.deepEqual(groups(), ['How agents work – your own lines', 'How your team works', 'Language', 'Parts at once'], version);
  }
});

test('Settings › Models on a 0.3.35 PC: no row that installs Grok Build or Kimi Code', () => {
  onPc('0.3.35');
  assert.deepEqual(rows(true), ['claude']);
  onPc('0.3.36');
  assert.deepEqual(rows(true), ['claude', 'grok-cli', 'kimi-cli']);
  assert.deepEqual(rows(false), ['claude'], "the first run's card lists them only when found");
});

test('before the PC has said its version, nothing it might not know is offered', () => {
  onPc(null);
  assert.deepEqual(groups(), ['How your team works', 'Language']);
  assert.deepEqual(rows(true), ['claude']);
});
