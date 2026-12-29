import { escapeHtml } from '../utils.mjs';

function renderMasthead(siteData) {
  const { site, nav = [] } = siteData;

  const navItemsHtml = nav
    .map((item, idx) => {
      const catAttr = item.category ? ` data-nav-category="${escapeHtml(item.category)}"` : '';
      const currentAttr = idx === 0 ? ' aria-current="true"' : '';
      return `<li><a href="${escapeHtml(item.href)}" id="nav-link-${escapeHtml(item.id)}"${catAttr}${currentAttr}>${escapeHtml(item.label)}</a></li>`;
    })
    .join('\n            ');

  return `  <div class="nav-blur-stack" aria-hidden="true"></div>

  <header class="site-header" id="site-header">
    <div class="frame grid-12 header-inner">
      <div class="mast-brand">
        <a class="brand-link" href="#top" id="mast-brand-link">
          <span class="brand-wordmark">${escapeHtml(site.name)}</span>
          <span class="brand-tag" aria-hidden="true">Ledger</span>
        </a>
      </div>

      <div class="mast-center">
        <nav class="site-nav" aria-label="Primary">
          <button
            class="menu-button"
            id="nav-menu-btn"
            type="button"
            popovertarget="site-menu"
            popovertargetaction="toggle"
            aria-controls="site-menu"
          >
            <svg class="menu-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M2 4.5h12M2 8h12M2 11.5h12" stroke="currentColor" stroke-width="1.4" stroke-linecap="square"/>
            </svg>
            <span>Index</span>
          </button>

          <ul id="site-menu" class="site-menu" popover="auto">
            ${navItemsHtml}
          </ul>
        </nav>
      </div>

      <div class="mast-actions">
        <button
          class="search-trigger"
          id="search-trigger"
          type="button"
          command="show-modal"
          commandfor="search-dialog"
          aria-label="Search OnStandby catalog"
          title="Search catalog (⌘K or /)"
        >
          <svg class="search-trigger-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="7" cy="7" r="4.5" stroke="currentColor" stroke-width="1.35"/>
            <path d="M10.5 10.5L13.75 13.75" stroke="currentColor" stroke-width="1.35" stroke-linecap="square"/>
          </svg>
          <span class="search-trigger-label" id="search-trigger-label">Search</span>
          <kbd class="shortcut-kbd" id="search-shortcut-kbd" aria-hidden="true">⌘K</kbd>
        </button>

        <button
          class="theme-toggle"
          id="theme-toggle"
          type="button"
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
        `<button type="button" class="dialog-facet" data-modal-category="${escapeHtml(c.value)}" aria-pressed="${i === 0 ? 'true' : 'false'}">${escapeHtml(c.label)}</button>`
    )
    .join('\n          ');

  const statusPills = statuses
    .filter((s) => s.value !== 'all')
    .map(
      (s) =>
        `<button type="button" class="dialog-facet" data-modal-status="${escapeHtml(s.value)}" aria-pressed="false">${escapeHtml(s.label)}</button>`
    )
    .join('\n          ');

  return `  <dialog id="search-dialog" class="search-dialog" closedby="any" aria-labelledby="search-dialog-title">
    <div class="search-dialog-shell">
      <div class="search-dialog-head">
        <h2 id="search-dialog-title" class="visually-hidden">Search OnStandby catalog</h2>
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
          placeholder="Search by brand, product, ID (ss-001), category, or spec…"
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

      <div class="search-dialog-facets" role="group" aria-label="Quick search filters">
        <span class="facet-eyebrow">Scope</span>
        <div class="facet-strip" id="modal-facet-strip">
          ${catPills}
          <span class="facet-divider" aria-hidden="true"></span>
          ${statusPills}
        </div>
      </div>

      <div class="search-dialog-body" id="modal-results-scroll">
        <ul class="search-results-list" id="modal-search-results" role="listbox" aria-label="Matching catalog records"></ul>
        <div class="search-empty-state" id="modal-search-empty" hidden>
          <p class="search-empty-title">No matching records found</p>
          <p class="search-empty-sub">Try searching a manufacturer, specification keyword, or item ID like <code>ss-006</code>.</p>
          <button type="button" class="reset-btn" id="modal-reset-btn">Reset Search Scope</button>
        </div>
      </div>

      <div class="search-dialog-foot">
        <div class="search-kbd-legend" aria-hidden="true">
          <span><kbd>↑</kbd><kbd>↓</kbd> Navigate</span>
          <span><kbd>↵</kbd> Jump to record</span>
          <span><kbd>ESC</kbd> Close</span>
        </div>
        <div class="search-dialog-status" id="modal-search-status" aria-live="polite">Ready</div>
      </div>
    </div>
  </dialog>`;
}

function renderFooter(siteData) {
  const { site, footer } = siteData;

  const columnsHtml = (footer.columns || [])
    .map((col) => {
      const linksHtml = (col.links || [])
        .map((link) => {
          const extAttrs = link.external ? ' target="_blank" rel="noopener noreferrer"' : '';
          const idAttr = link.id ? ` id="${escapeHtml(link.id)}"` : '';
          const catAttr = link.dataCategory ? ` data-footer-category="${escapeHtml(link.dataCategory)}"` : '';
          const statusAttr = link.dataStatus ? ` data-footer-status="${escapeHtml(link.dataStatus)}"` : '';
          const actionAttr = link.dataAction ? ` data-footer-action="${escapeHtml(link.dataAction)}"` : '';
          return `<li><a class="footer-link" href="${escapeHtml(link.href)}"${idAttr}${catAttr}${statusAttr}${actionAttr}${extAttrs}>${escapeHtml(link.label)}</a></li>`;
        })
        .join('\n              ');

      return `<div class="footer-nav-col">
            <h2 class="footer-col-heading">${escapeHtml(col.heading)}</h2>
            <ul class="footer-link-list">
              ${linksHtml}
            </ul>
          </div>`;
    })
    .join('\n          ');

  const disclosuresHtml = (footer.disclosures || [])
    .map((d) => {
      const bodyMarkup = d.bodyHtml ? d.bodyHtml : escapeHtml(d.body || '');
      return `<div class="attribution-block">
          <h3 class="attribution-heading"><span class="attribution-num">${escapeHtml(d.num)}</span>${escapeHtml(d.title)}</h3>
          <p>${bodyMarkup}</p>
        </div>`;
    })
    .join('\n        ');

  return `  <footer class="colophon" id="colophon" aria-label="Site directory, source provenance, and intellectual property notice">
    <div class="frame">
      <div class="footer-directory grid-12">
        <div class="footer-identity">
          <div class="footer-brand-row">
            <a class="footer-brand" href="#top">${escapeHtml(site.name)}</a>
            <span class="footer-tagline">${escapeHtml(site.tagline)}</span>
          </div>
          <p class="footer-summary">${escapeHtml(footer.summary)}</p>
          <dl class="footer-ledger-status">
            <div>
              <dt>Source</dt>
              <dd id="footer-meta-sheet">OnStandby</dd>
            </div>
            <div>
              <dt>Synced</dt>
              <dd id="footer-meta-synced">—</dd>
            </div>
            <div>
              <dt>Records</dt>
              <dd id="footer-meta-count">—</dd>
            </div>
          </dl>
        </div>

        <div class="footer-columns">
          ${columnsHtml}
        </div>
      </div>

      <div class="attribution-grid" id="attribution-notice">
        ${disclosuresHtml}
      </div>

      <div class="colophon-bar">
        <p class="colophon-copy">© ${escapeHtml(String(site.year))} <a class="colophon-inline-link" href="${escapeHtml(site.authorUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(site.author)}</a> · ${escapeHtml(site.name)}</p>
        <p class="colophon-pipeline">Pipeline: <code>OnStandby</code> → <code>Desk &amp; Tech</code> → <code>data/onstandby.json</code></p>
        <a class="footer-top-link" href="#top" id="footer-top-link">Top ↑</a>
      </div>
    </div>
  </footer>`;
}

export function createShellComponents({ siteData, cssHash, jsHashes, themeColors }) {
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

      return `<!DOCTYPE html>
<!-- GENERATED BY build.mjs — edit src/ instead -->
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
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' fill='%23111110'/%3E%3Crect x='5' y='6' width='22' height='3' fill='%23f6f5f0'/%3E%3Crect x='5' y='14' width='14' height='2' fill='%23f6f5f0'/%3E%3Crect x='5' y='21' width='18' height='2' fill='%23f6f5f0'/%3E%3C/svg%3E">
  <link rel="stylesheet" href="./styles/main.css?v=${escapeHtml(cssHash)}">
</head>
<body>
  <a class="skip-link" href="#main-content">Skip to main content</a>

${renderMasthead(siteData)}

  <main id="main-content" class="page-main">
${slot.trim()}
  </main>

${renderSearchDialog(siteData)}

${renderFooter(siteData)}

${scriptTags}
</body>
</html>
`;
    },
  };
}
