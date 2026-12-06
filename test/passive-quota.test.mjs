import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { createPassiveQuotaSandbox } from './helpers/passive-quota-sandbox.mjs';

const require = createRequire(import.meta.url);
const cdp = require('../src/cdp');
const i18nLocales = require('../src/i18n-locales');

test('passive quota reads live v2.37.0 modelQuotaApi.queries and userStatus with zero automatic 25s polling', async () => {
  const futureSec = BigInt(1_796_205_377);
  const env = createPassiveQuotaSandbox({
    initialStoreState: {
      cascadeTrajectorySummaries: {
        '99999999-9999-4999-8999-999999999999': { stepCount: 2, lastModifiedTime: '2026-12-02T10:00:00Z' },
      },
      modelQuotaApi: { queries: {} },
      userStatus: {
        cascadeModelConfigData: {
          clientModelConfigs: [
            {
              label: 'Gemini 4 Neon (High)',
              modelId: 'gemini-4-neon-high',
              disabled: false,
              quotaInfo: { remainingFraction: 0.8808, resetTime: { seconds: futureSec, nanos: 0 } },
            },
          ],
        },
      },
      credits: { useAICredits: false, availableCredits: 0, minimumCreditAmountForUsage: 50 },
    },
  });

  try {
    const res = vm.runInNewContext(
      cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        language: 'zh-CN',
        mascot: 'off',
        usageStatsEnabled: true,
        inlineStats: true,
        ringMode: 'quota',
        hudBottomBar: true,
      }),
      env.sandbox,
    );
    assert.equal(res?.status, 'ok');
    await new Promise((r) => setTimeout(r, 80));

    // 1. Cold modelQuotaApi.queries ({}) passively reads userStatus.clientModelConfigs (88%) with ZERO RPC calls
    assert.equal(env.getQuotaRpcCalls(), 0, 'Initial mount must not call retrieveUserQuotaSummary');
    const ringBtn = env.footer.querySelector('.ag-cs-context-ring');
    const botBar = env.card.querySelector('.ag-cs-hud-bottom-bar');
    assert.equal(ringBtn?.getAttribute('data-ring-mode'), 'quota');
    assert.equal(ringBtn?.querySelector('span')?.textContent, '88%');
    assert.ok(botBar?.innerHTML.includes('88%'), `Expected bottom HUD bar to show 88%, got ${botBar?.innerHTML}`);
    assert.equal(env.sandbox.window.__agClaudeStudio.getState().quotaSource, 'userStatus');

    // 2. Zero 25s automatic polling: advance clock well past 25s / 120s / 300s, fire pollTimer, open popover & periodic selector
    for (const stepMs of [30_000, 90_000, 200_000]) {
      env.advanceTimeMs(stepMs);
      env.fireAllIntervals();
      await new Promise((r) => setTimeout(r, 30));
    }
    ringBtn.dispatch('click');
    await new Promise((r) => setTimeout(r, 40));
    let pop = env.body.querySelector('.ag-cs-ctx-popover');
    assert.ok(pop, 'Expected context popover to open');
    assert.equal(pop.querySelector('.is-active')?.getAttribute('data-ctx-tab'), 'quotas');
    assert.ok(pop.innerHTML.includes('本地缓存'), 'Expected Local cache indicator in quotas tab');

    env.sandbox.window.__agClaudeStudio.refreshConfig({
      ...cdp.DEFAULT_CONFIG,
      language: 'zh-CN',
      mascot: 'off',
      usageStatsEnabled: true,
      inlineStats: true,
      ringMode: 'quota-used',
      hudBottomBar: true,
    });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(ringBtn?.querySelector('span')?.textContent, '12%');
    assert.equal(env.getQuotaRpcCalls(), 0, 'Advancing time >300s, polling ticks, config refresh, and opening quotas tab must make 0 RPC calls');

    // 3. When host natively populates store.modelQuotaApi.queries (`all` key), UI passively updates with 0 RPC calls
    env.setStoreState({
      cascadeTrajectorySummaries: {
        '99999999-9999-4999-8999-999999999999': { stepCount: 2, lastModifiedTime: '2026-12-02T10:05:00Z' },
      },
      modelQuotaApi: {
        queries: {
          all: {
            status: 'fulfilled',
            endpointName: 'getModelQuota',
            startedTimeStamp: 1_796_200_320_000,
            fulfilledTimeStamp: 1_796_200_320_250,
            data: {
              groups: [
                {
                  displayName: 'Gemini',
                  buckets: [
                    {
                      bucketId: 'b5h',
                      window: '5h',
                      disabled: false,
                      remaining: { case: 'remainingFraction', value: 0.64 },
                      resetTime: { seconds: futureSec, nanos: 0 },
                    },
                  ],
                },
              ],
              isInitialized: true,
            },
          },
        },
      },
      userStatus: {
        cascadeModelConfigData: {
          clientModelConfigs: [
            {
              label: 'Gemini 4 Neon (High)',
              modelId: 'gemini-4-neon-high',
              disabled: false,
              quotaInfo: { remainingFraction: 0.8808, resetTime: { seconds: futureSec, nanos: 0 } },
            },
          ],
        },
      },
    });
    await new Promise((r) => setTimeout(r, 220));

    assert.equal(env.getQuotaRpcCalls(), 0, 'Host store modelQuotaApi update must be read passively with 0 RPC calls');
    assert.equal(env.sandbox.window.__agClaudeStudio.getState().quotaSource, 'modelQuotaApi');
    assert.equal(ringBtn?.querySelector('span')?.textContent, '36%', 'quota-used ring should reflect 100 - 64 = 36%');
    assert.ok(botBar?.innerHTML.includes('64%'), `Expected bottom HUD bar to update to 64%, got ${botBar?.innerHTML}`);
    pop = env.body.querySelector('.ag-cs-ctx-popover');
    assert.ok(pop?.innerHTML.includes('64.0%'), 'Open quotas popover should reactively show updated host 64.0%');

    // Clean teardown removes intervals, store subscription, and popover
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, env.sandbox);
    assert.equal(env.getIntervals().size, 0, 'All intervals must be cleared on remove');
    assert.equal(env.getStoreSubscribersCount(), 0, 'Redux store subscription must be unsubscribed on remove');
    assert.equal(env.body.querySelector('.ag-cs-ctx-popover'), null, 'Popover must be removed on teardown');
  } finally {
    env.cleanup();
  }
});

