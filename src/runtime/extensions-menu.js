// Top-right standalone Extensions ([🧩]) quick dropdown for AGY Claude Studio.
// Adapted from 0DNANCY/agy-claude-style (MIT) for v2.5.1 modular runtime with 5-locale support
// and seamless toolbarPluginPin coexistence (shares pinnedToolbarPlugins, zero duplicate bars).
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else (globalThis.__agCsRuntimeParts ||= []).push(factory);
})(function createExtensionsMenu(runtime) {
  const {
    getLang, findActiveTitlebarToolbar, discoverHostSidecarPlugins,
    getPinnedToolbarPlugins, toggleToolbarPluginPin, openRightSidecarPane,
    isSidecarCurrentlyActive, findHostReduxStore,
  } = runtime;

  const MENU_I18N = {
    'zh-CN': {
      title: '扩展',
      pinHint: '★ 收藏固定至顶栏',
      openSideTip: (n) => `${n} — 左键在右侧栏打开/切换`,
      fullBtn: '主面板',
      openMainTip: (n) => `在主面板全屏打开 ${n}`,
      pinTip: (n) => `收藏到顶栏快捷区 ${n}`,
      unpinTip: (n) => `取消顶栏收藏 ${n}`,
      btnTitle: '扩展菜单（左键切换/收藏 · 右键关闭侧面板）',
    },
    'zh-TW': {
      title: '擴充功能',
      pinHint: '★ 收藏固定至頂列',
      openSideTip: (n) => `${n} — 左鍵在右側欄開啟/切換`,
      fullBtn: '主面板',
      openMainTip: (n) => `在主面板全螢幕開啟 ${n}`,
      pinTip: (n) => `收藏到頂列快捷區 ${n}`,
      unpinTip: (n) => `取消頂列收藏 ${n}`,
      btnTitle: '擴充選單（左鍵切換/收藏 · 右鍵關閉側面板）',
    },
    yue: {
      title: '擴充功能',
      pinHint: '★ 收藏固定去頂欄',
      openSideTip: (n) => `${n} — 左掣喺右側欄開/切換`,
      fullBtn: '主面板',
      openMainTip: (n) => `喺主面板全螢幕打開 ${n}`,
      pinTip: (n) => `收藏去頂欄快捷區 ${n}`,
      unpinTip: (n) => `取消頂欄收藏 ${n}`,
      btnTitle: '擴充選單（左掣切換/收藏 · 右掣閂側面板）',
    },
    en: {
      title: 'Extensions',
      pinHint: '★ Pin to header',
      openSideTip: (n) => `${n} — Open/switch in side pane`,
      fullBtn: 'Full',
      openMainTip: (n) => `Open ${n} in main panel`,
      pinTip: (n) => `Pin ${n} to top bar`,
      unpinTip: (n) => `Unpin ${n} from top bar`,
      btnTitle: 'Extensions menu (Click: switch/pin · Right-click: close side pane)',
    },
    ja: {
      title: '拡張機能',
      pinHint: '★ ヘッダーに固定',
      openSideTip: (n) => `${n} — サイドペインで開く/切替`,
      fullBtn: 'メイン',
      openMainTip: (n) => `${n} をメインパネルで開く`,
      pinTip: (n) => `${n} をヘッダーに固定`,
      unpinTip: (n) => `${n} のヘッダー固定を解除`,
      btnTitle: '拡張機能メニュー（クリック: 切替/固定 · 右クリック: サイドペインを閉じる）',
    },
  };

  function getMenuLoc() {
    const lang = typeof getLang === 'function' ? getLang() : String(runtime.cfg?.language || 'zh-CN');
    return MENU_I18N[lang] || (lang.startsWith('zh') ? MENU_I18N['zh-CN'] : MENU_I18N.en);
  }

  function puzzleSvg(size = 16) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3a2 2 0 0 1 2 2v1h2a2 2 0 0 1 2 2v3h-1a2 2 0 1 0 0 4h1v3a2 2 0 0 1-2 2h-3v-1a2 2 0 1 0-4 0v1H8a2 2 0 0 1-2-2v-3H5a2 2 0 1 1 0-4h1V8a2 2 0 0 1 2-2h2V5a2 2 0 0 1 2-2h2z"/></svg>`;
  }

  function starSvg(filled = false, size = 13) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
  }

  function extensionFallbackSvg(sidecarId, size = 15) {
    const id = String(sidecarId || '').toLowerCase();
    const base = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"`;
    if (id.startsWith('agy-claude-studio/') || id.startsWith('agy-claude-style/')) {
      return `<svg ${base}><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z"/></svg>`;
    }
    if (id.startsWith('agy-capsule/')) {
      return `<svg ${base}><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`;
    }
    if (id.startsWith('agy-dart/')) {
      return `<svg ${base}><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`;
    }
    if (id.startsWith('swarm/')) {
      return `<svg ${base}><circle cx="12" cy="5" r="2.5"/><circle cx="6" cy="17" r="2.5"/><circle cx="18" cy="17" r="2.5"/><path d="M10.8 7.2L7.2 14.8M13.2 7.2l3.6 7.6M8.5 17h7"/></svg>`;
    }
    return puzzleSvg(size);
  }

  function resolveExtensionLogo(sidecarId) {
    if (!sidecarId) return '';
    const iconMap = runtime.cfg?.pinnedPluginIcons;
    if (iconMap && typeof iconMap[sidecarId] === 'string' && iconMap[sidecarId]) {
      return iconMap[sidecarId];
    }
    if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
      const safeId = String(sidecarId).replace(/["\\]/g, '\\$&');
      const img = document.querySelector(`.ag-cs-toolbar-pin-btn[data-sidecar-id="${safeId}"] img[src], [data-testid="plugins-submenu-item"][data-sidecar-id="${safeId}"] img[src]`);
      const src = img?.getAttribute?.('src');
      if (src && (src.startsWith('data:image/') || src.startsWith('http://') || src.startsWith('https://') || src.startsWith('blob:'))) {
        return src;
      }
    }
    return '';
  }

  function appendExtensionIcon(container, sidecarId, size = 15) {
    const src = resolveExtensionLogo(sidecarId);
    if (src && typeof document !== 'undefined') {
      const img = document.createElement('img');
      img.className = 'ag-cs-ext-logo-img';
      img.src = src;
      img.alt = '';
      img.width = size;
      img.height = size;
      img.style.width = `${size}px`;
      img.style.height = `${size}px`;
      container.appendChild(img);
      return;
    }
    container.innerHTML = extensionFallbackSvg(sidecarId, size);
  }

  function extensionPriority(ext) {
    const id = String(ext?.sidecarId || '').toLowerCase();
    if (id.startsWith('agy-claude-studio/') || id.startsWith('agy-claude-style/')) return 0;
    if (id.startsWith('agy-capsule/')) return 1;
    if (id.startsWith('agy-dart/')) return 2;
    if (id.startsWith('swarm/')) return 3;
    return 10;
  }

  function sortExtensionsList(list, pinnedIds = []) {
    const pinSet = new Set(Array.isArray(pinnedIds) ? pinnedIds : []);
    return [...(list || [])].sort((a, b) => {
      const aPin = pinSet.has(a.sidecarId) ? 0 : 1;
      const bPin = pinSet.has(b.sidecarId) ? 0 : 1;
      if (aPin !== bPin) return aPin - bPin;
      const pa = extensionPriority(a);
      const pb = extensionPriority(b);
      if (pa !== pb) return pa - pb;
      return String(a.title || a.sidecarId).localeCompare(String(b.title || b.sidecarId));
    });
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
    if (typeof openRightSidecarPane === 'function') {
      return Boolean(openRightSidecarPane(ext.sidecarId));
    }
    return false;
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
      appendExtensionIcon(ic, ext.sidecarId, 15);
      const lbl = document.createElement('span');
      lbl.className = 'ag-cs-ext-pop-lbl';
      lbl.textContent = label;
      mainBtn.append(ic, lbl);
      mainBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        closeHeaderExtensionsPopover();
        if (ev.shiftKey) openInMainPanel(ext);
        else if (typeof openRightSidecarPane === 'function') openRightSidecarPane(ext.sidecarId);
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
      starBtn.title = isPinned ? L.unpinTip(label) : L.pinTip(label);
      starBtn.innerHTML = starSvg(isPinned, 13);
      starBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (typeof toggleToolbarPluginPin === 'function') {
          toggleToolbarPluginPin(ext.sidecarId, { title: label });
        }
        renderPopoverContents();
      });

      row.append(mainBtn, fullBtn, starBtn);
      popoverEl.appendChild(row);
    }
  }

  function toggleHeaderMenu(anchorBtn) {
    if (popoverEl) {
      closeHeaderExtensionsPopover();
      return;
    }
    if (typeof document === 'undefined' || !document.body) return;
    const pop = document.createElement('div');
    pop.className = 'ag-cs-ext-popover';
    pop.setAttribute('role', 'menu');
    pop.setAttribute('data-testid', 'ag-cs-ext-popover');
    pop.setAttribute('data-ag-no-i18n', '1');
    popoverEl = pop;
    renderPopoverContents();
    document.body.appendChild(pop);

    const rect = typeof anchorBtn.getBoundingClientRect === 'function'
      ? anchorBtn.getBoundingClientRect()
      : { right: 260, bottom: 40 };
    const popW = Math.max(pop.offsetWidth || 0, 248);
    const vw = (typeof window !== 'undefined' && window.innerWidth) || 1280;
    const left = Math.max(8, Math.min(vw - popW - 8, rect.right - popW));
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(rect.bottom + 6)}px`;

    anchorBtn.classList.add('is-menu-open');
    anchorBtn.setAttribute('aria-expanded', 'true');
  }

  function teardownHeaderExtensionsMenu() {
    closeHeaderExtensionsPopover();
    if (menuBtnEl && menuBtnEl.parentNode) {
      menuBtnEl.parentNode.removeChild(menuBtnEl);
    }
    menuBtnEl = null;
    lastSig = '';
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('.ag-cs-ext-menu-btn, .ag-cs-ext-popover').forEach((n) => n.remove());
    }
  }

  function findMenuAnchor() {
    if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return null;
    const tb = typeof findActiveTitlebarToolbar === 'function' ? findActiveTitlebarToolbar() : null;
    const scope = tb || document;
    const overviewBtn = scope.querySelector('[data-testid="toggle-overview-panel"]');
    const auxBtn = scope.querySelector('[data-testid="toggle-aux-sidebar"]');
    const moreBtn = scope.querySelector('[data-testid="titlebar-more-actions"]');
    if (overviewBtn && overviewBtn.parentElement) return { host: overviewBtn.parentElement, before: overviewBtn };
    if (auxBtn && auxBtn.parentElement) return { host: auxBtn.parentElement, before: auxBtn };
    if (moreBtn && moreBtn.parentElement) return { host: moreBtn.parentElement, before: moreBtn.nextSibling };
    return null;
  }

  function syncHeaderExtensionsMenu() {
    if (runtime.destroyed || runtime.cfg?.headerExtensionsBar !== true) {
      teardownHeaderExtensionsMenu();
      return;
    }
    rememberNonViewLocation();
    const exts = getDiscoveredExtensions();
    const anchor = findMenuAnchor();
    if (!exts.length || !anchor) {
      teardownHeaderExtensionsMenu();
      return;
    }
    const L = getMenuLoc();
    const activeMain = parseActiveMainViewSidecar();
    const anyActive = Boolean(activeMain) || exts.some((e) => typeof isSidecarCurrentlyActive === 'function' && isSidecarCurrentlyActive(e.sidecarId));
    const sig = `${L.title}|${anyActive ? 1 : 0}|${popoverEl ? 1 : 0}|${exts.length}|${Boolean(menuBtnEl && menuBtnEl.isConnected)}`;

    if (typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('.ag-cs-ext-menu-btn').forEach((n) => {
        if (n !== menuBtnEl) n.remove();
      });
    }
    if (!menuBtnEl) {
      menuBtnEl = document.createElement('button');
      menuBtnEl.type = 'button';
      menuBtnEl.className = 'ag-cs-ext-hdr-btn ag-cs-ext-menu-btn';
      menuBtnEl.setAttribute('data-testid', 'ag-cs-ext-menu-btn');
      menuBtnEl.setAttribute('data-ag-no-i18n', '1');
      menuBtnEl.setAttribute('aria-haspopup', 'menu');
      menuBtnEl.addEventListener('click', (ev) => {
        ev.stopPropagation();
        toggleHeaderMenu(menuBtnEl);
      });
      menuBtnEl.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        closeActiveSideOrMain();
      });
    }
    if (menuBtnEl.parentElement !== anchor.host || (anchor.before && menuBtnEl.nextSibling !== anchor.before)) {
      anchor.host.insertBefore(menuBtnEl, anchor.before || null);
    }
    if (sig === lastSig) return;
    lastSig = sig;
    menuBtnEl.classList.toggle('is-aux-active', anyActive);
    menuBtnEl.classList.toggle('is-menu-open', Boolean(popoverEl));
    menuBtnEl.setAttribute('aria-expanded', popoverEl ? 'true' : 'false');
    menuBtnEl.setAttribute('aria-label', L.title);
    menuBtnEl.setAttribute('title', L.btnTitle);
    menuBtnEl.innerHTML = `<span class="ag-cs-ext-ic">${puzzleSvg(16)}</span>${anyActive ? '<span class="ag-cs-ext-dot"></span>' : ''}`;
  }

  function onHeaderExtensionsPointerDown(ev) {
    if (!popoverEl) return;
    const t = ev?.target;
    if (popoverEl.contains?.(t) || menuBtnEl?.contains?.(t)) return;
    closeHeaderExtensionsPopover();
  }

  function onHeaderExtensionsEscape() {
    if (!popoverEl) return false;
    closeHeaderExtensionsPopover();
    return true;
  }

  return {
    syncHeaderExtensionsMenu,
    teardownHeaderExtensionsMenu,
    closeHeaderExtensionsPopover,
    onHeaderExtensionsPointerDown,
    onHeaderExtensionsEscape,
    appendExtensionIcon,
    extensionFallbackSvg,
    starSvg,
    puzzleSvg,
  };
});
