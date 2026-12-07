import { cdp } from './shared.mjs';

async function openUsageMonitorPaneInHost() {
  const ports = cdp.readActivePorts();
  let lastResult = { ok: false, status: 'cdp_unavailable' };
  for (const port of ports) {
    let pages = [];
    try {
      pages = await cdp.listPages(port);
    } catch {
      continue;
    }
    for (const p of pages) {
      if (!p?.webSocketDebuggerUrl) continue;
      let sess = null;
      try {
        sess = await cdp.CdpSession.connect(p.webSocketDebuggerUrl);
        const res = await sess.evaluate(
          '(() => { const api = window.__agClaudeStudio || window.__agClaudeStyle; return (api && typeof api.openUsageMonitorPane === "function") ? api.openUsageMonitorPane({ forceSwitch: true }) : { ok: false, status: "not_injected" }; })()',
          false
        );
        if (res && res.ok) return res;
        if (res) lastResult = res;
      } catch {
        // try next target
      } finally {
        sess?.close();
      }
    }
  }
  return lastResult;
}

async function showScriptOutputInHostChat(data) {
  const payload = {
    name: String(data?.name || 'Script Output').slice(0, 120),
    ok: Boolean(data?.ok),
    exitCode: Number.isFinite(Number(data?.exitCode)) ? Number(data.exitCode) : 0,
    durationMs: Math.max(0, Number(data?.durationMs || 0) || 0),
    combined: String(data?.combined || '').slice(0, 48000),
  };
  const ports = cdp.readActivePorts();
  let lastResult = { ok: false, status: 'cdp_unavailable' };
  for (const port of ports) {
    let pages = [];
    try {
      pages = await cdp.listPages(port);
    } catch {
      continue;
    }
    for (const p of pages) {
      if (!p?.webSocketDebuggerUrl || !cdp.isAntigravityPageTarget(p)) continue;
      let sess = null;
      try {
        sess = await cdp.CdpSession.connect(p.webSocketDebuggerUrl);
        const expr = `(() => { const api = window.__agClaudeStudio || window.__agClaudeStyle; return (api && typeof api.showScriptOutputInChat === "function") ? api.showScriptOutputInChat(${JSON.stringify(payload)}) : { ok: false, status: "not_injected" }; })()`;
        const res = await sess.evaluate(expr, false);
        if (res && res.ok) return res;
        if (res) lastResult = res;
      } catch {
        // try next window
      } finally {
        sess?.close();
      }
    }
  }
  return lastResult;
}

async function collectSortedCdpCandidates(cdpClient = cdp, preferredConversationId = '') {
  const reqId = String(preferredConversationId || '').trim();
  const ports = cdpClient.readActivePorts();
  const all = [];
  for (const port of ports) {
    let pages = [];
    try {
      pages = await cdpClient.listPages(port);
    } catch {
      continue;
    }
    for (const p of pages) {
      if (!p?.webSocketDebuggerUrl || !cdpClient.isAntigravityPageTarget(p)) continue;
      const urlMatch = reqId && String(p.url || '').includes(reqId) ? 1 : 0;
      all.push({ port, page: p, urlMatch });
    }
  }
  all.sort((a, b) => b.urlMatch - a.urlMatch);
  return all;
}

const SIDE_QUESTIONS_CACHE_TTL_MS = 4500;
const sideQuestionsCache = new Map();
const sideQuestionsInFlight = new Map();
let sideQuestionsCacheGen = 0;

function clearSideQuestionsCache() {
  sideQuestionsCacheGen += 1;
  sideQuestionsCache.clear();
  sideQuestionsInFlight.clear();
}

async function queryHostSideQuestionsUncached(reqId, cdpClient) {
  const candidates = await collectSortedCdpCandidates(cdpClient, reqId);
  const fallback = { ok: false, conversationId: reqId, items: [] };
  for (const { page: p } of candidates) {
    let sess = null;
    try {
      sess = await cdpClient.CdpSession.connect(p.webSocketDebuggerUrl);
      // With no requested ID, side-question count and CDP enumeration order
      // say nothing about which host window the user is viewing.
      const requireFocus = !reqId && candidates.length > 1;
      const expr = `(() => { if (${requireFocus} && !document.hasFocus()) return null; const api = window.__agClaudeStudio || window.__agClaudeStyle; return (api && typeof api.getSideQuestionsState === "function") ? api.getSideQuestionsState(${JSON.stringify(reqId)}) : null; })()`;
      const res = await sess.evaluate(expr, false);
      if (res?.ok && res.owned !== false &&
          (reqId ? res.conversationId === reqId : res.conversationId || res.unbound === true)) return res;
    } catch {
      // try next target
    } finally {
      sess?.close();
    }
  }
  return fallback;
}

