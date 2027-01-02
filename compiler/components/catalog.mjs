import { escapeHtml } from '../utils.mjs';
import { computeCostBreakdown } from '../catalog-model.mjs';

function renderArchitecturalFallback(item) {
  return `<div class="well-fallback" aria-hidden="true">
                <span class="well-fallback-monogram">${escapeHtml(item.monogram)}</span>
                <span class="well-fallback-meta">${escapeHtml(item.brand)} · ${escapeHtml(item.categoryShort)}</span>
              </div>`;
}

function buildMediaStageMarkup(item, { priorityAttrs = '', defaultWidth = 960, defaultHeight = 720 } = {}) {
  const frame = item.imageFrame || {
    mode: item.isPackshot ? 'packshot' : 'alpha',
    blend: item.isPackshot ? 'multiply' : 'normal',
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

  const hasNonWhiteBackdrop = Boolean(item.imageBackdrop && item.imageBackdrop !== 'white' && !frame.hasLevels);
  const stageClasses = ['object-media-stage'];
  if (frame.mode === 'mat') {
    stageClasses.push('object-media-stage--mat');
  }
  if ((frame.blend === 'multiply' || item.imageBackdrop === 'white') && !hasNonWhiteBackdrop) {
    stageClasses.push('object-media-stage--blend-multiply');
  }

  const imgClasses = ['object-img'];
  if (frame.mode === 'cutout') {
    imgClasses.push('object-img--cutout');
  } else if (frame.mode === 'mat') {
    imgClasses.push('object-img--mat');
  } else if (frame.mode === 'alpha') {
    imgClasses.push('object-img--alpha');
  } else {
    imgClasses.push('object-img--packshot');
  }
  if (frame.hasLevels) {
    imgClasses.push('object-img--levels');
  }
  if (frame.featherBottom > 0) {
    imgClasses.push('object-img--feathered');
  }
  if (item.imageBackdrop && !frame.hasLevels) {
    imgClasses.push(`object-img--backdrop-${item.imageBackdrop}`);
  }

  const styleParts = [];
  if (item.imageFocus?.position) {
    styleParts.push(`--img-pos:${item.imageFocus.position}`);
  }
  if (item.imageFocus?.shiftX) {
    styleParts.push(`--img-shift-x:${item.imageFocus.shiftX}%`);
  }
  if (item.imageFocus?.shiftY) {
    styleParts.push(`--img-shift-y:${item.imageFocus.shiftY}%`);
  }
  if (frame.inset) {
    styleParts.push(`--os-inset:${frame.inset}`);
  }
  if (frame.radius > 0) {
    styleParts.push(`--os-radius:${frame.radius}px`);
  }
  if (frame.zoom && frame.zoom !== 1) {
    styleParts.push(`--os-zoom:${frame.zoom}`);
  }
  if (frame.tx) {
    styleParts.push(`--os-tx:${frame.tx}%`);
  }
  if (frame.ty) {
    styleParts.push(`--os-ty:${frame.ty}%`);
  }
  if (frame.contrast !== null) {
    styleParts.push(`--os-contrast:${frame.contrast}`);
  }
  if (frame.brightness !== null) {
    styleParts.push(`--os-brightness:${frame.brightness}`);
  }
  if (frame.featherBottom > 0) {
    styleParts.push(`--os-feather-start:${frame.insetBottom + frame.featherBottom}%`);
    styleParts.push(`--os-feather-end:${frame.insetBottom}%`);
  }

  const styleAttr = styleParts.length > 0 ? ` style="${escapeHtml(styleParts.join(';'))}"` : '';
  const sizeAttrs = frame.mode === 'cutout' ? '' : ` width="${defaultWidth}" height="${defaultHeight}"`;
  const altText = `${item.fullTitle} by ${item.brand}`;

  return `<span class="${escapeHtml(stageClasses.join(' '))}"><img class="${escapeHtml(imgClasses.join(' '))}" src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(altText)}"${sizeAttrs} referrerpolicy="no-referrer" decoding="async"${priorityAttrs}${styleAttr}></span>`;
}

function renderObjectCard(item, visibleHeroIndex) {
  const wellClasses = ['object-well'];
  if (!item.imageUrl) {
    wellClasses.push('object-well--fallback');
  } else if (item.isPackshot) {
    wellClasses.push('object-well--packshot');
  } else {
    wellClasses.push('object-well--lifestyle');
  }

  let mediaMarkup = '';
  if (item.imageUrl) {
    const isPriority = !item.isAccessory && visibleHeroIndex >= 0 && visibleHeroIndex < 2;
    const priorityAttrs = isPriority ? ' fetchpriority="high"' : ' loading="lazy"';
    mediaMarkup = buildMediaStageMarkup(item, { priorityAttrs });
  } else {
    mediaMarkup = renderArchitecturalFallback(item);
  }

  const rotationBadge = item.isInRotation
    ? `\n              <span class="rotation-badge"><span class="status-led" aria-hidden="true"></span>In Rotation</span>`
    : '';

  const priceHtml = item.displayPrice
    ? `\n                <span class="object-price">${escapeHtml(item.displayPrice)}</span>`
    : '';

  const domainHtml =
    item.outboundUrl && item.outboundDomain
      ? `\n                <a class="object-domain-link" href="${escapeHtml(item.outboundUrl)}" target="_blank" rel="noopener noreferrer" aria-label="Open ${escapeHtml(item.fullTitle)} on ${escapeHtml(item.outboundDomain)}">${escapeHtml(item.outboundDomain)} <span aria-hidden="true">↗</span></a>`
      : '';

  const hiddenAttr = item.isAccessory ? ' hidden' : '';

  return `          <li class="object-grid-item" id="${escapeHtml(item.osId)}" data-os-id="${escapeHtml(item.osId)}" data-legacy-id="${escapeHtml(item.legacyId)}" data-category="${escapeHtml(item.categorySlug)}" data-status="${escapeHtml(item.statusSlug)}" data-accessory="${item.isAccessory ? 'true' : 'false'}"${hiddenAttr}>
            <article class="object-card">
              <div class="${escapeHtml(wellClasses.join(' '))}">${rotationBadge}
                ${mediaMarkup}
              </div>
              <div class="object-caption">
                <div class="object-row-primary">
                  <h2 class="object-title">
                    <button type="button" class="object-card-trigger" data-inspect-id="${escapeHtml(item.osId)}" aria-haspopup="dialog">${escapeHtml(item.displayTitle)}</button>
                  </h2>${priceHtml}
                </div>
                <div class="object-row-secondary">
                  <span class="object-brand">${escapeHtml(item.brand)}</span>${domainHtml}
                </div>
              </div>
            </article>
          </li>`;
}

export function createCatalogComponents({ siteData, catalogItems = [] }) {
  return {
    hero(attrs) {
      const title = attrs.title || siteData.hero?.title || siteData.site.name;
      const subtitle =
        attrs.subtitle ||
        siteData.hero?.subtitle ||
        'Hardware, audio gear, and home objects on my radar or in daily rotation.';

      return `    <section class="gallery-hero" aria-label="Introduction">
      <div class="frame gallery-hero-inner">
        <h1 class="gallery-title">${escapeHtml(title)}</h1>
        <p class="gallery-subtitle">${escapeHtml(subtitle)}</p>
      </div>
    </section>`;
    },

    gallery() {
      const { categories = [], statuses = [] } = siteData;
      const heroItems = catalogItems.filter((item) => !item.isAccessory);
      const accessoryCount = catalogItems.length - heroItems.length;

      const catCount = (slug) =>
        slug === 'all' ? heroItems.length : heroItems.filter((item) => item.categorySlug === slug).length;

      const statusCount = (slug) =>
        slug === 'all' ? heroItems.length : heroItems.filter((item) => item.statusSlug === slug).length;

      const catPillsHtml = categories
        .map(
          (cat, i) => `            <button type="button" class="filter-pill" data-category="${escapeHtml(cat.slug)}" data-value="${escapeHtml(cat.slug)}" id="${escapeHtml(cat.id)}"${i === 0 ? ' data-state="on"' : ''} aria-pressed="${i === 0 ? 'true' : 'false'}">
              <span>${escapeHtml(cat.label)}</span>
              <span class="pill-count" data-count-for="cat:${escapeHtml(cat.slug)}">${catCount(cat.slug)}</span>
            </button>`
        )
        .join('\n');

      const statusPillsHtml = statuses
        .map(
          (st, i) => `            <button type="button" class="filter-pill" data-status="${escapeHtml(st.slug)}" data-value="${escapeHtml(st.slug)}" id="${escapeHtml(st.id)}"${i === 0 ? ' data-state="on"' : ''} aria-pressed="${i === 0 ? 'true' : 'false'}">
              <span>${escapeHtml(st.label)}</span>
              <span class="pill-count" data-count-for="status:${escapeHtml(st.slug)}">${statusCount(st.slug)}</span>
            </button>`
        )
        .join('\n');

      const initialBreakdown = computeCostBreakdown(catalogItems, {
        category: 'all',
        status: 'all',
        showAccessories: false,
      });

      const costCellsHtml = initialBreakdown
        .map((cell, idx) => {
          const ledHtml = cell.led ? `<span class="status-led" aria-hidden="true"></span>` : '';
          return `          <div class="cost-cell" data-cost-cell="${idx}">
            <dt class="cost-label" data-cost-label="${idx}">${ledHtml}<span>${escapeHtml(cell.label)}</span></dt>
            <dd class="cost-value" data-cost-value="${idx}">${escapeHtml(cell.value)}</dd>
            <dd class="cost-meta" data-cost-meta="${idx}">${escapeHtml(cell.meta)}</dd>
          </div>`;
        })
        .join('\n');

      let visibleHeroIdx = 0;
      const cardsHtml = catalogItems
        .map((item) => {
          const idx = item.isAccessory ? -1 : visibleHeroIdx++;
          return renderObjectCard(item, idx);
        })
        .join('\n');

      const accessoryToggleHtml =
        accessoryCount > 0
          ? `          <button type="button" class="accessory-toggle" id="accessory-toggle" aria-pressed="false">
            <span class="accessory-toggle-label">Show cabling &amp; accessories</span>
            <span class="pill-count" id="accessory-count">+${accessoryCount}</span>
          </button>`
          : '';

      const embeddedJson = JSON.stringify(catalogItems).replace(/</g, '\\u003c');

      return `    <section class="gallery-section" id="catalog" aria-label="Object gallery">
      <div class="frame">
        <search class="gallery-controls" aria-label="Filter objects">
          <div class="filter-strip" id="category-tabs" data-opal="toggle-group" data-mode="pressed" role="group" aria-label="Category filter">
${catPillsHtml}
          </div>

          <span class="controls-sep" aria-hidden="true"></span>

          <div class="filter-strip" id="status-tabs" data-opal="toggle-group" data-mode="pressed" role="group" aria-label="Status filter">
${statusPillsHtml}
          </div>

${accessoryToggleHtml}
        </search>

        <dl class="cost-strip" id="cost-breakdown" aria-label="Cost breakdown" hidden aria-hidden="true">
${costCellsHtml}
        </dl>

        <ul class="object-grid" id="catalog-list" aria-label="OnStandby objects">
${cardsHtml}
        </ul>

        <div class="empty-state" id="empty-state" hidden>
          <p class="empty-state-text" id="empty-state-message">No objects match the active filters.</p>
          <button type="button" class="reset-btn" id="reset-filters-btn">Show all objects</button>
        </div>

        <script id="onstandby-data" type="application/json">${embeddedJson}</script>
      </div>
    </section>`;
    },
  };
}
