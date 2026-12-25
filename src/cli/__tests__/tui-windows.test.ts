import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type {
  AccountRecord,
  AccountSwitcherService,
  ListAccountsResult,
  RunningProcessInfo,
  SwitchAccountOptions,
  SwitchAccountResult,
} from '../../types.ts';
import { formatSwitchResult } from '../format.ts';
import { formatAppRestartReason, getTuiMessages } from '../i18n.ts';
import { createTuiActions, type TuiSessionContext } from '../tui-actions.ts';
import { renderTuiFrame } from '../tui-view.ts';
import type { TuiMode, TuiToast, TuiViewState } from '../tui-view.ts';
import { stripAnsi, visibleLength } from '../ui-tokens.ts';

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

function makeBaseState(overrides: Partial<TuiViewState> = {}): TuiViewState {
  const work = makeAccount('work', 'alice.work@example.com');
  const personal = makeAccount('personal', 'alice.dev@example.com');
  const list: ListAccountsResult = {
    accounts: [work, personal],
    previousAccountId: null,
    status: {
      signedIn: true,
      credential: {
        format: 'go-keyring-base64',
        email: work.email,
        authMethod: 'consumer',
        expiryMs: null,
        hasRefreshToken: true,
        tokenFingerprint: work.tokenFingerprint,
        payloadFingerprint: work.payloadFingerprint,
      },
      matchedAccount: work,
      unsaved: false,
      tokenDrifted: false,
    },
  };
  return {
    list,
    runningProcesses: [],
    cursor: 1,
    mode: { kind: 'idle' },
    toast: null,
    spinnerFrame: 0,
    reducedMotion: false,
    settledAccountId: null,
    undoAlias: null,
    suggestedSaveAlias: null,
    ...overrides,
  };
}

