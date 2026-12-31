import { escapeHtml } from '../utils.mjs';

function renderMasthead(siteData) {
  const { site } = siteData;

  return `  <div class="nav-blur-stack" aria-hidden="true"></div>

  <header class="site-header" id="site-header">
    <div class="frame header-inner">
      <div class="mast-brand">
        <a class="brand-link" href="#top" id="mast-brand-link">
          <span class="brand-wordmark">${escapeHtml(site.name)}</span>
        </a>
      </div>

      <div class="mast-actions">
        <button
          class="search-trigger"
          id="search-trigger"
          type="button"
          data-opal-open="search-dialog"
          aria-label="Search OnStandby objects"
          title="Search objects (⌘K or /)"
        >
          <svg class="search-trigger-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="7" cy="7" r="4.5" stroke="currentColor" stroke-width="1.35"/>
            <path d="M10.5 10.5L13.75 13.75" stroke="currentColor" stroke-width="1.35" stroke-linecap="square"/>
          </svg>
          <kbd class="shortcut-kbd" id="search-shortcut-kbd" aria-hidden="true">⌘K</kbd>
        </button>

        <button
          class="theme-toggle"
          id="theme-toggle"
          type="button"
          data-opal="theme-toggle"
          data-light="paper"
          data-dark="ink"
          aria-label="Switch between Ink and Paper themes"
          title="Switch between Ink and Paper themes"
        >
          <span class="theme-opt theme-opt--ink" aria-hidden="true">
            <svg class="theme-icon" viewBox="0 0 16 16" fill="none">
              <circle cx="8" cy="8" r="4.5" fill="currentColor" stroke="currentColor" stroke-width="1.3"/>
            </svg>
          </span>
          <span class="theme-opt theme-opt--paper" aria-hidden="true">
            <svg class="theme-icon" viewBox="0 0 16 16" fill="none">
              <circle cx="8" cy="8" r="4.5" stroke="currentColor" stroke-width="1.3"/>
            </svg>
          </span>
        </button>
      </div>
    </div>
  </header>`;
}

function renderSearchDialog(siteData) {
  const { categories = [], statuses = [] } = siteData;

  const catPills = categories
    .map(
      (c, i) =>
        `<button type="button" class="dialog-facet" data-modal-category="${escapeHtml(c.slug)}" aria-pressed="${i === 0 ? 'true' : 'false'}">${escapeHtml(c.label)}</button>`
    )
    .join('\n          ');

  const statusPills = statuses
    .filter((s) => s.slug !== 'all')
    .map(
      (s) =>
        `<button type="button" class="dialog-facet" data-modal-status="${escapeHtml(s.slug)}" aria-pressed="false">${escapeHtml(s.label)}</button>`
    )
    .join('\n          ');

  return `  <dialog id="search-dialog" class="search-dialog" data-opal="dialog" closedby="any" aria-labelledby="search-dialog-title">
    <div class="search-dialog-shell">
      <div class="search-dialog-head">
        <h2 id="search-dialog-title" class="visually-hidden">Search OnStandby objects</h2>
        <label for="modal-search-input" class="search-dialog-icon-wrap">
          <span class="visually-hidden">Search query</span>
          <svg class="search-dialog-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="7" cy="7" r="4.75" stroke="currentColor" stroke-width="1.4"/>
            <path d="M10.75 10.75L14 14" stroke="currentColor" stroke-width="1.4" stroke-linecap="square"/>
          </svg>
        </label>
        <input
          type="search"
          id="modal-search-input"
          class="search-dialog-input"
          role="combobox"
          aria-expanded="true"
          aria-controls="modal-search-results"
          aria-autocomplete="list"
          placeholder="Search KEF, keyboard, aluminum..."
          autocomplete="off"
          spellcheck="false"
          autofocus
        >
        <button type="button" class="search-clear-btn" id="modal-search-clear" aria-label="Clear search query" hidden>Clear</button>
        <form method="dialog" class="search-close-form">
          <button type="submit" class="dialog-close-btn" id="search-dialog-close" value="close" aria-label="Close search dialog">
            <span aria-hidden="true">ESC</span>
          </button>
        </form>
      </div>

      <div class="search-dialog-facets" role="group" aria-label="Filter search results">
        <div class="facet-strip" id="modal-facet-strip">
          ${catPills}
          <span class="facet-divider" aria-hidden="true"></span>
          ${statusPills}
        </div>
      </div>

      <div class="search-dialog-body" id="modal-results-scroll">
        <ul class="search-results-list" id="modal-search-results" role="listbox" aria-label="Matching objects"></ul>
        <div class="search-empty-state" id="modal-search-empty" hidden>
          <p class="search-empty-title">No matching objects</p>
          <p class="search-empty-sub">Try searching KEF, keyboard, aluminum, or walnut.</p>
          <button type="button" class="reset-btn" id="modal-reset-btn">Reset search</button>
        </div>
      </div>

      <div class="search-dialog-foot">
        <div class="search-kbd-legend" aria-hidden="true">
          <span><kbd>↑</kbd><kbd>↓</kbd> Navigate</span>
          <span><kbd>↵</kbd> Inspect</span>
          <span><kbd>ESC</kbd> Close</span>
        </div>
        <div class="search-dialog-status" id="modal-search-status" aria-live="polite">Ready</div>
      </div>
    </div>
  </dialog>`;
}

