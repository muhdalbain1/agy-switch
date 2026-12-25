import type { CliLocale } from '../types.ts';
import type { TuiMessages } from './i18n-tui.ts';
import { GLYPH } from './ui-tokens.ts';

const EN_WINDOWS_OVERRIDES = {
  processAppLabel: 'Antigravity App',
  confirmRunningHint: '(close Antigravity App only; reopen it from the Windows Start Menu after switching)',
  confirmRunningServerHint:
    '(close Antigravity App only if it is running, restart the agy server after switching, and reopen Antigravity App from the Windows Start Menu)',
  confirmAddRunningHint:
    '(close Antigravity App only before continuing; reopen it from the Windows Start Menu after adding)',
  guidedAddInstructions:
    'Close Antigravity App only, then run "agy login" in another terminal. Reopen Antigravity App from the Windows Start Menu after adding.',
  footerRunningApp: '[Enter] Switch & close Antigravity App only  [s] Switch only  [Esc] Cancel',
  footerRunningBoth: '[Enter] Switch, close Antigravity App only & restart server  [s] Switch only  [Esc] Cancel',
  footerAddRunning: '[Enter] Continue add (close Antigravity App only first)  [Esc] Cancel',
  toastRestartedApp: 'closed Antigravity App only (reopen it from the Windows Start Menu)',
  toastAppRestartReason: (reason: string) => `Antigravity App ${GLYPH.dot} ${reason}`,
  toastAdded: (identity: string) => `Added ${identity}. Reopen Antigravity App from the Windows Start Menu.`,
} as const;

const ZH_WINDOWS_OVERRIDES = {
  processAppLabel: 'Antigravity App',
  confirmRunningHint: '（仅关闭 Antigravity App，切换后从 Windows 开始菜单重新打开）',
  confirmRunningServerHint:
    '（仅关闭 Antigravity App（若其正在运行），切换后重启 agy server，并从 Windows 开始菜单重新打开 Antigravity App）',
  confirmAddRunningHint: '（继续前请仅关闭 Antigravity App，添加完成后从 Windows 开始菜单重新打开）',
  guidedAddInstructions:
    '请仅关闭 Antigravity App，然后在另一个终端运行 "agy login"；添加完成后从 Windows 开始菜单重新打开 Antigravity App。',
  footerRunningApp: '[Enter] 切换并仅关闭 Antigravity App  [s] 仅切换  [Esc] 取消',
  footerRunningBoth: '[Enter] 切换、仅关闭 Antigravity App 并重启服务  [s] 仅切换  [Esc] 取消',
  footerAddRunning: '[Enter] 仍要继续（请先仅关闭 Antigravity App）  [Esc] 取消',
  toastRestartedApp: '已仅关闭 Antigravity App（请从 Windows 开始菜单重新打开）',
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
            return '正在仅关闭 Antigravity App（Windows 仅关闭）... 请从 Windows 开始菜单重新打开。';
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
          return 'Closing Antigravity App only (close-only on Windows)... Reopen it from the Windows Start Menu.';
        case 'restarting-server':
          return 'Restarting agy server...';
        default:
          return base.switchPhase(phase, detail);
      }
    },
  };
}