async function queryHostSideQuestions(
  preferredConversationId = '',
  { cdpClient = cdp, cacheTtlMs = SIDE_QUESTIONS_CACHE_TTL_MS, forceRefresh = false } = {}
) {
  const reqId = String(preferredConversationId || '').trim();
  const useCache = cdpClient === cdp && Number(cacheTtlMs) > 0;
  if (!useCache) {
    return queryHostSideQuestionsUncached(reqId, cdpClient);
  }
  const now = Date.now();
  if (!forceRefresh) {
    const cached = sideQuestionsCache.get(reqId);
    if (reqId && cached && now < cached.expiresAt) {
      return cached.value;
    }
    const pending = sideQuestionsInFlight.get(reqId);
    if (pending) return pending;
  }
  const gen = sideQuestionsCacheGen;
  const job = queryHostSideQuestionsUncached(reqId, cdpClient)
    .then((res) => {
      if (reqId && gen === sideQuestionsCacheGen) {
        if (sideQuestionsCache.size >= 24) sideQuestionsCache.clear();
        sideQuestionsCache.set(reqId, { value: res, expiresAt: Date.now() + Number(cacheTtlMs) });
      }
      return res;
    })
    .finally(() => {
      if (sideQuestionsInFlight.get(reqId) === job) {
        sideQuestionsInFlight.delete(reqId);
      }
    });
  sideQuestionsInFlight.set(reqId, job);
  return job;
}

function shouldContinueSideQuestionSearch(res) {
  if (!res || res.ok) return false;
  const tag = String(res.reason || res.action || res.status || '').trim();
  return !tag || tag === 'conversation_not_found' || tag === 'not_injected' || tag === 'composer_not_found';
}

async function openSideQuestionInHost(data = {}, { cdpClient = cdp } = {}) {
  clearSideQuestionsCache();
  const hasExplicitIndex = data?.index !== undefined && data?.index !== null && data?.index !== '';
  const payload = {
    conversationId: String(data?.conversationId || '').trim(),
    cascadeId: String(data?.cascadeId || '').trim(),
    tabId: String(data?.tabId || '').trim(),
    index: hasExplicitIndex ? data.index : null,
    forceNew: Boolean(data?.forceNew),
  };
  const candidates = await collectSortedCdpCandidates(cdpClient, payload.conversationId);
  let lastResult = { ok: false, status: 'cdp_unavailable' };
  for (const { page: p } of candidates) {
    let sess = null;
    try {
      sess = await cdpClient.CdpSession.connect(p.webSocketDebuggerUrl);
      const expr = `(() => { const api = window.__agClaudeStudio || window.__agClaudeStyle; return (api && typeof api.openSideQuestion === "function") ? api.openSideQuestion(${JSON.stringify(payload)}) : { ok: false, status: "not_injected" }; })()`;
      const res = await sess.evaluate(expr, false);
      if (res && res.ok) return res;
      if (res) {
        lastResult = res;
        if (!shouldContinueSideQuestionSearch(res)) return res;
      }
    } catch {
      // try next window
    } finally {
      sess?.close();
    }
  }
  return lastResult;
}