function renderInspectDialog() {
  return `  <dialog id="inspect-dialog" class="inspect-drawer" data-opal="dialog" closedby="any" aria-labelledby="inspect-title">
    <div class="inspect-shell">
      <div class="inspect-head">
        <div class="inspect-head-meta">
          <span class="inspect-category" id="inspect-category"></span>
          <span class="inspect-status" id="inspect-status" hidden>
            <span class="status-led" aria-hidden="true"></span>
            <span id="inspect-status-label">In Rotation</span>
          </span>
        </div>
        <form method="dialog" class="inspect-close-form">
          <button type="submit" class="dialog-close-btn" id="inspect-close-btn" value="close" aria-label="Close object details" autofocus>
            <span aria-hidden="true">ESC</span>
          </button>
        </form>
      </div>

      <div class="inspect-body" id="inspect-body">
        <div class="inspect-well" id="inspect-well"></div>

        <div class="inspect-summary">
          <div class="inspect-title-row">
            <h2 class="inspect-title" id="inspect-title">Object details</h2>
            <span class="inspect-price" id="inspect-price" hidden></span>
          </div>
          <p class="inspect-brand" id="inspect-brand"></p>
        </div>

        <div class="inspect-section" id="inspect-specs-section" hidden>
          <h3 class="inspect-section-label">Specifications</h3>
          <ul class="spec-pill-list" id="inspect-specs-list"></ul>
        </div>

        <div class="inspect-section" id="inspect-notes-section" hidden>
          <h3 class="inspect-section-label">Notes</h3>
          <p class="inspect-notes" id="inspect-notes"></p>
        </div>

        <div class="inspect-section" id="inspect-related-section" hidden>
          <h3 class="inspect-section-label">Paired With</h3>
          <ul class="related-list" id="inspect-related-list"></ul>
        </div>
      </div>

      <div class="inspect-foot" id="inspect-foot" hidden>
        <a class="inspect-outbound-btn" id="inspect-outbound-link" href="#" target="_blank" rel="noopener noreferrer">
          <span id="inspect-outbound-label"></span>
          <span aria-hidden="true">↗</span>
        </a>
      </div>
    </div>
  </dialog>`;
}

function renderFooter(siteData) {
  const { site } = siteData;

  return `  <footer class="colophon" id="colophon" aria-label="Colophon">
    <div class="frame colophon-inner">
      <p class="colophon-line">Curated by <a class="colophon-inline-link" href="${escapeHtml(site.authorUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(site.author)}</a>. Unsponsored. Product names and imagery belong to their respective makers.</p>
    </div>
  </footer>`;
}

