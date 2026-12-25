import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type {
  AccountRecord,
  AccountSwitcherService,
  CliLocale,
  ListAccountsResult,
  SwitchAccountOptions,
  SwitchAccountResult,
} from '../../types.ts';
import { createTuiActions, type TuiActions, type TuiSessionContext } from '../tui-actions.ts';
import { handleModalKey } from '../tui-modal.ts';
import type { TuiMode, TuiToast } from '../tui-view.ts';

function makeAccount(alias: string, email: string): AccountRecord {
  return {
    id: `email:${email}`,
    alias,
    email,
    authMethod: 'consumer',
    tokenFingerprint: `fp-${alias}`,
    payloadFingerprint: `pf-${alias}`,
    savedAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-08T00:00:00Z',
    lastSwitchedAt: null,
  };
}

function makeSwitchResult(target: AccountRecord): SwitchAccountResult {
  return {
    target,
    previousAccount: makeAccount('work', 'alice.work@example.com'),
    changed: true,
    autoSavedPrevious: false,
    runningProcesses: [{ pid: 99, kind: 'antigravity-app', command: 'Antigravity.exe' }],
    appRestarted: true,
    serverRestarted: false,
  };
}

void describe('Windows switch auto-reopen TUI behavior', () => {
  void it('maps Enter to close & reopen and s to switch-only without restart flags', async () => {
    const target = makeAccount('personal', 'alice.dev@example.com');
    const calls: Array<Parameters<TuiActions['executeSwitch']>[1]> = [];
    const actions = {
      executeSwitch: async (_target: AccountRecord, opts: Parameters<TuiActions['executeSwitch']>[1]) => {
        calls.push(opts);
      },
    } as unknown as TuiActions;
    const mode: TuiMode = {
      kind: 'confirm-switch-running',
      expectedActiveFingerprint: null,
      target,
      processes: [{ pid: 99, kind: 'antigravity-app', command: 'Antigravity.exe' }],
      autoSaveUnsaved: false,
    };
    const update = (_next: TuiMode): void => undefined;

    await handleModalKey(mode, 's', actions, update, 'en');
    assert.equal(calls[0]?.restartApp, false);
    assert.equal(calls[0]?.restartServer, false);

    await handleModalKey(mode, '\r', actions, update, 'en');
    assert.equal(calls[1]?.restartApp, true);
    assert.equal(calls[1]?.restartServer, false);
  });

  void it('shows reopened result text in EN and ZH when auto-reopen succeeds', async () => {
    for (const locale of ['en', 'zh'] as const) {
      const target = makeAccount('personal', 'alice.dev@example.com');
      const list: ListAccountsResult = {
        accounts: [target],
        previousAccountId: null,
        status: {
          signedIn: false,
          credential: null,
          matchedAccount: null,
          unsaved: false,
          tokenDrifted: false,
        },
      };
      const toasts: TuiToast[] = [];
      let exitSummary = '';
      let mode: TuiMode = { kind: 'idle' };
      const result = makeSwitchResult(target);
      const service = {
        switchAccount: async (_query: string, _options?: SwitchAccountOptions): Promise<SwitchAccountResult> => result,
      } as unknown as AccountSwitcherService;
      const ctx: TuiSessionContext = {
        service,
        locale: locale as CliLocale,
        platform: 'win32',
        getList: () => list,
        setRunningProcesses: () => undefined,
        getMode: () => mode,
        setMode: (next) => {
          mode = next;
        },
        setBusy: () => undefined,
        isClosed: () => false,
        setExitSummary: (summary) => {
          exitSummary = summary;
        },
        getPreparedAdd: () => null,
        setPreparedAdd: () => undefined,
        setQuotaRefreshing: () => undefined,
        setLiveSessionQuota: () => undefined,
        suggestedSaveAlias: () => null,
        draw: () => undefined,
        ensureSpinner: () => undefined,
        clearSpinner: () => undefined,
        clearSettle: () => undefined,
        setToast: (tone, text) => {
          toasts.push({ tone, text, settled: false });
        },
        triggerSettleHighlight: () => undefined,
        refreshState: () => Promise.resolve(),
      };
      await createTuiActions(ctx).executeSwitch(target, { force: true, expectedActiveFingerprint: null });
      const lastToast = toasts.at(-1);
      assert.ok(lastToast !== undefined);
      const expected = locale === 'zh' ? /已关闭并重新打开 Antigravity App/ : /closed & reopened Antigravity App/i;
      assert.match(lastToast.text, expected);
      assert.match(exitSummary, expected);
      assert.doesNotMatch(lastToast.text, locale === 'zh' ? /开始菜单/ : /Start Menu/i);
      assert.equal(lastToast.tone, 'ok');
    }
  });
});
