import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { it } from 'node:test';
import { setImmediate } from 'node:timers/promises';

import { ANTIGRAVITY_KEYRING_ACCOUNT, ANTIGRAVITY_KEYRING_SERVICE } from '../../core/constants.ts';
import { createMemoryKeyring } from '../../keyring/memory.ts';
import { createAccountSwitcherService } from '../../service/switcher.ts';
import type { AccountQuotaSnapshot, AccountRecord, AccountSwitcherService, ListAccountsResult } from '../../types.ts';
import { createTuiActions, type TuiSessionContext } from '../tui-actions.ts';
import { renderTuiFrame, type TuiMode, type TuiToast, type TuiViewState } from '../tui-view.ts';
import { runInteractiveTui } from '../tui.ts';
import { formatTuiEmail, shouldShowFullEmail, visibleLength } from '../ui-tokens.ts';
import { makeFakeTtyStreams } from './tty.ts';

const ACTIVE_EMAIL = 'muhd@example.com';
const OTHER_EMAIL = 'alice@example.com';

function makeAccount(alias: string, email: string): AccountRecord {
  return {
    id: `email:${email}`,
    alias,
    email,
    authMethod: 'consumer',
    tokenFingerprint: `fp-${alias}`,
    payloadFingerprint: `pf-${alias}`,
    savedAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-08T00:00:00Z',
    lastSwitchedAt: null,
  };
}

function makeState(overrides: Partial<TuiViewState> = {}): TuiViewState {
  const work = makeAccount('work', ACTIVE_EMAIL);
  const personal = makeAccount('personal', OTHER_EMAIL);
  const list: ListAccountsResult = {
    accounts: [work, personal],
    previousAccountId: null,
    status: {
      signedIn: true,
      credential: {
        format: 'go-keyring-base64',
        email: work.email,
        authMethod: 'consumer',
        expiryMs: null,
        hasRefreshToken: true,
        tokenFingerprint: work.tokenFingerprint,
        payloadFingerprint: work.payloadFingerprint,
      },
      matchedAccount: work,
      unsaved: false,
      tokenDrifted: false,
    },
  };
  return {
    list,
    runningProcesses: [],
    cursor: 1,
    mode: { kind: 'idle' },
    toast: null,
    spinnerFrame: 0,
    reducedMotion: false,
    settledAccountId: null,
    undoAlias: null,
    suggestedSaveAlias: null,
    ...overrides,
  };
}

function render(state: TuiViewState, columns: number, showFullEmail: boolean): string {
  return renderTuiFrame(state, { columns, rows: 24, color: false, showFullEmail }).join('\n');
}

function makeQuotaSnapshot(): AccountQuotaSnapshot {
  return {
    capturedAt: '2026-12-08T12:00:00Z',
    source: 'agy-usage',
    buckets: [{ id: 'gemini-5h', remainingFraction: 0.8, resetTimeIso: null, resetTimeSec: null }],
  };
}

async function latestQuotaToast(showFullEmail: boolean): Promise<string> {
  const toasts: TuiToast[] = [];
  let mode: TuiMode = { kind: 'idle' };
  const list: ListAccountsResult = {
    accounts: [],
    previousAccountId: null,
    status: {
      signedIn: true,
      credential: {
        format: 'go-keyring-base64',
        email: ACTIVE_EMAIL,
        authMethod: 'consumer',
        expiryMs: null,
        hasRefreshToken: true,
        tokenFingerprint: 'tf-active',
        payloadFingerprint: 'pf-active',
      },
      matchedAccount: null,
      unsaved: false,
      tokenDrifted: false,
    },
  };
  const service = {
    isOfficialQuotaCliAvailable: () => true,
    refreshActiveQuota: () =>
      Promise.resolve({
        account: null,
        email: ACTIVE_EMAIL,
        tokenFingerprint: 'tf-active',
        quota: makeQuotaSnapshot(),
        persisted: false,
      }),
  } as unknown as AccountSwitcherService;
  const ctx: TuiSessionContext = {
    service,
    showFullEmail,
    getList: () => list,
    setRunningProcesses: () => undefined,
    getMode: () => mode,
    setMode: (next) => {
      mode = next;
    },
    setBusy: () => undefined,
    isClosed: () => false,
    setExitSummary: () => undefined,
    getPreparedAdd: () => null,
    setPreparedAdd: () => undefined,
    setQuotaRefreshing: () => undefined,
    setLiveSessionQuota: () => undefined,
    suggestedSaveAlias: () => null,
    draw: () => undefined,
    ensureSpinner: () => undefined,
    clearSpinner: () => undefined,
    clearSettle: () => undefined,
    setToast: (tone, text) => {
      toasts.push({ tone, text, settled: false });
    },
    triggerSettleHighlight: () => undefined,
    refreshState: () => Promise.resolve(),
  };
  createTuiActions(ctx).refreshQuota();
  await new Promise((resolve) => setTimeout(resolve, 10));
  return toasts.at(-1)?.text ?? '';
}