async function getLiveTasksCdpFallback(cdpClient = cdp) {
  const ports = cdpClient.readActivePorts();
  for (const port of ports) {
    let pages = [];
    try {
      pages = await cdpClient.listPages(port);
    } catch {
      continue;
    }
    for (const p of pages) {
      if (!p?.webSocketDebuggerUrl || !cdpClient.isAntigravityPageTarget(p)) continue;
      let sess = null;
      try {
        sess = await cdpClient.CdpSession.connect(p.webSocketDebuggerUrl);
        const snap = await sess.evaluate(
          `(() => {
            const title = (document.title || '').replace(/\\s*-\\s*Antigravity$/i, '').trim() || 'Antigravity';
            const stopButtons = document.querySelectorAll([
              '.surface-composer-card button[data-testid="input-cancel-button"]:not(:disabled)',
              '.surface-composer-card button[data-testid="stop-button"]:not(:disabled)',
              '.surface-composer-card button[aria-label*="取消"]:not(:disabled)',
              '.surface-composer-card button[aria-label*="Cancel"]:not(:disabled)',
              '.surface-composer-card button[aria-label*="Stop"]:not(:disabled)',
            ].join(', '));
            const isRunning = Array.from(stopButtons).some(btn => btn.offsetParent !== null &&
              !btn.closest('[hidden], [aria-hidden="true"], [data-testid="subagent-tab-conversation"], [data-testid="side-panel-v2"]'));
            const activeId = location.pathname.split('/c/')[1]?.split('/')[0] || '';
            const rows = Array.from(document.querySelectorAll('[data-testid="conversation-row-sidebar"]')).map((r, i) => {
              // As in the host's forked-title UI, read the title span, never the row's flattened
              // text (which joins sibling shortcut and age labels with no intervening whitespace).
              const label = r.querySelector('[data-testid="conversation-title"]') || r.querySelector('span.truncate');
              const timeLabel = r.querySelector('time')?.textContent.trim() || '';
              const spinning = Boolean(r.querySelector(
                '.animate-spin, [data-running="true"], svg.animate-spin, [data-testid="status-loading-spinner"], [data-agent-state-dot]'
              ));
              return {
                id: r.getAttribute('data-cascade-id') || 'dom_' + i,
                title: label?.textContent.trim() || 'Conversation',
                timeLabel,
                runState: spinning ? 'RUN_STATE_RUNNING' : 'RUN_STATE_IDLE',
                updateTime: null,
                subagentCount: 0,
              };
            });
            if (isRunning) {
              const matchesTitle = (r) => r.title === title && title !== 'Antigravity' && (!activeId || r.id.startsWith('dom_'));
              const activeRow = rows.find(r => r.id === activeId) ||
                rows.find(r => r.runState === 'RUN_STATE_RUNNING' && matchesTitle(r)) || rows.find(matchesTitle);
              if (activeRow) activeRow.runState = 'RUN_STATE_RUNNING';
              else rows.push({ id: activeId || 'active_window', title, runState: 'RUN_STATE_RUNNING', updateTime: new Date().toISOString(), subagentCount: 0 });
            }
            const running = rows.filter(r => r.runState === 'RUN_STATE_RUNNING');
            const recent = rows.filter(r => r.runState !== 'RUN_STATE_RUNNING').slice(0, 3);
            return { ok: true, available: true, source: 'cdp', running, recent, checkedAt: new Date().toISOString() };
          })()`,
          false
        );
        if (snap && snap.ok) return snap;
      } catch {
        // try next target
      } finally {
        sess?.close();
      }
    }
  }
  return { ok: true, available: false, source: 'none', running: [], recent: [], checkedAt: new Date().toISOString() };
}

// Only these fixed native command slots have non-user-authored labels. Never walk a
// menu, sidebar, button subtree, document.body, or accessible name assembled via IDREFs.
// Each slot has its own small phrase grammar: an unfamiliar noun in "Open <name>"
// is not assumed safe. Prefer missing a candidate to exporting part of a user string.
const CHROME_COMMANDS = Object.freeze({
  'app-icon-new-conversation-button': '(?:(?:start|open|create) (?:a )?)?new (?:conversation|chat)',
  'new-conversation-button': '(?:(?:start|open|create) (?:a )?)?new (?:conversation|chat)',
  'automations-button': '(?:(?:open|manage|view|show) (?:all )?)?automations',
  'side-panel-new-tab-button': '(?:(?:open|create|add) (?:a )?)?new (?:side panel )?tab',
  'toggle-aux-sidebar': '(?:open|close|show|hide|toggle|expand|collapse) (?:the )?(?:auxiliary |right |secondary )?(?:sidebar|side bar|side panel|panel)',
  'toggle-maximize-pane': '(?:toggle |restore |exit )?(?:maximize|maximized|full screen)(?: (?:the )?(?:pane|panel|view))?|restore (?:pane|panel)',
  'voice-start-button': '(?:start|enable|use|toggle) (?:voice (?:input|mode|chat)|dictation)',
  'send-button': 'send(?: (?:the )?(?:message|prompt))?',
  'input-cancel-button': '(?:stop|cancel)(?: (?:the )?(?:request|response|generation))?',
  'stop-button': 'stop(?: (?:the )?(?:response|generation))?',
});

function collectorDocumentOrigin(raw) {
  try {
    const u = new URL(raw);
    if (u.username || u.password) return '';
    if ((u.protocol === 'https:' || u.protocol === 'http:') &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) &&
        /^\/(?:c\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/?|(?:settings|customizations)\/?)?$/i.test(u.pathname)) return u.origin;
    if (((u.protocol === 'file:' && !u.host) || (u.protocol === 'vscode-file:' && u.host === 'vscode-app')) &&
        /\/workbench(?:\.desktop)?(?:\.main)?\.html$/i.test(u.pathname)) return u.protocol + '//' + u.host;
  } catch {}
  return '';
}

function isLocalPageSocket(raw, port) {
  try {
    const u = new URL(raw);
    return u.protocol === 'ws:' && !u.username && !u.password && !u.search && !u.hash &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) &&
      Number(u.port || 80) === port && /^\/devtools\/page\/[a-z\d-]+$/i.test(u.pathname);
  } catch { return false; }
}

