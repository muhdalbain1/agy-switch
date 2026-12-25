import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { statSync } from 'node:fs';
import path from 'node:path';

import { defaultCommandRunner } from '../core/command-runner.ts';
import { stripTerminalControlChars } from '../core/guards.ts';
import type { CommandRunner, RunningProcessInfo, WindowsRelaunchResult } from '../types.ts';

const WINDOWS_APP_IMAGE_NAME = 'Antigravity.exe';
const DEFAULT_PATH_CAPTURE_TIMEOUT_MS = 3000;
const POWERSHELL_BIN = 'powershell.exe';
const WINDOWS_FALLBACK_APP_FOLDERS = ['antigravity', 'Antigravity'] as const;

// Windows PowerShell 5.1 `-Command -` waits for a trailing blank line to submit a multi-line stdin block.
const WINDOWS_APP_PATH_SCRIPT = `${[
  "$ErrorActionPreference = 'Stop'",
  'try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}',
  `Get-CimInstance Win32_Process -Filter "Name='${WINDOWS_APP_IMAGE_NAME}'" | ForEach-Object {`,
  '  if ($null -ne $_.ExecutablePath -and $_.ExecutablePath.Length -gt 0) {',
  '    Write-Output ("{0}`t{1}" -f $_.ProcessId, $_.ExecutablePath)',
  '  }',
  '}',
].join('\n')}\n\n`;

export interface WindowsPathCaptureOptions {
  readonly runCommand?: CommandRunner;
  readonly timeoutMs?: number;
  readonly env?: NodeJS.ProcessEnv;
  readonly fileExists?: (filePath: string) => boolean;
}

export type WindowsDetachedSpawner = (
  executablePath: string,
  args: readonly string[],
  options: Pick<SpawnOptions, 'detached' | 'stdio' | 'windowsHide' | 'cwd'>,
) => ChildProcess;

export function isWindowsAntigravityExecutablePath(rawPath: string): boolean {
  const trimmed = rawPath.trim();
  if (trimmed.length === 0 || stripTerminalControlChars(trimmed) !== trimmed) return false;
  if (!path.win32.isAbsolute(trimmed)) return false;
  return path.win32.basename(trimmed).toLowerCase() === WINDOWS_APP_IMAGE_NAME.toLowerCase();
}

function windowsPathKey(filePath: string): string {
  return path.win32.normalize(filePath).toLowerCase();
}

export function parseWindowsAntigravityPathOutput(stdout: string, allowedPids: ReadonlySet<number>): string | null {
  let agreedPath: string | null = null;
  let agreedKey: string | null = null;
  for (const rawLine of stdout.split(/\r\n|\n|\r/)) {
    const line = rawLine.replace(/^\uFEFF/, '');
    const tab = line.indexOf('\t');
    if (tab <= 0) continue;
    const pid = Number(line.slice(0, tab).trim());
    if (!Number.isInteger(pid) || pid <= 0 || !allowedPids.has(pid)) continue;
    const candidate = line.slice(tab + 1).trim();
    if (!isWindowsAntigravityExecutablePath(candidate)) continue;
    const key = windowsPathKey(candidate);
    if (agreedKey === null) {
      agreedKey = key;
      agreedPath = candidate;
    } else if (agreedKey !== key) {
      return null;
    }
  }
  return agreedPath;
}

function isRegularFile(filePath: string): boolean {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function resolveWindowsAntigravityFallbackPath(
  options: Pick<WindowsPathCaptureOptions, 'env' | 'fileExists'> = {},
): string | null {
  const env = options.env ?? process.env;
  const localAppData = env.LOCALAPPDATA?.trim() ?? '';
  if (
    localAppData.length === 0 ||
    stripTerminalControlChars(localAppData) !== localAppData ||
    !path.win32.isAbsolute(localAppData)
  ) {
    return null;
  }
  const fileExists = options.fileExists ?? isRegularFile;
  for (const folder of WINDOWS_FALLBACK_APP_FOLDERS) {
    const candidate = path.win32.join(localAppData, 'Programs', folder, WINDOWS_APP_IMAGE_NAME);
    if (!isWindowsAntigravityExecutablePath(candidate)) continue;
    try {
      if (fileExists(candidate)) return candidate;
    } catch {
      // Try the next verified fallback candidate.
    }
  }
  return null;
}

export async function captureWindowsAntigravityExecutablePath(
  processes: readonly RunningProcessInfo[],
  options: WindowsPathCaptureOptions = {},
): Promise<string | null> {
  const allowedPids = new Set(processes.filter((proc) => proc.kind === 'antigravity-app').map((proc) => proc.pid));
  if (allowedPids.size === 0) return null;
  const runCommand = options.runCommand ?? defaultCommandRunner;
  const timeoutMs = Math.max(1, options.timeoutMs ?? DEFAULT_PATH_CAPTURE_TIMEOUT_MS);
  let captured: string | null = null;
  try {
    const res = await runCommand(POWERSHELL_BIN, ['-NoProfile', '-NonInteractive', '-Command', '-'], {
      stdin: WINDOWS_APP_PATH_SCRIPT,
      timeoutMs,
    });
    if (res.code === 0) {
      captured = parseWindowsAntigravityPathOutput(res.stdout, allowedPids);
    }
  } catch {
    captured = null;
  }
  return captured ?? resolveWindowsAntigravityFallbackPath(options);
}

function spawnFailureCode(err: unknown): string {
  if (err !== null && typeof err === 'object' && 'code' in err) {
    const code = (err as { readonly code?: unknown }).code;
    if (typeof code === 'string' && /^[A-Za-z0-9_]+$/.test(code)) return code;
  }
  return 'spawn failed';
}

export function spawnDetachedWindowsApp(
  executablePath: string,
  spawnDetached: WindowsDetachedSpawner = spawn as WindowsDetachedSpawner,
): Promise<WindowsRelaunchResult> {
  return new Promise((resolve) => {
    if (!isWindowsAntigravityExecutablePath(executablePath)) {
      resolve({ ok: false, error: 'invalid executable path' });
      return;
    }
    let settled = false;
    let child: ChildProcess;
    try {
      child = spawnDetached(executablePath, [], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
        cwd: path.win32.dirname(executablePath),
      });
    } catch (err: unknown) {
      resolve({ ok: false, error: spawnFailureCode(err) });
      return;
    }
    child.once('error', (err: unknown) => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, error: spawnFailureCode(err) });
    });
    child.once('spawn', () => {
      if (settled) return;
      settled = true;
      child.unref();
      resolve({ ok: true });
    });
  });
}
