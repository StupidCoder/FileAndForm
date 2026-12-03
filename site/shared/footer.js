const repository = 'https://github.com/StupidCoder/FileAndForm';
const revision = import.meta.env.VITE_SOURCE_REVISION;
const sourceUrl = /^[a-f\d]{40}$/i.test(revision) ? `${repository}/tree/${revision}` : repository;

const labels = {
  en: {
    projectLinks: 'Project links',
    source: 'Source on GitHub',
    help: 'Having problems?',
    report: 'Report an issue on GitHub',
  },
  de: {
    projectLinks: 'Projektlinks',
    source: 'Quellcode auf GitHub',
    help: 'Gibt es Probleme?',
    report: 'Problem auf GitHub melden',
  },
};

/** @param {HTMLElement} footer */
export function mountFooter(footer, showCabinet = false) {
  footer.classList.add('site-footer');
  footer.innerHTML = `
    <div class="page-width site-footer-inner">
      ${showCabinet ? `<a class="footer-cabinet" href="/pocket-cabinet/" aria-label="Pocket Cabinet">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true">
          <path d="M5 3h10l4 4v14H5zM8 7h6v5H8zM9 17h6"/>
        </svg>
      </a>` : ''}
      <nav class="site-footer-links">
        <a href="/cutcharm/LICENSE.txt" target="_blank" rel="license noopener">GPL-2.0</a>
        <a class="source-link" href="${sourceUrl}" target="_blank" rel="noopener"></a>
        <span class="footer-help">
          <span class="help-prompt"></span>
          <a href="${repository}/issues/new" target="_blank" rel="noopener"><span class="issue-label"></span> <span aria-hidden="true">↗</span></a>
        </span>
      </nav>
    </div>`;
  const nav = footer.querySelector('nav');
  const source = nav.querySelector('.source-link');
  const prompt = nav.querySelector('.help-prompt');
  const report = nav.querySelector('.issue-label');

  function render() {
    const text = labels[window.fileAndFormPreferences.language] ?? labels.en;
    nav.setAttribute('aria-label', text.projectLinks);
    source.textContent = text.source;
    prompt.textContent = text.help;
    report.textContent = text.report;
  }

  document.addEventListener('fileandform:preferences', render);
  render();
}