test('manual quota refresh works on explicit user click, enforces 180s cooldown with gentle feedback, and deduplicates concurrent clicks', async () => {
  let pendingResolve = null;
  const responses = [
    {
      groups: [
        {
          displayName: 'Gemini',
          buckets: [{ bucketId: 'b5h', window: '5h', remaining: { case: 'remainingFraction', value: 0.55 } }],
        },
      ],
    },
    {
      groups: [
        {
          displayName: 'Gemini',
          buckets: [{ bucketId: 'b5h', window: '5h', remaining: { case: 'remainingFraction', value: 0.49 } }],
        },
      ],
    },
  ];

  const env = createPassiveQuotaSandbox({
    initialStoreState: {
      cascadeTrajectorySummaries: {
        '99999999-9999-4999-8999-999999999999': { stepCount: 2, lastModifiedTime: '2026-12-02T10:00:00Z' },
      },
      modelQuotaApi: { queries: {} },
      userStatus: {},
    },
    onManualQuotaFetch(_req, callNum) {
      if (callNum === 1) {
        return new Promise((resolve) => {
          pendingResolve = () => resolve(responses[0]);
        });
      }
      return Promise.resolve(responses[1]);
    },
  });

  try {
    const res = vm.runInNewContext(
      cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        language: 'zh-CN',
        mascot: 'off',
        usageStatsEnabled: true,
        inlineStats: true,
        ringMode: 'quota',
        hudBottomBar: true,
      }),
      env.sandbox,
    );
    assert.equal(res?.status, 'ok');
    await new Promise((r) => setTimeout(r, 70));

    // Cold empty host store: 0 RPCs, clean passive empty state in quotas tab
    assert.equal(env.getQuotaRpcCalls(), 0);
    const ringBtn = env.footer.querySelector('.ag-cs-context-ring');
    ringBtn.dispatch('click');
    await new Promise((r) => setTimeout(r, 40));

    let pop = env.body.querySelector('.ag-cs-ctx-popover');
    assert.ok(pop?.innerHTML.includes('暂无本地配额缓存'), 'Cold store must show gentle passive empty hint');
    assert.equal(env.getQuotaRpcCalls(), 0);

    // 1. Explicit click + concurrent double-click while RPC is in-flight -> deduplicated to 1 RPC
    const manualBtn = pop.querySelector('button[data-ctx-act="refresh-quota"]');
    assert.ok(manualBtn, 'Expected manual quota refresh button in quotas tab');
    manualBtn.dispatch('click');
    await new Promise((r) => setTimeout(r, 10));
    pop.querySelector('button[data-ctx-act="refresh-quota"]')?.dispatch('click');
    assert.equal(env.getQuotaRpcCalls(), 1, 'Concurrent clicks while in-flight must deduplicate into 1 RPC');
    assert.ok(typeof pendingResolve === 'function');
    pendingResolve();
    await new Promise((r) => setTimeout(r, 50));

    assert.equal(env.getQuotaRpcCalls(), 1);
    assert.equal(env.sandbox.window.__agClaudeStudio.getState().quotaSource, 'manual');
    assert.ok(pop.innerHTML.includes('55.0%'), 'Manual refresh must render 55.0% quota');
    assert.ok(pop.innerHTML.includes('已手动刷新'), 'Expected manual source label after refresh');
    assert.ok(
      pop.querySelector('button[data-ctx-act="refresh-quota"]')?.classList.contains('is-cooldown'),
      'Manual refresh button should enter cooldown state immediately after refresh',
    );
    assert.equal(ringBtn?.querySelector('span')?.textContent, '55%');

    // 2. Clicking within 180s cooldown (+10s) makes 0 RPC calls and displays gentle cooldown feedback
    env.advanceTimeMs(10_000);
    pop.querySelector('button[data-ctx-act="refresh-quota"]').dispatch('click');
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(env.getQuotaRpcCalls(), 1, 'Click at +10s must be blocked by 180s cooldown');
    const hint = pop.querySelector('.ag-cs-ctx-quota-hint');
    assert.ok(hint, 'Expected gentle cooldown feedback element');
    assert.equal(hint.getAttribute('data-kind'), 'cooldown');
    assert.ok(hint.textContent.includes('2分50秒'), `Expected ~2m50s wait text, got: ${hint.textContent}`);

    // 3. Top-bar refresh button at +179s ALSO respects 180s cooldown (0 extra quota RPCs)
    env.advanceTimeMs(169_000); // total 179s
    pop.querySelector('button[data-ctx-act="refresh"]').dispatch('click');
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(env.getQuotaRpcCalls(), 1, 'Top-bar refresh at +179s must still obey 180s cooldown');
    assert.equal(
      pop.querySelector('button[data-ctx-act="refresh"]')?.getAttribute('data-action-state'),
      'cooldown',
    );

    // 4. Advancing past 180s (+2s -> total 181s) allows a fresh manual refresh
    env.advanceTimeMs(2_000);
    pop.querySelector('button[data-ctx-act="refresh-quota"]').dispatch('click');
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(env.getQuotaRpcCalls(), 2, 'Manual refresh after 180s cooldown must succeed');
    assert.ok(pop.innerHTML.includes('49.0%'), 'Second manual refresh must render updated 49.0% quota');
    assert.equal(ringBtn?.querySelector('span')?.textContent, '49%');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, env.sandbox);
  } finally {
    env.cleanup();
  }
});

