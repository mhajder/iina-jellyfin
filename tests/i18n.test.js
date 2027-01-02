import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { loadCommonJs, runScript } from './helpers/load-commonjs.js';

const i18n = loadCommonJs('src/lib/i18n.js');
const { SUPPORTED_LOCALES, resolveLocale, createTranslator, formatMessage, pickStrings } = i18n;

const locales = Object.fromEntries(
  SUPPORTED_LOCALES.map((code) => [code, loadCommonJs(`src/i18n/locales/${code}.js`)])
);
const help = Object.fromEntries(
  SUPPORTED_LOCALES.map((code) => [code, loadCommonJs(`src/i18n/help/${code}.js`)])
);

const placeholders = (text) =>
  [...String(text).matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
const tags = (text) => [...String(text).matchAll(/<\/?([a-z]+)/g)].map((match) => match[0]).sort();
const newlines = (text) => (String(text).match(/\n/g) || []).length;

// Choosing the language

test('the interface_language preference wins over the system languages', () => {
  assert.equal(resolveLocale('de', ['pl', 'en']), 'de');
  assert.equal(resolveLocale('PT', ['pl']), 'pt');
});

test('"auto" or an unknown preference follows the first system language with a translation', () => {
  assert.equal(resolveLocale('auto', ['fr', 'pl', 'en']), 'pl');
  assert.equal(resolveLocale('fr', ['es']), 'es');
  assert.equal(resolveLocale(undefined, ['de']), 'de');
});

test('a regional system language uses its base language', () => {
  assert.equal(resolveLocale('auto', ['pt-BR']), 'pt');
  assert.equal(resolveLocale('auto', ['de-AT']), 'de');
  assert.equal(resolveLocale('auto', ['es_MX']), 'es');
  assert.equal(resolveLocale('auto', ['en-GB', 'pl']), 'en');
});

test('without a known system language the interface is English', () => {
  assert.equal(resolveLocale('auto', ['ja', 'zh-Hans']), 'en');
  assert.equal(resolveLocale('auto', []), 'en');
  assert.equal(resolveLocale('auto', undefined), 'en');
});

// Translating

test('placeholders are filled from the parameters, unknown ones stay', () => {
  assert.equal(formatMessage('Up next: {title}', { title: 'Pilot' }), 'Up next: Pilot');
  assert.equal(formatMessage('{a} and {b}', { a: 1 }), '1 and {b}');
  assert.equal(formatMessage('No params {here}'), 'No params {here}');
});

test('a key missing from a language falls back to English, then to the key', () => {
  const { t, locale } = createTranslator(
    { en: { greet: 'Hello {name}', only: 'English only' }, pl: { greet: 'Cześć {name}' } },
    'pl'
  );

  assert.equal(locale, 'pl');
  assert.equal(t('greet', { name: 'Ann' }), 'Cześć Ann');
  assert.equal(t('only'), 'English only');
  assert.equal(t('missing.key'), 'missing.key');
});

test('a key named like an Object property is not mistaken for a string', () => {
  const { t } = createTranslator({ en: {} }, 'en');
  assert.equal(t('constructor'), 'constructor');
});

test('the sidebar gets only its own strings', () => {
  const picked = pickStrings(locales.en, ['sidebar.']);
  assert.ok(Object.keys(picked).length > 100);
  assert.ok(Object.keys(picked).every((key) => key.startsWith('sidebar.')));
});

// Every translation matches the English one

for (const [kind, files] of [
  ['interface', locales],
  ['help', help],
]) {
  for (const code of SUPPORTED_LOCALES.filter((c) => c !== 'en')) {
    test(`the ${code} ${kind} strings have the English keys, placeholders and markup`, () => {
      const en = files.en;
      const translated = files[code];
      assert.deepEqual(Object.keys(translated).sort(), Object.keys(en).sort());
      for (const key of Object.keys(en)) {
        assert.equal(typeof translated[key], 'string', key);
        assert.notEqual(translated[key].trim(), '', key);
        assert.deepEqual(placeholders(translated[key]), placeholders(en[key]), key);
        assert.deepEqual(tags(translated[key]), tags(en[key]), key);
        assert.equal(newlines(translated[key]), newlines(en[key]), key);
      }
    });
  }
}

// Every string the code and pages ask for exists

const usedKeys = (file, patterns) => {
  const source = readFileSync(file, 'utf8');
  return patterns.flatMap((pattern) => [...source.matchAll(pattern)].map((match) => match[1]));
};
const ATTRIBUTE_KEYS = /data-i18n(?:-html|-placeholder|-title)?="([\w.]+)"/g;
const CALL_KEYS = /\bt\(\s*'([\w.]+)'/g;
const STATE_KEYS = /(?:state\(\s*'[\w-]+',\s*|placeholderOption\(\s*)'([\w.]+)'/g;

test('every string the pages name exists in English', () => {
  const english = { ...locales.en, ...help.en };
  for (const file of [
    'src/ui/sidebar/index.html',
    'pref.html',
    'help.html',
    'src/ui/overlay/skip-button.html',
  ]) {
    for (const key of usedKeys(file, [ATTRIBUTE_KEYS])) {
      assert.ok(key in english, `${file}: ${key}`);
    }
  }
});

test('a string with markup is shown as markup, not as plain text', () => {
  for (const file of ['src/ui/sidebar/index.html', 'pref.html', 'help.html']) {
    for (const key of usedKeys(file, [/data-i18n="([\w.]+)"/g])) {
      for (const code of SUPPORTED_LOCALES) {
        const text = { ...locales[code], ...help[code] }[key];
        assert.doesNotMatch(text || '', /<\w/, `${file}: ${key} (${code})`);
      }
    }
  }
});

test('every string the code asks for exists in English', () => {
  const files = [
    'src/index.js',
    'src/lib/media-actions.js',
    'src/lib/media-segments.js',
    'src/lib/media-versions.js',
    'src/lib/playback-tracking.js',
    'src/lib/autoplay-manager.js',
    'src/ui/sidebar/lib/auth-server-methods.js',
    'src/ui/sidebar/lib/media-methods.js',
  ];
  for (const file of files) {
    const keys = usedKeys(file, [CALL_KEYS, STATE_KEYS]);
    assert.ok(keys.length > 0, file);
    for (const key of keys) assert.ok(key in locales.en, `${file}: ${key}`);
  }
  // Keys built at run time.
  for (const section of ['movies', 'series']) {
    for (const part of ['loading', 'none', 'failed']) {
      assert.ok(`sidebar.${section}.${part}` in locales.en);
    }
  }
  for (const type of ['intro', 'recap', 'credits', 'preview', 'commercial']) {
    for (const part of ['label', 'countdown', 'skipped', 'chapter']) {
      assert.ok(`segments.${type}.${part}` in locales.en, `${type}.${part}`);
    }
  }
  for (const next of ['nextEpisode', 'nextItem']) {
    for (const part of ['label', 'countdown']) assert.ok(`segments.${next}.${part}` in locales.en);
  }
});

test('the sidebar strings are the ones the plugin sends to the webview', () => {
  const sidebarKeys = [
    ...usedKeys('src/ui/sidebar/index.html', [ATTRIBUTE_KEYS]),
    ...usedKeys('src/ui/sidebar/lib/auth-server-methods.js', [CALL_KEYS, STATE_KEYS]),
    ...usedKeys('src/ui/sidebar/lib/media-methods.js', [CALL_KEYS, STATE_KEYS]),
  ];
  for (const key of sidebarKeys) assert.ok(key.startsWith('sidebar.'), key);
});

// Wiring

test('every supported language is loaded by the plugin and the pages, and offered in the settings', () => {
  const entry = readFileSync('src/index.js', 'utf8');
  const prefPage = readFileSync('pref.html', 'utf8');
  const helpPage = readFileSync('help.html', 'utf8');
  const options = [...prefPage.matchAll(/<option value="(\w+)"/g)].map((match) => match[1]);

  assert.deepEqual(options, ['auto', ...SUPPORTED_LOCALES]);
  for (const code of SUPPORTED_LOCALES) {
    assert.ok(entry.includes(`${code}: require('./i18n/locales/${code}.js')`), code);
    assert.ok(prefPage.includes(`src="src/i18n/locales/${code}.js"`), code);
    assert.ok(helpPage.includes(`src="src/i18n/help/${code}.js"`), code);
  }
});

test('Info.json describes the plugin in every language and defaults to the system language', () => {
  const info = JSON.parse(readFileSync('Info.json', 'utf8'));

  assert.equal(info.preferenceDefaults.interface_language, 'auto');
  assert.deepEqual(Object.keys(info.localized).sort(), [...SUPPORTED_LOCALES].sort());
  for (const code of SUPPORTED_LOCALES) {
    const entry = info.localized[code];
    assert.equal(entry.name, 'Jellyfin');
    assert.equal(entry.sidebarTab.name, 'Jellyfin');
    assert.ok(entry.description.length > 0);
  }
});

// The preferences and help pages

function element(dataset) {
  return { dataset, textContent: '', innerHTML: '', placeholder: '' };
}

function loadPage({ languages = ['en-US'], preference, autoLanguage } = {}) {
  const elements = {
    text: element({ i18n: 'prefs.language.label' }),
    html: element({ i18nHtml: 'prefs.preferredLanguages.help' }),
    help: element({ i18nHtml: 'help.start.1' }),
  };
  const groups = {
    '[data-i18n]': [elements.text],
    '[data-i18n-html]': [elements.html, elements.help],
    '[data-i18n-placeholder]': [],
  };
  const window = {};
  if (preference !== undefined) {
    window.iina = {
      preferences: {
        get: (key, callback) =>
          callback({ interface_language: preference, auto_language: autoLanguage }[key]),
      },
    };
  }
  const context = vm.createContext({
    window,
    globalThis: window,
    navigator: { languages },
    document: {
      documentElement: {},
      querySelectorAll: (selector) => groups[selector] || [],
    },
  });
  // The pages load these with <script> tags, where there is no module.
  runScript('src/lib/i18n.js', context);
  window.JellyfinI18n = window.JellyfinI18n || context.JellyfinI18n;
  for (const code of SUPPORTED_LOCALES) {
    runScript(`src/i18n/locales/${code}.js`, context);
    runScript(`src/i18n/help/${code}.js`, context);
  }
  runScript('src/i18n/page.js', context);
  return { page: window.JellyfinPage, elements, document: context.document };
}

test('the pages show the system language when IINA does not report the preference', () => {
  const { page, elements, document } = loadPage({ languages: ['pl-PL', 'en'] });

  page.start();

  assert.equal(document.documentElement.lang, 'pl');
  assert.equal(elements.text.textContent, locales.pl['prefs.language.label']);
  assert.equal(elements.html.innerHTML, locales.pl['prefs.preferredLanguages.help']);
  assert.equal(elements.help.innerHTML, help.pl['help.start.1']);
});

test('the pages follow the interface_language preference over the system language', () => {
  const { page, elements } = loadPage({ languages: ['pl-PL'], preference: 'de' });
  let reported = null;

  page.start((language) => (reported = language));

  assert.equal(reported, 'de');
  assert.equal(elements.text.textContent, locales.de['prefs.language.label']);
});

test("Automatic on the pages is the plugin's automatic language, not the system list", () => {
  // macOS lists French then German; IINA runs in French, so the plugin is in English.
  const { page, elements } = loadPage({
    languages: ['fr-FR', 'de-DE'],
    preference: 'auto',
    autoLanguage: 'en',
  });

  page.start();

  assert.equal(elements.text.textContent, locales.en['prefs.language.label']);
  assert.equal(page.render('auto'), 'en');
  assert.equal(page.render('pl'), 'pl');
});

test('choosing another language in the settings re-translates the page at once', () => {
  const { page, elements } = loadPage({ languages: ['en-US'] });
  page.start();
  assert.equal(elements.text.textContent, locales.en['prefs.language.label']);

  assert.equal(page.render('es'), 'es');
  assert.equal(elements.text.textContent, locales.es['prefs.language.label']);
  assert.equal(page.render('auto'), 'en');
  assert.equal(elements.text.textContent, locales.en['prefs.language.label']);
});
