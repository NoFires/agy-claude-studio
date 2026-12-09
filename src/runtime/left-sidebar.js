(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else (globalThis.__agCsRuntimeParts ||= []).push(factory);
})(function createLeftSidebar(runtime) {
  const HEADER = 'button[data-testid="project-header"]';
  const ROW = '[data-testid="conversation-row-sidebar"]';
  const SECTION = '[data-testid="section-header"]';
  const NAV = '[data-testid="new-conversation-button"], [data-testid="automations-button"], [data-testid="plugins-button"]';
  const EMPTY = /^(?:No conversations yet|还没有对话|尚無對話|仲未有對話|会話はまだありません)$/i;
  const PROJECTS = /^(?:Projects|项目|專案|プロジェクト)$/i;
  const GUIDE = 'data-ag-cs-tree-row';
  const ACTIVE = 'data-ag-cs-project-active';
  const EMPTY_HEADER = 'data-ag-cs-empty-project';
  const PLACEHOLDER = 'data-ag-cs-empty-placeholder';
  const SECTION_CLASS = 'ag-cs-sidebar-extensions';
  let tagged = new Map();
  let emptyFolders = new Map();
  let section = null;
  let collapsed = false;
  let launchGeneration = 0;

  function pane() {
    const split = document.querySelector('[data-testid="sidebar-split"]');
    const left = split?.children?.[0];
    if (!left?.querySelector?.('[data-testid="new-conversation-button"]') ||
        left.querySelector('[data-testid="conversation-view"], [data-testid="agent-input-box"], [data-testid="aux-pane-split"]')) return null;
    return left;
  }

  function placeholder(body) {
    // Match a whole, single-purpose text row, not arbitrary descendant text or a chat title.
    let el = body;
    for (let i = 0; i < 8 && el; i++) {
      if (!['DIV', 'SPAN', 'P', 'LI'].includes(el.tagName) ||
          el.hasAttribute('tabindex') || el.hasAttribute('contenteditable') ||
          (el.hasAttribute('role') && !['note', 'status', 'presentation'].includes(el.getAttribute('role')))) return false;
      if (!el.children.length) return EMPTY.test(String(body.textContent || '').trim());
      if (el.children.length !== 1) return false;
      el = el.children[0];
    }
    return false;
  }

  function folderFor(header, left) {
    // Never infer membership from indentation or the nearest preceding header. Require
    // an isolated pair: one header (possibly wrapped), then a distinct content branch.
    for (let h = header, depth = 0; h && depth < 4; h = h.parentElement, depth++) {
      const group = h.parentElement;
      if (!group || group === left) break;
      if (group.children.length !== 2 || group.children[0] !== h) continue;
      const body = group.children[1];
      if (group.querySelectorAll(HEADER).length !== 1 ||
          group.querySelector(SECTION + ', ' + NAV) || h.querySelector(ROW)) continue;
      const rows = body.matches(ROW) ? [body] : Array.from(body.querySelectorAll(ROW));
      if (rows.length) return { rows };
      if (placeholder(body)) return { empty: body };
    }
    return null;
  }

  function openDisclosure(header) {
    return header.getAttribute('aria-expanded') === 'true' && !header.disabled &&
      !header.hasAttribute('disabled') && header.getAttribute('aria-disabled') !== 'true' &&
      !header.hasAttribute('aria-haspopup');
  }
  function plainClick(ev) {
    return ev?.isTrusted === true && !ev.defaultPrevented && !ev.ctrlKey && !ev.altKey &&
      !ev.shiftKey && !ev.metaKey && (ev.button == null || ev.button === 0);
  }

  function isRowSelected(row) {
    return row.getAttribute('data-selected') === 'true' ||
      row.getAttribute('aria-current') === 'page' ||
      row.getAttribute('aria-selected') === 'true';
  }

  function parseTranslateY(el) {
    const raw = el?.style?.transform || el?.getAttribute?.('style') || '';
    const m = /translateY\(\s*(-?\d+(?:\.\d+)?)px\s*\)/i.exec(raw);
    return m ? Number(m[1]) : null;
  }

  function sortedFlatEntries(list) {
    const entries = Array.from(list.children).map((el, idx) => ({
      el, idx, y: parseTranslateY(el),
    }));
    entries.sort((a, b) => {
      if (a.y !== null && b.y !== null) return a.y - b.y || a.idx - b.idx;
      if (a.y === null && b.y === null) return a.idx - b.idx;
      return a.y === null ? (a.idx === 0 ? -1 : 1) : (b.idx === 0 ? 1 : -1);
    });
    return entries;
  }

  function flatEmptyFor(header, left) {
    if (!header || !left) return null;
    for (const container of left.querySelectorAll('[data-testid="conversation-list-sidebar"]')) {
      for (const list of Array.from(container.children).filter(c => c.tagName === 'DIV')) {
        const entries = sortedFlatEntries(list);
        for (let i = 0; i < entries.length; i++) {
          const item = entries[i].el;
          const hdr = item.matches?.(HEADER) ? item : item.querySelector?.(HEADER);
          if (hdr !== header) continue;
          if (!openDisclosure(hdr)) return null;
          const nextItem = entries[i + 1]?.el;
          if (!nextItem || nextItem.matches?.(SECTION) || nextItem.querySelector?.(SECTION) ||
              nextItem.matches?.(HEADER) || nextItem.querySelector?.(HEADER) ||
              nextItem.matches?.(ROW) || nextItem.querySelector?.(ROW) ||
              !placeholder(nextItem)) return null;
          const hdrDropId = item.getAttribute?.('data-sidebar-section-drop-id') ||
            hdr.getAttribute?.('data-sidebar-section-drop-id') || '';
          const nextDropId = nextItem.getAttribute?.('data-sidebar-section-drop-id') || '';
          if (hdrDropId && nextDropId && hdrDropId !== nextDropId) return null;
          return nextItem;
        }
      }
    }
    return null;
  }

  function syncFolders(left) {
    const next = new Map(), empties = new Map(), matchedHeaders = new Set();
    const { sidebarPolish, sidebarEmptyCollapse } = runtime.cfg;
    if (left && (sidebarPolish || sidebarEmptyCollapse)) {
      for (const header of left.querySelectorAll(HEADER)) {
        const folder = folderFor(header, left);
        if (!folder) continue;
        matchedHeaders.add(header);
        if (sidebarPolish && folder.rows) {
          for (const row of folder.rows) next.set(row, [GUIDE, '1']);
          if (folder.rows.some(isRowSelected)) next.set(header, [ACTIVE, '1']);
        }
        if (sidebarEmptyCollapse && folder.empty && openDisclosure(header)) {
          const prev = emptyFolders.get(header);
          const name = header.textContent;
          const open = prev?.body === folder.empty && prev.name === name && prev.open;
          empties.set(header, { body: folder.empty, name, open: !!open });
          next.set(header, [EMPTY_HEADER, open ? 'expanded' : 'collapsed']);
          next.set(folder.empty, [PLACEHOLDER, open ? 'shown' : 'hidden']);
        }
      }
      if (sidebarPolish || sidebarEmptyCollapse) {
        for (const container of left.querySelectorAll('[data-testid="conversation-list-sidebar"]')) {
          for (const list of Array.from(container.children).filter(c => c.tagName === 'DIV')) {
          const entries = sortedFlatEntries(list);
          let currentHeader = null, currentHeaderDropId = '', currentRows = [], currentEmpty = null;
          const flushProject = () => {
            if (sidebarPolish && currentHeader && currentRows.length) {
              for (const row of currentRows) next.set(row, [GUIDE, '1']);
              if (currentRows.some(isRowSelected)) next.set(currentHeader, [ACTIVE, '1']);
            }
            if (sidebarEmptyCollapse && currentHeader && !currentRows.length && currentEmpty) {
              const prev = emptyFolders.get(currentHeader);
              const name = currentHeader.textContent;
              const open = prev?.body === currentEmpty && prev.name === name && prev.open;
              empties.set(currentHeader, { body: currentEmpty, name, open: !!open, flat: true });
              next.set(currentHeader, [EMPTY_HEADER, open ? 'expanded' : 'collapsed']);
              next.set(currentEmpty, [PLACEHOLDER, open ? 'shown' : 'hidden']);
            }
            currentHeader = null;
            currentHeaderDropId = '';
            currentRows = [];
            currentEmpty = null;
          };
          for (const { el: item } of entries) {
            if (item.matches?.(SECTION) || item.querySelector?.(SECTION)) {
              flushProject();
              continue;
            }
            const hdr = item.matches?.(HEADER) ? item : item.querySelector?.(HEADER);
            if (hdr) {
              flushProject();
              if (!matchedHeaders.has(hdr) && openDisclosure(hdr)) {
                currentHeader = hdr;
                currentHeaderDropId = item.getAttribute?.('data-sidebar-section-drop-id') ||
                  hdr.getAttribute?.('data-sidebar-section-drop-id') || '';
              }
              continue;
            }
            const rowEl = item.matches?.(ROW) ? item : item.querySelector?.(ROW);
            if (rowEl) {
              if (currentHeader) {
                currentRows.push(rowEl);
                currentEmpty = null;
              }
              continue;
            }
            const itemDropId = item.getAttribute?.('data-sidebar-section-drop-id') || '';
            if (currentHeader && !currentRows.length && !currentEmpty && placeholder(item) &&
                (!currentHeaderDropId || !itemDropId || currentHeaderDropId === itemDropId)) {
              currentEmpty = item;
              continue;
            }
            flushProject();
          }
          flushProject();
          }
        }
      }
    }
    for (const [el, [attr]] of tagged) {
      if (next.get(el)?.[0] !== attr) el.removeAttribute(attr);
    }
    for (const [el, [attr, value]] of next) {
      if (el.getAttribute(attr) !== value) el.setAttribute(attr, value);
    }
    tagged = next;
    emptyFolders = empties;
  }

  function onEmptyProjectClick(ev) {
    if (!runtime.cfg.sidebarEmptyCollapse || !emptyFolders.size || !plainClick(ev)) return false;
    const header = ev.target?.closest?.(HEADER);
    const state = emptyFolders.get(header);
    const left = state && pane();
    // React may have changed the folder between the last observer pass and this click.
    if (!state || !left?.contains(header) || !openDisclosure(header) || state.name !== header.textContent ||
        ev.target.closest('button, a, [role="button"], [role="menuitem"], [aria-haspopup], [tabindex], input') !== header) return false;
    const validBody = state.flat
      ? (state.body?.isConnected && left.contains(state.body) && flatEmptyFor(header, left) === state.body)
      : (folderFor(header, left)?.empty === state.body);
    if (!validBody) return false;
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation?.();
    state.open = !state.open;
    header.setAttribute(EMPTY_HEADER, state.open ? 'expanded' : 'collapsed');
    state.body.setAttribute(PLACEHOLDER, state.open ? 'shown' : 'hidden');
    return true;
  }

  function sectionSlot(left) {
    if (!left) return null;
    const headings = Array.from(left.querySelectorAll(SECTION)).filter(el =>
      PROJECTS.test(String(el.querySelector('h2')?.textContent || '').trim()));
    if (headings.length !== 1) return null;
    const projects = headings[0], nav = Array.from(left.querySelectorAll(NAV));
    for (let before = projects; before !== left; before = before.parentElement) {
      const parent = before?.parentElement;
      if (!parent) break;
      // Inserting before a larger wrapper is only safe if Projects is its first section.
      if (before !== projects && before.querySelector(SECTION + ', ' + HEADER) !== projects) break;
      const kids = Array.from(parent.children), index = kids.indexOf(before);
      if (nav.length && nav.every(n => kids.slice(0, index).some(k => k === n || k.contains(n)))) {
        return { parent, before };
      }
    }
    return null;
  }

  function safeViewPath(viewPath) {
    if (typeof viewPath !== 'string' || !viewPath) return '';
    if (viewPath.length > 120 || /[\x00-\x1f\x7f\s\\?#%]|\/\//.test(viewPath) ||
        viewPath.split('/').some(seg => seg === '.' || seg === '..')) return null;
    return viewPath;
  }

  function canvasRoute(routes, id, viewPath) {
    // A function named "navigate" alone proves nothing. Only accept an advertised
    // concrete path or unambiguous named parameters in this namespace. Never probe
    // unknown routes by navigating, invent a wildcard meaning, or replace location.
    const safePath = viewPath === undefined ? '' : safeViewPath(viewPath);
    if (safePath === null || !routes || typeof routes !== 'object' || typeof id !== 'string' ||
        !/^[\w.-]+(?:\/[\w.-]+)+$/.test(id) || id.length > 120 ||
        id.split('/').some(part => part === '.' || part === '..')) return null;
    const has = path => {
      if (!Object.hasOwn(routes, path)) return false;
      const record = routes[path];
      return record && typeof record === 'object' && (!record.fullPath || record.fullPath === path);
    };
    const root = '/view/sidecar/', concrete = root + id;
    if (has(concrete)) return { to: concrete };
    if (has(root + '$sidecarId')) return { to: root + '$sidecarId', params: { sidecarId: id } };
    const pieces = id.split('/');
    if (pieces.length === 2 && has(root + '$pluginId/$panelId')) {
      return { to: root + '$pluginId/$panelId', params: { pluginId: pieces[0], panelId: pieces[1] } };
    }
    if (safePath && has('/view/$viewId')) {
      return { to: '/view/$viewId', params: { viewId: 'sidecar/' + id + ':' + safePath } };
    }
    return null;
  }

  function getRouter(left) {
    const valid = r => r && typeof r.navigate === 'function' && r.routesByPath;
    try {
      if (valid(window.__TSR_ROUTER__)) return window.__TSR_ROUTER__;
      // Read only the ancestry of a native sidebar node, never the entire React tree.
      const node = left?.querySelector('[data-testid="new-conversation-button"]');
      const key = node && Object.keys(node).find(k => k.startsWith('__reactFiber'));
      for (let f = key && node[key], i = 0; f && i < 512; f = f.return, i++) {
        const value = f.memoizedProps?.value;
        if (valid(value)) return value;
        if (valid(value?.router)) return value.router;
      }
    } catch {}
    return null;
  }

  function currentPath(router) {
    try { return router?.state?.location?.pathname || window.location?.pathname || ''; } catch { return ''; }
  }

  function decodePathSafe(p) {
    try { return decodeURIComponent(p); } catch { return p; }
  }

  function matchRouteBase(path, base) {
    if (!path) return false;
    if (path === base) return true;
    return base.endsWith('/') ? path.startsWith(base) : path.startsWith(base + '/');
  }

  function activeCanvas(items, router) {
    // Match only whole IDs (including the single-parameter encoding), never a prefix.
    const matches = Array.isArray(router?.state?.matches) ? router.state.matches : [];
    const raw = String(currentPath(router));
    const trimmed = raw.replace(/\/$/, '');
    const decoded = decodePathSafe(raw);
    const decodedTrimmed = decoded.replace(/\/$/, '');
    for (const item of items) {
      const { sidecarId } = item;
      const rawVP = item.hasDeclaredView === false ? '' : (item.rawViewPath || item.viewPath || '');
      const p = safeViewPath(rawVP);
      const viewId = p ? 'sidecar/' + sidecarId + ':' + p : '';
      if (viewId && matches.some(m => typeof m?.params?.viewId === 'string' && m.params.viewId === viewId)) {
        return sidecarId;
      }
      if (['/view/sidecar/' + sidecarId, '/view/sidecar/' + encodeURIComponent(sidecarId)].some(
          legacy => trimmed === legacy || decodedTrimmed === legacy)) {
        return sidecarId;
      }
      if (viewId) {
        const encodedBase = '/view/' + encodeURIComponent(viewId);
        const decodedBase = '/view/' + viewId;
        if (matchRouteBase(raw, encodedBase) || matchRouteBase(raw, decodedBase) ||
            matchRouteBase(decoded, decodedBase)) {
          return sidecarId;
        }
      }
    }
    return '';
  }

  const LS_SIDEBAR_PINS = 'agCsPinnedSidebarExtensions';
  let lastNonViewUrl = '';

  function normalizePins(val) {
    if (!Array.isArray(val)) return [];
    const seen = new Set();
    const out = [];
    for (const item of val) {
      const id = String(item || '').trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  }

  function getSidebarPins() {
    if (Array.isArray(runtime.cfg?.pinnedSidebarExtensions)) {
      return normalizePins(runtime.cfg.pinnedSidebarExtensions);
    }
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(LS_SIDEBAR_PINS) : null;
      return raw ? normalizePins(JSON.parse(raw)) : [];
    } catch {
      return [];
    }
  }

  function toggleSidebarPin(sidecarId) {
    const cur = getSidebarPins();
    const next = cur.includes(sidecarId) ? cur.filter((x) => x !== sidecarId) : [...cur, sidecarId];
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(LS_SIDEBAR_PINS, JSON.stringify(next));
    } catch {}
    if (typeof runtime.saveSetting === 'function') {
      runtime.saveSetting('pinnedSidebarExtensions', next);
    } else if (runtime.cfg) {
      runtime.cfg.pinnedSidebarExtensions = next;
    }
    runtime.scheduleSync?.();
  }

  function auxSideIconSvg(size = 13) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="15" y1="4" x2="15" y2="20"/></svg>`;
  }

  function localStarSvg(filled = false, size = 13) {
    if (typeof runtime.starSvg === 'function') return runtime.starSvg(filled, size);
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
  }

  function rememberNonViewPath() {
    const p = String((typeof location !== 'undefined' && location?.pathname) || '');
    if (p && !p.startsWith('/view/')) {
      lastNonViewUrl = p + String((typeof location !== 'undefined' && location?.search) || '');
    }
  }

  function openSidebarExtensionInAux(sidecarId) {
    if (typeof runtime.togglePinnedSidecarPlugin === 'function') {
      runtime.togglePinnedSidecarPlugin(sidecarId);
      runtime.scheduleSync?.();
      return;
    }
    if (typeof runtime.openRightSidecarPane === 'function') {
      runtime.openRightSidecarPane(sidecarId);
      runtime.scheduleSync?.();
      return;
    }
    if (typeof runtime.openSidebarSidecar === 'function') {
      runtime.openSidebarSidecar(sidecarId);
      runtime.scheduleSync?.();
    }
  }

  async function launch(id, owner, btn) {
    const gen = ++launchGeneration;
    const pinnedNow = () => getSidebarPins().includes(id);
    const current = () => gen === launchGeneration && !runtime.destroyed && runtime.cfg.sidebarExtensionsSection &&
      section === owner && (!collapsed || pinnedNow()) && owner.rows.get(id) === btn && btn.isConnected &&
      owner.list.contains(btn) && owner.node.isConnected && sectionSlot(pane())?.parent === owner.node.parentElement;
    const readMeta = () => runtime.discoverHostSidecarPlugins(true).map.get(id);
    const meta = readMeta();
    if (!current() || !meta) return;
    const viewPath = meta.hasDeclaredView === false ? '' : (meta.rawViewPath || meta.viewPath || '/');
    const router = getRouter(pane());
    const startPath = currentPath(router);
    if (activeCanvas([meta], router)) {
      if (lastNonViewUrl && router && typeof router.navigate === 'function') {
        try {
          const u = new URL(lastNonViewUrl, (typeof location !== 'undefined' && location.origin) || 'http://localhost');
          const mConvo = u.pathname.match(/^\/c\/([^/?#]+)/);
          if (mConvo) {
            await router.navigate({ to: '/c/$cascadeId', params: { cascadeId: decodeURIComponent(mConvo[1]) }, search: (prev) => prev });
            if (current()) runtime.scheduleSync();
            return;
          }
        } catch {}
      }
      return;
    }
    rememberNonViewPath();
    try {
      const route = canvasRoute(router?.routesByPath, id, viewPath);
      if (route) {
        await router.navigate(route);
        if (current()) runtime.scheduleSync();
        return;
      }
    } catch { /* Missing/rejected route: ask the existing host Sidecar adapter once. */ }
    if (currentPath(router) === startPath && current() && readMeta()) {
      runtime.openSidebarSidecar(id);
      runtime.scheduleSync();
    }
  }

  function removeSection() {
    if (section) {
      launchGeneration++;
      section.node.remove(); // The only node we remove is our own section.
      section = null;
    }
  }

  function createSection() {
    const el = (tag, cls) => {
      const n = document.createElement(tag);
      n.className = cls;
      return n;
    };
    const node = el('section', SECTION_CLASS);
    node.setAttribute('data-ag-no-i18n', '1');
    const toggle = el('button', 'ag-cs-ext-toggle');
    toggle.type = 'button';
    const chevron = el('span', 'ag-cs-ext-chevron');
    chevron.setAttribute('aria-hidden', 'true');
    const label = el('span', 'ag-cs-ext-label'), count = el('span', 'ag-cs-ext-count');
    const list = el('div', 'ag-cs-ext-list');
    toggle.append(chevron, label, count);
    node.append(toggle, list);
    const owner = { node, toggle, label, count, list, signature: '', rows: new Map(), auxBtns: new Map(), rowEls: new Map() };
    toggle.addEventListener('click', ev => {
      if (!plainClick(ev) || !node.isConnected || section !== owner || !runtime.cfg.sidebarExtensionsSection) return;
      launchGeneration++;
      collapsed = !collapsed;
      if (typeof runtime.saveSetting === 'function' && typeof runtime.cfg.sidebarExtensionsExpanded === 'boolean') {
        runtime.saveSetting('sidebarExtensionsExpanded', !collapsed);
      } else if (typeof runtime.cfg.sidebarExtensionsExpanded === 'boolean') {
        runtime.cfg.sidebarExtensionsExpanded = !collapsed;
      }
      syncDisclosure(owner);
      runtime.scheduleSync?.();
    });
    return owner;
  }

  function syncDisclosure(s, visibleCount = null) {
    const expanded = String(!collapsed);
    if (s.toggle.getAttribute('aria-expanded') !== expanded) s.toggle.setAttribute('aria-expanded', expanded);
    s.node.classList.toggle('is-collapsed', collapsed);
    if (visibleCount === null) {
      s.list.hidden = collapsed && s.list.children.length === 0 ? true : collapsed && !getSidebarPins().length;
    } else {
      s.list.hidden = visibleCount === 0;
    }
  }

  function syncSection(left) {
    const slot = runtime.cfg.sidebarExtensionsSection && sectionSlot(left);
    if (!slot) {
      removeSection();
      if (!runtime.cfg.sidebarExtensionsSection) collapsed = false;
      return;
    }
    rememberNonViewPath();
    if (typeof runtime.cfg.sidebarExtensionsExpanded === 'boolean') {
      collapsed = !runtime.cfg.sidebarExtensionsExpanded;
    }
    const rawItems = Array.from(runtime.discoverHostSidecarPlugins().map.values());
    const pins = getSidebarPins();
    const pinSet = new Set(pins);
    const items = [...rawItems].sort((a, b) => {
      const ap = pinSet.has(a.sidecarId) ? 0 : 1;
      const bp = pinSet.has(b.sidecarId) ? 0 : 1;
      if (ap !== bp) return ap - bp;
      return 0;
    });
    const visibleItems = collapsed ? items.filter((it) => pinSet.has(it.sidecarId)) : items;
    // Never list guesses from the pin defaults; an unavailable registry means no entries.
    const s = section ||= createSection();
    const kids = Array.from(slot.parent.children);
    if (s.node.parentElement !== slot.parent || kids[kids.indexOf(slot.before) - 1] !== s.node) {
      slot.parent.insertBefore(s.node, slot.before);
    }
    const lang = runtime.getLang();
    const title = ({ en: 'Extensions', ja: '拡張機能', 'zh-TW': '擴充功能', yue: '擴充功能' })[lang] || '扩展';
    const auxTip = ({ en: 'Open in side pane', ja: 'サイドペインで開く', 'zh-TW': '在右側欄開啟', yue: '喺右側欄打開' })[lang] || '在右侧栏打开';
    const pinTip = ({ en: 'Pin (stays visible when collapsed)', ja: '固定（折りたたみ時も表示）', 'zh-TW': '收藏（收起時也常駐）', yue: '收藏（收埋時都長駐）' })[lang] || '收藏（收起时也常驻）';
    const unpinTip = ({ en: 'Unpin from sidebar', ja: '固定解除', 'zh-TW': '取消側欄收藏', yue: '取消側欄收藏' })[lang] || '取消侧栏收藏';
    if (s.label.textContent !== title) s.label.textContent = title;
    if (s.count.textContent !== String(items.length)) s.count.textContent = String(items.length);
    syncDisclosure(s, visibleItems.length);
    const sig = JSON.stringify({
      lang,
      collapsed,
      pins,
      items: visibleItems.map(({ sidecarId, title: t }) => [sidecarId, t]),
    });
    if (s.signature !== sig) {
      s.signature = sig;
      s.list.textContent = '';
      s.rows.clear();
      s.auxBtns.clear();
      s.rowEls.clear();
      for (const { sidecarId, title: itemTitle } of visibleItems) {
        const isPinned = pinSet.has(sidecarId);
        const row = document.createElement('div');
        row.className = 'ag-cs-ext-sb-row' + (isPinned ? ' is-pinned' : '');
        row.setAttribute('data-sidecar-id', sidecarId);

        const ic = document.createElement('span');
        ic.className = 'ag-cs-ext-ic';
        if (typeof runtime.appendExtensionIcon === 'function') {
          runtime.appendExtensionIcon(ic, sidecarId, 14);
        }

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ag-cs-ext-item';
        btn.textContent = itemTitle || sidecarId;
        btn.addEventListener('click', ev => {
          if (ev.shiftKey && ev.isTrusted !== false) {
            ev.stopPropagation();
            openSidebarExtensionInAux(sidecarId);
            return;
          }
          if (plainClick(ev)) void launch(sidecarId, s, btn).catch(() => {}); // Host adapters may vanish mid-click.
        });
        btn.addEventListener('contextmenu', ev => {
          ev.preventDefault();
          ev.stopPropagation();
          openSidebarExtensionInAux(sidecarId);
        });

        const actions = document.createElement('div');
        actions.className = 'ag-cs-ext-sb-actions';

        const auxBtn = document.createElement('button');
        auxBtn.type = 'button';
        auxBtn.className = 'ag-cs-ext-sb-act ag-cs-ext-sb-aux';
        auxBtn.title = auxTip;
        auxBtn.setAttribute('aria-label', auxTip);
        auxBtn.innerHTML = auxSideIconSvg(13);
        auxBtn.addEventListener('click', ev => {
          ev.stopPropagation();
          openSidebarExtensionInAux(sidecarId);
        });

        const starBtn = document.createElement('button');
        starBtn.type = 'button';
        starBtn.className = 'ag-cs-ext-sb-act ag-cs-ext-star' + (isPinned ? ' is-pinned' : '');
        starBtn.setAttribute('data-action', 'pin-sidebar');
        starBtn.setAttribute('aria-pressed', String(isPinned));
        starBtn.title = isPinned ? unpinTip : pinTip;
        starBtn.innerHTML = localStarSvg(isPinned, 12);
        starBtn.addEventListener('click', ev => {
          ev.stopPropagation();
          toggleSidebarPin(sidecarId);
        });

        actions.append(auxBtn, starBtn);
        if (ic.childNodes.length || ic.innerHTML) row.appendChild(ic);
        row.append(btn, actions);
        s.list.appendChild(row);
        s.rows.set(sidecarId, btn);
        s.auxBtns.set(sidecarId, auxBtn);
        s.rowEls.set(sidecarId, row);
      }
    }
    const aux = document.querySelector('[data-aux-pane-open]');
    const tab = aux?.getAttribute('data-aux-pane-open') !== 'false' &&
      document.querySelector('[data-side-panel-strip]')?.getAttribute('data-active-tab-id');
    const mainActive = activeCanvas(items, getRouter(left));
    const auxActive = (tab && items.find(i => tab.startsWith('sidecar__' + i.sidecarId + '__'))?.sidecarId) ||
      items.find(i => runtime.isSidecarCurrentlyActive(i.sidecarId))?.sidecarId || '';
    const active = mainActive || auxActive;
    for (const [id, btn] of s.rows) {
      if (id === active && !btn.hasAttribute('aria-current')) btn.setAttribute('aria-current', 'page');
      if (id !== active && btn.hasAttribute('aria-current')) btn.removeAttribute('aria-current');
      s.rowEls.get(id)?.classList.toggle('is-main-active', Boolean(mainActive && id === mainActive));
      s.auxBtns.get(id)?.classList.toggle('is-active', Boolean(auxActive && id === auxActive));
    }
  }

  function syncLeftSidebar() {
    const cfg = runtime.cfg;
    if (!cfg.sidebarPolish && !cfg.sidebarEmptyCollapse && !cfg.sidebarExtensionsSection && !tagged.size && !section) return;
    const left = (cfg.sidebarPolish || cfg.sidebarEmptyCollapse || cfg.sidebarExtensionsSection) ? pane() : null;
    syncFolders(left);
    syncSection(left);
  }
  function teardownLeftSidebar() {
    removeSection();
    collapsed = false;
    syncFolders(null);
  }
  return { syncLeftSidebar, teardownLeftSidebar, onEmptyProjectClick, canvasRoute };
});
