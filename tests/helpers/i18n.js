import { loadCommonJs } from './load-commonjs.js';

const { createTranslator, pickStrings } = loadCommonJs('src/lib/i18n.js');
const en = loadCommonJs('src/i18n/locales/en.js');

// The plugin's English strings, as the lib managers get them from src/index.js.
export const englishT = createTranslator({ en }, 'en').t;

// What the plugin sends the sidebar with its client identity, in English.
export function englishSidebarI18n() {
  return { locale: 'en', strings: pickStrings(en, ['sidebar.']) };
}

// The sidebar's own translate function over the English strings, for tests
// that create its method mixins directly.
export function sidebarT(key, params) {
  return englishT(key, params);
}
