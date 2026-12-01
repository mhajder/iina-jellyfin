'use strict';

// Languages with a translation in src/i18n/locales. English is the fallback for
// every other language and for any key a translation is missing.
const SUPPORTED_LOCALES = ['en', 'pl', 'de', 'pt', 'es'];
const DEFAULT_LOCALE = 'en';

/**
 * The language to show: `override` (the interface_language preference) when it
 * names a supported language, otherwise the first of `preferred` (macOS's
 * order, e.g. ["pl", "en"]) that matches exactly or by its base language, so
 * "pt-BR" and "de-AT" use "pt" and "de". English when nothing matches.
 */
function resolveLocale(override, preferred) {
  const wanted = String(override || '').toLowerCase();
  if (SUPPORTED_LOCALES.includes(wanted)) return wanted;

  for (const entry of Array.isArray(preferred) ? preferred : []) {
    const code = String(entry || '')
      .toLowerCase()
      .replace(/_/g, '-');
    if (SUPPORTED_LOCALES.includes(code)) return code;
    const base = code.split('-')[0];
    if (SUPPORTED_LOCALES.includes(base)) return base;
  }
  return DEFAULT_LOCALE;
}

/** Fill the {name} placeholders of `template` from `params`; unknown ones stay. */
function formatMessage(template, params) {
  if (!params) return template;
  return String(template).replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
  );
}

/**
 * A translator for `locale` over `locales` ({ en: {...}, pl: {...} }). A key
 * missing from the language falls back to English, then to the key itself.
 */
function createTranslator(locales, locale) {
  const strings = { ...(locales[DEFAULT_LOCALE] || {}), ...(locales[locale] || {}) };
  const t = (key, params) =>
    formatMessage(Object.prototype.hasOwnProperty.call(strings, key) ? strings[key] : key, params);
  return { locale, strings, t };
}

/** The strings whose keys start with one of `prefixes`, for a webview. */
function pickStrings(strings, prefixes) {
  const picked = {};
  for (const key of Object.keys(strings)) {
    if (prefixes.some((prefix) => key.startsWith(prefix))) picked[key] = strings[key];
  }
  return picked;
}

const api = {
  SUPPORTED_LOCALES,
  DEFAULT_LOCALE,
  resolveLocale,
  formatMessage,
  createTranslator,
  pickStrings,
};

// The plugin loads this with require; the preferences and help pages with a
// <script> tag, which has no module.
if (typeof module === 'object') module.exports = api;
else globalThis.JellyfinI18n = api;
