import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import { formatCurrentStatus } from '../../cli/format.ts';
import {
  ANTIGRAVITY_KEYRING_ACCOUNT,
  ANTIGRAVITY_KEYRING_SERVICE,
  ANTIGRAVITY_UNIFIED_KEYRING_ACCOUNT,
  GO_KEYRING_BASE64_PREFIX,
  WINDOWS_ANTIGRAVITY_TARGET,
  WINDOWS_ANTIGRAVITY_UNIFIED_TARGET,
} from '../../core/constants.ts';
import { resolveUnifiedSessionMarkerPath } from '../../core/paths.ts';
import { createMemoryKeyring } from '../../keyring/memory.ts';
import { createWindowsKeyring } from '../../keyring/windows.ts';
import type { CommandRunOptions, KeyringBackend } from '../../types.ts';
import { runDoctor } from '../doctor.ts';
import { createAccountSwitcherService } from '../switcher.ts';

function makeBlob(email: string, accessToken: string, refreshToken: string): string {
  const json = JSON.stringify({
    token: { access_token: accessToken, refresh_token: refreshToken, expiry: '2026-12-08T16:00:00Z' },
    auth_method: 'consumer',
    unified: true,
    writer_id: 'test-writer',
    id_token_email: email,
  });
  return `${GO_KEYRING_BASE64_PREFIX}${Buffer.from(json, 'utf8').toString('base64')}`;
}

function makeRoot(): { root: string; env: NodeJS.ProcessEnv; markerPath: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-switch-unified-'));
  const env = { ...process.env, HOME: root, USERPROFILE: root, GEMINI_CLI_HOME: root };
  return { root, env, markerPath: resolveUnifiedSessionMarkerPath(env) };
}

function setMarker(markerPath: string, present: boolean): void {
  if (present) {
    fs.mkdirSync(path.dirname(markerPath), { recursive: true });
    fs.writeFileSync(markerPath, '', { mode: 0o600 });
    return;
  }
  fs.rmSync(markerPath, { force: true });
}

async function setUnified(keyring: KeyringBackend, secret: string | null): Promise<void> {
  if (secret === null) await keyring.delete(ANTIGRAVITY_KEYRING_SERVICE, ANTIGRAVITY_UNIFIED_KEYRING_ACCOUNT);
  else await keyring.set(ANTIGRAVITY_KEYRING_SERVICE, ANTIGRAVITY_UNIFIED_KEYRING_ACCOUNT, secret);
}

async function setLegacy(keyring: KeyringBackend, secret: string | null): Promise<void> {
  if (secret === null) await keyring.delete(ANTIGRAVITY_KEYRING_SERVICE, ANTIGRAVITY_KEYRING_ACCOUNT);
  else await keyring.set(ANTIGRAVITY_KEYRING_SERVICE, ANTIGRAVITY_KEYRING_ACCOUNT, secret);
}

async function slots(keyring: KeyringBackend): Promise<{ unified: string | null; legacy: string | null }> {
  return {
    unified: await keyring.get(ANTIGRAVITY_KEYRING_SERVICE, ANTIGRAVITY_UNIFIED_KEYRING_ACCOUNT),
    legacy: await keyring.get(ANTIGRAVITY_KEYRING_SERVICE, ANTIGRAVITY_KEYRING_ACCOUNT),
  };
}

