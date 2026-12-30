import { escapeHtml } from '../utils.mjs';

export function createCatalogComponents({ siteData }) {
  return {
    hero(attrs) {
      const kicker = attrs.kicker || '00 / Equipment & Procurement Ledger';
      const title = attrs.title || siteData.site.name;
      const subtitle =
        attrs.subtitle ||
        'Canonical inventory and technical specification index for studio desk hardware, Hi-Fi audio chain components, and architectural fixtures.';

      return `    <section class="ledger-hero" aria-label="Ledger overview">
      <div class="frame">
        <div class="ledger-hero-grid grid-12">
          <div class="ledger-hero-copy">
            <p class="t-eyebrow ledger-hero-kicker">${escapeHtml(kicker)}</p>
            <h1 class="ledger-hero-title">${escapeHtml(title)}</h1>
            <p class="ledger-hero-subtitle">${escapeHtml(subtitle)}</p>
          </div>

          <dl class="ledger-hero-meta">
            <div>
              <dt>Source Sheet</dt>
              <dd id="meta-sheet">OnStandby</dd>
            </div>
            <div>
              <dt>Last Synced</dt>
              <dd id="meta-synced">—</dd>
            </div>
            <div>
              <dt>Provenance</dt>
              <dd><a class="masthead-link" href="#attribution-notice">Sources &amp; Rights ↓</a></dd>
            </div>
          </dl>
        </div>
      </div>
    </section>`;
    },

    scorecard() {
      const cells = [
        { label: 'Total Items', id: 'score-total', noteId: '', note: 'Cataloged records' },
        { label: 'On Standby', id: 'score-open', noteId: '', note: 'Pending acquisition' },
        { label: 'In Rotation', id: 'score-owned', noteId: '', note: 'In studio / on order' },
        { label: 'Est. Standby Cost', id: 'score-open-cost', noteId: 'score-open-priced-note', note: 'Known standby prices' },
        { label: 'Total Known Cost', id: 'score-total-cost', noteId: 'score-total-priced-note', note: 'Across priced entries' },
      ];

      const cellsHtml = cells
        .map((c) => {
          const noteIdAttr = c.noteId ? ` id="${escapeHtml(c.noteId)}"` : '';
          return `          <div class="scorecard-cell">
            <span class="scorecard-label">${escapeHtml(c.label)}</span>
            <span class="scorecard-value" id="${escapeHtml(c.id)}">—</span>
            <span class="scorecard-note"${noteIdAttr}>${escapeHtml(c.note)}</span>
          </div>`;
        })
        .join('\n');

      return `    <section class="scorecard-band" id="scorecard" aria-label="Catalog summary scorecard">
      <div class="frame">
        <div class="scorecard">
${cellsHtml}
        </div>
      </div>
    </section>`;
    },

    controls() {
      const { categories = [], statuses = [] } = siteData;

      const catTabsHtml = categories
        .map(
          (cat, i) => `                <button type="button" class="filter-tab" data-category="${escapeHtml(cat.value)}" id="${escapeHtml(cat.id)}" aria-pressed="${i === 0 ? 'true' : 'false'}">
                  <span>${escapeHtml(cat.label)}</span>
                  <span class="filter-count" data-count-for="cat:${escapeHtml(cat.value)}"></span>
                </button>`
        )
        .join('\n');

      const statusTabsHtml = statuses
        .map(
          (st, i) => `                <button type="button" class="filter-tab" data-status="${escapeHtml(st.value)}" id="${escapeHtml(st.id)}" aria-pressed="${i === 0 ? 'true' : 'false'}">
                  <span>${escapeHtml(st.label)}</span>
                  <span class="filter-count" data-count-for="status:${escapeHtml(st.value)}"></span>
                </button>`
        )
        .join('\n');

      return `    <section class="catalog-section" id="catalog" aria-label="Catalog directory">
      <div class="frame">
        <search class="controls-bar" aria-label="Filter and search OnStandby catalog">
          <div class="controls-row-primary">
            <div class="filter-group">
              <span class="filter-group-label" id="category-filter-label">Category</span>
              <div class="tab-strip" id="category-tabs" role="group" aria-labelledby="category-filter-label">
${catTabsHtml}
              </div>
            </div>

            <div class="filter-group">
              <span class="filter-group-label" id="status-filter-label">Status</span>
              <div class="tab-strip" id="status-tabs" role="group" aria-labelledby="status-filter-label">
${statusTabsHtml}
              </div>
            </div>
          </div>

          <div class="controls-row-secondary">
            <div class="query-box">
              <label class="control-inline-label" for="catalog-query">Find</label>
              <div class="query-input-wrap">
                <input
                  type="search"
                  id="catalog-query"
                  class="query-input"
                  placeholder="Filter by brand, title, ID, or spec…"
                  autocomplete="off"
                  spellcheck="false"
                >
                <button type="button" class="inline-clear-btn" id="inline-query-clear" aria-label="Clear filter query" hidden>×</button>
                <kbd class="query-hint-kbd" id="inline-query-kbd" aria-hidden="true">/</kbd>
              </div>
            </div>

            <div class="toolbar-utilities">
              <div class="sort-controls" role="group" aria-labelledby="sort-group-label">
                <span class="control-inline-label" id="sort-group-label">Sort</span>
                <button type="button" class="utility-btn sort-btn" data-sort="id" id="sort-by-id" aria-pressed="true">ID ↑</button>
                <button type="button" class="utility-btn sort-btn" data-sort="price_usd" id="sort-by-price" aria-pressed="false">Price</button>
                <button type="button" class="utility-btn sort-btn" data-sort="title" id="sort-by-title" aria-pressed="false">Title</button>
              </div>

              <div class="view-controls" role="group" aria-labelledby="view-group-label">
                <span class="control-inline-label" id="view-group-label">Layout</span>
                <button type="button" class="utility-btn view-btn" data-view="list" id="view-mode-list" aria-pressed="true">List</button>
                <button type="button" class="utility-btn view-btn" data-view="grid" id="view-mode-grid" aria-pressed="false">Grid</button>
              </div>

              <div class="results-meta" id="results-summary" aria-live="polite">Loading catalog…</div>
            </div>
          </div>
        </search>

        <div class="catalog-feed">
          <ul class="catalog-list" id="catalog-list" data-view="list" aria-label="OnStandby catalog items"></ul>
        </div>

        <div class="ledger-status-box" id="empty-state" hidden>
          <p class="ledger-status-text" id="empty-state-message">No catalog records match the active filter combination.</p>
          <button type="button" class="reset-btn" id="reset-filters-btn">Reset Filters</button>
        </div>

        <div class="ledger-status-box ledger-error-box" id="error-state" role="alert" hidden>
          <p class="ledger-status-text" id="error-message">Unable to load catalog data from <code>./data/onstandby.json</code>.</p>
        </div>
      </div>
    </section>`;
    },
  };
}
