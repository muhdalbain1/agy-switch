import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { CommandRunOptions, CommandRunner } from '../../types.ts';
import { createWindowsKeyring } from '../windows.ts';

function createRecordingRunner(scripts: string[]): CommandRunner {
  return (_command, _args, options?: CommandRunOptions) => {
    const stdin = options?.stdin ?? '';
    scripts.push(stdin);
    let stdout = 'OK\n';
    if (stdin.includes('agy-switch-health-probe')) {
      stdout = 'HEALTH_PROBE_NOT_FOUND\n';
    } else if (stdin.includes('::CredReadWithError(')) {
      stdout = 'NOT_FOUND\n';
    } else if (stdin.includes('::CredDeleteWithError(') && !stdin.includes('$failed')) {
      stdout = 'NOT_FOUND\n';
    }
    return Promise.resolve({ code: 0, stdout, stderr: '' });
  };
}

function assertCsharpErrorCaptureWrappers(script: string): void {
  assert.match(
    script,
    /public static bool CredReadWithError\([\s\S]*?bool ok = CredRead\([^;]+;\s*int lastError = Marshal\.GetLastWin32Error\(\);\s*error = ok \? 0 : lastError;\s*return ok;/,
  );
  assert.match(
    script,
    /public static bool CredWriteWithError\([\s\S]*?bool ok = CredWrite\([^;]+;\s*int lastError = Marshal\.GetLastWin32Error\(\);\s*error = ok \? 0 : lastError;\s*return ok;/,
  );
  assert.match(
    script,
    /public static bool CredDeleteWithError\([\s\S]*?bool ok = CredDelete\([^;]+;\s*int lastError = Marshal\.GetLastWin32Error\(\);\s*error = ok \? 0 : lastError;\s*return ok;/,
  );
}

void describe('Windows PowerShell stdin scripts', () => {
  void it('ends every generated script with a blank line so PS 5.1 submits the final multiline block', async () => {
    const scripts: string[] = [];
    const keyring = createWindowsKeyring({ runCommand: createRecordingRunner(scripts) });

    assert.equal(await keyring.get('gemini', 'antigravity'), null);
    await keyring.set('gemini', 'antigravity', 'dummy-secret-value');
    assert.equal(await keyring.delete('gemini', 'antigravity'), false);
    await keyring.deleteMany?.('gemini', ['dummy-one', 'dummy-two']);
    const health = await keyring.checkHealth();

    assert.equal(health.ok, true);
    assert.equal(scripts.length, 5);
    for (const [index, script] of scripts.entries()) {
      assert.equal(script.endsWith('\n\n'), true, `script ${index} must end with a blank line`);
    }
  });

  void it('captures Win32 errors inside C# wrappers and never calls GetLastWin32Error from PowerShell', async () => {
    const scripts: string[] = [];
    const keyring = createWindowsKeyring({ runCommand: createRecordingRunner(scripts) });

    assert.equal(await keyring.get('gemini', 'antigravity'), null);
    await keyring.set('gemini', 'antigravity', 'dummy-secret-value');
    assert.equal(await keyring.delete('gemini', 'antigravity'), false);
    await keyring.deleteMany?.('gemini', ['dummy-one', 'dummy-two']);
    assert.equal((await keyring.checkHealth()).ok, true);

    assert.equal(scripts.length, 5);
    for (const [index, script] of scripts.entries()) {
      assertCsharpErrorCaptureWrappers(script);
      assert.equal(script.includes('$err = 0'), true, `script ${index} must initialize $err`);
      assert.equal(
        script.includes(']::GetLastWin32Error('),
        false,
        `script ${index} must not read Win32 errors from PowerShell`,
      );
    }

    const getScript = scripts[0] ?? '';
    assert.match(
      getScript,
      /\$ok = \[AgySwitchCredInterop\]::CredReadWithError\('gemini:antigravity', 1, 0, \[ref\]\$ptr, \[ref\]\$err\)/,
    );
    assert.match(getScript, /else \{\n  if \(\$err -eq 1168\) \{\n    Write-Output 'NOT_FOUND'/);
    assert.equal((getScript.match(/Write-Output/g) ?? []).length, 2);

    const setScript = scripts[1] ?? '';
    assert.match(setScript, /\$ok = \[AgySwitchCredInterop\]::CredWriteWithError\(\[ref\]\$cred, 0, \[ref\]\$err\)/);

    const deleteScript = scripts[2] ?? '';
    assert.match(
      deleteScript,
      /\$ok = \[AgySwitchCredInterop\]::CredDeleteWithError\('gemini:antigravity', 1, 0, \[ref\]\$err\)/,
    );

    const deleteManyScript = scripts[3] ?? '';
    assert.match(
      deleteManyScript,
      /\$ok = \[AgySwitchCredInterop\]::CredDeleteWithError\(\$target, 1, 0, \[ref\]\$err\)/,
    );

    const healthScript = scripts[4] ?? '';
    assert.match(
      healthScript,
      /\$ok = \[AgySwitchCredInterop\]::CredReadWithError\('agy-switch-health-probe', 1, 0, \[ref\]\$ptr, \[ref\]\$err\)/,
    );
    assert.match(healthScript, /else \{\n  if \(\$err -eq 1168\) \{\n    Write-Output 'HEALTH_PROBE_NOT_FOUND'/);
    assert.equal(healthScript.includes("Write-Output 'HEALTH_PROBE_UNEXPECTED_FOUND'"), true);
    assert.equal((healthScript.match(/Write-Output/g) ?? []).length, 2);
  });
});