export function createShellComponents({ siteData, cssHash, jsHashes, themeColors, opalHashes = {} }) {
  return {
    layout(attrs, slot) {
      const pageKey = attrs.page || 'index';
      const pageMeta = siteData.pages?.[pageKey] || siteData.pages.index;
      const { site } = siteData;
      const canonicalUrl = `${site.url.replace(/\/$/, '')}${pageMeta.url || '/'}`;

      const scriptTags = Object.keys(jsHashes || {})
        .map((name) => `  <script defer src="./scripts/${escapeHtml(name)}.js?v=${escapeHtml(jsHashes[name].hash)}"></script>`)
        .join('\n');

      const inkJsLiteral = JSON.stringify(themeColors.ink).replace(/</g, '\\u003c');
      const paperJsLiteral = JSON.stringify(themeColors.paper).replace(/</g, '\\u003c');

      const bodyHtml = `<body>
  <a class="skip-link" href="#main-content">Skip to gallery</a>

${renderMasthead(siteData)}

  <main id="main-content" class="page-main">
${slot.trim()}
  </main>

${renderSearchDialog(siteData)}

${renderInspectDialog()}

${renderFooter(siteData)}

${scriptTags}
</body>`;

      const opalNames = Object.keys(opalHashes || {}).sort();
      const opalImportMapHtml = opalNames.length > 0
        ? `\n  <script type="importmap">${JSON.stringify({
          imports: Object.fromEntries(
            opalNames.map((name) => [`./scripts/opal/${name}.js`, `./scripts/opal/${name}.js?v=${opalHashes[name]}`])
          ),
        }).replace(/</g, '\\u003c')}</script>`
        : '';
      const usedOpalNames = opalNames.filter((name) => (
        name === 'carousel-rail'
          ? /\bdata-carousel="rail"/.test(bodyHtml)
          : new RegExp(`\\bdata-opal="${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`).test(bodyHtml)
      ));
      const opalPreloadHtml = usedOpalNames
        .map((name) => `\n  <link rel="modulepreload" href="./scripts/opal/${escapeHtml(name)}.js?v=${escapeHtml(opalHashes[name])}">`)
        .join('');

      return `<!DOCTYPE html>
<!-- GENERATED BY build.mjs - edit src/ instead -->
<html lang="en" id="top">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="referrer" content="strict-origin-when-cross-origin">
  <meta name="color-scheme" content="light dark">
  <meta name="theme-color" content="${escapeHtml(themeColors.paper)}" data-ink="${escapeHtml(themeColors.ink)}" data-paper="${escapeHtml(themeColors.paper)}">
  <script>
    (function(){var s=null;try{s=localStorage.getItem('os-theme');}catch(e){}var m=document.querySelector('meta[name="color-scheme"]');var tc=document.querySelector('meta[name="theme-color"]');var sysDark=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches;var pol=(s==='ink'||s==='paper')?s:(sysDark?'ink':'paper');if(s==='ink'){if(m)m.setAttribute('content','dark');}else if(s==='paper'){if(m)m.setAttribute('content','light');}document.documentElement.setAttribute('data-theme',pol);if(tc)tc.setAttribute('content',pol==='ink'?(tc.getAttribute('data-ink')||${inkJsLiteral}):(tc.getAttribute('data-paper')||${paperJsLiteral}));})();
  </script>
  <title>${escapeHtml(pageMeta.title)}</title>
  <meta name="description" content="${escapeHtml(pageMeta.description)}">
  <meta name="author" content="${escapeHtml(site.author)}">
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="${escapeHtml(site.name)}">
  <meta property="og:title" content="${escapeHtml(pageMeta.title)}">
  <meta property="og:description" content="${escapeHtml(pageMeta.description)}">
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}">
  <meta name="twitter:card" content="summary">
  <meta name="twitter:title" content="${escapeHtml(pageMeta.title)}">
  <meta name="twitter:description" content="${escapeHtml(pageMeta.description)}">
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' fill='%23111110'/%3E%3Crect x='5' y='6' width='22' height='3' fill='%23f6f5f0'/%3E%3Crect x='5' y='14' width='14' height='2' fill='%23f6f5f0'/%3E%3Crect x='5' y='21' width='18' height='2' fill='%23f6f5f0'/%3E%3C/svg%3E">${opalImportMapHtml}${opalPreloadHtml}
  <link rel="stylesheet" href="./styles/main.css?v=${escapeHtml(cssHash)}">
</head>
${bodyHtml}
</html>
`;
    },
  };
}
