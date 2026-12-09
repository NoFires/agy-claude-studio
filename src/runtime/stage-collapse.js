// Native Stage Updates & Auto-Collapse for Claude Studio.
// Adapted from WhiteBr1ck/agy-powertools and 0DNANCY/agy-claude-style (MIT).
// - Strictly decouples UI folding (`stageCollapse`, default true) from optional system prompt injection
//   (`stagePromptInjection`, default false).
// - Zero app.asar patching & zero redundant floating bars: hooks Antigravity's live global segment renderer,
//   CascadeConfig resolver, and React Fiber sendUserCascadeMessage by source fingerprint, with clean restore
//   on toggle-off / teardown and zero timers when disabled.
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else (globalThis.__agCsRuntimeParts ||= []).push(factory);
})(function createStageCollapse(runtime) {
  const APPROVAL_TEXT_RE = /\b(allow|approve|accept|reject|deny|confirm|run command)\b|允许|批准|拒绝|确认执行|授权/i;
  const STAGE_PROMPT_TITLE = 'agy_cs_stage_updates';
  const STAGE_UPDATE_RULE =
    'During this task, communicate brief visible progress updates in the user-facing response alongside tool calls. ' +
    'Before the first substantial tool action, write one concise sentence explaining the immediate next action and its purpose. ' +
    'After a meaningful finding, change of direction, or a few execution steps, write one or two concise sentences stating the result and next action. ' +
    'These are intermediate updates, not final answers: continue executing the task after each update. ' +
    'Do not narrate every command. Do not put updates only in private thinking, tool summaries, task artifacts, or notify_user. ' +
    'Use the user language. Never invent progress or expose private reasoning.';

  function hasApprovalPrompt(respEl) {
    if (!respEl || typeof respEl.querySelectorAll !== 'function') return false;
    if (
      respEl.querySelector(
        '[data-testid*="approval"], [data-testid*="permission"], [data-testid*="confirm"], [data-testid="ask-user-question"]'
      )
    ) {
      return true;
    }
    const buttons = respEl.querySelectorAll('button');
    for (const btn of buttons) {
      if (btn.closest?.('[data-testid="worked-for-collapsible"], [data-testid="user-message-actions"], .ag-cs-turn-bar')) {
        continue;
      }
      const txt = String(btn.textContent || '').trim();
      if (txt && txt.length <= 40 && APPROVAL_TEXT_RE.test(txt)) {
        return true;
      }
    }
    return false;
  }

  function isElementVisible(el) {
    if (!el || el.isConnected === false) return false;
    if (el.classList && el.classList.contains('hidden')) return false;
    if (el.style && (el.style.display === 'none' || el.style.visibility === 'hidden')) return false;
    try {
      if (typeof el.checkVisibility === 'function') {
        if (!el.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true })) return false;
      } else if (typeof getComputedStyle === 'function') {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      }
      if (typeof el.getBoundingClientRect === 'function') {
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
      }
    } catch {}
    return true;
  }

  function shouldAutoCollapseTurn({
    turnIsRunning,
    workedVisible,
    expanded,
    userToggled,
    autoCollapsed,
    hasApproval,
    seenRunning,
    isLast,
    hasFinalAnswer,
  }) {
    if (turnIsRunning) return false;
    if (!workedVisible) return false;
    if (!expanded) return false;
    if (userToggled || autoCollapsed || hasApproval) return false;
    return Boolean(seenRunning || !isLast || hasFinalAnswer);
  }

  function isStageUpdateGroup(g) {
    return Boolean(
      g &&
        g.type === 'step' &&
        g.step?.step?.case === 'plannerResponse' &&
        typeof g.step.step.value?.response === 'string' &&
        g.step.step.value.response.trim().length > 0
    );
  }

  function flattenToolGroupCollapsibles(groups) {
    if (!Array.isArray(groups) || groups.length === 0) return groups;
    let changed = false;
    const out = [];
    for (let i = 0; i < groups.length; i += 1) {
      const g = groups[i];
      if (g && g.type === 'toolGroupCollapsible' && Array.isArray(g.steps) && g.steps.length > 0) {
        changed = true;
        const baseKey = String(g.key || `tg-${i}`);
        for (let j = 0; j < g.steps.length; j += 1) {
          const s = g.steps[j];
          const sIdx = s?.metadata?.sourceTrajectoryStepInfo?.stepIndex;
          const key = Number.isInteger(sIdx) && sIdx >= 0 ? `step-${sIdx}` : `${baseKey}-s${j}`;
          out.push({ type: 'step', key, step: s, debugMode: Boolean(g.debugMode) });
        }
      } else {
        out.push(g);
      }
    }
    return changed ? out : groups;
  }

  function transformStageSegmentResult(result, args0) {
    if (!result || result.body?.type !== 'collapsible') return result;
    const groups = Array.isArray(result.body.content?.groups) ? result.body.content.groups : [];
    const leading = Array.isArray(result.leadingSteps) ? result.leadingSteps : [];
    const updates = leading.filter(isStageUpdateGroup);
    const hasStageUpdates = updates.length > 0 || groups.some(isStageUpdateGroup);
    const hasNestedToolGroups = groups.some((g) => g && g.type === 'toolGroupCollapsible');

    if (!hasStageUpdates && !hasNestedToolGroups) return result;

    const active = Boolean(
      result.body.isActive || (args0?.isRunning && args0?.isLastTurn && args0?.segment?.isLatest)
    );
    if (active) {
      if (!hasStageUpdates) return result;
      return {
        ...result,
        body: {
          type: 'inline',
          content: result.body.content,
        },
      };
    }

    const mergedGroups = hasStageUpdates ? [...updates, ...groups] : groups;
    const flatGroups = flattenToolGroupCollapsibles(mergedGroups);
    return {
      ...result,
      leadingSteps: hasStageUpdates ? leading.filter((g) => !isStageUpdateGroup(g)) : leading,
      body: {
        ...result.body,
        defaultExpanded: false,
        isActive: false,
        triggerVisible: true,
        content: {
          ...result.body.content,
          groups: flatGroups,
        },
      },
    };
  }

  function discoverNativeStageBindings(globalObj) {
    const g = globalObj || (typeof globalThis !== 'undefined' ? globalThis : null);
    if (!g) return null;
    const bindings = {
      segmentName: null,
      resolveName: null,
      schemas: null,
      createProto: null,
      cloneProto: null,
    };
    let resolveSrc = '';
    const fnMap = new Map();
    let descs;
    try {
      descs = Object.getOwnPropertyDescriptors(g);
    } catch {
      return bindings;
    }

    for (const [name, desc] of Object.entries(descs)) {
      if (!('value' in desc)) continue;
      if (name.startsWith('__')) continue;
      const rawVal = desc.value;
      if (typeof rawVal === 'function') {
        const val = typeof rawVal.__agCsStageOrig === 'function' ? rawVal.__agCsStageOrig : rawVal;
        let src = '';
        try {
          src = Function.prototype.toString.call(val);
        } catch {
          continue;
        }
        fnMap.set(name, val);
        if (
          !bindings.segmentName &&
          desc.writable &&
          src.includes('getStepRendererConfig:') &&
          src.includes('hasBeenCollapsed:') &&
          src.includes('leadingSteps:')
        ) {
          bindings.segmentName = name;
        }
        if (
          !bindings.resolveName &&
          desc.writable &&
          src.includes('lookupCustomModelInfo') &&
          src.includes('customModelInfoOverride') &&
          src.includes('checkpointConfig=void 0') &&
          src.length < 900
        ) {
          bindings.resolveName = name;
          resolveSrc = src;
        }
        if (
          !bindings.createProto &&
          src.includes('.$typeName=') &&
          src.includes('.members') &&
          src.includes('oneof') &&
          src.includes('Object.create')
        ) {
          bindings.createProto = val;
        }
      } else if (!bindings.schemas && rawVal && typeof rawVal === 'object') {
        try {
          const sd = Object.getOwnPropertyDescriptor(rawVal, 'CascadeConfigSchema');
          if (sd && (sd.value || typeof sd.get === 'function')) {
            bindings.schemas = rawVal;
          }
        } catch {}
      }
    }

    if (resolveSrc) {
      const m = resolveSrc.match(/=\s*([\w$]+)\([\w$]+\.CascadeConfigSchema,/);
      if (m && fnMap.has(m[1])) {
        bindings.cloneProto = fnMap.get(m[1]);
      }
    }
    return bindings;
  }

  function applyStageUpdateConfig(cascadeConfig, enabled = true, bindings = null) {
    const schemas = bindings?.schemas || null;
    const createProto = typeof bindings?.createProto === 'function' ? bindings.createProto : null;
    const cloneProto = typeof bindings?.cloneProto === 'function' ? bindings.cloneProto : null;

    if (
      schemas?.CascadeConfigSchema &&
      schemas?.CascadePlannerConfigSchema &&
      schemas?.PromptSectionCustomizationConfigSchema &&
      schemas?.PromptSectionSchema &&
      createProto &&
      cloneProto
    ) {
      const cfg = cascadeConfig
        ? cloneProto(schemas.CascadeConfigSchema, cascadeConfig)
        : createProto(schemas.CascadeConfigSchema, {});
      if (!enabled) {
        const existingPrompts = cfg.plannerConfig?.promptSectionCustomizationConfig;
        if (existingPrompts && Array.isArray(existingPrompts.appendPromptSections)) {
          existingPrompts.appendPromptSections = existingPrompts.appendPromptSections.filter(
            (s) => s && s.title !== STAGE_PROMPT_TITLE
          );
        }
        return cfg;
      }
      if (!cfg.plannerConfig) {
        cfg.plannerConfig = createProto(schemas.CascadePlannerConfigSchema, {});
      }
      cfg.plannerConfig.noToolExplanation = false;
      cfg.plannerConfig.noToolSummary = false;
      const prompts =
        cfg.plannerConfig.promptSectionCustomizationConfig ||
        createProto(schemas.PromptSectionCustomizationConfigSchema, {});
      const prevSections = Array.isArray(prompts.appendPromptSections) ? prompts.appendPromptSections : [];
      prompts.appendPromptSections = [
        ...prevSections.filter((s) => s && s.title !== STAGE_PROMPT_TITLE),
        createProto(schemas.PromptSectionSchema, {
          title: STAGE_PROMPT_TITLE,
          content: STAGE_UPDATE_RULE,
        }),
      ];
      cfg.plannerConfig.promptSectionCustomizationConfig = prompts;
      return cfg;
    }

    if (!cascadeConfig || typeof cascadeConfig !== 'object') return cascadeConfig;
    const prevPlanner = cascadeConfig.plannerConfig;
    if (!prevPlanner || typeof prevPlanner !== 'object') return cascadeConfig;
    const prevPromptCfg =
      prevPlanner.promptSectionCustomizationConfig && typeof prevPlanner.promptSectionCustomizationConfig === 'object'
        ? prevPlanner.promptSectionCustomizationConfig
        : null;
    const prevSections = Array.isArray(prevPromptCfg?.appendPromptSections) ? prevPromptCfg.appendPromptSections : [];
    const filtered = prevSections.filter((s) => s && s.title !== STAGE_PROMPT_TITLE);
    if (!enabled) {
      if (!prevPromptCfg) return cascadeConfig;
      return {
        ...cascadeConfig,
        plannerConfig: {
          ...prevPlanner,
          promptSectionCustomizationConfig: {
            $typeName: 'exa.cortex_pb.PromptSectionCustomizationConfig',
            removePromptSections: [],
            addPromptSections: [],
            replacePromptSections: [],
            templateOverrides: {},
            ...prevPromptCfg,
            appendPromptSections: filtered,
          },
        },
      };
    }
    const stageSection = {
      $typeName: 'exa.cortex_pb.PromptSection',
      title: STAGE_PROMPT_TITLE,
      content: STAGE_UPDATE_RULE,
      tokenType: 0,
      tokenSource: 0,
      templatedContent: '',
      criteria: [],
      dynamicContent: '',
      templatedDynamicContent: '',
    };
    const nextPromptCfg = {
      $typeName: 'exa.cortex_pb.PromptSectionCustomizationConfig',
      removePromptSections: [],
      addPromptSections: [],
      replacePromptSections: [],
      templateOverrides: {},
      ...(prevPromptCfg || {}),
      appendPromptSections: [...filtered, stageSection],
    };
    return {
      ...cascadeConfig,
      plannerConfig: {
        ...prevPlanner,
        noToolExplanation: false,
        noToolSummary: false,
        promptSectionCustomizationConfig: nextPromptCfg,
      },
    };
  }

  function hasFinalAnswerText(respEl, workedBtn) {
    if (!respEl || typeof respEl.querySelectorAll !== 'function') return false;
    const paras = respEl.querySelectorAll('p, pre, ul, ol, h1, h2, h3, table');
    for (const p of paras) {
      if (workedBtn && workedBtn.contains?.(p)) continue;
      if (p.closest?.('[data-testid="tool-group-collapsible"], [data-testid="thinking-collapsible-trigger"]')) {
        continue;
      }
      if (String(p.textContent || '').trim().length > 0) return true;
    }
    return false;
  }

  function findConversationService() {
    if (typeof document === 'undefined') return null;
    const anchor =
      document.querySelector('[data-testid="agent-input-box"]') ||
      document.querySelector('[data-testid="conversation-view"]') ||
      document.querySelector('#root')?.firstElementChild;
    if (!anchor) return null;
    const fKey = Object.keys(anchor).find((k) => k.startsWith('__reactFiber$'));
    if (!fKey) return null;
    let cur = anchor[fKey];
    let hops = 0;
    while (cur && hops < 400) {
      const v = cur.memoizedProps?.value;
      if (v && typeof v.sendUserCascadeMessage === 'function') {
        return v;
      }
      cur = cur.return;
      hops += 1;
    }
    return null;
  }

  function readFiberTurnState() {
    if (typeof document === 'undefined') return { convoRunning: false };
    const anchor =
      document.querySelector('[data-testid="agent-input-box"]') ||
      document.querySelector('[data-testid="conversation-view"]');
    if (!anchor) return { convoRunning: false };
    const fKey = Object.keys(anchor).find((k) => k.startsWith('__reactFiber$'));
    if (!fKey) return { convoRunning: false };
    let cur = anchor[fKey];
    let hops = 0;
    let state = null;
    while (cur && hops < 300) {
      const v = cur.memoizedProps?.value;
      if (v?.cascadeContext?.state?.agentStateProvider?.getState) {
        try {
          state = v.cascadeContext.state.agentStateProvider.getState();
        } catch {}
        break;
      }
      cur = cur.return;
      hops += 1;
    }
    if (!state) return { convoRunning: false };
    const statusNum = Number(state.status || 0);
    return { convoRunning: statusNum === 2 || statusNum === 4 };
  }

  const turnState = new WeakMap();
  let nativeBindings = null;
  let lastDiscoverAt = 0;
  let origSegment = null;
  let wrappedSegment = null;
  let hookedSegmentName = null;
  let origResolve = null;
  let wrappedResolve = null;
  let hookedResolveName = null;
  let hookedSvc = null;
  let origSend = null;
  let wrappedSend = null;

  function isEnabled() {
    return Boolean(!runtime.destroyed && runtime.cfg && runtime.cfg.stageCollapse === true);
  }

  function isPromptInjectionEnabled() {
    return Boolean(isEnabled() && runtime.cfg && runtime.cfg.stagePromptInjection === true);
  }

  function getOrInitState(el) {
    let st = turnState.get(el);
    if (!st) {
      st = { seenRunning: false, autoCollapsed: false, userToggled: false, recoveryClicks: 0 };
      turnState.set(el, st);
    }
    return st;
  }

  function ensureNativeHooks(enabled) {
    try {
      const promptInjectEnabled = Boolean(enabled && isPromptInjectionEnabled());
      const hasHooksToRestore = Boolean(!enabled && (origSegment || origResolve || hookedSvc));
      if (!enabled && !hasHooksToRestore) return;

      if (enabled && (!nativeBindings || (!nativeBindings.segmentName && !nativeBindings.resolveName))) {
        const now = Date.now();
        if (now - lastDiscoverAt >= 8000 || lastDiscoverAt === 0) {
          lastDiscoverAt = now;
          nativeBindings = discoverNativeStageBindings(typeof globalThis !== 'undefined' ? globalThis : null);
        }
      }

      const segName = nativeBindings?.segmentName || hookedSegmentName;
      if (segName && typeof globalThis !== 'undefined') {
        const curSeg = globalThis[segName];
        if (typeof curSeg === 'function') {
          if (!origSegment) {
            origSegment = typeof curSeg.__agCsStageOrig === 'function' ? curSeg.__agCsStageOrig : curSeg;
          }
          if (enabled) {
            if (!wrappedSegment) {
              wrappedSegment = function agCsStageSegmentRender(...args) {
                const res = origSegment.apply(this, args);
                if (!isEnabled()) return res;
                try {
                  return transformStageSegmentResult(res, args[0]);
                } catch {
                  return res;
                }
              };
              wrappedSegment.__agCsStageOrig = origSegment;
            }
            if (globalThis[segName] !== wrappedSegment) {
              globalThis[segName] = wrappedSegment;
            }
            hookedSegmentName = segName;
          } else if (globalThis[segName] === wrappedSegment || globalThis[segName]?.__agCsStageOrig === origSegment) {
            globalThis[segName] = origSegment;
            hookedSegmentName = null;
          }
        }
      }

      const resName = nativeBindings?.resolveName || hookedResolveName;
      if (resName && typeof globalThis !== 'undefined') {
        const curRes = globalThis[resName];
        if (typeof curRes === 'function') {
          if (!origResolve) {
            origResolve = typeof curRes.__agCsStageOrig === 'function' ? curRes.__agCsStageOrig : curRes;
          }
          if (promptInjectEnabled) {
            if (!wrappedResolve) {
              wrappedResolve = function agCsStageResolveConfig(...args) {
                const baseCfg = origResolve.apply(this, args);
                if (!isPromptInjectionEnabled()) return baseCfg;
                try {
                  return applyStageUpdateConfig(baseCfg, true, nativeBindings);
                } catch {
                  return baseCfg;
                }
              };
              wrappedResolve.__agCsStageOrig = origResolve;
            }
            if (globalThis[resName] !== wrappedResolve) {
              globalThis[resName] = wrappedResolve;
            }
            hookedResolveName = resName;
          } else if (globalThis[resName] === wrappedResolve || globalThis[resName]?.__agCsStageOrig === origResolve) {
            globalThis[resName] = origResolve;
            hookedResolveName = null;
          }
        }
      }

      const liveSvc = findConversationService();
      if (!promptInjectEnabled) {
        for (const candidate of [hookedSvc, liveSvc]) {
          if (
            candidate &&
            origSend &&
            (candidate.sendUserCascadeMessage === wrappedSend || candidate.sendUserCascadeMessage?.__agCsStageOrig === origSend)
          ) {
            candidate.sendUserCascadeMessage = origSend;
          }
        }
        hookedSvc = null;
        return;
      }
      const svc = liveSvc || hookedSvc;
      if (!svc || typeof svc.sendUserCascadeMessage !== 'function') return;
      if (svc !== hookedSvc) {
        if (hookedSvc && origSend && hookedSvc.sendUserCascadeMessage === wrappedSend) {
          hookedSvc.sendUserCascadeMessage = origSend;
        }
        hookedSvc = svc;
        const curSend = svc.sendUserCascadeMessage;
        origSend = typeof curSend.__agCsStageOrig === 'function' ? curSend.__agCsStageOrig : curSend;
        wrappedSend = async function agCsStageWrappedSend(payload, ...args) {
          if (isPromptInjectionEnabled() && payload && typeof payload === 'object') {
            const hasNativeProto = Boolean(
              nativeBindings?.schemas?.CascadeConfigSchema &&
                nativeBindings?.createProto &&
                nativeBindings?.cloneProto
            );
            if (hasNativeProto || payload.cascadeConfig?.plannerConfig) {
              try {
                const nextPayload = {
                  ...payload,
                  cascadeConfig: applyStageUpdateConfig(payload.cascadeConfig, true, nativeBindings),
                };
                return await origSend.call(this, nextPayload, ...args);
              } catch (err) {
                const msg = String(err && err.message ? err.message : err);
                if (!/Cannot use field|protobuf|\$typeName/i.test(msg)) {
                  throw err;
                }
              }
            }
          }
          return origSend.call(this, payload, ...args);
        };
        wrappedSend.__agCsStageOrig = origSend;
      }
      if (hookedSvc.sendUserCascadeMessage !== wrappedSend) {
        hookedSvc.sendUserCascadeMessage = wrappedSend;
      }
    } catch {}
  }

  function syncDomStages() {
    if (!isEnabled() || typeof document === 'undefined') return;
    const mainView = document.querySelector('[data-testid="conversation-view"]');
    const responses = Array.from((mainView || document).querySelectorAll('[data-testid="agent-response"]')).filter(
      (el) => !el.closest?.('[data-testid="subagent-tab-conversation"]')
    );
    if (!responses.length) return;
    const { convoRunning } = readFiberTurnState();
    const hasCancelBtn = Boolean(document.querySelector('[data-testid="input-cancel-button"]'));

    for (let i = 0; i < responses.length; i += 1) {
      const resp = responses[i];
      const st = getOrInitState(resp);
      const workedBtn = resp.querySelector?.('[data-testid="worked-for-collapsible"]') || null;
      const isLast = i === responses.length - 1;
      const turnIsRunning =
        Boolean(resp.querySelector?.('[data-testid="agent-loading"]')) ||
        (isLast && (convoRunning || hasCancelBtn));
      const expanded = workedBtn ? workedBtn.getAttribute('aria-expanded') === 'true' : false;
      const workedVisible = workedBtn ? isElementVisible(workedBtn) : false;

      if (turnIsRunning) {
        st.seenRunning = true;
        st.autoCollapsed = false;
        if (workedBtn && !workedVisible && !expanded && !st.userToggled && (st.recoveryClicks || 0) < 3) {
          st.recoveryClicks = (st.recoveryClicks || 0) + 1;
          try { workedBtn.click(); } catch {}
        }
        continue;
      }

      if (!workedBtn) continue;

      if (
        shouldAutoCollapseTurn({
          turnIsRunning,
          workedVisible,
          expanded,
          userToggled: st.userToggled,
          autoCollapsed: st.autoCollapsed,
          hasApproval: hasApprovalPrompt(resp),
          seenRunning: st.seenRunning,
          isLast,
          hasFinalAnswer: hasFinalAnswerText(resp, workedBtn),
        })
      ) {
        st.autoCollapsed = true;
        try { workedBtn.click(); } catch {}
      }
    }
  }

  function onStageCollapseClick(ev) {
    if (!ev || ev.isTrusted === false) return;
    const workedBtn = ev.target?.closest?.('[data-testid="worked-for-collapsible"]');
    if (!workedBtn) return;
    const resp = workedBtn.closest?.('[data-testid="agent-response"]');
    if (!resp) return;
    const st = getOrInitState(resp);
    st.userToggled = true;
    const wasCollapsed = workedBtn.getAttribute('aria-expanded') === 'false';
    if (wasCollapsed && isEnabled()) {
      runtime.setTimeout?.(() => {
        if (!isEnabled()) return;
        if (workedBtn.getAttribute('aria-expanded') !== 'true') return;
        const nested = Array.from(resp.querySelectorAll('[data-testid="tool-group-collapsible"][aria-expanded="false"]'));
        for (const inner of nested) {
          if (isElementVisible(inner)) {
            try { inner.click(); } catch {}
          }
        }
      }, 40);
    }
  }

  function teardownStageCollapse() {
    ensureNativeHooks(false);
    nativeBindings = null;
    lastDiscoverAt = 0;
    origSegment = null;
    wrappedSegment = null;
    hookedSegmentName = null;
    origResolve = null;
    wrappedResolve = null;
    hookedResolveName = null;
    hookedSvc = null;
    origSend = null;
    wrappedSend = null;
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('.ag-cs-stage-bar, .ag-cs-stage-badge, .ag-cs-stage-meta-inline').forEach((el) => el.remove());
    }
  }

  function syncStageCollapse() {
    if (!isEnabled()) {
      teardownStageCollapse();
      return;
    }
    ensureNativeHooks(true);
    syncDomStages();
  }

  const stageHelpers = {
    STAGE_PROMPT_TITLE,
    STAGE_UPDATE_RULE,
    hasApprovalPrompt,
    shouldAutoCollapseTurn,
    isStageUpdateGroup,
    flattenToolGroupCollapsibles,
    transformStageSegmentResult,
    discoverNativeStageBindings,
    applyStageUpdateConfig,
  };

  return {
    syncStageCollapse,
    teardownStageCollapse,
    onStageCollapseClick,
    stageCollapseHelpers: stageHelpers,
  };
});
