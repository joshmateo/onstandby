(function () {
  'use strict';

  // Conditional Popover polyfill for pre-2025 browsers (pinned version, ES5-safe feature check)
  if (typeof HTMLElement !== 'undefined' && !('popover' in HTMLElement.prototype)) {
    import('https://unpkg.com/@oddbird/popover-polyfill@0.6.0/dist/popover.min.js').catch(function () {});
  }

  var STORAGE_KEY = 'os-theme';
  var root = document.documentElement;
  var themeBtn = document.getElementById('theme-toggle');
  var colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');
  var themeColorMeta = document.querySelector('meta[name="theme-color"]');
  var darkMedia = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  var transitionTimer = null;

  function getSystemPolarity() {
    return darkMedia && darkMedia.matches ? 'ink' : 'paper';
  }

  function getStoredTheme() {
    try {
      var val = localStorage.getItem(STORAGE_KEY);
      return val === 'ink' || val === 'paper' ? val : null;
    } catch (_e) {
      return null;
    }
  }

  function getRenderedPolarity() {
    var stored = getStoredTheme();
    return stored || getSystemPolarity();
  }

  function applyThemeState(storedOverride, animate) {
    if (animate) {
      root.classList.add('theme-transitioning');
      if (transitionTimer) clearTimeout(transitionTimer);
      transitionTimer = setTimeout(function () {
        root.classList.remove('theme-transitioning');
        transitionTimer = null;
      }, 320);
    }

    var resolved = storedOverride || getSystemPolarity();
    root.setAttribute('data-theme', resolved);

    if (colorSchemeMeta) {
      if (storedOverride === 'ink') {
        colorSchemeMeta.setAttribute('content', 'dark');
      } else if (storedOverride === 'paper') {
        colorSchemeMeta.setAttribute('content', 'light');
      } else {
        colorSchemeMeta.setAttribute('content', 'light dark');
      }
    }

    if (themeColorMeta) {
      var hex =
        resolved === 'ink'
          ? themeColorMeta.getAttribute('data-ink') || '#111110'
          : themeColorMeta.getAttribute('data-paper') || '#f7f6f2';
      themeColorMeta.setAttribute('content', hex);
    }

    if (themeBtn) {
      var nextLabel = resolved === 'ink' ? 'Switch to Paper (light) theme' : 'Switch to Ink (dark) theme';
      themeBtn.setAttribute('aria-label', nextLabel);
      themeBtn.setAttribute('title', nextLabel);
    }
  }

  function toggleTheme() {
    var current = getRenderedPolarity();
    var target = current === 'ink' ? 'paper' : 'ink';
    var sys = getSystemPolarity();

    if (target === sys) {
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch (_e) {}
      applyThemeState(null, true);
    } else {
      try {
        localStorage.setItem(STORAGE_KEY, target);
      } catch (_e) {}
      applyThemeState(target, true);
    }
  }

  applyThemeState(getStoredTheme(), false);

  if (themeBtn) {
    themeBtn.addEventListener('click', toggleTheme);
  }

  if (darkMedia && darkMedia.addEventListener) {
    darkMedia.addEventListener('change', function () {
      if (!getStoredTheme()) {
        applyThemeState(null, true);
      }
    });
  }

  window.addEventListener('storage', function (event) {
    if (event.key === STORAGE_KEY) {
      var next = event.newValue === 'ink' || event.newValue === 'paper' ? event.newValue : null;
      applyThemeState(next, true);
    }
  });

  // 2. Platform shortcut hint (⌘K on Apple devices, Ctrl K elsewhere)
  var shortcutKbd = document.getElementById('search-shortcut-kbd');
  if (shortcutKbd) {
    var isApple = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
    shortcutKbd.textContent = isApple ? '⌘K' : 'Ctrl K';
  }

  // 3. Fixed Masthead Frosted Blur on Scroll
  var navBlurStack = document.querySelector('.nav-blur-stack');
  var siteHeader = document.getElementById('site-header');
  if (navBlurStack || siteHeader) {
    var lastScrolled = null;
    var syncScrollState = function () {
      var scrolled = window.scrollY > 12;
      if (scrolled === lastScrolled) return;
      lastScrolled = scrolled;
      if (navBlurStack) navBlurStack.classList.toggle('is-scrolled', scrolled);
      if (siteHeader) siteHeader.classList.toggle('is-scrolled', scrolled);
    };
    syncScrollState();
    window.addEventListener('scroll', syncScrollState, { passive: true });
  }

  // 4. Responsive Site Navigation (ResizeObserver track-aware measurement + native popover sync)
  var headerInner = siteHeader ? siteHeader.querySelector('.header-inner') : null;
  var mastBrand = siteHeader ? siteHeader.querySelector('.mast-brand') : null;
  var mastCenter = siteHeader ? siteHeader.querySelector('.mast-center') : null;
  var mastActions = siteHeader ? siteHeader.querySelector('.mast-actions') : null;
  var siteMenu = document.getElementById('site-menu');
  var forceSyncNavLayout = function () {};

  if (siteHeader && headerInner && siteMenu) {
    var lastCollapsedWidth = 0;

    var fitsWithoutTrackOverlap = function () {
      var rootFontPx = parseFloat(window.getComputedStyle(root).fontSize) || 16;
      if (window.innerWidth < rootFontPx * 45) return false;
      if (headerInner.scrollWidth > headerInner.clientWidth + 1) return false;
      if (mastBrand && mastBrand.scrollWidth > mastBrand.clientWidth + 1) return false;
      if (mastCenter && mastCenter.scrollWidth > mastCenter.clientWidth + 1) return false;
      if (mastActions && mastActions.scrollWidth > mastActions.clientWidth + 1) return false;
      if (mastCenter && mastActions) {
        var centerRect = mastCenter.getBoundingClientRect();
        var actionsRect = mastActions.getBoundingClientRect();
        if (centerRect.right > actionsRect.left - 8) return false;
      }
      return true;
    };

    var syncNavLayout = function (forceMeasure) {
      var currentlyWide = siteHeader.classList.contains('is-wide');
      var currentWidth = siteHeader.clientWidth;

      if (!currentlyWide && !forceMeasure && currentWidth <= lastCollapsedWidth) {
        return;
      }

      var wasOpen = false;
      try {
        wasOpen = !currentlyWide && siteMenu.matches(':popover-open');
      } catch (_e) {
        wasOpen = false;
      }

      siteHeader.classList.add('is-measuring', 'is-wide');
      siteMenu.removeAttribute('popover');

      var fitsInline = fitsWithoutTrackOverlap();

      if (fitsInline) {
        lastCollapsedWidth = 0;
      } else {
        lastCollapsedWidth = currentWidth;
        siteHeader.classList.remove('is-wide');
        siteMenu.setAttribute('popover', 'auto');
        if (wasOpen && typeof siteMenu.showPopover === 'function') {
          try {
            siteMenu.showPopover();
          } catch (_e) {}
        }
      }

      window.requestAnimationFrame(function () {
        siteHeader.classList.remove('is-measuring');
      });
    };

    forceSyncNavLayout = function () {
      syncNavLayout(true);
    };

    syncNavLayout(true);

    if ('ResizeObserver' in window) {
      var navObserver = new ResizeObserver(function () {
        syncNavLayout(false);
      });
      navObserver.observe(siteHeader);
    } else {
      window.addEventListener('resize', forceSyncNavLayout, { passive: true });
    }

    siteMenu.addEventListener('click', function (event) {
      var link = event.target.closest('a');
      if (!link) return;
      if (!siteHeader.classList.contains('is-wide') && typeof siteMenu.hidePopover === 'function') {
        try {
          siteMenu.hidePopover();
        } catch (_e) {}
      }
    });
  }

  // 5. Fallback for <dialog closedby="any"> light-dismiss & declarative command="show-modal"
  if (typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)) {
    var isOutsideDialog = function (event, dialog) {
      var r = dialog.getBoundingClientRect();
      return event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom;
    };

    document.querySelectorAll('dialog[closedby="any"]').forEach(function (dialog) {
      var pressedOutside = false;
      dialog.addEventListener('pointerdown', function (event) {
        pressedOutside = event.target === dialog && isOutsideDialog(event, dialog);
      });
      dialog.addEventListener('pointerup', function (event) {
        if (pressedOutside && event.target === dialog && isOutsideDialog(event, dialog)) {
          dialog.close();
        }
        pressedOutside = false;
      });
    });
  }

  var searchTrigger = document.getElementById('search-trigger');
  var searchDialog = document.getElementById('search-dialog');
  var supportsInvokerCommands =
    typeof HTMLButtonElement !== 'undefined' && 'commandForElement' in HTMLButtonElement.prototype;

  function focusAndSelectModalInput() {
    var input = document.getElementById('modal-search-input');
    if (input) {
      input.focus();
      input.select();
    }
  }

  function openSearchModal() {
    if (!searchDialog) return;
    if (!searchDialog.open && typeof searchDialog.showModal === 'function') {
      searchDialog.showModal();
    }
    focusAndSelectModalInput();
  }

  if (searchTrigger) {
    searchTrigger.addEventListener('click', function () {
      if (!supportsInvokerCommands) {
        openSearchModal();
      } else {
        window.requestAnimationFrame(focusAndSelectModalInput);
      }
    });
  }

  window.__OS = {
    toggleTheme: toggleTheme,
    openSearchModal: openSearchModal,
    getRenderedPolarity: getRenderedPolarity,
    syncNavLayout: forceSyncNavLayout,
  };
})();
