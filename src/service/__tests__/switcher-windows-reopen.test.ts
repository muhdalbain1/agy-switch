import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  ANTIGRAVITY_KEYRING_ACCOUNT,
  ANTIGRAVITY_KEYRING_SERVICE,
  GO_KEYRING_BASE64_PREFIX,
} from '../../core/constants.ts';
import { createMemoryKeyring } from '../../keyring/memory.ts';
import { createAccountSwitcherService } from '../switcher.ts';

function makeBlob(email: string, accessToken: string, refreshToken: string): string {
  const json = JSON.stringify({
    token: { access_token: accessToken, refresh_token: refreshToken, expiry: '2026-12-08T16:00:00Z' },
    auth_method: 'consumer',
    id_token_email: email,
  });
  return `${GO_KEYRING_BASE64_PREFIX}${Buffer.from(json, 'utf8').toString('base64')}`;
}

void describe('Windows auto-reopen switch service', () => {
  void it('keeps committed switch on auto-reopen fallback and skips restart for switch-only', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-switch-win-reopen-'));
    try {
      const keyring = createMemoryKeyring();
      const blobA = makeBlob('alice@example.com', 'at-a', 'rt-a');
      const blobB = makeBlob('bob@example.com', 'at-b', 'rt-b');
      let restartCalls = 0;
      let throwOnRestart = false;
      let restartResult: { readonly restarted: boolean; readonly reason?: string } = {
        restarted: false,
        reason: 'Could not capture the Antigravity App executable path; reopen it from the Windows Start Menu.',
      };
      const svc = createAccountSwitcherService({
        keyring,
        switchHome: home,
        env: { ...process.env, GEMINI_CLI_HOME: home },
        detectProcesses: () => Promise.resolve([{ pid: 4321, kind: 'antigravity-app', command: 'Antigravity.exe' }]),
        restartDesktopApp: () => {
          restartCalls += 1;
          if (throwOnRestart) throw new Error('probe exploded');
          return Promise.resolve(restartResult);
        },
        readPassiveQuota: () => null,
      });

      await keyring.set(ANTIGRAVITY_KEYRING_SERVICE, ANTIGRAVITY_KEYRING_ACCOUNT, blobA);
      await svc.saveCurrentAccount({ alias: 'alice' });
      await keyring.set(ANTIGRAVITY_KEYRING_SERVICE, ANTIGRAVITY_KEYRING_ACCOUNT, blobB);
      await svc.saveCurrentAccount({ alias: 'bob' });

      const fallback = await svc.switchAccount('alice', { force: true, restartApp: true });
      assert.equal(fallback.changed, true);
      assert.equal(fallback.appRestarted, false);
      assert.match(fallback.appRestartReason ?? '', /capture.*executable path/i);
      assert.equal(restartCalls, 1);
      assert.equal((await svc.getCurrentStatus()).matchedAccount?.alias, 'alice');
      assert.equal(await keyring.get(ANTIGRAVITY_KEYRING_SERVICE, ANTIGRAVITY_KEYRING_ACCOUNT), blobA);

      restartResult = { restarted: true };
      const reopened = await svc.switchAccount('bob', { force: true, restartApp: true });
      assert.equal(reopened.changed, true);
      assert.equal(reopened.appRestarted, true);
      assert.equal(reopened.appRestartReason, undefined);
      assert.equal(restartCalls, 2);

      const switchOnly = await svc.switchAccount('alice', { force: true });
      assert.equal(switchOnly.changed, true);
      assert.equal(switchOnly.appRestarted, false);
      assert.equal(switchOnly.appRestartReason, undefined);
      assert.equal(restartCalls, 2);

      throwOnRestart = true;
      const thrown = await svc.switchAccount('bob', { force: true, restartApp: true });
      assert.equal(thrown.changed, true);
      assert.equal(thrown.appRestarted, false);
      assert.match(thrown.appRestartReason ?? '', /probe exploded/);
      assert.equal(restartCalls, 3);
      assert.equal((await svc.getCurrentStatus()).matchedAccount?.alias, 'bob');
      assert.equal(await keyring.get(ANTIGRAVITY_KEYRING_SERVICE, ANTIGRAVITY_KEYRING_ACCOUNT), blobB);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});