void describe('Antigravity unified keyring compatibility', () => {
  void it('reads and saves unified-only sessions and reports them in doctor and current', async () => {
    const { root, env, markerPath } = makeRoot();
    try {
      const keyring = createMemoryKeyring();
      const blob = makeBlob('alice@example.com', 'at-alice', 'rt-alice-secret');
      await setUnified(keyring, blob);
      setMarker(markerPath, true);
      const svc = createAccountSwitcherService({
        keyring,
        switchHome: path.join(root, 'switch-home'),
        env,
        detectProcesses: () => Promise.resolve([]),
        readPassiveQuota: () => null,
      });

      const status = await svc.getCurrentStatus();
      assert.equal(status.signedIn, true);
      assert.equal(status.credential?.email, 'alice@example.com');
      assert.equal((await svc.probeActiveCredential())?.email, 'alice@example.com');
      const saved = await svc.saveCurrentAccount({ alias: 'alice' });
      assert.equal(saved.created, true);
      assert.equal(saved.account.email, 'alice@example.com');

      const currentText = formatCurrentStatus(await svc.getCurrentStatus(), { color: false });
      assert.match(currentText, /alice@example\.com/);
      assert.doesNotMatch(currentText, /No active Antigravity session/i);

      const report = await runDoctor({
        keyring,
        switchHome: path.join(root, 'switch-home'),
        env,
        detectProcesses: () => Promise.resolve([]),
      });
      const active = report.checks.find((c) => c.id === 'active-session');
      assert.equal(report.ok, true);
      assert.equal(active?.severity, 'ok');
      assert.match(active?.summary ?? '', /alice@example\.com/);
      assert.match(active?.detail ?? '', /gemini:antigravity-unified/);
      assert.equal(JSON.stringify(report).includes('rt-alice-secret'), false);
      assert.equal(JSON.stringify(report).includes(GO_KEYRING_BASE64_PREFIX), false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  void it('keeps legacy-only sessions working and clears a stale unified marker on switch', async () => {
    const { root, env, markerPath } = makeRoot();
    try {
      const keyring = createMemoryKeyring();
      const blobA = makeBlob('alice@example.com', 'at-a', 'rt-a');
      const blobB = makeBlob('bob@example.com', 'at-b', 'rt-b');
      const svc = createAccountSwitcherService({
        keyring,
        switchHome: path.join(root, 'switch-home'),
        env,
        detectProcesses: () => Promise.resolve([]),
        readPassiveQuota: () => null,
      });
      await setLegacy(keyring, blobA);
      await svc.saveCurrentAccount({ alias: 'alice' });
      await setLegacy(keyring, blobB);
      await svc.saveCurrentAccount({ alias: 'bob' });
      setMarker(markerPath, true);

      assert.equal((await svc.getCurrentStatus()).credential?.email, 'bob@example.com');
      const result = await svc.switchAccount('alice');
      assert.equal(result.changed, true);
      assert.deepEqual(await slots(keyring), { unified: null, legacy: blobA });
      assert.equal(fs.existsSync(markerPath), false);

      const report = await runDoctor({
        keyring,
        switchHome: path.join(root, 'switch-home'),
        env,
        detectProcesses: () => Promise.resolve([]),
      });
      const active = report.checks.find((c) => c.id === 'active-session');
      assert.match(active?.detail ?? '', /gemini:antigravity(?:\s|\.)/);
      assert.doesNotMatch(active?.detail ?? '', /gemini:antigravity-unified/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  void it('prefers unified over legacy when both slots exist and removes the stale slot on switch', async () => {
    const { root, env, markerPath } = makeRoot();
    try {
      const keyring = createMemoryKeyring();
      const blobA = makeBlob('alice@example.com', 'at-a', 'rt-a');
      const blobB = makeBlob('bob@example.com', 'at-b', 'rt-b');
      const svc = createAccountSwitcherService({
        keyring,
        switchHome: path.join(root, 'switch-home'),
        env,
        detectProcesses: () => Promise.resolve([]),
        readPassiveQuota: () => null,
      });
      await setLegacy(keyring, blobA);
      await svc.saveCurrentAccount({ alias: 'alice' });
      await setLegacy(keyring, blobB);
      await svc.saveCurrentAccount({ alias: 'bob' });

      await setUnified(keyring, blobA);
      await setLegacy(keyring, blobB);
      setMarker(markerPath, false);
      assert.equal((await svc.getCurrentStatus()).credential?.email, 'alice@example.com');

      const duplicateReport = await runDoctor({
        keyring,
        switchHome: path.join(root, 'switch-home'),
        env,
        detectProcesses: () => Promise.resolve([]),
      });
      assert.match(
        duplicateReport.checks.find((c) => c.id === 'active-session')?.detail ?? '',
        /Duplicate credential also present in gemini:antigravity/,
      );

      const switched = await svc.switchAccount('bob');
      assert.equal(switched.changed, true);
      assert.deepEqual(await slots(keyring), { unified: blobB, legacy: null });
      assert.equal(fs.existsSync(markerPath), true);
      assert.equal((await svc.getCurrentStatus()).credential?.email, 'bob@example.com');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  void it('preserves exact prior unified/legacy/marker state on failed switch rollback', async () => {
    const { root, env, markerPath } = makeRoot();
    try {
      const base = createMemoryKeyring();
      const blobA = makeBlob('alice@example.com', 'at-a', 'rt-a');
      const blobStale = makeBlob('stale@example.com', 'at-stale', 'rt-stale');
      const blobB = makeBlob('bob@example.com', 'at-b', 'rt-b');
      const svc = createAccountSwitcherService({
        keyring: base,
        switchHome: path.join(root, 'switch-home'),
        env,
        detectProcesses: () => Promise.resolve([]),
        readPassiveQuota: () => null,
      });
      await setLegacy(base, blobA);
      await svc.saveCurrentAccount({ alias: 'alice' });
      await setLegacy(base, blobB);
      await svc.saveCurrentAccount({ alias: 'bob' });

      await setUnified(base, blobA);
      await setLegacy(base, blobStale);
      setMarker(markerPath, false);
      let failLegacyDelete = true;
      const flaky: KeyringBackend = {
        platform: 'memory',
        get: (s, a) => base.get(s, a),
        set: (s, a, secret) => base.set(s, a, secret),
        checkHealth: () => base.checkHealth(),
        async delete(s, a) {
          if (failLegacyDelete && s === ANTIGRAVITY_KEYRING_SERVICE && a === ANTIGRAVITY_KEYRING_ACCOUNT) {
            failLegacyDelete = false;
            throw new Error('simulated stale-slot delete failure');
          }
          return base.delete(s, a);
        },
      };
      const flakySvc = createAccountSwitcherService({
        keyring: flaky,
        switchHome: path.join(root, 'switch-home'),
        env,
        detectProcesses: () => Promise.resolve([]),
        readPassiveQuota: () => null,
      });

      await assert.rejects(() => flakySvc.switchAccount('bob'), /simulated stale-slot delete failure/);
      assert.deepEqual(await slots(base), { unified: blobA, legacy: blobStale });
      assert.equal(fs.existsSync(markerPath), false);
      assert.equal((await svc.getCurrentStatus()).credential?.email, 'alice@example.com');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  void it('handles neither-present state and selects write slot from the unified marker', async () => {
    const { root, env, markerPath } = makeRoot();
    try {
      const keyring = createMemoryKeyring();
      const blob = makeBlob('alice@example.com', 'at-a', 'rt-a');
      const svc = createAccountSwitcherService({
        keyring,
        switchHome: path.join(root, 'switch-home'),
        env,
        detectProcesses: () => Promise.resolve([]),
        readPassiveQuota: () => null,
      });
      setMarker(markerPath, false);
      const signedOut = await svc.getCurrentStatus();
      assert.equal(signedOut.signedIn, false);
      assert.match(formatCurrentStatus(signedOut, { color: false }), /No active Antigravity session/i);
      const signedOutReport = await runDoctor({
        keyring,
        switchHome: path.join(root, 'switch-home'),
        env,
        detectProcesses: () => Promise.resolve([]),
      });
      const activeCheck = signedOutReport.checks.find((c) => c.id === 'active-session');
      assert.equal(activeCheck?.severity, 'warn');
      assert.match(activeCheck?.summary ?? '', /gemini:antigravity-unified and gemini:antigravity/);
      assert.deepEqual(await svc.logoutActiveAccount(), { cleared: false, autoSavedAccount: null });

      await setLegacy(keyring, blob);
      await svc.saveCurrentAccount({ alias: 'alice' });
      await setLegacy(keyring, null);
      setMarker(markerPath, false);
      await svc.switchAccount('alice');
      assert.deepEqual(await slots(keyring), { unified: null, legacy: blob });
      assert.equal(fs.existsSync(markerPath), false);

      await setLegacy(keyring, null);
      setMarker(markerPath, true);
      await svc.switchAccount('alice');
      assert.deepEqual(await slots(keyring), { unified: blob, legacy: null });
      assert.equal(fs.existsSync(markerPath), true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  void it('clears both slots and the marker on logout and guided add prepare/rollback', async () => {
    const { root, env, markerPath } = makeRoot();
    try {
      const keyring = createMemoryKeyring();
      const blobA = makeBlob('alice@example.com', 'at-a', 'rt-a');
      const blobB = makeBlob('bob@example.com', 'at-b', 'rt-b');
      const blobStale = makeBlob('stale@example.com', 'at-stale', 'rt-stale');
      const svc = createAccountSwitcherService({
        keyring,
        switchHome: path.join(root, 'switch-home'),
        env,
        detectProcesses: () => Promise.resolve([]),
        readPassiveQuota: () => null,
      });
      await setUnified(keyring, blobA);
      setMarker(markerPath, true);
      await svc.saveCurrentAccount({ alias: 'alice' });

      await setLegacy(keyring, blobStale);
      const prepared = await svc.prepareAddAccount({ discardUnsaved: true });
      assert.deepEqual(await slots(keyring), { unified: null, legacy: null });
      assert.equal(fs.existsSync(markerPath), false);
      assert.equal(await svc.rollbackAddAccount(prepared), true);
      assert.deepEqual(await slots(keyring), { unified: blobA, legacy: blobStale });
      assert.equal(fs.existsSync(markerPath), true);

      const preparedAgain = await svc.prepareAddAccount({ discardUnsaved: true });
      await setUnified(keyring, blobB);
      setMarker(markerPath, true);
      assert.equal(await svc.rollbackAddAccount(preparedAgain), false);
      assert.deepEqual(await slots(keyring), { unified: blobB, legacy: null });
      assert.equal(fs.existsSync(markerPath), true);

      const logout = await svc.logoutActiveAccount({ discardUnsaved: true });
      assert.equal(logout.cleared, true);
      assert.deepEqual(await slots(keyring), { unified: null, legacy: null });
      assert.equal(fs.existsSync(markerPath), false);

      setMarker(markerPath, true);
      const orphanLogout = await svc.logoutActiveAccount({ discardUnsaved: true });
      assert.equal(orphanLogout.cleared, false);
      assert.equal(fs.existsSync(markerPath), false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  void it('rejects symlink unified markers during doctor inspection and exposes Windows targets', async () => {
    const { root, env, markerPath } = makeRoot();
    try {
      const keyring = createMemoryKeyring();
      const blob = makeBlob('alice@example.com', 'at-a', 'rt-a');
      await setUnified(keyring, blob);
      fs.mkdirSync(path.dirname(markerPath), { recursive: true });
      const target = path.join(root, 'dummy-target');
      fs.writeFileSync(target, '', 'utf8');
      fs.symlinkSync(target, markerPath);
      const report = await runDoctor({
        keyring,
        switchHome: path.join(root, 'switch-home'),
        env,
        detectProcesses: () => Promise.resolve([]),
      });
      const active = report.checks.find((c) => c.id === 'active-session');
      assert.equal(active?.severity, 'fail');
      assert.match(active?.detail ?? '', /symlink/i);
      assert.equal(JSON.stringify(report).includes('rt-a'), false);

      assert.equal(WINDOWS_ANTIGRAVITY_UNIFIED_TARGET, 'gemini:antigravity-unified');
      assert.equal(WINDOWS_ANTIGRAVITY_TARGET, 'gemini:antigravity');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  void it('generates mocked Windows keyring scripts for the unified account target only', async () => {
    const scripts: string[] = [];
    const argLists: string[] = [];
    const keyring = createWindowsKeyring({
      runCommand: (_command, args: readonly string[], options?: CommandRunOptions) => {
        const stdin = options?.stdin ?? '';
        scripts.push(stdin);
        argLists.push(args.join(' '));
        let stdout = 'OK\n';
        if (stdin.includes('::CredReadWithError(')) stdout = 'NOT_FOUND\n';
        else if (stdin.includes('::CredDeleteWithError(')) stdout = 'NOT_FOUND\n';
        return Promise.resolve({ code: 0, stdout, stderr: '' });
      },
    });

    assert.equal(await keyring.get(ANTIGRAVITY_KEYRING_SERVICE, ANTIGRAVITY_UNIFIED_KEYRING_ACCOUNT), null);
    await keyring.set(ANTIGRAVITY_KEYRING_SERVICE, ANTIGRAVITY_UNIFIED_KEYRING_ACCOUNT, 'dummy-unified-secret');
    assert.equal(await keyring.delete(ANTIGRAVITY_KEYRING_SERVICE, ANTIGRAVITY_UNIFIED_KEYRING_ACCOUNT), false);

    assert.equal(scripts.length, 3);
    assert.match(scripts[0] ?? '', /CredReadWithError\('gemini:antigravity-unified'/);
    assert.match(scripts[1] ?? '', /TargetName = 'gemini:antigravity-unified'/);
    assert.match(scripts[1] ?? '', /UserName = 'antigravity-unified'/);
    assert.match(scripts[2] ?? '', /CredDeleteWithError\('gemini:antigravity-unified'/);
    assert.equal(
      scripts.some((script) => script.includes("'gemini:antigravity'")),
      false,
    );
    assert.equal(
      argLists.some((args) => args.includes('dummy-unified-secret')),
      false,
    );
    for (const script of scripts) assert.equal(script.endsWith('\n\n'), true);
  });
});
