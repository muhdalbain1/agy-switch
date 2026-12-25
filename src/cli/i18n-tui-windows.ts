import type { CliLocale } from '../types.ts';
import type { TuiMessages } from './i18n-tui.ts';
import { GLYPH } from './ui-tokens.ts';

const EN_WINDOWS_OVERRIDES = {
  processAppLabel: 'Antigravity App',
  confirmRunningHint: '(closes & reopens Antigravity App after switching; if reopen fails, use the Windows Start Menu)',
  confirmRunningServerHint:
    '(closes & reopens Antigravity App if running and restarts the agy server after switching; if reopen fails, use the Windows Start Menu)',
  confirmAddRunningHint:
    '(close Antigravity App only before continuing; reopen it from the Windows Start Menu after adding)',
  guidedAddInstructions:
    'Close Antigravity App only, then run "agy login" in another terminal. Reopen Antigravity App from the Windows Start Menu after adding.',
  footerRunningApp: '[Enter] Switch, close & reopen Antigravity App  [s] Switch only  [Esc] Cancel',
  footerRunningBoth: '[Enter] Switch, close & reopen Antigravity App & restart server  [s] Switch only  [Esc] Cancel',
  footerAddRunning: '[Enter] Continue add (close Antigravity App only first)  [Esc] Cancel',
  toastRestartedApp: 'closed & reopened Antigravity App',
  toastAppRestartReason: (reason: string) => `Antigravity App ${GLYPH.dot} ${reason}`,
  toastAdded: (identity: string) => `Added ${identity}. Reopen Antigravity App from the Windows Start Menu.`,
} as const;

const ZH_WINDOWS_OVERRIDES = {
  processAppLabel: 'Antigravity App',
  confirmRunningHint: '（切换后关闭并重新打开 Antigravity App；若重新打开失败，请从 Windows 开始菜单手动打开）',
  confirmRunningServerHint:
    '（若 Antigravity App 正在运行，切换后关闭并重新打开它，并重启 agy server；若重新打开失败，请从 Windows 开始菜单手动打开）',
  confirmAddRunningHint: '（继续前请仅关闭 Antigravity App，添加完成后从 Windows 开始菜单重新打开）',
  guidedAddInstructions:
    '请仅关闭 Antigravity App，然后在另一个终端运行 "agy login"；添加完成后从 Windows 开始菜单重新打开 Antigravity App。',
  footerRunningApp: '[Enter] 切换，关闭并重新打开 Antigravity App  [s] 仅切换  [Esc] 取消',
  footerRunningBoth: '[Enter] 切换，关闭并重新打开 Antigravity App，并重启服务  [s] 仅切换  [Esc] 取消',
  footerAddRunning: '[Enter] 仍要继续（请先仅关闭 Antigravity App）  [Esc] 取消',
  toastRestartedApp: '已关闭并重新打开 Antigravity App',
  toastAppRestartReason: (reason: string) => `Antigravity App ${GLYPH.dot} ${reason}`,
  toastAdded: (identity: string) => `已添加 ${identity}。请从 Windows 开始菜单重新打开 Antigravity App。`,
} as const;

export function applyWindowsTuiMessages(locale: CliLocale, base: TuiMessages): TuiMessages {
  if (locale === 'zh') {
    return {
      ...base,
      ...ZH_WINDOWS_OVERRIDES,
      switchPhase: (phase, detail) => {
        switch (phase) {
          case 'restarting-app':
            return '正在关闭并重新打开 Antigravity App...';
          case 'restarting-server':
            return '正在重启 agy server...';
          default:
            return base.switchPhase(phase, detail);
        }
      },
    };
  }
  return {
    ...base,
    ...EN_WINDOWS_OVERRIDES,
    switchPhase: (phase, detail) => {
      switch (phase) {
        case 'restarting-app':
          return 'Closing & reopening Antigravity App...';
        case 'restarting-server':
          return 'Restarting agy server...';
        default:
          return base.switchPhase(phase, detail);
      }
    },
  };
}
