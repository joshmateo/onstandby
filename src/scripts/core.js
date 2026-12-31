(function () {
  'use strict';

  var STORAGE_KEY = 'os-theme';
  var root = document.documentElement;
  var themeBtn = document.getElementById('theme-toggle');
  var colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');
  var themeColorMeta = document.querySelector('meta[name="theme-color"]');
  var darkMedia = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  var transitionTimer = null;
  var themeCtrl = null;
  var pendingThemeAnimate = null;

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

  function setStoredTheme(val, info) {
    try {
      if (info && info.matchesSystem) {
        localStorage.removeItem(STORAGE_KEY);
      } else {
        localStorage.setItem(STORAGE_KEY, val === 'paper' ? 'paper' : 'ink');
      }
    } catch (_e) {}
  }

  function getRenderedPolarity() {
    if (themeCtrl) return themeCtrl.getTheme();
    return getStoredTheme() || getSystemPolarity();
  }

  function applyThemeChrome(resolved, storedOverride, animate) {
    if (animate) {
      root.classList.add('theme-transitioning');
      if (transitionTimer) clearTimeout(transitionTimer);
      transitionTimer = setTimeout(function () {
        root.classList.remove('theme-transitioning');
        transitionTimer = null;
      }, 300);
    }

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

  function applyThemeFallback(storedOverride, animate) {
    var resolved = storedOverride || getSystemPolarity();
    root.setAttribute('data-theme', resolved);
    if (themeBtn && !themeCtrl) {
      var isLight = resolved === 'paper';
      themeBtn.setAttribute('aria-pressed', String(isLight));
      themeBtn.setAttribute('data-state', isLight ? 'on' : 'off');
    }
    applyThemeChrome(resolved, storedOverride, animate);
  }

  function toggleTheme() {
    if (themeCtrl) {
      var next = themeCtrl.getTheme() === 'ink' ? 'paper' : 'ink';
      pendingThemeAnimate = true;
      themeCtrl.setTheme(next, { persist: true, userInitiated: true });
      pendingThemeAnimate = null;
      return;
    }

    var current = getRenderedPolarity();
    var target = current === 'ink' ? 'paper' : 'ink';
    var sys = getSystemPolarity();
    setStoredTheme(target, { matchesSystem: target === sys });
    applyThemeFallback(target === sys ? null : target, true);
  }

  applyThemeFallback(getStoredTheme(), false);

  root.addEventListener('opal:theme', function (event) {
    var detail = event.detail || {};
    var resolved = detail.theme === 'ink' || detail.theme === 'paper' ? detail.theme : getRenderedPolarity();
    var animate = pendingThemeAnimate !== null ? pendingThemeAnimate : true;
    pendingThemeAnimate = null;
    applyThemeChrome(resolved, getStoredTheme(), animate);
  });

  if (themeBtn) {
    themeBtn.addEventListener('click', function () {
      if (themeCtrl) return;
      toggleTheme();
    });
  }

  if (darkMedia && darkMedia.addEventListener) {
    darkMedia.addEventListener('change', function () {
      if (themeCtrl) return;
      if (!getStoredTheme()) {
        applyThemeFallback(null, true);
      }
    });
  }

  window.addEventListener('storage', function (event) {
    if (event.key === STORAGE_KEY) {
      if (themeCtrl) {
        themeCtrl.sync();
        applyThemeChrome(themeCtrl.getTheme(), getStoredTheme(), true);
      } else {
        var next = event.newValue === 'ink' || event.newValue === 'paper' ? event.newValue : null;
        applyThemeFallback(next, true);
      }
    }
  });

  import('./opal/theme-toggle.js')
    .then(function (m) {
      themeCtrl = m.initThemeToggle({
        lightValue: 'paper',
        darkValue: 'ink',
        getStored: getStoredTheme,
        setStored: setStoredTheme,
      });
      applyThemeChrome(themeCtrl.getTheme(), getStoredTheme(), false);
    })
    .catch(function (err) {
      console.warn('opal theme-toggle failed to load', err);
    });

  // Platform shortcut hint (⌘K on Apple devices, Ctrl K elsewhere)
  var shortcutKbd = document.getElementById('search-shortcut-kbd');
  if (shortcutKbd) {
    var isApple = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
    shortcutKbd.textContent = isApple ? '⌘K' : 'Ctrl K';
  }

  // Fixed Masthead Frosted Blur on Scroll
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

  // Headless <dialog> modal mechanics owned by Opal dialog primitive (focus restoration + Safari light-dismiss)
  var searchTrigger = document.getElementById('search-trigger');
  var searchDialog = document.getElementById('search-dialog');
  var inspectDialog = document.getElementById('inspect-dialog');
  var searchCtrl = null;
  var inspectCtrl = null;

  function focusSearchInput() {
    var input = document.getElementById('modal-search-input');
    if (input) {
      input.focus();
      input.select();
    }
  }

  if (searchDialog) {
    searchDialog.addEventListener('opal:open', focusSearchInput);
  }

  function openSearchModal(trigger) {
    if (!searchDialog) return;
    if (searchCtrl) {
      searchCtrl.open(trigger || null);
      return;
    }
    if (!searchDialog.open && typeof searchDialog.showModal === 'function') {
      searchDialog.showModal();
    }
    focusSearchInput();
  }

  function openInspectModal(trigger) {
    if (!inspectDialog) return;
    if (inspectCtrl) {
      inspectCtrl.open(trigger || null);
      return;
    }
    if (!inspectDialog.open && typeof inspectDialog.showModal === 'function') {
      inspectDialog.showModal();
    }
  }

  function closeInspectModal(returnValue) {
    if (!inspectDialog) return;
    if (inspectCtrl) {
      inspectCtrl.close(returnValue || '');
      return;
    }
    if (inspectDialog.open && typeof inspectDialog.close === 'function') {
      inspectDialog.close(returnValue || '');
    }
  }

  if (searchTrigger) {
    searchTrigger.addEventListener('click', function () {
      if (searchCtrl) return;
      openSearchModal(searchTrigger);
    });
  }

  import('./opal/dialog.js')
    .then(function (m) {
      searchCtrl = searchDialog ? m.initDialog(searchDialog) : null;
      inspectCtrl = inspectDialog ? m.initDialog(inspectDialog) : null;
    })
    .catch(function (err) {
      console.warn('opal dialog failed to load', err);
    });

  window.__OS = {
    toggleTheme: toggleTheme,
    openSearchModal: openSearchModal,
    openInspectModal: openInspectModal,
    closeInspectModal: closeInspectModal,
    openInspectDialog: openInspectModal,
    closeInspectDialog: closeInspectModal,
    getRenderedPolarity: getRenderedPolarity,
  };
})();