test('all 5 locales provide passive quota empty, source, and cooldown messages', () => {
  for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en', 'ja']) {
    const ui = i18nLocales.getUiStrings(lang);
    assert.ok(ui.quotaPassiveEmpty, `${lang} missing quotaPassiveEmpty`);
    assert.ok(ui.quotaManualRefreshBtn, `${lang} missing quotaManualRefreshBtn`);
    assert.ok(ui.quotaManualRefreshTitle, `${lang} missing quotaManualRefreshTitle`);
    assert.ok(ui.quotaSourceHost, `${lang} missing quotaSourceHost`);
    assert.ok(ui.quotaSourceManual, `${lang} missing quotaSourceManual`);
    assert.ok(ui.quotaRefreshingLabel, `${lang} missing quotaRefreshingLabel`);
    assert.ok(ui.quotaRefreshUnavailable, `${lang} missing quotaRefreshUnavailable`);
    assert.equal(typeof ui.quotaCooldownMsg, 'function', `${lang} missing quotaCooldownMsg`);
    assert.equal(typeof ui.quotaCooldownShort, 'function', `${lang} missing quotaCooldownShort`);
    assert.ok(ui.quotaFallbackWindowLabel, `${lang} missing quotaFallbackWindowLabel`);
    assert.equal(typeof ui.quotaPoolModelsCount, 'function', `${lang} missing quotaPoolModelsCount`);
    assert.ok(ui.quotaCooldownMsg('2m').includes('2m'));
    assert.ok(ui.quotaCooldownShort('2m').includes('2m'));
    assert.ok(ui.quotaPoolModelsCount(6).includes('6'));
  }
});

test('style.css keeps turns/sub/tool/quota lists in vertical column rule detached from .ag-cs-ctx-sec-head', () => {
  const css = cdp.readCss();
  // 1. .ag-cs-ctx-turns-list, .ag-cs-ctx-sub-list, .ag-cs-ctx-tool-list, .ag-cs-ctx-quota-list share flex-direction: column
  const listRule = css.match(
    /\.ag-cs-ctx-turns-list,\s*\.ag-cs-ctx-sub-list,\s*\.ag-cs-ctx-tool-list,\s*\.ag-cs-ctx-quota-list\s*\{([^}]+)\}/,
  );
  assert.ok(listRule, 'Expected combined vertical list rule for turns/sub/tool/quota lists');
  assert.match(listRule[1], /flex-direction:\s*column/);

  // 2. None of the 3 list selectors may be attached to .ag-cs-ctx-sec-head
  const secHeadMatch = css.match(/([^{}]*\.ag-cs-ctx-sec-head[^{}]*)\{([^}]+)\}/);
  assert.ok(secHeadMatch, 'Expected standalone .ag-cs-ctx-sec-head rule');
  const secHeadSelector = secHeadMatch[1];
  assert.doesNotMatch(secHeadSelector, /\.ag-cs-ctx-turns-list/);
  assert.doesNotMatch(secHeadSelector, /\.ag-cs-ctx-sub-list/);
  assert.doesNotMatch(secHeadSelector, /\.ag-cs-ctx-tool-list/);
  assert.match(secHeadMatch[2], /justify-content:\s*space-between/);
});

