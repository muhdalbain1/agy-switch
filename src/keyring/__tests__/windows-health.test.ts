import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { CommandRunOptions, CommandResult, CommandRunner } from '../../types.ts';
import { createWindowsKeyring } from '../windows.ts';

interface RecordedCall {
  readonly command: string;
  readonly args: readonly string[];
  readonly stdin?: string;
}

function createHealthRunner(response: CommandResult | Error, calls: RecordedCall[]): CommandRunner {
  return (command, args, options?: CommandRunOptions) => {
    calls.push({ command, args, stdin: options?.stdin });
    if (response instanceof Error) return Promise.reject(response);
    return Promise.resolve(response);
  };
}

void describe('Windows keyring health probe', () => {
  void it('reports healthy when the non-mutating CredRead probe returns ERROR_NOT_FOUND (1168)', async () => {
    const calls: RecordedCall[] = [];
    const runner = createHealthRunner({ code: 0, stdout: 'HEALTH_PROBE_NOT_FOUND\n', stderr: '' }, calls);
    const keyring = createWindowsKeyring({ runCommand: runner });

    const health = await keyring.checkHealth();

    assert.equal(health.ok, true);
    assert.equal(health.backend, 'Windows Credential Manager (advapi32.dll)');
    assert.equal(calls.length, 1);
    const stdin = calls[0]?.stdin ?? '';
    assert.equal(calls[0]?.command, 'powershell.exe');
    assert.equal(calls[0]?.args.join(' ').includes('agy-switch-health-probe'), false);
    assert.equal(stdin.includes('AgySwitchCredInterop'), true);
    assert.equal(stdin.includes('::CredReadWithError('), true);
    assert.equal(stdin.includes("'agy-switch-health-probe'"), true);
    assert.equal(stdin.includes('1168'), true);
    assert.equal(stdin.includes('::CredWriteWithError('), false);
    assert.equal(stdin.includes('::CredDeleteWithError('), false);
    assert.equal(stdin.includes(']::GetLastWin32Error('), false);
  });

  void it('returns unhealthy when PowerShell exits non-zero', async () => {
    const calls: RecordedCall[] = [];
    const runner = createHealthRunner({ code: 1, stdout: 'HEALTH_PROBE_NOT_FOUND\n', stderr: 'script failure' }, calls);
    const keyring = createWindowsKeyring({ runCommand: runner });

    const health = await keyring.checkHealth();

    assert.equal(health.ok, false);
    assert.match(health.detail, /exit 1/);
  });

  void it('returns unhealthy on unexpected stdout', async () => {
    const calls: RecordedCall[] = [];
    const runner = createHealthRunner({ code: 0, stdout: 'HEALTH_PROBE_UNEXPECTED_FOUND\n', stderr: '' }, calls);
    const keyring = createWindowsKeyring({ runCommand: runner });

    const health = await keyring.checkHealth();

    assert.equal(health.ok, false);
    assert.match(health.detail, /Unexpected response/);
  });

  void it('returns unhealthy on empty stdout instead of treating it as not found', async () => {
    const calls: RecordedCall[] = [];
    const runner = createHealthRunner({ code: 0, stdout: '', stderr: '' }, calls);
    const keyring = createWindowsKeyring({ runCommand: runner });

    const health = await keyring.checkHealth();

    assert.equal(health.ok, false);
    assert.match(health.detail, /Unexpected response/);
  });

  void it('returns unhealthy on unexpected stderr even with successful exit', async () => {
    const calls: RecordedCall[] = [];
    const runner = createHealthRunner(
      { code: 0, stdout: 'HEALTH_PROBE_NOT_FOUND\n', stderr: 'warning from interop' },
      calls,
    );
    const keyring = createWindowsKeyring({ runCommand: runner });

    const health = await keyring.checkHealth();

    assert.equal(health.ok, false);
  });

  void it('returns unhealthy on interop compile or Credential Manager errors', async () => {
    const calls: RecordedCall[] = [];
    const runner = createHealthRunner(
      {
        code: 1,
        stdout: '',
        stderr: 'Add-Type : Cannot add type. CredRead health probe failed with Win32 error 5',
      },
      calls,
    );
    const keyring = createWindowsKeyring({ runCommand: runner });

    const health = await keyring.checkHealth();

    assert.equal(health.ok, false);
    assert.equal(JSON.stringify(health).includes('Win32 error 5'), false);
  });

  void it('returns unhealthy on timeout or rejected command without leaking error text', async () => {
    const calls: RecordedCall[] = [];
    const secret = 'health-probe-secret-must-not-leak';
    const runner = createHealthRunner(new Error(`Command timed out after 8000ms: powershell.exe ${secret}`), calls);
    const keyring = createWindowsKeyring({ runCommand: runner });

    const health = await keyring.checkHealth();

    assert.equal(health.ok, false);
    assert.equal(JSON.stringify(health).includes(secret), false);
    assert.equal(calls[0]?.args.join(' ').includes(secret), false);
  });

  void it('never echoes secret values from stderr in generic health output', async () => {
    const calls: RecordedCall[] = [];
    const secret = 'opaque-windows-secret-token-xyz';
    const runner = createHealthRunner(
      { code: 0, stdout: 'HEALTH_PROBE_NOT_FOUND\n', stderr: `interop error ${secret}` },
      calls,
    );
    const keyring = createWindowsKeyring({ runCommand: runner });

    const health = await keyring.checkHealth();

    assert.equal(health.ok, false);
    assert.equal(JSON.stringify(health).includes(secret), false);
    assert.equal(calls[0]?.args.join(' ').includes(secret), false);
  });
});
