import assert from 'node:assert/strict';
import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { describe, it } from 'node:test';

import type { CommandResult, RunningProcessInfo } from '../../types.ts';
import { restartDesktopAppGracefully } from '../restart.ts';
import {
  captureWindowsAntigravityExecutablePath,
  isWindowsAntigravityExecutablePath,
  parseWindowsAntigravityPathOutput,
  spawnDetachedWindowsApp,
} from '../windows-reopen.ts';

const APP_PATH = 'D:\\Users\\dev\\CustomApps\\Antigravity\\Antigravity.exe';

function makeOldApp(): RunningProcessInfo {
  return {
    pid: 2048,
    kind: 'antigravity-app',
    command: 'Antigravity.exe',
    startedAt: '2026-12-08T10:00:00Z',
  };
}

function makeNewApp(): RunningProcessInfo {
  return {
    pid: 4096,
    kind: 'antigravity-app',
    command: 'Antigravity.exe',
    startedAt: '2026-12-08T10:05:00Z',
  };
}

void describe('Windows Antigravity App executable capture and relaunch', () => {
  void it('validates executable paths and parses only paths from allowed Antigravity App PIDs', () => {
    assert.equal(isWindowsAntigravityExecutablePath(APP_PATH), true);
    assert.equal(isWindowsAntigravityExecutablePath('C:\\Program Files\\Antigravity\\Antigravity.exe'), true);
    assert.equal(isWindowsAntigravityExecutablePath('Antigravity.exe'), false);
    assert.equal(isWindowsAntigravityExecutablePath('C:\\Program Files\\Antigravity IDE\\Antigravity IDE.exe'), false);
    assert.equal(isWindowsAntigravityExecutablePath('C:\\Program Files\\Other\\Other.exe'), false);
    assert.equal(isWindowsAntigravityExecutablePath('C:\\Temp\\Anti\u0007gravity\\Antigravity.exe'), false);

    const stdout = [
      '\uFEFF2048\tD:\\Users\\dev\\CustomApps\\Antigravity\\Antigravity.exe\r',
      '4096\tD:\\Other\\Antigravity.exe',
      '3072\tC:\\Windows\\System32\\Antigravity.exe',
      '2048\trelative\\Antigravity.exe',
    ].join('\n');
    assert.equal(parseWindowsAntigravityPathOutput(stdout, new Set([2048])), APP_PATH);
    assert.equal(parseWindowsAntigravityPathOutput(stdout, new Set([5000])), null);
    assert.equal(parseWindowsAntigravityPathOutput(stdout, new Set([9999])), null);
    assert.equal(parseWindowsAntigravityPathOutput('garbage', new Set([2048])), null);
  });

  void it('captures the running executable path through PowerShell and rejects probe failures', async () => {
    const calls: Array<{ command: string; args: readonly string[]; stdin?: string; timeoutMs?: number }> = [];
    const ok = await captureWindowsAntigravityExecutablePath([makeOldApp()], {
      runCommand: (command, args, options) => {
        calls.push({ command, args, stdin: options?.stdin, timeoutMs: options?.timeoutMs });
        return Promise.resolve({
          code: 0,
          stdout: `2048\t${APP_PATH}\r\n`,
          stderr: '',
        });
      },
    });
    assert.equal(ok, APP_PATH);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.command, 'powershell.exe');
    assert.deepEqual(calls[0]?.args.slice(0, 3), ['-NoProfile', '-NonInteractive', '-Command']);
    assert.match(calls[0]?.stdin ?? '', /Win32_Process/);
    assert.match(calls[0]?.stdin ?? '', /Antigravity\.exe/);
    assert.equal((calls[0]?.stdin ?? '').endsWith('\n'), true);
    assert.equal((calls[0]?.stdin ?? '').endsWith('\n\n'), false);
    assert.equal((calls[0]?.timeoutMs ?? 0) > 0 && (calls[0]?.timeoutMs ?? 0) <= 3000, true);

    const failed = await captureWindowsAntigravityExecutablePath([makeOldApp()], {
      runCommand: () => Promise.resolve({ code: 1, stdout: '', stderr: 'denied' }),
    });
    assert.equal(failed, null);

    const rejected = await captureWindowsAntigravityExecutablePath([makeOldApp()], {
      runCommand: () => Promise.reject(new Error('timeout')),
    });
    assert.equal(rejected, null);

    let called = false;
    const noApps = await captureWindowsAntigravityExecutablePath([{ pid: 500, kind: 'agy-cli', command: 'agy.exe' }], {
      runCommand: () => {
        called = true;
        return Promise.resolve({ code: 0, stdout: '', stderr: '' });
      },
    });
    assert.equal(noApps, null);
    assert.equal(called, false);
  });

  void it('spawns the captured executable detached with no arguments and unrefs it', async () => {
    class FakeChild extends EventEmitter {
      unrefCalls = 0;
      unref(): void {
        this.unrefCalls += 1;
      }
    }
    const child = new FakeChild();
    let observedCommand = '';
    let observedArgs: readonly string[] = ['sentinel'];
    let observedOptions: Record<string, unknown> = {};
    const resultPromise = spawnDetachedWindowsApp(APP_PATH, ((
      command: string,
      args: readonly string[],
      options: Record<string, unknown>,
    ) => {
      observedCommand = command;
      observedArgs = args;
      observedOptions = options;
      queueMicrotask(() => child.emit('spawn'));
      return child as unknown as ChildProcess;
    }) as unknown as Parameters<typeof spawnDetachedWindowsApp>[1]);
    const result = await resultPromise;
    assert.deepEqual(result, { ok: true });
    assert.equal(observedCommand, APP_PATH);
    assert.deepEqual(observedArgs, []);
    assert.deepEqual(observedOptions, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      cwd: 'D:\\Users\\dev\\CustomApps\\Antigravity',
    });
    assert.equal(child.unrefCalls, 1);

    let called = false;
    const invalid = await spawnDetachedWindowsApp('C:\\Temp\\NotAntigravity.exe', (() => {
      called = true;
      return child as unknown as ChildProcess;
    }) as unknown as Parameters<typeof spawnDetachedWindowsApp>[1]);
    assert.deepEqual(invalid, { ok: false, error: 'invalid executable path' });
    assert.equal(called, false);
  });

  void it('reports detached spawn errors without unrefing', async () => {
    class FakeChild extends EventEmitter {
      unrefCalls = 0;
      unref(): void {
        this.unrefCalls += 1;
      }
    }
    const child = new FakeChild();
    const result = await spawnDetachedWindowsApp(APP_PATH, (() => {
      queueMicrotask(() => {
        const err = new Error('access denied') as NodeJS.ErrnoException;
        err.code = 'EACCES';
        child.emit('error', err);
      });
      return child as unknown as ChildProcess;
    }) as unknown as Parameters<typeof spawnDetachedWindowsApp>[1]);
    assert.deepEqual(result, { ok: false, error: 'EACCES' });
    assert.equal(child.unrefCalls, 0);
  });

  void it('captures before closing, relaunches the same executable, and verifies a new process', async () => {
    let phase: 'old' | 'closed' | 'reopened' = 'old';
    const events: string[] = [];
    const taskkillArgs: Array<readonly string[]> = [];
    const runCommand = (command: string, args: readonly string[]): Promise<CommandResult> => {
      if (command === 'taskkill') {
        taskkillArgs.push(args);
        events.push(`taskkill:${args.join(' ')}`);
        phase = 'closed';
      }
      return Promise.resolve({ code: 0, stdout: '', stderr: '' });
    };
    const result = await restartDesktopAppGracefully([makeOldApp()], {
      platform: 'win32',
      waitMs: 300,
      runCommand,
      detectProcesses: () => {
        if (phase === 'old') return Promise.resolve([makeOldApp()]);
        if (phase === 'closed') return Promise.resolve([]);
        return Promise.resolve([makeNewApp()]);
      },
      captureWindowsAppPath: (procs) => {
        events.push('capture');
        assert.deepEqual(
          procs.map((p) => p.pid),
          [2048],
        );
        return Promise.resolve(APP_PATH);
      },
      relaunchWindowsApp: (executablePath) => {
        events.push(`relaunch:${executablePath}`);
        phase = 'reopened';
        return Promise.resolve({ ok: true });
      },
    });

    assert.equal(result.restarted, true);
    assert.match(result.reason, /closed and reopened/i);
    assert.deepEqual(events, ['capture', 'taskkill:/PID 2048', `relaunch:${APP_PATH}`]);
    assert.deepEqual(taskkillArgs, [['/PID', '2048']]);
    assert.equal(
      taskkillArgs.some((args) => args.some((arg) => /^\/F$/i.test(arg))),
      false,
    );
  });

  void it('keeps closing the app and returns Start Menu fallback when path capture fails', async () => {
    let closed = false;
    const events: string[] = [];
    let relaunchCalls = 0;
    const result = await restartDesktopAppGracefully([makeOldApp()], {
      platform: 'win32',
      waitMs: 300,
      runCommand: (command, args) => {
        if (command === 'taskkill') {
          events.push(`taskkill:${args.join(' ')}`);
          closed = true;
        }
        return Promise.resolve({ code: 0, stdout: '', stderr: '' });
      },
      detectProcesses: () => Promise.resolve(closed ? [] : [makeOldApp()]),
      captureWindowsAppPath: () => {
        events.push('capture');
        return Promise.resolve(null);
      },
      relaunchWindowsApp: () => {
        relaunchCalls += 1;
        return Promise.resolve({ ok: true });
      },
    });
    assert.equal(result.restarted, false);
    assert.match(result.reason, /capture.*executable path/i);
    assert.match(result.reason, /Windows Start Menu/);
    assert.deepEqual(events, ['capture', 'taskkill:/PID 2048']);
    assert.equal(relaunchCalls, 0);
  });

  void it('returns Start Menu fallback when path capture rejects', async () => {
    let closed = false;
    let relaunchCalls = 0;
    const result = await restartDesktopAppGracefully([makeOldApp()], {
      platform: 'win32',
      waitMs: 300,
      runCommand: (command) => {
        if (command === 'taskkill') closed = true;
        return Promise.resolve({ code: 0, stdout: '', stderr: '' });
      },
      detectProcesses: () => Promise.resolve(closed ? [] : [makeOldApp()]),
      captureWindowsAppPath: () => Promise.reject(new Error('probe failed')),
      relaunchWindowsApp: () => {
        relaunchCalls += 1;
        return Promise.resolve({ ok: true });
      },
    });
    assert.equal(result.restarted, false);
    assert.match(result.reason, /capture.*executable path/i);
    assert.match(result.reason, /Windows Start Menu/);
    assert.equal(closed, true);
    assert.equal(relaunchCalls, 0);
  });

  void it('returns Start Menu fallback when relaunch or new-process verification fails', async () => {
    let closed = false;
    const baseOptions = {
      platform: 'win32' as const,
      waitMs: 500,
      runCommand: () =>
        Promise.resolve({ code: 0, stdout: '', stderr: '' }).then(() => {
          closed = true;
          return { code: 0, stdout: '', stderr: '' };
        }),
      detectProcesses: () => Promise.resolve(closed ? [] : [makeOldApp()]),
      captureWindowsAppPath: () => Promise.resolve(APP_PATH),
    };

    closed = false;
    const relaunchFailed = await restartDesktopAppGracefully([makeOldApp()], {
      ...baseOptions,
      relaunchWindowsApp: () => Promise.resolve({ ok: false, error: 'EACCES' }),
    });
    assert.equal(relaunchFailed.restarted, false);
    assert.match(relaunchFailed.reason, /Failed to relaunch Antigravity App: EACCES/);
    assert.match(relaunchFailed.reason, /Windows Start Menu/);

    closed = false;
    const rejectedRelaunch = await restartDesktopAppGracefully([makeOldApp()], {
      ...baseOptions,
      relaunchWindowsApp: () => Promise.reject(new Error('spawn denied')),
    });
    assert.equal(rejectedRelaunch.restarted, false);
    assert.match(rejectedRelaunch.reason, /Failed to relaunch Antigravity App: spawn denied/);

    closed = false;
    const verificationFailed = await restartDesktopAppGracefully([makeOldApp()], {
      ...baseOptions,
      relaunchWindowsApp: () => Promise.resolve({ ok: true }),
    });
    assert.equal(verificationFailed.restarted, false);
    assert.match(verificationFailed.reason, /did not detect a new running process/i);
    assert.match(verificationFailed.reason, /Windows Start Menu/);
  });

  void it('skips relaunch when the running app does not exit gracefully', async () => {
    let relaunchCalls = 0;
    const result = await restartDesktopAppGracefully([makeOldApp()], {
      platform: 'win32',
      waitMs: 100,
      runCommand: () => Promise.resolve({ code: 0, stdout: '', stderr: '' }),
      detectProcesses: () => Promise.resolve([makeOldApp()]),
      captureWindowsAppPath: () => Promise.resolve(APP_PATH),
      relaunchWindowsApp: () => {
        relaunchCalls += 1;
        return Promise.resolve({ ok: true });
      },
    });
    assert.equal(result.restarted, false);
    assert.match(result.reason, /did not exit gracefully/i);
    assert.equal(relaunchCalls, 0);
  });
});
