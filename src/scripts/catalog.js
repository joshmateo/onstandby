(function () {
  'use strict';

  const VALID_CATEGORIES = new Set(['all', 'desk', 'hifi', 'office']);
  const VALID_STATUSES = new Set(['all', 'standby', 'rotation']);
  const VALID_IMAGE_BACKDROPS = new Set(['white', 'cool-white', 'light-grey', 'mid-grey']);
  const COST_HUD_STORAGE_KEY = 'os_show_costs';
  const COST_COMMAND_RE = /^(?:\$|costs?|budget)$/i;

  const state = {
    items: [],
    byOsId: new Map(),
    byLegacyId: new Map(),
    category: 'all',
    status: 'all',
    showAccessories: false,
    showCosts: false,
    activeInspectId: null,
    modalQuery: '',
    modalCategory: 'all',
    modalStatus: 'all',
    modalActiveIndex: 0,
  };

  let setToggleValueFn = null;

  const dom = {
    dataScript: document.getElementById('onstandby-data'),
    catalogList: document.getElementById('catalog-list'),
    categoryTabs: document.getElementById('category-tabs'),
    statusTabs: document.getElementById('status-tabs'),
    accessoryToggle: document.getElementById('accessory-toggle'),
    costBreakdown: document.getElementById('cost-breakdown'),
    emptyState: document.getElementById('empty-state'),
    resetFiltersBtn: document.getElementById('reset-filters-btn'),
    // Inspection drawer
    inspectDialog: document.getElementById('inspect-dialog'),
    inspectCategory: document.getElementById('inspect-category'),
    inspectStatus: document.getElementById('inspect-status'),
    inspectStatusLabel: document.getElementById('inspect-status-label'),
    inspectWell: document.getElementById('inspect-well'),
    inspectTitle: document.getElementById('inspect-title'),
    inspectPrice: document.getElementById('inspect-price'),
    inspectBrand: document.getElementById('inspect-brand'),
    inspectSpecsSection: document.getElementById('inspect-specs-section'),
    inspectSpecsList: document.getElementById('inspect-specs-list'),
    inspectNotesSection: document.getElementById('inspect-notes-section'),
    inspectNotes: document.getElementById('inspect-notes'),
    inspectRelatedSection: document.getElementById('inspect-related-section'),
    inspectRelatedList: document.getElementById('inspect-related-list'),
    inspectFoot: document.getElementById('inspect-foot'),
    inspectOutboundLink: document.getElementById('inspect-outbound-link'),
    inspectOutboundLabel: document.getElementById('inspect-outbound-label'),
    // Search dialog
    searchDialog: document.getElementById('search-dialog'),
    modalInput: document.getElementById('modal-search-input'),
    modalClear: document.getElementById('modal-search-clear'),
    modalFacetStrip: document.getElementById('modal-facet-strip'),
    modalResults: document.getElementById('modal-search-results'),
    modalEmpty: document.getElementById('modal-search-empty'),
    modalResetBtn: document.getElementById('modal-reset-btn'),
    modalStatus: document.getElementById('modal-search-status'),
  };

  function safeHttpUrl(raw, requireHttps) {
    if (!raw || typeof raw !== 'string') return null;
    try {
      const parsed = new URL(raw);
      if (requireHttps) return parsed.protocol === 'https:' ? parsed.toString() : null;
      return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
    } catch {
      return null;
    }
  }

  function applyImageFocus(img, item) {
    const focus = item && item.imageFocus;
    if (!focus) return;
    if (focus.position) img.style.setProperty('--img-pos', focus.position);
    if (focus.shiftX) img.style.setProperty('--img-shift-x', `${focus.shiftX}%`);
    if (focus.shiftY) img.style.setProperty('--img-shift-y', `${focus.shiftY}%`);
  }

  function createMediaStageNode(item, imageUrl, { alt = '', width = 960, height = 720, lazy = false, onError } = {}) {
    const frame = (item && item.imageFrame) || {
      mode: item && item.isPackshot ? 'packshot' : 'alpha',
      blend: item && item.isPackshot ? 'multiply' : 'normal',
      inset: null,
      insetBottom: 0,
      radius: 0,
      zoom: 1,
      tx: 0,
      ty: 0,
      contrast: null,
      brightness: null,
      featherBottom: 0,
      hasLevels: false,
    };

    const hasNonWhiteBackdrop = Boolean(
      item && item.imageBackdrop && item.imageBackdrop !== 'white' && !frame.hasLevels
    );
    const stage = document.createElement('span');
    stage.className = 'object-media-stage';
    if (frame.mode === 'mat') {
      stage.classList.add('object-media-stage--mat');
    }
    if ((frame.blend === 'multiply' || (item && item.imageBackdrop === 'white')) && !hasNonWhiteBackdrop) {
      stage.classList.add('object-media-stage--blend-multiply');
    }

    const img = document.createElement('img');
    img.classList.add('object-img');
    if (frame.mode === 'cutout') {
      img.classList.add('object-img--cutout');
    } else if (frame.mode === 'mat') {
      img.classList.add('object-img--mat');
    } else if (frame.mode === 'alpha') {
      img.classList.add('object-img--alpha');
    } else {
      img.classList.add('object-img--packshot');
    }
    if (frame.hasLevels) {
      img.classList.add('object-img--levels');
    }
    if (frame.featherBottom > 0) {
      img.classList.add('object-img--feathered');
    }
    if (!frame.hasLevels && VALID_IMAGE_BACKDROPS.has(item && item.imageBackdrop)) {
      img.classList.add(`object-img--backdrop-${item.imageBackdrop}`);
    }

    applyImageFocus(img, item);
    if (frame.inset) img.style.setProperty('--os-inset', frame.inset);
    if (frame.radius > 0) img.style.setProperty('--os-radius', `${frame.radius}px`);
    if (frame.zoom && frame.zoom !== 1) img.style.setProperty('--os-zoom', String(frame.zoom));
    if (frame.tx) img.style.setProperty('--os-tx', `${frame.tx}%`);
    if (frame.ty) img.style.setProperty('--os-ty', `${frame.ty}%`);
    if (frame.contrast !== null && frame.contrast !== undefined) {
      img.style.setProperty('--os-contrast', String(frame.contrast));
    }
    if (frame.brightness !== null && frame.brightness !== undefined) {
      img.style.setProperty('--os-brightness', String(frame.brightness));
    }
    if (frame.featherBottom > 0) {
      img.style.setProperty('--os-feather-start', `${(frame.insetBottom || 0) + frame.featherBottom}%`);
      img.style.setProperty('--os-feather-end', `${frame.insetBottom || 0}%`);
    }

    img.alt = alt;
    if (frame.mode !== 'cutout') {
      img.width = width;
      img.height = height;
    }
    img.referrerPolicy = 'no-referrer';
    if (lazy) img.loading = 'lazy';
    img.decoding = 'async';
    if (onError) img.onerror = onError;
    img.src = imageUrl;

    stage.append(img);
    return stage;
  }

  function createFallbackNode(item) {
    const box = document.createElement('div');
    box.className = 'well-fallback';
    box.setAttribute('aria-hidden', 'true');

    const monogram = document.createElement('span');
    monogram.className = 'well-fallback-monogram';
    monogram.textContent = item.monogram || 'OS';

    const meta = document.createElement('span');
    meta.className = 'well-fallback-meta';
    meta.textContent = `${item.brand || 'Object'} · ${item.categoryShort || item.category || ''}`;

    box.append(monogram, meta);
    return box;
  }

  function hydratePreRenderedImages() {
    if (!dom.catalogList) return;
    dom.catalogList.querySelectorAll('.object-grid-item').forEach((li) => {
      const osId = li.dataset.osId;
      const item = state.byOsId.get(osId);
      if (!item) return;
      const well = li.querySelector('.object-well');
      const img = well ? well.querySelector('img') : null;
      if (!well || !img) return;

      const swapToFallback = () => {
        well.classList.remove('object-well--packshot', 'object-well--lifestyle');
        well.classList.add('object-well--fallback');
        const stage = well.querySelector('.object-media-stage');
        if (stage) stage.remove();
        else img.remove();
        if (!well.querySelector('.well-fallback')) {
          well.append(createFallbackNode(item));
        }
      };

      img.addEventListener('error', swapToFallback, { once: true });
      if (img.complete && img.naturalWidth === 0) {
        swapToFallback();
      }
    });
  }

  function resolveHashToOsId(hash) {
    const clean = String(hash || '').replace(/^#/, '').trim().toLowerCase();
    if (!clean) return null;
    if (state.byOsId.has(clean)) return clean;
    if (state.byLegacyId.has(clean)) return state.byLegacyId.get(clean).osId;
    return null;
  }

  function readStoredCostsPref() {
    try {
      return window.localStorage.getItem(COST_HUD_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  function writeStoredCostsPref(enabled) {
    try {
      if (enabled) {
        window.localStorage.setItem(COST_HUD_STORAGE_KEY, '1');
      } else {
        window.localStorage.removeItem(COST_HUD_STORAGE_KEY);
      }
    } catch {
      // Ignore private-mode storage restrictions
    }
  }

  function setCostsHudVisible(visible, { persist = true } = {}) {
    state.showCosts = Boolean(visible);
    if (dom.costBreakdown) {
      dom.costBreakdown.hidden = !state.showCosts;
      if (state.showCosts) {
        dom.costBreakdown.removeAttribute('aria-hidden');
      } else {
        dom.costBreakdown.setAttribute('aria-hidden', 'true');
      }
    }
    if (persist) {
      writeStoredCostsPref(state.showCosts);
    }
    if (state.showCosts) {
      updateCostBreakdown();
    }
  }

  function readStateFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const cat = String(params.get('category') || 'all').toLowerCase();
    const st = String(params.get('status') || 'all').toLowerCase();
    const acc = params.get('accessories');

    state.category = VALID_CATEGORIES.has(cat) ? cat : 'all';
    state.status = VALID_STATUSES.has(st) ? st : 'all';
    state.showAccessories = acc === '1' || acc === 'true';

    let hadCostsParam = false;
    if (params.has('costs')) {
      hadCostsParam = true;
      const rawCosts = String(params.get('costs') || '').trim().toLowerCase();
      if (rawCosts === '1' || rawCosts === 'true') {
        setCostsHudVisible(true, { persist: true });
      } else if (rawCosts === '0' || rawCosts === 'false') {
        setCostsHudVisible(false, { persist: true });
      } else {
        setCostsHudVisible(readStoredCostsPref(), { persist: false });
      }
    } else {
      setCostsHudVisible(readStoredCostsPref(), { persist: false });
    }

    const rawHash = window.location.hash;
    const resolvedOsId = resolveHashToOsId(rawHash);
    if (hadCostsParam || (resolvedOsId && rawHash.toLowerCase() !== `#${resolvedOsId}`)) {
      // Immediately scrub ?costs=1/?costs=0 from URL bar (and redirect legacy #ss-XXX -> #os-XXX)
      writeStateToUrl(resolvedOsId || null);
    }
    return resolvedOsId;
  }

  function writeStateToUrl(inspectIdOverride) {
    if (typeof window.history?.replaceState !== 'function') return;
    const url = new URL(window.location.href);

    // Never persist ?costs=* in the shareable URL bar
    url.searchParams.delete('costs');

    if (state.category !== 'all') url.searchParams.set('category', state.category);
    else url.searchParams.delete('category');

    if (state.status !== 'all') url.searchParams.set('status', state.status);
    else url.searchParams.delete('status');

    if (state.showAccessories) url.searchParams.set('accessories', '1');
    else url.searchParams.delete('accessories');

    const targetId = inspectIdOverride !== undefined ? inspectIdOverride : state.activeInspectId;
    url.hash = targetId ? `#${targetId}` : '';

    const next = `${url.pathname}${url.search}${url.hash}`;
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (next !== current) {
      window.history.replaceState(null, '', next);
    }
  }

  function formatUsd(amount) {
    const num = Number.isFinite(amount) ? amount : 0;
    const isWhole = Math.abs(num - Math.round(num)) < 0.005;
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: isWhole ? 0 : 2,
      maximumFractionDigits: isWhole ? 0 : 2,
    }).format(isWhole ? Math.round(num) : num);
  }

  function formatUsdRange(min, max) {
    return `${formatUsd(Math.round(min))}-${formatUsd(Math.round(max))}`;
  }

  function summarizeCostGroup(list) {
    let exactTotal = 0;
    let exactCount = 0;
    let rangeMin = 0;
    let rangeMax = 0;
    let rangeCount = 0;

    for (const it of list) {
      if (typeof it.priceUsd === 'number' && Number.isFinite(it.priceUsd)) {
        exactTotal += it.priceUsd;
        exactCount += 1;
      } else if (it.priceRange && typeof it.priceRange.min === 'number' && typeof it.priceRange.max === 'number') {
        rangeMin += it.priceRange.min;
        rangeMax += it.priceRange.max;
        rangeCount += 1;
      }
    }

    return {
      count: list.length,
      exactTotal: Math.round(exactTotal * 100) / 100,
      exactCount,
      rangeMin: Math.round(rangeMin * 100) / 100,
      rangeMax: Math.round(rangeMax * 100) / 100,
      rangeCount,
      unpricedCount: list.length - exactCount - rangeCount,
    };
  }

  function updateCostBreakdown() {
    if (!dom.costBreakdown) return;

    const scopePool = state.items.filter((it) => {
      if (!state.showAccessories && it.isAccessory) return false;
      if (state.category !== 'all' && it.categorySlug !== state.category) return false;
      return true;
    });

    const standby = summarizeCostGroup(scopePool.filter((it) => it.statusSlug === 'standby'));
    const rotation = summarizeCostGroup(scopePool.filter((it) => it.statusSlug === 'rotation'));
    const all = summarizeCostGroup(scopePool);

    let cells;
    if (state.status === 'standby') {
      const quotedCount = standby.exactCount + standby.rangeCount;
      const rangeMeta =
        standby.rangeCount > 0
          ? `${standby.rangeCount} range-quoted ${standby.rangeCount === 1 ? 'item' : 'items'}`
          : 'No range estimates';
      const projectedValue =
        standby.rangeCount > 0
          ? `~${formatUsdRange(standby.exactTotal + standby.rangeMin, standby.exactTotal + standby.rangeMax)}`
          : formatUsd(standby.exactTotal);
      const projectedMeta =
        standby.unpricedCount > 0
          ? `${quotedCount} of ${standby.count} quoted · ${standby.unpricedCount} unpriced`
          : `${quotedCount} of ${standby.count} quoted`;

      cells = [
        {
          label: 'Standby Known',
          led: false,
          value: formatUsd(standby.exactTotal),
          meta: `${standby.exactCount} of ${standby.count} priced`,
        },
        {
          label: 'Est. Ranges',
          led: false,
          value: standby.rangeCount > 0 ? `+${formatUsdRange(standby.rangeMin, standby.rangeMax)}` : '$0',
          meta: rangeMeta,
        },
        {
          label: 'Projected Standby',
          led: false,
          value: projectedValue,
          meta: projectedMeta,
        },
      ];
    } else if (state.status === 'rotation') {
      const sharePct = all.exactTotal > 0 ? `${((rotation.exactTotal / all.exactTotal) * 100).toFixed(1)}%` : '0%';
      const coverageMeta =
        rotation.count === 0
          ? 'No items in view'
          : rotation.unpricedCount > 0
            ? `${rotation.unpricedCount} unpriced ${rotation.unpricedCount === 1 ? 'item' : 'items'}`
            : 'All items priced';

      cells = [
        {
          label: 'In Rotation Known',
          led: true,
          value: formatUsd(rotation.exactTotal),
          meta: `${rotation.exactCount} of ${rotation.count} priced`,
        },
        {
          label: 'Share of Known',
          led: false,
          value: sharePct,
          meta: `of ${formatUsd(all.exactTotal)} total known`,
        },
        {
          label: 'Priced Coverage',
          led: false,
          value: `${rotation.exactCount} of ${rotation.count}`,
          meta: coverageMeta,
        },
      ];
    } else {
      const standbyMeta =
        standby.rangeCount > 0
          ? `${standby.exactCount} of ${standby.count} priced · +${formatUsdRange(standby.rangeMin, standby.rangeMax)} est.`
          : `${standby.exactCount} of ${standby.count} priced`;
      const rotationMeta =
        rotation.rangeCount > 0
          ? `${rotation.exactCount} of ${rotation.count} priced · +${formatUsdRange(rotation.rangeMin, rotation.rangeMax)} est.`
          : `${rotation.exactCount} of ${rotation.count} priced`;
      const totalMeta =
        all.rangeCount > 0
          ? `${all.exactCount} of ${all.count} priced · Projected ~${formatUsdRange(all.exactTotal + all.rangeMin, all.exactTotal + all.rangeMax)}`
          : `${all.exactCount} of ${all.count} priced`;

      cells = [
        {
          label: 'On Standby',
          led: false,
          value: formatUsd(standby.exactTotal),
          meta: standbyMeta,
        },
        {
          label: 'In Rotation',
          led: true,
          value: formatUsd(rotation.exactTotal),
          meta: rotationMeta,
        },
        {
          label: 'Total Known',
          led: false,
          value: formatUsd(all.exactTotal),
          meta: totalMeta,
        },
      ];
    }

    cells.forEach((cell, idx) => {
      const labelEl = dom.costBreakdown.querySelector(`[data-cost-label="${idx}"]`);
      const valueEl = dom.costBreakdown.querySelector(`[data-cost-value="${idx}"]`);
      const metaEl = dom.costBreakdown.querySelector(`[data-cost-meta="${idx}"]`);

      if (labelEl) {
        labelEl.textContent = '';
        if (cell.led) {
          const dot = document.createElement('span');
          dot.className = 'status-led';
          dot.setAttribute('aria-hidden', 'true');
          labelEl.append(dot);
        }
        const text = document.createElement('span');
        text.textContent = cell.label;
        labelEl.append(text);
      }
      if (valueEl) valueEl.textContent = cell.value;
      if (metaEl) metaEl.textContent = cell.meta;
    });
  }

  function updateCounts() {
    const pool = state.showAccessories ? state.items : state.items.filter((it) => !it.isAccessory);

    // Category pill counts reflect current status + accessory scope
    const statusPool = state.status === 'all' ? pool : pool.filter((it) => it.statusSlug === state.status);
    const catCounts = { all: statusPool.length, desk: 0, hifi: 0, office: 0 };
    for (const it of statusPool) {
      if (it.categorySlug in catCounts) catCounts[it.categorySlug] += 1;
    }

    // Status pill counts reflect current category + accessory scope
    const catPool = state.category === 'all' ? pool : pool.filter((it) => it.categorySlug === state.category);
    const statusCounts = { all: catPool.length, standby: 0, rotation: 0 };
    for (const it of catPool) {
      if (it.statusSlug in statusCounts) statusCounts[it.statusSlug] += 1;
    }

    document.querySelectorAll('[data-count-for]').forEach((badge) => {
      const key = badge.dataset.countFor || '';
      const [group, slug] = key.split(':');
      if (group === 'cat' && slug in catCounts) {
        badge.textContent = String(catCounts[slug]);
      } else if (group === 'status' && slug in statusCounts) {
        badge.textContent = String(statusCounts[slug]);
      }
    });
  }

  function syncControlStates() {
    if (dom.categoryTabs) {
      if (setToggleValueFn) {
        setToggleValueFn(dom.categoryTabs, state.category, { silent: true });
      } else {
        dom.categoryTabs.querySelectorAll('[data-category]').forEach((btn) => {
          const on = btn.dataset.category === state.category;
          btn.setAttribute('aria-pressed', String(on));
          btn.setAttribute('data-state', on ? 'on' : 'off');
        });
      }
    }

    if (dom.statusTabs) {
      if (setToggleValueFn) {
        setToggleValueFn(dom.statusTabs, state.status, { silent: true });
      } else {
        dom.statusTabs.querySelectorAll('[data-status]').forEach((btn) => {
          const on = btn.dataset.status === state.status;
          btn.setAttribute('aria-pressed', String(on));
          btn.setAttribute('data-state', on ? 'on' : 'off');
        });
      }
    }

    if (dom.accessoryToggle) {
      dom.accessoryToggle.setAttribute('aria-pressed', String(state.showAccessories));
    }
  }

  function applyGalleryFilters() {
    if (!dom.catalogList) return;
    let visibleCount = 0;

    dom.catalogList.querySelectorAll('.object-grid-item').forEach((li) => {
      const isAcc = li.dataset.accessory === 'true';
      const cat = li.dataset.category;
      const st = li.dataset.status;

      const matchesAccessory = state.showAccessories || !isAcc;
      const matchesCat = state.category === 'all' || cat === state.category;
      const matchesStatus = state.status === 'all' || st === state.status;

      const show = matchesAccessory && matchesCat && matchesStatus;
      li.hidden = !show;
      if (show) visibleCount += 1;
    });

    if (dom.emptyState) {
      dom.emptyState.hidden = visibleCount > 0;
    }

    syncControlStates();
    updateCounts();
    updateCostBreakdown();
  }

  /* ------------------------------------------------------------------------
     Inspection Drawer (<dialog id="inspect-dialog">)
     ------------------------------------------------------------------------ */
  function populateInspectDrawer(item) {
    if (!dom.inspectDialog || !item) return;

    if (dom.inspectCategory) {
      dom.inspectCategory.textContent = item.category;
    }

    if (dom.inspectStatus) {
      dom.inspectStatus.hidden = !item.isInRotation;
      if (dom.inspectStatusLabel) {
        dom.inspectStatusLabel.textContent = 'In Rotation';
      }
    }

    // Populate studio image plinth
    if (dom.inspectWell) {
      dom.inspectWell.className = 'inspect-well';
      dom.inspectWell.replaceChildren();
      const imageUrl = safeHttpUrl(item.imageUrl, true);

      const showInspectFallback = () => {
        dom.inspectWell.classList.remove('inspect-well--packshot', 'inspect-well--lifestyle');
        dom.inspectWell.classList.add('inspect-well--fallback');
        dom.inspectWell.replaceChildren(createFallbackNode(item));
      };

      if (imageUrl) {
        dom.inspectWell.classList.add(item.isPackshot ? 'inspect-well--packshot' : 'inspect-well--lifestyle');
        dom.inspectWell.append(
          createMediaStageNode(item, imageUrl, {
            alt: `${item.fullTitle} by ${item.brand}`,
            width: 960,
            height: 720,
            onError: showInspectFallback,
          })
        );
      } else {
        showInspectFallback();
      }
    }

    if (dom.inspectTitle) {
      dom.inspectTitle.textContent = item.displayTitle;
    }

    if (dom.inspectPrice) {
      if (item.displayPrice) {
        dom.inspectPrice.textContent = item.displayPrice;
        dom.inspectPrice.hidden = false;
      } else {
        dom.inspectPrice.textContent = '';
        dom.inspectPrice.hidden = true;
      }
    }

    if (dom.inspectBrand) {
      dom.inspectBrand.textContent = item.brand;
    }

    // Specifications rendered as clean scannable tokens/pills
    if (dom.inspectSpecsSection && dom.inspectSpecsList) {
      dom.inspectSpecsList.replaceChildren();
      const tokens = Array.isArray(item.specTokens) ? item.specTokens : [];
      if (tokens.length > 0) {
        const frag = document.createDocumentFragment();
        for (const tok of tokens) {
          const li = document.createElement('li');
          li.className = 'spec-pill';
          li.textContent = tok;
          frag.append(li);
        }
        dom.inspectSpecsList.append(frag);
        dom.inspectSpecsSection.hidden = false;
      } else {
        dom.inspectSpecsSection.hidden = true;
      }
    }

    // Sanitized human notes
    if (dom.inspectNotesSection && dom.inspectNotes) {
      if (item.sanitizedNotes) {
        dom.inspectNotes.textContent = item.sanitizedNotes;
        dom.inspectNotesSection.hidden = false;
      } else {
        dom.inspectNotes.textContent = '';
        dom.inspectNotesSection.hidden = true;
      }
    }

    // Paired / Related Objects
    if (dom.inspectRelatedSection && dom.inspectRelatedList) {
      dom.inspectRelatedList.replaceChildren();
      const related = (item.relatedIds || []).map((id) => state.byOsId.get(id)).filter(Boolean);
      if (related.length > 0) {
        const frag = document.createDocumentFragment();
        for (const rel of related) {
          const li = document.createElement('li');
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'related-item-btn';
          btn.dataset.inspectId = rel.osId;

          const thumb = document.createElement('span');
          thumb.className = rel.isPackshot ? 'related-thumb related-thumb--packshot' : 'related-thumb';
          const relImgUrl = safeHttpUrl(rel.imageUrl, true);
          if (relImgUrl) {
            thumb.append(
              createMediaStageNode(rel, relImgUrl, {
                alt: '',
                width: 72,
                height: 54,
                lazy: true,
                onError: () => {
                  const fb = document.createElement('span');
                  fb.className = 'search-result-thumb-fallback';
                  fb.textContent = rel.monogram;
                  thumb.replaceChildren(fb);
                },
              })
            );
          } else {
            const fb = document.createElement('span');
            fb.className = 'search-result-thumb-fallback';
            fb.textContent = rel.monogram;
            thumb.append(fb);
          }

          const meta = document.createElement('span');
          meta.className = 'related-meta';
          const titleSpan = document.createElement('span');
          titleSpan.className = 'related-title';
          titleSpan.textContent = rel.displayTitle;
          const subSpan = document.createElement('span');
          subSpan.className = 'related-sub';
          subSpan.textContent = rel.brand;
          meta.append(titleSpan, subSpan);

          const arrow = document.createElement('span');
          arrow.className = 'related-arrow';
          arrow.setAttribute('aria-hidden', 'true');
          arrow.textContent = '→';

          btn.append(thumb, meta, arrow);
          li.append(btn);
          frag.append(li);
        }
        dom.inspectRelatedList.append(frag);
        dom.inspectRelatedSection.hidden = false;
      } else {
        dom.inspectRelatedSection.hidden = true;
      }
    }

    // Primary outbound maker link (suppressed for undecided multi-brand items)
    const outbound = safeHttpUrl(item.outboundUrl, false);
    if (dom.inspectFoot && dom.inspectOutboundLink && dom.inspectOutboundLabel) {
      if (outbound && item.outboundDomain) {
        dom.inspectOutboundLink.href = outbound;
        dom.inspectOutboundLabel.textContent = item.outboundDomain;
        dom.inspectFoot.hidden = false;
      } else {
        dom.inspectOutboundLink.removeAttribute('href');
        dom.inspectOutboundLabel.textContent = '';
        dom.inspectFoot.hidden = true;
      }
    }
  }

  function openInspectDrawer(osId, syncUrl, triggerEl = null) {
    const item = state.byOsId.get(osId);
    if (!item || !dom.inspectDialog) return;

    state.activeInspectId = item.osId;
    populateInspectDrawer(item);

    if (window.__OS && typeof window.__OS.openInspectModal === 'function') {
      window.__OS.openInspectModal(triggerEl);
    } else if (!dom.inspectDialog.open && typeof dom.inspectDialog.showModal === 'function') {
      dom.inspectDialog.showModal();
    }

    const body = document.getElementById('inspect-body');
    if (body) body.scrollTop = 0;

    if (syncUrl !== false) {
      writeStateToUrl(item.osId);
    }
  }

  /* ------------------------------------------------------------------------
     Command-Palette Search Dialog (<dialog id="search-dialog">)
     ------------------------------------------------------------------------ */
  function tokenizeQuery(query) {
    return String(query || '')
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
  }

  function appendHighlightedText(parent, text, tokens) {
    const str = String(text || '');
    if (!tokens.length || !str) {
      parent.append(document.createTextNode(str));
      return;
    }
    const escaped = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const regex = new RegExp(`(${escaped.join('|')})`, 'gi');
    const parts = str.split(regex);
    for (let i = 0; i < parts.length; i += 1) {
      if (!parts[i]) continue;
      if (i % 2 === 1) {
        const mark = document.createElement('mark');
        mark.className = 'search-hit-mark';
        mark.textContent = parts[i];
        parent.append(mark);
      } else {
        parent.append(document.createTextNode(parts[i]));
      }
    }
  }

  function shouldShowCostCommand(query) {
    const raw = String(query || '').trim().toLowerCase();
    if (!raw) return false;
    if (COST_COMMAND_RE.test(raw) || raw === 'toggle cost' || raw === 'toggle costs' || raw === 'toggle cost summary') {
      return true;
    }
    const tokens = tokenizeQuery(raw);
    return tokens.some((tok) => COST_COMMAND_RE.test(tok));
  }

  function getModalMatches() {
    const tokens = tokenizeQuery(state.modalQuery);
    return state.items.filter((item) => {
      if (state.modalCategory !== 'all' && item.categorySlug !== state.modalCategory) return false;
      if (state.modalStatus !== 'all' && item.statusSlug !== state.modalStatus) return false;
      if (tokens.length > 0 && !tokens.every((tok) => item.searchIndex.includes(tok))) return false;
      return true;
    });
  }

  function getModalEntries() {
    const matches = getModalMatches();
    if (shouldShowCostCommand(state.modalQuery)) {
      return [{ isAction: true, action: 'toggle-costs' }, ...matches];
    }
    return matches;
  }

  function syncModalFacets() {
    if (!dom.modalFacetStrip) return;
    dom.modalFacetStrip.querySelectorAll('[data-modal-category]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.modalCategory === state.modalCategory));
    });
    dom.modalFacetStrip.querySelectorAll('[data-modal-status]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.modalStatus === state.modalStatus));
    });
  }

  function updateActiveModalRow() {
    if (!dom.modalResults) return;
    const rows = dom.modalResults.querySelectorAll('.search-result-item');
    rows.forEach((row, idx) => {
      const isActive = idx === state.modalActiveIndex;
      row.dataset.active = String(isActive);
      row.setAttribute('aria-selected', String(isActive));
      if (isActive && dom.modalInput) {
        dom.modalInput.setAttribute('aria-activedescendant', row.id);
        row.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  function executeModalAction(actionName) {
    if (actionName === 'toggle-costs') {
      setCostsHudVisible(!state.showCosts, { persist: true });
      if (dom.searchDialog && dom.searchDialog.open) {
        dom.searchDialog.close();
      }
    }
  }

  function renderModalResults() {
    if (!dom.modalResults) return;
    const matches = getModalMatches();
    const entries = getModalEntries();
    const tokens = tokenizeQuery(state.modalQuery);

    if (state.modalActiveIndex >= entries.length) {
      state.modalActiveIndex = Math.max(0, entries.length - 1);
    }

    if (dom.modalClear) {
      dom.modalClear.hidden = !state.modalQuery.trim();
    }

    dom.modalResults.replaceChildren();

    if (entries.length === 0) {
      if (dom.modalEmpty) dom.modalEmpty.hidden = false;
      if (dom.modalStatus) dom.modalStatus.textContent = '0 matches';
      if (dom.modalInput) dom.modalInput.removeAttribute('aria-activedescendant');
      syncModalFacets();
      return;
    }

    if (dom.modalEmpty) dom.modalEmpty.hidden = true;
    if (dom.modalStatus) {
      if (matches.length === 0 && entries.length === 1) {
        dom.modalStatus.textContent = '1 action';
      } else {
        dom.modalStatus.textContent = `${matches.length} ${matches.length === 1 ? 'object' : 'objects'}`;
      }
    }

    const frag = document.createDocumentFragment();
    entries.forEach((entry, idx) => {
      const li = document.createElement('li');
      li.className = 'search-result-item';
      li.setAttribute('role', 'option');
      const isActive = idx === state.modalActiveIndex;
      li.setAttribute('aria-selected', String(isActive));
      li.dataset.active = String(isActive);

      if (entry.isAction && entry.action === 'toggle-costs') {
        li.id = 'modal-hit-action-toggle-costs';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'search-result-btn';
        btn.tabIndex = -1;
        btn.dataset.modalAction = 'toggle-costs';

        const thumb = document.createElement('div');
        thumb.className = 'search-result-thumb';
        const icon = document.createElement('span');
        icon.className = 'search-result-thumb-fallback';
        icon.textContent = '$';
        thumb.append(icon);

        const main = document.createElement('div');
        main.className = 'search-result-main';
        const title = document.createElement('span');
        title.className = 'search-result-title';
        title.textContent = 'Toggle Cost Summary';
        const kicker = document.createElement('span');
        kicker.className = 'search-result-kicker';
        kicker.textContent = state.showCosts
          ? 'Owner HUD · Currently visible (Shift+4)'
          : 'Owner HUD · Currently hidden (Shift+4)';
        main.append(title, kicker);

        const badge = document.createElement('span');
        badge.className = 'search-result-price';
        badge.textContent = state.showCosts ? 'Hide' : 'Show';

        btn.append(thumb, main, badge);
        li.append(btn);
        frag.append(li);
        return;
      }

      const item = entry;
      li.id = `modal-hit-${item.osId}`;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'search-result-btn';
      btn.tabIndex = -1;
      btn.dataset.inspectId = item.osId;

      const thumb = document.createElement('div');
      thumb.className = item.isPackshot
        ? 'search-result-thumb search-result-thumb--packshot'
        : 'search-result-thumb search-result-thumb--lifestyle';

      const showThumbFallback = () => {
        thumb.classList.remove('search-result-thumb--packshot', 'search-result-thumb--lifestyle');
        const fb = document.createElement('span');
        fb.className = 'search-result-thumb-fallback';
        fb.textContent = item.monogram;
        thumb.replaceChildren(fb);
      };

      const imgUrl = safeHttpUrl(item.imageUrl, true);
      if (imgUrl) {
        thumb.append(
          createMediaStageNode(item, imgUrl, {
            alt: '',
            width: 84,
            height: 63,
            lazy: true,
            onError: showThumbFallback,
          })
        );
      } else {
        showThumbFallback();
      }

      const main = document.createElement('div');
      main.className = 'search-result-main';

      const title = document.createElement('span');
      title.className = 'search-result-title';
      appendHighlightedText(title, item.displayTitle, tokens);

      const kicker = document.createElement('span');
      kicker.className = 'search-result-kicker';
      const kickerParts = [item.brand, item.categoryShort];
      if (item.isInRotation) kickerParts.push('In Rotation');
      appendHighlightedText(kicker, kickerParts.join(' · '), tokens);

      main.append(title, kicker);
      btn.append(thumb, main);

      if (item.displayPrice) {
        const price = document.createElement('span');
        price.className = 'search-result-price';
        price.textContent = item.displayPrice;
        btn.append(price);
      }

      li.append(btn);
      frag.append(li);
    });

    dom.modalResults.append(frag);
    syncModalFacets();
    updateActiveModalRow();
  }

  function selectModalItem(osId) {
    if (dom.searchDialog && dom.searchDialog.open) {
      dom.searchDialog.close();
    }
    window.setTimeout(() => {
      openInspectDrawer(osId, true);
    }, 0);
  }

  /* ------------------------------------------------------------------------
     Event Wiring
     ------------------------------------------------------------------------ */
  function bindEvents() {
    if (dom.categoryTabs) {
      dom.categoryTabs.addEventListener('opal:change', (event) => {
        const next = event.detail && event.detail.value;
        if (!VALID_CATEGORIES.has(next) || next === state.category) return;
        state.category = next;
        applyGalleryFilters();
        writeStateToUrl();
      });

      dom.categoryTabs.addEventListener('click', (event) => {
        if (dom.categoryTabs.hasAttribute('data-opal-ready')) return;
        const btn = event.target.closest('[data-category]');
        if (!btn) return;
        const next = btn.dataset.category;
        if (!VALID_CATEGORIES.has(next)) return;
        state.category = next;
        applyGalleryFilters();
        writeStateToUrl();
      });
    }

    if (dom.statusTabs) {
      dom.statusTabs.addEventListener('opal:change', (event) => {
        const next = event.detail && event.detail.value;
        if (!VALID_STATUSES.has(next) || next === state.status) return;
        state.status = next;
        applyGalleryFilters();
        writeStateToUrl();
      });

      dom.statusTabs.addEventListener('click', (event) => {
        if (dom.statusTabs.hasAttribute('data-opal-ready')) return;
        const btn = event.target.closest('[data-status]');
        if (!btn) return;
        const next = btn.dataset.status;
        if (!VALID_STATUSES.has(next)) return;
        state.status = next;
        applyGalleryFilters();
        writeStateToUrl();
      });
    }

    if (dom.accessoryToggle) {
      dom.accessoryToggle.addEventListener('click', () => {
        state.showAccessories = !state.showAccessories;
        applyGalleryFilters();
        writeStateToUrl();
      });
    }

    if (dom.resetFiltersBtn) {
      dom.resetFiltersBtn.addEventListener('click', () => {
        state.category = 'all';
        state.status = 'all';
        state.showAccessories = false;
        applyGalleryFilters();
        writeStateToUrl();
      });
    }

    // Open inspection drawer from gallery card trigger (domain links bypass naturally)
    if (dom.catalogList) {
      dom.catalogList.addEventListener('click', (event) => {
        const domainLink = event.target.closest('.object-domain-link');
        if (domainLink) return;
        const trigger = event.target.closest('[data-inspect-id]');
        if (!trigger) return;
        openInspectDrawer(trigger.dataset.inspectId, true, trigger);
      });
    }

    // Switch inspection drawer when clicking a paired/related object
    if (dom.inspectRelatedList) {
      dom.inspectRelatedList.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-inspect-id]');
        if (!btn) return;
        openInspectDrawer(btn.dataset.inspectId, true);
      });
    }

    // Clear active hash and returnValue when inspection drawer closes
    if (dom.inspectDialog) {
      dom.inspectDialog.addEventListener('close', () => {
        dom.inspectDialog.returnValue = '';
        state.activeInspectId = null;
        writeStateToUrl(null);
      });
    }

    // Search dialog input, facets, keyboard navigation, and selection
    if (dom.searchDialog) {
      dom.searchDialog.addEventListener('close', () => {
        dom.searchDialog.returnValue = '';
      });
    }

    if (dom.modalInput) {
      dom.modalInput.addEventListener('input', () => {
        state.modalQuery = dom.modalInput.value;
        state.modalActiveIndex = 0;
        renderModalResults();
      });

      dom.modalInput.addEventListener('keydown', (event) => {
        const entries = getModalEntries();
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          if (entries.length > 0) {
            state.modalActiveIndex = (state.modalActiveIndex + 1) % entries.length;
            updateActiveModalRow();
          }
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          if (entries.length > 0) {
            state.modalActiveIndex = (state.modalActiveIndex - 1 + entries.length) % entries.length;
            updateActiveModalRow();
          }
        } else if (event.key === 'Enter') {
          const active = entries[state.modalActiveIndex];
          if (active) {
            event.preventDefault();
            if (active.isAction) {
              executeModalAction(active.action);
            } else {
              selectModalItem(active.osId);
            }
          }
        }
      });
    }

    if (dom.modalClear) {
      dom.modalClear.addEventListener('click', () => {
        state.modalQuery = '';
        state.modalActiveIndex = 0;
        if (dom.modalInput) {
          dom.modalInput.value = '';
          dom.modalInput.focus();
        }
        renderModalResults();
      });
    }

    if (dom.modalFacetStrip) {
      dom.modalFacetStrip.addEventListener('click', (event) => {
        const catBtn = event.target.closest('[data-modal-category]');
        if (catBtn) {
          state.modalCategory = catBtn.dataset.modalCategory || 'all';
          state.modalActiveIndex = 0;
          renderModalResults();
          return;
        }
        const stBtn = event.target.closest('[data-modal-status]');
        if (stBtn) {
          const clicked = stBtn.dataset.modalStatus || 'all';
          state.modalStatus = state.modalStatus === clicked ? 'all' : clicked;
          state.modalActiveIndex = 0;
          renderModalResults();
        }
      });
    }

    if (dom.modalResetBtn) {
      dom.modalResetBtn.addEventListener('click', () => {
        state.modalQuery = '';
        state.modalCategory = 'all';
        state.modalStatus = 'all';
        state.modalActiveIndex = 0;
        if (dom.modalInput) {
          dom.modalInput.value = '';
          dom.modalInput.focus();
        }
        renderModalResults();
      });
    }

    if (dom.modalResults) {
      dom.modalResults.addEventListener('click', (event) => {
        const actionBtn = event.target.closest('[data-modal-action]');
        if (actionBtn) {
          executeModalAction(actionBtn.dataset.modalAction);
          return;
        }
        const btn = event.target.closest('[data-inspect-id]');
        if (!btn) return;
        selectModalItem(btn.dataset.inspectId);
      });
    }

    // Global keyboard shortcuts: ⌘K / Ctrl+K, / for search, and $ (Shift+4) for Owner Cost HUD
    document.addEventListener('keydown', (event) => {
      const target = event.target;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (dom.inspectDialog && dom.inspectDialog.open) {
          dom.inspectDialog.close();
        }
        if (window.__OS && typeof window.__OS.openSearchModal === 'function') {
          window.__OS.openSearchModal();
          renderModalResults();
        }
        return;
      }

      if (!event.metaKey && !event.ctrlKey && !event.altKey && !isEditable) {
        if (event.key === '$' || (event.shiftKey && event.code === 'Digit4')) {
          event.preventDefault();
          setCostsHudVisible(!state.showCosts, { persist: true });
          return;
        }

        if (event.key === '/') {
          if (dom.searchDialog && !dom.searchDialog.open && (!dom.inspectDialog || !dom.inspectDialog.open)) {
            event.preventDefault();
            if (window.__OS && typeof window.__OS.openSearchModal === 'function') {
              window.__OS.openSearchModal();
              renderModalResults();
            }
          }
        }
      }
    });

    const searchTrigger = document.getElementById('search-trigger');
    if (searchTrigger) {
      searchTrigger.addEventListener('click', () => {
        renderModalResults();
      });
    }

    if (dom.searchDialog) {
      dom.searchDialog.addEventListener('opal:open', renderModalResults);
    }

    // Sync URL changes (back/forward or hash navigation including #ss-XXX -> #os-XXX)
    const handleLocationSync = () => {
      const hashOsId = readStateFromUrl();
      applyGalleryFilters();
      if (hashOsId) {
        openInspectDrawer(hashOsId, false);
      } else if (dom.inspectDialog && dom.inspectDialog.open) {
        dom.inspectDialog.close();
      }
    };

    window.addEventListener('popstate', handleLocationSync);
    window.addEventListener('hashchange', handleLocationSync);
  }

  function hydrate() {
    let parsed = [];
    if (dom.dataScript && dom.dataScript.textContent) {
      try {
        parsed = JSON.parse(dom.dataScript.textContent);
      } catch {
        parsed = [];
      }
    }

    state.items = Array.isArray(parsed) ? parsed : [];
    state.byOsId = new Map(state.items.map((it) => [it.osId, it]));
    state.byLegacyId = new Map(state.items.map((it) => [it.legacyId, it]));

    hydratePreRenderedImages();
    bindEvents();

    const initialHashId = readStateFromUrl();
    applyGalleryFilters();
    renderModalResults();

    if (initialHashId) {
      openInspectDrawer(initialHashId, false);
    }

    import('./opal/toggle-group.js')
      .then((m) => {
        setToggleValueFn = m.setToggleValue;
        if (dom.categoryTabs) m.initToggleGroup(dom.categoryTabs);
        if (dom.statusTabs) m.initToggleGroup(dom.statusTabs);
        syncControlStates();
      })
      .catch((err) => {
        console.warn('opal toggle-group failed to load', err);
      });
  }

  hydrate();
})();
