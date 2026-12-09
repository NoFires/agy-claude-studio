import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import cdp from '../src/cdp.js';
import usageCore from '../src/usage-core.js';
import { readStudioHtml } from '../sidecars/studio/main.mjs';
import { createPassiveQuotaSandbox } from './helpers/passive-quota-sandbox.mjs';

const read = (rel) => fs.readFileSync(new URL('../' + rel, import.meta.url), 'utf8');

test('config validators, sanitizeConfig, and compact refresh payload stay under 3072 bytes for all new keys', () => {
  const hash = cdp.computeHash(cdp.readRuntimeBundle());
  assert.equal(cdp.DEFAULT_CONFIG.sidebarExtensionsSection, false);
  assert.equal(cdp.DEFAULT_CONFIG.headerExtensionsBar, false);
  assert.equal(cdp.DEFAULT_CONFIG.sidebarExtensionsExpanded, false);
  assert.deepEqual(cdp.DEFAULT_CONFIG.pinnedSidebarExtensions, []);
  assert.equal(cdp.DEFAULT_CONFIG.stageCollapse, false);
  assert.equal(cdp.DEFAULT_CONFIG.stagePromptInjection, false);
  assert.equal(cdp.DEFAULT_CONFIG.quotaCycleMode, 'auto');
  assert.equal(cdp.DEFAULT_CONFIG.cacheTtlHint, false);
  assert.equal(cdp.DEFAULT_CONFIG.footerLayout, 'compact');
  assert.equal(cdp.DEFAULT_CONFIG.ringOrder, 'native-left');

  assert.equal(cdp.validateConfigSetting('sidebarExtensionsSection', true), true);
  assert.equal(cdp.validateConfigSetting('headerExtensionsBar', true), true);
  assert.equal(cdp.validateConfigSetting('stageCollapse', true), true);
  assert.equal(cdp.validateConfigSetting('stagePromptInjection', true), true);
  assert.equal(cdp.validateConfigSetting('quotaRingStyle', 'single'), true);
  assert.equal(cdp.validateConfigSetting('quotaRingStyle', 'bad'), false);
  assert.equal(cdp.validateConfigSetting('quotaCycleMode', '5h'), true);
  assert.equal(cdp.validateConfigSetting('quotaCycleMode', 'weekly'), true);
  assert.equal(cdp.validateConfigSetting('quotaCycleMode', 'bad'), false);
  assert.equal(cdp.validateConfigSetting('footerLayout', 'centered'), true);
  assert.equal(cdp.validateConfigSetting('footerLayout', 'bad'), false);
  assert.equal(cdp.validateConfigSetting('ringOrder', 'studio-left'), true);
  assert.equal(cdp.validateConfigSetting('ringOrder', 'bad'), false);
  assert.equal(cdp.validateConfigSetting('cacheTtlHint', true), true);
  assert.equal(cdp.validateConfigSetting('pinnedSidebarExtensions', ['agy-claude-studio/studio']), true);
  assert.equal(cdp.validateConfigSetting('pinnedSidebarExtensions', ['../bad']), false);

  const sanitized = cdp.sanitizeConfig({
    sidebarExtensionsSection: true,
    sidebarExtensionsExpanded: true,
    pinnedSidebarExtensions: ['agy-claude-studio/studio', '../bad', 'agy-claude-studio/studio'],
    headerExtensionsBar: false,
    stageCollapse: false,
    stagePromptInjection: true,
    quotaCycleMode: 'weekly',
    quotaRingStyle: 'single',
    cacheTtlHint: false,
    footerLayout: 'centered',
    ringOrder: 'studio-left',
  });
  assert.equal(sanitized.sidebarExtensionsSection, true);
  assert.equal(sanitized.sidebarExtensionsExpanded, true);
  assert.deepEqual(sanitized.pinnedSidebarExtensions, ['agy-claude-studio/studio']);
  assert.equal(sanitized.headerExtensionsBar, false);
  assert.equal(sanitized.stageCollapse, false);
  assert.equal(sanitized.stagePromptInjection, true);
  assert.equal(sanitized.quotaCycleMode, 'weekly');
  assert.equal(sanitized.quotaRingStyle, 'single');
  assert.equal(sanitized.cacheTtlHint, false);
  assert.equal(sanitized.footerLayout, 'centered');
  assert.equal(sanitized.ringOrder, 'studio-left');

  const script = cdp.buildConfigScriptExpression(
    { ...cdp.DEFAULT_CONFIG, pinnedToolbarPlugins: [], footerLayout: 'centered', ringOrder: 'studio-left', quotaCycleMode: '5h' },
    hash,
  );
  assert.ok(Buffer.byteLength(script) < 3072, `Expected <3072 bytes, got ${Buffer.byteLength(script)}`);
});