// Runs synchronously in the top-level renderer, on explicit request only. Serialize
// only accepted labels; the server never receives a raw DOM snapshot or diagnostics.
function scanNativeCommands(origin, originOf, commands) {
  if (window.top !== window || originOf(location.href) !== origin) return null;
  // A loopback root/settings path is also a common web-preview URL. Require a
  // host-native bridge there, not just lookalike IDs or a translated page.
  if (/^https?:$/.test(location.protocol) && !location.pathname.startsWith('/c/') &&
      !window.electronNative && !window.nativeStorage) return null;
  const tr = window.__agCsI18n;
  if (!tr?.collectionReady || !tr.isCollectionExcluded || !tr.hasSourceTranslation ||
      !window.__agClaudeStudio || !document.querySelector(
        '[data-testid="sidebar-split"],[data-testid="conversation-view"],[data-testid="home-greeting"],.monaco-workbench'
      )) return null;
  const blocked = '[hidden],[inert],[aria-hidden="true"],[contenteditable],iframe,webview,.textLayer,.diff,.monaco-diff-editor,' +
    '[data-testid*="diff" i],[data-testid*="pdf" i],[data-testid*="message" i],[data-testid="user-input-step"],' +
    '[data-testid="agent-response"],[data-testid="side-question-panel"],[data-testid="sidecar-iframe-slot"],' +
    '[data-extension-id],[data-plugin-id],[data-testid*="plugin-detail" i]';
  const found = new Set();
  for (const [slot, grammar] of Object.entries(commands)) {
    const sel = '[data-testid="' + slot + '"]';
    const pattern = new RegExp('^(?:' + grammar + ')$', 'i');
    for (const el of [...document.querySelectorAll(sel)].slice(0, 16)) {
      if (!el.matches('button,[role="button"]') || el.closest(blocked) ||
          tr.isCollectionExcluded(el) || !el.getClientRects().length ||
          (typeof el.checkVisibility === 'function' && !el.checkVisibility({ visibilityProperty: true }))) continue;
      const add = (raw) => {
        if (typeof raw !== 'string' || raw.length > 80 || !/^[A-Za-z ]+$/.test(raw)) return;
        const label = raw.trim().replace(/ +/g, ' ');
        if (!pattern.test(label) || /[a-z][A-Z]|[A-Z]{2}/.test(label) || tr.hasSourceTranslation(label)) return;
        found.add(label);
      };
      for (const a of ['aria-label', 'title', 'data-tooltip-content']) add(el.getAttribute(a));
      // A single direct Text node is safe; never aggregate mixed/nested content.
      if (el.childNodes.length === 1 && el.firstChild?.nodeType === 3) add(el.firstChild.nodeValue);
    }
  }
  return [...found];
}

async function collectUntranslatedUi(data, { cdpClient = cdp } = {}) {
  if (!data || !Object.hasOwn(data, 'manual') || data.manual !== true || Object.keys(data).length !== 1) {
    return { ok: false, reason: 'manual_only' };
  }
  const found = new Set();
  const seen = new Set();
  const patterns = Object.values(CHROME_COMMANDS).map(g => new RegExp('^(?:' + g + ')$', 'i'));
  let scanned = 0;
  let partial = false;
  for (const port of cdpClient.readActivePorts()) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) continue;
    let pages;
    try { pages = await cdpClient.listPages(port, { redirect: 'error' }); } catch { partial = true; continue; }
    for (const p of pages) {
      if (p?.type !== 'page' || !cdpClient.isAntigravityPageTarget(p) || !isLocalPageSocket(p.webSocketDebuggerUrl, port)) continue;
      const origin = collectorDocumentOrigin(p.url);
      if (!origin || seen.has(p.webSocketDebuggerUrl)) continue;
      if (seen.size >= 32) { partial = true; break; }
      seen.add(p.webSocketDebuggerUrl);
      let session;
      try {
        session = await cdpClient.CdpSession.connect(p.webSocketDebuggerUrl);
        const result = await session.evaluate('(' + scanNativeCommands + ')(' + JSON.stringify(origin) +
          ',' + collectorDocumentOrigin + ',' + JSON.stringify(CHROME_COMMANDS) + ')', false);
        if (!Array.isArray(result)) { partial = true; continue; }
        scanned++;
        for (const label of result.slice(0, 160)) {
          if (typeof label === 'string' && label.length <= 80 && /^[A-Za-z]+(?: [A-Za-z]+)*$/.test(label) &&
              !/[a-z][A-Z]|[A-Z]{2}/.test(label) && patterns.some(pat => pat.test(label))) found.add(label);
        }
      } catch { partial = true; } finally { session?.close(); }
    }
  }
  return scanned ? { ok: true, partial, strings: [...found].sort() } : { ok: false, reason: 'unavailable' };
}

export {
  collectUntranslatedUi,
  openUsageMonitorPaneInHost,
  showScriptOutputInHostChat,
  queryHostSideQuestions,
  openSideQuestionInHost,
  getLiveTasksCdpFallback,
};
