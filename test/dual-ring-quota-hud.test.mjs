import { readStudioHtml } from '../sidecars/studio/main.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import cdp from '../src/cdp.js';
import core from '../src/usage-core.js';
import locales from '../src/i18n-locales.js';
import { createPassiveQuotaSandbox } from './helpers/passive-quota-sandbox.mjs';

const read = (path) => fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const bucket = (window, remainingPct, extra) => ({ window, remainingPct, ...extra });

async function waitFor(check, description) {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() >= deadline) assert.fail('Timed out waiting for ' + description);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

test('weekly is outer, 5h is inner; severity uses headroom even when showing used', () => {
  for (const display of ['remaining', 'used']) {
    for (const [hour, week] of [[65.5, 90], [30, 10], [0, 100], [10, 30]]) {
      const q = { b5h: bucket('5h', hour, { resetIn: '2h', resetSeconds: 123 }),
        bWeek: bucket('weekly', week, { resetIn: '3d', resetSeconds: 456 }), effectiveRemainingPct: Math.min(hour, week) };
      const dual = core.computeDualQuotaRings(q, display);
      assert.equal(dual.isDual, true);
      for (const [which, b, healthy] of [['outer', q.bWeek, '#257de0'], ['inner', q.b5h, '#14b8a6']]) {
        const rem = b.remainingPct, pct = display === 'used' ? 100 - rem : rem;
        assert.deepEqual(dual[which], { ...b, usedPct: 100 - rem, pct, pctRound: Math.round(pct),
          level: rem <= 10 ? 'danger' : rem <= 30 ? 'warn' : 'ok',
          color: rem <= 10 ? '#dc3c3d' : rem <= 30 ? '#fbb315' : healthy });
      }
      const ring = core.computeRingTelemetry({ quotaInfo: q, ringMode: display === 'used' ? 'quota-used' : 'quota' });
      assert.deepEqual(ring.dualQuota, dual);
      assert.equal(ring.quotaRemainingPct, q.effectiveRemainingPct);
    }
  }
});

test('absent, aliased, disabled, malformed and fallback buckets are never dual', () => {
  const h = bucket('5h', 40), w = bucket('weekly', 70), unknown = bucket('unknown', 60);
  for (const [q, inner, outer] of [
    [null, false, false], [{ b5h: h }, true, false], [{ bWeek: w }, false, true],
    [{ b5h: h, bWeek: h }, true, false], [{ b5h: w, bWeek: w }, false, false],
    [{ b5h: bucket('unknown', 30), bWeek: w }, false, true],
    [{ b5h: h, bWeek: { ...w, disabled: true } }, true, false],
    [{ b5h: { ...h, disabled: true }, bWeek: w }, false, true],
    [{ b5h: bucket('5h', null), bWeek: w }, false, true],
    [{ b5h: h, bWeek: bucket('weekly', '70') }, true, false],
    [{ bWeek: unknown }, false, false], [{ b5h: h, bWeek: w, isPerModelFallback: true }, false, false],
  ]) {
    const dual = core.computeDualQuotaRings(q);
    assert.equal(dual.isDual, false);
    assert.equal(Boolean(dual.inner), inner);
    assert.equal(Boolean(dual.outer), outer);
    assert.deepEqual(core.computeRingTelemetry({ quotaInfo: q }).dualQuota, dual);
  }
  const data = core.normalizeQuotaData(null, { cascadeModelConfigData: {
    clientModelConfigs: [{ label: 'Test', quotaInfo: { remainingFraction: 0.68 } }],
  } });
  const active = core.getActiveQuotaInfo(data, 'Test');
  assert.equal(active.isPerModelFallback, true);
  assert.equal(active.bWeek.window, 'unknown');
  assert.equal(core.computeDualQuotaRings(active).isDual, false);
  const single = { ...active, b5h: h, bWeek: h, isPerModelFallback: false, effectiveRemainingPct: 40 };
  assert.match(core.buildTelemetryReport({}, {}, null, single, 'en'), /Model Quota \(Test\): 5h 40\.0%\n/);
});

