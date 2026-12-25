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
    } else if (stdin.includes('::CredRead(')) {
      stdout = 'NOT_FOUND\n';
    } else if (stdin.includes('::CredDelete(') && !stdin.includes('$failed')) {
      stdout = 'NOT_FOUND\n';
    }
    return Promise.resolve({ code: 0, stdout, stderr: '' });
  };
}

void describe('Windows PowerShell stdin scripts', () => {
  void it('ends every generated script with a blank line so PS 5.1 submits the final multiline block', async () => {
    const scripts: string[] = [];
    const keyring = createWindowsKeyring({ runCommand: createRecordingRunner(scripts) });

    assert.equal(await keyring.get('gemini', 'antigravity'), null);
    await keyring.set('gemini', 'antigravity', 'dummy-secret-value');
    assert.equal(await keyring.delete('gemini', 'antigravity'), false);
    const deleteMany = keyring.deleteMany;
    assert.ok(deleteMany);
    await deleteMany('gemini', ['dummy-one', 'dummy-two']);
    const health = await keyring.checkHealth();

    assert.equal(health.ok, true);
    assert.equal(scripts.length, 5);
    for (const [index, script] of scripts.entries()) {
      assert.equal(script.endsWith('\n\n'), true, `script ${index} must end with a blank line`);
    }
  });

  void it('captures CredRead success and Win32 error immediately before branching in get and checkHealth', async () => {
    const scripts: string[] = [];
    const keyring = createWindowsKeyring({ runCommand: createRecordingRunner(scripts) });

    assert.equal(await keyring.get('gemini', 'antigravity'), null);
    assert.equal((await keyring.checkHealth()).ok, true);

    for (const script of scripts) {
      assert.match(
        script,
        /\$ok = \[AgySwitchCredInterop\]::CredRead\([^\n]+\)\n\$err = \[System\.Runtime\.InteropServices\.Marshal\]::GetLastWin32Error\(\)/,
      );
    }
    const getScript = scripts[0] ?? '';
    assert.match(getScript, /else \{\n  if \(\$err -eq 1168\) \{\n    Write-Output 'NOT_FOUND'/);
    assert.equal(getScript.includes('Write-Output'), true);
    assert.equal((getScript.match(/Write-Output/g) ?? []).length, 2);

    const healthScript = scripts[1] ?? '';
    assert.match(healthScript, /else \{\n  if \(\$err -eq 1168\) \{\n    Write-Output 'HEALTH_PROBE_NOT_FOUND'/);
    assert.equal(healthScript.includes("Write-Output 'HEALTH_PROBE_UNEXPECTED_FOUND'"), true);
    assert.equal((healthScript.match(/Write-Output/g) ?? []).length, 2);
  });
});
