const dialog = document.querySelector('.tool-dialog');
const title = dialog.querySelector('#tool-title');
const description = dialog.querySelector('.tool-description');

if (typeof dialog.showModal === 'function') {
  for (const card of document.querySelectorAll('[data-tool]')) {
    const button = card.querySelector('.details-button');
    button.hidden = false;
    button.addEventListener('click', () => {
      title.textContent = card.querySelector('h2').textContent;
      description.replaceChildren(card.querySelector('template').content.cloneNode(true));
      dialog.showModal();
    });
  }
}
