import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import cdp from '../src/cdp.js';
import { readStudioHtml } from '../sidecars/studio/main.mjs';
import { createPassiveQuotaSandbox } from './helpers/passive-quota-sandbox.mjs';

const read = (rel) => fs.readFileSync(new URL('../' + rel, import.meta.url), 'utf8');

test('headerExtensionsBar config defaults off, validates cleanly, keeps payload <3072B, and avoids vendor hardcoding', () => {
  assert.equal(cdp.DEFAULT_CONFIG.headerExtensionsBar, false);
  assert.equal(cdp.validateConfigSetting('headerExtensionsBar', true), true);
  assert.equal(cdp.validateConfigSetting('headerExtensionsBar', false), true);
  assert.equal(cdp.validateConfigSetting('headerExtensionsBar', 'yes'), false);
  assert.equal(cdp.sanitizeConfig({ headerExtensionsBar: true }).headerExtensionsBar, true);

  const hash = cdp.computeHash(cdp.readRuntimeBundle());
  const script = cdp.buildConfigScriptExpression({ ...cdp.DEFAULT_CONFIG, pinnedToolbarPlugins: [] }, hash);
  assert.ok(Buffer.byteLength(script) < 3072, `Expected <3072 bytes, got ${Buffer.byteLength(script)}`);

  const src = read('src/runtime/extensions-menu.js');
  assert.equal(/agy-capsule|agy-dart|usage-monitor|agy-powertools/.test(src), false, 'must not hardcode third-party plugin IDs');
  assert.match(src, /Copyright \(c\) 2026 0DNANCY[\s\S]*?MIT License/, 'retains MIT license copyright attribution');
  assert.ok(cdp.REMOVE_EXPRESSION.includes('.ag-cs-ext-menu-btn'), 'REMOVE_EXPRESSION cleans menu button');
  assert.ok(cdp.REMOVE_EXPRESSION.includes('.ag-cs-ext-popover'), 'REMOVE_EXPRESSION cleans popover');
});