test('top quota switch round-trips and stays directly below the metric in all Studio languages', () => {
  const key = 'hudTopBarQuota';
  assert.equal(cdp.DEFAULT_CONFIG[key], true);
  assert.equal(cdp.CONFIG_VALIDATORS[key], 'boolean');
  for (const value of [true, false]) {
    assert.equal(cdp.validateConfigSetting(key, value), true);
    assert.equal(cdp.sanitizeConfig({ [key]: value })[key], value);
  }
  assert.equal(cdp.validateConfigSetting(key, 'false'), false);
  assert.equal(cdp.sanitizeConfig({ [key]: 'false' })[key], true);
  assert.equal(JSON.parse(read('config.example.json'))[key], true);
  const script = cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, pinnedToolbarPlugins: [] }, cdp.computeHash(cdp.readRuntimeBundle()));
  assert.ok(script.length < 3072, `Config script: ${script.length} characters`);
  const html = readStudioHtml();
  const api = vm.runInNewContext(html.slice(html.indexOf('const PALETTE_OPTS ='), html.indexOf('const ALL_SETTINGS_GROUP_IDS ='))
    + '\n' + html.slice(html.indexOf('function isUsageStatsOn(cfg) {'), html.indexOf('function getOptionLabel('))
    + '\n({ TEXTS, GROUP_DEFS, HUD_CHILD_KEYS, SUB_ROW_KEYS, isRowDimmed })');
  const keys = Array.from(api.GROUP_DEFS.find(g => g.id === 'telemetry').keys);
  const i = keys.indexOf('hudTopBar');
  assert.deepEqual(keys.slice(i, i + 3), ['hudTopBar', 'hudTopBarMode', key]);
  assert.ok(api.HUD_CHILD_KEYS.has(key) && !api.SUB_ROW_KEYS.has(key));
  for (const usageStatsEnabled of [true, false]) for (const hudTopBar of [true, false]) {
    assert.equal(api.isRowDimmed(key, { usageStatsEnabled, hudTopBar }), !usageStatsEnabled || !hudTopBar);
  }
  const dual = core.computeDualQuotaRings({ b5h: bucket('5h', 25, { resetIn: '2h' }), bWeek: bucket('weekly', 70, { resetIn: '3d' }) });
  for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en', 'ja']) {
    const [label, help] = api.TEXTS[lang].items[key];
    assert.ok(label && help);
    const ui = locales.getUiStrings(lang);
    assert.deepEqual([ui.quota5hTag, ui.quota7dTag], ['5h', '7d']);
    const args = ['50K', '100K', '50', '50K', '50', 25, 'used'];
    assert.deepEqual(ui.ringTooltip(...args, dual).split('\n'), [
      ui.ringTooltip(...args), `${ui.quota5hLabel} · ${ui.remShort} 25% (2h)`, `${ui.quotaWeeklyLabel} · ${ui.remShort} 70% (3d)`,
    ]);
  }
});