test('usageCore computeCacheTtlInfo classifies hot/warn/cold/none and resolveQuotaCycle supports auto/5h/weekly', () => {
  const now = 1_800_000_000_000;
  assert.equal(usageCore.computeCacheTtlInfo(0, {}, now).level, 'none');
  assert.equal(usageCore.computeCacheTtlInfo(now - 60_000, {}, now).level, 'hot');
  assert.equal(usageCore.computeCacheTtlInfo(now - 3 * 60_000, {}, now).level, 'warn');
  assert.equal(usageCore.computeCacheTtlInfo(now - 4 * 60_000, {}, now).level, 'cold');

  const q = {
    b5h: { window: '5h', remainingPct: 80, resetSeconds: 3600 },
    bWeek: { window: 'weekly', remainingPct: 45, resetSeconds: 86400 },
    effectiveRemainingPct: 45,
  };
  const autoRing = usageCore.computeRingTelemetry({ quotaInfo: q, ringMode: 'quota', quotaCycleMode: 'auto' });
  assert.equal(autoRing.pctRound, 45);
  assert.equal(autoRing.quotaCycle, 'weekly');
  assert.equal(autoRing.quotaCycleMode, 'auto');

  const h5Ring = usageCore.computeRingTelemetry({ quotaInfo: q, ringMode: 'quota', quotaCycleMode: '5h' });
  assert.equal(h5Ring.pctRound, 80);
  assert.equal(h5Ring.quotaCycle, '5h');
  assert.equal(h5Ring.quotaCycleMode, '5h');

  const weekUsedRing = usageCore.computeRingTelemetry({ quotaInfo: q, ringMode: 'quota-used', quotaCycleMode: 'weekly' });
  assert.equal(weekUsedRing.pctRound, 55);
  assert.equal(weekUsedRing.quotaCycle, 'weekly');
});

test('left-sidebar extensions dock supports ★ pinning, collapsed pinned visibility, and aux-pane launch', () => {
  const { sandbox, body } = createPassiveQuotaSandbox({});
  sandbox.setTimeout = (fn) => fn();
  const ctx = vm.createContext(sandbox);
  const doc = sandbox.document;
  const saved = [];
  const auxOpens = [];
  const cfg = {
    sidebarPolish: false,
    sidebarEmptyCollapse: false,
    sidebarExtensionsSection: true,
    sidebarExtensionsExpanded: false,
    pinnedSidebarExtensions: ['swarm/swarm_board'],
    pinRightPane: 'off',
    toolbarPluginPin: false,
    language: 'zh-CN',
  };
  const r = {
    cfg,
    getLang: () => cfg.language,
    normalizeCascadeId: (s) => s || '',
    foregroundConversationId: () => '',
    scheduleSync: () => {},
    findVisibleConversationView: () => null,
    saveSetting: (k, v) => {
      cfg[k] = v;
      saved.push([k, v]);
    },
    togglePinnedSidecarPlugin: (id) => auxOpens.push(id),
  };
  vm.runInContext(read('src/sidecar-core.js'), ctx);
  for (const name of ['runtime/dock.js', 'runtime/extensions-menu.js', 'runtime/left-sidebar.js']) {
    sandbox.module = { exports: {} };
    vm.runInContext(read('src/' + name), ctx);
    Object.assign(r, sandbox.module.exports(r));
  }
  r.togglePinnedSidecarPlugin = (id) => auxOpens.push(id);
  const el = (tag, parent, attrs = {}, text = '') => {
    const n = doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    n.textContent = text;
    parent?.appendChild(n);
    return n;
  };
  const root = el('div', body, { id: 'root' });
  const split = el('div', root, { 'data-testid': 'sidebar-split' });
  const left = el('div', split);
  el('main', split);
  const nav = el('div', left);
  el('button', nav, { 'data-testid': 'new-conversation-button' });
  const projects = el('div', left);
  const heading = el('div', projects, { 'data-testid': 'section-header' });
  el('h2', heading, {}, 'Projects');
  const plugins = [
    { name: 'example', sidecars: [{ sidecarId: 'example/panel', config: { displayName: 'Example' } }] },
  ];
  const bundled = [{ sidecarId: 'swarm/swarm_board', config: { displayName: 'Swarm' }, isBundled: true }];
  root.__reactContainer$test = {
    current: {
      memoizedProps: { value: { plugins } },
      child: { memoizedProps: { value: { get: () => ({ provider: { getState: () => bundled } }), featureNames: ['extensibility'] } } },
    },
  };

  r.syncLeftSidebar();
  const sec = left.querySelector('.ag-cs-sidebar-extensions');
  assert.ok(sec, 'extensions section mounts');
  assert.equal(sec.querySelector('.ag-cs-ext-toggle').getAttribute('aria-expanded'), 'false', 'starts collapsed when sidebarExtensionsExpanded=false');
  assert.equal(sec.querySelector('.ag-cs-ext-list').hidden, false, 'keeps list visible when ★ pinned items exist');
  assert.deepEqual(
    sec.querySelectorAll('.ag-cs-ext-item').map((b) => b.textContent),
    ['Swarm'],
    'shows only ★ pinned item while collapsed',
  );

  // Clicking aux-pane button opens/toggles in right side pane
  sec.querySelector('.ag-cs-ext-sb-aux').dispatch('click', { isTrusted: true, button: 0, stopPropagation() {} });
  assert.deepEqual(auxOpens, ['swarm/swarm_board']);

  // Expand to see all extensions
  sec.querySelector('.ag-cs-ext-toggle').dispatch('click', { isTrusted: true, button: 0 });
  r.syncLeftSidebar();
  assert.equal(cfg.sidebarExtensionsExpanded, true);
  assert.deepEqual(
    sec.querySelectorAll('.ag-cs-ext-item').map((b) => b.textContent),
    ['Swarm', 'Example'],
  );

  // Pin Example via ★ button
  const exampleRow = sec.querySelector('[data-sidecar-id="example/panel"]');
  exampleRow.querySelector('.ag-cs-ext-star').dispatch('click', { isTrusted: true, button: 0, stopPropagation() {} });
  assert.deepEqual(Array.from(cfg.pinnedSidebarExtensions), ['swarm/swarm_board', 'example/panel']);
  assert.ok(saved.some(([k]) => k === 'pinnedSidebarExtensions'));
});

