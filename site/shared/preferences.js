(() => {
  const root = document.documentElement;
  const systemTheme = matchMedia('(prefers-color-scheme: dark)');
  const themeKey = 'fileandform.theme';
  const languageKey = 'fileandform.language';
  const themes = ['light', 'dark'];
  const languages = Object.freeze({ en: 'English', de: 'Deutsch' });

  function readPreference(key, options) {
    try {
      const value = localStorage.getItem(key);
      return options.includes(value) ? value : null;
    } catch {
      return null;
    }
  }

  function savePreference(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // The preference still applies for this page when storage is disabled.
    }
  }

  const supportedLanguages = Object.keys(languages);
  const browserLanguage = navigator.languages
    .map(language => language.toLowerCase().split('-')[0])
    .find(language => supportedLanguages.includes(language)) ?? 'en';
  let savedTheme = readPreference(themeKey, themes);
  let savedLanguage = readPreference(languageKey, supportedLanguages);

  function applyPreferences() {
    root.dataset.theme = preferences.theme;
    root.lang = preferences.language;
    document.dispatchEvent(new Event('fileandform:preferences'));
  }

  const preferences = {
    languages,
    get theme() {
      return savedTheme ?? (systemTheme.matches ? 'dark' : 'light');
    },
    get language() {
      return savedLanguage ?? browserLanguage;
    },
    setTheme(theme) {
      if (!themes.includes(theme)) return;
      savedTheme = theme;
      savePreference(themeKey, theme);
      applyPreferences();
    },
    setLanguage(language) {
      if (!supportedLanguages.includes(language)) return;
      savedLanguage = language;
      savePreference(languageKey, language);
      applyPreferences();
    },
  };

  window.fileAndFormPreferences = preferences;
  applyPreferences();
  systemTheme.addEventListener('change', () => {
    if (savedTheme === null) applyPreferences();
  });
  window.addEventListener('storage', event => {
    if (event.key === null || event.key === themeKey) savedTheme = readPreference(themeKey, themes);
    if (event.key === null || event.key === languageKey) savedLanguage = readPreference(languageKey, supportedLanguages);
    if ([null, themeKey, languageKey].includes(event.key)) applyPreferences();
  });
})();