interface EmailSession {
  readonly service: AccountSwitcherService;
  readonly signIn: (name: string) => Promise<void>;
  readonly start: (env: NodeJS.ProcessEnv) => Promise<string>;
  readonly press: (key: string) => Promise<string>;
  readonly nextFrame: () => Promise<string>;
}

async function withEmailSession(check: (session: EmailSession) => Promise<void>): Promise<void> {
  const switchHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-switch-tui-email-'));
  const keyring = createMemoryKeyring();
  const service = createAccountSwitcherService({
    keyring,
    switchHome,
    env: { ...process.env, GEMINI_CLI_HOME: switchHome },
    detectProcesses: () => Promise.resolve([]),
    readPassiveQuota: () => null,
  });
  const { input, output, stdin, stdout } = makeFakeTtyStreams();
  let running: Promise<number> | undefined;
  let frame = '';
  output.on('data', (chunk: Buffer) => {
    frame = chunk.toString('utf8');
  });
  try {
    await check({
      service,
      signIn: (name) =>
        keyring.set(
          ANTIGRAVITY_KEYRING_SERVICE,
          ANTIGRAVITY_KEYRING_ACCOUNT,
          JSON.stringify({ email: `${name}@example.com` }),
        ),
      async start(env) {
        running = runInteractiveTui(service, { stdin, stdout, color: false, locale: 'en', env });
        await setImmediate();
        return frame;
      },
      async press(key) {
        input.write(key);
        await setImmediate();
        return frame;
      },
      async nextFrame() {
        await once(output, 'data', { signal: AbortSignal.timeout(5000) });
        return frame;
      },
    });
  } finally {
    if (running !== undefined) {
      input.write('\u0003');
      await running;
    }
    fs.rmSync(switchHome, { recursive: true, force: true });
  }
}

void it('accepts only explicit case-insensitive opt-in values and formats emails accordingly', () => {
  for (const value of ['1', 'true', 'TRUE', 'yes', 'YeS', 'on', 'ON']) {
    assert.equal(shouldShowFullEmail({ AGY_SWITCH_SHOW_FULL_EMAIL: value }), true, value);
  }
  for (const value of [undefined, '', '0', 'false', 'no', 'off', '2', 'enabled', ' true', 'true ']) {
    const env = value === undefined ? {} : { AGY_SWITCH_SHOW_FULL_EMAIL: value };
    assert.equal(shouldShowFullEmail(env), false, String(value));
  }
  assert.equal(formatTuiEmail(ACTIVE_EMAIL, false), 'mu***@example.com');
  assert.equal(formatTuiEmail(ACTIVE_EMAIL, true), ACTIVE_EMAIL);
});

void it('keeps active, rows, details, and confirmations masked by default', () => {
  const idle = render(makeState(), 100, false);
  assert.match(idle, /mu\*\*\*@example\.com/);
  assert.match(idle, /al\*\*\*@example\.com/);
  assert.doesNotMatch(idle, /muhd@example\.com|alice@example\.com/);

  const details = render(makeState({ details: true }), 100, false);
  assert.match(details, /mu\*\*\*@example\.com/);
  assert.doesNotMatch(details, /muhd@example\.com|alice@example\.com/);

  const remove = render(
    makeState({ mode: { kind: 'confirm-remove', target: makeAccount('personal', OTHER_EMAIL) } }),
    100,
    false,
  );
  assert.match(remove, /al\*\*\*@example\.com/);
  assert.doesNotMatch(remove, /alice@example\.com/);

  const confirm = render(
    makeState({
      mode: {
        kind: 'confirm-switch-unsaved',
        target: makeAccount('work', ACTIVE_EMAIL),
        expectedActiveFingerprint: 'fp-unsaved',
        activeEmail: OTHER_EMAIL,
        suggestedAlias: 'alice',
      },
    }),
    100,
    false,
  );
  assert.match(confirm, /al\*\*\*@example\.com -> work/);
  assert.doesNotMatch(confirm, /alice@example\.com/);
});