function flattenFrame(lines: readonly string[]): string {
  return lines
    .map((line) => stripAnsi(line).replace(/[┌│├└]/g, ' '))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function renderWindows(state: TuiViewState, locale: 'en' | 'zh', columns: number = 100): string {
  return flattenFrame(renderTuiFrame(state, { columns, rows: 24, color: false, locale, platform: 'win32' }));
}

function assertWindowsForbiddenText(text: string): void {
  assert.doesNotMatch(text, /Antigravity IDE/i);
  assert.doesNotMatch(text, /taskkill|\bkill\b/i);
  assert.doesNotMatch(text, /background agy server/i);
  assert.doesNotMatch(text, /后台 agy server/);
}

void describe('Windows TUI wording', () => {
  void it('keeps close-only and Start Menu guidance for guided add in both locales', () => {
    const guided = makeBaseState({
      mode: { kind: 'guided-add', previousLabel: 'work', autoSavedAlias: null, statusHint: null },
    });
    const en = renderWindows(guided, 'en');
    assert.match(en, /Close Antigravity App only/);
    assert.match(en, /Windows Start Menu/);
    assert.doesNotMatch(en, /sign in via the Antigravity App/i);
    assertWindowsForbiddenText(en);

    const zh = renderWindows(guided, 'zh');
    assert.match(zh, /仅关闭 Antigravity App/);
    assert.match(zh, /Windows 开始菜单/);
    assert.doesNotMatch(zh, /在 Antigravity App 登录/);
    assertWindowsForbiddenText(zh);

    const nonWindows = getTuiMessages('en', 'linux').guidedAddInstructions;
    assert.match(nonWindows, /sign in via the Antigravity App/);
    assert.doesNotMatch(nonWindows, /Close Antigravity App only/);
  });

  void it('uses close & reopen wording in switch confirm hints and footers without server or IDE references', () => {
    const app: RunningProcessInfo = { pid: 99, kind: 'antigravity-app', command: 'Antigravity.exe' };
    const state = makeBaseState({
      mode: {
        kind: 'confirm-switch-running',
        expectedActiveFingerprint: null,
        target: makeAccount('personal', 'alice.dev@example.com'),
        processes: [app],
        autoSaveUnsaved: false,
      },
    });
    const en = renderWindows(state, 'en');
    assert.match(en, /Antigravity App is running/);
    assert.match(en, /closes & reopens Antigravity App after switching/);
    assert.match(en, /if reopen fails, use the Windows Start Menu/);
    assert.match(en, /\[Enter\] Switch, close & reopen Antigravity App/);
    assert.match(en, /\[s\] Switch only/);
    assert.doesNotMatch(en, /close Antigravity App only/i);
    assertWindowsForbiddenText(en);

    const zh = renderWindows(state, 'zh');
    assert.match(zh, /Antigravity App 正在运行/);
    assert.match(zh, /切换后关闭并重新打开 Antigravity App/);
    assert.match(zh, /Windows 开始菜单/);
    assert.match(zh, /\[Enter\] 切换，关闭并重新打开 Antigravity App/);
    assert.match(zh, /\[s\] 仅切换/);
    assert.doesNotMatch(zh, /仅关闭 Antigravity App/);
    assertWindowsForbiddenText(zh);

    const both = makeBaseState({
      mode: {
        kind: 'confirm-switch-running',
        expectedActiveFingerprint: null,
        target: makeAccount('personal', 'alice.dev@example.com'),
        processes: [app, { pid: 500, kind: 'agy-server', command: 'agy.exe', activeTurns: 0 }],
        autoSaveUnsaved: false,
      },
    });
    const bothEn = renderWindows(both, 'en');
    assert.match(bothEn, /closes & reopens Antigravity App/);
    assert.match(bothEn, /restart server/);
    assert.match(bothEn, /Switch, close & reopen Antigravity App & restart server/);
    assertWindowsForbiddenText(bothEn);
    const bothZh = renderWindows(both, 'zh');
    assert.match(bothZh, /关闭并重新打开 Antigravity App/);
    assert.match(bothZh, /重启服务/);
    assert.match(bothZh, /切换，关闭并重新打开 Antigravity App，并重启服务/);
    assertWindowsForbiddenText(bothZh);
  });

  void it('keeps close-only wording in guided-add confirmation hints and footers', () => {
    const app: RunningProcessInfo = { pid: 99, kind: 'antigravity-app', command: 'Antigravity.exe' };
    const state = makeBaseState({
      mode: {
        kind: 'confirm-add-running',
        expectedActiveFingerprint: null,
        processes: [app],
        probeFailed: false,
      },
    });
    const en = renderWindows(state, 'en');
    assert.match(en, /close Antigravity App only before continuing/);
    assert.match(en, /Windows Start Menu/);
    assert.match(en, /\[Enter\] Continue add \(close Antigravity App only first\)/);
    assertWindowsForbiddenText(en);

    const zh = renderWindows(state, 'zh');
    assert.match(zh, /继续前请仅关闭 Antigravity App/);
    assert.match(zh, /Windows 开始菜单/);
    assert.match(zh, /\[Enter\] 仍要继续（请先仅关闭 Antigravity App）/);
    assertWindowsForbiddenText(zh);
  });

  void it('uses close & reopen wording in working restart state and wraps within narrow terminals', () => {
    for (const locale of ['en', 'zh'] as const) {
      const label = getTuiMessages(locale, 'win32').switchPhase('restarting-app');
      const state = makeBaseState({ mode: { kind: 'working', label } });
      const wide = renderWindows(state, locale);
      assert.match(
        wide,
        locale === 'zh' ? /正在关闭并重新打开 Antigravity App/ : /Closing & reopening Antigravity App/,
      );
      assert.doesNotMatch(
        wide,
        /close-only|Closing Antigravity App only|仅关闭 Antigravity App|Gracefully restarting/i,
      );
      assertWindowsForbiddenText(wide);

      for (const columns of [44, 36] as const) {
        const lines = renderTuiFrame(state, { columns, rows: 24, color: true, locale, platform: 'win32' });
        for (const line of lines) {
          assert.ok(
            visibleLength(line) <= columns,
            `Expected <= ${columns} cols, got ${visibleLength(line)}: ${stripAnsi(line)}`,
          );
        }
        const normalized = flattenFrame(lines);
        assert.match(normalized, /Antigravity App/);
        assert.match(normalized, locale === 'zh' ? /正在关闭并重新打开/ : /Closing & reopening/);
      }
    }
  });

  void it('wraps Windows confirm and guided-add prompts within narrow widths without clipping', () => {
    const app: RunningProcessInfo = { pid: 99, kind: 'antigravity-app', command: 'Antigravity.exe' };
    const modes: TuiMode[] = [
      {
        kind: 'confirm-switch-running',
        expectedActiveFingerprint: null,
        target: makeAccount('personal', 'alice.dev@example.com'),
        processes: [app],
        autoSaveUnsaved: false,
      },
      {
        kind: 'confirm-add-running',
        expectedActiveFingerprint: null,
        processes: [app],
        probeFailed: false,
      },
      { kind: 'guided-add', previousLabel: 'work', autoSavedAlias: null, statusHint: null },
    ];
    for (const locale of ['en', 'zh'] as const) {
      for (const mode of modes) {
        for (const columns of [44, 36] as const) {
          const lines = renderTuiFrame(makeBaseState({ mode }), {
            columns,
            rows: 24,
            color: true,
            locale,
            platform: 'win32',
          });
          for (const line of lines) {
            assert.ok(
              visibleLength(line) <= columns,
              `Expected <= ${columns} cols, got ${visibleLength(line)}: ${stripAnsi(line)}`,
            );
          }
          const normalized = flattenFrame(lines);
          assert.match(normalized, /Antigravity App/);
          assertWindowsForbiddenText(normalized);
        }
      }
    }
  });

  void it('formats Windows reopened results and manual Start Menu fallbacks in both locales', () => {
    const app: RunningProcessInfo = { pid: 99, kind: 'antigravity-app', command: 'Antigravity.exe' };
    const captureReason =
      'Could not capture the Antigravity App executable path; reopen it from the Windows Start Menu.';
    const en = formatAppRestartReason(captureReason, [app], 'en', 'win32');
    assert.equal(
      en,
      'Could not locate the Antigravity App executable. Reopen Antigravity App from the Windows Start Menu.',
    );
    const zh = formatAppRestartReason(captureReason, [app], 'zh', 'win32');
    assert.equal(zh, '未能获取 Antigravity App 可执行文件路径。请从 Windows 开始菜单重新打开 Antigravity App。');
    assertWindowsForbiddenText(`${en}\n${zh}`);

    const relaunchReason = 'Failed to relaunch Antigravity App: EACCES; reopen it from the Windows Start Menu.';
    assert.equal(
      formatAppRestartReason(relaunchReason, [app], 'en', 'win32'),
      'Could not relaunch Antigravity App automatically. Reopen it from the Windows Start Menu.',
    );
    assert.equal(
      formatAppRestartReason(relaunchReason, [app], 'zh', 'win32'),
      '未能自动重新打开 Antigravity App。请从 Windows 开始菜单重新打开。',
    );
    const verifyReason =
      'Relaunched Antigravity App but did not detect a new running process; reopen it from the Windows Start Menu.';
    assert.match(
      formatAppRestartReason(verifyReason, [app], 'en', 'win32'),
      /Could not verify the relaunched Antigravity App process\. Reopen Antigravity App from the Windows Start Menu\./,
    );
    assert.match(
      formatAppRestartReason(verifyReason, [app], 'zh', 'win32'),
      /未能确认重新打开的 Antigravity App 进程正在运行。请从 Windows 开始菜单重新打开 Antigravity App。/,
    );

    const legacyReason = 'Closed Antigravity desktop app gracefully; please reopen it from Start Menu.';
    assert.equal(
      formatAppRestartReason(legacyReason, [app], 'en', 'win32'),
      'Closed Antigravity App; reopen it from the Windows Start Menu.',
    );
    assert.equal(
      formatAppRestartReason(legacyReason, [app], 'zh', 'win32'),
      '已关闭 Antigravity App，请从 Windows 开始菜单重新打开。',
    );

    const customEn = formatAppRestartReason('Reopen manually.', [app], 'en', 'win32');
    assert.match(customEn, /Could not complete automatic Antigravity App reopen/);
    assert.match(customEn, /Windows Start Menu/);
    assert.match(customEn, /Reopen manually\./);
    const customZh = formatAppRestartReason('Reopen manually.', [app], 'zh', 'win32');
    assert.match(customZh, /未能自动重新打开 Antigravity App/);
    assert.match(customZh, /Windows 开始菜单/);
    assert.match(customZh, /Reopen manually\./);

    assert.equal(formatAppRestartReason('Reopen manually.', [app], 'en', 'linux'), 'Reopen manually.');
    assert.match(formatAppRestartReason('No running desktop app detected.', [], 'en', 'win32'), /Windows Start Menu/);
    assert.match(formatAppRestartReason('No running desktop app detected.', [], 'zh', 'win32'), /Windows 开始菜单/);
    const didNotExit =
      'Antigravity desktop app did not exit gracefully; skipped force termination. Restart it manually.';
    const didNotExitEn = formatAppRestartReason(didNotExit, [app], 'en', 'win32');
    assert.equal(
      didNotExitEn,
      'Antigravity App did not close cleanly. Close it, then reopen it from the Windows Start Menu.',
    );
    assert.doesNotMatch(didNotExitEn, /force termination|Restart it manually|\.exe/i);
    const didNotExitZh = formatAppRestartReason(didNotExit, [app], 'zh', 'win32');
    assert.equal(didNotExitZh, 'Antigravity App 未能正常关闭。请先关闭，再从 Windows 开始菜单重新打开。');
    assert.doesNotMatch(didNotExitZh, /force termination|Restart it manually/i);

    const target = makeAccount('personal', 'alice.dev@example.com');
    const baseResult = {
      target,
      previousAccount: makeAccount('work', 'alice.work@example.com'),
      changed: true,
      autoSavedPrevious: false,
      runningProcesses: [app],
      serverRestarted: false,
    } as const;
    const resultWarn = formatSwitchResult(
      { ...baseResult, appRestarted: false, appRestartReason: captureReason },
      { color: false, locale: 'en', platform: 'win32' },
    );
    assert.match(
      resultWarn,
      /Could not locate the Antigravity App executable\. Reopen Antigravity App from the Windows Start Menu\./,
    );
    assertWindowsForbiddenText(resultWarn);
    const resultWarnZh = formatSwitchResult(
      { ...baseResult, appRestarted: false, appRestartReason: captureReason },
      { color: false, locale: 'zh', platform: 'win32' },
    );
    assert.match(
      resultWarnZh,
      /未能获取 Antigravity App 可执行文件路径。请从 Windows 开始菜单重新打开 Antigravity App。/,
    );
    assertWindowsForbiddenText(resultWarnZh);
    const resultRestartedEn = formatSwitchResult(
      { ...baseResult, appRestarted: true },
      { color: false, locale: 'en', platform: 'win32' },
    );
    assert.match(resultRestartedEn, /Closed and reopened Antigravity App\./);
    assert.doesNotMatch(resultRestartedEn, /Start Menu|Closed Antigravity App only/);
    assertWindowsForbiddenText(resultRestartedEn);
    const resultRestartedZh = formatSwitchResult(
      { ...baseResult, appRestarted: true },
      { color: false, locale: 'zh', platform: 'win32' },
    );
    assert.match(resultRestartedZh, /已关闭并重新打开 Antigravity App。/);
    assert.doesNotMatch(resultRestartedZh, /开始菜单|仅关闭/);
    assertWindowsForbiddenText(resultRestartedZh);

    const winEn = getTuiMessages('en', 'win32');
    const winZh = getTuiMessages('zh', 'win32');
    assert.match(winEn.toastAdded('work'), /Reopen Antigravity App from the Windows Start Menu/);
    assert.match(winZh.toastAdded('work'), /从 Windows 开始菜单重新打开 Antigravity App/);
    assert.match(winEn.toastRestartedApp, /closed & reopened Antigravity App/i);
    assert.match(winZh.toastRestartedApp, /已关闭并重新打开 Antigravity App/);
    assert.doesNotMatch(winEn.toastRestartedApp, /Start Menu/i);
    assert.doesNotMatch(winZh.toastRestartedApp, /开始菜单/);
    assert.match(winEn.switchPhase('restarting-app'), /Closing & reopening Antigravity App/);
    assert.match(winZh.switchPhase('restarting-app'), /正在关闭并重新打开 Antigravity App/);

    const linuxEn = getTuiMessages('en', 'linux');
    const linuxZh = getTuiMessages('zh', 'linux');
    assert.equal(linuxEn.footerRunningApp, '[Enter] Switch & restart App  [s] Switch only  [Esc] Cancel');
    assert.equal(linuxEn.toastRestartedApp, 'restarted App');
    assert.equal(linuxEn.switchPhase('restarting-app'), 'Gracefully restarting Antigravity desktop app...');
    assert.equal(linuxZh.toastRestartedApp, '已重启 App');
    assert.equal(linuxZh.switchPhase('restarting-app'), '正在优雅重启 Antigravity 桌面端...');
  });

  void it('passes the Windows platform through TUI switch actions for working and result states', async () => {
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
    const observedLabels: string[] = [];
    const toasts: TuiToast[] = [];
    let exitSummary = '';
    let mode: TuiMode = { kind: 'idle' };
    const result: SwitchAccountResult = {
      target,
      previousAccount: null,
      changed: true,
      autoSavedPrevious: false,
      runningProcesses: [{ pid: 99, kind: 'antigravity-app', command: 'Antigravity.exe' }],
      appRestarted: false,
      appRestartReason: 'Could not capture the Antigravity App executable path; reopen it from the Windows Start Menu.',
      serverRestarted: false,
    };
    const service = {
      switchAccount: async (_query: string, options?: SwitchAccountOptions): Promise<SwitchAccountResult> => {
        options?.onPhase?.('restarting-app');
        return result;
      },
    } as unknown as AccountSwitcherService;
    const ctx: TuiSessionContext = {
      service,
      locale: 'en',
      platform: 'win32',
      getList: () => list,
      setRunningProcesses: () => undefined,
      getMode: () => mode,
      setMode: (next) => {
        mode = next;
        if (next.kind === 'working') observedLabels.push(next.label);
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
    const actions = createTuiActions(ctx);
    await actions.executeSwitch(target, { force: true, expectedActiveFingerprint: null });

    assert.equal(observedLabels.includes(getTuiMessages('en', 'win32').switchPhase('restarting-app')), true);
    const lastToast = toasts.at(-1);
    assert.ok(lastToast !== undefined);
    assert.match(
      lastToast.text,
      /Could not locate the Antigravity App executable\. Reopen Antigravity App from the Windows Start Menu\./,
    );
    assert.match(
      exitSummary,
      /Could not locate the Antigravity App executable\. Reopen Antigravity App from the Windows Start Menu\./,
    );
    assertWindowsForbiddenText(lastToast.text);
  });
});
