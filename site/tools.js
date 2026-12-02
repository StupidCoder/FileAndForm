import { landingMessages } from './landing-messages.js';
import { mountHeader } from './shared/header.js';
import { mountFooter } from './shared/footer.js';

const dialog = document.querySelector('.tool-dialog');
const title = dialog.querySelector('#tool-title');
const description = dialog.querySelector('.tool-description');
const cards = [...document.querySelectorAll('[data-tool]')];
const templates = cards.map(card => card.querySelector('template'));
const copyAttributes = [
  ['data-i18n', 'textContent'],
  ['data-i18n-alt', 'alt'],
  ['data-i18n-label', 'aria-label'],
  ['data-i18n-content', 'content'],
];
const copies = [document, ...templates.map(template => template.content)].flatMap(root =>
  copyAttributes.flatMap(([marker, attribute]) =>
    [...root.querySelectorAll(`[${marker}]`)].map(node => {
      const isText = attribute === 'textContent';
      return {
        node,
        key: node.getAttribute(marker),
        attribute,
        original: isText ? node.textContent : node.getAttribute(attribute),
      };
    }),
  ),
);
let activeTemplate;

function translateLanding() {
  const language = window.fileAndFormPreferences.language;
  const messages = landingMessages[language] ?? {};
  for (const { node, key, attribute, original } of copies) {
    const value = messages[key] ?? original;
    if (attribute === 'textContent') node.textContent = value;
    else node.setAttribute(attribute, value);
  }
  if (dialog.open) description.replaceChildren(activeTemplate.content.cloneNode(true));
}

mountHeader(document.querySelector('#site-header'));
mountFooter(document.querySelector('#site-footer'));
document.addEventListener('fileandform:preferences', translateLanding);
translateLanding();

if (typeof dialog.showModal === 'function') {
  cards.forEach((card, index) => {
    const button = card.querySelector('.details-button');
    button.hidden = false;
    button.addEventListener('click', () => {
      activeTemplate = templates[index];
      title.textContent = card.querySelector('h2').textContent;
      description.replaceChildren(activeTemplate.content.cloneNode(true));
      dialog.showModal();
    });
  });
}