void it('shows full emails across active, rows, details, and confirmations with opt-in', () => {
  const idle = render(makeState(), 100, true);
  assert.match(idle, /muhd@example\.com/);
  assert.match(idle, /alice@example\.com/);
  assert.doesNotMatch(idle, /\*\*\*@example\.com/);

  const details = render(makeState({ details: true }), 100, true);
  assert.match(details, /muhd@example\.com/);
  assert.match(details, /alice@example\.com/);
  assert.doesNotMatch(details, /\*\*\*@example\.com/);

  const remove = render(
    makeState({ mode: { kind: 'confirm-remove', target: makeAccount('personal', OTHER_EMAIL) } }),
    100,
    true,
  );
  assert.match(remove, /personal <alice@example\.com>/);
  assert.doesNotMatch(remove, /\*\*\*@example\.com/);

  const confirm = render(
    makeState({
      mode: {
        kind: 'confirm-switch-unsaved',
        target: makeAccount('work', ACTIVE_EMAIL),
        expectedActiveFingerprint: 'fp-unsaved',
        activeEmail: OTHER_EMAIL,
        suggestedAlias: 'alice',
      },
    }),
    100,
    true,
  );
  assert.match(confirm, /alice@example\.com -> work/);
  assert.doesNotMatch(confirm, /\*\*\*@example\.com/);
});

void it('keeps narrow frames bounded when full emails are enabled', () => {
  const longEmail = 'muhd.long.address+tag@example.com';
  const longAccount = makeAccount('work', longEmail);
  const other = makeAccount('personal', 'alice.long.address+tag@example.com');
  const state = makeState({
    list: {
      accounts: [longAccount, other],
      previousAccountId: null,
      status: {
        signedIn: true,
        credential: {
          format: 'go-keyring-base64',
          email: longEmail,
          authMethod: 'consumer',
          expiryMs: null,
          hasRefreshToken: true,
          tokenFingerprint: longAccount.tokenFingerprint,
          payloadFingerprint: longAccount.payloadFingerprint,
        },
        matchedAccount: longAccount,
        unsaved: false,
        tokenDrifted: false,
      },
    },
  });
  const modes: Array<{ readonly state: TuiViewState; readonly mode?: TuiMode }> = [
    { state },
    { state: makeState({ ...state, details: true }) },
    { state, mode: { kind: 'confirm-remove', target: other } },
    {
      state,
      mode: {
        kind: 'confirm-switch-unsaved',
        target: longAccount,
        expectedActiveFingerprint: 'fp-unsaved',
        activeEmail: other.email,
        suggestedAlias: 'alice',
      },
    },
  ];
  for (const columns of [44, 36] as const) {
    for (const item of modes) {
      const next = item.mode === undefined ? item.state : { ...item.state, mode: item.mode };
      const lines = renderTuiFrame(next, { columns, rows: 24, color: true, showFullEmail: true });
      for (const line of lines) {
        assert.ok(visibleLength(line) <= columns, `Expected <= ${columns} cols, got ${visibleLength(line)}`);
      }
    }
  }
});

void it('formats quota result toast emails according to the opt-in flag', async () => {
  assert.equal(await latestQuotaToast(false), 'Updated quota for "mu***@example.com" via official agy usage.');
  assert.equal(await latestQuotaToast(true), `Updated quota for "${ACTIVE_EMAIL}" via official agy usage.`);
});

void it('shows full emails throughout the interactive TUI when opted in', () =>
  withEmailSession(async ({ signIn, service, start, press }) => {
    await signIn('alice');
    await service.saveCurrentAccount({ alias: 'work' });
    await signIn('bob');
    const initial = await start({ AGY_SWITCH_SHOW_FULL_EMAIL: 'TRUE' });
    assert.match(initial, /bob@example\.com/);
    assert.match(initial, /alice@example\.com/);
    assert.doesNotMatch(initial, /\*\*\*@example\.com/);

    const details = await press('i');
    assert.match(details, /work <alice@example\.com>/);
    assert.match(details, /bob@example\.com/);
    await press('\u001b');

    const confirm = await press('\r');
    assert.match(confirm, /bob@example\.com -> work/);
    await press('\u001b');

    const save = await press('s');
    assert.match(save, /Save <bob@example\.com>/);
  }));

void it('shows full emails in guided-add detection messages when opted in', () =>
  withEmailSession(async ({ signIn, start, press, nextFrame }) => {
    await start({ AGY_SWITCH_SHOW_FULL_EMAIL: 'on' });
    await press('a');
    await signIn('team');
    const detected = await nextFrame();
    assert.match(detected, /Detected <team@example\.com>/);
    assert.doesNotMatch(detected, /te\*\*\*@example\.com/);
    await press('\u001b');
  }));

void it('keeps interactive TUI emails masked for invalid opt-in values', () =>
  withEmailSession(async ({ signIn, service, start }) => {
    await signIn('alice');
    await service.saveCurrentAccount({ alias: 'work' });
    const frame = await start({ AGY_SWITCH_SHOW_FULL_EMAIL: 'enabled' });
    assert.match(frame, /al\*\*\*@example\.com/);
    assert.doesNotMatch(frame, /alice@example\.com/);
  }));
