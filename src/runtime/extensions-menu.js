// Top-right standalone Extensions ([🧩]) quick dropdown for AGY Claude Studio.
// Adapted from 0DNANCY/agy-claude-style (Copyright (c) 2026 0DNANCY, MIT License).
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// Design notes:
// - Strictly opt-in (headerExtensionsBar: false by default) with zero DOM queries when disabled.
// - Coexists with toolbarPluginPin (shares pinnedToolbarPlugins, 12-item cap) without vendor hardcoding.
// - Opens full sidecarId targets via togglePinnedSidecarPlugin / openSidebarSidecar and validates `.ok`.
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else (globalThis.__agCsRuntimeParts ||= []).push(factory);
})(function createExtensionsMenu(runtime) {
  const {
    getLang, findActiveTitlebarToolbar, discoverHostSidecarPlugins,
    getPinnedToolbarPlugins, toggleToolbarPluginPin, openRightSidecarPane,
    togglePinnedSidecarPlugin, openSidebarSidecar,
    isSidecarCurrentlyActive, findHostReduxStore,
  } = runtime;

  const MAX_TOOLBAR_PINS = 12;

  const MENU_I18N = {
    'zh-CN': {
      title: '扩展',
      pinHint: '★ 钉选至顶栏',
      openSideTip: (n) => `${n} — 左键在右侧栏打开/切换`,
      fullBtn: '主面板',
      openMainTip: (n) => `在主面板全屏打开 ${n}`,
      pinTip: (n) => `钉选到顶栏快捷区 ${n}`,
      unpinTip: (n) => `取消顶栏钉选 ${n}`,
      pinLimitTip: '顶栏最多钉选 12 项',
      btnTitle: '扩展菜单（左键打开/切换 · 右键关闭侧面板）',
      empty: '未发现可用的 UI 扩展',
    },
    'zh-TW': {
      title: '擴充功能',
      pinHint: '★ 釘選至頂列',
      openSideTip: (n) => `${n} — 左鍵在右側欄開啟/切換`,
      fullBtn: '主面板',
      openMainTip: (n) => `在主面板全螢幕開啟 ${n}`,
      pinTip: (n) => `釘選到頂列快捷區 ${n}`,
      unpinTip: (n) => `取消頂列釘選 ${n}`,
      pinLimitTip: '頂列最多釘選 12 項',
      btnTitle: '擴充功能選單（左鍵開啟/切換 · 右鍵關閉側面板）',
      empty: '未發現可用的 UI 擴充功能',
    },
    yue: {
      title: '擴充功能',
      pinHint: '★ 釘選去頂欄',
      openSideTip: (n) => `${n} — 左鍵喺右邊欄開/切換`,
      fullBtn: '主面板',
      openMainTip: (n) => `喺主面板全螢幕打開 ${n}`,
      pinTip: (n) => `釘選去頂欄快捷區 ${n}`,
      unpinTip: (n) => `取消頂欄釘選 ${n}`,
      pinLimitTip: '頂欄最多釘選 12 項',
      btnTitle: '擴充功能選單（左鍵開/切換 · 右鍵關閉側面板）',
      empty: '搵唔到可用嘅 UI 擴充功能',
    },
    en: {
      title: 'Extensions',
      pinHint: '★ Pin to titlebar',
      openSideTip: (n) => `${n} — Click to toggle in right pane`,
      fullBtn: 'Main',
      openMainTip: (n) => `Open ${n} in full main panel`,
      pinTip: (n) => `Pin ${n} to titlebar`,
      unpinTip: (n) => `Unpin ${n} from titlebar`,
      pinLimitTip: 'Up to 12 pinned titlebar items',
      btnTitle: 'Extensions menu (Left-click: open · Right-click: close side pane)',
      empty: 'No UI extensions detected',
    },
    ja: {
      title: '拡張機能',
      pinHint: '★ タイトルバー固定',
      openSideTip: (n) => `${n} — クリックで右パネル切替`,
      fullBtn: 'メイン',
      openMainTip: (n) => `${n} をメイン画面で開く`,
      pinTip: (n) => `${n} をタイトルバーに固定`,
      unpinTip: (n) => `${n} の固定を解除`,
      pinLimitTip: '固定できる拡張機能は最大12件です',
      btnTitle: '拡張機能メニュー（左クリックで切替・右クリックで右パネルを閉じる）',
      empty: '利用可能な UI 拡張機能はありません',
    },
  };

  function getMenuLoc() {
    const lang = typeof getLang === 'function' ? getLang() : 'en';
    return MENU_I18N[lang] || MENU_I18N.en;
  }

  function puzzleSvg(size = 15) {
    return (
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
      '<path d="M19.439 7.85c-.049.322.059.648.289.878l1.568 1.568c.47.47.706 1.087.706 1.704s-.235 1.233-.706 1.704l-1.611 1.611a.98.98 0 0 1-.837.276c-.47-.07-.802-.48-.968-.925a2.501 2.501 0 1 0-3.214 3.214c.446.166.855.497.925.968a.979.979 0 0 1-.276.837l-1.61 1.61a2.404 2.404 0 0 1-1.705.707 2.402 2.402 0 0 1-1.704-.706l-1.568-1.568a1.026 1.026 0 0 0-.877-.29c-.493.074-.84.504-1.02.968a2.5 2.5 0 1 1-3.237-3.237c.464-.18.894-.527.967-1.02a1.026 1.026 0 0 0-.289-.877l-1.568-1.568A2.402 2.402 0 0 1 1.998 12c0-.617.236-1.234.706-1.704L4.315 8.685a.98.98 0 0 1 .837-.276c.47.07.802.48.968.925a2.501 2.501 0 1 0 3.214-3.214c-.446-.166-.855-.497-.925-.968a.979.979 0 0 1 .276-.837l1.61-1.61a2.404 2.404 0 0 1 1.705-.707c.617 0 1.234.236 1.704.706l1.568 1.568c.23.23.556.338.877.29.493-.074.84-.504 1.02-.968a2.5 2.5 0 1 1 3.237 3.237c-.464.18-.894.527-.967 1.02Z"/>' +
      '</svg>'
    );
  }

  function starSvg(filled, size = 13) {
    return (
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
      '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>' +
      '</svg>'
    );
  }

  function appendNeutralExtIcon(container, ext, size = 15) {
    if (!container) return;
    const rawIcon = typeof ext?.iconUrl === 'string' ? ext.iconUrl.trim() : '';
    if (rawIcon && /^(?:https?:|data:image\/(?:png|svg\+xml|webp|jpeg);|plugin:)/i.test(rawIcon)) {
      const img = document.createElement('img');
      img.src = rawIcon;
      img.alt = '';
      img.width = size;
      img.height = size;
      img.className = 'ag-cs-ext-ic-img';
      img.setAttribute('aria-hidden', 'true');
      container.appendChild(img);
      return;
    }
    container.innerHTML = puzzleSvg(size);
  }

  // Neutral ordering: pinned items first (preserving pinnedToolbarPlugins order), then alphabetical by title.
  function sortExtensionsList(items, pinnedIds) {
    const pinIndex = new Map();
    (Array.isArray(pinnedIds) ? pinnedIds : []).forEach((id, idx) => pinIndex.set(id, idx));
    return [...items].sort((a, b) => {
      const aPin = pinIndex.has(a.sidecarId) ? pinIndex.get(a.sidecarId) : Infinity;
      const bPin = pinIndex.has(b.sidecarId) ? pinIndex.get(b.sidecarId) : Infinity;
      if (aPin !== bPin) return aPin - bPin;
      return String(a.title || a.sidecarId).localeCompare(String(b.title || b.sidecarId));
    });
  }

  function openSidecarInRightPane(sidecarId, { openOnly = false } = {}) {
    if (!sidecarId) return false;
    if (typeof togglePinnedSidecarPlugin === 'function') {
      const res = togglePinnedSidecarPlugin(sidecarId, { openOnly });
      if (res === true || res?.ok === true) return true;
    }
    if (typeof openSidebarSidecar === 'function') {
      const res = openSidebarSidecar(sidecarId);
      if (res === true || res?.ok === true) return true;
    }
    if (sidecarId === 'agy-claude-studio/studio' && typeof openRightSidecarPane === 'function') {
      const res = openRightSidecarPane('studio');
      if (res === true || res?.ok === true) return true;
    }
    return false;
  }

  function parseActiveMainViewSidecar() {
    const p = String((typeof location !== 'undefined' && location?.pathname) || '');
    const m = p.match(/^\/view\/([^/?#]+)/);
    if (!m) return null;
    try {
      const decoded = decodeURIComponent(m[1]);
      if (!decoded.startsWith('sidecar/')) return null;
      const rest = decoded.slice('sidecar/'.length);
      const colon = rest.indexOf(':');
      if (colon < 0) return { sidecarId: rest, path: '/' };
      return { sidecarId: rest.slice(0, colon), path: rest.slice(colon + 1) || '/' };
    } catch {
      return null;
    }
  }

  let menuBtnEl = null;
  let popoverEl = null;
  let hasMounted = false;
  let lastNonViewUrl = null;
  let lastSig = '';

  function rememberNonViewLocation() {
    const p = String((typeof location !== 'undefined' && location?.pathname) || '');
    if (p && !p.startsWith('/view/')) {
      lastNonViewUrl = p + String((typeof location !== 'undefined' && location?.search) || '');
    }
  }

  function findFiberRouter() {
    if (typeof document === 'undefined') return null;
    const rootEl = document.getElementById?.('root') || document.body?.firstElementChild;
    if (!rootEl) return null;
    const key = Object.keys(rootEl).find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactContainer$'));
    const start = key ? (rootEl[key]?.current || rootEl[key]) : null;
    if (!start) return null;
    const stack = [start];
    const seen = new Set();
    for (let steps = 0; stack.length && steps < 4000; steps += 1) {
      const f = stack.pop();
      if (!f || seen.has(f)) continue;
      seen.add(f);
      const val = f.memoizedProps?.value;
      if (val && typeof val === 'object') {
        const cand = val.router && typeof val.router.navigate === 'function' ? val.router : val;
        if (cand && cand.routesByPath && typeof cand.navigate === 'function') return cand;
      }
      if (f.child) stack.push(f.child);
      if (f.sibling) stack.push(f.sibling);
    }
    return null;
  }

  function parsePanelScope() {
    const p = String((typeof location !== 'undefined' && location?.pathname) || '');
    const m = p.match(/^\/(?:c|battle)\/([^/?#]+)/) || p.match(/^\/forked\/[^/?#]+\/([^/?#]+)/);
    if (m) return { kind: 'cascadeId', cascadeId: decodeURIComponent(m[1]) };
    if (p === '/' || p === '') {
      try {
        const projectId = new URLSearchParams(String(location?.search || '')).get('project');
        if (projectId) return { kind: 'newConversation', projectId };
      } catch {}
    }
    return { kind: 'home' };
  }

  function openInMainPanel(ext) {
    if (!ext) return false;
    const activeMain = parseActiveMainViewSidecar();
    const router = findFiberRouter();
    if (activeMain && activeMain.sidecarId === ext.sidecarId) {
      if (router && lastNonViewUrl) {
        try {
          const u = new URL(lastNonViewUrl, location?.origin || 'http://localhost');
          const mConvo = u.pathname.match(/^\/c\/([^/?#]+)/);
          if (mConvo) {
            void router.navigate({ to: '/c/$cascadeId', params: { cascadeId: decodeURIComponent(mConvo[1]) }, search: (prev) => prev });
            return true;
          }
        } catch {}
      }
      try {
        if (typeof window !== 'undefined' && window.history?.length > 1) window.history.back();
        else if (router) void router.navigate({ to: '/' });
      } catch {}
      return true;
    }
    rememberNonViewLocation();
    if (router && typeof runtime.canvasRoute === 'function') {
      const viewPath = ext.hasDeclaredView === false ? '' : (ext.rawViewPath || ext.viewPath || '/');
      const route = runtime.canvasRoute(router.routesByPath, ext.sidecarId, viewPath);
      if (route) {
        void Promise.resolve(router.navigate(route)).then(() => runtime.scheduleSync?.()).catch(() => {});
        return true;
      }
    }
    return openSidecarInRightPane(ext.sidecarId, { openOnly: true });
  }

  function closeActiveSideOrMain() {
    closeHeaderExtensionsPopover();
    const store = typeof findHostReduxStore === 'function' ? findHostReduxStore() : null;
    if (store && typeof store.dispatch === 'function') {
      const scope = parsePanelScope();
      const auxOpen = document.querySelector?.('[data-aux-pane-open="true"]');
      if (auxOpen) {
        try {
          store.dispatch({ type: 'sidePanel/setSidePanelOpen', payload: { panelScope: scope, isOpen: false } });
          runtime.scheduleSync?.();
          return true;
        } catch {}
      }
    }
    const activeMain = parseActiveMainViewSidecar();
    if (activeMain) {
      return openInMainPanel(activeMain);
    }
    const toggleBtn = document.querySelector?.('[data-testid="toggle-aux-sidebar"]');
    if (toggleBtn && document.querySelector?.('[data-aux-pane-open="true"]')) {
      try { toggleBtn.click(); return true; } catch {}
    }
    return false;
  }

  function closeHeaderExtensionsPopover() {
    if (popoverEl && popoverEl.parentNode) {
      popoverEl.parentNode.removeChild(popoverEl);
    }
    popoverEl = null;
    if (menuBtnEl) {
      menuBtnEl.classList.remove('is-menu-open');
      menuBtnEl.setAttribute('aria-expanded', 'false');
    }
  }

  function getDiscoveredExtensions() {
    const found = typeof discoverHostSidecarPlugins === 'function'
      ? Array.from(discoverHostSidecarPlugins().map.values())
      : [];
    if (found.length > 0) return found;
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      const seen = new Map();
      for (const slot of document.querySelectorAll('[data-testid="sidecar-iframe-slot"][data-sidecar-id]')) {
        const sidecarId = String(slot.getAttribute('data-sidecar-id') || '').trim();
        if (!sidecarId || seen.has(sidecarId)) continue;
        const iframe = slot.querySelector?.('iframe');
        const title = String(iframe?.getAttribute?.('title') || '').trim() || sidecarId.split('/')[0];
        seen.set(sidecarId, { sidecarId, title, viewPath: '/' });
      }
      if (seen.size > 0) return Array.from(seen.values());
    }
    return [];
  }

  function renderPopoverContents() {
    if (!popoverEl || typeof document === 'undefined') return;
    const L = getMenuLoc();
    const pinned = typeof getPinnedToolbarPlugins === 'function' ? getPinnedToolbarPlugins() : [];
    const pinSet = new Set(pinned);
    const atPinCap = pinSet.size >= MAX_TOOLBAR_PINS;
    const exts = sortExtensionsList(getDiscoveredExtensions(), pinned);
    const activeMain = parseActiveMainViewSidecar();

    popoverEl.innerHTML = '';

    const head = document.createElement('div');
    head.className = 'ag-cs-ext-pop-head';
    const headTitle = document.createElement('span');
    headTitle.textContent = L.title;
    const headHint = document.createElement('span');
    headHint.className = 'ag-cs-ext-pop-hint';
    headHint.textContent = L.pinHint;
    head.append(headTitle, headHint);
    popoverEl.appendChild(head);

    if (exts.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'ag-cs-ext-pop-empty';
      empty.textContent = L.empty;
      popoverEl.appendChild(empty);
      return;
    }

    for (const ext of exts) {
      const isPinned = pinSet.has(ext.sidecarId);
      const isAuxActive = typeof isSidecarCurrentlyActive === 'function' && isSidecarCurrentlyActive(ext.sidecarId);
      const isMainActive = Boolean(activeMain && activeMain.sidecarId === ext.sidecarId);
      const label = String(ext.title || ext.sidecarId).trim();

      const row = document.createElement('div');
      row.className = 'ag-cs-ext-pop-row' + (isAuxActive || isMainActive ? ' is-active' : '');
      row.setAttribute('data-sidecar-id', ext.sidecarId);

      const mainBtn = document.createElement('button');
      mainBtn.type = 'button';
      mainBtn.className = 'ag-cs-ext-pop-main';
      mainBtn.title = L.openSideTip(label);
      const ic = document.createElement('span');
      ic.className = 'ag-cs-ext-ic';
      appendNeutralExtIcon(ic, ext, 15);
      const lbl = document.createElement('span');
      lbl.className = 'ag-cs-ext-pop-lbl';
      lbl.textContent = label;
      mainBtn.append(ic, lbl);
      mainBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        closeHeaderExtensionsPopover();
        if (ev.shiftKey) openInMainPanel(ext);
        else openSidecarInRightPane(ext.sidecarId, { openOnly: false });
      });

      const fullBtn = document.createElement('button');
      fullBtn.type = 'button';
      fullBtn.className = 'ag-cs-ext-pop-full';
      fullBtn.textContent = L.fullBtn;
      fullBtn.title = L.openMainTip(label);
      fullBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        closeHeaderExtensionsPopover();
        openInMainPanel(ext);
      });

      const starBtn = document.createElement('button');
      starBtn.type = 'button';
      starBtn.className = 'ag-cs-ext-star' + (isPinned ? ' is-pinned' : '');
      starBtn.setAttribute('data-action', 'pin-header');
      starBtn.setAttribute('aria-pressed', String(isPinned));
      if (!isPinned && atPinCap) {
        starBtn.disabled = true;
        starBtn.title = L.pinLimitTip;
      } else {
        starBtn.title = isPinned ? L.unpinTip(label) : L.pinTip(label);
      }
      starBtn.innerHTML = starSvg(isPinned, 13);
      starBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (!isPinned && atPinCap) return;
        if (typeof toggleToolbarPluginPin === 'function') {
          toggleToolbarPluginPin(ext.sidecarId, { title: label });
        }
        renderPopoverContents();
      });

      row.append(mainBtn, fullBtn, starBtn);
      popoverEl.appendChild(row);
    }
  }

  function positionPopover(anchorBtn) {
    if (!popoverEl || !anchorBtn) return;
    const rect = anchorBtn.getBoundingClientRect?.();
    if (!rect || (rect.width === 0 && rect.height === 0)) return;
    const vw = typeof window !== 'undefined' ? window.innerWidth || 1200 : 1200;
    const popW = 248;
    const rightGap = Math.max(8, Math.round(vw - rect.right));
    const topPx = Math.round(rect.bottom + 6);
    popoverEl.style.top = `${topPx}px`;
    if (vw - rightGap - popW < 8) {
      popoverEl.style.left = '8px';
      popoverEl.style.right = 'auto';
    } else {
      popoverEl.style.right = `${rightGap}px`;
      popoverEl.style.left = 'auto';
    }
  }

  function openHeaderExtensionsPopover(anchorBtn) {
    if (!anchorBtn || typeof document === 'undefined') return;
    closeHeaderExtensionsPopover();
    const pop = document.createElement('div');
    pop.className = 'ag-cs-ext-popover';
    pop.setAttribute('data-testid', 'ag-cs-ext-popover');
    pop.setAttribute('data-ag-no-i18n', '');
    pop.setAttribute('role', 'menu');
    popoverEl = pop;
    hasMounted = true;
    renderPopoverContents();
    document.body.appendChild(pop);
    positionPopover(anchorBtn);
    anchorBtn.classList.add('is-menu-open');
    anchorBtn.setAttribute('aria-expanded', 'true');
  }

  function createMenuButton() {
    const L = getMenuLoc();
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ag-cs-ext-menu-btn';
    btn.setAttribute('data-testid', 'ag-cs-ext-menu-btn');
    btn.setAttribute('data-ag-no-i18n', '');
    btn.setAttribute('aria-haspopup', 'menu');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-label', L.title);
    btn.title = L.btnTitle;
    btn.innerHTML = puzzleSvg(15);
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
      if (popoverEl && popoverEl.isConnected) {
        closeHeaderExtensionsPopover();
      } else {
        openHeaderExtensionsPopover(btn);
      }
    });
    btn.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      closeActiveSideOrMain();
    });
    return btn;
  }

  function teardownHeaderExtensionsMenu() {
    closeHeaderExtensionsPopover();
    if (menuBtnEl) {
      try { menuBtnEl.remove(); } catch {}
      menuBtnEl = null;
    }
    if (hasMounted && typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('.ag-cs-ext-menu-btn, .ag-cs-ext-popover').forEach((n) => {
        try { n.remove(); } catch {}
      });
    }
    hasMounted = false;
    lastSig = '';
  }

  function syncHeaderExtensionsMenu() {
    if (runtime.destroyed || runtime.cfg.headerExtensionsBar !== true) {
      if (hasMounted || menuBtnEl || popoverEl) teardownHeaderExtensionsMenu();
      return;
    }
    const toolbar = typeof findActiveTitlebarToolbar === 'function' ? findActiveTitlebarToolbar() : null;
    if (!toolbar) return;

    const exts = getDiscoveredExtensions();
    if (exts.length === 0) {
      if (hasMounted || menuBtnEl || popoverEl) teardownHeaderExtensionsMenu();
      return;
    }

    const L = getMenuLoc();
    const activeMain = parseActiveMainViewSidecar();
    const anyActive = Boolean(
      activeMain ||
      exts.some((ext) => typeof isSidecarCurrentlyActive === 'function' && isSidecarCurrentlyActive(ext.sidecarId))
    );
    const sig = `${exts.length}|${anyActive ? 1 : 0}|${L.btnTitle}`;

    if (!menuBtnEl || !menuBtnEl.isConnected || menuBtnEl.parentElement !== toolbar) {
      if (menuBtnEl && menuBtnEl.parentNode) {
        try { menuBtnEl.remove(); } catch {}
      }
      menuBtnEl = createMenuButton();
      hasMounted = true;
      const pinGroup = toolbar.querySelector?.('.ag-cs-toolbar-pin-group');
      const overviewBtn = toolbar.querySelector?.('[data-testid="toggle-overview-panel"]');
      const anchor = pinGroup || overviewBtn || toolbar.firstElementChild || null;
      if (anchor && anchor.parentElement === toolbar) {
        toolbar.insertBefore(menuBtnEl, anchor);
      } else {
        toolbar.appendChild(menuBtnEl);
      }
    }

    if (sig !== lastSig) {
      lastSig = sig;
      menuBtnEl.classList.toggle('is-active', anyActive);
      menuBtnEl.title = L.btnTitle;
      menuBtnEl.setAttribute('aria-label', L.title);
    }

    if (popoverEl && popoverEl.isConnected) {
      renderPopoverContents();
      positionPopover(menuBtnEl);
    }
  }

  function handleHeaderExtensionsDocClick(ev) {
    if (!popoverEl) return;
    if (!popoverEl.isConnected) {
      closeHeaderExtensionsPopover();
      return;
    }
    const target = ev?.target;
    if (target && (popoverEl.contains?.(target) || menuBtnEl?.contains?.(target))) return;
    closeHeaderExtensionsPopover();
  }

  function handleHeaderExtensionsKeydown(ev) {
    if (ev?.key === 'Escape' && popoverEl) {
      closeHeaderExtensionsPopover();
    }
  }

  return {
    syncHeaderExtensionsMenu,
    teardownHeaderExtensionsMenu,
    closeHeaderExtensionsPopover,
    handleHeaderExtensionsDocClick,
    handleHeaderExtensionsKeydown,
    sortExtensionsList,
    openSidecarInRightPane,
  };
});