test('headerExtensionsBar mounts standalone [🧩] menu button, toggles popover, shares toolbar pins, and tears down cleanly', () => {
  const { sandbox, body } = createPassiveQuotaSandbox({});
  sandbox.setTimeout = (fn) => fn();
  const ctx = vm.createContext(sandbox);
  const doc = sandbox.document;
  const pinned = ['agy-claude-studio/studio'];
  const openedSide = [];
  const cfg = { headerExtensionsBar: true, language: 'en' };
  const toolbar = doc.createElement('div');
  const overviewBtn = doc.createElement('button');
  overviewBtn.setAttribute('data-testid', 'toggle-overview-panel');
  toolbar.appendChild(overviewBtn);
  body.appendChild(toolbar);

  const r = {
    cfg,
    destroyed: false,
    getLang: () => cfg.language,
    findActiveTitlebarToolbar: () => toolbar,
    discoverHostSidecarPlugins: () => ({
      map: new Map([
        ['agy-claude-studio/studio', { sidecarId: 'agy-claude-studio/studio', title: 'Claude Studio', viewPath: '/' }],
        ['swarm/swarm_board', { sidecarId: 'swarm/swarm_board', title: 'Swarm', viewPath: '/' }],
      ]),
    }),
    getPinnedToolbarPlugins: () => [...pinned],
    toggleToolbarPluginPin: (id) => {
      const idx = pinned.indexOf(id);
      if (idx >= 0) pinned.splice(idx, 1);
      else pinned.push(id);
    },
    openRightSidecarPane: (id) => { openedSide.push(id); return true; },
    isSidecarCurrentlyActive: (id) => id === 'agy-claude-studio/studio',
    findHostReduxStore: () => null,
    scheduleSync: () => {},
  };
  sandbox.module = { exports: {} };
  vm.runInContext(read('src/runtime/extensions-menu.js'), ctx);
  const api = sandbox.module.exports(r);

  api.syncHeaderExtensionsMenu();
  const btn = toolbar.querySelector('[data-testid="ag-cs-ext-menu-btn"]');
  assert.ok(btn, '[🧩] button mounts in titlebar');
  assert.equal(toolbar.children.indexOf(btn), 0, 'mounts before overview toggle');

  btn.dispatch('click', { stopPropagation() {} });
  const pop = doc.querySelector('[data-testid="ag-cs-ext-popover"]');
  assert.ok(pop, 'popover opens on click');
  assert.equal(pop.querySelectorAll('.ag-cs-ext-pop-row').length, 2);

  // Pin Swarm via star button in popover
  pop.querySelector('[data-sidecar-id="swarm/swarm_board"] .ag-cs-ext-star').dispatch('click', { stopPropagation() {} });
  assert.deepEqual(pinned, ['agy-claude-studio/studio', 'swarm/swarm_board']);

  // Click main row opens right side pane and closes popover
  pop.querySelector('[data-sidecar-id="swarm/swarm_board"] .ag-cs-ext-pop-main').dispatch('click', { stopPropagation() {} });
  assert.deepEqual(openedSide, ['swarm/swarm_board']);
  assert.equal(doc.querySelector('[data-testid="ag-cs-ext-popover"]'), null);

  // Disable tears down cleanly
  cfg.headerExtensionsBar = false;
  api.syncHeaderExtensionsMenu();
  assert.equal(toolbar.querySelector('[data-testid="ag-cs-ext-menu-btn"]'), null);
});