test('passive cache updates both HUDs and the open quota tab; toggling and removal leave no widgets', async () => {
  const state = { userStatus: { cascadeModelConfigData: { clientModelConfigs: [
    { label: 'Gemini 4 Neon (High)', quotaInfo: { remainingFraction: 0.6 } },
    { label: 'Gemini 3 Flash', quotaInfo: { remainingFraction: 0.6 } },
  ] } } };
  const env = createPassiveQuotaSandbox({ initialStoreState: state });
  const cfg = { ...cdp.DEFAULT_CONFIG, mascot: 'off', language: 'zh-CN', hudBottomBar: true };
  const pill = () => env.card.querySelector('.ag-cs-hud-quota-pill');
  const ring = () => env.footer.querySelector('.ag-cs-context-ring');
  const pop = () => env.body.querySelector('.ag-cs-ctx-popover');
  const bottom = () => env.card.querySelector('.ag-cs-hud-bottom-bar');
  const floating = () => env.body.querySelector('.ag-cs-quota-floating-tip');
  const top = () => env.card.querySelector('.ag-cs-hud-top-bar');
  const hash = cdp.computeHash(cdp.readRuntimeBundle());
  const setQuotaSwitch = on => {
    const script = cdp.buildConfigScriptExpression({ ...cfg, hudTopBarQuota: on }, hash);
    assert.equal(vm.runInNewContext(script, env.sandbox)?.status, 'refreshed');
  };
  let ts = 1796200000000;
  const update = (...buckets) => env.setStoreState({ ...state, modelQuotaApi: { queries: { all: {
    status: 'fulfilled', endpointName: 'getModelQuota', fulfilledTimeStamp: ++ts,
    data: { groups: [{ displayName: 'Gemini', buckets }] },
  } } } });
  const verifySvg = (el) => {
    const svg = el.querySelector('svg');
    assert.equal(svg.getAttribute('viewBox'), '0 0 22 22');
    assert.equal(svg.getAttribute('width'), '22');
    assert.equal(svg.getAttribute('height'), '22');
    assert.equal(svg.querySelectorAll('circle').length, 4);
    for (const [cls, r] of [['.ag-cs-ring-fill.ag-cs-ring-outer', '8.6'], ['.ag-cs-ring-inner', '5.0']]) {
      const arc = svg.querySelector(cls);
      assert.equal(arc.getAttribute('r'), r);
      assert.equal(arc.getAttribute('stroke-width'), '2.2');
      assert.equal(arc.getAttribute('stroke-linecap'), 'round');
    }
  };
  try {
    assert.equal(vm.runInNewContext(cdp.buildInjectExpression(cfg), env.sandbox).status, 'ok');
    await waitFor(() => pill()?.textContent.includes('60%'), 'cold fallback');
    assert.match(pill().textContent, /配额 60%/);
    assert.equal(ring().hasAttribute('data-ring-dual'), false);
    assert.equal(pill().querySelector('svg').getAttribute('viewBox'), '0 0 16 16');
    pill().dispatch('click');
    let row = pop().querySelector('.ag-cs-ctx-quota-row');
    assert.equal(row.querySelectorAll('.ag-cs-ctx-quota-bar').length, 1);
    assert.match(row.textContent, /当前配额: 60.0%/);
    assert.match(row.textContent, /2 个模型共享/);
    assert.doesNotMatch(pill().textContent + row.textContent, /7d|周配额/);
    assert.equal(env.getQuotaRpcCalls(), 0);

    const h = bucket('5h', 0, { resetTime: { seconds: 1796207200 } });
    const w = bucket('weekly', 72, { resetTime: { seconds: 1796459200 } });
    update(h, w);
    await waitFor(() => pill()?.textContent.includes('7d 72%') && ring()?.hasAttribute('data-ring-dual'), 'dual quota');
    assert.equal(ring().getAttribute('data-ring-dual'), '1');
    assert.deepEqual(ring().querySelectorAll('span').map(s => s.textContent), ['0%']);
    for (const el of [ring(), pill(), pop().querySelector('.ag-cs-ctx-quota-top')]) {
      verifySvg(el);
      assert.equal(el.querySelector('.ag-cs-ring-inner').getAttribute('stroke-opacity'), '0');
    }
    for (const el of [pill(), bottom(), pop().querySelector('.ag-cs-ctx-quota-pill')]) {
      assert.match(el.textContent, /5h 0% · 7d 72%/);
    }
    assert.equal(pill().getAttribute('type'), 'button');
    const tip = pill().getAttribute('data-quota-tip');
    assert.match(tip, /^5小时 · 剩余 0% \(2小时0分\)\n每周 · 剩余 72% \(3天0小时\)$/);
    assert.ok(pill().getAttribute('aria-label').includes(tip));
    assert.ok(ring().getAttribute('title').includes(tip));
    const beforeBtn = pill(), compact = top().querySelector('[data-hud-compact-btn]');
    const beforeArc = beforeBtn.querySelector('.ag-cs-ring-outer');
    for (const [show, hide] of [['mouseenter', 'mouseleave'], ['focus', 'blur']]) {
      beforeBtn.dispatch(show);
      assert.equal(floating()?.parentElement, env.body);
      assert.equal(floating().textContent, tip);
      beforeBtn.dispatch(hide);
      assert.equal(floating(), null);
    }
    row = pop().querySelector('.ag-cs-ctx-quota-row');
    assert.equal(row.querySelectorAll('.ag-cs-ctx-quota-bar').length, 2);
    assert.match(row.querySelector('[data-quota-window="5h"]').textContent, /5h: 0.0%.*2小时0分/s);
    assert.match(row.querySelector('[data-quota-window="weekly"]').textContent, /周配额: 72.0%.*3天0小时/s);
    pop().querySelector('[data-ctx-act="close"]').dispatch('click');
    let stopped = false;
    beforeBtn.dispatch('focus');
    beforeArc.dispatch('click', { bubbles: true, stopPropagation() { stopped = true; } });
    assert.ok(stopped);
    assert.equal(floating(), null);
    assert.equal(pop().querySelector('[role="tab"].is-active').getAttribute('data-ctx-tab'), 'quotas');

    // The effective minimum stays at zero: the other window and countdown still repaint.
    pop().querySelector('[data-ctx-act="close"]').dispatch('click');
    beforeBtn.dispatch('mouseenter');
    beforeArc.dispatch('mousedown', { bubbles: true });
    update(h, { ...w, remainingPct: 25, resetTime: { seconds: 1796372800 } });
    await waitFor(() => pill()?.textContent.includes('7d 25%'), 'weekly-only percentage change');
    assert.equal(beforeBtn, pill());
    assert.equal(beforeArc, pill().querySelector('.ag-cs-ring-outer'));
    assert.equal(compact, top().querySelector('[data-hud-compact-btn]'));
    assert.match(floating().textContent, /25%.*2天0小时/);
    beforeArc.dispatch('mouseup', { bubbles: true });
    beforeArc.dispatch('click', { bubbles: true });
    assert.equal(pop()?.querySelector('[role="tab"].is-active')?.getAttribute('data-ctx-tab'), 'quotas');
    assert.equal(floating(), null);
    assert.match(pill().textContent, /7d 25%/);
    assert.match(pill().getAttribute('data-quota-tip'), /2天0小时/);
    assert.equal(pill().querySelector('.ag-cs-ring-outer').getAttribute('stroke'), '#fbb315');
    assert.equal(ring().querySelector('.ag-cs-ring-outer').getAttribute('stroke'), '#fbb315');
    env.sandbox.__agClaudeStudio.refreshConfig({ ...cfg, ringMode: 'quota-used' });
    await waitFor(() => ring()?.querySelector('span')?.textContent === '100%', 'used mode');
    assert.equal(ring().querySelector('span').textContent, '100%');
    assert.equal(ring().querySelector('.ag-cs-ring-inner').getAttribute('stroke-opacity'), '1');
    assert.match(pill().textContent, /5h 0% · 7d 25%/);

    update(h);
    await waitFor(() => pill()?.textContent.includes('5h 0%') && !ring()?.hasAttribute('data-ring-dual'), '5h only');
    assert.equal(ring().hasAttribute('data-ring-dual'), false);
    row = pop().querySelector('.ag-cs-ctx-quota-row');
    assert.equal(row.querySelectorAll('.ag-cs-ctx-quota-bar').length, 1);
    for (const el of [pill(), row, bottom()]) {
      assert.match(el.textContent, /5h/);
      assert.doesNotMatch(el.textContent, /7d|周配额/);
    }
    update(w);
    await waitFor(() => pill()?.textContent.includes('7d 72%'), 'weekly only');
    assert.match(pill().textContent, /7d 72%/);
    assert.doesNotMatch(pill().textContent, /5h/);
    assert.equal(pill(), beforeBtn);
    beforeBtn.dispatch('focus');
    assert.ok(pop() && floating());
    setQuotaSwitch(false);
    assert.equal(pill(), null);
    assert.equal(pop(), null);
    assert.equal(floating(), null);
    assert.ok(ring() && bottom());
    const topBar = top();
    topBar.dispatch('click');
    const otherEntry = pop();
    assert.equal(otherEntry.querySelector('[role="tab"].is-active').getAttribute('data-ctx-tab'), 'breakdown');
    setQuotaSwitch(true);
    setQuotaSwitch(false);
    assert.equal(topBar, top());
    assert.equal(pop(), otherEntry, 'the top bar’s own popover stays open');
    otherEntry.querySelector('[data-ctx-act="close"]').dispatch('click');
    setQuotaSwitch(true);
    ring().dispatch('click');
    const footerPopover = pop();
    setQuotaSwitch(false);
    assert.equal(pop(), footerPopover, 'a quotas tab opened by the footer has its own lifetime');
    footerPopover.querySelector('[data-ctx-act="close"]').dispatch('click');
    setQuotaSwitch(true);
    pill().dispatch('click');
    pill().dispatch('mouseenter');
    env.setStoreState({});
    await waitFor(() => ring()?.getAttribute('data-ring-mode') === 'context' && !pill(), 'cache removal');
    assert.equal(floating(), null);
    assert.equal(pop(), null);
    assert.equal(pill(), null, 'no cache must not produce a quota button');
    assert.equal(ring().getAttribute('data-ring-mode'), 'context');
    update(h, w);
    await waitFor(() => pill()?.textContent.includes('7d 72%'), 'dual quota before disabling the top bar');
    pill().dispatch('click');
    pill().dispatch('mouseenter');
    env.sandbox.__agClaudeStudio.refreshConfig({ ...cfg, hudTopBar: false });
    await waitFor(() => !top(), 'top bar off');
    assert.equal(pill(), null);
    assert.equal(floating(), null);
    assert.equal(pop(), null);
    assert.ok(bottom());
    env.sandbox.__agClaudeStudio.refreshConfig({ ...cfg, usageStatsEnabled: false });
    await waitFor(() => !ring() && !bottom(), 'HUD off');
    assert.equal(env.card.querySelector('.ag-cs-hud-top-bar, .ag-cs-hud-bottom-bar, .ag-cs-context-ring'), null);
    env.sandbox.__agClaudeStudio.refreshConfig(cfg);
    await waitFor(() => pill()?.textContent.includes('7d 72%'), 'restored quota HUD');
    verifySvg(pill());
    pill().dispatch('click');
    assert.ok(pop());
    pill().dispatch('focus');
    assert.ok(floating());
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, env.sandbox);
    assert.equal(floating(), null);
    assert.equal(env.body.querySelectorAll('.ag-cs-hud-quota-pill, .ag-cs-context-ring, .ag-cs-ctx-popover, .ag-cs-hud-top-bar, .ag-cs-hud-bottom-bar').length, 0);
    assert.equal(env.getStoreSubscribersCount(), 0);
    assert.equal(env.getQuotaRpcCalls(), 0);
  } finally {
    env.sandbox.__agClaudeStudio?.destroy();
    env.cleanup();
  }
});

test('standalone CDP removal sweeps a body tooltip when the controller is already gone', () => {
  const env = createPassiveQuotaSandbox({ initialStoreState: {} });
  try {
    const tip = env.sandbox.document.createElement('div');
    tip.className = 'ag-cs-quota-floating-tip';
    env.body.appendChild(tip);
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, env.sandbox);
    assert.equal(tip.isConnected, false);
  } finally {
    env.cleanup();
  }
});
