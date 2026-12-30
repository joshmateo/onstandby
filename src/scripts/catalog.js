(function () {
  'use strict';

  const DATA_URL = './data/onstandby.json';

  const usdFormatter = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  const VALID_SORTS = new Set(['id', 'price_usd', 'title']);
  const VALID_DIRS = new Set(['asc', 'desc']);
  const VALID_VIEWS = new Set(['list', 'grid']);
  const VALID_IMAGE_BACKDROPS = new Set(['white', 'cool-white', 'light-grey', 'mid-grey']);

  const state = {
    items: [],
    category: 'all',
    status: 'all',
    query: '',
    sortField: 'id',
    sortDir: 'asc',
    viewMode: 'list',
    modalActiveIndex: 0,
    colophonInView: false,
  };

  const STATUS_META = {
    open: { label: 'On Standby', glyph: '○', className: 'status-open' },
    owned: { label: 'In Rotation', glyph: '●', className: 'status-owned' },
    archived: { label: 'Archived', glyph: '×', className: 'status-archived' },
  };

  const SORT_LABELS = {
    id: 'ID',
    price_usd: 'Price',
    title: 'Title',
  };

  const els = {
    metaSheet: document.getElementById('meta-sheet'),
    metaSynced: document.getElementById('meta-synced'),
    footerMetaSheet: document.getElementById('footer-meta-sheet'),
    footerMetaSynced: document.getElementById('footer-meta-synced'),
    footerMetaCount: document.getElementById('footer-meta-count'),
    footerSheetLink: document.getElementById('footer-sheet-link'),
    scoreTotal: document.getElementById('score-total'),
    scoreOpen: document.getElementById('score-open'),
    scoreOwned: document.getElementById('score-owned'),
    scoreOpenCost: document.getElementById('score-open-cost'),
    scoreTotalCost: document.getElementById('score-total-cost'),
    scoreOpenPricedNote: document.getElementById('score-open-priced-note'),
    scoreTotalPricedNote: document.getElementById('score-total-priced-note'),
    categoryTabs: document.getElementById('category-tabs'),
    statusTabs: document.getElementById('status-tabs'),
    queryInput: document.getElementById('catalog-query'),
    inlineClearBtn: document.getElementById('inline-query-clear'),
    inlineQueryKbd: document.getElementById('inline-query-kbd'),
    resultsSummary: document.getElementById('results-summary'),
    list: document.getElementById('catalog-list'),
    emptyState: document.getElementById('empty-state'),
    emptyStateMessage: document.getElementById('empty-state-message'),
    errorState: document.getElementById('error-state'),
    errorMessage: document.getElementById('error-message'),
    resetBtn: document.getElementById('reset-filters-btn'),
    brandsList: document.getElementById('attributed-brands-list'),
    searchTrigger: document.getElementById('search-trigger'),
    searchTriggerLabel: document.getElementById('search-trigger-label'),
    searchDialog: document.getElementById('search-dialog'),
    modalInput: document.getElementById('modal-search-input'),
    modalClearBtn: document.getElementById('modal-search-clear'),
    modalFacetStrip: document.getElementById('modal-facet-strip'),
    modalResults: document.getElementById('modal-search-results'),
    modalEmpty: document.getElementById('modal-search-empty'),
    modalResetBtn: document.getElementById('modal-reset-btn'),
    modalStatus: document.getElementById('modal-search-status'),
    siteMenu: document.getElementById('site-menu'),
    colophon: document.getElementById('colophon'),
  };

  function safeHttpUrl(raw, httpsOnly = false) {
    if (typeof raw !== 'string' || !raw.trim()) return null;
    try {
      const parsed = new URL(raw.trim());
      if (httpsOnly) {
        return parsed.protocol === 'https:' ? parsed.href : null;
      }
      return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
    } catch (_e) {
      return null;
    }
  }

  function formatUsd(amount) {
    return usdFormatter.format(amount);
  }

  function formatSyncedAt(iso) {
    if (!iso) return '—';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return date.toISOString().slice(0, 10);
  }

  function extractRangeHint(notes) {
    if (!notes) return '';
    const rangeMatch = notes.match(/~\$[\d,]+(?:\.\d+)?(?:[–-]\$?[\d,]+(?:\.\d+)?)?/);
    return rangeMatch ? rangeMatch[0] : '';
  }

  function tokenizeQuery(raw) {
    return String(raw || '')
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
  }

  function itemHaystack(item) {
    return `${item.id} ${item.brand || ''} ${item.title || ''} ${item.category || ''} ${item.specs || ''} ${item.notes || ''} ${item.source_domain || ''}`.toLowerCase();
  }

  function matchesFilters(item, tokens) {
    if (state.category !== 'all' && item.category !== state.category) return false;
    if (state.status !== 'all' && item.status !== state.status) return false;
    if (tokens.length > 0) {
      const hay = itemHaystack(item);
      for (const tok of tokens) {
        if (!hay.includes(tok)) return false;
      }
    }
    return true;
  }

  function getFilteredItems() {
    const tokens = tokenizeQuery(state.query);
    return state.items.filter((item) => matchesFilters(item, tokens)).sort(compareItems);
  }

  // Safe DOM text highlighter (zero innerHTML usage)
  function appendHighlightedText(target, text, tokens) {
    const str = String(text || '');
    const cleanTokens = Array.isArray(tokens) ? tokens.filter(Boolean) : [];
    if (!str || cleanTokens.length === 0) {
      target.append(document.createTextNode(str));
      return;
    }

    const escaped = cleanTokens
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .sort((a, b) => b.length - a.length);
    const re = new RegExp(`(${escaped.join('|')})`, 'gi');

    let lastIdx = 0;
    let match;
    while ((match = re.exec(str)) !== null) {
      if (match.index > lastIdx) {
        target.append(document.createTextNode(str.slice(lastIdx, match.index)));
      }
      const mark = document.createElement('mark');
      mark.className = 'search-hit';
      mark.textContent = match[0];
      target.append(mark);
      lastIdx = match.index + match[0].length;
    }
    if (lastIdx < str.length) {
      target.append(document.createTextNode(str.slice(lastIdx)));
    }
  }

  function compareItems(a, b) {
    const dir = state.sortDir === 'asc' ? 1 : -1;

    if (state.sortField === 'price_usd') {
      const aNull = a.price_usd === null;
      const bNull = b.price_usd === null;
      if (aNull && bNull) return a.id.localeCompare(b.id);
      if (aNull) return 1;
      if (bNull) return -1;
      if (a.price_usd !== b.price_usd) {
        return (a.price_usd - b.price_usd) * dir;
      }
      return a.id.localeCompare(b.id);
    }

    if (state.sortField === 'title') {
      const cmp = a.title.localeCompare(b.title, 'en', { sensitivity: 'base' });
      return cmp !== 0 ? cmp * dir : a.id.localeCompare(b.id);
    }

    const numA = Number.parseInt(a.id.slice(3), 10);
    const numB = Number.parseInt(b.id.slice(3), 10);
    return (numA - numB) * dir;
  }

  function hydrateStateFromUrl() {
    state.category = 'all';
    state.status = 'all';
    state.query = '';
    state.sortField = 'id';
    state.sortDir = 'asc';
    state.viewMode = 'list';

    const params = new URLSearchParams(window.location.search);
    const cat = params.get('category');
    const st = params.get('status');
    const q = params.get('q');
    const sort = params.get('sort');
    const dir = params.get('dir');
    const view = params.get('view');

    if (cat) state.category = cat;
    if (st) state.status = st;
    if (q) state.query = q;
    if (sort && VALID_SORTS.has(sort)) state.sortField = sort;
    if (dir && VALID_DIRS.has(dir)) state.sortDir = dir;
    if (view && VALID_VIEWS.has(view)) state.viewMode = view;
  }

  function syncUrlFromState() {
    const params = new URLSearchParams();
    if (state.category !== 'all') params.set('category', state.category);
    if (state.status !== 'all') params.set('status', state.status);
    if (state.query.trim()) params.set('q', state.query.trim());
    if (state.sortField !== 'id') params.set('sort', state.sortField);
    if (state.sortDir !== 'asc') params.set('dir', state.sortDir);
    if (state.viewMode !== 'list') params.set('view', state.viewMode);

    const qs = params.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`;
    try {
      window.history.replaceState(null, '', nextUrl);
    } catch (_e) {}
  }

  function validateHydratedFilters(items) {
    if (!items || items.length === 0) return;
    const validCategories = new Set(['all', ...items.map((i) => i.category)]);
    const validStatuses = new Set(['all', ...items.map((i) => i.status)]);
    if (!validCategories.has(state.category)) state.category = 'all';
    if (!validStatuses.has(state.status)) state.status = 'all';
  }

  function renderScorecard(items) {
    const total = items.length;
    let openCount = 0;
    let ownedCount = 0;
    let openCost = 0;
    let totalCost = 0;
    let openPricedCount = 0;
    let totalPricedCount = 0;

    for (const item of items) {
      const hasPrice = typeof item.price_usd === 'number' && Number.isFinite(item.price_usd);
      if (item.status === 'open') {
        openCount += 1;
        if (hasPrice) {
          openCost += item.price_usd;
          openPricedCount += 1;
        }
      } else if (item.status === 'owned') {
        ownedCount += 1;
      }
      if (hasPrice) {
        totalCost += item.price_usd;
        totalPricedCount += 1;
      }
    }

    els.scoreTotal.textContent = String(total);
    els.scoreOpen.textContent = String(openCount);
    els.scoreOwned.textContent = String(ownedCount);
    els.scoreOpenCost.textContent = formatUsd(openCost);
    els.scoreTotalCost.textContent = formatUsd(totalCost);
    els.scoreOpenPricedNote.textContent = `${openPricedCount} of ${openCount} on standby priced`;
    els.scoreTotalPricedNote.textContent = `${totalPricedCount} of ${total} items priced`;
    if (els.footerMetaCount) {
      els.footerMetaCount.textContent = `${total} items`;
    }
  }

  function renderBrandAttributionList(items) {
    const uniqueBrands = [...new Set(items.map((item) => item.brand).filter(Boolean))];
    if (uniqueBrands.length > 0 && els.brandsList) {
      els.brandsList.textContent = uniqueBrands.join(', ');
    }
  }

  function ensureDynamicTabs(items) {
    const hasArchived = items.some((item) => item.status === 'archived');
    if (hasArchived && !els.statusTabs.querySelector('[data-status="archived"]')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'filter-tab';
      btn.dataset.status = 'archived';
      btn.id = 'status-tab-archived';
      btn.setAttribute('aria-pressed', 'false');
      const label = document.createElement('span');
      label.textContent = 'Archived';
      const count = document.createElement('span');
      count.className = 'filter-count';
      count.dataset.countFor = 'status:archived';
      btn.append(label, count);
      els.statusTabs.append(btn);
    }
  }

  function updateFilterCounts(items) {
    const catCounts = new Map();
    const statusCounts = new Map();

    for (const item of items) {
      catCounts.set(item.category, (catCounts.get(item.category) || 0) + 1);
      statusCounts.set(item.status, (statusCounts.get(item.status) || 0) + 1);
    }

    for (const badge of document.querySelectorAll('[data-count-for]')) {
      const key = badge.dataset.countFor;
      if (key === 'cat:all') {
        badge.textContent = `(${items.length})`;
      } else if (key.startsWith('cat:')) {
        badge.textContent = `(${catCounts.get(key.slice(4)) || 0})`;
      } else if (key === 'status:all') {
        badge.textContent = `(${items.length})`;
      } else if (key.startsWith('status:')) {
        badge.textContent = `(${statusCounts.get(key.slice(7)) || 0})`;
      }
    }
  }

  function createMediaFallback(item, isLinked) {
    const box = document.createElement('div');
    box.className = 'entry-media-fallback';
    if (isLinked) {
      box.setAttribute('aria-hidden', 'true');
    }

    const head = document.createElement('div');
    head.className = 'fallback-head';

    const brand = document.createElement('span');
    brand.className = 'fallback-brand';
    brand.textContent = item.brand || 'Unattributed';

    const category = document.createElement('span');
    category.className = 'fallback-category';
    category.textContent = item.category;

    head.append(brand, category);

    const title = document.createElement('span');
    title.className = 'fallback-title';
    title.textContent = item.title;

    const spec = document.createElement('span');
    spec.className = 'fallback-spec';
    spec.textContent = item.specs || item.id;

    box.append(head, title, spec);
    return box;
  }

  function buildCatalogEntry(item, _index, tokens) {
    const li = document.createElement('li');
    li.className = 'catalog-entry';
    li.id = `item-${item.id}`;

    const itemUrl = safeHttpUrl(item.url);
    const imageUrl = safeHttpUrl(item.image_url, true);
    const isPackshot = item.is_packshot !== false;
    const isLinked = Boolean(itemUrl);

    const mediaWrapper = isLinked ? document.createElement('a') : document.createElement('div');
    mediaWrapper.className = isPackshot
      ? 'entry-media entry-media--packshot'
      : 'entry-media entry-media--lifestyle';

    if (isLinked) {
      mediaWrapper.href = itemUrl;
      mediaWrapper.target = '_blank';
      mediaWrapper.rel = 'noopener noreferrer';
      mediaWrapper.setAttribute(
        'aria-label',
        `${item.title} — official product page at ${item.source_domain || item.brand}`
      );
    }

    const showFallback = () => {
      mediaWrapper.classList.remove('entry-media--packshot', 'entry-media--lifestyle');
      mediaWrapper.classList.add('entry-media--fallback');
      mediaWrapper.replaceChildren(createMediaFallback(item, isLinked));
    };

    if (imageUrl) {
      const img = document.createElement('img');
      img.className = isPackshot
        ? 'entry-img entry-img--packshot'
        : 'entry-img entry-img--lifestyle';
      if (VALID_IMAGE_BACKDROPS.has(item.image_backdrop)) {
        img.classList.add(`entry-img--backdrop-${item.image_backdrop}`);
      }
      img.alt = `${item.title} product photograph courtesy of ${item.brand || item.source_domain}`;
      img.width = 960;
      img.height = 768;
      img.referrerPolicy = 'no-referrer';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.onerror = showFallback;
      img.src = imageUrl;
      mediaWrapper.append(img);
    } else {
      showFallback();
    }

    const body = document.createElement('div');
    body.className = 'entry-body';

    const kicker = document.createElement('div');
    kicker.className = 'entry-kicker';

    const idSpan = document.createElement('span');
    idSpan.className = 'entry-id';
    appendHighlightedText(idSpan, item.id, tokens);

    const sep1 = document.createElement('span');
    sep1.className = 'entry-sep';
    sep1.setAttribute('aria-hidden', 'true');
    sep1.textContent = '·';

    const brandSpan = document.createElement('span');
    brandSpan.className = 'entry-brand';
    appendHighlightedText(brandSpan, item.brand || 'Manufacturer', tokens);

    const sep2 = document.createElement('span');
    sep2.className = 'entry-sep';
    sep2.setAttribute('aria-hidden', 'true');
    sep2.textContent = '·';

    const catSpan = document.createElement('span');
    catSpan.className = 'entry-category';
    appendHighlightedText(catSpan, item.category, tokens);

    kicker.append(idSpan, sep1, brandSpan, sep2, catSpan);

    const h3 = document.createElement('h3');
    h3.className = 'entry-title';
    if (isLinked) {
      const titleLink = document.createElement('a');
      titleLink.className = 'entry-title-link';
      titleLink.href = itemUrl;
      titleLink.target = '_blank';
      titleLink.rel = 'noopener noreferrer';
      appendHighlightedText(titleLink, item.title, tokens);
      h3.append(titleLink);
    } else {
      appendHighlightedText(h3, item.title, tokens);
    }

    body.append(kicker, h3);

    if (item.specs) {
      const specsP = document.createElement('p');
      specsP.className = 'entry-specs';
      appendHighlightedText(specsP, item.specs, tokens);
      body.append(specsP);
    }

    if (item.notes) {
      const notesP = document.createElement('p');
      notesP.className = 'entry-notes';
      notesP.append(document.createTextNode('Note — '));
      appendHighlightedText(notesP, item.notes, tokens);
      body.append(notesP);
    }

    if (isLinked && item.source_domain) {
      const prov = document.createElement('p');
      prov.className = 'entry-provenance';
      const provText = document.createElement('span');
      provText.textContent = `Figures & imagery © ${item.brand} · Source:`;
      const provLink = document.createElement('a');
      provLink.className = 'provenance-link';
      provLink.href = itemUrl;
      provLink.target = '_blank';
      provLink.rel = 'noopener noreferrer';
      appendHighlightedText(provLink, item.source_domain, tokens);
      provLink.append(document.createTextNode(' ↗'));
      prov.append(provText, provLink);
      body.append(prov);
    }

    const aside = document.createElement('div');
    aside.className = 'entry-aside';

    const priceBlock = document.createElement('div');
    priceBlock.className = 'price-block';
    if (typeof item.price_usd === 'number' && Number.isFinite(item.price_usd)) {
      const priceSpan = document.createElement('span');
      priceSpan.className = 'price-figure';
      priceSpan.textContent = formatUsd(item.price_usd);
      priceBlock.append(priceSpan);
    } else {
      const unsetSpan = document.createElement('span');
      unsetSpan.className = 'price-unset';
      unsetSpan.textContent = 'Unquoted';
      priceBlock.append(unsetSpan);

      const rangeHint = extractRangeHint(item.notes);
      if (rangeHint) {
        const hintSpan = document.createElement('span');
        hintSpan.className = 'price-subnote';
        hintSpan.textContent = `${rangeHint} est.`;
        priceBlock.append(hintSpan);
      }
    }

    const meta = STATUS_META[item.status] || {
      label: item.status,
      glyph: '·',
      className: 'status-open',
    };
    const statusSpan = document.createElement('span');
    statusSpan.className = `status-mark ${meta.className}`;
    const glyphSpan = document.createElement('span');
    glyphSpan.className = 'status-glyph';
    glyphSpan.setAttribute('aria-hidden', 'true');
    glyphSpan.textContent = meta.glyph;
    const labelSpan = document.createElement('span');
    labelSpan.textContent = meta.label;
    statusSpan.append(glyphSpan, labelSpan);

    const dateEl = document.createElement('time');
    dateEl.className = 'entry-date';
    dateEl.dateTime = item.added_date;
    dateEl.textContent = `Added ${item.added_date}`;

    aside.append(priceBlock, statusSpan, dateEl);

    if (isLinked) {
      const cta = document.createElement('a');
      cta.className = 'source-cta';
      cta.href = itemUrl;
      cta.target = '_blank';
      cta.rel = 'noopener noreferrer';
      cta.textContent = `View at ${item.brand || item.source_domain} ↗`;
      aside.append(cta);
    }

    li.append(mediaWrapper, body, aside);
    return li;
  }

  function buildModalResultItem(item, index, tokens) {
    const isActive = index === state.modalActiveIndex;
    const li = document.createElement('li');
    li.className = 'search-result-item';
    li.id = `modal-hit-${item.id}`;
    li.setAttribute('role', 'option');
    li.setAttribute('aria-selected', String(isActive));
    li.dataset.active = String(isActive);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'search-result-btn';
    btn.tabIndex = -1;
    btn.dataset.itemId = item.id;

    const isPackshot = item.is_packshot !== false;
    const imageUrl = safeHttpUrl(item.image_url, true);
    const thumb = document.createElement('div');
    thumb.className = isPackshot
      ? 'search-result-thumb search-result-thumb--packshot'
      : 'search-result-thumb search-result-thumb--lifestyle';

    const showThumbFallback = () => {
      thumb.classList.remove('search-result-thumb--packshot', 'search-result-thumb--lifestyle');
      const fb = document.createElement('span');
      fb.className = 'search-result-thumb-fallback';
      fb.textContent = item.id;
      thumb.replaceChildren(fb);
    };

    if (imageUrl) {
      const img = document.createElement('img');
      if (VALID_IMAGE_BACKDROPS.has(item.image_backdrop)) {
        img.className = `entry-img--backdrop-${item.image_backdrop}`;
      }
      img.alt = '';
      img.width = 96;
      img.height = 77;
      img.referrerPolicy = 'no-referrer';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.onerror = showThumbFallback;
      img.src = imageUrl;
      thumb.append(img);
    } else {
      showThumbFallback();
    }

    const main = document.createElement('div');
    main.className = 'search-result-main';

    const kicker = document.createElement('span');
    kicker.className = 'search-result-kicker';
    appendHighlightedText(kicker, `${item.id} · ${item.brand || 'Manufacturer'} · ${item.category}`, tokens);

    const title = document.createElement('span');
    title.className = 'search-result-title';
    appendHighlightedText(title, item.title, tokens);

    main.append(kicker, title);

    if (item.specs) {
      const specs = document.createElement('span');
      specs.className = 'search-result-specs';
      appendHighlightedText(specs, item.specs, tokens);
      main.append(specs);
    }

    const metaCol = document.createElement('div');
    metaCol.className = 'search-result-meta';

    const price = document.createElement('span');
    price.className = 'search-result-price';
    if (typeof item.price_usd === 'number' && Number.isFinite(item.price_usd)) {
      price.textContent = formatUsd(item.price_usd);
    } else {
      price.textContent = extractRangeHint(item.notes) || 'Unquoted';
    }

    const statusMeta = STATUS_META[item.status] || STATUS_META.open;
    const status = document.createElement('span');
    status.className = 'search-result-status';
    status.textContent = `${statusMeta.glyph} ${statusMeta.label}`;

    metaCol.append(price, status);
    btn.append(thumb, main, metaCol);
    li.append(btn);
    return li;
  }

  function syncNavCurrentState() {
    if (!els.siteMenu) return;
    for (const link of els.siteMenu.querySelectorAll('a')) {
      const navCat = link.dataset.navCategory;
      let isCurrent = false;
      if (state.colophonInView) {
        isCurrent = link.getAttribute('href') === '#colophon';
      } else if (navCat) {
        isCurrent = navCat === state.category;
      }
      if (isCurrent) {
        link.setAttribute('aria-current', 'true');
      } else {
        link.removeAttribute('aria-current');
      }
    }
  }

  function syncControlStates() {
    syncPressedButtons(els.categoryTabs, 'category', state.category);
    syncPressedButtons(els.statusTabs, 'status', state.status);

    for (const b of document.querySelectorAll('.view-btn')) {
      b.setAttribute('aria-pressed', String(b.dataset.view === state.viewMode));
    }
    syncSortButtons();

    if (els.queryInput && els.queryInput.value !== state.query) {
      els.queryInput.value = state.query;
    }
    if (els.modalInput && els.modalInput.value !== state.query) {
      els.modalInput.value = state.query;
    }

    const hasQuery = state.query.trim().length > 0;
    if (els.inlineClearBtn) els.inlineClearBtn.hidden = !hasQuery;
    if (els.inlineQueryKbd) els.inlineQueryKbd.hidden = hasQuery;
    if (els.modalClearBtn) els.modalClearBtn.hidden = !hasQuery;

    if (els.searchTrigger && els.searchTriggerLabel) {
      const nextLabel = hasQuery ? `“${state.query.trim()}”` : 'Search';
      const labelChanged = els.searchTriggerLabel.textContent !== nextLabel;
      els.searchTrigger.dataset.hasQuery = String(hasQuery);
      els.searchTriggerLabel.textContent = nextLabel;
      if (labelChanged && window.__OS && typeof window.__OS.syncNavLayout === 'function') {
        window.__OS.syncNavLayout();
      }
    }

    if (els.modalFacetStrip) {
      for (const pill of els.modalFacetStrip.querySelectorAll('[data-modal-category]')) {
        pill.setAttribute('aria-pressed', String(pill.dataset.modalCategory === state.category));
      }
      for (const pill of els.modalFacetStrip.querySelectorAll('[data-modal-status]')) {
        pill.setAttribute('aria-pressed', String(pill.dataset.modalStatus === state.status));
      }
    }

    syncNavCurrentState();
  }

  function syncModalActiveDescendant(filtered) {
    if (!els.modalInput) return;
    const activeItem = filtered[state.modalActiveIndex];
    if (activeItem) {
      els.modalInput.setAttribute('aria-activedescendant', `modal-hit-${activeItem.id}`);
    } else {
      els.modalInput.removeAttribute('aria-activedescendant');
    }
  }

  function renderModalResults(filtered, tokens) {
    if (!els.modalResults) return;
    if (state.modalActiveIndex >= filtered.length) {
      state.modalActiveIndex = Math.max(0, filtered.length - 1);
    }

    els.modalResults.replaceChildren(
      ...filtered.map((item, idx) => buildModalResultItem(item, idx, tokens))
    );

    const hasResults = filtered.length > 0;
    els.modalResults.hidden = !hasResults;
    if (els.modalEmpty) els.modalEmpty.hidden = hasResults;
    if (els.modalInput) {
      els.modalInput.setAttribute('aria-expanded', String(hasResults));
    }
    syncModalActiveDescendant(filtered);

    const sum = filtered.reduce(
      (acc, item) => (typeof item.price_usd === 'number' ? acc + item.price_usd : acc),
      0
    );
    if (els.modalStatus) {
      els.modalStatus.textContent = hasResults
        ? `${filtered.length} of ${state.items.length} · ${formatUsd(sum)} known`
        : '0 matches';
    }
  }

  function updateAllViews(skipUrlSync = false) {
    syncControlStates();
    if (!skipUrlSync) {
      syncUrlFromState();
    }

    const tokens = tokenizeQuery(state.query);
    const filtered = getFilteredItems();

    els.list.dataset.view = state.viewMode;
    els.list.replaceChildren(...filtered.map((item, idx) => buildCatalogEntry(item, idx, tokens)));

    const hasResults = filtered.length > 0;
    els.list.hidden = !hasResults;
    els.emptyState.hidden = hasResults;

    if (!hasResults && els.emptyStateMessage) {
      els.emptyStateMessage.textContent = state.query.trim()
        ? `No catalog records match “${state.query.trim()}” under the active filters.`
        : 'No catalog records match the active filter combination.';
    }

    const filteredSum = filtered.reduce(
      (acc, item) => (typeof item.price_usd === 'number' ? acc + item.price_usd : acc),
      0
    );

    if (filtered.length === state.items.length) {
      els.resultsSummary.textContent = `Showing all ${state.items.length} records`;
    } else {
      els.resultsSummary.textContent = `Showing ${filtered.length} of ${state.items.length} · ${formatUsd(filteredSum)} known`;
    }

    if (els.searchDialog && els.searchDialog.open) {
      renderModalResults(filtered, tokens);
    }
  }

  function syncPressedButtons(container, attrName, activeValue) {
    if (!container) return;
    for (const btn of container.querySelectorAll('[aria-pressed]')) {
      btn.setAttribute('aria-pressed', String(btn.dataset[attrName] === activeValue));
    }
  }

  function syncSortButtons() {
    for (const btn of document.querySelectorAll('.sort-btn')) {
      const field = btn.dataset.sort;
      const baseLabel = SORT_LABELS[field] || field;
      if (state.sortField === field) {
        btn.setAttribute('aria-pressed', 'true');
        btn.textContent = `${baseLabel} ${state.sortDir === 'asc' ? '↑' : '↓'}`;
      } else {
        btn.setAttribute('aria-pressed', 'false');
        btn.textContent = baseLabel;
      }
    }
  }

  function enableArrowKeyNavigation(strip) {
    if (!strip) return;
    strip.addEventListener('keydown', (event) => {
      if (
        event.key !== 'ArrowRight' &&
        event.key !== 'ArrowLeft' &&
        event.key !== 'Home' &&
        event.key !== 'End'
      ) {
        return;
      }
      const buttons = [...strip.querySelectorAll('.filter-tab')];
      const idx = buttons.indexOf(document.activeElement);
      if (idx === -1) return;

      event.preventDefault();
      let nextIdx = idx;
      if (event.key === 'ArrowRight') nextIdx = (idx + 1) % buttons.length;
      if (event.key === 'ArrowLeft') nextIdx = (idx - 1 + buttons.length) % buttons.length;
      if (event.key === 'Home') nextIdx = 0;
      if (event.key === 'End') nextIdx = buttons.length - 1;

      buttons[nextIdx].focus();
      buttons[nextIdx].click();
    });
  }

  function spotlightCatalogItem(itemId) {
    const row = document.getElementById(`item-${itemId}`);
    if (!row) return;
    const prefersReduced =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    row.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth', block: 'center' });
    row.classList.add('is-spotlighted');
    const focusTarget = row.querySelector('.entry-title-link, .entry-media');
    if (focusTarget) {
      focusTarget.focus({ preventScroll: true });
    }
    window.setTimeout(() => {
      row.classList.remove('is-spotlighted');
    }, 1400);
  }

  function resetAllFilters() {
    state.category = 'all';
    state.status = 'all';
    state.query = '';
    state.modalActiveIndex = 0;
    updateAllViews();
  }

  function updateModalActiveHighlight(items) {
    if (!els.modalResults || items.length === 0) return;
    const rows = [...els.modalResults.querySelectorAll('.search-result-item')];
    rows.forEach((row, idx) => {
      const isActive = idx === state.modalActiveIndex;
      row.dataset.active = String(isActive);
      row.setAttribute('aria-selected', String(isActive));
      if (isActive) {
        row.scrollIntoView({ block: 'nearest' });
      }
    });
    syncModalActiveDescendant(items);
  }

  function ensureModalPopulated() {
    const tokens = tokenizeQuery(state.query);
    const filtered = getFilteredItems();
    renderModalResults(filtered, tokens);
  }

  function openSearchDialog() {
    ensureModalPopulated();
    if (window.__OS && typeof window.__OS.openSearchModal === 'function') {
      window.__OS.openSearchModal();
    } else if (els.searchDialog && !els.searchDialog.open) {
      els.searchDialog.showModal();
    }
  }

  function bindEvents() {
    if (els.searchTrigger) {
      els.searchTrigger.addEventListener('click', ensureModalPopulated);
    }

    window.addEventListener('popstate', () => {
      hydrateStateFromUrl();
      validateHydratedFilters(state.items);
      state.modalActiveIndex = 0;
      updateAllViews(true);
    });

    els.categoryTabs.addEventListener('click', (event) => {
      const btn = event.target.closest('.filter-tab');
      if (!btn) return;
      state.category = btn.dataset.category;
      state.modalActiveIndex = 0;
      btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      updateAllViews();
    });

    els.statusTabs.addEventListener('click', (event) => {
      const btn = event.target.closest('.filter-tab');
      if (!btn) return;
      state.status = btn.dataset.status;
      state.modalActiveIndex = 0;
      btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      updateAllViews();
    });

    enableArrowKeyNavigation(els.categoryTabs);
    enableArrowKeyNavigation(els.statusTabs);

    // Primary Masthead Navigation category switching
    if (els.siteMenu) {
      els.siteMenu.addEventListener('click', (event) => {
        const link = event.target.closest('a[data-nav-category]');
        if (!link) return;
        state.category = link.dataset.navCategory;
        state.colophonInView = false;
        state.modalActiveIndex = 0;
        updateAllViews();
      });
    }

    // Structured Footer category, status, search, and theme action links
    if (els.colophon) {
      els.colophon.addEventListener('click', (event) => {
        const link = event.target.closest('a');
        if (!link) return;

        if (link.dataset.footerCategory) {
          state.category = link.dataset.footerCategory;
          state.status = 'all';
          state.colophonInView = false;
          updateAllViews();
          return;
        }

        if (link.dataset.footerStatus) {
          state.status = link.dataset.footerStatus;
          state.category = 'all';
          state.colophonInView = false;
          updateAllViews();
          return;
        }

        if (link.dataset.footerAction === 'open-search') {
          event.preventDefault();
          openSearchDialog();
          return;
        }

        if (link.dataset.footerAction === 'toggle-theme') {
          event.preventDefault();
          if (window.__OS && typeof window.__OS.toggleTheme === 'function') {
            window.__OS.toggleTheme();
          }
        }
      });
    }

    // Inline filter input & clear button
    els.queryInput.addEventListener('input', () => {
      state.query = els.queryInput.value;
      state.modalActiveIndex = 0;
      updateAllViews();
    });

    if (els.inlineClearBtn) {
      els.inlineClearBtn.addEventListener('click', () => {
        state.query = '';
        state.modalActiveIndex = 0;
        updateAllViews();
        els.queryInput.focus();
      });
    }

    // Modal search input, clear button, facets, results & keyboard navigation
    if (els.modalInput) {
      els.modalInput.addEventListener('input', () => {
        state.query = els.modalInput.value;
        state.modalActiveIndex = 0;
        updateAllViews();
      });

      els.modalInput.addEventListener('keydown', (event) => {
        if (event.isComposing || event.keyCode === 229) return;
        const filtered = getFilteredItems();
        if (filtered.length === 0) return;

        if (event.key === 'ArrowDown') {
          event.preventDefault();
          state.modalActiveIndex = (state.modalActiveIndex + 1) % filtered.length;
          updateModalActiveHighlight(filtered);
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          state.modalActiveIndex = (state.modalActiveIndex - 1 + filtered.length) % filtered.length;
          updateModalActiveHighlight(filtered);
        } else if (event.key === 'Enter') {
          event.preventDefault();
          const chosen = filtered[state.modalActiveIndex] || filtered[0];
          if (!chosen) return;
          const externalUrl = safeHttpUrl(chosen.url);
          if ((event.metaKey || event.ctrlKey) && externalUrl) {
            window.open(externalUrl, '_blank', 'noopener,noreferrer');
          } else {
            if (els.searchDialog) els.searchDialog.close('select');
            spotlightCatalogItem(chosen.id);
          }
        }
      });
    }

    if (els.modalClearBtn) {
      els.modalClearBtn.addEventListener('click', () => {
        state.query = '';
        state.modalActiveIndex = 0;
        updateAllViews();
        if (els.modalInput) els.modalInput.focus();
      });
    }

    if (els.modalFacetStrip) {
      els.modalFacetStrip.addEventListener('click', (event) => {
        const catBtn = event.target.closest('[data-modal-category]');
        if (catBtn) {
          state.category = catBtn.dataset.modalCategory;
          state.modalActiveIndex = 0;
          updateAllViews();
          if (els.modalInput) els.modalInput.focus();
          return;
        }
        const stBtn = event.target.closest('[data-modal-status]');
        if (stBtn) {
          const clickedStatus = stBtn.dataset.modalStatus;
          state.status = state.status === clickedStatus ? 'all' : clickedStatus;
          state.modalActiveIndex = 0;
          updateAllViews();
          if (els.modalInput) els.modalInput.focus();
        }
      });
    }

    if (els.modalResults) {
      els.modalResults.addEventListener('click', (event) => {
        const btn = event.target.closest('.search-result-btn');
        if (!btn) return;
        const itemId = btn.dataset.itemId;
        if (els.searchDialog) els.searchDialog.close('select');
        spotlightCatalogItem(itemId);
      });
    }

    if (els.modalResetBtn) {
      els.modalResetBtn.addEventListener('click', () => {
        resetAllFilters();
        if (els.modalInput) els.modalInput.focus();
      });
    }

    if (els.searchDialog) {
      els.searchDialog.addEventListener('close', () => {
        els.searchDialog.returnValue = '';
      });
    }

    // Global keyboard shortcuts: ⌘K / Ctrl+K opens/closes modal; "/" opens modal outside text fields
    document.addEventListener('keydown', (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (els.searchDialog && els.searchDialog.open) {
          els.searchDialog.close();
        } else {
          openSearchDialog();
        }
        return;
      }

      if (
        event.key === '/' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !(els.searchDialog && els.searchDialog.open)
      ) {
        const active = document.activeElement;
        const tag = active ? active.tagName : '';
        const isEditable =
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          (active && active.isContentEditable);
        if (!isEditable) {
          event.preventDefault();
          openSearchDialog();
        }
      }
    });

    document.querySelectorAll('.sort-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const field = btn.dataset.sort;
        if (state.sortField === field) {
          state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
        } else {
          state.sortField = field;
          state.sortDir = field === 'price_usd' ? 'desc' : 'asc';
        }
        updateAllViews();
      });
    });

    document.querySelectorAll('.view-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (state.viewMode === btn.dataset.view) return;
        state.viewMode = btn.dataset.view;
        updateAllViews();
      });
    });

    els.resetBtn.addEventListener('click', resetAllFilters);

    // Highlight Colophon nav link when scrolled into the footer
    if ('IntersectionObserver' in window && els.colophon) {
      const colophonObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            state.colophonInView = entry.isIntersecting;
          }
          syncNavCurrentState();
        },
        { threshold: 0.35 }
      );
      colophonObserver.observe(els.colophon);
    }
  }

  async function init() {
    hydrateStateFromUrl();
    bindEvents();

    try {
      const response = await fetch(DATA_URL, { headers: { Accept: 'application/json' } });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`);
      }
      const catalog = await response.json();
      if (!catalog || !Array.isArray(catalog.items)) {
        throw new Error('Malformed catalog payload');
      }

      state.items = catalog.items;
      validateHydratedFilters(state.items);

      const sheetLabel = catalog.sheet || 'OnStandby';
      const syncedDate = formatSyncedAt(catalog.synced_at);

      els.metaSheet.textContent = sheetLabel;
      els.metaSynced.textContent = syncedDate;
      if (els.footerMetaSheet) els.footerMetaSheet.textContent = sheetLabel;
      if (els.footerMetaSynced) els.footerMetaSynced.textContent = syncedDate;

      const sourceUrl = safeHttpUrl(catalog.source);
      if (sourceUrl) {
        const heroLink = document.createElement('a');
        heroLink.href = sourceUrl;
        heroLink.target = '_blank';
        heroLink.rel = 'noopener noreferrer';
        heroLink.className = 'masthead-link';
        heroLink.textContent = sheetLabel;
        els.metaSheet.replaceChildren(heroLink);

        if (els.footerSheetLink) {
          els.footerSheetLink.href = sourceUrl;
        }
      }

      ensureDynamicTabs(state.items);
      renderScorecard(state.items);
      renderBrandAttributionList(state.items);
      updateFilterCounts(state.items);
      updateAllViews(true);
    } catch (err) {
      els.list.hidden = true;
      els.resultsSummary.textContent = 'Catalog unavailable';
      els.errorMessage.textContent = `Unable to load ./data/onstandby.json (${err.message}).`;
      els.errorState.hidden = false;
    }
  }

  init();
})();
