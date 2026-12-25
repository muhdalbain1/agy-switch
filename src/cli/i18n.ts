import type { CliLocale, RunningProcessInfo } from '../types.ts';

export { formatSwitchPhaseText, getTuiMessages } from './i18n-tui.ts';
export type { TuiMessages } from './i18n-tui.ts';

const VALID_EN_TAGS: ReadonlySet<string> = new Set(['en', 'en-us', 'en-gb']);
const VALID_ZH_TAGS: ReadonlySet<string> = new Set(['zh', 'zh-cn', 'zh-hans', 'zh-hant', 'zh-tw', 'zh-hk']);

export function normalizeCliLocale(raw: string | undefined): CliLocale | null {
  if (raw === undefined) return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/\.(utf-?8)$/i, '')
    .replaceAll('_', '-');
  if (VALID_EN_TAGS.has(cleaned)) return 'en';
  if (VALID_ZH_TAGS.has(cleaned)) return 'zh';
  return null;
}

export function resolveCliLocale(flagLang: CliLocale | undefined): CliLocale {
  return flagLang ?? 'en';
}

export function formatAppRestartReason(
  reason: string,
  processes: readonly RunningProcessInfo[],
  locale: CliLocale,
  platform: NodeJS.Platform = process.platform,
): string {
  const windows = platform === 'win32';
  const closedGracefully = /closed antigravity desktop app gracefully/i.test(reason);
  const didNotExit = /did not exit gracefully|skipped force termination/i.test(reason);
  const notRunning = /desktop app is not running/i.test(reason);
  const captureFailed = /could not capture .*executable path/i.test(reason);
  const relaunchFailed = reason.toLowerCase().includes('failed to relaunch antigravity');
  const verifyFailed = /did not detect a new .*process/i.test(reason);
  if (locale === 'en') {
    if (!windows) return reason;
    if (captureFailed) {
      return 'Could not locate the Antigravity App executable. Reopen Antigravity App from the Windows Start Menu.';
    }
    if (relaunchFailed) {
      return 'Could not relaunch Antigravity App automatically. Reopen it from the Windows Start Menu.';
    }
    if (verifyFailed) {
      return 'Could not verify the relaunched Antigravity App process. Reopen Antigravity App from the Windows Start Menu.';
    }
    if (closedGracefully) return 'Closed Antigravity App; reopen it from the Windows Start Menu.';
    if (didNotExit) {
      return 'Antigravity App did not close cleanly. Close it, then reopen it from the Windows Start Menu.';
    }
    if (notRunning || !processes.some((p) => p.kind === 'antigravity-app')) {
      return 'No running Antigravity App detected; open it from the Windows Start Menu when needed.';
    }
    return `Could not complete automatic Antigravity App reopen. Reopen it from the Windows Start Menu. ${reason}`;
  }
  if (windows) {
    if (captureFailed)
      return '未能获取 Antigravity App 可执行文件路径。请从 Windows 开始菜单重新打开 Antigravity App。';
    if (relaunchFailed) return '未能自动重新打开 Antigravity App。请从 Windows 开始菜单重新打开。';
    if (verifyFailed) {
      return '未能确认重新打开的 Antigravity App 进程正在运行。请从 Windows 开始菜单重新打开 Antigravity App。';
    }
    if (closedGracefully) return '已关闭 Antigravity App，请从 Windows 开始菜单重新打开。';
    if (didNotExit) {
      return 'Antigravity App 未能正常关闭。请先关闭，再从 Windows 开始菜单重新打开。';
    }
    if (notRunning || !processes.some((p) => p.kind === 'antigravity-app')) {
      return '未检测到正在运行的 Antigravity App，请从 Windows 开始菜单重新打开。';
    }
    return `未能自动重新打开 Antigravity App。请从 Windows 开始菜单重新打开。系统提示：${reason}`;
  }
  if (!processes.some((p) => p.kind === 'antigravity-app')) {
    return '未检测到正在运行的 Antigravity 桌面端，请手动打开。';
  }
  return `请手动重启桌面端。系统提示：${reason}`;
}

export function formatServerRestartReason(
  reason: string,
  processes: readonly RunningProcessInfo[],
  locale: CliLocale,
  platform: NodeJS.Platform = process.platform,
): string {
  const windows = platform === 'win32';
  if (locale === 'en') {
    return windows ? reason.replaceAll('background agy server', 'agy server') : reason;
  }
  let text: string;
  if (reason === 'No running background agy server detected.' || reason === 'Background agy server is not running.') {
    text = '未检测到正在运行的后台 agy server。';
  } else if (reason.startsWith('Could not verify whether background agy server has active turns')) {
    text = '无法确认后台 agy server 是否有活跃轮次，已跳过自动重启，请手动执行 "agy server restart --wait"。';
  } else {
    const activeTurnsMatch = /^Background agy server has (\d+) active turns?/i.exec(reason);
    if (activeTurnsMatch?.[1] !== undefined) {
      text = `后台 agy server 当前有 ${activeTurnsMatch[1]} 个活跃轮次，已跳过自动重启以免打断任务，请稍后执行 "agy server restart --wait"。`;
    } else if (!processes.some((p) => p.kind === 'agy-server')) {
      text = '未检测到正在运行的后台 agy server。';
    } else {
      text = `请手动重启后台 agy server（agy server restart）。系统提示：${reason}`;
    }
  }
  return windows ? text.replaceAll('后台 agy server', 'agy server') : text;
}

export interface QuotaMessages {
  readonly windowResetSuffix: string;
  readonly compactResetFull: string;
  readonly compactResetShort: string;
  readonly activeSessionFallback: string;
  readonly sourceOfficial: string;
  readonly sourceHudCache: string;
  readonly cachedFallbackNote: string;
  readonly bucketResetOffline: string;
  readonly bucketResetsIn: (duration: string) => string;
  readonly bucketFull: string;
}

const QUOTA_MESSAGES: Readonly<Record<CliLocale, QuotaMessages>> = {
  en: {
    windowResetSuffix: ' (reset)',
    compactResetFull: '100% (reset)',
    compactResetShort: '100% rst',
    activeSessionFallback: 'active session',
    sourceOfficial: 'official agy usage',
    sourceHudCache: 'agy-hud local cache',
    cachedFallbackNote: '  Official "agy" CLI not found on PATH; showing last locally cached quota snapshot.',
    bucketResetOffline: 'window reset (calculated offline)',
    bucketResetsIn: (duration) => `resets in ${duration}`,
    bucketFull: 'full',
  },
  zh: {
    windowResetSuffix: ' (已重置)',
    compactResetFull: '100% (已重置)',
    compactResetShort: '100% 重置',
    activeSessionFallback: '当前会话',
    sourceOfficial: '官方 agy usage',
    sourceHudCache: 'agy-hud 本地缓存',
    cachedFallbackNote: '  PATH 中未找到官方 "agy" CLI，当前展示最近一次本地缓存额度快照。',
    bucketResetOffline: '窗口已重置（离线推算）',
    bucketResetsIn: (duration) => `${duration} 后重置`,
    bucketFull: '满额',
  },
};

export function getQuotaMessages(locale: CliLocale = 'en'): QuotaMessages {
  return QUOTA_MESSAGES[locale];
}