test('stageCollapse transforms segments, respects approvals, applies optional prompt injection, and restores hooks cleanly', () => {
  const { sandbox } = createPassiveQuotaSandbox({});
  const ctx = vm.createContext(sandbox);
  const cfg = { stageCollapse: true, stagePromptInjection: false };
  const r = { cfg, destroyed: false, setTimeout: (fn) => fn() };
  sandbox.module = { exports: {} };
  vm.runInContext(read('src/runtime/stage-collapse.js'), ctx);
  const api = sandbox.module.exports(r);
  const h = api.stageCollapseHelpers;

  // Running turn with stage update -> inline stream
  const stageStep = { type: 'step', step: { step: { case: 'plannerResponse', value: { response: 'Checking files...' } } } };
  const nestedGroup = { type: 'toolGroupCollapsible', key: 'tg-0', steps: [{ metadata: { sourceTrajectoryStepInfo: { stepIndex: 5 } } }] };
  const runningRes = h.transformStageSegmentResult(
    { leadingSteps: [stageStep], body: { type: 'collapsible', isActive: true, content: { groups: [nestedGroup] } } },
    { isRunning: true, isLastTurn: true, segment: { isLatest: true } },
  );
  assert.equal(runningRes.body.type, 'inline');

  // Completed turn -> merged + flattened collapsible with defaultExpanded=false
  const doneRes = h.transformStageSegmentResult(
    { leadingSteps: [stageStep], body: { type: 'collapsible', isActive: false, content: { groups: [nestedGroup] } } },
    { isRunning: false, isLastTurn: true, segment: { isLatest: true } },
  );
  assert.equal(doneRes.leadingSteps.length, 0);
  assert.equal(doneRes.body.defaultExpanded, false);
  assert.equal(doneRes.body.content.groups.length, 2);
  assert.equal(doneRes.body.content.groups[1].key, 'step-5');

  // Auto-collapse guard never collapses pending approvals or user-toggled turns
  assert.equal(h.shouldAutoCollapseTurn({ turnIsRunning: false, workedVisible: true, expanded: true, userToggled: false, autoCollapsed: false, hasApproval: true, seenRunning: true, isLast: true, hasFinalAnswer: true }), false);
  assert.equal(h.shouldAutoCollapseTurn({ turnIsRunning: false, workedVisible: true, expanded: true, userToggled: true, autoCollapsed: false, hasApproval: false, seenRunning: true, isLast: true, hasFinalAnswer: true }), false);
  assert.equal(h.shouldAutoCollapseTurn({ turnIsRunning: false, workedVisible: true, expanded: true, userToggled: false, autoCollapsed: false, hasApproval: false, seenRunning: true, isLast: true, hasFinalAnswer: true }), true);

  // Prompt injection fallback adds and removes agy_cs_stage_updates cleanly
  const baseCascade = { plannerConfig: { noToolExplanation: true, noToolSummary: true } };
  const injected = h.applyStageUpdateConfig(baseCascade, true, null);
  assert.equal(injected.plannerConfig.noToolExplanation, false);
  assert.equal(injected.plannerConfig.promptSectionCustomizationConfig.appendPromptSections.some((s) => s.title === h.STAGE_PROMPT_TITLE), true);
  const stripped = h.applyStageUpdateConfig(injected, false, null);
  assert.equal(stripped.plannerConfig.promptSectionCustomizationConfig.appendPromptSections.length, 0);

  // Native global segment hook installs and restores cleanly on teardown
  function fakeSegRender(arg) {
    // getStepRendererConfig: hasBeenCollapsed: leadingSteps:
    return { leadingSteps: [], body: { type: 'collapsible', content: { groups: [] } }, arg };
  }
  sandbox.fakeSegRender = fakeSegRender;
  api.syncStageCollapse();
  assert.notEqual(sandbox.fakeSegRender, fakeSegRender, 'hooks native segment renderer when enabled');
  cfg.stageCollapse = false;
  api.syncStageCollapse();
  assert.equal(sandbox.fakeSegRender, fakeSegRender, 'restores original segment renderer on disable');
});