test('manual refresh handles sync throw without lockup, preserves prior snapshot on readFailed/empty, discards post-teardown response, and yields to newer host userStatus', async () => {
  const futureSec = BigInt(1_796_205_377);
  let mode = 'sync-throw';
  let deferredResolve = null;

  const initialConfigs = [
    {
      label: 'Gemini 4 Neon (High)',
      modelId: 'gemini-4-neon-high',
      disabled: false,
      quotaInfo: { remainingFraction: 0.82, resetTime: { seconds: futureSec, nanos: 0 } },
    },
  ];

  const env = createPassiveQuotaSandbox({
    initialStoreState: {
      cascadeTrajectorySummaries: {
        '99999999-9999-4999-8999-999999999999': { stepCount: 2, lastModifiedTime: '2026-12-02T10:00:00Z' },
      },
      modelQuotaApi: { queries: {} },
      // Nested state.userStatus.userStatus with BigInt resetTime
      userStatus: {
        userStatus: {
          userTier: { name: 'AI Pro' },
          cascadeModelConfigData: { clientModelConfigs: initialConfigs },
        },
      },
    },
    onManualQuotaFetch() {
      if (mode === 'sync-throw') {
        throw new Error('sync transport boom');
      }
      if (mode === 'read-failed') {
        return Promise.resolve({
          readFailed: true,
          groups: [{ displayName: 'Gemini', buckets: [{ window: '5h', remaining: { case: 'remainingFraction', value: 0.01 } }] }],
        });
      }
      if (mode === 'empty-groups') {
        return Promise.resolve({ groups: [] });
      }
      if (mode === 'valid-manual') {
        return Promise.resolve({
          groups: [
            {
              displayName: 'Gemini',
              buckets: [{ bucketId: 'b5h', window: '5h', remaining: { case: 'remainingFraction', value: 0.58 } }],
            },
          ],
        });
      }
      if (mode === 'deferred') {
        return new Promise((resolve) => {
          deferredResolve = resolve;
        });
      }
      return Promise.resolve({ groups: [] });
    },
  });

  try {
    const res = vm.runInNewContext(
      cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        language: 'zh-CN',
        mascot: 'off',
        usageStatsEnabled: true,
        inlineStats: true,
        ringMode: 'quota',
        hudBottomBar: true,
      }),
      env.sandbox,
    );
    assert.equal(res?.status, 'ok');
    await new Promise((r) => setTimeout(r, 70));

    // Nested state.userStatus.userStatus read passively -> 82%
    const ringBtn = env.footer.querySelector('.ag-cs-context-ring');
    assert.equal(ringBtn?.querySelector('span')?.textContent, '82%');
    assert.equal(env.sandbox.window.__agClaudeStudio.getState().quotaSource, 'userStatus');

    ringBtn.dispatch('click');
    await new Promise((r) => setTimeout(r, 40));
    const pop = env.body.querySelector('.ag-cs-ctx-popover');
    assert.ok(pop);

    // 1. Synchronous throw must NOT lock up button; preserves 82% snapshot and shows error feedback
    pop.querySelector('button[data-ctx-act="refresh-quota"]').dispatch('click');
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(env.getQuotaRpcCalls(), 1);
    assert.ok(!pop.innerHTML.includes('正在刷新…'), 'Sync throw must clear quotaFetchPromise and not lock button in Refreshing state');
    assert.ok(pop.innerHTML.includes('82.0%'), 'Prior valid snapshot must be preserved on sync throw');
    assert.ok(pop.querySelector('.ag-cs-ctx-quota-hint'), 'Expected failure feedback hint after sync throw');

    // 2. After cooldown, readFailed: true preserves prior 82% snapshot and shows failure feedback
    env.advanceTimeMs(181_000);
    mode = 'read-failed';
    pop.querySelector('button[data-ctx-act="refresh-quota"]').dispatch('click');
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(env.getQuotaRpcCalls(), 2);
    assert.ok(pop.innerHTML.includes('82.0%'), 'readFailed response must preserve prior 82% snapshot');
    assert.ok(!pop.innerHTML.includes('1.0%'), 'readFailed response data must not overwrite cached quota');
    assert.equal(env.sandbox.window.__agClaudeStudio.getState().quotaSource, 'userStatus');

    // 3. After cooldown, empty groups preserves prior 82% snapshot and shows unavailable feedback
    env.advanceTimeMs(181_000);
    mode = 'empty-groups';
    pop.querySelector('button[data-ctx-act="refresh-quota"]').dispatch('click');
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(env.getQuotaRpcCalls(), 3);
    assert.ok(pop.innerHTML.includes('82.0%'), 'Empty groups response must preserve prior 82% snapshot');
    assert.equal(env.sandbox.window.__agClaudeStudio.getState().quotaSource, 'userStatus');
    assert.ok(pop.querySelector('.ag-cs-ctx-quota-hint'), 'Expected unavailable feedback hint on empty groups');

    // 4. After cooldown, valid manual refresh updates to 58%, then a newer host userStatus push cleanly supersedes it
    env.advanceTimeMs(181_000);
    mode = 'valid-manual';
    pop.querySelector('button[data-ctx-act="refresh-quota"]').dispatch('click');
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(env.getQuotaRpcCalls(), 4);
    assert.equal(env.sandbox.window.__agClaudeStudio.getState().quotaSource, 'manual');
    assert.equal(ringBtn?.querySelector('span')?.textContent, '58%');

    // Host pushes updated clientModelConfigs (new array reference -> 71%)
    env.setStoreState({
      cascadeTrajectorySummaries: {
        '99999999-9999-4999-8999-999999999999': { stepCount: 2, lastModifiedTime: '2026-12-02T10:15:00Z' },
      },
      modelQuotaApi: { queries: {} },
      userStatus: {
        userStatus: {
          userTier: { name: 'AI Ultra' },
          cascadeModelConfigData: {
            clientModelConfigs: [
              {
                label: 'Gemini 4 Neon (High)',
                modelId: 'gemini-4-neon-high',
                disabled: false,
                quotaInfo: { remainingFraction: 0.71, resetTime: { seconds: futureSec, nanos: 0 } },
              },
            ],
          },
        },
      },
    });
    await new Promise((r) => setTimeout(r, 220));
    assert.equal(env.sandbox.window.__agClaudeStudio.getState().quotaSource, 'userStatus', 'Newer host userStatus must supersede older manual snapshot');
    assert.equal(ringBtn?.querySelector('span')?.textContent, '71%');

    // 5. Post-teardown discard: start deferred manual fetch, tear down mid-flight, then resolve -> must not throw or resurrect popover
    env.advanceTimeMs(181_000);
    mode = 'deferred';
    pop.querySelector('button[data-ctx-act="refresh-quota"]').dispatch('click');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(env.getQuotaRpcCalls(), 5);
    assert.equal(typeof deferredResolve, 'function');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, env.sandbox);
    assert.equal(env.body.querySelector('.ag-cs-ctx-popover'), null);

    deferredResolve({
      groups: [{ displayName: 'Gemini', buckets: [{ window: '5h', remaining: { case: 'remainingFraction', value: 0.33 } }] }],
    });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(env.body.querySelector('.ag-cs-ctx-popover'), null, 'Late post-teardown response must be discarded cleanly');
  } finally {
    env.cleanup();
  }
});

