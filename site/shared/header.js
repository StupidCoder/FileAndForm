const labels = {
  en: {
    settings: 'Settings',
    guide: 'User guide (opens in a new tab)',
    close: 'Close',
    language: 'Language',
    darkMode: 'Dark mode',
    fullscreen: 'Fullscreen',
    exitFullscreen: 'Exit fullscreen',
    fullscreenError: 'Fullscreen is unavailable in this window.',
  },
  de: {
    settings: 'Einstellungen',
    guide: 'Englisches Benutzerhandbuch (öffnet in einem neuen Tab)',
    close: 'Schließen',
    language: 'Sprache',
    darkMode: 'Dunkelmodus',
    fullscreen: 'Vollbild',
    exitFullscreen: 'Vollbild beenden',
    fullscreenError: 'Vollbild ist in diesem Fenster nicht verfügbar.',
  },
};

/** @param {{ title: string, icon: string, guide?: string }} [tool] */
export function mountHeader(header, tool) {
  const preferences = window.fileAndFormPreferences;
  header.classList.add('masthead');
  header.innerHTML = `
    <div class="page-width masthead-inner">
      <a class="wordmark" href="/">
        <span class="bench-mark" aria-hidden="true"></span>
        File &amp; Form
      </a>
      <div class="site-controls">
        <button type="button" class="header-button fullscreen-button" hidden>
          <svg class="enter-fullscreen-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/>
          </svg>
          <svg class="exit-fullscreen-icon" viewBox="0 0 24 24" aria-hidden="true" hidden>
            <path d="M4 9h5V4m11 5h-5V4m-6 16v-5H4m11 5v-5h5"/>
          </svg>
        </button>
        <button type="button" class="header-button settings-button" aria-haspopup="dialog" aria-controls="site-settings" hidden>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M10 3h4l.5 2.7 1.7 1 2.6-.9 2 3.5-2.1 1.8v1.8l2.1 1.8-2 3.5-2.6-.9-1.7 1-.5 2.7h-4l-.5-2.7-1.7-1-2.6.9-2-3.5 2.1-1.8v-1.8L3.2 9.3l2-3.5 2.6.9 1.7-1z"/>
            <circle cx="12" cy="12" r="3"/>
          </svg>
        </button>
      </div>
    </div>
    <p class="page-width header-status" role="status" hidden></p>
    <dialog class="suite-dialog settings-dialog" id="site-settings" aria-labelledby="settings-title">
      <div class="dialog-heading">
        <h2 id="settings-title"></h2>
        <form method="dialog">
          <button type="submit" class="suite-button settings-close" autofocus>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m6 6 12 12M18 6 6 18"/>
            </svg>
          </button>
        </form>
      </div>
      <label class="setting-row">
        <span class="theme-label"></span>
        <input type="checkbox" class="theme-switch">
      </label>
      <label class="setting-row">
        <span class="language-label"></span>
        <select class="language-select"></select>
      </label>
    </dialog>`;

  let toolControls = null;
  if (tool) {
    const heading = document.createElement('h1');
    heading.className = 'wordmark';
    const mark = new Image(36, 36);
    mark.className = 'brand-mark';
    mark.src = tool.icon;
    mark.alt = '';
    heading.append(mark, tool.title);
    header.querySelector('.wordmark').replaceWith(heading);

    toolControls = document.createElement('div');
    toolControls.className = 'tool-controls';
    header.querySelector('.site-controls').before(toolControls);
  }

  const fullscreen = header.querySelector('.fullscreen-button');
  const enterIcon = fullscreen.querySelector('.enter-fullscreen-icon');
  const exitIcon = fullscreen.querySelector('.exit-fullscreen-icon');
  const settings = header.querySelector('.settings-button');
  const guide = tool?.guide ? document.createElement('a') : null;
  if (guide) {
    guide.className = 'header-button user-guide-button';
    guide.href = tool.guide;
    guide.target = '_blank';
    guide.rel = 'noopener';
    guide.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zm-2.6-12a2.7 2.7 0 0 1 5.3.4c0 2-2.7 2.3-2.7 4.1m0 3h.01"/>
    </svg>`;
    settings.before(guide);
  }
  const dialog = header.querySelector('.settings-dialog');
  const settingsTitle = header.querySelector('#settings-title');
  const settingsClose = dialog.querySelector('.settings-close');
  const theme = dialog.querySelector('.theme-switch');
  const themeLabel = dialog.querySelector('.theme-label');
  const language = dialog.querySelector('.language-select');
  const languageLabel = dialog.querySelector('.language-label');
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
    settings.setAttribute('aria-label', text.settings);
    settings.title = text.settings;
    if (guide) {
      guide.setAttribute('aria-label', text.guide);
      guide.title = text.guide;
    }
    settingsTitle.textContent = text.settings;
    settingsClose.setAttribute('aria-label', text.close);
    settingsClose.title = text.close;
    themeLabel.textContent = text.darkMode;
    theme.checked = preferences.theme === 'dark';
    languageLabel.textContent = text.language;
    language.value = preferences.language;

    const isFullscreen = Boolean(document.fullscreenElement);
    const fullscreenLabel = isFullscreen ? text.exitFullscreen : text.fullscreen;
    fullscreen.setAttribute('aria-label', fullscreenLabel);
    fullscreen.title = fullscreenLabel;
    fullscreen.hidden = !document.fullscreenEnabled || typeof root.requestFullscreen !== 'function';
    enterIcon.toggleAttribute('hidden', isFullscreen);
    exitIcon.toggleAttribute('hidden', !isFullscreen);
    status.textContent = fullscreenFailed ? text.fullscreenError : '';
    status.hidden = !fullscreenFailed;
  }

  if (typeof dialog.showModal === 'function') {
    settings.hidden = false;
    settings.addEventListener('click', () => dialog.showModal());
  }
  theme.addEventListener('change', () => preferences.setTheme(theme.checked ? 'dark' : 'light'));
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
  return toolControls;
}
