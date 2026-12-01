// Translates the preferences and help pages. They load src/lib/i18n.js and the
// locale files with <script> tags first. Elements name their string with
// data-i18n (plain text), data-i18n-html (trusted markup from the locale
// files) or data-i18n-placeholder.
(function () {
  'use strict';

  const i18n = window.JellyfinI18n;

  function locales() {
    const strings = window.JELLYFIN_LOCALES || {};
    const help = window.JELLYFIN_HELP || {};
    const merged = {};
    for (const code of i18n.SUPPORTED_LOCALES) {
      merged[code] = { ...(strings[code] || {}), ...(help[code] || {}) };
    }
    return merged;
  }

  function systemLanguages() {
    if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
      return navigator.languages;
    }
    return navigator.language ? [navigator.language] : [];
  }

  // The language the plugin picked for "auto" (its auto_language preference):
  // IINA's own. Until it is known, or where the page cannot read preferences,
  // "auto" uses the system language list.
  let autoLanguage = null;

  /**
   * Show the page in `override` (the interface_language preference), or with
   * "auto" in the plugin's automatic language.
   */
  function render(override) {
    const locale = i18n.resolveLocale(override, autoLanguage ? [autoLanguage] : systemLanguages());
    const { t } = i18n.createTranslator(locales(), locale);
    document.documentElement.lang = locale;
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });
    document.querySelectorAll('[data-i18n-html]').forEach((el) => {
      el.innerHTML = t(el.dataset.i18nHtml);
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      el.placeholder = t(el.dataset.i18nPlaceholder);
    });
    return locale;
  }

  /** The preferences API of IINA's settings pages, or null outside IINA. */
  function preferences() {
    const iina = window.iina;
    return iina && iina.preferences && typeof iina.preferences.get === 'function'
      ? iina.preferences
      : null;
  }

  /**
   * Render in the system language at once, then as the plugin does once IINA
   * reports the auto_language and interface_language preferences.
   * `onLanguage` gets the interface_language value.
   */
  function start(onLanguage) {
    render('auto');
    const prefs = preferences();
    if (!prefs) return;
    prefs.get('auto_language', (auto) => {
      if (auto) autoLanguage = auto;
      prefs.get('interface_language', (value) => {
        const language = value || 'auto';
        render(language);
        if (onLanguage) onLanguage(language);
      });
    });
  }

  window.JellyfinPage = { render, start, preferences };
})();
