const labels = {
  en: {
    notes: 'Project notes',
    language: 'Language',
    darkMode: 'Dark mode',
    fullscreen: 'Fullscreen',
    exitFullscreen: 'Exit fullscreen',
    fullscreenError: 'Fullscreen is unavailable in this window.',
  },
  de: {
    notes: 'Projektinfo',
    language: 'Sprache',
    darkMode: 'Dunkelmodus',
    fullscreen: 'Vollbild',
    exitFullscreen: 'Vollbild beenden',
    fullscreenError: 'Vollbild ist in diesem Fenster nicht verfügbar.',
  },
};

export function mountHeader(header) {
  const preferences = window.fileAndFormPreferences;
  header.classList.add('masthead');
  header.innerHTML = `
    <div class="page-width masthead-inner">
      <a class="wordmark" href="/">
        <span class="bench-mark" aria-hidden="true"></span>
        File &amp; Form
      </a>
      <a class="project-link" href="https://github.com/StupidCoder/FileAndForm#readme"></a>
      <div class="site-controls">
        <button type="button" class="header-button theme-button" aria-pressed="false"></button>
        <button type="button" class="header-button fullscreen-button" hidden></button>
        <select class="language-select"></select>
      </div>
    </div>
    <p class="page-width header-status" role="status" hidden></p>`;

  const notes = header.querySelector('.project-link');
  const theme = header.querySelector('.theme-button');
  const fullscreen = header.querySelector('.fullscreen-button');
  const language = header.querySelector('.language-select');
  const status = header.querySelector('.header-status');
  const root = document.documentElement;
  let fullscreenFailed = false;

  for (const [code, name] of Object.entries(preferences.languages)) {
    const option = new Option(name, code);
    option.lang = code;
    language.add(option);
  }

  function render() {
    const text = labels[preferences.language] ?? labels.en;
    notes.textContent = text.notes;
    theme.textContent = text.darkMode;
    theme.setAttribute('aria-pressed', String(preferences.theme === 'dark'));
    language.value = preferences.language;
    language.setAttribute('aria-label', text.language);
    fullscreen.textContent = document.fullscreenElement ? text.exitFullscreen : text.fullscreen;
    fullscreen.hidden = !document.fullscreenEnabled || typeof root.requestFullscreen !== 'function';
    status.textContent = fullscreenFailed ? text.fullscreenError : '';
    status.hidden = !fullscreenFailed;
  }

  theme.addEventListener('click', () => preferences.setTheme(preferences.theme === 'dark' ? 'light' : 'dark'));
  language.addEventListener('change', () => preferences.setLanguage(language.value));
  fullscreen.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await root.requestFullscreen();
      fullscreenFailed = false;
    } catch {
      fullscreenFailed = true;
    }
    render();
  });
  document.addEventListener('fullscreenchange', render);
  document.addEventListener('fileandform:preferences', render);
  render();
}