test('composer CSS supports optional centered layout, swappable dual-ring order, cache TTL 3 colors, and orchestrator prefix mirror', () => {
  const css = cdp.readCss();
  assert.match(css, /\[data-ag-cs-footer-layout="centered"\] \.agy-composer-footer::before\s*\{[\s\S]*?order:\s*3;/);
  assert.match(css, /\[data-ag-cs-footer-layout="centered"\] \.agy-composer-footer::after\s*\{[\s\S]*?order:\s*5;/);
  assert.match(css, /\[data-ag-cs-footer-layout="centered"\] \.agy-composer-footer \.ag-cs-orch-switch\s*\{[\s\S]*?order:\s*6\s*!important;/);
  assert.match(css, /\[data-ag-cs-ring-order="studio-left"\] \.agy-composer-footer \.ag-cs-context-ring\s*\{[\s\S]*?order:\s*10\s*!important;/);
  assert.match(css, /\[data-ag-cs-ring-order="studio-left"\] \.agy-composer-footer \[data-testid="context-usage-indicator"\]\s*\{[\s\S]*?order:\s*11\s*!important;/);
  assert.match(css, /\[data-ag-cs-orch-prefix-hidden="1"\] > span:not\(\.ag-cs-orch-model-mirror\)/);
  assert.match(css, /\[data-ag-cs-cache-ttl="hot"\]/);
  assert.match(css, /\[data-ag-cs-cache-ttl="warn"\]/);
  assert.match(css, /\[data-ag-cs-cache-ttl="cold"\]/);
  assert.match(css, /\[data-testid="holiday-snow-overlay"\]\s*\{[\s\S]*?top:\s*var\(--ag-cs-snow-top,\s*0px\)/);
  assert.match(css, /\[data-testid="holiday-frost-overlay"\]\s*\{[\s\S]*?border-radius:\s*14px/);
  assert.match(css, /\[data-ag-cs-host-theme="light"\]\[data-ag-cs-palette\$="-dark"\][\s\S]*?holiday-snow-overlay/);
  assert.match(css, /\[data-ag-cs-host-theme="dark"\]:not\(\[data-ag-cs-palette="host"\]\):not\(\[data-ag-cs-palette\$="-dark"\]\)[\s\S]*?holiday-frost-overlay/);
  assert.ok(cdp.REMOVE_EXPRESSION.includes('--ag-cs-snow-top'), 'REMOVE_EXPRESSION cleans --ag-cs-snow-top');

  // Sidecar settings HTML exposes all 5 locales for every new option
  const html = readStudioHtml();
  const api = vm.runInNewContext(
    html.slice(html.indexOf('const PALETTE_OPTS ='), html.indexOf('const ALL_SETTINGS_GROUP_IDS =')) + '\n({ TEXTS })',
  );
  for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en', 'ja']) {
    for (const k of ['sidebarExtensionsSection', 'headerExtensionsBar', 'stageCollapse', 'stagePromptInjection', 'footerLayout', 'ringOrder', 'cacheTtlHint', 'quotaCycleMode']) {
      assert.ok(api.TEXTS[lang].items[k]?.[0], `${lang} missing ${k} title`);
      assert.ok(api.TEXTS[lang].items[k]?.[1], `${lang} missing ${k} description`);
    }
  }
});

test('syncOrchestratorSwitch hides Orchestrator prefix on model trigger via React-safe mirror and restores when inactive', () => {
  const { sandbox, body } = createPassiveQuotaSandbox({});
  sandbox.setTimeout = (fn) => fn();
  const ctx = vm.createContext(sandbox);
  const doc = sandbox.document;
  vm.runInContext(read('src/periodic-core.js'), ctx);

  const modelOptions = [
    { value: 1, modelId: 'gemini-4-neon-low', label: 'Gemini 4 Neon (Low)' },
    { value: 2, modelId: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
    { value: 9, modelId: 'orchestrator-neon', label: 'Orchestrator (Neon)' },
  ];
  const planners = [
    { value: 'p-neon-low', label: 'Gemini 4 Neon (Low)' },
    { value: 'p-neon-high', label: 'Gemini 4 Neon (High)' },
  ];
  let selectedModel = modelOptions[2];
  const fiberProps = {
    modelOptions,
    get selectedModel() { return selectedModel; },
    setSelectedModel(opt) { selectedModel = opt; },
    orchestratorPlanners: planners,
    orchestratorPick: { value: planners[1].value, select() {} },
    orchestratorDefaultPlanner: planners[1],
  };

  const card = doc.createElement('div');
  card.className = 'surface-composer-card';
  const footer = doc.createElement('div');
  footer.className = 'agy-composer-footer';
  const modelBtn = doc.createElement('button');
  modelBtn.setAttribute('data-testid', 'model-selector-trigger');
  const outerSpan = doc.createElement('span');
  const prefixSpan = doc.createElement('span');
  prefixSpan.textContent = 'Orchestrator';
  const innerSpan = doc.createElement('span');
  innerSpan.textContent = 'Gemini 4 Neon (High)';
  outerSpan.appendChild(prefixSpan);
  outerSpan.appendChild(innerSpan);
  modelBtn.appendChild(outerSpan);
  footer.appendChild(modelBtn);
  card.appendChild(footer);
  body.appendChild(card);

  const cfg = {
    periodicSelector: true,
    orchestratorSwitch: true,
    composerRestyle: true,
    effortSliderStyle: 'claude',
    language: 'zh-CN',
  };
  const r = {
    cfg,
    destroyed: false,
    setTimeout: (fn) => fn(),
    clearTimeout: () => {},
    periodicCore: sandbox.__agCsPeriodicCore,
    lastStandardModelMeta: { effortId: 'high' },
    psSyncState: { status: 'idle', label: '', timer: null, reqId: '' },
    getLang: () => cfg.language,
    uiText: () => ({}),
    isDarkTheme: () => false,
    isEffortSliderEnabled: () => true,
    getModelFiberProps: () => fiberProps,
    rememberStandardModel: () => {},
    rememberOrchestratorPlanner: () => {},
    readOrchestratorPrefHint: () => null,
    syncOrRestoreOrchestratorPlanner: () => {},
    resolveInlineModelAnchor: () => ({ parent: footer }),
    closeEffortPopover: () => {},
    closeContextPopover: () => {},
    syncWindowsTitleBarOverlay: () => {},
    syncPassiveQuotaCache: () => {},
    scheduleSync: () => {},
    queueSmoothCaret: () => {},
    getQuotaPctForModel: () => null,
    formatResetTime: () => '',
  };
  sandbox.module = { exports: {} };
  vm.runInContext(read('src/runtime/periodic-selector.js'), ctx);
  const api = sandbox.module.exports(r);

  // Orchestrator active: hides "Orchestrator" prefix and mirrors only planner name + effort badge
  api.syncOrchestratorSwitch(card, footer, modelBtn);
  assert.equal(modelBtn.getAttribute('data-ag-cs-orch-prefix-hidden'), '1');
  const mirror = modelBtn.querySelector('.ag-cs-orch-model-mirror');
  assert.ok(mirror, 'mirror span renders when Orchestrator is active');
  assert.equal(mirror.querySelector('.ag-cs-orch-model-base')?.textContent, 'Gemini 4 Neon');
  assert.equal(mirror.querySelector('.ag-cs-orch-model-eff')?.textContent, 'High');
  assert.equal(mirror.querySelector('.ag-cs-orch-model-eff')?.getAttribute('data-ag-cs-effort'), 'high');

  // Turning Orchestrator off clears prefix hiding & mirror cleanly
  selectedModel = modelOptions[1];
  api.syncOrchestratorSwitch(card, footer, modelBtn);
  assert.equal(modelBtn.getAttribute('data-ag-cs-orch-prefix-hidden'), null);
  assert.equal(modelBtn.querySelector('.ag-cs-orch-model-mirror'), null);
});