test('cold userStatus groups shared-pool models without Weekly mislabel and preserves manual snapshot past 180s when userStatus is unchanged', async () => {
  const futureSec = BigInt(1_796_212_000);
  const initialConfigs = [
    { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', disabled: false, quotaInfo: { remainingFraction: 0.956, resetTime: { seconds: futureSec, nanos: 0 } } },
    { label: 'Gemini 4 Carbon (High)', modelId: 'gemini-4-carbon-high', disabled: false, quotaInfo: { remainingFraction: 0.956, resetTime: { seconds: futureSec, nanos: 0 } } },
    { label: 'Gemini 4 Hydrogen (High)', modelId: 'gemini-4-hydrogen-high', disabled: false, quotaInfo: { remainingFraction: 0.956, resetTime: { seconds: futureSec, nanos: 0 } } },
    { label: 'Orchestrator (Neon)', modelId: 'orchestrator-neon', disabled: false, quotaInfo: { remainingFraction: 0.956, resetTime: { seconds: futureSec, nanos: 0 } } },
    { label: 'Orchestrator (Carbon)', modelId: 'orchestrator-carbon', disabled: false, quotaInfo: { remainingFraction: 0.956, resetTime: { seconds: futureSec, nanos: 0 } } },
    { label: 'Orchestrator (Argon)', modelId: 'orchestrator-argon', disabled: false, quotaInfo: { remainingFraction: 0.956, resetTime: { seconds: futureSec, nanos: 0 } } },
    { label: 'Claude Opus 5.5 (High)', modelId: 'claude-opus-5-5-high', disabled: false, quotaInfo: { remainingFraction: 1.0 } },
  ];

  const env = createPassiveQuotaSandbox({
    modelLabel: 'Orchestrator Gemini 4 Neon',
    initialStoreState: {
      cascadeTrajectorySummaries: {
        '99999999-9999-4999-8999-999999999999': { stepCount: 2, lastModifiedTime: '2026-12-02T10:00:00Z' },
      },
      modelQuotaApi: { queries: {} },
      userStatus: {
        cascadeModelConfigData: { clientModelConfigs: initialConfigs },
      },
    },
    onManualQuotaFetch() {
      return Promise.resolve({
        groups: [
          {
            displayName: 'Gemini',
            buckets: [{ bucketId: 'b5h', window: '5h', disabled: false, remaining: { case: 'remainingFraction', value: 0.91 }, resetTime: { seconds: futureSec, nanos: 0 } }],
          },
          {
            displayName: 'Claude / GPT',
            buckets: [{ bucketId: 'bweek', window: 'weekly', disabled: false, remaining: { case: 'remainingFraction', value: 1.0 }, resetTime: { seconds: futureSec, nanos: 0 } }],
          },
        ],
      });
    },
  });

  try {
    const res = vm.runInNewContext(
      cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        language: 'zh-CN',
        mascot: 'off',
        usageStatsEnabled: true,
        inlineStats: true,
        ringMode: 'quota',
        hudBottomBar: true,
      }),
      env.sandbox,
    );
    assert.equal(res?.status, 'ok');
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(env.getQuotaRpcCalls(), 0, 'Initial mount must make 0 quota RPC calls');
    const ringBtn = env.footer.querySelector('.ag-cs-context-ring');
    assert.equal(ringBtn?.querySelector('span')?.textContent, '96%');

    ringBtn.dispatch('click');
    await new Promise((r) => setTimeout(r, 40));
    let pop = env.body.querySelector('.ag-cs-ctx-popover');
    assert.ok(pop, 'Expected quotas popover to open');
    assert.equal(env.getQuotaRpcCalls(), 0, 'Opening quotas tab must make 0 quota RPC calls');

    const initialRows = pop.innerHTML.match(/class="ag-cs-ctx-quota-row\b/g) || [];
    assert.equal(initialRows.length, 2, '6 Gemini/Orchestrator models sharing pool + Claude must render as 2 rows');
    assert.ok(pop.innerHTML.includes('Gemini'), 'Expected merged Gemini pool card');
    assert.ok(pop.innerHTML.includes('Claude Opus 5.5'), 'Expected separate Claude Opus 5.5 card');
    assert.ok(pop.innerHTML.includes('6 个模型共享'), 'Expected shared model count badge');
    assert.ok(pop.innerHTML.includes('当前配额: 95.6%'), 'Expected neutral fallback window label on Gemini pool');
    assert.ok(pop.innerHTML.includes('本地缓存'), 'Expected Local cache indicator');
    assert.ok(!pop.innerHTML.includes('周配额'), 'Unknown-window userStatus fallback must NOT mislabel 周配额');

    // Manual refresh populates real 5h / weekly pools
    pop.querySelector('button[data-ctx-act="refresh-quota"]').dispatch('click');
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(env.getQuotaRpcCalls(), 1);
    assert.equal(env.sandbox.window.__agClaudeStudio.getState().quotaSource, 'manual');
    assert.ok(pop.innerHTML.includes('5h: 91.0%'), 'Manual refresh must render real 5h bucket');
    assert.ok(pop.innerHTML.includes('91.0%'));
    assert.equal(ringBtn?.querySelector('span')?.textContent, '91%');

    // Advance past 180s cooldown and fire intervals WITHOUT changing userStatus.clientModelConfigs
    env.advanceTimeMs(185_000);
    env.fireAllIntervals();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(env.sandbox.window.__agClaudeStudio.getState().quotaSource, 'manual', 'Unchanged userStatus must NOT revert manual snapshot after 180s cooldown');
    assert.ok(pop.innerHTML.includes('91.0%'), 'Manual 91.0% snapshot must be preserved past 180s when userStatus has not changed');

    // Now push a fresh clientModelConfigs array reference -> updates to userStatus while staying merged (2 rows)
    env.setStoreState({
      cascadeTrajectorySummaries: {
        '99999999-9999-4999-8999-999999999999': { stepCount: 2, lastModifiedTime: '2026-12-02T10:15:00Z' },
      },
      modelQuotaApi: { queries: {} },
      userStatus: {
        cascadeModelConfigData: {
          clientModelConfigs: [
            { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', disabled: false, quotaInfo: { remainingFraction: 0.85, resetTime: { seconds: futureSec, nanos: 0 } } },
            { label: 'Gemini 4 Carbon (High)', modelId: 'gemini-4-carbon-high', disabled: false, quotaInfo: { remainingFraction: 0.85, resetTime: { seconds: futureSec, nanos: 0 } } },
            { label: 'Gemini 4 Hydrogen (High)', modelId: 'gemini-4-hydrogen-high', disabled: false, quotaInfo: { remainingFraction: 0.85, resetTime: { seconds: futureSec, nanos: 0 } } },
            { label: 'Orchestrator (Neon)', modelId: 'orchestrator-neon', disabled: false, quotaInfo: { remainingFraction: 0.85, resetTime: { seconds: futureSec, nanos: 0 } } },
            { label: 'Orchestrator (Carbon)', modelId: 'orchestrator-carbon', disabled: false, quotaInfo: { remainingFraction: 0.85, resetTime: { seconds: futureSec, nanos: 0 } } },
            { label: 'Orchestrator (Argon)', modelId: 'orchestrator-argon', disabled: false, quotaInfo: { remainingFraction: 0.85, resetTime: { seconds: futureSec, nanos: 0 } } },
            { label: 'Claude Opus 5.5 (High)', modelId: 'claude-opus-5-5-high', disabled: false, quotaInfo: { remainingFraction: 1.0 } },
          ],
        },
      },
    });
    await new Promise((r) => setTimeout(r, 220));
    assert.equal(env.sandbox.window.__agClaudeStudio.getState().quotaSource, 'userStatus', 'Fresh userStatus array ref should supersede manual snapshot');
    assert.equal(ringBtn?.querySelector('span')?.textContent, '85%');
    pop = env.body.querySelector('.ag-cs-ctx-popover');
    assert.equal((pop.innerHTML.match(/class="ag-cs-ctx-quota-row\b/g) || []).length, 2, 'Updated userStatus fallback must remain grouped into 2 rows');
    assert.ok(pop.innerHTML.includes('85.0%'));
    assert.ok(pop.innerHTML.includes('100.0%'));

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, env.sandbox);
  } finally {
    env.cleanup();
  }
});

test('readFailed modelQuotaApi cache does not overwrite valid manual snapshot even past 180s cooldown, and recovers cleanly when readFailed clears', async () => {
  const futureSec = BigInt(1_796_212_000);
  const env = createPassiveQuotaSandbox({
    initialStoreState: {
      cascadeTrajectorySummaries: {
        '99999999-9999-4999-8999-999999999999': { stepCount: 2, lastModifiedTime: '2026-12-02T10:00:00Z' },
      },
      modelQuotaApi: { queries: {} },
      userStatus: {},
    },
    onManualQuotaFetch() {
      return Promise.resolve({
        groups: [
          {
            displayName: 'Gemini',
            buckets: [
              {
                bucketId: 'b5h',
                window: '5h',
                disabled: false,
                remaining: { case: 'remainingFraction', value: 0.91 },
                resetTime: { seconds: futureSec, nanos: 0 },
              },
            ],
          },
        ],
      });
    },
  });

  try {
    const res = vm.runInNewContext(
      cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        language: 'zh-CN',
        mascot: 'off',
        usageStatsEnabled: true,
        inlineStats: true,
        ringMode: 'quota',
        hudBottomBar: true,
      }),
      env.sandbox,
    );
    assert.equal(res?.status, 'ok');
    await new Promise((r) => setTimeout(r, 80));

    const ringBtn = env.footer.querySelector('.ag-cs-context-ring');
    const botBar = env.card.querySelector('.ag-cs-hud-bottom-bar');
    ringBtn.dispatch('click');
    await new Promise((r) => setTimeout(r, 40));

    let pop = env.body.querySelector('.ag-cs-ctx-popover');
    assert.ok(pop, 'Expected quotas popover to open');
    assert.equal(env.getQuotaRpcCalls(), 0);

    // 1. Explicit manual refresh yields valid 91.0% snapshot
    pop.querySelector('button[data-ctx-act="refresh-quota"]').dispatch('click');
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(env.getQuotaRpcCalls(), 1);
    assert.equal(env.sandbox.window.__agClaudeStudio.getState().quotaSource, 'manual');
    assert.ok(pop.innerHTML.includes('91.0%'), 'Manual refresh should render 91.0%');
    assert.equal(ringBtn?.querySelector('span')?.textContent, '91%');

    // 2. Host updates modelQuotaApi.queries.all with readFailed: true + stale 1% groups + newer timestamp
    env.advanceTimeMs(10_000);
    const failedTs = env.sandbox.Date.now();
    env.setStoreState({
      cascadeTrajectorySummaries: {
        '99999999-9999-4999-8999-999999999999': { stepCount: 2, lastModifiedTime: '2026-12-02T10:02:00Z' },
      },
      modelQuotaApi: {
        queries: {
          all: {
            status: 'fulfilled',
            endpointName: 'getModelQuota',
            startedTimeStamp: failedTs - 50,
            fulfilledTimeStamp: failedTs,
            data: {
              readFailed: true,
              groups: [
                {
                  displayName: 'Gemini',
                  buckets: [
                    {
                      bucketId: 'b5h',
                      window: '5h',
                      disabled: false,
                      remaining: { case: 'remainingFraction', value: 0.01 },
                      resetTime: { seconds: futureSec, nanos: 0 },
                    },
                  ],
                },
              ],
            },
          },
        },
      },
      userStatus: {},
    });
    await new Promise((r) => setTimeout(r, 220));

    assert.equal(env.sandbox.window.__agClaudeStudio.getState().quotaSource, 'manual', 'readFailed host cache must not overwrite manual snapshot');
    pop = env.body.querySelector('.ag-cs-ctx-popover');
    assert.ok(pop.innerHTML.includes('91.0%'), 'UI must keep 91.0% when host cache has readFailed: true');
    assert.doesNotMatch(pop.innerHTML, /\b1\.0%/, 'Stale 1.0% readFailed payload must not leak into UI');
    assert.equal(ringBtn?.querySelector('span')?.textContent, '91%');

    // 3. Advance past 180s cooldown and fire intervals: manual 91.0% must STILL survive readFailed host cache
    env.advanceTimeMs(185_000);
    env.fireAllIntervals();
    await new Promise((r) => setTimeout(r, 60));

    assert.equal(env.sandbox.window.__agClaudeStudio.getState().quotaSource, 'manual', 'readFailed host cache must not overwrite manual snapshot even past 180s cooldown');
    pop = env.body.querySelector('.ag-cs-ctx-popover');
    assert.ok(pop.innerHTML.includes('91.0%'), 'Manual 91.0% must remain intact past 180s when host cache is readFailed');
    assert.doesNotMatch(pop.innerHTML, /\b1\.0%/, 'Stale 1.0% readFailed payload must not render past 180s');
    assert.equal(ringBtn?.querySelector('span')?.textContent, '91%');
    assert.equal(env.getQuotaRpcCalls(), 1, 'Passive ticks must make 0 extra RPC calls');

    // 4. Host modelQuotaApi recovers with readFailed: false and fresh 77.0% data -> smoothly switches to modelQuotaApi
    const recoveredTs = env.sandbox.Date.now() + 1000;
    env.setStoreState({
      cascadeTrajectorySummaries: {
        '99999999-9999-4999-8999-999999999999': { stepCount: 2, lastModifiedTime: '2026-12-02T10:10:00Z' },
      },
      modelQuotaApi: {
        queries: {
          all: {
            status: 'fulfilled',
            endpointName: 'getModelQuota',
            startedTimeStamp: recoveredTs - 50,
            fulfilledTimeStamp: recoveredTs,
            data: {
              readFailed: false,
              groups: [
                {
                  displayName: 'Gemini',
                  buckets: [
                    {
                      bucketId: 'b5h',
                      window: '5h',
                      disabled: false,
                      remaining: { case: 'remainingFraction', value: 0.77 },
                      resetTime: { seconds: futureSec, nanos: 0 },
                    },
                  ],
                },
              ],
            },
          },
        },
      },
      userStatus: {},
    });
    await new Promise((r) => setTimeout(r, 220));

    assert.equal(env.sandbox.window.__agClaudeStudio.getState().quotaSource, 'modelQuotaApi', 'Valid recovered modelQuotaApi must supersede manual snapshot');
    pop = env.body.querySelector('.ag-cs-ctx-popover');
    assert.ok(pop.innerHTML.includes('77.0%'), 'Recovered host modelQuotaApi must render 77.0%');
    assert.ok(!pop.innerHTML.includes('91.0%'), 'Previous manual 91.0% should be replaced by recovered 77.0%');
    assert.equal(ringBtn?.querySelector('span')?.textContent, '77%');
    assert.ok(botBar?.innerHTML.includes('77%'), `Expected bottom HUD bar to update to 77%, got ${botBar?.innerHTML}`);
    assert.equal(env.getQuotaRpcCalls(), 1, 'Recovery from host store must make 0 extra RPC calls');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, env.sandbox);
  } finally {
    env.cleanup();
  }
});

test('style.css defines .ag-cs-ctx-quota-members badge styling with nowrap and help cursor', () => {
  const css = cdp.readCss();
  const membersRule = css.match(/\.ag-cs-ctx-quota-members\s*\{([^}]+)\}/);
  assert.ok(membersRule, 'Expected .ag-cs-ctx-quota-members rule in src/style.css');
  assert.match(membersRule[1], /margin-left:\s*auto/);
  assert.match(membersRule[1], /white-space:\s*nowrap/);
  assert.match(membersRule[1], /cursor:\s*help/);
});
