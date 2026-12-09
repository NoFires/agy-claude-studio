(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else (globalThis.__agCsRuntimeParts ||= []).push(factory);
})(function createComposerLayout(runtime) {
  const {
    usageCore, periodicCore, isUsageStatsEnabled, getLang, uiText, effortCutCache,
    isEffortSliderEnabled, sameCascadeId, resolveCascadeId, activeTrajCache,
    getKnownMaxContextForCard, createEmptyConvoData, resolveCardConvoData, closeContextPopover,
    formatCompactK, syncPassiveQuotaCache, resolveEffectiveRingMode, isQuotaRingMode,
    getRingTelemetryForCard, teardownCompactGuideHints, syncCompactGuideHint, ringDasharray,
    singleRingSvg, dualRingSvg, renderContextPopoverContent, positionPopoverAboveAnchor,
    openContextPopover, fetchActiveConvo, syncCrab, clearTurnBadges, syncTurnBadges,
    hasAnySurroundHudEnabled, syncSurroundHud, closeEffortPopover, getModelFiberProps,
    stripEffortBadgeSuffix, findModelEffortBadgeSpan, isModelButtonLocked, syncPeriodicTrigger,
    syncOrchestratorSwitch, syncSmoothCaret, syncCrabClearance, cleanupUsageMonitorFooterSplit,
    syncPinRightPane, setAttrIfChanged, removeAttrIfPresent,
    findHomeRoot, isHomeComposer, isHostViewHidden, pickPrimaryComposer,
  } = runtime;

  function commitComposerHud(card, footer, data, { isPrimary = false, turnBadgeData = undefined } = {}) {
    const d = data || createEmptyConvoData('', getKnownMaxContextForCard(card, data));
    const needInlineStats = runtime.cfg.inlineStats !== false;
    const needSurroundHud = hasAnySurroundHudEnabled();
    const sharedTelemetry =
      isUsageStatsEnabled() && (needInlineStats || needSurroundHud)
        ? getRingTelemetryForCard(card, d)
        : null;
    updateFooterWidgets(card, footer, d, sharedTelemetry);
    syncSurroundHud(card, footer, d, sharedTelemetry);
    if (isPrimary && turnBadgeData !== undefined) {
      syncTurnBadges(turnBadgeData);
    }
  }

  function isCardStillInCascade(card, expectedCascadeId) {
    if (!card || !card.isConnected) return false;
    if (!expectedCascadeId) return true;
    if (isHostViewHidden(card) || isHomeComposer(card)) return false;
    const liveInputBox = card.closest ? card.closest('[data-testid="agent-input-box"]') : null;
    const currentCascadeId = resolveCascadeId(liveInputBox);
    if (!currentCascadeId) return false;
    return sameCascadeId(currentCascadeId, expectedCascadeId);
  }

  let currentPrimaryCard = null;

  const nativeRingSelector = '[data-testid="context-usage-indicator"]';
  const nativePanelSelector = '[data-testid="context-usage-panel"]';
  const nativePctAttr = 'data-ag-cs-native-ctx-pct';
  const nativeLevelAttr = 'data-ag-cs-native-ctx-level';
  const markedRings = new Set();
  const panelActions = new Map();
  const nativeObservers = new Map();

  function nativeContextEnabled() {
    return isUsageStatsEnabled() && document.documentElement.getAttribute('data-ag-cs-native-ctx-ring') === 'show';
  }

  function isVisibleNativeElement(el) {
    return el.isConnected !== false && !el.closest('[hidden], [aria-hidden="true"]') &&
      (!el.checkVisibility || el.checkVisibility({ visibilityProperty: true }));
  }

  function nativeContextRings() {
    return Array.from(document.querySelectorAll('.agy-composer-footer ' + nativeRingSelector))
      .filter(el => el.closest('.surface-composer-card'));
  }

  function nativeUsedPercent(ring) {
    // The host owns the number (including its post-compaction estimate). Never
    // interpret an unrelated quota percentage or a missing label as context use.
    for (const attr of ['aria-label', 'title']) {
      const label = ring.getAttribute(attr) || '';
      const match = label.match(/\bcontext window\s+(?:about\s+)?(\d+(?:\.\d+)?)\s*%\s*(full|used|remaining)\b/i) ||
        label.match(/(\d+(?:\.\d+)?)\s*% of the context window used\b/i) ||
        label.match(/(?:上下文(?:窗口|視窗)(?:已使用|用咗)[約约]?|(?:已使用|用咗)上下文(?:窗口|視窗)的?|コンテキスト使用率\s*約?|コンテキストウィンドウの)\s*(\d+(?:\.\d+)?)\s*[%％]/);
      if (match && Number(match[1]) <= 100) {
        return match[2]?.toLowerCase() === 'remaining' ? Number((100 - Number(match[1])).toFixed(2)) : Number(match[1]);
      }
    }
    return null;
  }

  function clearNativeRing(ring) {
    ring.removeAttribute(nativePctAttr);
    ring.removeAttribute(nativeLevelAttr);
    markedRings.delete(ring);
  }

  function clearNativeAction(panel) {
    panelActions.get(panel).button.remove();
    panelActions.delete(panel);
  }

  // Only observe these host nodes, not aria-label/title churn across the document.
  function watchNativeAttributes(nodes) {
    for (const [el, observer] of nativeObservers) {
      if (nodes.includes(el)) continue;
      observer.disconnect();
      nativeObservers.delete(el);
    }
    for (const el of nodes) {
      if (nativeObservers.has(el)) continue;
      const observer = new MutationObserver(runtime.scheduleSync);
      observer.observe(el, { attributes: true, attributeFilter: ['aria-label', 'title', 'aria-controls',
        'aria-expanded', 'aria-labelledby', 'aria-hidden', 'hidden', 'data-state', 'class', 'style'] });
      nativeObservers.set(el, observer);
    }
  }

  function teardownNativeContext() {
    watchNativeAttributes([]);
    markedRings.forEach(clearNativeRing);
    for (const panel of panelActions.keys()) clearNativeAction(panel);
  }

  // Use the same opener as the quota click, including hosts that put the button
  // inside the indicator. A fading explicit portal must never switch editors.
  function nativePanelOwner(panel, rings, quietCandidate = null) {
    if (!isVisibleNativeElement(panel) || panel.closest('[data-state="closed"]') || panel.closest(nativeRingSelector)) return null;
    const box = panel.closest('[data-testid="agent-input-box"]');
    const labels = (panel.getAttribute('aria-labelledby') || '').trim().split(/\s+/).filter(Boolean);
    const labelsAt = labels.map(id => document.getElementById(id));
    if (labelsAt.some(el => !el)) return null;
    const labelledBy = labelsAt.map(el => el.closest(nativeRingSelector)).filter(Boolean);
    const attr = (ring, name) => runtime.nativeRingTrigger(ring).getAttribute(name) ?? ring.getAttribute(name);
    const controlsPanel = ring => (attr(ring, 'aria-controls') || '').split(/\s+/).some(id => {
      const target = id && document.getElementById(id);
      return target === panel || target?.contains?.(panel);
    });
    const controlledBy = rings.filter(controlsPanel);
    const state = ring => runtime.nativeTriggerExpanded(runtime.nativeRingTrigger(ring), ring);
    const candidates = rings.filter(ring =>
      // Opening A synthetically cannot make it the owner of an already-visible
      // portal in B just because A now advertises aria-expanded.
      !(quietLease?.ring === ring && quietLease.preexisting.has(panel)) &&
      (!labelledBy.length || labelledBy.includes(ring)) && (!controlledBy.length || controlledBy.includes(ring)) &&
      (ring === quietCandidate || isVisibleNativeElement(ring)) && state(ring) !== false &&
      (!box || ring.closest('[data-testid="agent-input-box"]') === box) &&
      (!attr(ring, 'aria-controls') || controlsPanel(ring)));
    const expanded = candidates.filter(ring => state(ring) === true);
    const possible = expanded.length ? expanded : candidates;
    return possible.length === 1 ? possible[0] : null;
  }

  const nativeQuietAttr = 'data-ag-cs-native-quiet';
  let quietLease = null;
  function syncQuietPanels() {
    if (!quietLease) return;
    const { ring, preexisting, marked, closing } = quietLease;
    const rings = nativeContextRings();
    const owned = Array.from(document.querySelectorAll(nativePanelSelector)).filter(panel => {
      if (preexisting.has(panel) || (closing && !marked.has(panel))) return false;
      const owner = nativePanelOwner(panel, rings, ring);
      // A closing animation can outlive aria-expanded. Keep only previously
      // marked, still-visible nodes, never a replacement/reassigned portal.
      return owner === ring || (closing && !owner && isVisibleNativeElement(panel));
    });
    for (const panel of marked) {
      if (owned.includes(panel)) continue;
      quietLease.listen(panel, false);
      panel.removeAttribute(nativeQuietAttr);
      marked.delete(panel);
    }
    if (closing && !owned.length) return clearQuietNativePanel();
    for (const panel of owned) {
      if (panelActions.has(panel)) clearNativeAction(panel);
      if (!marked.has(panel)) {
        quietLease.listen(panel, true);
        panel.setAttribute(nativeQuietAttr, '1');
        marked.add(panel);
      }
    }
  }

  function clearQuietNativePanel() {
    quietLease?.dispose();
  }

  // The ordinary composer observer is frame-throttled. During this one gesture,
  // reconcile mounts in the mutation microtask (before paint), not 120ms later.
  // Keep the real panel mounted: the host starts its RTK request from that mount.
  function beginQuietNativePanel(ring, onTakeover) {
    clearQuietNativePanel();
    const panels = Array.from(document.querySelectorAll(nativePanelSelector));
    const preexisting = new Set(panels.filter(p => isVisibleNativeElement(p) && !p.closest('[data-state="closed"]')));
    const observer = new MutationObserver(syncQuietPanels);
    const trigger = runtime.nativeRingTrigger(ring);
    const lease = { ring, preexisting, marked: new Set(), closing: false, dispose, listen };
    let deadline = null;
    const onGesture = ev => { if (quietLease === lease) onTakeover(ev); };
    function listen(node, enable) {
      const method = enable ? 'addEventListener' : 'removeEventListener';
      for (const name of ['pointerdown', 'click', 'keydown']) node[method](name, onGesture, true);
    }
    function dispose() {
      observer.disconnect();
      if (deadline !== null) runtime.clearTimeout(deadline);
      listen(trigger, false);
      for (const panel of lease.marked) {
        listen(panel, false);
        panel.removeAttribute(nativeQuietAttr);
      }
      if (quietLease === lease) quietLease = null;
    }
    quietLease = lease;
    observer.observe(document.documentElement, { childList: true, subtree: true });
    const opts = { attributes: true, attributeFilter: ['aria-expanded', 'aria-controls', 'aria-hidden',
      'aria-labelledby', 'data-state', 'hidden', 'class', 'style'] };
    for (const el of new Set([ring, trigger, ...panels])) observer.observe(el, opts);
    return closing => {
      if (closing && lease.marked.size && quietLease === lease && !runtime.destroyed && isUsageStatsEnabled()) {
        lease.closing = true;
        listen(trigger, true); // outlive the request's listener during the native exit
        // Fail open if the host retains the portal indefinitely.
        deadline = runtime.setTimeout(dispose, 240);
      } else dispose();
    };
  }

  function syncNativeContext(ui) {
    syncQuietPanels();
    if (!nativeContextEnabled()) {
      teardownNativeContext();
      return;
    }
    const hostRings = nativeContextRings();
    const rings = hostRings.filter(isVisibleNativeElement);
    const panels = hostRings.length && runtime.cfg.compactEnhance !== false
      ? Array.from(document.querySelectorAll(nativePanelSelector)) : [];
    watchNativeAttributes([...new Set([...hostRings, ...hostRings.map(runtime.nativeRingTrigger), ...panels])]);
    for (const ring of markedRings) if (!rings.includes(ring)) clearNativeRing(ring);
    for (const ring of rings) {
      const used = nativeUsedPercent(runtime.nativeRingTrigger(ring)) ?? nativeUsedPercent(ring);
      if (used === null) {
        if (markedRings.has(ring)) clearNativeRing(ring);
        continue;
      }
      const pct = used + '%';
      const level = used >= 90 ? 'danger' : used >= 70 ? 'warn' : 'ok';
      if (ring.getAttribute(nativePctAttr) !== pct) ring.setAttribute(nativePctAttr, pct);
      if (ring.getAttribute(nativeLevelAttr) !== level) ring.setAttribute(nativeLevelAttr, level);
      markedRings.add(ring);
    }

    // The existing host mutation sync sees newly mounted panels, including portals.
    for (const panel of panelActions.keys()) if (!panels.includes(panel)) clearNativeAction(panel);
    for (const panel of panels) {
      const owner = quietLease?.marked.has(panel) ? null : nativePanelOwner(panel, hostRings);
      const prev = panelActions.get(panel);
      if (prev && (prev.owner !== owner || prev.button.parentElement !== panel)) clearNativeAction(panel);
      if (!owner) continue;
      if (!panelActions.has(panel)) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'ag-cs-native-compact';
        button.textContent = '/compact';
        button.addEventListener('click', ev => {
          ev.stopPropagation();
          if (runtime.destroyed || button.parentElement !== panel || !nativeContextEnabled() ||
              runtime.cfg.compactEnhance === false || quietLease?.marked.has(panel) || nativePanelOwner(panel, nativeContextRings()) !== owner) return;
          const card = owner.closest('.surface-composer-card');
          if (card) runtime.fillCompactCommand(card);
        });
        panel.appendChild(button);
        panelActions.set(panel, { button, owner });
      }
      const { button } = panelActions.get(panel);
      const title = ui.compactBtnTitle || 'Fill /compact into composer';
      if (button.getAttribute('title') !== title) button.setAttribute('title', title);
    }
  }

  function syncComposers(home = findHomeRoot()) {
    if (runtime.cfg.compactEnhance === false && runtime.compactGuideHintsMounted) teardownCompactGuideHints();
    const cards = Array.from(document.querySelectorAll('[data-testid="agent-input-box"] .surface-composer-card'));
    const lang = getLang();
    const ui = uiText(lang);
    syncNativeContext(ui);

    const primaryCard = pickPrimaryComposer(cards, home);

    currentPrimaryCard = primaryCard;
    let activeInfoForCrab = null;
    let cascadeIdForCrab = '';

    for (const card of cards) {
      const inputBox = card.closest('[data-testid="agent-input-box"]');

      // 0. Fix Queued-Message, Takeover Q&A Card, Side-Question, and Running-Tasks overlap with Clawd Mascot
      syncCrabClearance(card, inputBox, runtime.cfg.mascot === 'crab' && card === primaryCard);

      // 0b. Align v2.38 seasonal snow ridge with Tier-1 input box when Home toolbar / banner sits above .surface-composer-card
      const compEl = card.parentElement;
      if (compEl && compEl.children) {
        let snowOverlay = null;
        for (const ch of compEl.children) {
          if (ch?.getAttribute?.('data-testid') === 'holiday-snow-overlay') {
            snowOverlay = ch;
            break;
          }
        }
        if (snowOverlay && snowOverlay.style) {
          if (runtime.cfg.composerRestyle === false || card.previousElementSibling === snowOverlay) {
            if (snowOverlay.style.getPropertyValue?.('--ag-cs-snow-top')) {
              snowOverlay.style.removeProperty('--ag-cs-snow-top');
            }
          } else {
            const topPx = typeof card.offsetTop === 'number' && card.offsetTop > 0 ? Math.round(card.offsetTop) : 0;
            const nextVal = topPx > 0 ? `${topPx}px` : '';
            const curVal = snowOverlay.style.getPropertyValue?.('--ag-cs-snow-top') || '';
            if (nextVal !== curVal) {
              if (nextVal) snowOverlay.style.setProperty('--ag-cs-snow-top', nextVal);
              else snowOverlay.style.removeProperty('--ag-cs-snow-top');
            }
          }
        }
      }
      if (runtime.cfg.composerRestyle !== false && !card._agCsFrostWoke && typeof requestAnimationFrame === 'function') {
        const frostCanvas = card.querySelector?.('[data-testid="holiday-frost-overlay"] > canvas');
        if (frostCanvas && frostCanvas.width === 300 && frostCanvas.height === 150 && card.style?.setProperty) {
          card._agCsFrostWoke = true;
          card.style.setProperty('gap', 'calc(var(--ag-cs-composer-gap, 6px) + 1px)', 'important');
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              if (card.isConnected) card.style.removeProperty('gap');
            });
          });
        }
      }

      // 1. Studio placeholder override via attribute + ::before
      const p = card.querySelector('div.relative.w-full p.pointer-events-none');
      if (p) {
        if (runtime.cfg.composerRestyle !== false && runtime.cfg.placeholderStyle === 'studio') {
          const text = ui.studioPlaceholder || 'How can I help you today?';
          if (p.getAttribute('data-ag-cs-placeholder') !== text) {
            p.setAttribute('data-ag-cs-placeholder', text);
          }
        } else {
          removeAttrIfPresent(p, 'data-ag-cs-placeholder');
        }
      }

      // 1b. Inline ghost guidance hint when standalone /compact pill is active
      if (runtime.cfg.compactEnhance !== false) {
        syncCompactGuideHint(card, ui);
      }

      // 2. Effort level accent badge inside [data-testid="model-selector-trigger"]
      const modelBtn = card.querySelector('[data-testid="model-selector-trigger"]');
      if (modelBtn) {
        if (!isEffortSliderEnabled()) {
          effortCutCache.delete(modelBtn);
          if (
            modelBtn._agCsHasEffortTagged ||
            modelBtn.hasAttribute('data-ag-cs-has-effort') ||
            modelBtn.style?.getPropertyValue?.('--ag-cs-effort-cut')
          ) {
            if (runtime.openEffortPop && runtime.openEffortModelBtn === modelBtn) {
              closeEffortPopover();
            }
            for (const el of modelBtn.querySelectorAll('.ag-cs-effort-badge, [data-ag-cs-effort]')) {
              if (el.hasAttribute('data-ag-cs-effort')) el.removeAttribute('data-ag-cs-effort');
              if (el.classList.contains('ag-cs-effort-badge')) el.classList.remove('ag-cs-effort-badge');
            }
            if (modelBtn.hasAttribute('data-ag-cs-has-effort')) {
              modelBtn.removeAttribute('data-ag-cs-has-effort');
            }
            if (modelBtn.style?.getPropertyValue?.('--ag-cs-effort-cut')) {
              modelBtn.style.removeProperty('--ag-cs-effort-cut');
            }
            modelBtn._agCsHasEffortTagged = false;
          }
        } else {
        if (isModelButtonLocked(modelBtn) && runtime.openEffortPop && runtime.openEffortModelBtn === modelBtn) {
          closeEffortPopover();
        }
        const sub = findModelEffortBadgeSpan(modelBtn, { preferTagged: false });
        for (const el of modelBtn.querySelectorAll('.ag-cs-effort-badge, [data-ag-cs-effort]')) {
          if (el !== sub) {
            if (el.hasAttribute('data-ag-cs-effort')) el.removeAttribute('data-ag-cs-effort');
            if (el.classList.contains('ag-cs-effort-badge')) el.classList.remove('ag-cs-effort-badge');
          }
        }
        if (sub && sub.childElementCount === 0) {
          const fpForBadge = getModelFiberProps(modelBtn);
          const isOrchBadge = Boolean(
            periodicCore &&
              typeof periodicCore.parseOrchestratorOption === 'function' &&
              fpForBadge?.selectedModel &&
              periodicCore.parseOrchestratorOption(fpForBadge.selectedModel)
          );
          const canTuneOrchBadge = Boolean(
            !isOrchBadge ||
              (Array.isArray(fpForBadge?.orchestratorPlanners) &&
                fpForBadge.orchestratorPlanners.length > 0 &&
                typeof fpForBadge?.orchestratorPick?.select === 'function')
          );
          const txt = stripEffortBadgeSuffix(sub.textContent).toLowerCase().replace(/\s+/g, ' ');
          let level = '';
          if (canTuneOrchBadge) {
            if (/\bmax\b/.test(txt)) level = 'max';
            else if (/\b(?:extra high|xhigh)\b/.test(txt)) level = 'xhigh';
            else if (/\bhigh\b/.test(txt)) level = 'high';
            else if (/\bmed(?:ium)?\b/.test(txt)) level = 'medium';
            else if (/\blow\b/.test(txt)) level = 'low';
            else if (/\bextra\b/.test(txt)) level = 'extra';
          }
          if (level) {
            if (sub.getAttribute('data-ag-cs-effort') !== level) sub.setAttribute('data-ag-cs-effort', level);
            if (!sub.classList.contains('ag-cs-effort-badge')) sub.classList.add('ag-cs-effort-badge');
          } else {
            if (sub.hasAttribute('data-ag-cs-effort')) sub.removeAttribute('data-ag-cs-effort');
            if (sub.classList.contains('ag-cs-effort-badge')) sub.classList.remove('ag-cs-effort-badge');
          }
        }
        const activeEffortSpan = modelBtn.querySelector('.ag-cs-effort-badge, [data-ag-cs-effort]');
        if (activeEffortSpan) {
          if (modelBtn.getAttribute('data-ag-cs-has-effort') !== '1') {
            modelBtn.setAttribute('data-ag-cs-has-effort', '1');
          }
          modelBtn._agCsHasEffortTagged = true;
          const winW = typeof window !== 'undefined' && Number.isFinite(window.innerWidth) ? window.innerWidth : 0;
          const effortAttr = activeEffortSpan.getAttribute ? activeEffortSpan.getAttribute('data-ag-cs-effort') || '' : '';
          const cutSig = `${runtime.effortCutEpoch}|${winW}|${String(modelBtn.textContent || '')}|${String(activeEffortSpan.textContent || '')}|${effortAttr}|${runtime.cfg.effortSliderStyle || ''}|${runtime.cfg.effortAccent !== false ? '1' : '0'}`;
          const cachedCut = effortCutCache.get(modelBtn);
          let cutVal;
          if (cachedCut && cachedCut.sig === cutSig && cachedCut.span === activeEffortSpan) {
            cutVal = cachedCut.cutVal;
          } else {
            let effortCut = 0;
            if (typeof modelBtn.getBoundingClientRect === 'function' && typeof activeEffortSpan.getBoundingClientRect === 'function') {
              const btnRect = modelBtn.getBoundingClientRect();
              const effortRect = activeEffortSpan.getBoundingClientRect();
              if (btnRect && effortRect && btnRect.width > 0 && effortRect.width > 0) {
                effortCut = Math.max(0, Math.round(btnRect.right - effortRect.left) + 4);
              }
            }
            cutVal = effortCut + 'px';
            effortCutCache.set(modelBtn, { sig: cutSig, span: activeEffortSpan, cutVal });
          }
          if (modelBtn.style?.getPropertyValue?.('--ag-cs-effort-cut') !== cutVal) {
            modelBtn.style?.setProperty?.('--ag-cs-effort-cut', cutVal);
          }
        } else {
          effortCutCache.delete(modelBtn);
          if (modelBtn.hasAttribute('data-ag-cs-has-effort')) {
            modelBtn.removeAttribute('data-ag-cs-has-effort');
          }
          if (modelBtn.style?.getPropertyValue?.('--ag-cs-effort-cut')) {
            modelBtn.style.removeProperty('--ag-cs-effort-cut');
          }
        }
        }
      }

      // 3. Inline stats, remaining-usage ring, turn badges & surround HUD (both new conversations & active chats)
      const isHomeCard = isHomeComposer(card, home);
      const footer = card.querySelector('.agy-composer-footer') ||
        (isHomeCard ? card.querySelector('[data-testid="input-box-bottom-toolbar"]') : null);
      syncPeriodicTrigger(card, footer, modelBtn);
      syncOrchestratorSwitch(card, footer, modelBtn);
      const cascadeId = isHomeCard ? '' : resolveCascadeId(inputBox);
      const inConvo = Boolean(cascadeId || card.closest('[data-testid="conversation-view"]'));
      if (card === primaryCard) {
        cascadeIdForCrab = cascadeId || '';
        const paneKey = inConvo ? cascadeId || (typeof location !== 'undefined' ? location.pathname : 'convo') : '';
        syncPinRightPane(paneKey);
      }
      const hudSuppressed = !isUsageStatsEnabled();

      if (hudSuppressed || !footer) {
        card
          .querySelectorAll('.ag-cs-inline-stats, .ag-cs-context-ring, .ag-cs-hud-top-bar, .ag-cs-hud-bottom-bar, .ag-cs-hud-rim-progress, .ag-cs-hud-footer-chip')
          .forEach((n) => n.remove());
        if (footer?.hasAttribute?.('data-ag-cs-has-hud-widgets')) {
          footer.removeAttribute('data-ag-cs-has-hud-widgets');
        }
        const composerShell = card.closest?.('#antigravity\\.agentSidePanelInputBox') || card.parentElement;
        if (composerShell) removeAttrIfPresent(composerShell, 'data-ag-cs-rim');
        if (hudSuppressed) {
          if (card === primaryCard) clearTurnBadges();
          if (runtime.openPopover) closeContextPopover();
          const cachedForCrab = inConvo && cascadeId ? activeTrajCache.get(cascadeId)?.data || null : null;
          if (card === primaryCard) activeInfoForCrab = cachedForCrab;
          if (runtime.cfg.mascot === 'crab' && inConvo && cascadeId && card === primaryCard) {
            fetchActiveConvo(cascadeId, false, card).then((fresh) => {
              if (!runtime.destroyed && card === currentPrimaryCard && fresh && fresh !== cachedForCrab && isCardStillInCascade(card, cascadeId)) {
                syncCrab(card, fresh, cascadeId);
              }
            });
          }
        }
        continue;
      }

      const isPrimary = card === primaryCard;
      const cached = inConvo && cascadeId ? activeTrajCache.get(cascadeId)?.data || null : null;
      const baseData = cached || createEmptyConvoData(cascadeId, getKnownMaxContextForCard(card, null));
      if (isPrimary) activeInfoForCrab = cached;

      syncPassiveQuotaCache();
      commitComposerHud(card, footer, baseData, { isPrimary, turnBadgeData: cached });

      if (inConvo && cascadeId) {
        fetchActiveConvo(cascadeId, false, card).then((fresh) => {
          if (runtime.destroyed || !fresh || !isCardStillInCascade(card, cascadeId)) return;
          if (fresh !== cached) {
            commitComposerHud(card, footer, fresh, { isPrimary, turnBadgeData: fresh });
            if (isPrimary && card === currentPrimaryCard) {
              syncCrab(card, fresh, cascadeId);
            }
          }
          if (
            runtime.openPopover &&
            runtime.openPopover.isConnected &&
            runtime.openPopoverCascadeId === cascadeId &&
            runtime.openPopover._agCsRenderedData !== fresh
          ) {
            renderContextPopoverContent(runtime.openPopover, fresh, cascadeId);
            if (runtime.openPopoverAnchor && runtime.openPopoverAnchor.isConnected) {
              positionPopoverAboveAnchor(runtime.openPopover, runtime.openPopoverAnchor);
            }
          }
        });
      }
    }

    cleanupUsageMonitorFooterSplit();
    syncCrab(primaryCard, activeInfoForCrab, cascadeIdForCrab);
    syncSmoothCaret(false);
  }

  function resolveCacheLastStepEpochMs(data) {
    if (!data || typeof data !== 'object') return 0;
    const direct = Number(data.lastStepEpochMs || 0);
    if (direct > 0) return direct;
    const callSec = Number(data.lastCall?.createdAtSec || 0);
    if (callSec > 0) return Math.round(callSec * 1000);
    const cid = String(data.cascadeId || '');
    if (cid && typeof runtime.findHostReduxStore === 'function') {
      try {
        const st = runtime.findHostReduxStore()?.getState?.();
        const rawMod = st?.trajectorySummaries?.[cid]?.lastModifiedTime;
        const sec = typeof usageCore?.tsSec === 'function' ? usageCore.tsSec(rawMod) : 0;
        if (sec > 0) return Math.round(sec * 1000);
      } catch {}
    }
    return 0;
  }

  function formatCacheTtlTooltip(ttl, lang) {
    if (!ttl || ttl.level === 'none') return '';
    const min = Math.floor(ttl.elapsedMs / 60000);
    const sec = Math.floor((ttl.elapsedMs % 60000) / 1000);
    const timeStr = min > 0 ? `${min}m${sec}s` : `${sec}s`;
    if (lang === 'en') {
      if (ttl.level === 'cold') return `Cache likely cold (${timeStr} >= ${ttl.coldMin}m)`;
      if (ttl.level === 'warn') return `Cache expiring soon (${timeStr} >= ${ttl.warnMin}m)`;
      return `Cache active (${timeStr})`;
    }
    if (lang === 'ja') {
      if (ttl.level === 'cold') return `キャッシュ期限切れ見込み (${timeStr} >= ${ttl.coldMin}m)`;
      if (ttl.level === 'warn') return `キャッシュ期限間近 (${timeStr} >= ${ttl.warnMin}m)`;
      return `キャッシュ有効 (${timeStr})`;
    }
    if (lang === 'zh-TW' || lang === 'yue') {
      if (ttl.level === 'cold') return `快取預計已冷卻 (${timeStr} >= ${ttl.coldMin}m)`;
      if (ttl.level === 'warn') return `快取即將過期 (${timeStr} >= ${ttl.warnMin}m)`;
      return `快取活躍 (${timeStr})`;
    }
    if (ttl.level === 'cold') return `缓存预计已冷却 (${timeStr} >= ${ttl.coldMin}m)`;
    if (ttl.level === 'warn') return `缓存即将过期 (${timeStr} >= ${ttl.warnMin}m)`;
    return `缓存活跃 (${timeStr})`;
  }

  function syncInlineCacheTtl(cacheEl, data, lang, nowMs = Date.now()) {
    if (!cacheEl) return;
    if (runtime.cfg.cacheTtlHint !== true) {
      removeAttrIfPresent(cacheEl, 'data-ag-cs-cache-ttl');
      removeAttrIfPresent(cacheEl, 'title');
      return;
    }
    const hasActivity = Boolean(data && (data.calls > 0 || data.steps > 0));
    const ts = hasActivity ? resolveCacheLastStepEpochMs(data) : 0;
    let ttl;
    if (hasActivity && data.isRunning) {
      ttl = { level: 'hot', elapsedMs: ts > 0 ? Math.max(0, nowMs - ts) : 0, warnMin: 3, coldMin: 4 };
    } else if (ts > 0 && typeof usageCore?.computeCacheTtlInfo === 'function') {
      ttl = usageCore.computeCacheTtlInfo(ts, { cacheWarnMin: 3, cacheColdMin: 4 }, nowMs);
    } else {
      ttl = { level: 'none', elapsedMs: 0, warnMin: 3, coldMin: 4 };
    }
    if (ttl.level === 'none') {
      removeAttrIfPresent(cacheEl, 'data-ag-cs-cache-ttl');
      removeAttrIfPresent(cacheEl, 'title');
      return;
    }
    setAttrIfChanged(cacheEl, 'data-ag-cs-cache-ttl', ttl.level);
    const tip = formatCacheTtlTooltip(ttl, lang);
    if (tip) setAttrIfChanged(cacheEl, 'title', tip);
  }

  function updateFooterWidgets(card, footer, data, precomputedTelemetry = null) {
    const d = data || createEmptyConvoData('', getKnownMaxContextForCard(card, data));
    card._agCsLastData = d;
    if (runtime.cfg.inlineStats === false) {
      footer.querySelectorAll('.ag-cs-inline-stats, .ag-cs-context-ring').forEach((n) => n.remove());
      if (footer.hasAttribute?.('data-ag-cs-has-hud-widgets')) {
        footer.removeAttribute('data-ag-cs-has-hud-widgets');
      }
      return;
    }
    const lang = getLang();
    const ui = uiText(lang);
    let statsBtn = footer.querySelector('.ag-cs-inline-stats');
    let ringBtn = footer.querySelector('.ag-cs-context-ring');

    // Bottom-right circular ring displays REMAINING capacity percentage (usageCore.computeRingTelemetry)
    const { ring, draftEst } = precomputedTelemetry || getRingTelemetryForCard(card, d);

    const turnsTxt = `${d.calls} ${ui.callsShortUnit || 'calls'} ${d.steps} ${ui.stepsUnit || 'steps'}`;
    const speedVal = Number(d.displaySpeed || d.lastSpeed || 0);
    const speedTxt = speedVal > 0 ? ` · ${speedVal} tok/s` : '';
    const totalTxt =
      d.totalTokens > 0
        ? ` · ${usageCore.formatCompactTokens(d.totalTokens)} tok`
        : d.liveTokens > 0
        ? ` · ~${usageCore.formatCompactTokens(d.liveTokens)} tok`
        : draftEst.tokens > 0
        ? ` · ~${usageCore.formatCompactTokens(draftEst.tokens)} tok`
        : ' · 0 tok';
    const cacheTxt = ` · ${Math.round(d.cacheHitPct || 0)}% ${ui.cacheShort || 'Cache'}`;
    const statsKey = `${turnsTxt}|${speedTxt}|${totalTxt}|${cacheTxt}|${lang}`;

    if (!statsBtn) {
      statsBtn = document.createElement('button');
      statsBtn.type = 'button';
      statsBtn.className = 'ag-cs-inline-stats';
      statsBtn.setAttribute('data-ag-no-i18n', '');
      for (const cls of ['ag-cs-stat-turns', 'ag-cs-stat-speed', 'ag-cs-stat-total', 'ag-cs-stat-cache']) {
        const sp = document.createElement('span');
        sp.className = cls;
        statsBtn.appendChild(sp);
      }
      statsBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openContextPopover(statsBtn, resolveCardConvoData(card, d), 'breakdown');
      });
      footer.appendChild(statsBtn);
    }

    if (statsBtn.getAttribute('data-ag-cs-stats-key') !== statsKey) {
      statsBtn.setAttribute('data-ag-cs-stats-key', statsKey);
      const turnsEl = statsBtn.querySelector('.ag-cs-stat-turns');
      const speedEl = statsBtn.querySelector('.ag-cs-stat-speed');
      const totalEl = statsBtn.querySelector('.ag-cs-stat-total');
      const cacheEl = statsBtn.querySelector('.ag-cs-stat-cache');
      if (turnsEl && turnsEl.textContent !== turnsTxt) turnsEl.textContent = turnsTxt;
      if (speedEl) {
        if (speedEl.textContent !== speedTxt) speedEl.textContent = speedTxt;
        speedEl.style.display = speedTxt ? '' : 'none';
      }
      if (totalEl && totalEl.textContent !== totalTxt) totalEl.textContent = totalTxt;
      if (cacheEl && cacheEl.textContent !== cacheTxt) cacheEl.textContent = cacheTxt;
    }
    const liveCacheEl = statsBtn.querySelector('.ag-cs-stat-cache');
    if (liveCacheEl) {
      if (!liveCacheEl._agCsCacheTipBound && typeof liveCacheEl.addEventListener === 'function') {
        liveCacheEl._agCsCacheTipBound = true;
        liveCacheEl.addEventListener('mouseenter', () => {
          if (!runtime.destroyed) syncInlineCacheTtl(liveCacheEl, card._agCsLastData || d, getLang(), Date.now());
        });
      }
      syncInlineCacheTtl(liveCacheEl, d, lang, Date.now());
    }

    if (resolveEffectiveRingMode(runtime.cfg.ringMode) === 'off') {
      if (ringBtn) ringBtn.remove();
      if (footer.getAttribute?.('data-ag-cs-has-hud-widgets') !== '1') {
        footer.setAttribute?.('data-ag-cs-has-hud-widgets', '1');
      }
      return;
    }

    const pct = Math.max(0, Math.min(100, ring.pct));
    const ringDisplay = ring.display === 'used' ? 'used' : 'remaining';
    const cycleMode = ring.quotaCycleMode || runtime.cfg.quotaCycleMode || 'auto';
    const ringStyle =
      runtime.cfg?.quotaRingStyle === 'apple' ? 'apple' : runtime.cfg?.quotaRingStyle === 'single' ? 'single' : 'claude';
    const dualData = ring.mode === 'quota' && ring.dualQuota?.isDual ? ring.dualQuota : null;
    const dual = dualData && cycleMode === 'auto' && ringStyle !== 'single' ? dualData : null;
    const color = ring.color;
    const strokeColor = color === '#fbb315' ? 'var(--ag-cs-warn-fg, #b45309)' : color;
    const pctRound = ring.pctRound;
    const remStr = formatCompactK(ring.remainingTokens);
    const maxStr = formatCompactK(ring.maxTokens);
    const usedStr = formatCompactK(ring.usedTokens);
    const baseRingTitle =
      typeof ui.ringTooltip === 'function'
        ? ui.ringTooltip(remStr, maxStr, ring.contextRemainingPct.toFixed(1), usedStr, ring.contextUsedPct.toFixed(1), ring.quotaRemainingPct, ringDisplay, cycleMode === 'auto' ? dualData : null)
        : ringDisplay === 'used'
        ? `Used ${usedStr} / ${maxStr} (${ring.contextUsedPct.toFixed(1)}%) · Remaining ${remStr} (${ring.contextRemainingPct.toFixed(1)}%)`
        : `Remaining ${remStr} / ${maxStr} (${ring.contextRemainingPct.toFixed(1)}%) · Used ${usedStr} (${ring.contextUsedPct.toFixed(1)}%)`;
    const cycleSuffix = (() => {
      if (ring.mode !== 'quota' || cycleMode === 'auto') return '';
      const has5h = typeof ring.quotaB5hPct === 'number';
      const hasWeek = typeof ring.quotaBWeekPct === 'number';
      if (!has5h && !hasWeek) return '';
      const fmtVal = (v) => (ringDisplay === 'used' ? `${(100 - v).toFixed(1)}%` : `${v.toFixed(1)}%`);
      const parts = [];
      if (has5h) parts.push(`5h ${fmtVal(ring.quotaB5hPct)}`);
      const weekLbl = lang === 'en' ? 'Weekly' : lang === 'ja' ? '週' : lang === 'zh-TW' || lang === 'yue' ? '週' : '周';
      if (hasWeek) parts.push(`${weekLbl} ${fmtVal(ring.quotaBWeekPct)}`);
      const modeTag =
        cycleMode === '5h'
          ? (lang === 'en' ? '5h only' : lang === 'ja' ? '5h固定' : lang === 'zh-TW' || lang === 'yue' ? '僅 5h' : '仅 5h')
          : (lang === 'en' ? 'Weekly only' : lang === 'ja' ? '週固定' : lang === 'zh-TW' || lang === 'yue' ? '僅週' : '仅周');
      return lang === 'en' ? ` (${parts.join(' / ')} · ${modeTag})` : `（${parts.join(' / ')} · ${modeTag}）`;
    })();
    const ringTitle = `${baseRingTitle}${cycleSuffix}`;
    const lowCtxRingAttr =
      ring.mode === 'context' && (d.calls > 0 || ring.usedTokens > 0) && ring.contextRemainingPct <= 20
        ? ring.contextRemainingPct <= 10
          ? 'danger'
          : 'warn'
        : '';
    const graphicKey = dual
      ? `${dual.outer.pct}|${dual.outer.color}|${dual.inner.pct}|${dual.inner.color}|${pctRound}|${ringStyle}`
      : `${pct}|${strokeColor}|${ringStyle}`;
    const ringKey = `${ring.mode}|${ringDisplay}|${lowCtxRingAttr}|${graphicKey}|${ringTitle}`;

    if (!ringBtn) {
      ringBtn = document.createElement('button');
      ringBtn.type = 'button';
      ringBtn.className = 'ag-cs-context-ring';
      ringBtn.setAttribute('data-ag-no-i18n', '');
      ringBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const targetTab = isQuotaRingMode(runtime.cfg.ringMode) ? 'quotas' : 'breakdown';
        openContextPopover(ringBtn, resolveCardConvoData(card, d), targetTab);
      });
      footer.appendChild(ringBtn);
    }
    if (ringBtn.getAttribute('data-ag-cs-ring-key') !== ringKey) {
      ringBtn.setAttribute('data-ag-cs-ring-key', ringKey);
      setAttrIfChanged(ringBtn, 'data-ring-mode', ring.mode);
      setAttrIfChanged(ringBtn, 'data-ring-display', ringDisplay);
      if (lowCtxRingAttr) setAttrIfChanged(ringBtn, 'data-ctx-low', lowCtxRingAttr);
      else removeAttrIfPresent(ringBtn, 'data-ctx-low');
      setAttrIfChanged(ringBtn, 'title', ringTitle);
      if (ringBtn._agCsGraphicKey !== graphicKey) {
        const updateSingle = !dual && ringBtn._agCsGraphicKey && !ringBtn.hasAttribute('data-ring-dual');
        ringBtn._agCsGraphicKey = graphicKey;
        const fill = updateSingle && ringBtn.querySelector('.ag-cs-ring-fill');
        const label = updateSingle && ringBtn.querySelector('span');
        if (fill && label) {
          // Draft typing changes the context percentage frequently; keep its SVG mounted.
          fill.setAttribute('stroke', strokeColor);
          fill.setAttribute('stroke-opacity', pct > 0 ? '1' : '0');
          fill.setAttribute('stroke-dasharray', ringDasharray(5.5, pct));
          label.textContent = `${pctRound}%`;
        } else {
          if (dual) setAttrIfChanged(ringBtn, 'data-ring-dual', '1');
          else removeAttrIfPresent(ringBtn, 'data-ring-dual');
          ringBtn.innerHTML = `${dual ? dualRingSvg(dual, 'pct') : singleRingSvg(pct, strokeColor)}<span>${pctRound}%</span>`;
        }
      }
    }
    if (footer.getAttribute?.('data-ag-cs-has-hud-widgets') !== '1') {
      footer.setAttribute?.('data-ag-cs-has-hud-widgets', '1');
    }
  }

  return {
    isCardStillInCascade, syncComposers, teardownNativeContext, beginQuietNativePanel, syncQuietPanels, clearQuietNativePanel,
  };
});