test('headerExtensionsBar performs zero DOM queries while disabled, opens full sidecarId via togglePinnedSidecarPlugin, validates .ok, enforces 12-pin cap, and tears down cleanly', () => {
  const { sandbox, body } = createPassiveQuotaSandbox({});
  const ctx = vm.createContext(sandbox);
  const doc = sandbox.document;
  let queryCalls = 0;
  const origQsa = doc.querySelectorAll.bind(doc);
  doc.querySelectorAll = (...args) => {
    queryCalls += 1;
    return origQsa(...args);
  };

  const pinned = ['beta/panel'];
  const toggled = [];
  const cfg = { headerExtensionsBar: false, language: 'en' };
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
        ['gamma/ext', { sidecarId: 'gamma/ext', title: 'Gamma', viewPath: '/' }],
        ['alpha/ext', { sidecarId: 'alpha/ext', title: 'Alpha', viewPath: '/' }],
        ['beta/panel', { sidecarId: 'beta/panel', title: 'Beta', viewPath: '/' }],
      ]),
    }),
    getPinnedToolbarPlugins: () => [...pinned],
    toggleToolbarPluginPin: (id) => {
      const idx = pinned.indexOf(id);
      if (idx >= 0) pinned.splice(idx, 1);
      else if (pinned.length < 12) pinned.push(id);
    },
    togglePinnedSidecarPlugin: (id, opts) => {
      toggled.push({ id, openOnly: Boolean(opts?.openOnly) });
      return { ok: true };
    },
    openRightSidecarPane: () => ({ ok: false, status: 'invalid_target' }),
    isSidecarCurrentlyActive: (id) => id === 'beta/panel',
    findHostReduxStore: () => null,
    scheduleSync: () => {},
  };

  sandbox.module = { exports: {} };
  vm.runInContext(read('src/runtime/extensions-menu.js'), ctx);
  const api = sandbox.module.exports(r);

  // 1. Disabled by default -> zero DOM scans
  api.syncHeaderExtensionsMenu();
  api.teardownHeaderExtensionsMenu();
  assert.equal(queryCalls, 0, 'must perform zero querySelectorAll scans while disabled');

  // 2. Real failure objects from openRightSidecarPane must never be coerced as truthy success
  const failApi = sandbox.module.exports({
    ...r,
    togglePinnedSidecarPlugin: () => ({ ok: false, status: 'not_found' }),
    openSidebarSidecar: () => ({ ok: false, status: 'not_found' }),
  });
  assert.equal(failApi.openSidecarInRightPane('gamma/ext'), false, 'must validate .ok and never coerce failure objects to true');

  // 3. Enable -> mounts before overviewBtn, sorts pinned first then alphabetical
  cfg.headerExtensionsBar = true;
  api.syncHeaderExtensionsMenu();
  const btn = toolbar.querySelector('[data-testid="ag-cs-ext-menu-btn"]');
  assert.ok(btn, '[🧩] button mounts when enabled');
  assert.equal(toolbar.children.indexOf(btn), 0);

  btn.dispatch('click', { stopPropagation() {}, preventDefault() {} });
  const pop = doc.querySelector('[data-testid="ag-cs-ext-popover"]');
  assert.ok(pop, 'popover opens on click');
  const order = Array.from(pop.querySelectorAll('.ag-cs-ext-pop-row')).map((n) => n.getAttribute('data-sidecar-id'));
  assert.deepEqual(order, ['beta/panel', 'alpha/ext', 'gamma/ext'], 'sorts pinned first then alphabetical');

  // 4. Clicking an extension opens via togglePinnedSidecarPlugin with full sidecarId
  pop.querySelector('[data-sidecar-id="alpha/ext"] .ag-cs-ext-pop-main').dispatch('click', { stopPropagation() {} });
  assert.deepEqual(toggled, [{ id: 'alpha/ext', openOnly: false }]);
  assert.equal(doc.querySelector('[data-testid="ag-cs-ext-popover"]'), null, 'popover closes after launch');

  // 5. Pinning enforces 12-item cap cleanly
  for (let i = 0; i < 11; i += 1) pinned.push(`extra/p${i}`);
  assert.equal(pinned.length, 12);
  btn.dispatch('click', { stopPropagation() {}, preventDefault() {} });
  const popAtCap = doc.querySelector('[data-testid="ag-cs-ext-popover"]');
  const alphaStar = popAtCap.querySelector('[data-sidecar-id="alpha/ext"] .ag-cs-ext-star');
  assert.equal(alphaStar.disabled, true, 'unpinned star disables at 12-pin cap');
  alphaStar.dispatch('click', { stopPropagation() {} });
  assert.equal(pinned.length, 12, 'clicking disabled star does not exceed 12 pins');

  // 6. Disable tears down cleanly and returns to zero-scan idle
  cfg.headerExtensionsBar = false;
  api.syncHeaderExtensionsMenu();
  assert.equal(toolbar.querySelector('[data-testid="ag-cs-ext-menu-btn"]'), null);
  assert.equal(doc.querySelector('[data-testid="ag-cs-ext-popover"]'), null);
  const callsAfterTeardown = queryCalls;
  api.syncHeaderExtensionsMenu();
  assert.equal(queryCalls, callsAfterTeardown, 'subsequent disabled syncs perform zero DOM scans');
});

test('Sidecar exposes headerExtensionsBar across all 5 locales without modifying Labs', () => {
  const html = readStudioHtml();
  const api = vm.runInNewContext(
    html.slice(html.indexOf('const PALETTE_OPTS ='), html.indexOf('const ALL_SETTINGS_GROUP_IDS =')) + '\n({ TEXTS })',
  );
  for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en', 'ja']) {
    assert.ok(api.TEXTS[lang].items.headerExtensionsBar?.[0], `${lang} missing headerExtensionsBar title`);
    assert.ok(api.TEXTS[lang].items.headerExtensionsBar?.[1], `${lang} missing headerExtensionsBar description`);
  }
});
