const repository = 'https://github.com/StupidCoder/FileAndForm';

const labels = {
  en: {
    projectLinks: 'Project links',
    source: 'Source on GitHub',
    report: 'Report an issue',
    archive: 'Source archive',
  },
  de: {
    projectLinks: 'Projektlinks',
    source: 'Quellcode auf GitHub',
    report: 'Problem melden',
    archive: 'Quellarchiv',
  },
};

/** @param {HTMLElement} footer @param {string} [archiveUrl] */
export function mountFooter(footer, archiveUrl) {
  footer.classList.add('site-footer');
  footer.innerHTML = `
    <nav class="page-width site-footer-links">
      <a href="/cutcharm/LICENSE.txt" target="_blank" rel="license noopener">GPL-2.0</a>
      <a class="source-link" href="${repository}" target="_blank" rel="noopener"></a>
      <a class="issue-link" href="${repository}/issues/new" target="_blank" rel="noopener"></a>
    </nav>`;
  const nav = footer.querySelector('nav');
  const source = nav.querySelector('.source-link');
  const report = nav.querySelector('.issue-link');
  const archive = archiveUrl ? document.createElement('a') : null;
  if (archive) {
    archive.href = archiveUrl;
    archive.download = '';
    nav.append(archive);
  }

  function render() {
    const text = labels[window.fileAndFormPreferences.language] ?? labels.en;
    nav.setAttribute('aria-label', text.projectLinks);
    source.textContent = text.source;
    report.textContent = text.report;
    if (archive) archive.textContent = text.archive;
  }

  document.addEventListener('fileandform:preferences', render);
  render();
}
