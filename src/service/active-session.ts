import fs from 'node:fs';
import path from 'node:path';

import {
  ANTIGRAVITY_KEYRING_ACCOUNT,
  ANTIGRAVITY_KEYRING_SERVICE,
  ANTIGRAVITY_UNIFIED_KEYRING_ACCOUNT,
} from '../core/constants.ts';
import { assertNoSymlinkAncestorsSync, ensurePrivateDirSync, lstatIfPresentSync } from '../core/fs-utils.ts';
import { resolveUnifiedSessionMarkerPath } from '../core/paths.ts';
import type { ActiveCredentialRead, ActiveSlotSnapshot, AntigravityKeyringSlot, KeyringBackend } from '../types.ts';

export function resolveActiveSessionMarkerPath(env: NodeJS.ProcessEnv = process.env): string {
  return resolveUnifiedSessionMarkerPath(env);
}

export function slotServiceAccount(slot: AntigravityKeyringSlot): {
  readonly service: string;
  readonly account: string;
} {
  return {
    service: ANTIGRAVITY_KEYRING_SERVICE,
    account: slot === 'unified' ? ANTIGRAVITY_UNIFIED_KEYRING_ACCOUNT : ANTIGRAVITY_KEYRING_ACCOUNT,
  };
}

export function slotTargetName(slot: AntigravityKeyringSlot): string {
  const { service, account } = slotServiceAccount(slot);
  return `${service}:${account}`;
}

export function isUsableSlotSecret(raw: string | null): raw is string {
  return raw !== null && raw.trim().length > 0;
}

export async function readSlotSecret(keyring: KeyringBackend, slot: AntigravityKeyringSlot): Promise<string | null> {
  const { service, account } = slotServiceAccount(slot);
  return keyring.get(service, account);
}

export function selectActiveFromSnapshot(snapshot: ActiveSlotSnapshot): ActiveCredentialRead {
  if (isUsableSlotSecret(snapshot.unified)) {
    return { secret: snapshot.unified, slot: 'unified' };
  }
  if (isUsableSlotSecret(snapshot.legacy)) {
    return { secret: snapshot.legacy, slot: 'legacy' };
  }
  return { secret: null, slot: null };
}

export async function readActiveCredential(keyring: KeyringBackend): Promise<ActiveCredentialRead> {
  const unified = await readSlotSecret(keyring, 'unified');
  if (isUsableSlotSecret(unified)) {
    return { secret: unified, slot: 'unified' };
  }
  const legacy = await readSlotSecret(keyring, 'legacy');
  if (isUsableSlotSecret(legacy)) {
    return { secret: legacy, slot: 'legacy' };
  }
  return { secret: null, slot: null };
}

export async function readActiveSecret(keyring: KeyringBackend): Promise<string | null> {
  return (await readActiveCredential(keyring)).secret;
}

export function chooseActiveWriteSlot(
  activeSlot: AntigravityKeyringSlot | null,
  markerPresent: boolean,
): AntigravityKeyringSlot {
  if (activeSlot !== null) return activeSlot;
  return markerPresent ? 'unified' : 'legacy';
}

function assertValidMarkerEntry(markerPath: string): boolean {
  const stat = lstatIfPresentSync(markerPath);
  if (stat === null) return false;
  if (stat.isSymbolicLink()) {
    throw new Error(`Refusing to use symlink as Antigravity unified session marker: ${markerPath}`);
  }
  if (!stat.isFile()) {
    throw new Error(`Refusing to use non-regular file as Antigravity unified session marker: ${markerPath}`);
  }
  return true;
}

export function readUnifiedMarkerPresent(markerPath: string): boolean {
  assertNoSymlinkAncestorsSync(path.dirname(markerPath));
  return assertValidMarkerEntry(markerPath);
}

function ensureMarkerPresent(markerPath: string): void {
  const parentDir = path.dirname(markerPath);
  assertNoSymlinkAncestorsSync(parentDir);
  if (assertValidMarkerEntry(markerPath)) return;
  ensurePrivateDirSync(parentDir);
  const openFlags = fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | (fs.constants.O_NOFOLLOW ?? 0);
  let fd: number;
  try {
    fd = fs.openSync(markerPath, openFlags, 0o600);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST' && assertValidMarkerEntry(markerPath)) {
      return;
    }
    throw err;
  }
  try {
    if (process.platform !== 'win32') {
      fs.fchmodSync(fd, 0o600);
    }
  } finally {
    fs.closeSync(fd);
  }
}

function removeMarker(markerPath: string): void {
  assertNoSymlinkAncestorsSync(path.dirname(markerPath));
  if (!assertValidMarkerEntry(markerPath)) return;
  try {
    fs.unlinkSync(markerPath);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
}

export function setUnifiedMarker(markerPath: string, present: boolean): void {
  if (present) ensureMarkerPresent(markerPath);
  else removeMarker(markerPath);
}

export async function captureActiveSlotSnapshot(
  keyring: KeyringBackend,
  markerPath: string,
): Promise<ActiveSlotSnapshot> {
  const unified = await readSlotSecret(keyring, 'unified');
  const legacy = await readSlotSecret(keyring, 'legacy');
  const markerPresent = readUnifiedMarkerPresent(markerPath);
  return { unified, legacy, markerPresent };
}

export async function writeActiveSlotState(
  keyring: KeyringBackend,
  markerPath: string,
  targetSlot: AntigravityKeyringSlot,
  secret: string,
): Promise<void> {
  const target = slotServiceAccount(targetSlot);
  const other = slotServiceAccount(targetSlot === 'unified' ? 'legacy' : 'unified');
  await keyring.set(target.service, target.account, secret);
  await keyring.delete(other.service, other.account);
  setUnifiedMarker(markerPath, targetSlot === 'unified');
}

export async function clearActiveSlots(keyring: KeyringBackend, markerPath: string): Promise<boolean> {
  const unified = slotServiceAccount('unified');
  const legacy = slotServiceAccount('legacy');
  const unifiedDeleted = await keyring.delete(unified.service, unified.account);
  const legacyDeleted = await keyring.delete(legacy.service, legacy.account);
  setUnifiedMarker(markerPath, false);
  return unifiedDeleted || legacyDeleted;
}

export async function restoreActiveSlotSnapshot(
  keyring: KeyringBackend,
  markerPath: string,
  snapshot: ActiveSlotSnapshot,
): Promise<void> {
  const unified = slotServiceAccount('unified');
  const legacy = slotServiceAccount('legacy');
  if (snapshot.unified !== null) {
    await keyring.set(unified.service, unified.account, snapshot.unified);
  } else {
    await keyring.delete(unified.service, unified.account);
  }
  if (snapshot.legacy !== null) {
    await keyring.set(legacy.service, legacy.account, snapshot.legacy);
  } else {
    await keyring.delete(legacy.service, legacy.account);
  }
  setUnifiedMarker(markerPath, snapshot.markerPresent);
}
